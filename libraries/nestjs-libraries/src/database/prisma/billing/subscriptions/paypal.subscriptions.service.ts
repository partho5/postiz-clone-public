// PayPal subscriptions: monthly plans bought through PayPal, owned by the account, each paid
// period granting the plan's videos exactly once. The plan catalogue follows the pricing file: a new
// price gets a new PayPal plan, and a lower price is pushed to every older, dearer plan (R16).
import {
  HttpException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import dayjs from 'dayjs';
import { randomUUID } from 'crypto';
import { VideoOrder } from '@prisma/client';
import {
  PaypalApiError,
  PaypalClient,
} from '@gitroom/nestjs-libraries/services/paypal/paypal.client';
import {
  PaypalEvent,
  PaypalWebhookIntake,
} from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.webhook.intake';
import {
  PaypalSubscriptionsRepository,
  StoredPlan,
  StoredSubscription,
} from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.repository';
import { PAYPAL_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';
import {
  SettledOrder,
  VideosPurchaseService,
} from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  DEFAULT_PLAN_KEY,
  PricingPlan,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { CreditGrantsService } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.service';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';

// The name PayPal shows on the plans and the approval page.
const BRAND_NAME = PRODUCT_NAME;

export interface AccountSubscriptionView {
  accountId: string;
  provider: 'paypal';
  planKey: string;
  status: 'APPROVAL_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED' | 'EXPIRED';
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  // The plan billed from the next period after a change, or null
  pendingPlanKey: string | null;
}

// What an account holds now: its active subscription (null on Free), the plan it is on and what that plan
// gives it (R16, R17).
interface CurrentPlan {
  own: StoredSubscription | null;
  planKey: string;
  priceCents: number;
  videos: number;
}

// What a change of plan costs and gives (C6).
export interface PlanChangePreview {
  direction: 'up' | 'down';
  payNowCents: number;
  videosNow: number;
  nextChargeCents: number;
  nextChargeAt: string;
  sentence: string;
}

type SubscriptionStatus = AccountSubscriptionView['status'];

// A subscription as PayPal reports it now, mapped to our account and tier.
interface SubscriptionState {
  id: string;
  accountId: string;
  planId: string;
  planKey: string;
  status: SubscriptionStatus;
  nextBillingTime: Date | null;
}

// PayPal's subscription statuses and the one each is stored as (APPROVED is approved but not yet billing).
const STATUSES: Record<string, SubscriptionStatus> = {
  APPROVAL_PENDING: 'APPROVAL_PENDING',
  APPROVED: 'APPROVAL_PENDING',
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
};

// How far either side of a sale's time its transaction is looked for.
const SALE_WINDOW_DAYS = 1;

// A client-actionable billing error: `{ statusCode, code, message }`, branched on by `code`.
const billingError = (status: number, code: string, message: string) =>
  new HttpException({ statusCode: status, code, message }, status);

// An amount in cents as PayPal writes money.
const money = (cents: number) => (cents / 100).toFixed(2);

// The `href` of a PayPal link with this relation, or null.
const linkOf = (answer: any, rel: string): string | null =>
  (answer?.links || []).find((link: any) => link?.rel === rel)?.href || null;

// The moment a sale was paid.
const saleTimeOf = (event: PaypalEvent) =>
  dayjs(event.resource?.create_time || event.create_time);

// The key a sale's plan grant is stored under: one grant per subscription and paid period. The refund
// of that sale finds the grant by the same key.
export const planGrantKey = (event: PaypalEvent) =>
  `plan:${event.resource?.billing_agreement_id}:${saleTimeOf(
    event
  ).toISOString()}`;

// What PayPal says a sale cost, in cents, or null when the event carries no amount.
const saleCents = (event: PaypalEvent) => {
  const total = Number(event.resource?.amount?.total);
  return Number.isFinite(total) ? Math.round(total * 100) : null;
};

@Injectable()
export class PaypalSubscriptionsService implements OnModuleInit {
  private readonly _logger = new Logger(PaypalSubscriptionsService.name);

  constructor(
    private readonly _client: PaypalClient,
    private readonly _intake: PaypalWebhookIntake,
    private readonly _repository: PaypalSubscriptionsRepository,
    private readonly _pricing: PricingService,
    private readonly _grants: CreditGrantsService,
    private readonly _accounts: AccountsService,
    private readonly _orders: VideosPurchaseService,
    private readonly _integrations: IntegrationService
  ) {}

  // Registers the webhook handlers and, when PayPal is configured, creates the plans the pricing file lists.
  async onModuleInit() {
    this._intake.on(['BILLING.SUBSCRIPTION.*'], (event) =>
      this.onSubscriptionEvent(event)
    );
    this._intake.on(['PAYMENT.SALE.COMPLETED'], (event) =>
      this.onSaleCompleted(event)
    );
    this._intake.on(['PAYMENT.CAPTURE.COMPLETED'], (event) =>
      this.onUpgradeCaptured(event)
    );
    if (!this._client.isConfigured()) {
      return;
    }
    try {
      await this.syncPlans();
    } catch (err) {
      this._logger.error(
        `paypal: the plans could not be synced at start-up, each is created when first needed: ${
          err instanceof Error ? err.message : err
        }`
      );
      Sentry.captureException(err);
    }
  }

  // Gives every paid plan of the pricing file its PayPal plan at the current price, and lowers the older,
  // dearer plans of the same key to it.
  async syncPlans() {
    this.requireConfigured();
    for (const tier of this._pricing.paidPlans()) {
      await this.planFor(tier);
    }
  }

  // Starts a subscription to a tier for the account and returns where its owner approves it at PayPal.
  async subscribe(organizationId: string, userId: string, planKey: string) {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const tier = this.requireTier(planKey);
    const existing = await this._repository.getByAccount(accountId);
    if (existing?.status === 'ACTIVE') {
      if (this._pricing.plan(existing.planKey)) {
        throw billingError(
          409,
          'ALREADY_SUBSCRIBED',
          'This account already has an active subscription'
        );
      }
      // Its plan is gone: stop it at PayPal before starting another, so nobody is billed twice
      await this.cancelAtPaypal(existing.externalId);
    }
    const plan = await this.planFor(tier);
    const page = `${process.env.FRONTEND_URL}/w/${encodeURIComponent(
      organizationId
    )}/billing`;
    const created = await this._client.request<any>(
      'POST',
      '/v1/billing/subscriptions',
      {
        plan_id: plan.planId,
        custom_id: accountId,
        application_context: {
          brand_name: BRAND_NAME,
          shipping_preference: 'NO_SHIPPING',
          user_action: 'SUBSCRIBE_NOW',
          return_url: page,
          cancel_url: page,
        },
      },
      { requestId: randomUUID() }
    );
    const approveUrl = linkOf(created, 'approve');
    if (!created?.id || !approveUrl) {
      throw new Error('PayPal answered a subscription without an approve link');
    }
    await this._repository.save({
      accountId,
      externalId: created.id,
      planKey: tier.key,
      status: 'APPROVAL_PENDING',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      // The plan's price and videos at this moment (R16, R17).
      lockedPriceCents: tier.priceCents,
      lockedVideos: tier.videos,
      pendingPlanKey: null,
    });
    return { approveUrl, subscriptionId: created.id as string };
  }

  // Reads the account's subscription back from PayPal after the owner returns from approving it.
  async confirm(
    organizationId: string,
    userId: string,
    subscriptionId: string
  ) {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const own = await this._repository.getByAccount(accountId);
    if (!own || own.externalId !== subscriptionId) {
      throw this.noSubscription();
    }
    return this.syncFromPaypal(subscriptionId);
  }

  // What moving to another plan costs and gives (C6): an upgrade is paid now and its videos come today (R9), a
  // downgrade moves on the next billing date and takes nothing away (R10).
  async preview(
    organizationId: string,
    userId: string,
    planKey: string
  ): Promise<PlanChangePreview> {
    const accountId = await this.requireOwner(organizationId, userId);
    const target = this.requireTarget(planKey);
    return this.previewOf(await this.currentOf(accountId), target);
  }

  // Moves the account to another plan (C6). From Free it is the normal subscribe flow. A paid plan going up
  // creates the PayPal order for the price difference (R9), and the move happens when it is captured; going
  // down only tells PayPal to bill the new plan from the next period (R10). The approve link is PayPal's
  // when the owner has to approve something, else null.
  async change(organizationId: string, userId: string, planKey: string) {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const target = this.requireTarget(planKey);
    const current = await this.currentOf(accountId);
    const preview = this.previewOf(current, target);
    if (!current.own) {
      const { approveUrl } = await this.subscribe(
        organizationId,
        userId,
        planKey
      );
      return { approveUrl, preview };
    }
    const own = current.own;
    if (target.key === own.planKey) {
      // The owner stays: PayPal goes back to the plan it bills now, and the scheduled move is dropped.
      const state = await this.loadState(own.externalId);
      if (!state) {
        throw this.noSubscription();
      }
      await this.revise(own.externalId, state.planId, randomUUID());
      await this._repository.setPendingPlan(accountId, null);
      return { approveUrl: null, preview };
    }
    if (preview.direction === 'down') {
      const revised = await this.revise(
        own.externalId,
        (await this.planFor(target)).planId,
        randomUUID()
      );
      await this._repository.setPendingPlan(accountId, target.key);
      return { approveUrl: linkOf(revised, 'approve'), preview };
    }
    const base = `${process.env.FRONTEND_URL}/w/${encodeURIComponent(
      organizationId
    )}/billing`;
    const { approveUrl } = await this._orders.createOrder(
      {
        accountId,
        userId,
        kind: 'upgrade',
        videos: preview.videosNow,
        unitPriceCents: preview.videosNow
          ? Math.floor(preview.payNowCents / preview.videosNow)
          : 0,
        priceCents: preview.payNowCents,
        planKey: own.planKey,
        targetPlanKey: target.key,
        periodStart: own.periodStart,
        validUntil: this._pricing.carryOverEnd(own.currentPeriodEnd),
      },
      `${BRAND_NAME} ${target.name}`,
      base
    );
    return { approveUrl, preview };
  }

  // Captures the approved order of an upgrade and moves the plan; safe to call again, and what the PayPal
  // notice does too. `granted` is the videos the upgrade gave; `approveUrl` is PayPal's link when it wants the
  // owner to approve the new plan.
  async confirmChange(
    organizationId: string,
    userId: string,
    orderId: string
  ) {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const row = await this._orders.requireOrder(accountId, orderId);
    if (row.kind !== 'upgrade') {
      throw billingError(404, 'ORDER_NOT_FOUND', 'This order does not exist');
    }
    if (row.status === 'CAPTURED') {
      return { granted: row.videos, approveUrl: null };
    }
    const settled = await this._orders.capture(row);
    return this.finishUpgrade(settled.row, settled.outcome, settled.captureId);
  }

  // Cancels the account's subscription at PayPal (C6): the plan and every video stay until the paid
  // period ends, when the account falls back to FREE (R14). Buckets are never touched.
  async cancel(organizationId: string, userId: string) {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const own = await this._repository.getByAccount(accountId);
    if (!own) {
      throw this.noSubscription();
    }
    let current = own;
    const wasActive = own.status === 'ACTIVE';
    if (wasActive) {
      await this.syncFromPaypal(own.externalId);
      await this.cancelAtPaypal(own.externalId);
      await this.syncFromPaypal(own.externalId);
      current = (await this._repository.getByAccount(accountId))!;
    }
    // A plan PayPal reports no period for has no time left.
    const runsUntil = current.currentPeriodEnd ?? new Date();
    if (
      !wasActive &&
      (current.status !== 'CANCELLED' || runsUntil.getTime() <= Date.now())
    ) {
      throw billingError(
        409,
        'NOT_ACTIVE',
        'This account has no plan running, so there is nothing to cancel'
      );
    }
    return {
      runsUntil: runsUntil.toISOString().slice(0, 10),
      sentence: this._pricing.cancelText(runsUntil),
    };
  }

  // Cancels the subscription of the workspace's account when deleting an account must stop its billing.
  async cancelForOrganization(organizationId: string) {
    const accountId = await this._accounts.getAccountIdForOrganization(
      organizationId
    );
    const own = await this._repository.getByAccount(accountId);
    if (own?.status === 'ACTIVE') {
      await this.cancelAtPaypal(own.externalId);
      await this.syncFromPaypal(own.externalId);
    }
  }

  // Fetches the subscription's current state from PayPal, stores it, and puts the account on its tier while it is paid for.
  async syncFromPaypal(subscriptionId: string) {
    const state = await this.loadState(subscriptionId);
    if (!state) {
      throw this.noSubscription();
    }
    return this.view(await this.storeState(state));
  }

  // The account's subscription, or null.
  async getForAccount(accountId: string) {
    const stored = await this._repository.getByAccount(accountId);
    // A subscription to a plan that is gone counts as none
    return stored && this._pricing.plan(stored.planKey)
      ? this.view(stored)
      : null;
  }

  // Puts an account on a plan key (FREE or a tier); the only writer of `Account.planKey` that can lower it.
  async setPlanKey(accountId: string, planKey: string) {
    if (!this._pricing.plan(planKey)) {
      throw new Error(`Unknown plan ${planKey}`);
    }
    await this._repository.setPlanKey(accountId, planKey);
    // A plan with a lower platform limit takes effect here, so the extra accounts go off now (R25)
    await this._integrations.lowerToPlatformLimit(accountId);
  }

  // The tiers, each with the app features it grants, and the workspace account's subscription, as the
  // plans screen shows them.
  async plans(organizationId: string) {
    return {
      tiers: this._pricing.paidPlans().map((tier) => ({
        ...tier,
        currency: this._pricing.currency(),
        features: this._pricing.featuresFor(tier.key),
      })),
      current: await this.getForAccount(
        await this._accounts.getAccountIdForOrganization(organizationId)
      ),
    };
  }

  // The account a workspace's plan belongs to, for a user who must be its owner.
  private async requireOwner(organizationId: string, userId: string) {
    const accountId = await this._accounts.getAccountIdForOrganization(
      organizationId
    );
    const account = await this._accounts.getAccountById(accountId);
    if (!account || account.ownerId !== userId) {
      throw billingError(
        403,
        'NOT_ACCOUNT_OWNER',
        'Only the account owner can manage the plan'
      );
    }
    return accountId;
  }

  // The tier with this key, or an UNKNOWN_TIER 400.
  private requireTier(tierKey: string) {
    const tier = this._pricing.paidPlans().find((plan) => plan.key === tierKey);
    if (!tier) {
      throw billingError(400, 'UNKNOWN_TIER', 'This plan does not exist');
    }
    return tier;
  }

  // The paid plan a change goes to; Free is no plan to buy (cancelling is the way there).
  private requireTarget(planKey: string) {
    if (this._pricing.plan(planKey)?.priceCents === 0) {
      throw billingError(
        400,
        'FREE_PLAN',
        this._pricing.changeRefusal('free')
      );
    }
    return this.requireTier(planKey);
  }

  // What the account holds now: its active subscription with the price and videos it gets (R16, R17), or Free.
  private async currentOf(accountId: string): Promise<CurrentPlan> {
    const stored = await this._repository.getByAccount(accountId);
    const own =
      stored?.status === 'ACTIVE' && this._pricing.plan(stored.planKey)
        ? stored
        : null;
    return {
      own,
      planKey: own ? this._pricing.currentKey(own.planKey) : DEFAULT_PLAN_KEY,
      ...(own ? this._pricing.effectivePlan(own) : { priceCents: 0, videos: 0 }),
    };
  }

  // The move from what the account holds to a plan (C6): the difference to pay and get now (R9) and what is
  // charged from the next billing date, which a change does not move.
  private previewOf(
    current: CurrentPlan,
    target: PricingPlan
  ): PlanChangePreview {
    const same = target.key === current.planKey;
    // staying on the plan is only a change while a move away from it is scheduled
    const scheduled = current.own?.pendingPlanKey;
    if (same && !(scheduled && scheduled !== target.key)) {
      throw billingError(
        409,
        'SAME_PLAN',
        this._pricing.changeRefusal('same')
      );
    }
    const up =
      this._pricing.planRank(target.key) > this._pricing.planRank(current.planKey);
    const payNowCents = up ? Math.max(0, target.priceCents - current.priceCents) : 0;
    const videosNow = up ? Math.max(0, target.videos - current.videos) : 0;
    // A free account starts a month from today; a plan's billing date stays where it is.
    const nextAt =
      current.own?.currentPeriodEnd ?? dayjs().add(1, 'month').toDate();
    const nextChargeCents = same ? current.priceCents : target.priceCents;
    return {
      direction: up ? 'up' : 'down',
      payNowCents,
      videosNow,
      nextChargeCents,
      nextChargeAt: nextAt.toISOString().slice(0, 10),
      sentence: this._pricing.changeText(
        up ? 'up' : same ? 'keep' : 'down',
        {
          payNowCents,
          videosNow,
          nextCents: nextChargeCents,
          planName: target.name,
          date: nextAt,
        }
      ),
    };
  }

  // Asks PayPal to bill a subscription on another plan from its next billing date.
  private revise(subscriptionId: string, planId: string, requestId: string) {
    return this._client.request<any>(
      'POST',
      `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/revise`,
      { plan_id: planId },
      { requestId }
    );
  }

  // Throws the BILLING_NOT_CONFIGURED 503 while PayPal is not configured.
  private requireConfigured() {
    if (!this._client.isConfigured()) {
      throw billingError(
        503,
        'BILLING_NOT_CONFIGURED',
        'Billing is not available right now'
      );
    }
  }

  // The NO_SUBSCRIPTION 404.
  private noSubscription() {
    return billingError(
      404,
      'NO_SUBSCRIPTION',
      'This account has no such subscription'
    );
  }

  // The PayPal plan of a tier at its current price, in the PayPal environment in use (a plan id of the
  // other environment is never reused): created when missing. Every older plan of the tier that still
  // charges more is lowered to this price (R16); one that charges less is left alone, its subscribers keep it.
  private async planFor(tier: PricingPlan): Promise<StoredPlan> {
    const environment = this._client.apiHost();
    const stored =
      (await this._repository.getPlanAt(
        tier.key,
        tier.priceCents,
        environment
      )) ?? (await this.createPlan(tier, environment));
    if (
      stored.currency !== this._pricing.currency() ||
      stored.chargedCents !== tier.priceCents
    ) {
      // A price that was lowered below this plan's own and then raised back: its subscribers already pay
      // less, and PayPal has one price per plan, so it cannot be sold at this price again.
      throw new Error(
        `The PayPal plan ${stored.planId} of ${tier.key} does not charge ${tier.priceCents} ${this._pricing.currency()}`
      );
    }
    await this.lowerDearerPlans(tier, environment);
    return stored;
  }

  // Creates the PayPal product and monthly plan of a tier; a repeated call returns PayPal's first answer.
  private async createPlan(tier: PricingPlan, environment: string) {
    const product = await this._client.request<any>(
      'POST',
      '/v1/catalogs/products',
      {
        name: `${BRAND_NAME} ${tier.name}`,
        description: `${tier.name} plan`,
        type: 'SERVICE',
        category: 'SOFTWARE',
      },
      { requestId: `product:${tier.key}` }
    );
    const plan = await this._client.request<any>(
      'POST',
      '/v1/billing/plans',
      {
        product_id: product.id,
        name: `${BRAND_NAME} ${tier.name}`,
        status: 'ACTIVE',
        billing_cycles: [
          {
            frequency: { interval_unit: 'MONTH', interval_count: 1 },
            tenure_type: 'REGULAR',
            sequence: 1,
            total_cycles: 0,
            pricing_scheme: this.pricingScheme(tier),
          },
        ],
        payment_preferences: {
          auto_bill_outstanding: true,
          payment_failure_threshold: 3,
        },
      },
      { requestId: `plan:${tier.key}:${tier.priceCents}:${this._pricing.currency()}` }
    );
    return this._repository.savePlan({
      planKey: tier.key,
      environment,
      productId: product.id,
      planId: plan.id,
      priceCents: tier.priceCents,
      chargedCents: tier.priceCents,
      currency: this._pricing.currency(),
    });
  }

  // Lowers every older PayPal plan of the tier that charges more than its price now; PayPal applies the
  // lower price from each subscriber's next billing cycle.
  private async lowerDearerPlans(tier: PricingPlan, environment: string) {
    const dearer = await this._repository.getPlansChargingMoreThan(
      tier.key,
      environment,
      this._pricing.currency(),
      tier.priceCents
    );
    for (const plan of dearer) {
      await this._client.request(
        'POST',
        `/v1/billing/plans/${encodeURIComponent(
          plan.planId
        )}/update-pricing-schemes`,
        {
          pricing_schemes: [
            {
              billing_cycle_sequence: 1,
              pricing_scheme: this.pricingScheme(tier),
            },
          ],
        },
        {
          requestId: `reprice:${plan.planId}:${tier.priceCents}:${this._pricing.currency()}`,
        }
      );
      await this._repository.setChargedCents(plan.id, tier.priceCents);
    }
  }

  // A tier's monthly price as PayPal's fixed pricing scheme.
  private pricingScheme(tier: PricingPlan) {
    return {
      fixed_price: {
        value: money(tier.priceCents),
        currency_code: this._pricing.currency(),
      },
    };
  }

  // Asks PayPal to cancel a subscription.
  private async cancelAtPaypal(subscriptionId: string) {
    await this._client.request(
      'POST',
      `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`,
      { reason: 'Cancelled by the account owner' },
      { requestId: `cancel:${subscriptionId}` }
    );
  }

  // The subscription as PayPal reports it now, or null when it is not one of ours (unknown to PayPal, no account, no tier).
  private async loadState(
    subscriptionId: string
  ): Promise<SubscriptionState | null> {
    let raw: any;
    try {
      raw = await this._client.request<any>(
        'GET',
        `/v1/billing/subscriptions/${encodeURIComponent(subscriptionId)}`
      );
    } catch (err) {
      if (err instanceof PaypalApiError && err.status === 404) {
        return null;
      }
      throw err;
    }
    const account =
      typeof raw?.custom_id === 'string' && raw.custom_id
        ? await this._accounts.getAccountById(raw.custom_id)
        : null;
    const plan = raw?.plan_id
      ? await this._repository.getPlanByPlanId(raw.plan_id)
      : null;
    if (!account || !plan) {
      return null;
    }
    const status = STATUSES[raw.status];
    if (!status) {
      throw new Error(`PayPal reported the subscription status ${raw.status}`);
    }
    const next = raw.billing_info?.next_billing_time;
    return {
      id: subscriptionId,
      accountId: account.id,
      planId: plan.planId,
      planKey: plan.planKey,
      status,
      nextBillingTime: next ? new Date(next) : null,
    };
  }

  // Stores a fetched state as the account's subscription and applies its plan; a notice about another,
  // not active subscription never replaces the account's active one. After a change PayPal keeps reporting
  // the old plan until its next period: the plan stored stays until a sale (`sale`) is billed on the plan
  // the change asked for.
  private async storeState(state: SubscriptionState, sale = false) {
    const existing = await this._repository.getByAccount(state.accountId);
    if (
      existing &&
      existing.externalId !== state.id &&
      existing.status === 'ACTIVE' &&
      state.status !== 'ACTIVE'
    ) {
      return existing;
    }
    const sameSubscription = existing?.externalId === state.id;
    const pending = sameSubscription ? existing!.pendingPlanKey ?? null : null;
    const holds = !!pending && !(sale && state.planKey === pending);
    const planKey = holds ? existing!.planKey : state.planKey;
    const keepsLock = sameSubscription && existing!.planKey === planKey;
    const stored = await this._repository.save({
      accountId: state.accountId,
      externalId: state.id,
      planKey,
      status: state.status,
      currentPeriodEnd:
        state.nextBillingTime ??
        (sameSubscription ? existing!.currentPeriodEnd : null),
      cancelAtPeriodEnd: state.status === 'CANCELLED',
      // What the subscriber signed up for stays; a plan PayPal now bills (or a first sight of the
      // subscription) locks the price and videos the plan has today.
      lockedPriceCents: keepsLock
        ? existing!.lockedPriceCents
        : this._pricing.plan(planKey)?.priceCents ?? 0,
      lockedVideos: keepsLock
        ? existing!.lockedVideos
        : this._pricing.plan(planKey)?.videos ?? 0,
      pendingPlanKey: holds ? pending : null,
    });
    await this.applyPlan(stored);
    return stored;
  }

  // Puts the account on the subscription's tier while it is paid for: active, or cancelled before its period ends.
  private async applyPlan(stored: StoredSubscription) {
    const paidFor =
      stored.status === 'ACTIVE' ||
      (stored.status === 'CANCELLED' &&
        !!stored.currentPeriodEnd &&
        stored.currentPeriodEnd.getTime() > Date.now());
    if (paidFor) {
      await this.setPlanKey(stored.accountId, stored.planKey);
    }
  }

  // A stored subscription as the API shows it.
  private view(stored: StoredSubscription): AccountSubscriptionView {
    return {
      accountId: stored.accountId,
      provider: PAYPAL_PROVIDER,
      planKey: this._pricing.currentKey(stored.planKey),
      status: stored.status as SubscriptionStatus,
      currentPeriodEnd: stored.currentPeriodEnd
        ? stored.currentPeriodEnd.toISOString()
        : null,
      cancelAtPeriodEnd: stored.cancelAtPeriodEnd,
      pendingPlanKey: stored.pendingPlanKey
        ? this._pricing.currentKey(stored.pendingPlanKey)
        : null,
    };
  }

  // A BILLING.SUBSCRIPTION.* notice: the subscription's state is read from PayPal, never from the notice.
  private async onSubscriptionEvent(event: PaypalEvent) {
    const id = event.resource?.id;
    if (typeof id !== 'string' || !id) {
      return;
    }
    const state = await this.loadState(id);
    if (!state) {
      this._logger.warn(
        `paypal: event ${event.id} is about a subscription that is not one of ours`
      );
      return;
    }
    await this.storeState(state);
  }

  // A PAYMENT.CAPTURE.COMPLETED notice: when it is the payment of an upgrade, the upgrade is finished; any
  // other capture is not ours here.
  private async onUpgradeCaptured(event: PaypalEvent) {
    const row = await this._orders.findOfEvent(event);
    const captureId = event.resource?.id;
    if (!row || row.kind !== 'upgrade' || typeof captureId !== 'string') {
      return;
    }
    if (row.status === 'CAPTURED') {
      return;
    }
    const settled = await this._orders.settle(row, captureId);
    await this.finishUpgrade(settled.row, settled.outcome, settled.captureId);
  }

  // What follows a paid upgrade (R9): its videos are granted once, as extras that last as long as the
  // period's own, the account is put on the new plan with the new plan's price and videos, and PayPal is told
  // to bill the new plan from the next period. Every step can be repeated, so a failed one is finished by
  // the next call; the order is marked captured last.
  private async finishUpgrade(
    row: VideoOrder,
    outcome: SettledOrder['outcome'],
    captureId?: string
  ) {
    if (outcome === 'refunded') {
      await this._orders.markCaptured(row, captureId!, false);
    }
    if (outcome !== 'paid' || !captureId) {
      return { granted: 0, approveUrl: null as string | null };
    }
    const own = await this._repository.getByAccount(row.accountId);
    const target = this._pricing.plan(row.targetPlanKey || '');
    if (row.videos > 0) {
      const lasts = [
        row.validUntil,
        own?.currentPeriodEnd ? this._pricing.carryOverEnd(own.currentPeriodEnd) : null,
      ].filter((date): date is Date => !!date);
      const latest = lasts.sort((a, b) => b.getTime() - a.getTime())[0];
      await this._orders.grant(
        row,
        'EXTRA',
        latest && latest.getTime() > Date.now()
          ? latest
          : this._pricing.carryOverEnd(null),
        own?.periodStart ?? row.periodStart ?? undefined
      );
    }
    let approveUrl: string | null = null;
    if (own?.status === 'ACTIVE' && target) {
      const revised = await this.revise(
        own.externalId,
        (await this.planFor(target)).planId,
        `upgrade:${row.id}`
      );
      approveUrl = linkOf(revised, 'approve');
      await this._repository.moveUp(row.accountId, {
        planKey: target.key,
        lockedPriceCents: target.priceCents,
        lockedVideos: target.videos,
        paidCents: row.priceCents,
      });
    } else {
      // Paid, but the subscription is no longer active (or the plan left the file): the videos are the
      // buyer's, the plan did not move.
      this._logger.error(
        `paypal: upgrade order ${row.id} was paid but the plan could not be moved`
      );
      Sentry.captureMessage('PayPal upgrade paid without a plan to move', {
        extra: { orderId: row.id },
      });
    }
    await this._orders.markCaptured(row, captureId, row.videos > 0);
    return { granted: row.videos, approveUrl };
  }

  // A PAYMENT.SALE.COMPLETED notice for a subscription: records the period and price it paid and grants
  // the plan's videos once per subscription and period (R11, R16, R17), and nothing when PayPal says the
  // sale was refunded.
  private async onSaleCompleted(event: PaypalEvent) {
    const subscriptionId = event.resource?.billing_agreement_id;
    if (typeof subscriptionId !== 'string' || !subscriptionId) {
      return;
    }
    const state = await this.loadState(subscriptionId);
    if (!state) {
      this._logger.warn(
        `paypal: sale event ${event.id} is for a subscription that is not one of ours`
      );
      return;
    }
    const stored = await this.storeState(state, true);
    const saleTime = saleTimeOf(event);
    if (
      (await this.saleStatus(subscriptionId, event.resource.id, saleTime)) ===
      'REFUNDED'
    ) {
      return;
    }
    const own = stored.externalId === state.id ? stored : null;
    const plan = this._pricing.plan(state.planKey);
    const effective = this._pricing.effectivePlan(
      own ?? {
        planKey: state.planKey,
        lockedPriceCents: plan?.priceCents ?? 0,
        lockedVideos: plan?.videos ?? 0,
      }
    );
    const periodEnd = (
      state.nextBillingTime
        ? dayjs(state.nextBillingTime)
        : saleTime.add(1, 'month')
    ).toDate();
    if (periodEnd.getTime() <= Date.now()) {
      this._logger.error(
        `paypal: sale event ${event.id} paid a period that has already ended, nothing to grant`
      );
      Sentry.captureMessage('PayPal sale paid a period that has ended', {
        extra: { eventId: event.id },
      });
      return;
    }
    const pricePaidCents = saleCents(event) ?? effective.priceCents;
    // An older sale replayed never moves the period back.
    if (
      own &&
      (!own.periodStart || own.periodStart.getTime() <= saleTime.valueOf())
    ) {
      await this._repository.recordSale(own.externalId, {
        periodStart: saleTime.toDate(),
        pricePaidCents,
      });
    }
    // A post plan has no videos to grant.
    if (effective.videos < 1) {
      return;
    }
    // The videos last to the end of the next billing month (R11).
    await this._grants.grantUntil(state.accountId, {
      type: 'PLAN',
      source: 'PLAN_PAYMENT',
      note: `PayPal subscription ${subscriptionId}`,
      amount: effective.videos * this._pricing.levelCredits('heavy'),
      expiresAt: dayjs(periodEnd)
        .add(this._pricing.video().carryOverPeriods, 'month')
        .toDate(),
      periodStart: saleTime.toDate(),
      unitPriceCents: Math.floor(pricePaidCents / effective.videos),
      grantKey: planGrantKey(event),
    });
  }

  // The status PayPal lists for a subscription's payment, or null when the payment is not listed.
  private async saleStatus(
    subscriptionId: string,
    saleId: string,
    saleTime: dayjs.Dayjs
  ) {
    const from = saleTime.subtract(SALE_WINDOW_DAYS, 'day').toISOString();
    const to = saleTime.add(SALE_WINDOW_DAYS, 'day').toISOString();
    const listed = await this._client.request<any>(
      'GET',
      `/v1/billing/subscriptions/${encodeURIComponent(
        subscriptionId
      )}/transactions?start_time=${encodeURIComponent(
        from
      )}&end_time=${encodeURIComponent(to)}`
    );
    const sale = (listed?.transactions || []).find(
      (transaction: any) => transaction?.id === saleId
    );
    return sale?.status ? String(sale.status) : null;
  }
}

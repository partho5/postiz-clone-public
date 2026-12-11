// Videos paid for once through a PayPal order: creating the order, capturing it and granting its videos
// once per order. Extra videos (at the plan's rate of the month, R7) and single videos (R8) are bought here:
// quote, buy, confirm and the capture notice. An upgrade's price difference is an order of the same kind,
// finished by the subscriptions service.
import { HttpException, Injectable, OnModuleInit } from '@nestjs/common';
import dayjs from 'dayjs';
import { randomUUID } from 'crypto';
import { CreditBucketType, VideoOrder } from '@prisma/client';
import {
  PaypalApiError,
  PaypalClient,
} from '@gitroom/nestjs-libraries/services/paypal/paypal.client';
import {
  PaypalEvent,
  PaypalWebhookIntake,
} from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.webhook.intake';
import {
  NewVideoOrder,
  VideosPurchaseRepository,
} from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.repository';
import { CreditGrantsService } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  BalanceView,
  CreditBalanceService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.service';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PRODUCT_NAME } from '@gitroom/helpers/brand/brand.identity';

interface PaypalMoney {
  currency_code: string;
  value: string;
}

interface PaypalOrder {
  id: string;
  links?: { rel: string; href: string }[];
  purchase_units?: {
    payments?: {
      captures?: { id: string; status: string; amount?: PaypalMoney }[];
    };
  }[];
}

// The quote of videos to buy (C5): what they cost, until when they are usable, and the sentence that says so.
export interface VideoQuote {
  kind: 'extra' | 'single';
  count: number;
  unitPriceCents: number;
  totalCents: number;
  validUntil: string;
  sentence: string;
}

// What reading an order's payment back found: `paid` (granting is due), `refunded` (paid, then given back
// in whole or part: nothing is granted), `pending` (not paid yet) or `declined`.
export interface SettledOrder {
  outcome: 'paid' | 'refunded' | 'pending' | 'declined';
  row: VideoOrder;
  captureId?: string;
}

// The link rels PayPal uses for the page where the buyer approves the payment.
const APPROVAL_RELS = ['payer-action', 'approve'];
// PayPal's reasons for a refused capture that the order's state depends on: the same order
// captured twice, and a funding source the buyer's bank turned down.
const ALREADY_CAPTURED = 'ORDER_ALREADY_CAPTURED';
const INSTRUMENT_DECLINED = 'INSTRUMENT_DECLINED';

// A money value PayPal wrote ("12.50") as whole cents, or null when it is not a two-decimal amount.
const toCents = (money?: PaypalMoney) => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(money?.value || '');
  return match
    ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
    : null;
};

// Whole cents as the decimal string PayPal expects ("1250" → "12.50").
const fromCents = (cents: number) =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

// PayPal's reason for refusing a call: the `issue` of its first error detail, else the error's name.
const issueOf = (error: PaypalApiError) => {
  const detail: any = Array.isArray(error.details) ? error.details[0] : null;
  return typeof detail?.issue === 'string' ? detail.issue : error.paypalName;
};

// An error the client acts on by its `code`.
const billingError = (
  status: number,
  code: string,
  message: string,
  details: object = {}
) =>
  new HttpException({ statusCode: status, code, message, ...details }, status);

// A day as the API writes it: UTC, YYYY-MM-DD.
const day = (date: Date) => date.toISOString().slice(0, 10);

@Injectable()
export class VideosPurchaseService implements OnModuleInit {
  constructor(
    private readonly _repository: VideosPurchaseRepository,
    private readonly _client: PaypalClient,
    private readonly _grants: CreditGrantsService,
    private readonly _pricing: PricingService,
    private readonly _intake: PaypalWebhookIntake,
    private readonly _accounts: AccountsService,
    private readonly _balance: CreditBalanceService
  ) {}

  // Registers the handler that grants bought videos when PayPal reports their capture completed.
  onModuleInit() {
    this._intake.on(['PAYMENT.CAPTURE.COMPLETED'], (event) =>
      this.onCaptureCompleted(event)
    );
  }

  // What `count` videos cost the workspace's account now (C5): on a plan, the rate of this month (R7); else
  // the price of a single video (R8). Nothing is stored.
  async quote(organizationId: string, count: number): Promise<VideoQuote> {
    this.requireCount(count);
    const accountId = await this._accounts.getAccountIdForOrganization(
      organizationId
    );
    const price = await this.price(accountId, count);
    return {
      kind: price.kind,
      count,
      unitPriceCents: price.unitPriceCents,
      totalCents: price.totalCents,
      validUntil: day(price.validUntil),
      sentence: price.sentence,
    };
  }

  // Creates the PayPal order for `count` videos at the quoted price, which the order keeps whatever the price
  // does meanwhile; answers its id and the page where the owner approves it.
  async buy(organizationId: string, userId: string, count: number) {
    this.requireConfigured();
    this.requireCount(count);
    const accountId = await this.requireOwner(organizationId, userId);
    const quote = await this.price(accountId, count);
    const { row, approveUrl } = await this.createOrder(
      {
        accountId,
        userId,
        kind: quote.kind,
        videos: count,
        unitPriceCents: quote.unitPriceCents,
        priceCents: quote.totalCents,
        planKey: quote.subscription?.planKey,
        periodStart: quote.subscription?.periodStart,
        validUntil: quote.validUntil,
      },
      `${PRODUCT_NAME} ${this._pricing.orderText(count)}`,
      `${process.env.FRONTEND_URL}/w/${encodeURIComponent(
        organizationId
      )}/billing`
    );
    return { orderId: row.paypalOrderId, approveUrl };
  }

  // Captures the approved order and grants its videos once (the notice PayPal sends does the same); safe to
  // call again. Answers the videos granted and the balance after.
  async confirm(
    organizationId: string,
    userId: string,
    orderId: string
  ): Promise<{ granted: number; balance: BalanceView }> {
    this.requireConfigured();
    const accountId = await this.requireOwner(organizationId, userId);
    const row = await this.requireOrder(accountId, orderId);
    if (row.kind === 'upgrade') {
      throw billingError(404, 'ORDER_NOT_FOUND', 'This order does not exist');
    }
    let granted = 0;
    if (row.status !== 'CAPTURED') {
      const settled = await this.capture(row);
      granted = await this.finish(
        settled.row,
        settled.outcome,
        settled.captureId
      );
    } else if (row.grantedAt) {
      granted = row.videos;
    }
    return { granted, balance: await this._balance.view(organizationId) };
  }

  // Creates a PayPal order for the price an order snapshots and stores it; answers the row and where the
  // buyer approves it. The buyer returns to `returnUrl`.
  async createOrder(
    order: Omit<NewVideoOrder, 'id' | 'paypalOrderId' | 'currency'>,
    description: string,
    returnUrl: string
  ) {
    const rowId = randomUUID();
    const currency = this._pricing.currency();
    const created = await this._client.request<PaypalOrder>(
      'POST',
      '/v2/checkout/orders',
      {
        intent: 'CAPTURE',
        purchase_units: [
          {
            custom_id: rowId,
            description,
            amount: {
              currency_code: currency,
              value: fromCents(order.priceCents),
            },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              user_action: 'PAY_NOW',
              return_url: returnUrl,
              cancel_url: returnUrl,
            },
          },
        },
      },
      { requestId: `video-order:create:${rowId}` }
    );
    const approveUrl = created.links?.find((l) =>
      APPROVAL_RELS.includes(l.rel)
    )?.href;
    if (!approveUrl) {
      throw billingError(
        502,
        'PAYPAL_NO_APPROVAL',
        'PayPal gave no approval link'
      );
    }
    const row = await this._repository.create({
      ...order,
      id: rowId,
      currency,
      paypalOrderId: created.id,
    });
    return { row, approveUrl };
  }

  // The account's order with this PayPal order id; 404 for any other order.
  async requireOrder(accountId: string, orderId: string) {
    const row = await this._repository.findForAccount(accountId, orderId);
    if (!row) {
      throw billingError(404, 'ORDER_NOT_FOUND', 'This order does not exist');
    }
    return row;
  }

  // The order a PayPal capture event is about, or null when it is not one of ours.
  findOfEvent(event: PaypalEvent) {
    return this.findOfCapture(event.resource);
  }

  // The order a PayPal capture paid, or null when it is not one of ours.
  async findOfCapture(capture: any) {
    return (
      (typeof capture?.id === 'string'
        ? await this._repository.findByCapture(capture.id)
        : null) ??
      (await this._repository.findByReference(
        capture?.custom_id,
        capture?.supplementary_data?.related_ids?.order_id
      ))
    );
  }

  // Captures the approved order at PayPal and reads its payment back. A buyer's bank that refuses is a 402.
  async capture(row: VideoOrder): Promise<SettledOrder> {
    try {
      await this._client.request(
        'POST',
        `/v2/checkout/orders/${row.paypalOrderId}/capture`,
        {},
        { requestId: `video-order:capture:${row.id}` }
      );
    } catch (error) {
      if (!(error instanceof PaypalApiError) || error.status !== 422) {
        throw error;
      }
      const issue = issueOf(error);
      if (issue !== ALREADY_CAPTURED) {
        if (issue === INSTRUMENT_DECLINED) {
          await this._repository.setStatus(row.id, 'FAILED');
        }
        throw this.declined(issue);
      }
    }
    const settled = await this.settle(row);
    if (settled.outcome === 'declined') {
      throw this.declined();
    }
    return settled;
  }

  // Reads the order from PayPal: whether (and by which capture) it was paid. A paid capture must be
  // the order's own amount.
  async settle(row: VideoOrder, captureId?: string): Promise<SettledOrder> {
    const order = await this._client.request<PaypalOrder>(
      'GET',
      `/v2/checkout/orders/${row.paypalOrderId}`
    );
    const captures = order.purchase_units?.[0]?.payments?.captures || [];
    const capture = captureId
      ? captures.find((c) => c.id === captureId)
      : captures[captures.length - 1];
    if (!capture) {
      return { outcome: 'pending', row };
    }
    if (capture.status === 'DECLINED' || capture.status === 'FAILED') {
      const failed =
        row.status === 'CAPTURED'
          ? row
          : await this._repository.setStatus(row.id, 'FAILED');
      return { outcome: 'declined', row: failed };
    }
    if (
      !['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(capture.status)
    ) {
      const approved =
        row.status === 'CREATED'
          ? await this._repository.setStatus(row.id, 'APPROVED')
          : row;
      return { outcome: 'pending', row: approved };
    }
    if (
      toCents(capture.amount) !== row.priceCents ||
      capture.amount?.currency_code !== row.currency
    ) {
      throw new Error(
        `Capture ${capture.id} does not match the amount of order ${row.id}`
      );
    }
    return {
      outcome: capture.status === 'COMPLETED' ? 'paid' : 'refunded',
      row,
      captureId: capture.id,
    };
  }

  // Grants the order's videos once (the grant key is the order's) as a bucket of this type that lasts to
  // `expiresAt`; a repeated call changes nothing.
  grant(
    row: VideoOrder,
    type: Extract<CreditBucketType, 'EXTRA' | 'SINGLE'>,
    expiresAt: Date,
    periodStart?: Date
  ) {
    return this._grants.grantUntil(row.accountId, {
      type,
      source: 'PURCHASE',
      note: `${row.kind} order ${row.id}`,
      amount: row.videos * this._pricing.levelCredits('heavy'),
      expiresAt,
      periodStart,
      unitPriceCents: row.unitPriceCents,
      grantKey: `order:${row.id}`,
    });
  }

  // Records the capture the order was paid by; `granted` when videos were granted for it.
  markCaptured(row: VideoOrder, captureId: string, granted: boolean) {
    return this._repository.markCaptured(row.id, captureId, granted);
  }

  // A PAYMENT.CAPTURE.COMPLETED notice: when it paid bought videos they are granted; an upgrade's payment is
  // the subscriptions service's, any other capture is not ours.
  private async onCaptureCompleted(event: PaypalEvent) {
    const row = await this.findOfEvent(event);
    const captureId = event.resource?.id;
    if (
      !row ||
      row.kind === 'upgrade' ||
      typeof captureId !== 'string' ||
      row.status === 'CAPTURED'
    ) {
      return;
    }
    const settled = await this.settle(row, captureId);
    await this.finish(settled.row, settled.outcome, settled.captureId);
  }

  // Grants the videos of a paid order and marks it captured; a refunded payment grants nothing. Every step
  // can be repeated, so a failed one is finished by the next call. Answers the videos granted.
  private async finish(
    row: VideoOrder,
    outcome: SettledOrder['outcome'],
    captureId?: string
  ) {
    if (outcome === 'refunded') {
      await this.markCaptured(row, captureId!, false);
    }
    if (outcome !== 'paid' || !captureId) {
      return 0;
    }
    await this.grant(
      row,
      row.kind === 'single' ? 'SINGLE' : 'EXTRA',
      this.lastsUntil(row),
      row.periodStart ?? undefined
    );
    await this.markCaptured(row, captureId, true);
    return row.videos;
  }

  // The day a paid order's videos are usable until: the day it was quoted for; an order paid after that
  // day (or a single video paid late) gets the whole time it was promised from the payment.
  private lastsUntil(row: VideoOrder) {
    const now = new Date();
    if (row.kind === 'single') {
      const promised = dayjs(now)
        .add(this._pricing.video().singleValidDays, 'day')
        .toDate();
      return row.validUntil && row.validUntil > promised
        ? row.validUntil
        : promised;
    }
    return row.validUntil && row.validUntil > now
      ? row.validUntil
      : this._pricing.carryOverEnd(null);
  }

  // The price of `count` videos for an account now, with the plan it was read from.
  private async price(accountId: string, count: number) {
    const now = new Date();
    const subscription = await this._repository.subscription(accountId);
    const { kind, unitPriceCents } = this._pricing.videoRate(subscription, now);
    // the plan the rate was read from; none for a single video
    const own = kind === 'extra' ? subscription : null;
    const validUntil = own
      ? (await this._repository.planVideosEnd(accountId, now)) ??
        this._pricing.carryOverEnd(own.currentPeriodEnd)
      : dayjs(now).add(this._pricing.video().singleValidDays, 'day').toDate();
    return {
      kind,
      count,
      unitPriceCents,
      totalCents: unitPriceCents * count,
      validUntil,
      sentence: this._pricing.buyText(
        kind,
        unitPriceCents,
        this._pricing.plan(own?.planKey ?? '')?.name ?? ''
      ),
      subscription: own,
    };
  }

  // A whole number of videos one purchase can hold, or the 400 BAD_COUNT.
  private requireCount(count: number) {
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > this._pricing.video().buyMax
    ) {
      throw billingError(
        400,
        'BAD_COUNT',
        this._pricing.countRefusal()
      );
    }
  }

  // The account id when the user owns the workspace's account; 403 NOT_ACCOUNT_OWNER otherwise.
  private async requireOwner(organizationId: string, userId: string) {
    const accountId = await this._accounts.getAccountIdForOrganization(
      organizationId
    );
    const account = await this._accounts.getAccountById(accountId);
    if (!account || account.ownerId !== userId) {
      throw billingError(
        403,
        'NOT_ACCOUNT_OWNER',
        'Only the account owner can buy videos'
      );
    }
    return accountId;
  }

  // 503 BILLING_NOT_CONFIGURED while the PayPal env vars are missing.
  private requireConfigured() {
    if (!this._client.isConfigured()) {
      throw billingError(
        503,
        'BILLING_NOT_CONFIGURED',
        'Billing is not available right now'
      );
    }
  }

  // The 402 answer for a payment PayPal refused; nothing is granted.
  private declined(reason?: string) {
    return billingError(
      402,
      'PAYMENT_DECLINED',
      'PayPal declined the payment',
      reason ? { reason } : {}
    );
  }
}

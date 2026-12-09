// PayPal subscriptions: the plans created at PayPal for the pricing tiers and the paid plan
// each account holds, mirrored from PayPal's own state.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PAYPAL_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';

export interface StoredSubscription {
  accountId: string;
  externalId: string;
  planKey: string;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  // What the subscriber was promised when they subscribed (see BillingSubscription in the schema).
  lockedPriceCents: number;
  lockedVideos: number;
  periodStart?: Date | null;
  pricePaidCents?: number | null;
  // The plan PayPal bills from the next period after a change (see BillingSubscription in the schema).
  pendingPlanKey?: string | null;
}

export interface StoredPlan {
  planKey: string;
  // The PayPal API host the plan was created on; null for a plan stored before it was recorded.
  environment: string | null;
  productId: string;
  planId: string;
  // The price the plan was created at (with its key it names the plan)
  priceCents: number;
  // The price PayPal charges on it now: never above `priceCents`, lowered when the config price drops
  chargedCents: number;
  currency: string;
}

// True when Prisma refused a write because a unique value is already taken.
const isUniqueViolation = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

@Injectable()
export class PaypalSubscriptionsRepository {
  constructor(
    private readonly _subscription: PrismaRepository<'billingSubscription'>,
    private readonly _plan: PrismaRepository<'paypalPlan'>,
    private readonly _account: PrismaRepository<'account'>
  ) {}

  // The subscription an account holds, or null.
  getByAccount(accountId: string) {
    return this._subscription.model.billingSubscription.findUnique({
      where: { accountId },
    });
  }

  // The subscription stored under a PayPal subscription id, or null.
  getByExternalId(externalId: string) {
    return this._subscription.model.billingSubscription.findUnique({
      where: { externalId },
    });
  }

  // Stores the account's subscription, replacing the one it held. Prisma's upsert reads then
  // inserts, so a concurrent first write is retried as an update of the winner's row.
  async save(subscription: StoredSubscription) {
    const data = { ...subscription, provider: PAYPAL_PROVIDER };
    try {
      return await this._subscription.model.billingSubscription.upsert({
        where: { accountId: subscription.accountId },
        create: data,
        update: data,
      });
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
      return this._subscription.model.billingSubscription.update({
        where: { accountId: subscription.accountId },
        data,
      });
    }
  }

  // The PayPal plan created for a plan key at a price in a PayPal environment, or null.
  getPlanAt(planKey: string, priceCents: number, environment: string) {
    return this._plan.model.paypalPlan.findUnique({
      where: {
        planKey_priceCents_environment: { planKey, priceCents, environment },
      },
    });
  }

  // The plans of a plan key in an environment and currency that charge more than a price.
  getPlansChargingMoreThan(
    planKey: string,
    environment: string,
    currency: string,
    priceCents: number
  ) {
    return this._plan.model.paypalPlan.findMany({
      where: { planKey, environment, currency, chargedCents: { gt: priceCents } },
      orderBy: { createdAt: 'asc' },
    });
  }

  // The PayPal plan with this PayPal plan id, or null.
  getPlanByPlanId(planId: string) {
    return this._plan.model.paypalPlan.findUnique({ where: { planId } });
  }

  // Stores the PayPal plan of a plan key at its price in its environment; a concurrent writer's row
  // is updated to these values.
  async savePlan(plan: StoredPlan & { environment: string }) {
    const where = {
      planKey_priceCents_environment: {
        planKey: plan.planKey,
        priceCents: plan.priceCents,
        environment: plan.environment,
      },
    };
    try {
      return await this._plan.model.paypalPlan.upsert({
        where,
        create: plan,
        update: plan,
      });
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
      return this._plan.model.paypalPlan.update({ where, data: plan });
    }
  }

  // Records the price PayPal now charges on a stored plan.
  setChargedCents(id: string, chargedCents: number) {
    return this._plan.model.paypalPlan.update({
      where: { id },
      data: { chargedCents },
    });
  }

  // Records the period a sale paid for and what it cost, on the subscription it belongs to.
  recordSale(
    externalId: string,
    sale: { periodStart: Date; pricePaidCents: number }
  ) {
    return this._subscription.model.billingSubscription.update({
      where: { externalId },
      data: sale,
    });
  }

  // Records the plan PayPal will bill from the next period, or null when there is none.
  setPendingPlan(accountId: string, pendingPlanKey: string | null) {
    return this._subscription.model.billingSubscription.update({
      where: { accountId },
      data: { pendingPlanKey },
    });
  }

  // Puts a subscription on a richer plan now (R9): its plan, price and videos are the new plan's, and the
  // new plan is what PayPal bills from the next period. What the upgrade cost (`paidCents`) is added to the
  // price paid for the period (R7), once: a repeat finds the plan already moved and only sets the plan again.
  async moveUp(
    accountId: string,
    plan: {
      planKey: string;
      lockedPriceCents: number;
      lockedVideos: number;
      paidCents: number;
    }
  ) {
    const { paidCents, ...locks } = plan;
    const data = { ...locks, pendingPlanKey: plan.planKey };
    const moved = await this._subscription.model.billingSubscription.updateMany({
      where: {
        accountId,
        pricePaidCents: { not: null },
        NOT: { planKey: plan.planKey },
      },
      data: { ...data, pricePaidCents: { increment: paidCents } },
    });
    if (!moved.count) {
      await this._subscription.model.billingSubscription.update({
        where: { accountId },
        data,
      });
    }
    await this.setPlanKey(accountId, plan.planKey);
  }

  // Sets the plan key an account is on.
  setPlanKey(accountId: string, planKey: string) {
    return this._account.model.account.update({
      where: { id: accountId },
      data: { planKey },
    });
  }
}

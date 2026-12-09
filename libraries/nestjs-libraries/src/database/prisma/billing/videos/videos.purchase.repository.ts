// Videos an account owner pays for once with PayPal: storing the orders (the price difference of an
// upgrade, and extra and single videos), whose videos are granted when the payment is captured, and reading
// what an order's price and last day depend on.
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';

export type VideoOrderStatus = 'CREATED' | 'APPROVED' | 'CAPTURED' | 'FAILED';

export interface NewVideoOrder {
  id: string;
  accountId: string;
  userId: string;
  kind: 'extra' | 'single' | 'upgrade';
  videos: number;
  unitPriceCents: number;
  priceCents: number;
  currency: string;
  planKey?: string;
  targetPlanKey?: string;
  periodStart?: Date | null;
  validUntil?: Date | null;
  paypalOrderId: string;
}

@Injectable()
export class VideosPurchaseRepository {
  constructor(
    private _order: PrismaRepository<'videoOrder' | 'billingSubscription'>,
    private _scope: MoneyScope
  ) {}

  // The paid plan an account holds, or null: what the rate of an extra video is read from (R7).
  subscription(accountId: string) {
    return this._order.model.billingSubscription.findUnique({
      where: { accountId },
      select: {
        planKey: true,
        status: true,
        currentPeriodEnd: true,
        lockedPriceCents: true,
        lockedVideos: true,
        periodStart: true,
        pricePaidCents: true,
      },
    });
  }

  // The day the newest plan videos of an account end, or null when it has none still to run (R11).
  async planVideosEnd(accountId: string, now: Date) {
    const bucket = await this._scope.run(accountId, (tx) =>
      tx.creditBucket.findFirst({
        where: { accountId, type: 'PLAN', expiresAt: { gt: now } },
        orderBy: { expiresAt: 'desc' },
        select: { expiresAt: true },
      })
    );
    return bucket?.expiresAt ?? null;
  }

  // Stores a new order in the CREATED state.
  create(order: NewVideoOrder) {
    return this._order.model.videoOrder.create({
      data: { ...order, status: 'CREATED' },
    });
  }

  // The account's order with this PayPal order id, or null (another account's order is not found).
  findForAccount(accountId: string, paypalOrderId: string) {
    return this._order.model.videoOrder.findFirst({
      where: { accountId, paypalOrderId },
    });
  }

  // The order a PayPal capture paid, or null.
  findByCapture(captureId: string) {
    return this._order.model.videoOrder.findUnique({ where: { captureId } });
  }

  // The order PayPal knows by the row id it was given as `custom_id`, or by its own order id.
  findByReference(
    rowId: string | undefined,
    paypalOrderId: string | undefined
  ) {
    const or = [
      ...(rowId ? [{ id: rowId }] : []),
      ...(paypalOrderId ? [{ paypalOrderId }] : []),
    ];
    if (!or.length) {
      return Promise.resolve(null);
    }
    return this._order.model.videoOrder.findFirst({ where: { OR: or } });
  }

  // Sets the order's state without touching its capture or grant.
  setStatus(id: string, status: VideoOrderStatus) {
    return this._order.model.videoOrder.update({
      where: { id },
      data: { status },
    });
  }

  // Records the capture the order was paid by; `grantedAt` is set once, when videos were granted.
  async markCaptured(id: string, captureId: string, granted: boolean) {
    await this._order.model.videoOrder.update({
      where: { id },
      data: { captureId, status: 'CAPTURED' },
    });
    if (granted) {
      await this._order.model.videoOrder.updateMany({
        where: { id, grantedAt: null },
        data: { grantedAt: new Date() },
      });
    }
    return this._order.model.videoOrder.findUniqueOrThrow({ where: { id } });
  }
}

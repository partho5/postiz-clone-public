// Videos balance and history: the buckets an account can spend from, its subscription, and the
// pages of its money movements with the AI edits they were spent on.
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';

@Injectable()
export class CreditBalanceRepository {
  constructor(
    private readonly _scope: MoneyScope,
    private readonly _subscription: PrismaRepository<'billingSubscription'>,
    private readonly _edit: PrismaRepository<'aiVideoEdit' | 'aiCaption'>
  ) {}

  // The buckets of an account that hold something to spend: credits left and not past their date.
  buckets(accountId: string, now: Date = new Date()) {
    return this._scope.run(accountId, (tx) =>
      tx.creditBucket.findMany({
        where: {
          accountId,
          remaining: { gt: 0 },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: {
          type: true,
          remaining: true,
          expiresAt: true,
          periodStart: true,
          createdAt: true,
        },
        orderBy: [
          { expiresAt: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'asc' },
        ],
      })
    );
  }

  // The paid plan an account holds, or null.
  subscription(accountId: string) {
    return this._subscription.model.billingSubscription.findUnique({
      where: { accountId },
      select: {
        status: true,
        planKey: true,
        pendingPlanKey: true,
        currentPeriodEnd: true,
        cancelAtPeriodEnd: true,
        lockedPriceCents: true,
        lockedVideos: true,
        periodStart: true,
        pricePaidCents: true,
      },
    });
  }

  // One page of the money movements of a workspace's history, newest first: every entry that belongs to no
  // charge (grants, write-offs) and the entries of this workspace's charges, with the charge and the bucket
  // each moved. `take` is the most rows to answer.
  entries(
    accountId: string,
    organizationId: string,
    cursor: string | undefined,
    take: number
  ) {
    return this._scope.run(accountId, (tx) =>
      tx.creditEntry.findMany({
        where: {
          accountId,
          OR: [{ ledgerId: null }, { ledger: { organizationId } }],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        select: {
          id: true,
          kind: true,
          delta: true,
          createdAt: true,
          ledgerId: true,
          ledger: { select: { status: true, metadata: true } },
          bucket: {
            select: { type: true, expiresAt: true, unitPriceCents: true },
          },
        },
      })
    );
  }

  // The length, level and caption id of these AI edits of a workspace.
  edits(organizationId: string, ids: string[]) {
    return this._edit.model.aiVideoEdit.findMany({
      where: { organizationId, id: { in: ids } },
      select: { id: true, sourceSeconds: true, level: true, aiCaptionId: true },
    });
  }

  // The titles of these captions of a workspace; a caption without a title is left out.
  captionTitles(organizationId: string, ids: string[]) {
    return this._edit.model.aiCaption.findMany({
      where: { organizationId, id: { in: ids }, title: { not: null } },
      select: { id: true, title: true },
    });
  }
}

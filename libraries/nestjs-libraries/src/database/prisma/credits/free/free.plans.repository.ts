// Free video plans (set TSF): the ledger of the free AI video plans, one row per planning session.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  PrismaRepository,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// The lock every start of a free plan takes inside its transaction. One lock for all starts keeps the per-phone,
// per-account and daily counts exact (starts are few: the daily cap is a few hundred), so no race lets two starts
// pass on the last plan.
const RESERVE_LOCK = 7461002;

// The outcome of a reserve: taken, or the reason it was refused.
export type ReserveOutcome =
  | { reserved: true }
  | { reserved: false; reason: 'USED' | 'PAUSED' };

// What a reserve is checked against.
export interface ReserveRequest {
  deviceId: string;
  accountId: string | null;
  sessionId: string;
  // The most plans this caller may have (signed out or signed in limit)
  limit: number;
  // The most starts of everyone together since `dayStart`
  dailyCap: number;
  dayStart: Date;
}

// Counts of the non-refunded uses of a phone, with the account when there is one.
function ownUses(deviceId: string, accountId: string | null): Prisma.FreePlanUseWhereInput {
  return {
    refundedAt: null,
    OR: [{ deviceId }, ...(accountId ? [{ accountId }] : [])],
  };
}

@Injectable()
export class FreePlansRepository {
  // Receives the Prisma repository for `freePlanUse` and the transaction runner.
  constructor(
    private _freePlanUse: PrismaRepository<'freePlanUse'>,
    private _transaction: PrismaTransaction
  ) {}

  // The plans this phone, or this account (every row of it, from any phone), has used and not had given back.
  used(deviceId: string, accountId: string | null) {
    return this._freePlanUse.model.freePlanUse.count({
      where: ownUses(deviceId, accountId),
    });
  }

  // The plans everyone together started since `since` and did not have given back.
  startedSince(since: Date) {
    return this._freePlanUse.model.freePlanUse.count({
      where: { refundedAt: null, createdAt: { gte: since } },
    });
  }

  // Takes one plan: under one lock, re-checks the caller's count and the daily cap, then writes the row. A session
  // that already has its row (a retry) is reserved as it is.
  reserve(request: ReserveRequest): Promise<ReserveOutcome> {
    return this._transaction.model.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${RESERVE_LOCK}::bigint)`;
      const existing = await tx.freePlanUse.findUnique({
        where: { sessionId: request.sessionId },
        select: { id: true },
      });
      if (existing) {
        return { reserved: true as const };
      }
      const used = await tx.freePlanUse.count({
        where: ownUses(request.deviceId, request.accountId),
      });
      if (used >= request.limit) {
        return { reserved: false as const, reason: 'USED' as const };
      }
      const today = await tx.freePlanUse.count({
        where: { refundedAt: null, createdAt: { gte: request.dayStart } },
      });
      if (today >= request.dailyCap) {
        return { reserved: false as const, reason: 'PAUSED' as const };
      }
      await tx.freePlanUse.create({
        data: {
          deviceId: request.deviceId,
          accountId: request.accountId,
          sessionId: request.sessionId,
        },
      });
      return { reserved: true as const };
    });
  }

  // Gives the plan of the session back; true only when a plan was given back now.
  async refund(sessionId: string) {
    const { count } = await this._freePlanUse.model.freePlanUse.updateMany({
      where: { sessionId, refundedAt: null },
      data: { refundedAt: new Date() },
    });
    return count === 1;
  }

  // Ties the phone's plans that have no account yet to the account that signed in on it.
  async attachDevice(deviceId: string, accountId: string) {
    await this._freePlanUse.model.freePlanUse.updateMany({
      where: { deviceId, accountId: null },
      data: { accountId },
    });
  }
}

// Free allowances (R19 to R21): the free uses of the five tools and the link of a phone to an account.
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

@Injectable()
export class FreeAllowanceRepository {
  // Receives the Prisma repositories for `freeToolUse` and `deviceAccount`.
  constructor(
    private readonly _freeToolUse: PrismaRepository<'freeToolUse'>,
    private readonly _deviceAccount: PrismaRepository<'deviceAccount'>
  ) {}

  // Links the phone to the account (a phone that signs in as someone else moves to them) and keeps its trial flag.
  upsertDevice(deviceId: string, accountId: string) {
    return this._deviceAccount.model.deviceAccount.upsert({
      where: { deviceId },
      create: { deviceId, accountId },
      update: { accountId },
    });
  }

  // Marks the phone as the one that got the trial; true only for the caller that flipped it, so two parallel
  // sign-ins of one phone cannot both grant.
  async claimTrial(deviceId: string) {
    const { count } = await this._deviceAccount.model.deviceAccount.updateMany({
      where: { deviceId, trialGranted: false },
      data: { trialGranted: true },
    });
    return count === 1;
  }

  // Gives the phone's trial mark back, when the grant did not happen (the account already had its trial).
  async unclaimTrial(deviceId: string) {
    await this._deviceAccount.model.deviceAccount.updateMany({
      where: { deviceId },
      data: { trialGranted: false },
    });
  }

  // The unreleased uses of each tool: on this phone alone, or, with an account, on the account and on every phone
  // linked to it (R20). Tools in `monthlyTools` count only rows created in the current UTC month.
  async usedByTool(
    deviceId: string,
    accountId: string | null,
    monthlyTools: readonly string[] = []
  ) {
    const devices = accountId
      ? (
          await this._deviceAccount.model.deviceAccount.findMany({
            where: { accountId },
            select: { deviceId: true },
          })
        ).map((row) => row.deviceId)
      : [];
    const scope = [
      { deviceId },
      ...(accountId ? [{ deviceId: { in: devices } }, { accountId }] : []),
    ];
    const hasMonthly = monthlyTools.length > 0;
    const lifetimeRows = await this._freeToolUse.model.freeToolUse.groupBy({
      by: ['tool'],
      where: {
        releasedAt: null,
        ...(hasMonthly ? { tool: { notIn: [...monthlyTools] } } : {}),
        OR: scope,
      },
      _count: { _all: true },
    });
    const counts = new Map<string, number>(
      lifetimeRows.map((row) => [row.tool, row._count._all])
    );
    if (hasMonthly) {
      const now = new Date();
      const monthStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
      );
      const monthlyRows = await this._freeToolUse.model.freeToolUse.groupBy({
        by: ['tool'],
        where: {
          releasedAt: null,
          tool: { in: [...monthlyTools] },
          createdAt: { gte: monthStart },
          OR: scope,
        },
        _count: { _all: true },
      });
      for (const row of monthlyRows) {
        counts.set(row.tool, row._count._all);
      }
    }
    return counts;
  }

  // One use per tool of one recording; a use already recorded stays as it is.
  async record(
    deviceId: string,
    accountId: string | null,
    recordingKey: string,
    tools: string[]
  ) {
    await this._freeToolUse.model.freeToolUse.createMany({
      data: tools.map((tool) => ({ deviceId, accountId, tool, recordingKey })),
      skipDuplicates: true,
    });
  }

  // Gives back every use of the recording (the post-recording Undo).
  async release(deviceId: string, recordingKey: string) {
    await this._freeToolUse.model.freeToolUse.updateMany({
      where: { deviceId, recordingKey, releasedAt: null },
      data: { releasedAt: new Date() },
    });
  }
}

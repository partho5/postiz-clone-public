// Free allowances (R19 to R21): the three free AI edits of an account's first sign-in, and the three free
// recordings of each of the five tools, counted against the phone and then against the account.
import { Injectable, Logger } from '@nestjs/common';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { CreditGrantsService } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.service';
import { FreePlansService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreeAllowanceRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.allowance.repository';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  FeatureKey,
  MONTHLY_FREE_TOOL_KEYS,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';

// One tool's count (C7): `limit` null is unlimited.
export interface FreeToolCount {
  used: number;
  limit: number | null;
}

// What every free-tools route answers (C7).
export interface FreeToolCounts {
  tools: Record<string, FreeToolCount>;
}

@Injectable()
export class FreeAllowanceService {
  private readonly _logger = new Logger(FreeAllowanceService.name);

  constructor(
    private _freeAllowanceRepository: FreeAllowanceRepository,
    private _accountsService: AccountsService,
    private _creditGrantsService: CreditGrantsService,
    private _pricingService: PricingService,
    private _entitlementsService: EntitlementsService,
    private _freePlansService: FreePlansService
  ) {}

  // Links the phone to the account of the user who just signed in on it; a user without an account is left alone.
  async linkUserDevice(deviceId: string, userId: string) {
    const account = await this._accountsService.getAccountByOwner(userId);
    if (account) {
      await this.linkDevice(deviceId, account.id);
    }
  }

  // Links the phone to the account, ties the free video plans the phone made signed out to the account, then grants
  // the trial AI edits when they are due.
  async linkDevice(deviceId: string, accountId: string) {
    await this._freeAllowanceRepository.upsertDevice(deviceId, accountId);
    try {
      await this._freePlansService.attachDevice(deviceId, accountId);
    } catch (err) {
      // a problem with the free plan ledger never blocks the sign-in or the trial AI edits
      this._logger.error(
        `free plans: could not tie the phone's plans to the account: ${(err as Error).message}`
      );
    }
    await this.grantTrialIfDue(deviceId, accountId);
  }

  // The trial (R21) goes once to an account and once to a phone: the phone is marked first, and the account's own
  // grant key (`trial:<accountId>`) makes the grant itself happen once. A phone whose account already had its trial
  // is not marked, so it can still bring a new account its trial.
  private async grantTrialIfDue(deviceId: string, accountId: string) {
    if (!(await this._freeAllowanceRepository.claimTrial(deviceId))) {
      return;
    }
    try {
      const { created } = await this._creditGrantsService.grantUntil(accountId, {
        type: 'TRIAL',
        source: 'TRIAL',
        note: 'free trial',
        amount:
          this._pricingService.free().aiEditVideos *
          this._pricingService.levelCredits('heavy'),
        expiresAt: null,
        grantKey: `trial:${accountId}`,
      });
      if (!created) {
        await this._freeAllowanceRepository.unclaimTrial(deviceId);
      }
    } catch (err) {
      await this._freeAllowanceRepository.unclaimTrial(deviceId);
      throw err;
    }
  }

  // The count of each of the five tools for this phone, or for the signed-in user's account and all its phones.
  async toolCounts(deviceId: string, userId?: string): Promise<FreeToolCounts> {
    const { accountId, unlimited } = await this.callerOf(userId);
    return this.counts(deviceId, accountId, unlimited);
  }

  // Records that one recording used these tools, once per tool however often it is sent. A tool the caller has
  // without limit is not recorded, so a paid recording never uses up the free ones after a plan ends.
  async use(
    deviceId: string,
    recordingKey: string,
    tools: string[],
    userId?: string
  ): Promise<FreeToolCounts> {
    const { accountId, unlimited } = await this.callerOf(userId);
    const counted = [...new Set(tools)].filter(
      (tool) => !unlimited.includes(tool as FeatureKey)
    );
    if (counted.length) {
      await this._freeAllowanceRepository.record(
        deviceId,
        accountId,
        recordingKey,
        counted
      );
    }
    return this.counts(deviceId, accountId, unlimited);
  }

  // Gives back every use of the recording the user discarded through the post-recording Undo.
  async release(
    deviceId: string,
    recordingKey: string,
    userId?: string
  ): Promise<FreeToolCounts> {
    await this._freeAllowanceRepository.release(deviceId, recordingKey);
    return this.toolCounts(deviceId, userId);
  }

  // The caller's own account and the features it has without a count: its plan's, and the five tools while a bought
  // video is valid. An anonymous caller has no account and no plan.
  private async callerOf(userId?: string) {
    if (!userId) {
      return { accountId: null, unlimited: [] as FeatureKey[] };
    }
    const [account, plan] = await Promise.all([
      this._accountsService.getAccountByOwner(userId),
      this._entitlementsService.planFor(userId, null),
    ]);
    return {
      accountId: account?.id ?? null,
      unlimited: await this._entitlementsService.featuresFor(userId, null, plan),
    };
  }

  // Every free tool with its count, capped at the free limit unless the tool has none.
  private async counts(
    deviceId: string,
    accountId: string | null,
    unlimited: FeatureKey[]
  ): Promise<FreeToolCounts> {
    const used = await this._freeAllowanceRepository.usedByTool(
      deviceId,
      accountId,
      MONTHLY_FREE_TOOL_KEYS
    );
    const { tools, toolRecordings } = this._pricingService.free();
    return {
      tools: Object.fromEntries(
        tools.map((tool): [string, FreeToolCount] => {
          const count = used.get(tool) ?? 0;
          return unlimited.includes(tool)
            ? [tool, { used: count, limit: null }]
            : [tool, { used: Math.min(count, toolRecordings), limit: toolRecordings }];
        })
      ),
    };
  }
}

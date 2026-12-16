// Free video plans (set TSF): the free AI video plans (the Instant video plan) of a phone and of an account. Signed
// out, a phone has `signedOut` plans; signed in, the account (and the phone) has `total` plans, the signed-out ones
// counted in. Once, never renewed. The limits are server settings (FreePlansSettings), not code.
import { HttpException, Injectable } from '@nestjs/common';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { FreePlansRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.repository';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';

// The phone ids the app sends are UUIDs (`tracker/DeviceId`), the same as the query of GET /free-plans.
const DEVICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The phone id of a request, exactly as the app sent it (the same text GET /free-plans counts under): a UUID, else 400
// DEVICE_ID_INVALID. Used by the guest routes and by the signed-in free plans.
export function validDeviceId(deviceId: unknown): string {
  if (typeof deviceId !== 'string' || !DEVICE_ID.test(deviceId.trim())) {
    throw new HttpException({ statusCode: 400, code: 'DEVICE_ID_INVALID' }, 400);
  }
  return deviceId.trim();
}

// The body of GET /free-plans.
export interface FreePlansState {
  limitSignedOut: number;
  limitTotal: number;
  used: number;
  left: number;
  signedIn: boolean;
  // The account has the weekly plan feature (`content_plan`): no count applies to it
  unlimited: boolean;
  // Guest plans are open: Play Integrity is configured on the server
  guestAvailable: boolean;
  cloudProjectNumber: string | null;
  pausedToday: boolean;
}

// The codes of the free plan errors (the API contract) and their statuses.
const STATUS_OF = {
  FREE_PLANS_USED: 403,
  INTEGRITY_FAILED: 403,
  FREE_PLAN_REVISIONS_USED: 403,
  FREE_PLANS_PAUSED: 503,
  GUEST_UNAVAILABLE: 503,
} as const;
export type FreePlansErrorCode = keyof typeof STATUS_OF;

// A refusal of a free plan: 403 FREE_PLANS_USED, INTEGRITY_FAILED or FREE_PLAN_REVISIONS_USED; 503 FREE_PLANS_PAUSED or
// GUEST_UNAVAILABLE.
export class FreePlansException extends HttpException {
  constructor(public readonly code: FreePlansErrorCode) {
    super({ code }, STATUS_OF[code]);
  }
}

@Injectable()
export class FreePlansService {
  constructor(
    private _freePlansRepository: FreePlansRepository,
    private _settings: FreePlansSettings,
    private _accountsService: AccountsService,
    private _entitlementsService: EntitlementsService
  ) {}

  // The answer of GET /free-plans for this phone and, with a user, that user's account.
  async stateOf(deviceId: string, userId?: string): Promise<FreePlansState> {
    const { accountId, unlimited } = await this.callerOf(userId);
    const signedIn = accountId !== null;
    const limit = signedIn ? this._settings.total : this._settings.signedOut;
    const [used, today] = await Promise.all([
      this._freePlansRepository.used(deviceId, accountId),
      this._freePlansRepository.startedSince(this.dayStart()),
    ]);
    const guestAvailable = this._settings.guestAvailable;
    return {
      limitSignedOut: this._settings.signedOut,
      limitTotal: this._settings.total,
      used,
      left: Math.max(0, limit - used),
      signedIn,
      unlimited,
      guestAvailable,
      cloudProjectNumber: guestAvailable
        ? this._settings.integrityProjectNumber
        : null,
      pausedToday: today >= this._settings.dailyCap,
    };
  }

  // Takes one free plan for the session, before the AI is called. The check and the write happen under one lock, so
  // the last plan and the daily cap cannot be passed twice. A signed-in caller (an account) has the total limit, a
  // guest the signed-out one. Throws 403 FREE_PLANS_USED or 503 FREE_PLANS_PAUSED. A session reserved twice counts
  // once.
  async reserve(
    deviceId: string,
    accountId: string | null,
    sessionId: string
  ): Promise<void> {
    const outcome = await this._freePlansRepository.reserve({
      deviceId,
      accountId,
      sessionId,
      limit: accountId ? this._settings.total : this._settings.signedOut,
      dailyCap: this._settings.dailyCap,
      dayStart: this.dayStart(),
    });
    if (!outcome.reserved) {
      // `in`, not `!outcome.reserved`, narrows the union: the backend builds with strictNullChecks off
      throw new FreePlansException(
        'reason' in outcome && outcome.reason === 'USED' ? 'FREE_PLANS_USED' : 'FREE_PLANS_PAUSED'
      );
    }
  }

  // Gives the plan back when the AI call of the session failed; a plan given back does not count again.
  refund(sessionId: string) {
    return this._freePlansRepository.refund(sessionId);
  }

  // A phone that signed in: its plans made signed out now belong to the account too.
  attachDevice(deviceId: string, accountId: string) {
    return this._freePlansRepository.attachDevice(deviceId, accountId);
  }

  // The most revisions one free session allows (FREE_PLAN_REVISIONS).
  get revisionLimit() {
    return this._settings.revisions;
  }

  // A free session may ask for a new proposal (revise) only while it has used fewer than `revisionLimit` revisions. The
  // proposal version is 1 for the first proposal and grows by one with each revise, so revisions so far = version - 1.
  // Throws 403 FREE_PLAN_REVISIONS_USED. Shared by the guest routes (TSF-02) and the signed-in free sessions (TSF-03).
  assertReviseAllowed(proposalVersion: number) {
    if (proposalVersion - 1 >= this._settings.revisions) {
      throw new FreePlansException('FREE_PLAN_REVISIONS_USED');
    }
  }

  // A free session writes its first proposal once: a second propose (it would be one more AI call that no revision count
  // sees) is refused 409 PROPOSAL_STALE. A first propose that failed leaves the version at 0, so it may be tried again.
  assertProposeAllowed(proposalVersion: number) {
    if (proposalVersion > 0) {
      throw new HttpException({ statusCode: 409, code: 'PROPOSAL_STALE' }, 409);
    }
  }

  // The account of a signed-in user (the one the free plans count under, as `stateOf` finds it); null when it has none, and
  // then the plans count under the phone with the signed-out limit.
  async accountIdOf(userId: string): Promise<string | null> {
    return (await this._accountsService.getAccountByOwner(userId))?.id ?? null;
  }

  // The start of today in UTC.
  private dayStart() {
    const now = new Date();
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
  }

  // The caller's account and whether it has the weekly plan feature; no user is a guest with neither.
  private async callerOf(userId?: string) {
    if (!userId) {
      return { accountId: null, unlimited: false };
    }
    const [account, plan] = await Promise.all([
      this._accountsService.getAccountByOwner(userId),
      this._entitlementsService.planFor(userId, null),
    ]);
    const features = await this._entitlementsService.featuresFor(
      userId,
      null,
      plan
    );
    return {
      accountId: account?.id ?? null,
      unlimited: features.includes('content_plan'),
    };
  }
}

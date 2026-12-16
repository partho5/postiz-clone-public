// Free video plans (set TSF): who may use the instant video plan routes. The routes used to name the `content_plan` feature
// and nothing else. A signed-in account without it may now use the free path: it starts a session on a free video plan
// (counted before any AI call) and then reaches only the sessions that were started so. Everything else about the feature
// stays as it was, down to the refusal. The decision is made here, route by route, and not in the feature guard, because it
// depends on the session the route names; the guard and the decorator of every other route are not touched.
import { Injectable, Logger } from '@nestjs/common';
import { User } from '@prisma/client';
import {
  DEFAULT_PLAN_KEY,
  FeatureKey,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { PlanOrganization } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import {
  ContentPlanSessionService,
  SessionStartOptions,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service';
import {
  FreePlansService,
  validDeviceId,
} from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FeatureNotInPlanException } from '@gitroom/backend/services/auth/scopes/feature.exceptions';

// The feature the instant video plan routes need; a request that lacks it may still use the free path.
const FEATURE: FeatureKey = 'content_plan';

// How a request is let through: with the feature (nothing changes), or on the free path (the caps of a free session apply).
export interface InstantAccess {
  free: boolean;
}

@Injectable()
export class InstantPlanAccess {
  private readonly _logger = new Logger(InstantPlanAccess.name);

  // Receives the services that tell the plan of the request, read a session and book the free plans.
  constructor(
    private _entitlementsService: EntitlementsService,
    private _pricingService: PricingService,
    private _sessionService: ContentPlanSessionService,
    private _freePlansService: FreePlansService
  ) {}

  // Lets the request through, or throws the same 403 FEATURE_NOT_IN_PLAN the feature guard throws. With the feature: not
  // free. Without it: free only for a signed-in user (an API key or an OAuth-app token has none) and, when the route names a
  // session, only when that session of the workspace was started on a free plan. The same refusal for every other case, so a
  // session of the workspace that is not free is not told apart from an unknown one.
  async resolve(
    org: PlanOrganization,
    user: User | undefined,
    sessionId?: string
  ): Promise<InstantAccess> {
    if (await this.hasFeature(org, user)) {
      return { free: false };
    }
    if (
      user &&
      (sessionId === undefined || (await this._sessionService.isFreeGrant(org, sessionId)))
    ) {
      return { free: true };
    }
    throw this.refusal();
  }

  // What a free start passes to the session service: the phone id of the request (400 DEVICE_ID_INVALID unless it is a
  // UUID), the free plan reserved for the account under that phone before the session row and the AI exist (403
  // FREE_PLANS_USED, 503 FREE_PLANS_PAUSED), and given back only when the start fails after that.
  async freeStart(user: User, deviceIdHeader: unknown): Promise<SessionStartOptions> {
    const deviceId = validDeviceId(deviceIdHeader);
    const accountId = await this._freePlansService.accountIdOf(user.id);
    return {
      freeGrant: true,
      gate: {
        before: (sessionId) => this._freePlansService.reserve(deviceId, accountId, sessionId),
        failed: async (sessionId) => {
          const given = await this._freePlansService.refund(sessionId);
          this._logger.warn(`free plans: signed-in start failed, plan given back=${given} session=${sessionId}`);
        },
      },
    };
  }

  // The same test the feature guard makes: the plan of the user and of the workspace together, and no read at all when the
  // feature belongs to the default plan.
  private async hasFeature(org: PlanOrganization, user: User | undefined) {
    if (this._pricingService.requiredPlan(FEATURE) === DEFAULT_PLAN_KEY) {
      return true;
    }
    return this._entitlementsService.has(user?.id ?? null, org.id, FEATURE);
  }

  // The refusal of the feature guard.
  private refusal() {
    return new FeatureNotInPlanException(
      FEATURE,
      this._pricingService.requiredPlan(FEATURE),
      this._pricingService.featureRefusal(FEATURE).message
    );
  }
}

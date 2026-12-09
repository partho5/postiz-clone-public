// Paid features (api.entitlements): which plan a request has, and so which features it may use.
import { Injectable } from '@nestjs/common';
import {
  DEFAULT_PLAN_KEY,
  FEATURE_KEYS,
  FeatureKey,
  PlanKey,
  PostTier,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import {
  PlansCatalogue,
  PricingService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsRepository } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.repository';
import {
  EntitlementClaims,
  EntitlementTokenSigner,
} from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlement.token.signer';

// How long the app should wait before asking again, in seconds (it refreshes about every 6 hours while online).
export const REFRESH_AFTER_SECONDS = 6 * 60 * 60;

// The device that asks: its user, its session (the `sid` of the token) and the workspace the call is for.
export interface EntitlementsCaller {
  userId: string;
  sessionId: string;
  organizationId: string | null;
}

// What GET /entitlements answers (C1): the signed token, the plan, the features it grants and the Plans sheet.
export interface EntitlementsResponse {
  token: string;
  plan: PlanKey;
  planName: string;
  postTier: PostTier;
  features: FeatureKey[];
  refreshAfter: number;
  catalogue: PlansCatalogue;
}

@Injectable()
export class EntitlementsService {
  constructor(
    private _entitlementsRepository: EntitlementsRepository,
    private _pricingService: PricingService,
    private _entitlementTokenSigner: EntitlementTokenSigner
  ) {}

  // The plan of a request: the better of the user's own account and the account that owns the
  // workspace, so a payer keeps their features in any workspace and a member of a paid workspace gets
  // its features there. No user (an API key, an anonymous call) leaves the workspace's plan, and neither
  // leaves FREE. Read from the database on every call and never cached, so a plan that was just
  // confirmed shows on the next call. Whether the user belongs to the workspace is for the caller to check.
  async planFor(
    userId: string | null,
    organizationId: string | null
  ): Promise<PlanKey> {
    const plans = await Promise.all([
      userId ? this._entitlementsRepository.ownPlan(userId) : null,
      organizationId
        ? this._entitlementsRepository.workspacePlan(organizationId)
        : null,
    ]);
    let best: PlanKey = DEFAULT_PLAN_KEY;
    for (const plan of plans) {
      if (
        plan &&
        this._pricingService.planRank(plan) >
          this._pricingService.planRank(best)
      ) {
        best = this._pricingService.currentKey(plan);
      }
    }
    return best;
  }

  // Every feature this request may use: those the plan grants, plus the five tools and the custom background
  // while the user's account or the workspace's holds a valid single video (R22). An anonymous call has no
  // account to read, so it has the plan's features alone.
  async featuresFor(
    userId: string | null,
    organizationId: string | null,
    plan: PlanKey
  ): Promise<FeatureKey[]> {
    const granted = this._pricingService.featuresFor(plan);
    if (
      (!userId && !organizationId) ||
      !(await this._entitlementsRepository.hasValidSingle(
        userId,
        organizationId
      ))
    ) {
      return granted;
    }
    const single = this._pricingService.singleFeatures();
    return FEATURE_KEYS.filter(
      (feature) => granted.includes(feature) || single.includes(feature)
    );
  }

  // Whether this request may use the feature.
  async has(
    userId: string | null,
    organizationId: string | null,
    feature: FeatureKey
  ): Promise<boolean> {
    const plan = await this.planFor(userId, organizationId);
    // A plan that grants it needs no read of the single videos
    if (this._pricingService.featuresFor(plan).includes(feature)) {
      return true;
    }
    return (await this.featuresFor(userId, organizationId, plan)).includes(
      feature
    );
  }

  // The signed token for a device and the answer that goes with it; no caller is an anonymous request, which
  // gets FREE and a token without session, user or workspace. A signed-in token always carries its session.
  async issue(
    caller: EntitlementsCaller | null
  ): Promise<EntitlementsResponse> {
    const userId = caller?.userId ?? null;
    const organizationId = caller?.organizationId ?? null;
    const plan = await this.planFor(userId, organizationId);
    const features = await this.featuresFor(userId, organizationId, plan);
    const claims: EntitlementClaims = { plan, features };
    if (caller) {
      claims.sid = caller.sessionId;
      claims.sub = caller.userId;
      if (caller.organizationId) {
        claims.ws = caller.organizationId;
      }
    }
    const { name, postTier } = this._pricingService.requirePlan(plan);
    return {
      token: this._entitlementTokenSigner.sign(claims),
      plan,
      planName: name,
      postTier,
      features,
      refreshAfter: REFRESH_AFTER_SECONDS,
      catalogue: this._pricingService.catalogue(plan),
    };
  }
}

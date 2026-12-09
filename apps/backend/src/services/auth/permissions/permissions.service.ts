import { Ability, AbilityBuilder, AbilityClass } from '@casl/ability';
import { Injectable } from '@nestjs/common';
import { AbilityPolicy } from '@gitroom/backend/services/auth/permissions/permissions.ability';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from './permission.exception.class';
import { FeatureKey } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';

export type AppAbility = Ability<[AuthorizationActions, Sections]>;

// The feature of the plan that each section needs; a section not listed here is open to every plan.
const SECTION_FEATURES: Partial<Record<Sections, FeatureKey>> = {
  [Sections.TEAM_MEMBERS]: 'team_members',
  [Sections.WEBHOOKS]: 'webhooks',
  [Sections.AI]: 'ai_agent',
  [Sections.AI_POST_TEXT]: 'ai_post_text',
  [Sections.PLUGS]: 'plugs',
};

@Injectable()
export class PermissionsService {
  constructor(
    private _entitlementsService: EntitlementsService,
    private _pricingService: PricingService
  ) {}

  // Builds the rules of a request: every section is open, except the sections of a feature the plan of the
  // workspace's account does not have (R29, R30).
  async check(
    orgId: string,
    created_at: Date,
    permission: 'USER' | 'ADMIN' | 'SUPERADMIN',
    requestedPermission: Array<[AuthorizationActions, Sections]>,
    refreshChannelId?: string
  ) {
    const { can, build } = new AbilityBuilder<
      Ability<[AuthorizationActions, Sections]>
    >(Ability as AbilityClass<AppAbility>);

    const has = new Map<FeatureKey, boolean>();
    for (const [action, section] of requestedPermission) {
      const feature = SECTION_FEATURES[section];
      if (feature && !has.has(feature)) {
        has.set(
          feature,
          await this._entitlementsService.has(null, orgId, feature)
        );
      }
      if (!feature || has.get(feature)) {
        can(action, section);
      }
    }

    return build({
      detectSubjectType: (item) =>
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore
        item.constructor,
    });
  }

  // The refusal of a policy the ability denied: names the feature, the lowest plan that has it and the sentence.
  refusal([, section]: AbilityPolicy) {
    return new SubscriptionException(
      this._pricingService.featureRefusal(SECTION_FEATURES[section]!)
    );
  }

  // Refuses (402) a feature the workspace's plan lacks, for a route that decides inside its handler.
  async assertFeature(orgId: string, feature: FeatureKey) {
    if (!(await this._entitlementsService.has(null, orgId, feature))) {
      throw new SubscriptionException(
        this._pricingService.featureRefusal(feature)
      );
    }
  }
}

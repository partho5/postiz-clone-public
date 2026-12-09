import { HttpException, HttpStatus } from '@nestjs/common';
import {
  FeatureKey,
  PlanKey,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

export enum Sections {
  CHANNEL = 'channel',
  TEAM_MEMBERS = 'team_members',
  AI = 'ai',
  AI_POST_TEXT = 'ai_post_text',
  ADMIN = 'admin',
  WEBHOOKS = 'webhooks',
  PLUGS = 'plugs',
}

export enum AuthorizationActions {
  Create = 'create',
  Read = 'read',
  Update = 'update',
  Delete = 'delete',
}

// What a request is told when its plan lacks the feature of a section: the feature, the lowest plan that has it
// and one plain sentence (from the pricing file).
export interface FeatureRefusal {
  code: 'FEATURE_NOT_IN_PLAN';
  feature: FeatureKey;
  requiredPlan: PlanKey;
  message: string;
}

export class SubscriptionException extends HttpException {
  constructor(refusal: FeatureRefusal) {
    super(refusal, HttpStatus.PAYMENT_REQUIRED);
  }
}

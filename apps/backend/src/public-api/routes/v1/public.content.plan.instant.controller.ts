// Content plan, phone side: the public routes of the instant video plan. They hand the phone the planning sessions of the
// kinds `video_set` (the owner's raw idea becomes one video or a few inside the running weekly plan) and `video_set_free`
// (the same without a weekly plan: the videos belong to no week and are saved on the phone only); the session service and
// its rules are the web routes' own, nothing is planned differently here.
import { Body, Controller, Get, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import * as Sentry from '@sentry/nestjs';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { AdminRequiredException } from '@gitroom/nestjs-libraries/database/prisma/brands/brands.service';
import {
  ContentPlanService,
  PlanNotFoundException,
  PlanOrganization,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { ContentPlanSessionService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service';
import {
  PlanSessionView,
  VIDEO_SET_FREE_KIND,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';
import { RequireScope } from '@gitroom/backend/services/auth/scopes/require.scope';
import { RequireFeature } from '@gitroom/backend/services/auth/scopes/require.feature';
import { ScopeGuard } from '@gitroom/backend/services/auth/scopes/scope.guard';
import { FeatureGuard } from '@gitroom/backend/services/auth/scopes/feature.guard';

// The kinds of session the phone runs: a video inside the weekly plan, and a video without one. The phone never sends a
// kind; the start route chooses it.
const VIDEO_SET = 'video_set';
const PHONE_KINDS = [VIDEO_SET, VIDEO_SET_FREE_KIND];

// `/public/v1/content-plan/instant`: reads are open to any member's device, writes to an admin of the workspace (as on the
// web). A session of a kind other than the two above is a 404 on every route, so the phone can never drive a plan setup session.
@ApiTags('Public API')
@Controller('/public/v1')
@UseGuards(ScopeGuard, FeatureGuard)
export class PublicContentPlanInstantController {
  // Receives the service that runs the planning sessions and the one that owns the content plan (it reads the new videos
  // and tells whether the weekly plan is active).
  constructor(
    private _contentPlanSessionService: ContentPlanSessionService,
    private _contentPlanService: ContentPlanService
  ) {}

  // The open instant video session of either kind (so the phone can resume it), or null.
  @Get('/content-plan/instant/sessions/open')
  @RequireScope('posts:read')
  @RequireFeature('content_plan')
  openSession(@GetOrgFromRequest() org: PlanOrganization): Promise<PlanSessionView | null> {
    Sentry.metrics.count('public_api-request', 1);
    return this._contentPlanSessionService.openOf(org, PHONE_KINDS);
  }

  // A session of the workspace with its current round or proposal; 404 SESSION_NOT_FOUND for one of another kind.
  @Get('/content-plan/instant/sessions/:id')
  @RequireScope('posts:read')
  @RequireFeature('content_plan')
  session(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    return this.videoSetSession(org, id);
  }

  // Starts an instant video session from the owner's first text and answers its first round; the kind is `video_set` when
  // the workspace's weekly plan is ACTIVE and `video_set_free` otherwise, whatever the body says; admins only.
  @Post('/content-plan/instant/sessions')
  @HttpCode(200)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async startSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Body() body: unknown
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {};
    const kind = (await this._contentPlanService.hasActivePlan(org)) ? VIDEO_SET : VIDEO_SET_FREE_KIND;
    return this._contentPlanSessionService.start(org, { ...fields, kind });
  }

  // Sends the answers and the edited summary of a round and answers the next one; admins only.
  @Post('/content-plan/instant/sessions/:id/answer')
  @HttpCode(200)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async answerSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    await this.videoSetSession(org, id);
    return this._contentPlanSessionService.answer(org, id, body);
  }

  // Starts writing the video; the phone polls the session until it is PROPOSED; admins only.
  @Post('/content-plan/instant/sessions/:id/propose')
  @HttpCode(202)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async proposeSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    await this.videoSetSession(org, id);
    return this._contentPlanSessionService.propose(org, id, body);
  }

  // Starts writing a new proposal from the owner's feedback; admins only.
  @Post('/content-plan/instant/sessions/:id/revise')
  @HttpCode(202)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async reviseSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    await this.videoSetSession(org, id);
    return this._contentPlanSessionService.revise(org, id, body);
  }

  // Adds the proposed videos to the plan, with the owner's date edits, and answers the ended session with the ids of the
  // new videos in date order (each is the `id` of a video in `GET /public/v1/content-plan/week`); admins only. A session
  // without a weekly plan creates nothing on the server, so its ids are `[]` and the phone saves the videos itself.
  @Post('/content-plan/instant/sessions/:id/confirm')
  @HttpCode(200)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async confirmSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string,
    @Body() body: unknown
  ): Promise<{ session: PlanSessionView; dayIds: string[] }> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    await this.videoSetSession(org, id);
    const session = await this._contentPlanSessionService.confirm(org, id, body);
    return { session, dayIds: await this._contentPlanService.sessionVideoIds(id) };
  }

  // Ends the session without using its proposal; admins only.
  @Post('/content-plan/instant/sessions/:id/discard')
  @HttpCode(200)
  @RequireScope('posts:write')
  @RequireFeature('content_plan')
  async discardSession(
    @GetOrgFromRequest() org: PlanOrganization,
    @Param('id') id: string
  ): Promise<PlanSessionView> {
    Sentry.metrics.count('public_api-request', 1);
    this.assertAdmin(org);
    await this.videoSetSession(org, id);
    return this._contentPlanSessionService.discard(org, id);
  }

  // The session of the workspace; 404 SESSION_NOT_FOUND when it is not an instant video session (with or without a weekly
  // plan), the same answer as for an unknown id.
  private async videoSetSession(org: PlanOrganization, id: string) {
    const view = await this._contentPlanSessionService.view(org, id);
    if (!PHONE_KINDS.includes(view.kind)) {
      throw new PlanNotFoundException('SESSION_NOT_FOUND');
    }
    return view;
  }

  // Refuses a member who is not an admin of the workspace; the policy guard no longer tells roles apart.
  private assertAdmin(org: PlanOrganization) {
    const role = org.users?.[0]?.role;
    if (role !== 'ADMIN' && role !== 'SUPERADMIN') {
      throw new AdminRequiredException();
    }
  }
}

// Free video plans (set TSF): the free guest plans of a phone that is not signed in, made only from the genuine app. The
// start checks, in this order and each before anything costs money: guest plans are open (Play Integrity is configured) >
// the phone id and the body are valid > the one-time challenge is valid and is used up > Google's integrity verdicts hold
// > a free plan is reserved (the phone's own limit and the daily cap) > the session and its first AI round. A refused
// start costs no AI call. The other routes work on the one session the signed guest token names, for that phone only.
import { Injectable, Logger } from '@nestjs/common';
import { GuestChallengeService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.challenge.service';
import { GuestPlanTokenService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.plan.token.service';
import { FreePlansException, FreePlansService, validDeviceId } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';
import { PlayIntegrityService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/play.integrity.service';
import { ContentPlanService, PlanNotFoundException, PlanOrganization } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { ContentPlanSessionService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service';
import { GuestPlanOrganizationService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/guest.plan.organization.service';
import { PlanSessionView, StartSessionSchema, VIDEO_SET_FREE_KIND } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The answer of a guest start: the session as the phone draws it, with the token for the other guest routes.
export type GuestSessionView = PlanSessionView & { guestToken: string };

@Injectable()
export class FreePlansGuestService {
  private readonly _logger = new Logger(FreePlansGuestService.name);

  // Receives the checks (settings, challenge, integrity), the ledger of free plans, the guest token, the system guest
  // workspace and the services that run the planning session.
  constructor(
    private _settings: FreePlansSettings,
    private _challenges: GuestChallengeService,
    private _integrity: PlayIntegrityService,
    private _freePlansService: FreePlansService,
    private _tokens: GuestPlanTokenService,
    private _guestOrganization: GuestPlanOrganizationService,
    private _contentPlanService: ContentPlanService,
    private _sessions: ContentPlanSessionService
  ) {}

  // A new one-time challenge for the phone (the route is throttled per address; guest plans must be open).
  challenge(deviceId: unknown) {
    this.assertOpen();
    return this._challenges.issue(this.deviceIdOf(deviceId));
  }

  // Starts a free guest session: the checks above, then the first AI round, answered with the session and its token.
  async start(
    deviceId: unknown,
    integrityToken: string | undefined,
    body: unknown
  ): Promise<GuestSessionView> {
    this.assertOpen();
    const device = this.deviceIdOf(deviceId);
    const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    // the same checks of the text and the options the signed-in start makes, but before the challenge is used up
    const input = this._contentPlanService.parse(StartSessionSchema, {
      kind: VIDEO_SET_FREE_KIND,
      sourceText: fields.sourceText,
      ...(fields.options !== undefined ? { options: fields.options } : {}),
    });
    await this._challenges.consume(fields.challenge, device);
    await this._integrity.assertGenuine({
      deviceId: device,
      challenge: fields.challenge as string,
      token: integrityToken,
    });
    const org = await this._guestOrganization.get();
    const view = await this._sessions.start(org, input, {
      deviceId: device,
      gate: {
        before: (sessionId) => this._freePlansService.reserve(device, null, sessionId),
        failed: (sessionId) => this.giveBack(sessionId),
      },
    });
    return { ...view, guestToken: this._tokens.sign(device, view.id) };
  }

  // The guest's session.
  async session(authorization: string | undefined, id: string) {
    return (await this.authorize(authorization, id)).view;
  }

  // Sends the answers of a round (a free session has one round, so this is refused by the session itself).
  async answer(authorization: string | undefined, id: string, body: unknown) {
    const { org } = await this.authorize(authorization, id);
    return this._sessions.answer(org, id, body);
  }

  // Starts writing the video; only the first proposal of a free session (a second would be one more AI call nobody counts).
  async propose(authorization: string | undefined, id: string, body: unknown) {
    const { org, view } = await this.authorize(authorization, id);
    this._freePlansService.assertProposeAllowed(view.proposalVersion);
    return this._sessions.propose(org, id, body);
  }

  // Starts a new proposal from the owner's feedback, while the session has revisions left (FREE_PLAN_REVISIONS).
  async revise(authorization: string | undefined, id: string, body: unknown) {
    const { org, view } = await this.authorize(authorization, id);
    this._freePlansService.assertReviseAllowed(view.proposalVersion);
    return this._sessions.revise(org, id, body);
  }

  // Ends the session with the owner's confirmation; a free session creates nothing on the server, so no video ids.
  async confirm(authorization: string | undefined, id: string, body: unknown) {
    const { org } = await this.authorize(authorization, id);
    const session = await this._sessions.confirm(org, id, body);
    return { session, dayIds: [] as string[] };
  }

  // Ends the session without using its proposal (the plan used stays used: only a failed AI call gives it back).
  async discard(authorization: string | undefined, id: string) {
    const { org } = await this.authorize(authorization, id);
    return this._sessions.discard(org, id);
  }

  // Guest plans are closed (503 GUEST_UNAVAILABLE) until Play Integrity is configured: fail closed.
  private assertOpen() {
    if (!this._settings.guestAvailable) {
      throw new FreePlansException('GUEST_UNAVAILABLE');
    }
  }

  // The phone id of the request, exactly as the app sent it (the same text GET /free-plans counts under): a UUID, else 400.
  private deviceIdOf(deviceId: unknown): string {
    return validDeviceId(deviceId);
  }

  // The session the token names, for the phone the token names, in the guest workspace and of the free kind only; else 401
  // (a bad token) or 404 (another session, another phone, another kind). The same 404 for each, so nothing is told apart.
  private async authorize(authorization: string | undefined, id: string) {
    const claims = this._tokens.verify(authorization);
    if (claims.sessionId !== id) {
      throw new PlanNotFoundException('SESSION_NOT_FOUND');
    }
    const org = await this._guestOrganization.get();
    const view = await this._sessions.viewForDevice(org, id, claims.deviceId);
    if (view.kind !== VIDEO_SET_FREE_KIND) {
      throw new PlanNotFoundException('SESSION_NOT_FOUND');
    }
    return { org: org as PlanOrganization, deviceId: claims.deviceId, view };
  }

  // Gives the plan back after a failed start; a failure of the give-back is logged by the session service as well.
  private async giveBack(sessionId: string) {
    const given = await this._freePlansService.refund(sessionId);
    this._logger.warn(`free plans: guest start failed, plan given back=${given} session=${sessionId}`);
  }
}


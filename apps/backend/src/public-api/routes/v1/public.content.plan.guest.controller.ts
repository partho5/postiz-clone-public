// Free video plans (set TSF): the guest routes of the instant video plan, for a phone that is not signed in. Outside the
// authentication middleware (like `/free-tools`): a guest has no account. A start needs the one-time challenge (from `POST /free-plans/guest/challenge`) and a Play
// Integrity token; every other route needs `Authorization: Guest <token>` of that one session. Every route is throttled per
// address. Everything is the signed-in routes' own session service, run on the system guest workspace by FreePlansGuestService.
import { Body, Controller, Get, Headers, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { FreePlansGuestService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.guest.service';

// Starts are the costly calls: few per address and hour. The reads and writes of a running session are many (the phone polls).
const START = { default: { limit: 30, ttl: 3600000 } };
const SESSION_WRITE = { default: { limit: 240, ttl: 3600000 } };
const SESSION_READ = { default: { limit: 1800, ttl: 3600000 } };

@ApiTags('Free plans')
@Controller('/public/v1/content-plan/instant/guest')
@UseGuards(ThrottlerRealIpGuard)
export class PublicContentPlanGuestController {
  // Receives the service that checks and runs the guest sessions.
  constructor(private _freePlansGuestService: FreePlansGuestService) {}

  // Starts a free guest session from the owner's first text and answers its first round, with the guest token.
  @Post('/sessions')
  @HttpCode(200)
  @Throttle(START)
  start(
    @Headers('x-device-id') deviceId: string | undefined,
    @Headers('x-integrity-token') integrityToken: string | undefined,
    @Body() body: unknown
  ) {
    return this._freePlansGuestService.start(deviceId, integrityToken, body);
  }

  // The guest's session with its current round or proposal.
  @Get('/sessions/:id')
  @Throttle(SESSION_READ)
  session(@Headers('authorization') authorization: string | undefined, @Param('id') id: string) {
    return this._freePlansGuestService.session(authorization, id);
  }

  // Sends the answers and the edited summary of a round.
  @Post('/sessions/:id/answer')
  @HttpCode(200)
  @Throttle(SESSION_WRITE)
  answer(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    return this._freePlansGuestService.answer(authorization, id, body);
  }

  // Starts writing the video; the phone polls the session until it is PROPOSED.
  @Post('/sessions/:id/propose')
  @HttpCode(202)
  @Throttle(SESSION_WRITE)
  propose(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    return this._freePlansGuestService.propose(authorization, id, body);
  }

  // Starts writing a new proposal from the owner's feedback (at most FREE_PLAN_REVISIONS times).
  @Post('/sessions/:id/revise')
  @HttpCode(202)
  @Throttle(SESSION_WRITE)
  revise(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    return this._freePlansGuestService.revise(authorization, id, body);
  }

  // Ends the session with the owner's confirmation; the phone saves the videos itself (`dayIds` is always empty).
  @Post('/sessions/:id/confirm')
  @HttpCode(200)
  @Throttle(SESSION_WRITE)
  confirm(
    @Headers('authorization') authorization: string | undefined,
    @Param('id') id: string,
    @Body() body: unknown
  ) {
    return this._freePlansGuestService.confirm(authorization, id, body);
  }

  // Ends the session without using its proposal.
  @Post('/sessions/:id/discard')
  @HttpCode(200)
  @Throttle(SESSION_WRITE)
  discard(@Headers('authorization') authorization: string | undefined, @Param('id') id: string) {
    return this._freePlansGuestService.discard(authorization, id);
  }
}

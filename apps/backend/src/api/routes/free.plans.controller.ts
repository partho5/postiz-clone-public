// Free video plans (set TSF): how many free AI video plans a phone, or the account behind it, has left.
import { Body, Controller, Get, Headers, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { TokenService } from '@gitroom/backend/services/auth/tokens/token.service';
import { FreePlansService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansGuestService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.guest.service';
import { FreePlansQueryDto } from '@gitroom/nestjs-libraries/dtos/free-plans/free.plans.dto';

// `/free-plans`. Not behind the authentication middleware (like `/free-tools`): a phone that has not signed in
// counts too, so a device access token is read here and a missing or bad one is anonymous.
@ApiTags('Free plans')
@Controller('/free-plans')
export class FreePlansController {
  // Receives the token service that reads the optional Bearer token, the service that counts the free plans and the one
  // that runs the guest plans (the challenge).
  constructor(
    private _tokenService: TokenService,
    private _freePlansService: FreePlansService,
    private _freePlansGuestService: FreePlansGuestService
  ) {}

  // The free plan state of the phone (and of the signed-in account): limits, used, left and what the app may do.
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 120, ttl: 3600000 } })
  @Get('/')
  async state(
    @Query() query: FreePlansQueryDto,
    @Headers('authorization') authorization?: string
  ) {
    return this._freePlansService.stateOf(
      query.deviceId,
      await this.userIdOf(authorization)
    );
  }

  // A one-time challenge (5 minutes, one use) for the Play Integrity token of a guest plan start; 503 GUEST_UNAVAILABLE while
  // guest plans are closed. Throttled per address.
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 60, ttl: 3600000 } })
  @Post('/guest/challenge')
  @HttpCode(200)
  guestChallenge(@Body() body: unknown) {
    const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
    return this._freePlansGuestService.challenge(fields.deviceId);
  }

  // The user of a valid device access token in the header; undefined for no token or any bad one.
  private async userIdOf(authorization?: string) {
    const token = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? '')?.[1];
    if (!token) {
      return undefined;
    }
    try {
      return (await this._tokenService.verifyAccess(token)).userId;
    } catch {
      return undefined;
    }
  }
}

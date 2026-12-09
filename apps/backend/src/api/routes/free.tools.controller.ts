// Free tools (R19, R20): how many free recordings of each of the five tools a phone, or the account behind it, has used.
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';
import { TokenService } from '@gitroom/backend/services/auth/tokens/token.service';
import { FreeAllowanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.allowance.service';
import {
  FreeToolsQueryDto,
  FreeToolsReleaseDto,
  FreeToolsUseDto,
} from '@gitroom/nestjs-libraries/dtos/free-tools/free.tools.dto';

// `/free-tools`. Not behind the authentication middleware: a phone that has not signed in counts too, so a device
// access token is read here and a missing or bad one is anonymous (the same guard as `POST /tracker/batches`).
@ApiTags('Free tools')
@Controller('/free-tools')
export class FreeToolsController {
  // Receives the token service that reads the optional Bearer token and the service that counts the free uses.
  constructor(
    private _tokenService: TokenService,
    private _freeAllowanceService: FreeAllowanceService
  ) {}

  // The count of each tool (C7); a tool the caller has without limit answers `limit: null`.
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 120, ttl: 3600000 } })
  @Get('/')
  async counts(
    @Query() query: FreeToolsQueryDto,
    @Headers('authorization') authorization?: string
  ) {
    return this._freeAllowanceService.toolCounts(
      query.deviceId,
      await this.userIdOf(authorization)
    );
  }

  // Records the tools one recording used and answers the counts.
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 120, ttl: 3600000 } })
  @Post('/use')
  @HttpCode(200)
  async use(
    @Body() body: FreeToolsUseDto,
    @Headers('authorization') authorization?: string
  ) {
    return this._freeAllowanceService.use(
      body.deviceId,
      body.recordingKey,
      body.tools,
      await this.userIdOf(authorization)
    );
  }

  // Gives back the uses of a recording the user discarded and answers the counts.
  @UseGuards(ThrottlerRealIpGuard)
  @Throttle({ default: { limit: 120, ttl: 3600000 } })
  @Post('/release')
  @HttpCode(200)
  async release(
    @Body() body: FreeToolsReleaseDto,
    @Headers('authorization') authorization?: string
  ) {
    return this._freeAllowanceService.release(
      body.deviceId,
      body.recordingKey,
      await this.userIdOf(authorization)
    );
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

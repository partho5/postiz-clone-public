// Videos balance, history and buying: what the workspace's account can still spend, in videos, what happened to
// it, and the extra and single videos its owner buys.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseFilters,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { PaypalErrorFilter } from '@gitroom/nestjs-libraries/services/paypal/paypal.exception.filter';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { CreditBalanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.service';
import { VideosPurchaseService } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.service';
import { VideoHistoryQueryDto } from '@gitroom/nestjs-libraries/dtos/videos/video.history.query.dto';
import {
  VideoCountDto,
  VideoOrderDto,
} from '@gitroom/nestjs-libraries/dtos/videos/video.buy.dto';

@ApiTags('Videos')
@UseFilters(PaypalErrorFilter)
@Controller('/videos')
export class VideosController {
  constructor(
    private _creditBalanceService: CreditBalanceService,
    private _videosPurchaseService: VideosPurchaseService
  ) {}

  // The balance of the user's current workspace (C3).
  @Get('/balance')
  balance(@GetOrgFromRequest() org: Organization) {
    return this._creditBalanceService.view(org.id);
  }

  // One page of the videos history of the current workspace, newest first (C4).
  @Get('/history')
  history(
    @GetOrgFromRequest() org: Organization,
    @Query() query: VideoHistoryQueryDto
  ) {
    return this._creditBalanceService.history(org.id, query.cursor);
  }

  // What `count` videos cost the workspace now and until when they are usable (C5); nothing is stored.
  @Post('/quote')
  @HttpCode(200)
  quote(@GetOrgFromRequest() org: Organization, @Body() body: VideoCountDto) {
    return this._videosPurchaseService.quote(org.id, body.count);
  }

  // Creates the PayPal order for `count` videos at the quoted price and answers PayPal's approval link (C5).
  @Post('/buy')
  @HttpCode(200)
  buy(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: VideoCountDto
  ) {
    return this._videosPurchaseService.buy(org.id, user.id, body.count);
  }

  // Captures the approved order and grants its videos once; answers the videos granted and the balance (C5).
  @Post('/confirm')
  @HttpCode(200)
  confirm(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: VideoOrderDto
  ) {
    return this._videosPurchaseService.confirm(org.id, user.id, body.orderId);
  }
}

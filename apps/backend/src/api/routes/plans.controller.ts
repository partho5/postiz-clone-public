// PayPal subscriptions: the plans an account can buy and the owner's subscribe, confirm, change and cancel.
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseFilters,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Organization, User } from '@prisma/client';
import { PaypalErrorFilter } from '@gitroom/nestjs-libraries/services/paypal/paypal.exception.filter';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { GetUserFromRequest } from '@gitroom/nestjs-libraries/user/user.from.request';
import { PaypalSubscriptionsService } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.service';
import {
  PlanChangeConfirmDto,
  PlanConfirmDto,
  PlanKeyDto,
} from '@gitroom/nestjs-libraries/dtos/billing/paypal.plan.dto';

@ApiTags('Billing')
@UseFilters(PaypalErrorFilter)
@Controller('/billing/plans')
export class PlansController {
  constructor(
    private _paypalSubscriptionsService: PaypalSubscriptionsService
  ) {}

  // The plan tiers and the workspace account's subscription.
  @Get('/')
  plans(@GetOrgFromRequest() org: Organization) {
    return this._paypalSubscriptionsService.plans(org.id);
  }

  // Starts a subscription and answers PayPal's approval link.
  @Post('/subscribe')
  @HttpCode(200)
  subscribe(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: PlanKeyDto
  ) {
    return this._paypalSubscriptionsService.subscribe(
      org.id,
      user.id,
      body.planKey
    );
  }

  // Stores the subscription state PayPal reports after the owner approved it.
  @Post('/confirm')
  @HttpCode(200)
  confirm(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: PlanConfirmDto
  ) {
    return this._paypalSubscriptionsService.confirm(
      org.id,
      user.id,
      body.subscriptionId
    );
  }

  // What moving to another plan costs and gives (C6); nothing is changed.
  @Post('/change/preview')
  @HttpCode(200)
  preview(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: PlanKeyDto
  ) {
    return this._paypalSubscriptionsService.preview(
      org.id,
      user.id,
      body.planKey
    );
  }

  // Moves to another plan: an upgrade at once after its price difference is paid, a downgrade from the
  // next billing date (C6). Answers PayPal's approval link, or null when there is nothing to approve.
  @Post('/change')
  @HttpCode(200)
  change(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: PlanKeyDto
  ) {
    return this._paypalSubscriptionsService.change(
      org.id,
      user.id,
      body.planKey
    );
  }

  // Finishes an upgrade after its owner approved the payment at PayPal: captures it and moves the plan.
  @Post('/change/confirm')
  @HttpCode(200)
  confirmChange(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User,
    @Body() body: PlanChangeConfirmDto
  ) {
    return this._paypalSubscriptionsService.confirmChange(
      org.id,
      user.id,
      body.orderId
    );
  }

  // Cancels the subscription (C6); its plan and every video stay until the paid period ends.
  @Post('/cancel')
  @HttpCode(200)
  cancel(
    @GetOrgFromRequest() org: Organization,
    @GetUserFromRequest() user: User
  ) {
    return this._paypalSubscriptionsService.cancel(org.id, user.id);
  }
}

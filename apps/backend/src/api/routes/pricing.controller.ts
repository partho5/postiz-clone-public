// Pricing config: the whole pricing file for the website's pricing page.
import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';

@ApiTags('Pricing')
@Controller('/pricing')
export class PricingController {
  constructor(private _pricingService: PricingService) {}

  // Plans, levels, video rules, free allowances, features and switches; no sign-in is needed.
  @Get('/')
  getPricing() {
    return this._pricingService.view();
  }
}

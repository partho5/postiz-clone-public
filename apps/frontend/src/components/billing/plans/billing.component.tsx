'use client';

// The billing page: where the plan stands (current plan, videos left, next charge, Cancel), the accounts it
// connects, the plans to change to, and buying videos. PayPal's return for a paid order is confirmed here.
import React, { FC } from 'react';
import { PaypalReturn } from '@gitroom/frontend/components/billing/plans/paypal.return';
import { PlanSummary } from '@gitroom/frontend/components/billing/plans/plan.summary';
import { PlansComponent } from '@gitroom/frontend/components/billing/plans/plans.component';
import { BuyVideos } from '@gitroom/frontend/components/billing/videos/buy.videos';
import { PlatformStatus } from '@gitroom/frontend/components/billing/platforms/platform.status';

// Everything the billing page shows, top to bottom.
export const BillingComponent: FC = () => {
  return (
    <div className="flex flex-col gap-[20px]">
      <PaypalReturn />
      <PlanSummary />
      <PlatformStatus />
      <BuyVideos />
      <PlansComponent />
    </div>
  );
};

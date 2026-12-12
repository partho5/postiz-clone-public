'use client';

// The billing page: where the plan stands (current plan, videos left, next charge, Cancel), the accounts it
// connects, the plans to change to, and buying videos. PayPal's return for a paid order is confirmed here.
import React, { FC, useState } from 'react';
import {
  PaidNotice,
  PaidNoticeBox,
} from '@gitroom/frontend/components/billing/plans/paid.notice';
import { PaypalReturn } from '@gitroom/frontend/components/billing/plans/paypal.return';
import { PlanSummary } from '@gitroom/frontend/components/billing/plans/plan.summary';
import { PlansComponent } from '@gitroom/frontend/components/billing/plans/plans.component';
import { BuyVideos } from '@gitroom/frontend/components/billing/videos/buy.videos';
import { PlatformStatus } from '@gitroom/frontend/components/billing/platforms/platform.status';

// Everything the billing page shows, top to bottom.
export const BillingComponent: FC = () => {
  // what the person just paid for, shown first until they close it
  const [paid, setPaid] = useState<PaidNotice | null>(null);
  return (
    <div className="flex flex-col gap-[20px]">
      {paid && <PaidNoticeBox notice={paid} onClose={() => setPaid(null)} />}
      <PaypalReturn onPaid={setPaid} />
      <PlanSummary />
      <PlatformStatus />
      <BuyVideos />
      <PlansComponent onPaid={setPaid} />
    </div>
  );
};

'use client';

// PayPal brings the owner back to /billing?token=<orderId> after paying for videos or for a plan upgrade. The
// page confirms the order the person left for (remembered before the trip), and when the server does not know
// the order under that kind it tries the other kind. The answer is the server's (C5, C6); nothing is guessed.
// A new subscription's return also carries ?token= (PayPal's agreement token, not an order), next to
// ?subscription_id=; that return belongs to PlansComponent, so this page leaves it alone.
import React, { FC, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useBillingPost } from '@gitroom/frontend/components/billing/use.billing.post';
import {
  OrderKind,
  takeOrder,
} from '@gitroom/frontend/components/billing/order.trip';
import { videosText } from '@gitroom/frontend/components/billing/billing.format';
import { mutateVideoBalance } from '@gitroom/frontend/components/billing/videos/use.video.balance';
import { PLANS_KEY } from '@gitroom/frontend/components/billing/plans/use.plans';
import { mutate } from 'swr';
import type { PaidNotice } from '@gitroom/frontend/components/billing/plans/paid.notice';

// Where each kind of order is confirmed.
const CONFIRM_PATH: Record<OrderKind, string> = {
  videos: '/videos/confirm',
  plan: '/billing/plans/change/confirm',
};

// Confirms the order PayPal returned the owner with, once, and says how many videos were added.
export const PaypalReturn: FC<{ onPaid?: (notice: PaidNotice) => void }> = ({
  onPaid,
}) => {
  const t = useT();
  const router = useWorkspaceRouter();
  const searchParams = useSearchParams();
  const { post, message, refusal } = useBillingPost();
  const [granted, setGranted] = useState<number | null>(null);
  const done = useRef(false);

  useEffect(() => {
    const orderId = searchParams.get('token');
    if (!orderId || searchParams.get('subscription_id') || done.current) {
      return;
    }
    done.current = true;
    (async () => {
      const first: OrderKind = takeOrder() ?? 'videos';
      const other: OrderKind = first === 'plan' ? 'videos' : 'plan';
      let kind = first;
      let answer = await post(CONFIRM_PATH[kind], { orderId });
      if (!answer && refusal.current === 'ORDER_NOT_FOUND') {
        kind = other;
        answer = await post(CONFIRM_PATH[kind], { orderId });
      }
      if (answer) {
        setGranted(answer.granted ?? 0);
        // the billing page shows the success box on top
        onPaid?.(
          kind === 'plan'
            ? { kind: 'plan', backToApp: false }
            : { kind: 'videos', granted: answer.granted ?? 0 }
        );
        // a plan change may need one more approval at PayPal
        if (kind === 'plan' && answer.approveUrl) {
          window.location.assign(answer.approveUrl);
          return;
        }
        await Promise.all([mutateVideoBalance(), mutate(PLANS_KEY)]);
      }
      router.replace('/billing');
    })();
  }, [searchParams, post, refusal, router, onPaid]);

  if ((granted === null && !message) || (granted !== null && onPaid)) {
    return null;
  }
  return (
    <div
      className="rounded-[12px] border border-btnPrimary p-[16px]"
      data-testid="paypal-return"
    >
      {granted === null
        ? message
        : granted > 0
        ? t('videos_added', 'Done. Videos added to your balance: {{videos}}', {
            videos: videosText(granted),
          })
        : t('change_done', 'Done. Your plan is changed.')}
    </div>
  );
};

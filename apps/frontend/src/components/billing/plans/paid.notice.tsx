'use client';

// The first thing the person sees after paying (PayPal's return): what was paid for is done, and what it gave.
// The plan name, the videos, the features and the next charge are read from the server's plans and balance
// (nothing is computed here); the money details come last, small.
import React, { FC } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import {
  dayText,
  formatPrice,
  videosText,
} from '@gitroom/frontend/components/billing/billing.format';
import { useVideoBalance } from '@gitroom/frontend/components/billing/videos/use.video.balance';
import { usePlans } from '@gitroom/frontend/components/billing/plans/use.plans';
import {
  APP_INTENT_URL,
  FEATURE_LABELS,
} from '@gitroom/frontend/components/billing/plans/plans.component';

// What was just paid: the plan now active (`backToApp` when the trip began in the mobile app), or videos bought.
export type PaidNotice =
  | { kind: 'plan'; backToApp: boolean }
  | { kind: 'videos'; granted: number };

// The success box at the top of the billing page; stays until the person closes it.
export const PaidNoticeBox: FC<{ notice: PaidNotice; onClose: () => void }> = ({
  notice,
  onClose,
}) => {
  const t = useT();
  const router = useWorkspaceRouter();
  const { data: plans } = usePlans();
  const { data: balance } = useVideoBalance();
  const tier =
    plans?.current?.status === 'ACTIVE'
      ? plans.tiers.find((item) => item.key === plans.current?.planKey)
      : undefined;
  // the app's launcher opens only on Android
  const android = /Android/i.test(navigator.userAgent);

  let headline: string;
  let gave: string | null = null;
  let features: string | null = null;
  let until: string | null = null;
  if (notice.kind === 'plan') {
    if (!tier) {
      return null;
    }
    headline = t(
      'paid_plan_active',
      'Payment received. Your {{plan}} plan is now active.',
      { plan: tier.name }
    );
    const videos =
      balance?.groups.find((group) => group.kind === 'this_month')?.whole ??
      tier.videos;
    if (videos > 0) {
      gave = t(
        'paid_plan_videos',
        'You now have {{videos}} videos to make this month.',
        { videos: videosText(videos) }
      );
    }
    const names = (tier.features ?? [])
      .map((key) => FEATURE_LABELS[key])
      .filter(Boolean);
    features = names.length
      ? t('paid_plan_features', 'What you get: {{features}}.', {
          features: names.join(', '),
        })
      : null;
  } else {
    headline =
      notice.granted === 1
        ? t(
            'paid_videos_one',
            'Payment received. {{videos}} video added to your balance.',
            { videos: videosText(notice.granted) }
          )
        : t(
            'paid_videos_many',
            'Payment received. {{videos}} videos added to your balance.',
            { videos: videosText(notice.granted) }
          );
    const last = (balance?.groups ?? [])
      .filter((group) => group.kind === 'extra' || group.kind === 'single')
      .map((group) => group.until)
      .filter(Boolean)
      .sort()
      .pop();
    until = last
      ? t('paid_videos_until', 'You can use them until {{date}}.', {
          date: dayText(last, { dateStyle: 'medium' }),
        })
      : null;
  }
  const calendar =
    notice.kind === 'plan' && !!tier && (tier.features ?? []).includes('calendar');
  const openApp = android && (notice.kind === 'videos' || notice.backToApp);

  return (
    <div
      className="flex flex-col items-start gap-[12px] rounded-[12px] border border-btnPrimary bg-newBgColorInner p-[20px]"
      data-testid="paid-notice"
    >
      <div className="text-[24px] font-[600]" data-testid="paid-notice-headline">
        {headline}
      </div>
      {gave && <div className="text-[18px]">{gave}</div>}
      {features && <div className="text-[16px]">{features}</div>}
      {until && <div className="text-[16px]">{until}</div>}
      <div className="flex flex-wrap items-center gap-[12px]">
        {openApp && (
          <Button onClick={() => window.location.assign(APP_INTENT_URL)}>
            {notice.kind === 'plan'
              ? t('paid_back_to_app', 'Back to the app')
              : t('paid_open_app', 'Open the app and make a video')}
          </Button>
        )}
        {!openApp && calendar && (
          <Button onClick={() => router.push('/launches')}>
            {t('paid_go_calendar', 'Go to Calendar')}
          </Button>
        )}
        <Button secondary={true} onClick={onClose}>
          {t('paid_close', 'Close')}
        </Button>
      </div>
      {notice.kind === 'plan' && balance?.nextCharge && tier && (
        <div
          className="text-[13px] text-textItemBlur"
          data-testid="paid-notice-charge"
        >
          {t(
            'paid_next_charge',
            'Next charge: {{price}} on {{date}}. You can cancel any time.',
            {
              price: formatPrice(balance.nextCharge.cents, tier.currency),
              date: dayText(balance.nextCharge.at, { dateStyle: 'medium' }),
            }
          )}
        </div>
      )}
    </div>
  );
};

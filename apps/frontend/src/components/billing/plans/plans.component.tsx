// Feature: Billing Plans & Subscription Management
'use client';

// PayPal subscriptions: the plans screen. It lists the tiers the server returns, marks the
// current one, shows what a change costs and gives (C6) before it sends the owner to PayPal to approve, and
// confirms a new subscription on return (?subscription_id=…); an upgrade's payment is confirmed by PaypalReturn.
// The mobile app's upgrade link opens it on a tier (?tier=…): that card is highlighted, and once the
// plan is confirmed the page says the person may go back to the app.
import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import clsx from 'clsx';
import { Button } from '@gitroom/react/form/button';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useBillingPost } from '@gitroom/frontend/components/billing/use.billing.post';
import { rememberOrder } from '@gitroom/frontend/components/billing/order.trip';
import {
  dayText,
  formatPrice,
  videosText,
} from '@gitroom/frontend/components/billing/billing.format';
import { mutateVideoBalance } from '@gitroom/frontend/components/billing/videos/use.video.balance';
import type { PaidNotice } from '@gitroom/frontend/components/billing/plans/paid.notice';
import {
  PlanChangePreview,
  PlanSubscription,
  PlanTier,
  usePlans,
} from '@gitroom/frontend/components/billing/plans/use.plans';

// Remembers, across PayPal's round trip, that the person left for PayPal from the mobile app's upgrade
// link (`?tier=`), so the return, which has no `?tier=`, can say they may go back to the app.
const UPGRADE_TRIP_KEY = 'billing:upgrade';
// A trip that takes longer than this is not the one the link began.
const UPGRADE_TRIP_MAX_AGE_MS = 30 * 60 * 1000;

// The mobile app's launcher as an Android intent URL (MAIN/LAUNCHER, no data); only Android opens it.
export const APP_INTENT_URL =
  'intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.jovoc.facecampresentationrecorder;end';

// What each app feature is called on a plan card; a feature with no name here is not listed.
export const FEATURE_LABELS: Record<string, string> = {
  pen: 'Pen',
  board: 'Drawing board',
  website_slide: 'Website slides',
  youtube_slide: 'YouTube slides',
  bg_replace: 'Background replace',
  bg_custom: 'Custom backgrounds',
  brand_canvas: 'Custom brand canvas',
  ai_post_text: 'Post text written for you',
  calendar: 'Calendar',
  analytics: 'Analytics',
  content_plan: 'Content plan',
  auto_publish: 'Auto publish',
  ai_agent: 'AI assistant',
  missed_slot: 'Missed-slot posting',
  team_members: 'Team members',
  api: 'API',
  webhooks: 'Webhooks',
  plugs: 'Plugs',
};

// Records that the person is leaving for PayPal from the app's upgrade link.
const markUpgradeTrip = () => {
  try {
    window.sessionStorage.setItem(UPGRADE_TRIP_KEY, String(Date.now()));
  } catch (e) {}
};

// True when the PayPal trip that just came back began on the app's upgrade link; the record is cleared either way.
const takeUpgradeTrip = () => {
  try {
    const startedAt = Number(window.sessionStorage.getItem(UPGRADE_TRIP_KEY));
    window.sessionStorage.removeItem(UPGRADE_TRIP_KEY);
    return startedAt > 0 && Date.now() - startedAt <= UPGRADE_TRIP_MAX_AGE_MS;
  } catch (e) {
    return false;
  }
};

// One tier: its name, price, videos and app features, and the action the owner can take on it. The
// card the app's link names is highlighted and brought into view.
const TierCard: FC<{
  tier: PlanTier;
  current: PlanSubscription | null;
  highlighted: boolean;
  scroll: boolean;
  busy: boolean;
  onSubscribe: (tier: PlanTier) => void;
  onChange: (tier: PlanTier) => void;
}> = ({
  tier,
  current,
  highlighted,
  scroll,
  busy,
  onSubscribe,
  onChange,
}) => {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const active = current?.status === 'ACTIVE';
  const isCurrent = !!current && current.planKey === tier.key && active;
  // the plan the account moves to at the next charge
  const isMoving = active && current?.pendingPlanKey === tier.key;
  const features = (tier.features ?? []).filter((key) => FEATURE_LABELS[key]);

  // Scrolls to the card the app's link names, but not again once the owner has used the tabs.
  useEffect(() => {
    if (highlighted && scroll) {
      ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlighted]);

  return (
    <div
      ref={ref}
      data-testid={`plan-card-${tier.key}`}
      className={clsx(
        'flex flex-col gap-[16px] w-full sm:w-[280px] sm:flex-1 min-w-0 sm:min-w-[220px] bg-newBgColorInner rounded-[12px] p-[20px] border',
        isCurrent ? 'border-btnPrimary' : 'border-newTableBorder',
        highlighted && 'ring-2 ring-btnPrimary'
      )}
    >
      <div className="text-[20px] font-[600]">{tier.name}</div>
      <div className="text-[28px] font-[600]">
        {formatPrice(tier.priceCents, tier.currency)}
        <span className="text-[14px] font-[400] text-textItemBlur">
          {' '}
          / {t('month', 'month')}
        </span>
      </div>
      {tier.videos > 0 && (
        <div className="text-textItemBlur">
          {tier.videos} {t('videos_a_month', 'videos a month')}
        </div>
      )}
      {features.length > 0 && (
        <ul className="flex flex-col gap-[6px] text-[14px] list-disc ps-[18px]">
          {features.map((key) => (
            <li key={key} className="break-words">
              {t(`plan_feature_${key}`, FEATURE_LABELS[key])}
            </li>
          ))}
        </ul>
      )}
      <div className="flex-1" />
      {isCurrent ? (
        <>
          <div className="text-[14px] text-textItemBlur">
            {t('your_current_plan', 'Your current plan')}
          </div>
          {current?.pendingPlanKey && (
            <Button
              secondary={true}
              loading={busy}
              onClick={() => onChange(tier)}
              className="min-h-[44px] w-full"
              data-testid={`plan-stay-${tier.key}`}
            >
              {t('stay_on_this_plan', 'Stay on this plan')}
            </Button>
          )}
        </>
      ) : isMoving ? (
        <div
          className="text-[14px] text-textItemBlur"
          data-testid={`plan-moving-${tier.key}`}
        >
          {current?.currentPeriodEnd
            ? t('moving_here_on', 'You move to this plan on {{date}}', {
                date: dayText(current.currentPeriodEnd, {
                  dateStyle: 'medium',
                }),
              })
            : t('moving_here', 'You move to this plan at the next charge')}
        </div>
      ) : active ? (
        <Button
          loading={busy}
          onClick={() => onChange(tier)}
          className="min-h-[44px] w-full"
          data-testid={`plan-change-${tier.key}`}
        >
          {t('switch_to_this_plan', 'Switch to this plan')}
        </Button>
      ) : (
        <Button
          loading={busy}
          onClick={() => onSubscribe(tier)}
          className="min-h-[44px] w-full"
          data-testid={`plan-subscribe-${tier.key}`}
        >
          {t('subscribe', 'Subscribe')}
        </Button>
      )}
    </div>
  );
};

// What the owner is told about the subscription's state, or null when there is nothing to say.
const statusNote = (
  current: PlanSubscription | null,
  t: ReturnType<typeof useT>
) => {
  if (!current) {
    return null;
  }
  if (current.status === 'APPROVAL_PENDING') {
    return t(
      'plan_waiting_for_approval',
      'Your subscription is waiting for your approval at PayPal.'
    );
  }
  if (current.status === 'CANCELLED' && current.currentPeriodEnd) {
    return `${t(
      'plan_ends_on',
      'Your plan is cancelled and stays active until'
    )} ${new Date(current.currentPeriodEnd).toLocaleDateString()}.`;
  }
  if (current.status === 'SUSPENDED' || current.status === 'EXPIRED') {
    return t(
      'plan_not_active',
      'Your subscription is not active. Subscribe again to get your monthly videos.'
    );
  }
  return null;
};

// What changing to a tier costs and gives, before PayPal: the server's sentence and its amounts (C6).
const ChangeReview: FC<{
  tier: PlanTier;
  preview: PlanChangePreview;
  busy: boolean;
  onConfirm: () => void;
  onBack: () => void;
}> = ({ tier, preview, busy, onConfirm, onBack }) => {
  const t = useT();
  return (
    <div
      className="flex flex-col gap-[12px] rounded-[12px] border border-btnPrimary p-[16px]"
      data-testid="plan-review"
    >
      <div className="text-[20px] font-[600]">{tier.name}</div>
      <div data-testid="plan-review-sentence">{preview.sentence}</div>
      <ul className="flex flex-col gap-[4px] text-textItemBlur">
        {preview.payNowCents > 0 && (
          <li data-testid="plan-review-pay-now">
            {t('pay_now', 'Pay now {{price}}', {
              price: formatPrice(preview.payNowCents, tier.currency),
            })}
          </li>
        )}
        {preview.videosNow > 0 && (
          <li data-testid="plan-review-videos-now">
            {t('videos_today', 'Videos added today: {{videos}}', {
              videos: videosText(preview.videosNow),
            })}
          </li>
        )}
        <li data-testid="plan-review-next-charge">
          {t('next_charge', 'Next charge {{price}} on {{date}}', {
            price: formatPrice(preview.nextChargeCents, tier.currency),
            date: dayText(preview.nextChargeAt, { dateStyle: 'medium' }),
          })}
        </li>
      </ul>
      <div className="flex flex-wrap gap-[12px]">
        <Button
          loading={busy}
          className="min-h-[44px]"
          onClick={onConfirm}
          data-testid="plan-review-confirm"
        >
          {preview.payNowCents > 0
            ? t('continue_to_paypal', 'Continue to PayPal')
            : t('confirm_change', 'Confirm change')}
        </Button>
        <Button
          secondary={true}
          className="min-h-[44px]"
          onClick={onBack}
          data-testid="plan-review-back"
        >
          {t('back', 'Back')}
        </Button>
      </div>
    </div>
  );
};

// Tells the person the app has what it needs once the plan is confirmed, with a button back to the app on Android.
const BackToApp: FC = () => {
  const t = useT();
  // the note shows after a request, never in the server's render, so the browser is known here
  const android = /Android/i.test(navigator.userAgent);
  return (
    <div className="flex flex-col items-start gap-[12px] rounded-[12px] border border-btnPrimary p-[16px]">
      <div>
        {t('plan_done_back_to_app', 'Done. You can go back to the app.')}
      </div>
      {android && (
        <Button
          secondary={true}
          onClick={() => window.location.assign(APP_INTENT_URL)}
        >
          {t('back_to_the_app', 'Back to the app')}
        </Button>
      )}
    </div>
  );
};

// The two kinds of plan, shown one at a time: those with monthly videos and those that only post.
const PLAN_KINDS = [
  { key: 'video', label: 'Mobile app: edit my videos and post them' },
  { key: 'posting', label: 'Website: just post my content' },
] as const;

type PlanKind = (typeof PLAN_KINDS)[number]['key'];

// The kind a tier belongs to.
const kindOf = (tier: PlanTier): PlanKind =>
  tier.videos > 0 ? 'video' : 'posting';

// The plans screen of the billing page: tiers, the current plan and the owner's subscribe and change.
export const PlansComponent: FC<{ onPaid?: (notice: PaidNotice) => void }> = ({
  onPaid,
}) => {
  const t = useT();
  const toaster = useToaster();
  const router = useWorkspaceRouter();
  const searchParams = useSearchParams();
  const { data, isLoading, mutate } = usePlans();
  const { post, busy, message, setMessage } = useBillingPost();
  const [backToApp, setBackToApp] = useState(false);
  // the kind of plan the owner picked; until then the page picks one
  const [chosenKind, setChosenKind] = useState<PlanKind | null>(null);
  // the change the owner is looking at before PayPal
  const [review, setReview] = useState<{
    tier: PlanTier;
    preview: PlanChangePreview;
  } | null>(null);
  const confirmed = useRef(false);
  const opened = useRef(false);
  // the tier the mobile app's upgrade link or the pricing page names, in any letter case
  const tierParam = searchParams.get('tier');

  // The owner returned from PayPal: reads the subscription's state once, then clears the address bar.
  // When the plan is active and the trip began on the app's upgrade link, it says the person may go back
  // to the app; the server has written the plan by then, so the app's next refresh sees it.
  useEffect(() => {
    const subscriptionId = searchParams.get('subscription_id');
    if (!subscriptionId || confirmed.current) {
      return;
    }
    confirmed.current = true;
    (async () => {
      const view = await post('/billing/plans/confirm', { subscriptionId });
      if (view?.status === 'ACTIVE') {
        const fromApp = takeUpgradeTrip() || !!searchParams.get('tier');
        if (onPaid) {
          // the billing page shows the success box on top
          onPaid({ kind: 'plan', backToApp: fromApp });
        } else {
          toaster.show(t('plan_active', 'Your plan is active'), 'success');
          if (fromApp) {
            setBackToApp(true);
          }
        }
        await mutateVideoBalance();
      }
      await mutate();
      router.replace('/billing');
    })();
  }, [searchParams, post, mutate, router, toaster, t, onPaid]);

  // Starts a subscription to a tier and sends the owner to PayPal to approve it.
  const subscribe = useCallback(
    async (tier: PlanTier) => {
      const answer = await post('/billing/plans/subscribe', {
        planKey: tier.key,
      });
      if (answer?.approveUrl) {
        if (tierParam) {
          markUpgradeTrip();
        }
        window.location.assign(answer.approveUrl);
      }
    },
    [post, tierParam]
  );

  // Asks the server what moving the active subscription to a tier costs and gives, and shows it; nothing
  // is changed and nobody is sent to PayPal until the owner confirms.
  const preview = useCallback(
    async (tier: PlanTier) => {
      const answer = await post('/billing/plans/change/preview', {
        planKey: tier.key,
      });
      if (answer) {
        setReview({ tier, preview: answer });
      }
    },
    [post]
  );

  // The owner confirmed the change: the server moves the plan, through PayPal's approval or payment when one is due.
  const change = useCallback(async () => {
    if (!review) {
      return;
    }
    const answer = await post('/billing/plans/change', {
      planKey: review.tier.key,
    });
    if (!answer) {
      return;
    }
    if (answer.approveUrl) {
      rememberOrder('plan');
      if (tierParam) {
        markUpgradeTrip();
      }
      window.location.assign(answer.approveUrl);
      return;
    }
    toaster.show(
      answer.preview?.sentence ?? review.preview.sentence,
      'success'
    );
    setReview(null);
    await Promise.all([mutate(), mutateVideoBalance()]);
  }, [post, review, mutate, toaster, tierParam]);

  // A page opened on a plan (the pricing page's link): an active subscriber sees what moving to it costs.
  useEffect(() => {
    if (
      opened.current ||
      !data ||
      !tierParam ||
      searchParams.get('subscription_id')
    ) {
      return;
    }
    const tier = data.tiers.find(
      (item) => item.key.toLowerCase() === tierParam.toLowerCase()
    );
    if (
      tier &&
      data.current?.status === 'ACTIVE' &&
      tier.key !== data.current.planKey
    ) {
      opened.current = true;
      preview(tier);
    }
  }, [data, tierParam, searchParams, preview]);

  if (isLoading || !data) {
    return <LoadingComponent />;
  }

  const note = statusNote(data.current, t);
  const isNamed = (tier: PlanTier) =>
    !!tierParam && tier.key.toLowerCase() === tierParam.toLowerCase();
  // the tier the link names decides the first tab, then the current plan, then the video plans
  const first =
    data.tiers.find(isNamed) ??
    data.tiers.find((tier) => tier.key === data.current?.planKey);
  const kinds = PLAN_KINDS.filter(({ key }) =>
    data.tiers.some((tier) => kindOf(tier) === key)
  );
  const wanted = chosenKind ?? (first ? kindOf(first) : 'video');
  const kind = kinds.some(({ key }) => key === wanted) ? wanted : kinds[0]?.key;
  // a scheduled move to a plan on the other tab is said above the tabs
  const moving =
    data.current?.status === 'ACTIVE'
      ? data.tiers.find((tier) => tier.key === data.current?.pendingPlanKey)
      : undefined;
  return (
    <div className="flex flex-col gap-[20px]">
      <div className="flex flex-wrap gap-[12px] sm:gap-[16px] items-start sm:items-center justify-between">
        <div className="text-[24px] font-[600]">{t('plans', 'Plans')}</div>
      </div>
      {backToApp && <BackToApp />}
      {note && <div className="text-textItemBlur">{note}</div>}
      {message && <div data-testid="plans-message">{message}</div>}
      {moving && kindOf(moving) !== kind && (
        <div className="text-textItemBlur" data-testid="plans-moving-elsewhere">
          {t('moving_to_plan', 'At the next charge you move to {{name}}.', {
            name: moving.name,
          })}
        </div>
      )}
      {review && (
        <ChangeReview
          tier={review.tier}
          preview={review.preview}
          busy={busy}
          onConfirm={change}
          onBack={() => {
            setReview(null);
            setMessage(null);
          }}
        />
      )}
      {kinds.length > 1 && (
        <div role="tablist" className="flex flex-wrap gap-[8px]">
          {kinds.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={kind === key}
              data-testid={`plans-tab-${key}`}
              onClick={() => setChosenKind(key)}
              className={clsx(
                'min-h-[44px] rounded-full border px-[20px] text-[14px]',
                kind === key
                  ? 'border-btnPrimary bg-btnPrimary text-white font-[600]'
                  : 'border-newTableBorder text-textItemBlur'
              )}
            >
              {t(`plans_tab_${key}`, label)}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-[16px] sm:gap-[20px]">
        {data.tiers
          .filter((tier) => kindOf(tier) === kind)
          .map((tier) => (
            <TierCard
              key={tier.key}
              tier={tier}
              current={data.current}
              highlighted={isNamed(tier)}
              scroll={chosenKind === null}
              busy={busy}
              onSubscribe={subscribe}
              onChange={preview}
            />
          ))}
      </div>
    </div>
  );
};

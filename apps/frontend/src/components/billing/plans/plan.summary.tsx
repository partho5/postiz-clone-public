'use client';

// The top of the billing page: the current plan, the videos left with the date each group lasts to, the next
// charge, a scheduled move to another plan, and Cancel in two steps (Cancel, then the sentence and Confirm).
// Every number is the server's (C3, C6).
import React, { FC, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { WorkspaceLink } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useBillingPost } from '@gitroom/frontend/components/billing/use.billing.post';
import {
  PlanCancelAnswer,
  usePlans,
} from '@gitroom/frontend/components/billing/plans/use.plans';
import {
  mutateVideoBalance,
  useVideoBalance,
  VideoGroup,
} from '@gitroom/frontend/components/billing/videos/use.video.balance';
import {
  dayText,
  formatPrice,
  videosText,
} from '@gitroom/frontend/components/billing/billing.format';

// What the groups of videos are called.
const useGroupWords = (): Record<VideoGroup['kind'], string> => {
  const t = useT();
  return {
    this_month: t('group_this_month', "This month's videos"),
    carry_over: t('group_carry_over', 'Carried over'),
    extra: t('group_extra', 'Extra videos'),
    single: t('group_single', 'Single video'),
    trial: t('group_trial', 'Free edits'),
  };
};

// The plan, the videos left and the owner's Cancel.
export const PlanSummary: FC = () => {
  const t = useT();
  const words = useGroupWords();
  const { data: balance, error } = useVideoBalance();
  const { data: plans, mutate: mutatePlans } = usePlans();
  const { post, busy, message } = useBillingPost();
  // step 2 of cancelling: the sentence and Confirm are showing
  const [confirming, setConfirming] = useState(false);
  // the server's sentence once the plan is cancelled
  const [cancelled, setCancelled] = useState<PlanCancelAnswer | null>(null);

  // a balance the server did not give is no number: the page then shows only the plans below
  if (error && !balance) {
    return null;
  }
  if (!balance || !plans) {
    return <LoadingComponent />;
  }

  const current = plans.current;
  const currency = plans.tiers[0]?.currency;
  // One date is shown for the plan's videos: the next charge. The plan's videos, this month's and the ones
  // that stay after a charge, are one line with no date of its own.
  const planVideos = balance.groups
    .filter(
      (group) => group.kind === 'this_month' || group.kind === 'carry_over'
    )
    .reduce((sum, group) => sum + group.whole, 0);
  const shownGroups = [
    ...(planVideos > 0
      ? [{ whole: planVideos, until: null, kind: 'this_month' as const }]
      : []),
    ...balance.groups.filter(
      (group) => group.kind !== 'this_month' && group.kind !== 'carry_over'
    ),
  ];
  const active = current?.status === 'ACTIVE';
  const moving = current?.pendingPlanKey
    ? plans.tiers.find((tier) => tier.key === current.pendingPlanKey)
    : undefined;

  // Cancels the plan, after the owner confirmed it.
  const cancel = async () => {
    const answer = await post('/billing/plans/cancel');
    if (answer) {
      setCancelled(answer);
      setConfirming(false);
      await Promise.all([mutatePlans(), mutateVideoBalance()]);
    }
  };

  return (
    <div
      className="flex flex-col gap-[12px] bg-newBgColorInner rounded-[12px] p-[20px] border border-newTableBorder"
      data-testid="plan-summary"
    >
      <div className="text-[20px] font-[600]" data-testid="plan-summary-plan">
        {balance.planName}
      </div>
      <div className="text-[28px] font-[600]" data-testid="plan-summary-left">
        {balance.whole === 1
          ? t('videos_left_one', '{{videos}} video left', {
              videos: videosText(balance.whole),
            })
          : t('videos_left_many', '{{videos}} videos left', {
              videos: videosText(balance.whole),
            })}
      </div>
      {shownGroups.length > 0 && (
        <ul
          className="flex flex-col gap-[4px]"
          data-testid="plan-summary-groups"
        >
          {shownGroups.map((group) => (
            <li
              key={`${group.kind}-${group.until}`}
              className="text-textItemBlur"
              data-testid={`plan-summary-group-${group.kind}`}
            >
              {group.kind === 'this_month'
                ? t('group_line_plan', '{{what}}: {{videos}}', {
                    what: words[group.kind],
                    videos: videosText(group.whole),
                  })
                : group.until
                ? t('group_line', '{{what}}: {{videos}} until {{date}}', {
                    what: words[group.kind],
                    videos: videosText(group.whole),
                    date: dayText(group.until, { dateStyle: 'medium' }),
                  })
                : t('group_line_no_end', '{{what}}: {{videos}}, no end date', {
                    what: words[group.kind],
                    videos: videosText(group.whole),
                  })}
            </li>
          ))}
        </ul>
      )}
      {balance.nextCharge && currency && (
        <div data-testid="plan-summary-next-charge">
          {t('next_charge', 'Next charge {{price}} on {{date}}', {
            price: formatPrice(balance.nextCharge.cents, currency),
            date: dayText(balance.nextCharge.at, { dateStyle: 'medium' }),
          })}
        </div>
      )}
      {moving && balance.nextCharge && (
        <div data-testid="plan-summary-moving">
          {t('moving_to_plan', 'From {{date}} you move to {{plan}}.', {
            date: dayText(balance.nextCharge.at, { dateStyle: 'medium' }),
            plan: moving.name,
          })}
        </div>
      )}
      {cancelled && (
        <div data-testid="plan-summary-cancelled">{cancelled.sentence}</div>
      )}
      {message && <div data-testid="plan-summary-message">{message}</div>}
      <div className="flex flex-wrap items-center gap-[12px]">
        {active && !cancelled && !confirming && (
          <Button
            secondary={true}
            className="min-h-[44px]"
            onClick={() => setConfirming(true)}
            data-testid="plan-cancel"
          >
            {t('cancel_plan', 'Cancel plan')}
          </Button>
        )}
        <WorkspaceLink
          href="/billing/history"
          className="hover:text-newTextColor underline"
          data-testid="plan-summary-history"
        >
          {t('where_my_videos_went', 'Video usage details')}
        </WorkspaceLink>
      </div>
      {active && !cancelled && confirming && (
        <div
          className="flex flex-col gap-[12px] border-t border-newTableBorder pt-[12px]"
          data-testid="plan-cancel-step"
        >
          <div data-testid="plan-cancel-sentence">
            {current?.currentPeriodEnd
              ? t(
                  'cancel_runs_until',
                  'Your plan runs until {{date}}. Every video you have stays usable until its date.',
                  {
                    date: dayText(current.currentPeriodEnd, {
                      dateStyle: 'medium',
                    }),
                  }
                )
              : t(
                  'cancel_stays',
                  'Every video you have stays usable until its date.'
                )}
          </div>
          <div className="flex flex-wrap gap-[12px]">
            <Button
              loading={busy}
              className="min-h-[44px]"
              onClick={cancel}
              data-testid="plan-cancel-confirm"
            >
              {t('confirm_cancel', 'Confirm cancel')}
            </Button>
            <Button
              secondary={true}
              className="min-h-[44px]"
              onClick={() => setConfirming(false)}
              data-testid="plan-cancel-keep"
            >
              {t('keep_plan', 'Keep my plan')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

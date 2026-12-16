'use client';

// The app header's counts, both from the server: "N videos left" and, on a posting plan, "x of y posts today".
import React, { FC } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { WorkspaceLink } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useVideoBalance } from '@gitroom/frontend/components/billing/videos/use.video.balance';
import { usePostsToday } from '@gitroom/frontend/components/billing/use.posts.today';
import { usePricing } from '@gitroom/frontend/components/site/pricing/use.pricing';
import { videosText } from '@gitroom/frontend/components/billing/billing.format';
import { useAppView } from '@gitroom/helpers/utils/use.app.view';

// Nothing until the server has answered: a number is never guessed.
export const BalanceHeader: FC = () => {
  const t = useT();
  const { data: balance } = useVideoBalance();
  const { data: today } = usePostsToday();
  const { data: pricing } = usePricing();
  const appView = useAppView();

  if (!balance) {
    return null;
  }

  const onPostPlan =
    pricing?.plans.find((plan) => plan.key === balance.plan)?.kind === 'post';

  const videosLeft =
    balance.whole === 1
      ? t('videos_left_one', '{{videos}} video left', {
          videos: videosText(balance.whole),
        })
      : t('videos_left_many', '{{videos}} videos left', {
          videos: videosText(balance.whole),
        });

  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:gap-[10px] whitespace-nowrap">
      {appView ? (
        <span data-testid="header-videos-left">{videosLeft}</span>
      ) : (
        <WorkspaceLink
          href="/billing"
          className="hover:text-newTextColor"
          data-testid="header-videos-left"
        >
          {videosLeft}
        </WorkspaceLink>
      )}
      {onPostPlan && !!today?.limit && (
        <>
          <span className="hidden sm:inline">·</span>
          <span data-testid="header-posts-today">
            {today.limit === 1
              ? t('posts_today_one', '{{used}} of {{limit}} post today', {
                  used: today.used,
                  limit: today.limit,
                })
              : t('posts_today_many', '{{used}} of {{limit}} posts today', {
                  used: today.used,
                  limit: today.limit,
                })}
          </span>
        </>
      )}
    </div>
  );
};

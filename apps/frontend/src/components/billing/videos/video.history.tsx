'use client';

// "Video usage details" (C4): every video used, given back, added or expired in this workspace, newest first,
// as whole videos, the date, the recording's name and its length. A page at a time, by the server's cursor.
import React, { FC } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { WorkspaceLink } from '@gitroom/frontend/components/layout/workspace.navigation';
import { usePricing } from '@gitroom/frontend/components/site/pricing/use.pricing';
import {
  useVideoHistory,
  VideoHistoryItem,
} from '@gitroom/frontend/components/billing/videos/use.video.history';
import {
  formatPrice,
  timeText,
  videosText,
} from '@gitroom/frontend/components/billing/billing.format';

// Whether the videos of a kind leave the balance (shown with a minus) or reach it (a plus).
const LEAVES: Record<VideoHistoryItem['kind'], boolean> = {
  used: true,
  expired: true,
  given_back: false,
  plan: false,
  bought: false,
  trial: false,
};

// One line of the history.
const HistoryRow: FC<{ item: VideoHistoryItem; currency?: string }> = ({
  item,
  currency,
}) => {
  const t = useT();
  const words: Record<VideoHistoryItem['kind'], string> = {
    used: t('history_used', 'Used'),
    given_back: t('history_given_back', 'Given back'),
    plan: t('history_plan', 'From your plan'),
    bought: t('history_bought', 'Bought'),
    trial: t('history_trial', 'Free edits'),
    expired: t('history_expired', 'Expired'),
  };
  return (
    <div
      className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-[12px] sm:gap-[16px] bg-newBgColorInner rounded-[12px] p-[12px] sm:p-[16px] border border-newTableBorder"
      data-testid="video-history-row"
      data-kind={item.kind}
    >
      <div className="flex flex-col min-w-0">
        <div
          className="font-[600] break-words"
          data-testid="video-history-title"
        >
          {words[item.kind]}
          {item.title ? ` · ${item.title}` : ''}
        </div>
        <div
          className="text-textItemBlur text-[14px]"
          data-testid="video-history-meta"
        >
          {timeText(item.at)}
          {item.length ? ` · ${item.length}` : ''}
          {item.pending ? ` · ${t('history_pending', 'Being made')}` : ''}
          {item.priceCents !== undefined && currency
            ? ` · ${formatPrice(item.priceCents, currency)}`
            : ''}
        </div>
      </div>
      <div className="font-[600] shrink-0" data-testid="video-history-videos">
        {LEAVES[item.kind] ? '−' : '+'}
        {videosText(item.count)}
      </div>
    </div>
  );
};

// The history of the workspace's videos.
export const VideoHistory: FC = () => {
  const t = useT();
  const { data, error, isLoading, size, setSize, isValidating } =
    useVideoHistory();
  const { data: pricing } = usePricing();

  if (isLoading) {
    return <LoadingComponent />;
  }
  if (error || !data) {
    return (
      <div data-testid="video-history-error">
        {t('history_unavailable', 'Your history could not be loaded.')}
      </div>
    );
  }

  // A row of 0 videos (an expiry too small to count) is not shown.
  const items = data
    .flatMap((page) => page.items)
    .filter((item) => item.count > 0);
  const last = data[data.length - 1];

  return (
    <div className="flex flex-col gap-[16px]" data-testid="video-history">
      <div className="flex flex-wrap items-center justify-between gap-[12px]">
        <div className="text-[24px] font-[600]">
          {t('where_my_videos_went', 'Video usage details')}
        </div>
        <WorkspaceLink
          href="/billing"
          className="hover:text-newTextColor underline"
          data-testid="video-history-back"
        >
          {t('back_to_billing', 'Back to billing')}
        </WorkspaceLink>
      </div>
      {!items.length && (
        <div className="text-textItemBlur" data-testid="video-history-empty">
          {t('history_empty', 'No videos have been used yet.')}
        </div>
      )}
      <div className="flex flex-col gap-[12px]">
        {items.map((item, index) => (
          <HistoryRow
            key={`${item.at}-${item.kind}-${index}`}
            item={item}
            currency={pricing?.currency}
          />
        ))}
      </div>
      {last.nextCursor && (
        <Button
          secondary={true}
          className="min-h-[44px]"
          loading={isValidating}
          onClick={() => setSize(size + 1)}
          data-testid="video-history-more"
        >
          {t('load_more', 'Load more')}
        </Button>
      )}
    </div>
  );
};

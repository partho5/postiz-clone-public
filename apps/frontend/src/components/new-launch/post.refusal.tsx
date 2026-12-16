'use client';

// Composer: why the server did not save the post (a 402), in the server's own words. When today's posts are
// used up it offers the next free day; the person still presses the schedule button themselves.
import React, { FC } from 'react';
import dayjs from 'dayjs';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { workspacePath } from '@gitroom/helpers/utils/workspace.path';
import { getTimezone } from '@gitroom/frontend/components/layout/set.timezone';
import { useCurrentBrand } from '@gitroom/frontend/components/brand/profile/use.current.brand';
import { dayText } from '@gitroom/frontend/components/billing/billing.format';
import { useAppView } from '@gitroom/helpers/utils/use.app.view';

export interface PostRefusal {
  code: string;
  message: string;
  // YYYY-MM-DD in the workspace's time zone, sent with DAILY_POST_LIMIT
  nextFreeDay?: string;
}

// The same time of day on another day of the workspace's calendar (the days the server counts), written
// in the person's own time zone for the date picker.
export const onDay = (date: dayjs.Dayjs, day: string, zone: string) =>
  dayjs
    .tz(`${day} ${date.tz(zone).format('HH:mm:ss')}`, zone)
    .tz(getTimezone());

export const PostRefusalNotice: FC<{
  refusal: PostRefusal;
  date: dayjs.Dayjs;
  onMove: (date: dayjs.Dayjs) => void;
}> = ({ refusal, date, onMove }) => {
  const t = useT();
  const { data: brand } = useCurrentBrand();
  const { nextFreeDay } = refusal;
  const appView = useAppView();

  return (
    <div
      className="flex flex-wrap items-center justify-end gap-[12px] w-full p-[12px] rounded-[8px] border border-newTableBorder bg-newBgColorInner text-[14px]"
      role="status"
      data-testid="post-refusal"
    >
      <div className="flex-1 min-w-[200px]" data-testid="post-refusal-message">
        {refusal.message}
      </div>
      {!appView && (
        <a
          className="underline"
          href={workspacePath('/billing')}
          target="_blank"
          rel="noreferrer"
          data-testid="post-refusal-plans"
        >
          {t('see_plans', 'See plans')}
        </a>
      )}
      {!!nextFreeDay && !!brand && (
        <Button
          type="button"
          className="min-h-[44px]"
          onClick={() => onMove(onDay(date, nextFreeDay, brand.timezone))}
          data-testid="post-refusal-move"
        >
          {t('move_to_day', 'Move to {{day}}', {
            day: dayText(nextFreeDay, { dateStyle: 'medium' }),
          })}
        </Button>
      )}
    </div>
  );
};

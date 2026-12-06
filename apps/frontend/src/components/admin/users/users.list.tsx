// Activity tracker (api.activity-tracker): /super-admin/users, the Users tab (TSD-10): every person (a signed-in user by
// user id, an anonymous phone by its device id), searched by a user id, a device id or an email, ordered by last seen,
// errors or AI edits, each row opening the person's log.
'use client';

import React, { FC, useEffect, useState } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useDebounce } from 'use-debounce';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { WorkspaceLink } from '@gitroom/frontend/components/layout/workspace.navigation';
import {
  PersonRow,
  usePeople,
} from '@gitroom/frontend/components/admin/users/users.hooks';
import { PeopleSort } from '@gitroom/frontend/components/admin/users/users.logic';
import {
  CopyIdButton,
  DeviceTag,
  LoadMore,
} from '@gitroom/frontend/components/admin/users/users.parts';

dayjs.extend(relativeTime);

// Shows the time since `iso` in words, such as "3 hours ago".
const timeAgo = (iso: string) => dayjs(iso).fromNow();

// One count of a row: its label above its number; `alert` shows a number over 0 in red.
const Count: FC<{ label: string; value: number; alert?: boolean }> = ({
  label,
  value,
  alert,
}) => (
  <div className="flex flex-col items-end min-w-[64px]">
    <div className="text-[11px] opacity-60 whitespace-nowrap">{label}</div>
    <div
      className={clsx(
        'font-mono',
        alert && value > 0 ? 'text-red-400 font-[600]' : 'opacity-90'
      )}
    >
      {value.toLocaleString()}
    </div>
  </div>
);

// One person: the ID (monospace, a copy button, the tag of an anonymous device), the email, the devices (model and app
// version), last seen and the counts. The row opens the person's log.
const PersonListRow: FC<{ person: PersonRow }> = ({ person }) => {
  const t = useT();
  return (
    <WorkspaceLink
      href={`/super-admin/users/${encodeURIComponent(person.id)}`}
      data-testid="users-row"
      className="flex flex-wrap gap-x-[16px] gap-y-[8px] px-[12px] py-[10px] text-[13px] border-b border-newTableBorder last:border-b-0 items-center hover:bg-boxHover"
    >
      <div className="flex-1 min-w-[260px] flex flex-col gap-[4px]">
        <div className="flex flex-wrap items-center gap-[8px]">
          <span data-testid="users-row-id" className="font-mono text-[12px] break-all">
            {person.id}
          </span>
          <CopyIdButton id={person.id} testId="users-copy-id" />
          {person.kind === 'device' ? <DeviceTag testId="users-device-tag" /> : null}
        </div>
        {person.email ? <div className="break-all">{person.email}</div> : null}
        <div className="flex flex-wrap gap-x-[12px] text-[12px] opacity-70">
          {person.devices.length === 0
            ? '—'
            : person.devices.map((device) => (
                <span key={device.deviceId} className="break-words">
                  {[device.manufacturer, device.model].filter(Boolean).join(' ') ||
                    device.deviceId.slice(0, 8)}
                  {device.appVersion ? ` · ${device.appVersion}` : ''}
                </span>
              ))}
        </div>
      </div>
      <div className="w-[120px] text-[12px] opacity-90">
        <div className="text-[11px] opacity-60">
          {t('activity_col_last_seen', 'Last seen')}
        </div>
        {person.lastSeenAt ? timeAgo(person.lastSeenAt) : '—'}
      </div>
      <div className="flex flex-wrap gap-[12px]">
        <Count label={t('activity_stat_activities', 'Activities')} value={person.counts.activities} />
        <Count label={t('activity_stat_errors', 'Errors')} value={person.counts.errors} alert />
        <Count label={t('users_recordings', 'Recordings')} value={person.counts.recordings} />
        <Count label={t('users_captions', 'Captions')} value={person.counts.captions} />
        <Count label={t('users_ai_edits', 'AI edits')} value={person.counts.aiEdits} />
        <Count
          label={t('users_failed_ai_edits', 'Failed AI edits')}
          value={person.counts.failedAiEdits}
          alert
        />
        <Count label={t('users_posts', 'Posts')} value={person.counts.posts} />
      </div>
    </WorkspaceLink>
  );
};

// The people of one search and order, page after page. A new search or order mounts a new list (see `UsersList`).
const PeopleList: FC<{ q: string; sort: PeopleSort }> = ({ q, sort }) => {
  const t = useT();
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  // The loaded pages by the cursor that read them ('' for the first), in the order they were asked.
  const [pages, setPages] = useState<Array<{ cursor: string; people: PersonRow[] }>>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const { data, isLoading, error } = usePeople({ q, sort, cursor });

  // A page joins the list; a page read again by SWR (focus revalidation) replaces its own rows.
  useEffect(() => {
    if (!data) {
      return;
    }
    const key = cursor ?? '';
    setPages((prev) => {
      const others = prev.filter((page) => page.cursor !== key);
      return prev.length === others.length
        ? [...prev, { cursor: key, people: data.people }]
        : prev.map((page) => (page.cursor === key ? { cursor: key, people: data.people } : page));
    });
    setNextCursor(data.nextCursor);
  }, [data, cursor]);

  // Each person once, in page order.
  const people = [
    ...new Map(pages.flatMap((page) => page.people).map((person) => [person.id, person])).values(),
  ];

  if (error && people.length === 0) {
    return (
      <div className="text-red-400">{t('users_failed', 'Failed to load the people.')}</div>
    );
  }
  if (!data && people.length === 0) {
    return <LoadingComponent />;
  }
  if (people.length === 0) {
    return (
      <div data-testid="users-empty" className="opacity-70">
        {q
          ? t('users_no_match', 'Nobody matches this search.')
          : t('activity_no_activity_yet', 'No activity yet')}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[12px] min-w-0">
      <div className="border border-newTableBorder rounded-[8px] bg-newBgColorInner min-w-0">
        {people.map((person) => (
          <PersonListRow key={person.id} person={person} />
        ))}
      </div>
      {error ? (
        <div className="text-[13px] text-red-400">
          {t('users_failed', 'Failed to load the people.')}
        </div>
      ) : null}
      {nextCursor ? (
        <LoadMore
          testId="users-load-more"
          loading={isLoading && !!cursor}
          onLoad={() => setCursor(nextCursor)}
        />
      ) : null}
    </div>
  );
};

// The Users tab: the search box (a user id, a device id or an email, read 300 ms after the last key), the order and
// the people.
export const UsersList: FC = () => {
  const t = useT();
  const [search, setSearch] = useState('');
  const [debouncedSearch] = useDebounce(search, 300);
  const [sort, setSort] = useState<PeopleSort>('last_seen');
  const q = debouncedSearch.trim();

  const sorts: Array<{ value: PeopleSort; label: string }> = [
    { value: 'last_seen', label: t('users_sort_last_seen', 'Last seen') },
    { value: 'errors', label: t('users_sort_errors', 'Most errors') },
    { value: 'edits', label: t('users_sort_edits', 'Most AI edits') },
  ];

  return (
    <div className="flex flex-col gap-[16px] text-textColor w-full min-w-0">
      <div className="text-[20px] font-[600]">{t('view_users', 'Users')}</div>
      <div className="flex flex-wrap gap-[8px] sm:gap-[12px] items-stretch sm:items-end bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[12px]">
        <div className="flex flex-col gap-[6px] flex-1 sm:flex-none w-full sm:w-auto">
          <div className="text-[12px] opacity-70">
            {t('users_search', 'User id, device id or email')}
          </div>
          <input
            data-testid="users-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="user@example.com"
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor w-full sm:min-w-[320px]"
          />
        </div>
        <div className="flex flex-col gap-[6px]">
          <div className="text-[12px] opacity-70">{t('users_sort', 'Order')}</div>
          <select
            data-testid="users-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as PeopleSort)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor"
          >
            {sorts.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <PeopleList key={`${q}|${sort}`} q={q} sort={sort} />
    </div>
  );
};

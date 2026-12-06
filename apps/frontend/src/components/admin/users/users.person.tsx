// Activity tracker (api.activity-tracker): /super-admin/users/[id], the log of one person (TSD-10): the header (ID, kind,
// email, devices, first and last seen, counts), the range, the filter box and toggles, then every line of the person's
// log grouped by day, newest first; a line opens its stored data. The address keeps the range, the filter and the
// toggles, so a link to a moment can be shared.
'use client';

import React, { FC, ReactNode, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import dayjs from 'dayjs';
import { useSearchParams } from 'next/navigation';
import { useDebounce } from 'use-debounce';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  useWorkspaceRouter,
  WorkspaceLink,
} from '@gitroom/frontend/components/layout/workspace.navigation';
import {
  PersonLogLine,
  PersonRow,
  usePersonData,
  usePersonLog,
} from '@gitroom/frontend/components/admin/users/users.hooks';
import {
  filterLines,
  groupByDay,
  isDeferred,
  LineFilter,
  LogState,
  logStateQuery,
  rangeTimes,
  readLogState,
  shortId,
} from '@gitroom/frontend/components/admin/users/users.logic';
import {
  CopyIdButton,
  DeviceTag,
  JsonView,
  LoadMore,
} from '@gitroom/frontend/components/admin/users/users.parts';

// Shows a date and time in the viewer's zone, such as "2026-11-21 13:05".
const dateTime = (iso: string | null) => (iso ? dayjs(iso).format('YYYY-MM-DD HH:mm') : '—');

// A line of the log with a key that stays the same while the list grows.
type KeyedLine = PersonLogLine & { key: string };

// One labelled value in the header; `alert` shows it in red.
const Field: FC<{ label: string; alert?: boolean; children: ReactNode }> = ({
  label,
  alert,
  children,
}) => (
  <div className="min-w-0">
    <div className="text-[12px] opacity-60">{label}</div>
    <div className={`break-words ${alert ? 'text-red-400 font-[600]' : ''}`}>{children}</div>
  </div>
);

// The header of the person: the ID with a copy button and the tag of an anonymous device, the email, a link back to
// the Users tab, each device linking to its Activity replay, first and last seen, and the counts.
const PersonHeader: FC<{ person: PersonRow }> = ({ person }) => {
  const t = useT();
  const { counts } = person;
  return (
    <div
      data-testid="person-header"
      className="flex flex-col gap-[12px] bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[16px] min-w-0"
    >
      <div className="flex flex-wrap justify-between gap-[8px] items-start">
        <div className="min-w-0 flex flex-col gap-[4px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <span data-testid="person-id" className="font-mono text-[16px] font-[600] break-all">
              {person.id}
            </span>
            <CopyIdButton id={person.id} testId="person-copy-id" />
            {person.kind === 'device' ? (
              <DeviceTag testId="person-device-tag" />
            ) : (
              <span className="text-[11px] px-[6px] py-[1px] rounded-[4px] border border-newTableBorder opacity-80">
                {t('users_kind_user', 'user')}
              </span>
            )}
          </div>
          {person.email ? <div className="break-all">{person.email}</div> : null}
        </div>
        <WorkspaceLink
          href="/super-admin/users"
          data-testid="person-back"
          className="text-[13px] opacity-80 underline"
        >
          {t('users_back', 'Back to users')}
        </WorkspaceLink>
      </div>
      <div className="flex flex-wrap gap-x-[16px] gap-y-[4px] text-[13px]">
        {person.devices.map((device) => (
          <WorkspaceLink
            key={device.deviceId}
            href={`/super-admin/activity/${encodeURIComponent(device.deviceId)}`}
            data-testid="person-device-link"
            className="underline break-words"
          >
            {[device.manufacturer, device.model].filter(Boolean).join(' ') ||
              device.deviceId.slice(0, 8)}
            {device.appVersion ? ` · ${device.appVersion}` : ''}
          </WorkspaceLink>
        ))}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-9 gap-[12px] text-[13px]">
        <Field label={t('activity_first_seen', 'First seen')}>{dateTime(person.firstSeenAt)}</Field>
        <Field label={t('activity_col_last_seen', 'Last seen')}>{dateTime(person.lastSeenAt)}</Field>
        <Field label={t('activity_stat_activities', 'Activities')}>{counts.activities.toLocaleString()}</Field>
        <Field label={t('activity_stat_errors', 'Errors')} alert={counts.errors > 0}>
          {counts.errors.toLocaleString()}
        </Field>
        <Field label={t('users_recordings', 'Recordings')}>{counts.recordings.toLocaleString()}</Field>
        <Field label={t('users_captions', 'Captions')}>{counts.captions.toLocaleString()}</Field>
        <Field label={t('users_ai_edits', 'AI edits')}>{counts.aiEdits.toLocaleString()}</Field>
        <Field label={t('users_failed_ai_edits', 'Failed AI edits')} alert={counts.failedAiEdits > 0}>
          {counts.failedAiEdits.toLocaleString()}
        </Field>
        <Field label={t('users_posts', 'Posts')}>{counts.posts.toLocaleString()}</Field>
      </div>
    </div>
  );
};

// The stored data of an opened line as a tree; a deferred payload is fetched first.
const LineData: FC<{ id: string; data: unknown }> = ({ id, data }) => {
  const t = useT();
  const deferred = isDeferred(data) ? data : null;
  const { data: fetched, error } = usePersonData(id, deferred);
  if (data === null || data === undefined) {
    return <div className="opacity-70">{t('users_no_data', 'No stored data for this line.')}</div>;
  }
  if (!deferred) {
    return <JsonView value={data} />;
  }
  if (error) {
    return <div className="text-red-400">{t('users_data_failed', 'Could not load this data.')}</div>;
  }
  if (fetched === undefined) {
    return (
      <div data-testid="person-line-data-loading" className="opacity-70">
        {t('users_loading_data', 'Loading the stored data ({{size}} KB)…', {
          size: Math.ceil(deferred.bytes / 1024),
        })}
      </div>
    );
  }
  return <JsonView value={fetched} />;
};

// One line: the phone's time, PHONE or SERVER, the text (red for an error or a failed step) and the video's short id.
// A click opens its stored data under it.
const PersonLineRow: FC<{
  id: string;
  line: KeyedLine;
  open: boolean;
  onToggle: () => void;
}> = ({ id, line, open, onToggle }) => {
  const t = useT();
  return (
    <div className="flex flex-col">
      <button
        type="button"
        data-testid="person-line"
        data-who={line.who}
        aria-expanded={open}
        onClick={onToggle}
        className="grid grid-cols-[72px_72px_1fr_76px] gap-[8px] items-baseline py-[3px] text-[14px] w-full text-start rounded-[4px] hover:bg-boxHover cursor-pointer"
      >
        <span className="font-mono text-[12px] opacity-70">{line.time.slice(11)}</span>
        <span
          className={clsx(
            'text-[11px] font-[600] text-center rounded-[4px] px-[4px]',
            line.who === 'PHONE' ? 'bg-boxFocused text-textItemFocused' : 'border border-newTableBorder'
          )}
        >
          {line.who === 'PHONE' ? t('users_phone', 'PHONE') : t('users_server', 'SERVER')}
        </span>
        <span
          dir="auto"
          data-testid="person-line-text"
          className={clsx('min-w-0 break-words', line.error && 'text-red-400 font-[600]')}
        >
          {line.text}
        </span>
        <span
          data-testid="person-line-video"
          title={line.video ?? undefined}
          className="font-mono text-[12px] opacity-60 text-end"
        >
          {line.video ? shortId(line.video) : ''}
        </span>
      </button>
      {open ? (
        <div data-testid="person-line-data" className="ps-[80px] pb-[8px] text-[13px] min-w-0">
          <LineData id={id} data={line.data} />
        </div>
      ) : null}
    </div>
  );
};

// The log of one range, page after page, narrowed by the filter. A new range mounts a new log (see `UsersPerson`).
// The first page's person goes up to the header through `onPerson`.
const PersonLog: FC<{
  id: string;
  from: string;
  to: string;
  filter: LineFilter;
  onPerson: (person: PersonRow) => void;
}> = ({ id, from, to, filter, onPerson }) => {
  const t = useT();
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  // The loaded pages by the cursor that read them ('' for the first), in the order they were asked.
  const [pages, setPages] = useState<Array<{ cursor: string; lines: KeyedLine[] }>>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  // Which lines are open, by key.
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const personOut = useRef(onPerson);
  personOut.current = onPerson;
  const { data, isLoading, error } = usePersonLog(id, { ...rangeTimes(from, to), cursor });

  // A page joins the log; a page read again by SWR (focus revalidation) replaces its own lines. The first page also
  // gives the header its person.
  useEffect(() => {
    if (!data) {
      return;
    }
    const key = cursor ?? '';
    const lines = data.lines.map((line, i) => ({ ...line, key: `${key}:${i}` }));
    setPages((prev) => {
      const others = prev.filter((page) => page.cursor !== key);
      return prev.length === others.length
        ? [...prev, { cursor: key, lines }]
        : prev.map((page) => (page.cursor === key ? { cursor: key, lines } : page));
    });
    setNextCursor(data.nextCursor);
    if (!cursor) {
      personOut.current(data.person);
      setTruncated(data.truncated);
    }
  }, [data, cursor]);

  const all = pages.flatMap((page) => page.lines);

  if (error && all.length === 0) {
    return <div className="text-red-400">{t('users_log_failed', 'Failed to load the log.')}</div>;
  }
  if (!data && all.length === 0) {
    return <LoadingComponent />;
  }

  const days = groupByDay(filterLines(all, filter));

  return (
    <div className="flex flex-col gap-[12px] min-w-0">
      {truncated ? (
        <div className="text-[13px] opacity-80">
          {t(
            'users_log_truncated',
            'A device of this person has more anonymous stretches than one read follows; some anonymous lines may be missing.'
          )}
        </div>
      ) : null}
      {days.length === 0 ? (
        <div data-testid="person-empty" className="opacity-70">
          {all.length === 0
            ? t('users_log_empty', 'Nothing in this range.')
            : t('users_log_no_match', 'No lines match the filter.')}
        </div>
      ) : (
        days.map((day) => (
          <section
            key={day.day}
            data-testid="person-day"
            className="border border-newTableBorder rounded-[8px] bg-newBgColorInner px-[12px] pb-[10px] min-w-0"
          >
            <h3 className="text-[15px] font-[600] py-[10px] border-b border-newTableBorder">
              {dayjs(day.day).format('DD/MM/YYYY')}
            </h3>
            {day.lines.map((line) => (
              <PersonLineRow
                key={line.key}
                id={id}
                line={line}
                open={!!open[line.key]}
                onToggle={() => setOpen((prev) => ({ ...prev, [line.key]: !prev[line.key] }))}
              />
            ))}
          </section>
        ))
      )}
      {error ? (
        <div className="text-[13px] text-red-400">{t('users_log_failed', 'Failed to load the log.')}</div>
      ) : null}
      {nextCursor ? (
        <LoadMore
          testId="person-load-more"
          loading={isLoading && !!cursor}
          onLoad={() => setCursor(nextCursor)}
        />
      ) : null}
    </div>
  );
};

// The log page of one person. The address gives the starting range, filter and toggles; every change is written back
// (the filter text 300 ms after the last key).
export const UsersPerson: FC<{ id: string }> = ({ id }) => {
  const t = useT();
  const searchParams = useSearchParams();
  const router = useWorkspaceRouter();
  const [state, setState] = useState<LogState>(() => readLogState(searchParams, new Date()));
  const [text, setText] = useState(state.text);
  const [debouncedText] = useDebounce(text, 300);
  const [person, setPerson] = useState<PersonRow | null>(null);
  const opened = useRef(true);

  // The filter text reaches the log (and the address) once typing pauses.
  useEffect(() => {
    setState((prev) => (prev.text === debouncedText ? prev : { ...prev, text: debouncedText }));
  }, [debouncedText]);

  // The address follows every change after the page opened, so the link can be shared.
  useEffect(() => {
    if (opened.current) {
      opened.current = false;
      return;
    }
    router.replace(`/super-admin/users/${encodeURIComponent(id)}?${logStateQuery(state)}`, {
      scroll: false,
    });
  }, [state, id, router]);

  // Turns a toggle on or off; phone only and server only exclude each other.
  const toggle = (key: 'phoneOnly' | 'serverOnly' | 'errorsOnly') =>
    setState((prev) => {
      const on = !prev[key];
      return {
        ...prev,
        [key]: on,
        ...(on && key === 'phoneOnly' ? { serverOnly: false } : {}),
        ...(on && key === 'serverOnly' ? { phoneOnly: false } : {}),
      };
    });

  // Sets one end of the range; an emptied date input keeps the day before.
  const setDay = (key: 'from' | 'to', value: string) => {
    if (value) {
      setState((prev) => ({ ...prev, [key]: value }));
    }
  };

  const toggles: Array<{ key: 'phoneOnly' | 'serverOnly' | 'errorsOnly'; testId: string; label: string }> = [
    { key: 'phoneOnly', testId: 'person-toggle-phone', label: t('users_phone_only', 'Phone only') },
    { key: 'serverOnly', testId: 'person-toggle-server', label: t('users_server_only', 'Server only') },
    { key: 'errorsOnly', testId: 'person-toggle-errors', label: t('users_errors_only', 'Errors only') },
  ];

  return (
    <div className="flex flex-col gap-[16px] text-textColor w-full min-w-0">
      {person ? <PersonHeader person={person} /> : null}
      <div className="flex flex-wrap gap-[8px] sm:gap-[12px] items-stretch sm:items-end bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[12px]">
        <div className="flex flex-col gap-[6px]">
          <div className="text-[12px] opacity-70">{t('users_from', 'From')}</div>
          <input
            type="date"
            data-testid="person-from"
            value={state.from}
            max={state.to}
            onChange={(e) => setDay('from', e.target.value)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor"
          />
        </div>
        <div className="flex flex-col gap-[6px]">
          <div className="text-[12px] opacity-70">{t('users_to', 'To')}</div>
          <input
            type="date"
            data-testid="person-to"
            value={state.to}
            min={state.from}
            onChange={(e) => setDay('to', e.target.value)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor"
          />
        </div>
        <div className="flex flex-col gap-[6px] flex-1 min-w-[220px]">
          <div className="text-[12px] opacity-70">
            {t('users_filter', 'Filter the lines (text, an edit id, a file id)')}
          </div>
          <input
            data-testid="person-filter"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor w-full"
          />
        </div>
        {toggles.map((toggleOf) => (
          <label
            key={toggleOf.key}
            className="flex items-center gap-[6px] text-[13px] cursor-pointer h-[38px] select-none"
          >
            <input
              type="checkbox"
              data-testid={toggleOf.testId}
              checked={state[toggleOf.key]}
              onChange={() => toggle(toggleOf.key)}
            />
            {toggleOf.label}
          </label>
        ))}
      </div>
      <PersonLog
        key={`${state.from}|${state.to}`}
        id={id}
        from={state.from}
        to={state.to}
        filter={state}
        onPerson={setPerson}
      />
    </div>
  );
};

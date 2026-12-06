// Activity tracker (api.activity-tracker): the pure parts of the super admin's Users tab and the log of one person
// (TSD-10): the query strings of the people, log and data routes, the log's days and filters, and the log page's
// address (range, filter text and toggles), so a link to a moment can be shared.
import dayjs from 'dayjs';
import type {
  DeferredData,
  PersonLogLine,
} from '@gitroom/frontend/components/admin/users/users.hooks';

// The orders of the people list: newest last seen, most errors, most AI edits.
export type PeopleSort = 'last_seen' | 'errors' | 'edits';
export const PEOPLE_SORTS: readonly PeopleSort[] = ['last_seen', 'errors', 'edits'];

// How many days back the log page starts when its address names no range (today and the 6 days before).
export const DEFAULT_LOG_DAYS = 7;

// The format of a date input's value, and of a day of the log.
const DAY = 'YYYY-MM-DD';

// A query string from these values: each text trimmed, empty ones and missing ones left out.
const queryOf = (values: Record<string, string | number | undefined | null>) => {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    const text = value === undefined || value === null ? '' : String(value).trim();
    if (text) {
      query.set(key, text);
    }
  }
  return query.toString();
};

// The query of the people route: the search text (a user id, a device id or an email), the order, the page before's
// cursor and the page size.
export const peopleQuery = (params: {
  q?: string;
  sort?: string;
  cursor?: string;
  limit?: number;
}) =>
  queryOf({
    q: params.q,
    sort: params.sort,
    cursor: params.cursor,
    limit: params.limit,
  });

// The query of a person's log route: the range (ISO times), the page before's cursor and the page size.
export const logQuery = (params: {
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
}) =>
  queryOf({
    from: params.from,
    to: params.to,
    cursor: params.cursor,
    limit: params.limit,
  });

// Whether a line's data is a reference to a payload too big to send inline.
export const isDeferred = (data: unknown): data is DeferredData =>
  !!data &&
  typeof data === 'object' &&
  (data as { deferred?: unknown }).deferred === true;

// The query of the data route for a deferred payload: `edit` with `seq` (a trace row), with `stage` and `task` (a
// hand-over or stage row, `task` sent even when empty), alone (the edit), or `caption`.
export const dataQuery = (deferred: DeferredData) => {
  const query = new URLSearchParams();
  if (deferred.caption_id) {
    query.set('caption', deferred.caption_id);
    return query.toString();
  }
  if (deferred.edit_id) {
    query.set('edit', deferred.edit_id);
  }
  if (typeof deferred.seq === 'number') {
    query.set('seq', String(deferred.seq));
  } else if (deferred.stage) {
    query.set('stage', deferred.stage);
    query.set('task', deferred.task ?? '');
  }
  return query.toString();
};

// The short id of a video, as a log line shows it: its first 8 characters.
export const shortId = (id: string) => id.slice(0, 8);

// One day of the log: the day in the phone's clock ("YYYY-MM-DD") and its lines, newest first.
export interface LogDay<T> {
  day: string;
  lines: T[];
}

// Groups lines into days of the phone's clock, newest day first, each day's lines newest first. Lines at the same time
// keep the order they came in.
export const groupByDay = <T extends Pick<PersonLogLine, 'at' | 'time'>>(
  lines: readonly T[]
): LogDay<T>[] => {
  const newest = lines
    .map((line, i) => ({ line, i, at: Date.parse(line.at) }))
    .sort((a, b) => b.at - a.at || a.i - b.i)
    .map(({ line }) => line);
  const days = new Map<string, T[]>();
  for (const line of newest) {
    const day = line.time.slice(0, 10);
    days.set(day, [...(days.get(day) ?? []), line]);
  }
  return [...days].map(([day, dayLines]) => ({ day, lines: dayLines }));
};

// What narrows the log: a text over each line (its text, video id and edit id, case ignored) and three toggles.
export interface LineFilter {
  text: string;
  phoneOnly: boolean;
  serverOnly: boolean;
  errorsOnly: boolean;
}

// The lines every part of the filter lets through, in their order.
export const filterLines = <
  T extends Pick<PersonLogLine, 'who' | 'error' | 'text' | 'video' | 'edit'>,
>(
  lines: readonly T[],
  filter: LineFilter
): T[] => {
  const text = filter.text.trim().toLowerCase();
  return lines.filter(
    (line) =>
      (!filter.phoneOnly || line.who === 'PHONE') &&
      (!filter.serverOnly || line.who === 'SERVER') &&
      (!filter.errorsOnly || line.error) &&
      (!text ||
        [line.text, line.video ?? '', line.edit ?? ''].some((value) =>
          value.toLowerCase().includes(text)
        ))
  );
};

// The state of the log page its address keeps: the range as two days ("YYYY-MM-DD", the viewer's calendar), the
// filter text and the toggles.
export interface LogState extends LineFilter {
  from: string;
  to: string;
}

// The range the log page opens with: the last DEFAULT_LOG_DAYS days, today included.
export const defaultRange = (now: Date) => ({
  from: dayjs(now)
    .subtract(DEFAULT_LOG_DAYS - 1, 'day')
    .format(DAY),
  to: dayjs(now).format(DAY),
});

// Whether a text is a day the range can use.
const isDay = (value: string | null): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid();

// The log page's state from its address; a missing or wrong day falls back to the default range.
export const readLogState = (
  params: { get: (key: string) => string | null },
  now: Date
): LogState => {
  const range = defaultRange(now);
  const from = params.get('from');
  const to = params.get('to');
  return {
    from: isDay(from) ? from : range.from,
    to: isDay(to) ? to : range.to,
    text: params.get('q') ?? '',
    phoneOnly: params.get('phone') === '1',
    serverOnly: params.get('server') === '1',
    errorsOnly: params.get('errors') === '1',
  };
};

// The log page's address query of a state: the range, the filter text when there is one and each toggle that is on.
export const logStateQuery = (state: LogState) =>
  queryOf({
    from: state.from,
    to: state.to,
    q: state.text,
    phone: state.phoneOnly ? '1' : undefined,
    server: state.serverOnly ? '1' : undefined,
    errors: state.errorsOnly ? '1' : undefined,
  });

// The range the log route reads for two days of the viewer's calendar: from the start of the first to the end of the
// last, as ISO times.
export const rangeTimes = (from: string, to: string) => ({
  from: dayjs(from).startOf('day').toISOString(),
  to: dayjs(to).endOf('day').toISOString(),
});

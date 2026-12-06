// Activity tracker (api.activity-tracker): SWR hooks and response types for the super admin's Users tab and the log of
// one person (TSD-10), read from /admin/tracker/people* (TSD-09). The types copy the backend's shapes in
// tracker.people.service.ts and tracker.person.log.ts.
'use client';

import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  dataQuery,
  logQuery,
  peopleQuery,
  PeopleSort,
} from '@gitroom/frontend/components/admin/users/users.logic';

// Who a person is: a signed-in user (keyed by the user id) or an anonymous phone (keyed by its tracker device id).
export type PersonKind = 'user' | 'device';

// One device of a person, as the people list and the log header show it.
export interface PersonDevice {
  deviceId: string;
  model: string | null;
  manufacturer: string | null;
  appVersion: string | null;
  lastSeenAt: string;
}

// The counts of one person: phone activities, phone errors, recordings saved, captions, AI edits, failed AI edits and
// posts made from their captions. A device person has phone counts only.
export interface PersonCounts {
  activities: number;
  errors: number;
  recordings: number;
  captions: number;
  aiEdits: number;
  failedAiEdits: number;
  posts: number;
}

// One row of the people list, and the header of a person's log. `id` is the user id or the device id.
export interface PersonRow {
  id: string;
  kind: PersonKind;
  email: string | null;
  devices: PersonDevice[];
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  counts: PersonCounts;
}

// One page of the people list; `nextCursor` is null on the last page.
export interface PeoplePage {
  people: PersonRow[];
  nextCursor: string | null;
}

// One line of a person's log: when (UTC `at`, and `time` in the phone's clock, "YYYY-MM-DD HH:mm:ss"), who did it, the
// video it belongs to, the AI edit it belongs to, whether it is an error or a failed step, the line and its stored data
// (a DeferredData when that is over 256 KB).
export interface PersonLogLine {
  at: string;
  time: string;
  who: 'PHONE' | 'SERVER';
  video: string | null;
  edit?: string;
  error: boolean;
  text: string;
  data: unknown;
}

// One page of a person's log, newest line first. `tz` is the phone's clock (minutes east of UTC). `truncated` says some
// anonymous rows of a device may be missing.
export interface PersonLogPage {
  person: PersonRow;
  from: string;
  to: string;
  tz: number;
  lines: PersonLogLine[];
  nextCursor: string | null;
  truncated: boolean;
}

// A line's stored data too big to send inline: its size and hash, and what the data route needs to fetch it (a trace
// row: `edit_id` and `seq`; a hand-over or stage row: `edit_id`, `stage` and `task`; the edit: `edit_id` alone; a
// caption: `caption_id`).
export interface DeferredData {
  deferred: true;
  bytes: number;
  sha256: string;
  edit_id?: string;
  seq?: number;
  stage?: string;
  task?: string;
  caption_id?: string;
}

// Fetches one page of people, filtered by `q` and ordered by `sort`; `cursor` is the page before's nextCursor.
export const usePeople = (params: {
  q: string;
  sort: PeopleSort;
  cursor?: string;
}) => {
  const fetch = useFetch();
  return useSWR<PeoplePage>(
    `/admin/tracker/people?${peopleQuery(params)}`,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load people');
      }
      return res.json();
    }
  );
};

// Fetches one page of a person's log between `from` and `to` (ISO times), newest first; `cursor` is the page before's
// nextCursor.
export const usePersonLog = (
  id: string,
  params: { from?: string; to?: string; cursor?: string }
) => {
  const fetch = useFetch();
  return useSWR<PersonLogPage>(
    `/admin/tracker/people/${encodeURIComponent(id)}/log?${logQuery(params)}`,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load the log');
      }
      return res.json();
    }
  );
};

// Fetches one deferred payload of a person's log, whole; nothing is read while `deferred` is null.
export const usePersonData = (id: string, deferred: DeferredData | null) => {
  const fetch = useFetch();
  return useSWR<unknown>(
    deferred
      ? `/admin/tracker/people/${encodeURIComponent(id)}/data?${dataQuery(deferred)}`
      : null,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load the data');
      }
      return res.json();
    }
  );
};

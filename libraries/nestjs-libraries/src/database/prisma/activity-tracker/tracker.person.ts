// Activity tracker (api.activity-tracker): who a phone activity belongs to, for the super admin's log per person (TSD-09).
// A person is keyed by an id, not an email: a signed-in user by their user id, an anonymous phone by its tracker device
// id (the salted SHA-256 of the MediaDrm id the app sends). The rule:
// - a row with a user id belongs to that user;
// - a row with no user id (anonymous) belongs to the first user who signed in on THAT device at or after the row's
//   time (the device's first row with a user id whose start is not earlier), so onboarding before a sign-in joins the
//   person's story and a device used by two accounts splits by time;
// - an anonymous row with no sign-in on its device after it belongs to the device id, an anonymous person.
import type { Prisma } from '@prisma/client';

export type PersonKind = 'user' | 'device';

// A person: a user id or a device id.
export interface PersonRef {
  kind: PersonKind;
  id: string;
}

// The columns of an activity row the rule reads.
export interface PersonRow {
  userId: string | null;
  startedAt: Date;
  seq: number;
}

// Anonymous rows of one device with a start from `from` to `to` (both included) belong to `person`.
export interface AnonymousRun {
  deviceId: string;
  from: Date;
  to: Date;
  person: PersonRef;
}

// The reads the rule needs from the database (TrackerRepository answers them).
export interface PersonReads {
  // The devices on which the user has at least one row.
  deviceIdsOfUser(userId: string): Promise<string[]>;
  // The device's earliest anonymous row with a start from `since` to `until` and, when `after` is given, after it.
  firstAnonymousActivity(params: {
    deviceId: string;
    since: Date;
    after: Date | null;
    until: Date;
  }): Promise<{ startedAt: Date } | null>;
  // The device's earliest row with a user id that starts at or after `from`.
  firstSignedActivity(params: {
    deviceId: string;
    from: Date;
  }): Promise<{ userId: string; startedAt: Date } | null>;
}

// The activity rows of one person: the rows with their user id (none for a device person) and the anonymous stretches
// the rule gives them. `truncated` says a device had more anonymous stretches than one read follows.
export interface PersonFilter {
  userId: string | null;
  anonymous: { deviceId: string; from: Date; to: Date }[];
  truncated: boolean;
}

// The most anonymous stretches one device is followed through in one read.
export const MAX_ANONYMOUS_RUNS = 1000;

// The name of the activity the app logs when a recording is saved (ScreenRecordService `record_saved`).
export const RECORDING_ACTIVITY = 'record_saved';

const userRef = (id: string): PersonRef => ({ kind: 'user', id });
const deviceRef = (id: string): PersonRef => ({ kind: 'device', id });

// Whether two persons are the same.
export const samePerson = (a: PersonRef, b: PersonRef) => a.kind === b.kind && a.id === b.id;

// The person of each of one device's rows, in the order given (the rule above). The rows may come in any order.
export function personsOfDeviceRows(deviceId: string, rows: readonly PersonRow[]): PersonRef[] {
  const signed = rows
    .filter((row): row is PersonRow & { userId: string } => row.userId !== null)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.seq - b.seq);
  // the first signed row whose start is at or after `t`
  const firstFrom = (t: number) => {
    let lo = 0;
    let hi = signed.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (signed[mid].startedAt.getTime() < t) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return signed[lo];
  };
  return rows.map((row) => {
    if (row.userId !== null) {
      return userRef(row.userId);
    }
    const next = firstFrom(row.startedAt.getTime());
    return next ? userRef(next.userId) : deviceRef(deviceId);
  });
}

// The anonymous stretches of one device between `since` and `until`, each with the person the rule gives it, read
// stretch by stretch (two small reads per stretch, never every row). Follows at most `maxRuns` stretches.
export async function anonymousRuns(
  deviceId: string,
  since: Date,
  until: Date,
  reads: Pick<PersonReads, 'firstAnonymousActivity' | 'firstSignedActivity'>,
  maxRuns = MAX_ANONYMOUS_RUNS
): Promise<{ runs: AnonymousRun[]; truncated: boolean }> {
  const runs: AnonymousRun[] = [];
  let after: Date | null = null;
  for (;;) {
    if (runs.length >= maxRuns) {
      return { runs, truncated: true };
    }
    const first = await reads.firstAnonymousActivity({ deviceId, since, after, until });
    if (!first) {
      break;
    }
    const signed = await reads.firstSignedActivity({ deviceId, from: first.startedAt });
    if (!signed) {
      runs.push({ deviceId, from: first.startedAt, to: until, person: deviceRef(deviceId) });
      break;
    }
    const end = signed.startedAt.getTime() < until.getTime() ? signed.startedAt : until;
    runs.push({ deviceId, from: first.startedAt, to: end, person: userRef(signed.userId) });
    if (signed.startedAt.getTime() >= until.getTime()) {
      break;
    }
    after = signed.startedAt;
  }
  return { runs, truncated: false };
}

// The rows of one person between `since` and `until`: their own rows and the anonymous stretches the rule gives them on
// their devices (a user's devices, or the device itself).
export async function personFilter(
  person: PersonRef,
  since: Date,
  until: Date,
  reads: PersonReads,
  maxRuns = MAX_ANONYMOUS_RUNS
): Promise<PersonFilter> {
  const deviceIds = person.kind === 'user' ? await reads.deviceIdsOfUser(person.id) : [person.id];
  const found = await Promise.all(
    deviceIds.map((deviceId) => anonymousRuns(deviceId, since, until, reads, maxRuns))
  );
  return {
    userId: person.kind === 'user' ? person.id : null,
    anonymous: found.flatMap(({ runs }) =>
      runs
        .filter((run) => samePerson(run.person, person))
        .map(({ deviceId, from, to }) => ({ deviceId, from, to }))
    ),
    truncated: found.some((f) => f.truncated),
  };
}

// The Prisma filter of a person's rows with a start from `since` to `until`; matches nothing when they have none.
export function personWhere(filter: PersonFilter, since: Date, until: Date): Prisma.TrackerActivityWhereInput {
  const or: Prisma.TrackerActivityWhereInput[] = [];
  if (filter.userId) {
    or.push({ userId: filter.userId, startedAt: { gte: since, lte: until } });
  }
  for (const span of filter.anonymous) {
    const from = Math.max(span.from.getTime(), since.getTime());
    const to = Math.min(span.to.getTime(), until.getTime());
    if (from <= to) {
      or.push({ deviceId: span.deviceId, userId: null, startedAt: { gte: new Date(from), lte: new Date(to) } });
    }
  }
  return or.length ? { OR: or } : { id: { in: [] } };
}

// The activity counts of one (user, device) pair as the people list aggregates them; `userId` null is the device's
// anonymous rows.
export interface ActivityGroup {
  userId: string | null;
  deviceId: string;
  activities: number;
  errors: number;
  recordings: number;
  firstAt: Date;
  lastAt: Date;
}

// The activity counts of one person.
export interface PersonStats {
  activities: number;
  errors: number;
  recordings: number;
  firstAt: Date | null;
  lastAt: Date | null;
}

// One person of the people list, from the aggregates. `exact` is false when the counts and first seen are only the
// stored rows' (a user whose device also had anonymous rows before a later sign-in, or a device person on a device
// that also had sign-ins): the list reads those persons' exact counts again, page by page. The last seen is always
// exact (a joined anonymous row is never later than the sign-in it joins; a device person's last row is its own).
export interface PersonDraft extends PersonStats {
  ref: PersonRef;
  deviceIds: string[];
  exact: boolean;
}

// The persons the aggregates show: one per user with rows, and one per device whose anonymous rows come after its last
// sign-in (all of them on a device nobody signed in on).
export function personDrafts(groups: readonly ActivityGroup[]): PersonDraft[] {
  const byDevice = new Map<string, ActivityGroup[]>();
  for (const group of groups) {
    byDevice.set(group.deviceId, [...(byDevice.get(group.deviceId) ?? []), group]);
  }
  const users = new Map<string, PersonDraft>();
  const devices: PersonDraft[] = [];
  const inexactUsers = new Set<string>();
  for (const [deviceId, list] of byDevice) {
    const signed = list.filter((g) => g.userId !== null);
    const anon = list.find((g) => g.userId === null);
    const lastSigned = signed.length ? Math.max(...signed.map((g) => g.lastAt.getTime())) : null;
    for (const group of signed) {
      const id = group.userId as string;
      const draft = users.get(id) ?? {
        ref: userRef(id),
        deviceIds: [],
        activities: 0,
        errors: 0,
        recordings: 0,
        firstAt: null,
        lastAt: null,
        exact: true,
      };
      draft.deviceIds.push(deviceId);
      draft.activities += group.activities;
      draft.errors += group.errors;
      draft.recordings += group.recordings;
      draft.firstAt = !draft.firstAt || group.firstAt < draft.firstAt ? group.firstAt : draft.firstAt;
      draft.lastAt = !draft.lastAt || group.lastAt > draft.lastAt ? group.lastAt : draft.lastAt;
      users.set(id, draft);
    }
    if (!anon) {
      continue;
    }
    if (lastSigned === null) {
      devices.push({ ref: deviceRef(deviceId), deviceIds: [deviceId], ...stats(anon), exact: true });
      continue;
    }
    // some anonymous rows come before a sign-in: they join the users who signed in on this device
    if (anon.firstAt.getTime() <= lastSigned) {
      signed.forEach((g) => inexactUsers.add(g.userId as string));
    }
    // some come after the last sign-in: they are the device's own person
    if (anon.lastAt.getTime() > lastSigned) {
      devices.push({ ref: deviceRef(deviceId), deviceIds: [deviceId], ...stats(anon), exact: false });
    }
  }
  for (const id of inexactUsers) {
    (users.get(id) as PersonDraft).exact = false;
  }
  return [...users.values(), ...devices];
}

const stats = (group: ActivityGroup): PersonStats => ({
  activities: group.activities,
  errors: group.errors,
  recordings: group.recordings,
  firstAt: group.firstAt,
  lastAt: group.lastAt,
});

// The orders of the people list: newest last seen, most errors, most AI edits (ties: newest last seen, then id).
export type PeopleSort = 'last_seen' | 'errors' | 'edits';
export const PEOPLE_SORTS: readonly PeopleSort[] = ['last_seen', 'errors', 'edits'];

// Where a person stands in the list's order: the sort's number, the last seen and the id.
export type PeopleKey = [number, number, string];

// Whether key `a` comes before key `b`: bigger number first, then newer last seen, then the smaller id.
export function peopleBefore(a: PeopleKey, b: PeopleKey) {
  if (a[0] !== b[0]) {
    return a[0] > b[0];
  }
  if (a[1] !== b[1]) {
    return a[1] > b[1];
  }
  return a[2] < b[2];
}

// The cursor of the people list: the key of the last person of the page, as an opaque text.
export function encodePeopleCursor(key: PeopleKey) {
  return Buffer.from(JSON.stringify(key)).toString('base64url');
}

// The key a cursor holds; null when it is missing or not one.
export function decodePeopleCursor(raw?: string): PeopleKey | null {
  if (!raw) {
    return null;
  }
  try {
    const key = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    return Array.isArray(key) &&
      key.length === 3 &&
      typeof key[0] === 'number' &&
      typeof key[1] === 'number' &&
      typeof key[2] === 'string'
      ? (key as PeopleKey)
      : null;
  } catch {
    return null;
  }
}

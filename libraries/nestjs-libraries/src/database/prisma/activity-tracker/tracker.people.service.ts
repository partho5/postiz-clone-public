// Activity tracker (api.activity-tracker): the super admin's log per PERSON (TSD-09, owner 2026-12-05: "We want to see
// per user. Record."). A person is a signed-in user (their user id) or an anonymous phone (its tracker device id), the
// rows of each decided by the person rule (tracker.person.ts). Three reads: the list of people with their counts, the
// whole log of one person (the video timeline's lines, newest page first), and one stored payload too big for a page.
import { HttpException, Injectable } from '@nestjs/common';
import { TrackerRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.repository';
import { AiCaptionsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-captions/ai.captions.repository';
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import { ContentPlanRepository } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.repository';
import {
  PEOPLE_SORTS,
  PeopleKey,
  PeopleSort,
  PersonDraft,
  PersonKind,
  PersonRef,
  decodePeopleCursor,
  encodePeopleCursor,
  peopleBefore,
  personDrafts,
  personFilter,
  personWhere,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person';
import {
  DeferredData,
  MAX_INLINE_BYTES,
  MAX_LOG_PAGE,
  decodeLogCursor,
  encodeLogCursor,
  inlineOrDeferred,
  isErrorLine,
  logPage,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person.log';
import {
  TimelineEdit,
  phoneClock,
  timelineEvents,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline';
import { timelineRange } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline.service';

// One device of a person, as the people list and the log header show it.
export interface PersonDevice {
  deviceId: string;
  model: string | null;
  manufacturer: string | null;
  appVersion: string | null;
  lastSeenAt: string;
}

// The counts of one person: phone activities, phone errors, recordings saved, captions, AI edits, failed AI edits and
// posts made from their captions. A device person has phone counts only (the server rows are a user's).
export interface PersonCounts {
  activities: number;
  errors: number;
  recordings: number;
  captions: number;
  aiEdits: number;
  failedAiEdits: number;
  posts: number;
}

// One row of the people list, and the header of a person's log. `id` is the user id or the device id; `email` is the
// user's (null for a device person). First and last seen are the person's first and last phone activity (null when they
// have none).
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

// One line of a person's log: when (UTC, and `time` in the phone's clock), who did it, the video it belongs to (null
// when none), the AI edit it belongs to, whether it is an error or a failed step, the line and the stored data behind it
// (a DeferredData when that is over 256 KB: fetch it with the data route).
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

// One page of a person's log, newest line first. `tz` is the phone's clock (minutes east of UTC, the person's newest
// activity in the range). `nextCursor` is null on the last page. `truncated` says a device had more anonymous stretches
// than one read follows (some of its anonymous rows may be missing).
export interface PersonLogPage {
  person: PersonRow;
  from: string;
  to: string;
  tz: number;
  lines: PersonLogLine[];
  nextCursor: string | null;
  truncated: boolean;
}

export interface PeopleQuery {
  q?: string;
  cursor?: string;
  limit?: string;
  sort?: string;
}

export interface PersonLogQuery {
  from?: string;
  to?: string;
  cursor?: string;
  limit?: string;
}

export interface PersonDataQuery {
  edit?: string;
  seq?: string;
  stage?: string;
  task?: string;
  caption?: string;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// How far before `from` an edit or caption may have started and still have lines in the range (as the timeline).
const LOOK_BACK_MS = DAY_MS;
// How long after the page's top time an edit may be made and still be the edit of a journal line of the page (the
// timeline's JOURNAL_LEAD_MS).
const JOURNAL_LEAD_MS = HOUR_MS;
const MAX_PEOPLE_PAGE = 100;
const DEFAULT_PEOPLE_PAGE = 50;
// The range of the exact counts of one person: every row the tracker keeps.
const ALL_TIME_FROM = new Date(0);
const ALL_TIME_SPAN_MS = 400 * DAY_MS;

// A trace row of the log before its payload is read: the payload is read only for the lines of the page.
const PENDING_PAYLOAD = Object.freeze({ pending: true });

// A whole number of a query string from 1 to `max`, `fallback` when it is missing or not a number.
const clamp = (raw: string | undefined, fallback: number, max: number) => {
  const n = raw === undefined || raw.trim() === '' ? NaN : Math.trunc(Number(raw));
  return Number.isFinite(n) ? Math.min(max, Math.max(1, n)) : fallback;
};

const iso = (date: Date | null) => (date ? date.toISOString() : null);

// Receives the repositories the people and the log read: the tracker, the captions, the edits and the plan.
@Injectable()
export class TrackerPeopleService {
  constructor(
    private _tracker: TrackerRepository,
    private _captions: AiCaptionsRepository,
    private _edits: AiVideoEditsRepository,
    private _plan: ContentPlanRepository
  ) {}

  // The person an id names: a user with that id, else a tracker device with that device id; 404 otherwise.
  async resolve(id: string): Promise<{ ref: PersonRef; email: string | null }> {
    const key = id?.trim();
    if (key) {
      const user = await this._tracker.userById(key);
      if (user) {
        return { ref: { kind: 'user', id: user.id }, email: user.email };
      }
      if (await this._tracker.findDevice(key)) {
        return { ref: { kind: 'device', id: key }, email: null };
      }
    }
    throw new HttpException({ msg: 'No user or device with this id' }, 404);
  }

  // The people, newest last seen first (or most errors, or most AI edits), filtered by `q` (the start of a user id or a
  // device id, or part of an email; a device matched shows its anonymous person and the users who used it), `limit` (1 to 100, default 50) a page, `cursor` the page before's.
  // Efficient: the list is made from GROUP BY counts of the activity rows (no row is loaded), and only the page's people
  // get their exact counts and their server counts. Approximation: the order by errors uses the stored rows' error
  // counts, so a person whose device mixes anonymous and signed-in use may sit a little off; the numbers shown, the last
  // seen and the order by last seen are exact.
  async people(query: PeopleQuery, now = new Date()): Promise<PeoplePage> {
    const sort = (query.sort?.trim() || 'last_seen') as PeopleSort;
    if (!PEOPLE_SORTS.includes(sort)) {
      throw new HttpException({ msg: `sort is one of ${PEOPLE_SORTS.join(', ')}` }, 400);
    }
    const limit = clamp(query.limit, DEFAULT_PEOPLE_PAGE, MAX_PEOPLE_PAGE);
    const after = decodePeopleCursor(query.cursor);
    const q = query.q?.trim();

    let drafts: PersonDraft[];
    if (q) {
      const [userIds, deviceIds] = await Promise.all([
        this._tracker.matchingUsers(q),
        this._tracker.matchingDevices(q),
      ]);
      // a matched device shows its anonymous person and the users who used it; every row of all their devices is read,
      // so the rule sees each device whole and each user's counts are complete
      const users = new Set([...userIds, ...(await this._tracker.usersOfDevices(deviceIds))]);
      const devices = [...new Set([...deviceIds, ...(await this._tracker.deviceIdsOfUsers([...users]))])];
      if (!devices.length) {
        return { people: [], nextCursor: null };
      }
      const wanted = new Set(deviceIds);
      drafts = personDrafts(await this._tracker.activityGroups({ deviceId: { in: devices } })).filter((d) =>
        d.ref.kind === 'user' ? users.has(d.ref.id) : wanted.has(d.ref.id)
      );
    } else {
      drafts = personDrafts(await this._tracker.activityGroups());
    }

    const editCounts =
      sort === 'edits'
        ? await this._edits.editCountsByUsers(
            q ? drafts.filter((d) => d.ref.kind === 'user').map((d) => d.ref.id) : undefined
          )
        : null;
    const keyOf = (d: PersonDraft): PeopleKey => [
      sort === 'errors'
        ? d.errors
        : sort === 'edits'
          ? d.ref.kind === 'user'
            ? editCounts?.get(d.ref.id)?.all ?? 0
            : 0
          : d.lastAt?.getTime() ?? 0,
      d.lastAt?.getTime() ?? 0,
      `${d.ref.kind}:${d.ref.id}`,
    ];
    const ordered = drafts
      .map((d) => ({ d, key: keyOf(d) }))
      .filter(({ key }) => !after || peopleBefore(after, key))
      .sort((a, b) => (peopleBefore(a.key, b.key) ? -1 : peopleBefore(b.key, a.key) ? 1 : 0));
    const page = ordered.slice(0, limit);
    const people = await this.rows(page.map(({ d }) => d), now);
    return {
      people,
      nextCursor: ordered.length > limit ? encodePeopleCursor(page[page.length - 1].key) : null,
    };
  }

  // The people rows of these drafts: the exact counts where the draft has only the stored rows', and the user, device,
  // caption, edit and post details.
  private async rows(drafts: PersonDraft[], now: Date): Promise<PersonRow[]> {
    const exact = await Promise.all(
      drafts.map(async (d) => (d.exact ? d : { ...d, ...(await this.exactStats(d.ref, now)) }))
    );
    const userIds = exact.filter((d) => d.ref.kind === 'user').map((d) => d.ref.id);
    const deviceIds = [...new Set(exact.flatMap((d) => d.deviceIds))];
    const [users, devices, captions, edits, posts] = await Promise.all([
      this._tracker.usersByIds(userIds),
      this._tracker.deviceDetails(deviceIds),
      this._captions.captionCountsByUsers(userIds),
      userIds.length ? this._edits.editCountsByUsers(userIds) : new Map<string, { all: number; failed: number }>(),
      this._captions.postCountsByUsers(userIds),
    ]);
    const emailOf = new Map(users.map((u) => [u.id, u.email]));
    const deviceOf = new Map(devices.map((d) => [d.deviceId, d]));
    return exact.map((d) => {
      const isUser = d.ref.kind === 'user';
      return {
        id: d.ref.id,
        kind: d.ref.kind,
        email: isUser ? emailOf.get(d.ref.id) ?? null : null,
        devices: d.deviceIds
          .map((id) => deviceOf.get(id))
          .filter((x): x is NonNullable<typeof x> => !!x)
          .sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime())
          .map((x) => ({
            deviceId: x.deviceId,
            model: x.model,
            manufacturer: x.manufacturer,
            appVersion: x.appVersion,
            lastSeenAt: x.lastSeenAt.toISOString(),
          })),
        firstSeenAt: iso(d.firstAt),
        lastSeenAt: iso(d.lastAt),
        counts: {
          activities: d.activities,
          errors: d.errors,
          recordings: d.recordings,
          captions: isUser ? captions.get(d.ref.id) ?? 0 : 0,
          aiEdits: isUser ? edits.get(d.ref.id)?.all ?? 0 : 0,
          failedAiEdits: isUser ? edits.get(d.ref.id)?.failed ?? 0 : 0,
          posts: isUser ? posts.get(d.ref.id) ?? 0 : 0,
        },
      };
    });
  }

  // The exact activity counts of one person over every row kept, by the person rule.
  private async exactStats(ref: PersonRef, now: Date) {
    const until = new Date(now.getTime() + ALL_TIME_SPAN_MS);
    const filter = await personFilter(ref, ALL_TIME_FROM, until, this._tracker);
    return this._tracker.activityStats(personWhere(filter, ALL_TIME_FROM, until));
  }

  // The people row of one person (the log's header): exact counts, devices, email.
  private async personRow(ref: PersonRef, now: Date): Promise<PersonRow> {
    const deviceIds = ref.kind === 'user' ? await this._tracker.deviceIdsOfUser(ref.id) : [ref.id];
    const stats = await this.exactStats(ref, now);
    const [row] = await this.rows([{ ref, deviceIds, ...stats, exact: true }], now);
    return row;
  }

  // One page of a person's log between `from` and `to` (default the last 7 days, at most 365), newest line first, at
  // most `limit` lines (1 to 500, default 500), `cursor` the page before's. A user's log is every line of the video
  // timeline (their phone's activities by the person rule, scripts recorded, captions and posts, every AI edit with its
  // stages, trace rows, render reports and the phone's job journal); a device's log is its activities. The log is exact:
  // the person's activities are read by the rule, page by page, newest first.
  async log(id: string, query: PersonLogQuery, now = new Date()): Promise<PersonLogPage> {
    const { ref } = await this.resolve(id);
    const { since, until } = timelineRange(query.from, query.to, now);
    const limit = clamp(query.limit, MAX_LOG_PAGE, MAX_LOG_PAGE);
    const cursor = decodeLogCursor(query.cursor);
    if (query.cursor && !cursor) {
      throw new HttpException({ msg: 'Not a cursor' }, 400);
    }
    // the page's newest time: the end of the range, or where the page before ended
    const top = cursor && cursor.at.getTime() < until.getTime() ? cursor.at : until;
    const skip = cursor && cursor.at.getTime() === top.getTime() ? cursor.n : 0;

    const filter = await personFilter(ref, since, until, this._tracker);
    const isUser = ref.kind === 'user';
    const lookBack = new Date(since.getTime() - LOOK_BACK_MS);
    const serverUntil = new Date(Math.min(until.getTime(), top.getTime() + JOURNAL_LEAD_MS));
    // the newest `limit + skip + 1` activities: enough that the page never reaches below the oldest one read
    const [read, captions, edits, [days, ideas], tz, person] = await Promise.all([
      this._tracker.activitiesOf({ where: personWhere(filter, since, top), take: limit + skip + 1, newestFirst: true }),
      isUser ? this._captions.captionsOfUser(ref.id, lookBack, serverUntil) : [],
      isUser ? this._edits.editsOfUserForLog(ref.id, lookBack, serverUntil) : [],
      isUser ? this._plan.recordedByUser(ref.id, since, top) : [[], []],
      this._tracker.newestTz(personWhere(filter, since, until)),
      this.personRow(ref, now),
    ]);
    const postIds = [
      ...new Set(captions.flatMap((c) => c.outputs.map((o) => o.postId)).filter((x): x is string => !!x)),
    ];
    const posts = postIds.length ? await this._captions.postsByIds(postIds) : [];
    // trace rows with their payload left to read (only the page's lines get theirs)
    const pendingEdits = edits.map((edit) => ({
      ...edit,
      traces: edit.traces.map((trace) => ({ ...trace, payload: PENDING_PAYLOAD })),
    })) as unknown as TimelineEdit[];

    const events = timelineEvents({
      activities: [...read].reverse(),
      days,
      ideas,
      captions,
      posts,
      edits: pendingEdits,
    }).filter((e) => e.at.getTime() >= since.getTime() && e.at.getTime() <= top.getTime());
    const { lines, next } = logPage(events, top, skip, limit);

    // the payloads of the page's trace lines: read when small enough, else sent as a reference
    type PendingTrace = { id: string; editId: string; seq: number; payloadBytes: number; payloadSha256: string; payload: unknown };
    const pendingOf = (data: unknown) =>
      (data as Partial<PendingTrace> | null)?.payload === PENDING_PAYLOAD ? (data as PendingTrace) : null;
    const small = lines
      .map((line) => pendingOf(line.data))
      .filter((t): t is PendingTrace => !!t && t.payloadBytes <= MAX_INLINE_BYTES);
    const payloads = await this._edits.tracePayloads(
      [...new Set(small.map((t) => t.editId))],
      small.map((t) => t.id)
    );
    const dataOf = (data: unknown) => {
      const trace = pendingOf(data);
      if (!trace) {
        return inlineOrDeferred(data);
      }
      if (trace.payloadBytes > MAX_INLINE_BYTES || !payloads.has(trace.id)) {
        return {
          deferred: true,
          bytes: trace.payloadBytes,
          sha256: trace.payloadSha256,
          edit_id: trace.editId,
          seq: trace.seq,
        } satisfies DeferredData;
      }
      return inlineOrDeferred({ ...trace, payload: payloads.get(trace.id) });
    };

    const phoneTz = tz ?? 0;
    return {
      person,
      from: since.toISOString(),
      to: until.toISOString(),
      tz: phoneTz,
      lines: lines.map((line) => ({
        at: line.at.toISOString(),
        time: phoneClock(line.at, phoneTz),
        who: line.who,
        video: line.video,
        ...(line.edit ? { edit: line.edit } : {}),
        error: isErrorLine(line),
        text: line.text,
        data: dataOf(line.data),
      })),
      nextCursor: next ? encodeLogCursor(next) : null,
      truncated: filter.truncated,
    };
  }

  // One stored payload of a person's log, whole: a trace row (`edit` and `seq`), a hand-over or stage row (`edit`,
  // `stage` and `task`, "" when absent), an edit (`edit` alone, every column but its stages and traces) or a caption
  // (`caption`, every column but its channel texts). It must be the person's (a device person has none); 404 otherwise,
  // 400 when the query names none.
  async data(id: string, query: PersonDataQuery) {
    const { ref } = await this.resolve(id);
    const notFound = () => new HttpException({ msg: 'Not found for this person' }, 404);
    const mine = (userId: string | null | undefined) => ref.kind === 'user' && userId === ref.id;
    const caption = query.caption?.trim();
    const edit = query.edit?.trim();
    if (caption) {
      const row = await this._captions.captionRow(caption);
      if (!row || !mine(row.userId)) {
        throw notFound();
      }
      return row;
    }
    if (!edit) {
      throw new HttpException({ msg: 'Give edit (with seq, or stage and task) or caption' }, 400);
    }
    if (query.seq !== undefined && query.seq !== '') {
      const seq = Number(query.seq);
      if (!Number.isInteger(seq)) {
        throw new HttpException({ msg: 'seq is a whole number' }, 400);
      }
      const found = await this._edits.traceOfEdit(edit, seq);
      if (!found || !mine(found.userId) || !found.traces[0]) {
        throw notFound();
      }
      return found.traces[0];
    }
    if (query.stage?.trim()) {
      const found = await this._edits.stageOfEdit(edit, query.stage.trim(), query.task ?? '');
      if (!found || !mine(found.userId) || !found.stages[0]) {
        throw notFound();
      }
      return found.stages[0];
    }
    const row = await this._edits.editRow(edit);
    if (!row || !mine(row.userId)) {
      throw notFound();
    }
    return row;
  }
}

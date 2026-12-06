// Activity tracker (api.activity-tracker): the super admin's log per person (TSD-09): the people list (counts, search,
// sort, pages), the whole log of one person (activities by the person rule and the server's lines, newest page first,
// a big trace payload deferred) and one stored payload, on hand-made repositories with no database. The tracker mock
// answers its reads from one list of activity rows, so the counts, the person rule and the log agree.
import { TrackerPeopleService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.people.service';

const NOW = new Date('2026-12-04T04:00:00Z');
// 09:02:00 at UTC+6, the phone's clock
const T0 = new Date('2026-12-04T03:02:00Z').getTime();
const at = (seconds: number) => new Date(T0 + seconds * 1000);
const iso = (seconds: number) => at(seconds).toISOString();
const DAY_MS = 24 * 60 * 60 * 1000;

const USERS = [
  { id: 'user-1', email: 'one@example.com' },
  { id: 'user-2', email: 'two@example.com' },
];

const DEVICES = [
  { deviceId: 'device-1', email: 'one@example.com', model: 'Pixel 8', manufacturer: 'Google', appVersion: '1.4.0', lastSeenAt: at(260) },
  { deviceId: 'device-2', email: 'two@example.com', model: 'SM-A556', manufacturer: 'samsung', appVersion: '1.3.9', lastSeenAt: at(200) },
  { deviceId: 'device-9', email: null, model: 'moto g', manufacturer: 'motorola', appVersion: '1.4.0', lastSeenAt: at(300) },
];

// A phone activity row as the repository answers it.
const activity = (
  seconds: number,
  deviceId: string,
  userId: string | null,
  name: string,
  over: Record<string, unknown> = {}
) => ({
  id: `act-${deviceId}-${seconds}`,
  deviceId,
  userId,
  sessionKey: `${deviceId}:s1`,
  seq: seconds,
  kind: 'activity',
  name,
  description: null as string | null,
  startedAt: at(seconds),
  endedAt: null,
  durationMs: null,
  tz: 360,
  appBuild: 42,
  screen: null,
  source: null,
  meta: null as unknown,
  errorType: null as string | null,
  errorMessage: null as string | null,
  errorThread: null,
  fatal: null,
  lastActivity: null,
  receivedAt: at(seconds),
  ...over,
});
type Activity = ReturnType<typeof activity>;
const crash = { kind: 'error', errorType: 'IllegalStateException', errorMessage: 'boom' };

// device-1: onboarding before user-1 signed in, then user-1's video. device-2: user-2. device-9: never signed in.
const ACTS: Activity[] = [
  activity(-5, 'device-1', null, 'onboarding_page'),
  activity(0, 'device-1', 'user-1', 'click', { description: 'record' }),
  activity(90, 'device-1', 'user-1', 'crash', crash),
  activity(124, 'device-1', 'user-1', 'record_saved'),
  activity(125, 'device-1', 'user-1', 'click', { description: 'stop', meta: { duration_ms: 84000 } }),
  activity(155, 'device-1', 'user-1', 'player', { description: 'ai_edit', meta: { level: 'standard' } }),
  activity(260, 'device-1', 'user-1', 'publish', { description: 'done' }),
  activity(10, 'device-2', 'user-2', 'click', { description: 'record' }),
  activity(50, 'device-2', 'user-2', 'crash', crash),
  activity(60, 'device-2', 'user-2', 'crash', crash),
  activity(100, 'device-2', 'user-2', 'record_saved'),
  activity(200, 'device-2', 'user-2', 'record_saved'),
  activity(20, 'device-9', null, 'onboarding_page'),
  activity(30, 'device-9', null, 'click', { description: 'settings' }),
  activity(300, 'device-9', null, 'click', { description: 'record' }),
];

// A trace row as editsOfUserForLog answers it: no payload.
const traceRow = (seq: number, seconds: number, over: Record<string, unknown> = {}) => ({
  id: `trace-${seq}`,
  editId: 'edit-1',
  organizationId: 'org-1',
  seq,
  step: 'deliver',
  kind: 'output',
  attempt: 1,
  durationMs: 1234,
  ok: true,
  payloadBytes: 20,
  payloadSha256: 'a'.repeat(64),
  createdAt: at(seconds),
  ...over,
});
const BIG_TRACE = traceRow(1, 205, {
  step: 'clef',
  kind: 'call',
  ok: false,
  payloadBytes: 300 * 1024,
  payloadSha256: 'b'.repeat(64),
});
const SMALL_TRACE = traceRow(2, 211);
const BIG_PAYLOAD = { blob: 'x'.repeat(300 * 1024) };

const EDIT = {
  id: 'edit-1',
  organizationId: 'org-1',
  userId: 'user-1',
  sessionId: 'rec-33333333',
  level: 'standard',
  status: 'READY',
  error: null,
  aiCaptionId: null,
  audioUploadId: null,
  proxyUploadIds: [],
  request: { flow: 2 },
  words: null,
  scores: null,
  texts: null,
  moments: null,
  plan: { cuts: 14 },
  assets: null,
  delivered: null,
  log: null,
  language: 'en',
  sourceSeconds: 84,
  cost: 6,
  deletedAt: null,
  createdAt: at(156),
  updatedAt: at(211),
  stages: [
    {
      id: 'stage-1',
      editId: 'edit-1',
      stage: 'clef-windows',
      taskId: 't1',
      request: { windows: 9 },
      answer: { ok: true },
      createdAt: at(172),
      updatedAt: at(173),
    },
  ],
  traces: [BIG_TRACE, SMALL_TRACE],
};

// A stored row with its owner, as captionRow and editRow answer it (only the columns the data route reads).
type OwnedRow = { id: string; userId: string };

type Clause = { userId?: string | null; deviceId?: string; startedAt: { gte: Date; lte: Date } };
type Where = { OR?: Clause[]; id?: unknown };
// The rows a person filter (tracker.person.ts personWhere) keeps, as Postgres would.
const kept = (where: Where) =>
  ACTS.filter((row) =>
    (where.OR ?? []).some(
      (c) =>
        (c.userId === undefined || row.userId === c.userId) &&
        (c.deviceId === undefined || row.deviceId === c.deviceId) &&
        row.startedAt >= c.startedAt.gte &&
        row.startedAt <= c.startedAt.lte
    )
  ).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.seq - b.seq);
const unique = <T>(list: T[]) => [...new Set(list)];
const onDevice = (deviceId: string) =>
  ACTS.filter((r) => r.deviceId === deviceId).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
const minOf = (dates: Date[]) => (dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null);
const maxOf = (dates: Date[]) => (dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null);

// The service on hand-made repositories; the mocks record what they are asked.
function build() {
  const tracker = {
    userById: jest.fn(async (id: string) => USERS.find((u) => u.id === id) ?? null),
    findDevice: jest.fn(async (id: string) => DEVICES.find((d) => d.deviceId === id) ?? null),
    deviceIdsOfUsers: jest.fn(async (ids: string[]) =>
      unique(ACTS.filter((r) => r.userId && ids.includes(r.userId)).map((r) => r.deviceId))
    ),
    deviceIdsOfUser: jest.fn(async (id: string) =>
      unique(ACTS.filter((r) => r.userId === id).map((r) => r.deviceId))
    ),
    usersOfDevices: jest.fn(async (ids: string[]) =>
      unique(ACTS.filter((r) => r.userId && ids.includes(r.deviceId)).map((r) => r.userId as string))
    ),
    firstAnonymousActivity: jest.fn(
      async (p: { deviceId: string; since: Date; after: Date | null; until: Date }) => {
        const row = onDevice(p.deviceId).find(
          (r) => r.userId === null && r.startedAt >= p.since && r.startedAt <= p.until && (!p.after || r.startedAt > p.after)
        );
        return row ? { startedAt: row.startedAt } : null;
      }
    ),
    firstSignedActivity: jest.fn(async (p: { deviceId: string; from: Date }) => {
      const row = onDevice(p.deviceId).find((r) => r.userId !== null && r.startedAt >= p.from);
      return row ? { userId: row.userId as string, startedAt: row.startedAt } : null;
    }),
    activitiesOf: jest.fn(async (p: { where: Where; take: number; newestFirst?: boolean }) => {
      const rows = kept(p.where);
      return (p.newestFirst ? rows.reverse() : rows).slice(0, p.take);
    }),
    newestTz: jest.fn(async () => 360),
    activityStats: jest.fn(async (where: Where) => {
      const rows = kept(where);
      return {
        activities: rows.length,
        errors: rows.filter((r) => r.kind === 'error').length,
        recordings: rows.filter((r) => r.name === 'record_saved').length,
        firstAt: minOf(rows.map((r) => r.startedAt)),
        lastAt: maxOf(rows.map((r) => r.startedAt)),
      };
    }),
    activityGroups: jest.fn(async (where?: { deviceId: { in: string[] } }) => {
      const rows = where ? ACTS.filter((r) => where.deviceId.in.includes(r.deviceId)) : ACTS;
      const groups = new Map<string, Activity[]>();
      for (const row of rows) {
        const key = `${row.userId ?? ''}|${row.deviceId}`;
        groups.set(key, [...(groups.get(key) ?? []), row]);
      }
      return [...groups.values()].map((list) => ({
        userId: list[0].userId,
        deviceId: list[0].deviceId,
        activities: list.length,
        errors: list.filter((r) => r.kind === 'error').length,
        recordings: list.filter((r) => r.name === 'record_saved').length,
        firstAt: minOf(list.map((r) => r.startedAt)) as Date,
        lastAt: maxOf(list.map((r) => r.startedAt)) as Date,
      }));
    }),
    usersByIds: jest.fn(async (ids: string[]) => USERS.filter((u) => ids.includes(u.id))),
    matchingUsers: jest.fn(async (q: string) =>
      USERS.filter((u) => u.id.startsWith(q) || u.email.toLowerCase().includes(q.toLowerCase())).map((u) => u.id)
    ),
    matchingDevices: jest.fn(async (q: string) =>
      DEVICES.filter(
        (d) => d.deviceId.startsWith(q) || (d.email ?? '').toLowerCase().includes(q.toLowerCase())
      ).map((d) => d.deviceId)
    ),
    deviceDetails: jest.fn(async (ids: string[]) =>
      DEVICES.filter((d) => ids.includes(d.deviceId)).map(({ email, ...d }) => d)
    ),
  };
  const byUser = <T>(counts: Record<string, T>) => (ids?: string[]) =>
    new Map(Object.entries(counts).filter(([id]) => !ids || ids.includes(id)));
  const captions = {
    captionsOfUser: jest.fn(async () => []),
    postsByIds: jest.fn(async () => []),
    captionCountsByUsers: jest.fn(async (ids: string[]) => byUser({ 'user-1': 3 })(ids)),
    postCountsByUsers: jest.fn(async (ids: string[]) => byUser({ 'user-1': 4 })(ids)),
    captionRow: jest.fn(async (id: string) =>
      ({ 'cap-1': { id: 'cap-1', userId: 'user-1' }, 'cap-2': { id: 'cap-2', userId: 'user-2' } } as Record<string, OwnedRow>)[id] ?? null
    ),
  };
  const edits = {
    editsOfUserForLog: jest.fn(async () => [EDIT]),
    tracePayloads: jest.fn(async () => new Map([[SMALL_TRACE.id, { plan: { cuts: 14 } }]])),
    editCountsByUsers: jest.fn(async (ids?: string[]) =>
      byUser({ 'user-1': { all: 5, failed: 2 }, 'user-2': { all: 1, failed: 0 } })(ids)
    ),
    traceOfEdit: jest.fn(async (id: string, seq: number) =>
      id === 'edit-1'
        ? { userId: 'user-1', traces: seq === 1 ? [{ ...BIG_TRACE, payload: BIG_PAYLOAD }] : [] }
        : id === 'edit-2'
          ? { userId: 'user-2', traces: [{ ...BIG_TRACE, editId: 'edit-2', payload: BIG_PAYLOAD }] }
          : null
    ),
    stageOfEdit: jest.fn(async (id: string, stage: string, taskId: string) =>
      id === 'edit-1' ? { userId: 'user-1', stages: EDIT.stages.filter((s) => s.stage === stage && s.taskId === taskId) } : null
    ),
    editRow: jest.fn(async (id: string) =>
      ({ 'edit-1': { id: 'edit-1', userId: 'user-1' }, 'edit-2': { id: 'edit-2', userId: 'user-2' } } as Record<string, OwnedRow>)[id] ?? null
    ),
  };
  const plan = { recordedByUser: jest.fn(async () => [[], []]) };
  const service = new TrackerPeopleService(tracker as never, captions as never, edits as never, plan as never);
  return { service, tracker, captions, edits, plan };
}

const USER_1_ROW = {
  id: 'user-1',
  kind: 'user',
  email: 'one@example.com',
  devices: [
    { deviceId: 'device-1', model: 'Pixel 8', manufacturer: 'Google', appVersion: '1.4.0', lastSeenAt: iso(260) },
  ],
  // the onboarding before the sign-in is user-1's (the person rule)
  firstSeenAt: iso(-5),
  lastSeenAt: iso(260),
  counts: { activities: 7, errors: 1, recordings: 1, captions: 3, aiEdits: 5, failedAiEdits: 2, posts: 4 },
};
const DEVICE_9_ROW = {
  id: 'device-9',
  kind: 'device',
  email: null,
  devices: [
    { deviceId: 'device-9', model: 'moto g', manufacturer: 'motorola', appVersion: '1.4.0', lastSeenAt: iso(300) },
  ],
  firstSeenAt: iso(20),
  lastSeenAt: iso(300),
  counts: { activities: 3, errors: 0, recordings: 0, captions: 0, aiEdits: 0, failedAiEdits: 0, posts: 0 },
};

describe('api.activity-tracker: the people and the log of one person (TSD-09)', () => {
  describe('people', () => {
    it('lists one row per person, newest last seen first, with the phone and the server counts', async () => {
      const { service } = build();
      const page = await service.people({}, NOW);
      expect(page.people.map((p) => p.id)).toEqual(['device-9', 'user-1', 'user-2']);
      expect(page.people[0]).toEqual(DEVICE_9_ROW);
      expect(page.people[1]).toEqual(USER_1_ROW);
      expect(page.people[2].counts).toEqual({
        activities: 5,
        errors: 2,
        recordings: 2,
        captions: 0,
        aiEdits: 1,
        failedAiEdits: 0,
        posts: 0,
      });
      expect(page.nextCursor).toBeNull();
    });

    it('sorts by most errors or most AI edits, and refuses any other sort', async () => {
      const { service, edits } = build();
      expect((await service.people({ sort: 'errors' }, NOW)).people.map((p) => p.id)).toEqual([
        'user-2',
        'user-1',
        'device-9',
      ]);
      expect((await service.people({ sort: 'edits' }, NOW)).people.map((p) => p.id)).toEqual([
        'user-1',
        'user-2',
        'device-9',
      ]);
      // without a search, the edit counts of every user
      expect(edits.editCountsByUsers).toHaveBeenCalledWith(undefined);
      await expect(service.people({ sort: 'name' }, NOW)).rejects.toMatchObject({ status: 400 });
    });

    it('searches by user id, device id or email (any case)', async () => {
      const { service, tracker } = build();
      const ids = async (q: string) => (await service.people({ q }, NOW)).people.map((p) => p.id);
      expect(await ids('user-1')).toEqual(['user-1']);
      // every row of the user's phones is read, so the rule sees each phone whole
      expect(tracker.activityGroups).toHaveBeenLastCalledWith({ deviceId: { in: ['device-1'] } });
      expect(await ids('device-9')).toEqual(['device-9']);
      expect(await ids('TWO@EXAMPLE')).toEqual(['user-2']);
      // a matched phone shows the users who used it (its onboarding is theirs, so no device person here)
      expect(await ids('device-1')).toEqual(['user-1']);
      expect(await service.people({ q: 'nobody' }, NOW)).toEqual({ people: [], nextCursor: null });
    });

    it('holds at most 100 people a page (default 50, at least 1) and pages by cursor', async () => {
      const { service, tracker } = build();
      const many = Array.from({ length: 150 }, (_, i) => ({
        userId: null,
        deviceId: `dev-${String(i).padStart(3, '0')}`,
        activities: 1,
        errors: 0,
        recordings: 0,
        firstAt: at(i),
        lastAt: at(i),
      }));
      tracker.activityGroups.mockImplementation(async () => many as never);
      const first = await service.people({ limit: '1000' }, NOW);
      expect(first.people).toHaveLength(100);
      expect(first.people[0].id).toBe('dev-149');
      expect(first.nextCursor).not.toBeNull();
      const second = await service.people({ limit: '1000', cursor: first.nextCursor! }, NOW);
      expect(second.people).toHaveLength(50);
      expect(second.people[0].id).toBe('dev-049');
      expect(second.nextCursor).toBeNull();
      expect(new Set([...first.people, ...second.people].map((p) => p.id)).size).toBe(150);
      expect((await service.people({ limit: '0' }, NOW)).people).toHaveLength(1);
      expect((await service.people({ limit: 'abc' }, NOW)).people).toHaveLength(50);
      expect((await service.people({}, NOW)).people).toHaveLength(50);
    });
  });

  describe('log', () => {
    const range = { from: '2026-12-04T00:00:00Z', to: '2026-12-04T04:00:00Z' };

    it("merges a user's phone and server lines in time order, newest page first, every line once", async () => {
      const { service, tracker, edits } = build();
      const first = await service.log('user-1', { ...range, limit: '5' }, NOW);
      expect(first.person).toEqual(USER_1_ROW);
      expect(first.tz).toBe(360);
      expect(first.truncated).toBe(false);
      expect(first.lines.map((l) => [l.who, l.text])).toEqual([
        ['PHONE', 'publish · done'],
        ['SERVER', 'AI edit edit-1 now READY'],
        ['SERVER', 'plan delivered to the phone · output · 1.2 s'],
        ['SERVER', 'step clef · call · failed · 1.2 s'],
        ['PHONE', 'sent clef-windows'],
      ]);
      expect(first.lines[0]).toMatchObject({ at: iso(260), time: '2026-12-04 09:06:20', video: null, error: false });
      expect(first.lines[0]).not.toHaveProperty('edit');
      expect(first.lines[1]).toMatchObject({ edit: 'edit-1', video: 'rec-33333333' });
      expect(first.nextCursor).not.toBeNull();
      // the activities: the person's newest, enough for the page; the edits from a day before the range
      expect(tracker.activitiesOf).toHaveBeenCalledWith(expect.objectContaining({ take: 6, newestFirst: true }));
      expect(edits.editsOfUserForLog).toHaveBeenCalledWith(
        'user-1',
        new Date(new Date(range.from).getTime() - DAY_MS),
        new Date(range.to)
      );

      const second = await service.log('user-1', { ...range, limit: '5', cursor: first.nextCursor! }, NOW);
      expect(second.lines.map((l) => l.at)).toEqual([iso(156), iso(155), iso(125), iso(124), iso(90)]);
      expect(second.lines.find((l) => l.at === iso(90))).toMatchObject({ error: true });
      const third = await service.log('user-1', { ...range, limit: '5', cursor: second.nextCursor! }, NOW);
      // the onboarding before the sign-in closes the user's story
      expect(third.lines.map((l) => [l.at, l.text])).toEqual([
        [iso(0), 'click · record'],
        [iso(-5), 'onboarding_page'],
      ]);
      expect(third.nextCursor).toBeNull();

      const all = [...first.lines, ...second.lines, ...third.lines].map((l) => l.at);
      expect(all).toHaveLength(12);
      expect([...all].sort().reverse()).toEqual(all);
    });

    it('sends a trace payload over 256 KB as a reference and fetches it with data', async () => {
      const { service, edits } = build();
      const { lines } = await service.log('user-1', { ...range, limit: '5' }, NOW);
      const big = lines.find((l) => l.at === iso(205));
      expect(big).toMatchObject({ error: true });
      expect(big!.data).toEqual({
        deferred: true,
        bytes: 300 * 1024,
        sha256: 'b'.repeat(64),
        edit_id: 'edit-1',
        seq: 1,
      });
      // only the small payload of the page is read
      expect(edits.tracePayloads).toHaveBeenCalledWith(['edit-1'], ['trace-2']);
      expect(lines.find((l) => l.text.startsWith('plan delivered'))!.data).toEqual({
        ...SMALL_TRACE,
        payload: { plan: { cuts: 14 } },
      });

      const fetched = await service.data('user-1', { edit: 'edit-1', seq: '1' });
      expect(edits.traceOfEdit).toHaveBeenCalledWith('edit-1', 1);
      expect(fetched).toEqual({ ...BIG_TRACE, payload: BIG_PAYLOAD });
    });

    it("gives an anonymous phone its activities only, by the person rule", async () => {
      const { service, captions, edits, plan } = build();
      const page = await service.log('device-9', range, NOW);
      expect(page.person).toEqual(DEVICE_9_ROW);
      expect(page.lines.map((l) => [l.who, l.text])).toEqual([
        ['PHONE', 'click · record'],
        ['PHONE', 'click · settings'],
        ['PHONE', 'onboarding_page'],
      ]);
      expect(captions.captionsOfUser).not.toHaveBeenCalled();
      expect(edits.editsOfUserForLog).not.toHaveBeenCalled();
      expect(plan.recordedByUser).not.toHaveBeenCalled();
    });

    it('answers 404 for an id that is no user and no device, 400 for a bad cursor', async () => {
      const { service } = build();
      await expect(service.log('ghost', range, NOW)).rejects.toMatchObject({ status: 404 });
      await expect(service.log('user-1', { ...range, cursor: 'garbage' }, NOW)).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('data', () => {
    it("answers the person's own trace, stage, edit and caption", async () => {
      const { service } = build();
      expect(await service.data('user-1', { edit: 'edit-1', stage: 'clef-windows', task: 't1' })).toEqual(EDIT.stages[0]);
      expect(await service.data('user-1', { edit: 'edit-1' })).toEqual({ id: 'edit-1', userId: 'user-1' });
      expect(await service.data('user-1', { caption: 'cap-1' })).toEqual({ id: 'cap-1', userId: 'user-1' });
    });

    it("answers 404 for another user's edit or caption, a missing row, or any row asked for a device person", async () => {
      const { service } = build();
      await expect(service.data('user-1', { edit: 'edit-2', seq: '1' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('user-1', { edit: 'edit-2' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('user-1', { caption: 'cap-2' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('user-1', { edit: 'edit-1', seq: '99' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('user-1', { edit: 'nope' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('device-9', { edit: 'edit-1', seq: '1' })).rejects.toMatchObject({ status: 404 });
      await expect(service.data('ghost', { edit: 'edit-1', seq: '1' })).rejects.toMatchObject({ status: 404 });
    });

    it('answers 400 when the query names nothing or seq is not a whole number', async () => {
      const { service } = build();
      await expect(service.data('user-1', {})).rejects.toMatchObject({ status: 400 });
      await expect(service.data('user-1', { edit: 'edit-1', seq: 'x' })).rejects.toMatchObject({ status: 400 });
    });
  });
});

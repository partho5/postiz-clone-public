// Activity tracker (api.activity-tracker): the video timeline of one user (phone activities, recorded scripts, captions,
// AI edits, posts), on hand-made repositories with no database.
import { HttpException } from '@nestjs/common';
import { User } from '@prisma/client';
import { Response } from 'express';
import { AdminTrackerController } from '@gitroom/backend/api/routes/admin.tracker.controller';
import { TrackerTimelineService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.timeline.service';

const USER = { id: 'user-1', email: 'owner@example.com' };
const NOW = new Date('2026-12-04T04:00:00Z');
// 09:02:00 at UTC+6, the phone's clock
const T0 = new Date('2026-12-04T03:02:00Z').getTime();
const at = (seconds: number) => new Date(T0 + seconds * 1000);

// A phone activity row as the repository answers it.
const activity = (seconds: number, name: string, over: Record<string, unknown> = {}) => ({
  id: `act-${seconds}`,
  deviceId: 'device-1',
  userId: USER.id,
  sessionKey: 'device-1:s1',
  seq: seconds,
  kind: 'activity',
  name,
  description: null,
  startedAt: at(seconds),
  endedAt: null,
  durationMs: null,
  tz: 360,
  appBuild: 42,
  screen: null,
  source: null,
  meta: null,
  errorType: null,
  errorMessage: null,
  errorThread: null,
  fatal: null,
  lastActivity: null,
  receivedAt: at(seconds),
  ...over,
});

const caption = (over: Record<string, unknown> = {}) => ({
  id: 'caption-11111111',
  organizationId: 'org-1',
  userId: USER.id,
  audioUploadId: 'audio-1',
  mode: 'auto',
  title: null,
  userText: null,
  integrationIds: ['int-1', 'int-2'],
  status: 'READY',
  error: null,
  transcript: 'hello there',
  segments: [{ start: 0, end: 1, text: 'hello there' }],
  language: 'en',
  audioSeconds: 84,
  creditState: 'COMMITTED',
  textCreditState: 'COMMITTED',
  deletedAt: null,
  createdAt: at(130),
  updatedAt: at(140),
  outputs: [
    {
      id: 'out-1',
      captionId: 'caption-11111111',
      integrationId: 'int-1',
      providerIdentifier: 'instagram',
      kind: 'video',
      title: null,
      text: 'A caption',
      hashtags: [],
      promptKey: 'caption.video',
      promptVersion: 7,
      promptSource: 'default',
      model: 'model-a',
      postId: 'post-1',
      postGroup: 'group-1',
      createdAt: at(141),
    },
    {
      id: 'out-2',
      captionId: 'caption-11111111',
      integrationId: 'int-2',
      providerIdentifier: 'tiktok',
      kind: 'video',
      title: null,
      text: 'Another caption',
      hashtags: [],
      promptKey: 'caption.video',
      promptVersion: 7,
      promptSource: 'default',
      model: 'model-a',
      postId: 'post-2',
      postGroup: 'group-1',
      createdAt: at(141),
    },
  ],
  ...over,
});

const post = (id: string, provider: string, over: Record<string, unknown> = {}) => ({
  id,
  state: 'QUEUE',
  group: 'group-1',
  publishDate: at(300),
  releaseURL: null,
  error: null,
  createdAt: at(261),
  updatedAt: at(261),
  deletedAt: null,
  integration: { name: `My ${provider}`, providerIdentifier: provider },
  ...over,
});

const edit = (over: Record<string, unknown> = {}) => ({
  id: 'edit-22222222',
  organizationId: 'org-1',
  userId: USER.id,
  sessionId: 'rec-33333333',
  level: 'standard',
  status: 'READY',
  error: null,
  aiCaptionId: 'caption-11111111',
  audioUploadId: null,
  proxyUploadIds: [],
  request: { flow: 2 },
  words: [{ w: 'hello' }],
  scores: null,
  texts: null,
  moments: null,
  plan: { cuts: 14 },
  assets: null,
  delivered: { plan: { cuts: 14 } },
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
      editId: 'edit-22222222',
      stage: 'clef-windows',
      taskId: 't1',
      request: { windows: 9 },
      answer: { ok: true },
      createdAt: at(172),
      updatedAt: at(173),
    },
    {
      id: 'stage-2',
      editId: 'edit-22222222',
      stage: 'plan',
      taskId: '',
      request: {},
      answer: null,
      createdAt: at(210),
      updatedAt: at(210),
    },
  ],
  traces: [
    {
      id: 'trace-1',
      editId: 'edit-22222222',
      organizationId: 'org-1',
      seq: 1,
      step: 'deliver',
      kind: 'output',
      attempt: 1,
      durationMs: 1234,
      ok: true,
      payload: { plan: { cuts: 14 } },
      payloadBytes: 20,
      payloadSha256: 'a'.repeat(64),
      createdAt: at(211),
    },
  ],
  ...over,
});

const day = {
  id: 'day-1',
  weekId: 'week-1',
  organizationId: 'org-1',
  dayIndex: 3,
  date: '2026-12-04',
  title: 'Three mistakes new cafés make',
  angle: 'mistakes',
  why: 'because',
  beats: [{ hook: 'Hook', say: 'Say' }],
  closingLine: 'Bye',
  status: 'RECORDED',
  busy: false,
  recordedAt: at(126),
  recordedById: USER.id,
  version: 2,
  createdAt: at(-1000),
  updatedAt: at(126),
};

// The service on hand-made repositories answering these rows; the mocks record what they are asked.
function build(rows: {
  user?: typeof USER | null;
  activities?: unknown[];
  captions?: unknown[];
  posts?: unknown[];
  edits?: unknown[];
  days?: unknown[];
} = {}) {
  const tracker = {
    findUser: jest.fn(async () => (rows.user === undefined ? USER : rows.user)),
    findDevice: jest.fn(async (deviceId: string) => (deviceId === 'device-9' ? { deviceId } : null)),
    // the person rule's reads: no anonymous rows unless a test gives them
    deviceIdsOfUser: jest.fn(async () => ['device-1']),
    firstAnonymousActivity: jest.fn(async () => null),
    firstSignedActivity: jest.fn(async () => null),
    activitiesOf: jest.fn(async () =>
      rows.activities ?? [
        activity(0, 'click', { description: 'record' }),
        activity(125, 'click', { description: 'stop', meta: { duration_ms: 84000, source: 'notification bar' } }),
        activity(155, 'player', { description: 'ai_edit', meta: { level: 'standard' } }),
        activity(260, 'publish', { description: 'done' }),
      ]
    ),
  };
  const captions = {
    captionsOfUser: jest.fn(async () => rows.captions ?? [caption()]),
    postsByIds: jest.fn(async () =>
      rows.posts ?? [
        post('post-1', 'instagram', { state: 'PUBLISHED', releaseURL: 'https://instagram.example/p/1', updatedAt: at(340) }),
        post('post-2', 'tiktok', { state: 'ERROR', error: 'token expired', updatedAt: at(362) }),
      ]
    ),
  };
  const edits = { editsOfUser: jest.fn(async () => rows.edits ?? [edit()]) };
  const plan = { recordedByUser: jest.fn(async () => [rows.days ?? [day], []]) };
  const service = new TrackerTimelineService(
    tracker as never,
    captions as never,
    edits as never,
    plan as never
  );
  return { service, tracker, captions, edits, plan };
}

const query = { userId: USER.id, from: '2026-12-04T00:00:00Z', to: '2026-12-04T04:00:00Z' };

describe('api.activity-tracker: video timeline', () => {
  it('tells the story of one video in time order, the phone and the server together, in the phone clock', async () => {
    const { service } = build();
    const text = await service.timeline(query, NOW);
    expect(text).toBe(
      [
        'User user-1 owner@example.com',
        'From 2026-12-04 06:00:00 to 2026-12-04 10:00:00 (phone time, UTC+06:00) · 1 video(s) · 17 events',
        '',
        '2026-12-04 09:02:00  PHONE   click · record',
        '2026-12-04 09:04:05  PHONE   click · stop · duration_ms=84000 source="notification bar"',
        '2026-12-04 09:04:06  PHONE   recorded the plan\'s video "Three mistakes new cafés make" (2026-12-04)',
        '── video rec-3333 ──',
        '2026-12-04 09:04:10  SERVER  [rec-3333]  caption caption- started · auto · 2 channel(s) · now READY · transcript 11 characters · en · 84 s of audio',
        '2026-12-04 09:04:21  SERVER  [rec-3333]  video text written for instagram (prompt caption.video v7 default, model-a)',
        '2026-12-04 09:04:21  SERVER  [rec-3333]  video text written for tiktok (prompt caption.video v7 default, model-a)',
        '2026-12-04 09:04:35  PHONE   player · ai_edit · level=standard',
        '2026-12-04 09:04:36  SERVER  [rec-3333]  AI edit edit-222 started · standard · 84 s · 6 credits · uses caption caption-',
        '2026-12-04 09:04:52  PHONE   [rec-3333]  sent clef-windows',
        '2026-12-04 09:05:30  SERVER  [rec-3333]  server kept plan',
        '2026-12-04 09:05:31  SERVER  [rec-3333]  plan delivered to the phone · output · 1.2 s',
        '2026-12-04 09:05:31  SERVER  [rec-3333]  AI edit edit-222 now READY',
        '2026-12-04 09:06:20  PHONE   publish · done',
        '2026-12-04 09:06:21  SERVER  [rec-3333]  post created for instagram "My instagram", to go out 2026-12-04T03:07:00.000Z',
        '2026-12-04 09:06:21  SERVER  [rec-3333]  post created for tiktok "My tiktok", to go out 2026-12-04T03:07:00.000Z',
        '2026-12-04 09:07:40  SERVER  [rec-3333]  published on instagram "My instagram" → https://instagram.example/p/1',
        '2026-12-04 09:08:02  SERVER  [rec-3333]  failed on tiktok "My tiktok": token expired',
        '',
      ].join('\n')
    );
  });

  it('reads every source by the user, the captions and edits from a day before the range, and the posts of the captions', async () => {
    const { service, tracker, captions, edits, plan } = build();
    await service.timelineJson(query, NOW);
    const since = new Date('2026-12-04T00:00:00Z');
    const until = new Date('2026-12-04T04:00:00Z');
    const lookBack = new Date('2026-12-03T00:00:00Z');
    expect(tracker.findUser).toHaveBeenCalledWith({ id: USER.id });
    // the user's own rows (no anonymous stretch on their phone here)
    expect(tracker.activitiesOf).toHaveBeenCalledWith({
      where: { OR: [{ userId: USER.id, startedAt: { gte: since, lte: until } }] },
      take: 5001,
    });
    expect(captions.captionsOfUser).toHaveBeenCalledWith(USER.id, lookBack, until);
    expect(edits.editsOfUser).toHaveBeenCalledWith(USER.id, lookBack, until);
    expect(plan.recordedByUser).toHaveBeenCalledWith(USER.id, since, until);
    expect(captions.postsByIds).toHaveBeenCalledWith(['post-1', 'post-2']);
  });

  it('answers the stored data behind every line in the data form: transcript, script, plan and trace payload', async () => {
    const { service } = build();
    const found = await service.timelineJson(query, NOW);
    const data = (text: string) => found.events.find((e) => e.text.startsWith(text))?.data as Record<string, unknown>;
    expect(found.user).toEqual(USER);
    expect(found.events[0]).toMatchObject({ at: '2026-12-04T03:02:00.000Z', time: '2026-12-04 09:02:00', who: 'PHONE', video: null });
    expect(data('caption caption- started')).toMatchObject({ transcript: 'hello there', segments: [{ text: 'hello there' }] });
    expect(data('caption caption- started')).not.toHaveProperty('outputs');
    expect(data('recorded the plan')).toMatchObject({ kind: 'day', beats: [{ hook: 'Hook', say: 'Say' }], closingLine: 'Bye' });
    expect(data('AI edit edit-222 now READY')).toMatchObject({ plan: { cuts: 14 }, delivered: { plan: { cuts: 14 } }, words: [{ w: 'hello' }] });
    expect(data('AI edit edit-222 now READY')).not.toHaveProperty('traces');
    expect(data('plan delivered')).toMatchObject({ payload: { plan: { cuts: 14 } } });
  });

  it('keeps one video by its recording, edit or caption id, with the phone lines from 10 minutes around it', async () => {
    const other = caption({ id: 'caption-99999999', createdAt: at(3600), updatedAt: at(3600), outputs: [] });
    const rows = {
      captions: [caption(), other],
      activities: [activity(0, 'click'), activity(4300, 'late')],
    };
    for (const video of ['rec-33333333', 'edit-22222222', 'caption-11111111']) {
      const found = await build(rows).service.timelineJson({ ...query, video }, NOW);
      expect(found.events.some((e) => e.video === 'caption-99999999')).toBe(false);
      expect(found.events.some((e) => e.text === 'click')).toBe(true);
      expect(found.events.some((e) => e.text === 'late')).toBe(false);
    }
    const alone = await build(rows).service.timelineJson({ ...query, video: 'caption-99999999' }, NOW);
    expect(alone.events.every((e) => e.video === 'caption-99999999' || e.text === 'late')).toBe(true);
    await expect(build(rows).service.timelineJson({ ...query, video: 'nothing' }, NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('shows a deleted caption and edit as deleted, an unanswered hand-over, a failed step, and an edit set aside under its recording', async () => {
    const { service } = build({
      captions: [caption({ deletedAt: at(400), outputs: [] })],
      edits: [
        edit({
          sessionId: 'rec-33333333:flow-1:edit-0',
          deletedAt: at(401),
          stages: [{ id: 's', editId: 'e', stage: 'plan-request', taskId: 't', request: {}, answer: null, createdAt: at(170), updatedAt: at(170) }],
          traces: [{ id: 't', editId: 'e', organizationId: 'o', seq: 1, step: 'variation', kind: 'error', attempt: 1, durationMs: null, ok: false, payload: {}, payloadBytes: 2, payloadSha256: 'b', createdAt: at(180) }],
        }),
      ],
      posts: [],
    });
    const found = await service.timelineJson(query, NOW);
    const texts = found.events.map((e) => `${e.video} ${e.text}`);
    expect(texts).toContain('rec-33333333 caption caption- deleted by the user (its data is kept)');
    expect(texts).toContain('rec-33333333 AI edit edit-222 deleted (its data is kept)');
    expect(texts).toContain('rec-33333333 sent plan-request (not answered)');
    expect(texts).toContain('rec-33333333 step variation · error · failed');
  });

  it("reads every stage the server keeps as the server's, and places the edit's last line at its last step, not its last change", async () => {
    const { service } = build({
      captions: [],
      posts: [],
      edits: [
        edit({
          updatedAt: new Date('2026-12-05T00:00:00Z'),
          stages: [{ id: 's', editId: 'e', stage: 'plan_text', taskId: '', request: {}, answer: null, createdAt: at(190), updatedAt: at(190) }],
          traces: [],
        }),
      ],
    });
    const found = await service.timelineJson(query, NOW);
    expect(found.events.find((e) => e.text === 'server kept plan_text')).toMatchObject({ who: 'SERVER' });
    expect(found.events.find((e) => e.text === 'AI edit edit-222 now READY')).toMatchObject({ at: at(190).toISOString() });
  });

  // The phone's job journal (TAD-01): `ai_edit_job` activities, the event as the description, the job and the fact as meta.
  const journal = (seconds: number, event: string, meta: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    activity(seconds, 'ai_edit_job', { description: event, meta: { level: 'standard', flow: 'v2', ...meta }, ...over });
  const SESSION = 'rec-33333333';
  const journalRows = () => ({
    activities: [
      // a session line more than an hour before the edit: no edit's
      journal(-4000, 'stage_start', { session: SESSION, stage: 'upload' }),
      // another recording's job that failed before the server had an edit
      journal(-600, 'failed', { session: 'rec-44444444', stage: 'upload', code: 'NETWORK' }, {
        kind: 'error',
        errorType: 'java.net.UnknownHostException',
        errorMessage: 'host',
      }),
      // before the edit was made: only the session
      journal(150, 'stage_start', { session: SESSION, stage: 'upload' }),
      journal(155, 'call', { session: SESSION, stage: 'create', method: 'POST', path: '/ai-video-edits', status: 201, ms: 812 }),
      // after: the edit id
      journal(170, 'stage_end', { edit_id: 'edit-22222222', session: SESSION, stage: 'plan', ms: 14000 }),
      journal(230, 'failed', {
        edit_id: 'edit-22222222',
        session: SESSION,
        stage: 'render',
        code: 'RENDER_FAILED',
        error_class: 'java.io.IOException',
        message: 'codec',
      }, { kind: 'error', errorType: 'Cleaned', errorMessage: 'java.io.IOException: codec' }),
    ],
    edits: [
      edit({
        stages: [
          ...edit().stages,
          {
            id: 'stage-r',
            editId: 'edit-22222222',
            stage: 'render_report',
            taskId: 'attempt-1',
            request: { attemptId: 'attempt-1', applied: { big: 'x'.repeat(3_000_000) } },
            answer: { ok: true },
            createdAt: at(220),
            updatedAt: at(220),
          },
        ],
      }),
    ],
  });

  it("reads the phone's job journal as steps of the AI edit, in time order under the edit's video, and a render receipt as one short line", async () => {
    const text = await build(journalRows()).service.timeline(query, NOW);
    const lines = [
      '2026-12-04 07:55:20  PHONE   [rec-3333]  ai edit standard upload: stage_start',
      '2026-12-04 08:52:00  PHONE   [rec-4444]  ai edit standard upload: failed NETWORK · java.net.UnknownHostException: host',
      '2026-12-04 09:04:30  PHONE   [rec-3333]  ai edit standard upload: stage_start',
      '2026-12-04 09:04:35  PHONE   [rec-3333]  ai edit standard create: call (812 ms) · method=POST path=/ai-video-edits status=201',
      '2026-12-04 09:04:36  SERVER  [rec-3333]  AI edit edit-222 started · standard · 84 s · 6 credits · uses caption caption-',
      '2026-12-04 09:04:50  PHONE   [rec-3333]  ai edit standard plan: stage_end (14000 ms)',
      '2026-12-04 09:05:40  PHONE   [rec-3333]  the phone reported its render (attempt-1)',
      '2026-12-04 09:05:50  PHONE   [rec-3333]  ai edit standard render: failed RENDER_FAILED · error_class=java.io.IOException message=codec',
    ];
    const rows = text.split('\n');
    const where = lines.map((line) => rows.indexOf(line));
    expect(where.every((i) => i >= 0)).toBe(true);
    expect([...where].sort((a, b) => a - b)).toEqual(where);
    // the receipt's body (3 MB) is never inlined in the text
    expect(rows.filter((row) => row.includes('the phone reported its render')).length).toBe(1);
    expect(text).not.toContain('xxxx');
    expect(text.length).toBeLessThan(20000);
  });

  it('lists the journal under its edit in the data form, by edit id and by session before the edit; a line of no edit stays alone', async () => {
    const found = await build(journalRows()).service.timelineJson(query, NOW);
    expect(found.edits).toHaveLength(1);
    expect(found.edits[0]).toMatchObject({ id: 'edit-22222222', video: SESSION, level: 'standard', status: 'READY' });
    expect(found.edits[0].phone_journal.map((e) => `${e.time} ${e.text}`)).toEqual([
      '2026-12-04 09:04:30 ai edit standard upload: stage_start',
      '2026-12-04 09:04:35 ai edit standard create: call (812 ms) · method=POST path=/ai-video-edits status=201',
      '2026-12-04 09:04:50 ai edit standard plan: stage_end (14000 ms)',
      '2026-12-04 09:05:50 ai edit standard render: failed RENDER_FAILED · error_class=java.io.IOException message=codec',
    ]);
    expect(found.edits[0].phone_journal[0]).toMatchObject({ who: 'PHONE', edit: 'edit-22222222', data: { meta: { session: SESSION } } });
    // the journal lines stay among the events too; the ones of no edit carry their session as their video
    const alone = found.events.filter((e) => e.text.startsWith('ai edit') && !e.edit);
    expect(alone.map((e) => `${e.video} ${e.time}`)).toEqual([`${SESSION} 2026-12-04 07:55:20`, 'rec-44444444 2026-12-04 08:52:00']);
    // the receipt keeps its whole body as data
    const receipt = found.events.find((e) => e.text === 'the phone reported its render (attempt-1)');
    expect(((receipt?.data as { request: { applied: { big: string } } }).request.applied.big).length).toBe(3_000_000);
    // a job that failed before the server had an edit is found by its session
    const failed = await build(journalRows()).service.timelineJson({ ...query, video: 'rec-44444444' }, NOW);
    expect(failed.events.some((e) => e.text.startsWith('ai edit standard upload: failed NETWORK'))).toBe(true);
    expect(failed.edits).toEqual([]);
  });

  it('gives a session line to the next edit of its recording made after it, so a retried edit keeps its own journal', async () => {
    const setAside = edit({
      id: 'edit-aaaaaaaa',
      sessionId: `${SESSION}:failed:edit-aaaaaaaa`,
      status: 'FAILED',
      createdAt: at(100),
      updatedAt: at(100),
      stages: [],
      traces: [],
    });
    const retry = edit({ id: 'edit-bbbbbbbb', createdAt: at(400), updatedAt: at(400), stages: [], traces: [] });
    const found = await build({
      captions: [],
      posts: [],
      edits: [setAside, retry],
      activities: [
        journal(90, 'stage_start', { session: SESSION, stage: 'upload' }),
        journal(120, 'failed', { edit_id: 'edit-aaaaaaaa', session: SESSION, stage: 'plan', code: 'SERVER' }, { kind: 'error' }),
        journal(390, 'resumed', { session: SESSION, stage: 'upload', ms: 270000 }),
        journal(410, 'done', { edit_id: 'edit-bbbbbbbb', session: SESSION, stage: 'done', ratios: '9:16', ms: 3000 }),
      ],
    }).service.timelineJson(query, NOW);
    const journalOf = (id: string) =>
      found.edits.find((e) => e.id === id)?.phone_journal.map((e) => e.text);
    expect(journalOf('edit-aaaaaaaa')).toEqual([
      'ai edit standard upload: stage_start',
      'ai edit standard plan: failed SERVER',
    ]);
    expect(journalOf('edit-bbbbbbbb')).toEqual([
      'ai edit standard upload: resumed (270000 ms)',
      'ai edit standard done: done (3000 ms) · ratios=9:16',
    ]);
    expect(found.events.filter((e) => e.text.startsWith('ai edit')).every((e) => e.video === SESSION)).toBe(true);
  });

  it('leaves out the lines outside the range and says when the phone activity was cut at the limit', async () => {
    const many = Array.from({ length: 5001 }, (_, i) => activity(i / 2, 'tap'));
    const { service } = build({ activities: many, captions: [caption({ createdAt: new Date('2026-12-03T12:00:00Z'), outputs: [] })], edits: [], days: [] });
    const found = await service.timelineJson(query, NOW);
    expect(found.truncated).toBe(true);
    expect(found.events.filter((e) => e.who === 'PHONE')).toHaveLength(5000);
    expect(found.events.some((e) => e.text.startsWith('caption'))).toBe(false);
    expect(await service.timeline(query, NOW)).toContain('... more phone activity exists');
  });

  it('defaults to the last 7 days, caps the range at 365 days, and finds the user by email', async () => {
    const { service, tracker } = build({ activities: [], captions: [], edits: [], days: [] });
    const week = await service.timelineJson({ email: ' owner@example.com ' }, NOW);
    expect(tracker.findUser).toHaveBeenCalledWith({ email: 'owner@example.com' });
    expect(week.from).toBe('2026-11-27T04:00:00.000Z');
    expect(week.to).toBe(NOW.toISOString());
    const year = await service.timelineJson({ userId: USER.id, from: '2020-01-01T00:00:00Z' }, NOW);
    expect(year.from).toBe('2025-12-04T04:00:00.000Z');
    expect(await service.timeline({ userId: USER.id }, NOW)).toContain('(nothing in this range)');
  });

  it('refuses a query without exactly one identity, a bad or backward range, and an unknown user', async () => {
    const { service } = build();
    await expect(service.timelineJson({}, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(service.timelineJson({ userId: 'u', email: 'e' }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(service.timelineJson({ userId: 'u', from: 'soon' }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(
      service.timelineJson({ userId: 'u', from: '2026-12-04T02:00:00Z', to: '2026-12-04T01:00:00Z' }, NOW)
    ).rejects.toMatchObject({ status: 400 });
    await expect(build({ user: null }).service.timelineJson({ userId: 'u' }, NOW)).rejects.toMatchObject({ status: 404 });
  });

  it('takes a device id: its anonymous rows after its last sign-in, activities only (TSD-09)', async () => {
    const { service, tracker, captions, edits, plan } = build({
      activities: [activity(10, 'onboarding_page', { deviceId: 'device-9', userId: null })],
    });
    // the device's only anonymous stretch starts at 10 s and nobody signed in after it
    tracker.firstAnonymousActivity.mockImplementationOnce(async () => ({ startedAt: at(10) }) as never);
    const found = await service.timelineJson({ deviceId: 'device-9', from: query.from, to: query.to }, NOW);
    expect(found.user).toBeNull();
    expect(found.person).toEqual({ kind: 'device', id: 'device-9' });
    expect(tracker.activitiesOf).toHaveBeenCalledWith({
      where: { OR: [{ deviceId: 'device-9', userId: null, startedAt: { gte: at(10), lte: new Date(query.to) } }] },
      take: 5001,
    });
    expect(captions.captionsOfUser).not.toHaveBeenCalled();
    expect(edits.editsOfUser).not.toHaveBeenCalled();
    expect(plan.recordedByUser).not.toHaveBeenCalled();
    expect(found.events.map((e) => e.text)).toEqual(['onboarding_page']);
    expect(await build().service.timeline({ deviceId: 'device-9', from: query.from, to: query.to }, NOW)).toContain(
      'Device device-9 (anonymous phone)'
    );
    await expect(service.timelineJson({ deviceId: 'nope' }, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(service.timelineJson({ deviceId: 'device-9', userId: USER.id }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it("joins the anonymous rows before a user's sign-in on their phone to the user's timeline (TSD-09)", async () => {
    const { service, tracker } = build();
    // onboarding at 0-5 s before the user signed in at 6 s; later anonymous rows at 500 s belong to another user
    tracker.firstAnonymousActivity
      .mockImplementationOnce(async () => ({ startedAt: at(0) }) as never)
      .mockImplementationOnce(async () => ({ startedAt: at(500) }) as never);
    tracker.firstSignedActivity
      .mockImplementationOnce(async () => ({ userId: USER.id, startedAt: at(6) }) as never)
      .mockImplementationOnce(async () => ({ userId: 'user-2', startedAt: at(600) }) as never);
    await service.timelineJson(query, NOW);
    const since = new Date(query.from);
    const until = new Date(query.to);
    expect(tracker.activitiesOf).toHaveBeenCalledWith({
      where: {
        OR: [
          { userId: USER.id, startedAt: { gte: since, lte: until } },
          { deviceId: 'device-1', userId: null, startedAt: { gte: at(0), lte: at(6) } },
        ],
      },
      take: 5001,
    });
  });

  it('answers 403 to anyone but a super admin, text by default and data with format=json', async () => {
    const timeline = jest.fn(async () => 'text');
    const timelineJson = jest.fn(async () => ({ events: [] }));
    const controller = new AdminTrackerController({} as never, { timeline, timelineJson } as never, {} as never);
    const response = { type: jest.fn() } as unknown as Response;
    await expect(
      controller.timeline({ isSuperAdmin: false } as User, response, USER.id)
    ).rejects.toBeInstanceOf(HttpException);
    const admin = { isSuperAdmin: true } as User;
    expect(await controller.timeline(admin, response, USER.id, undefined, 'a', 'b', 'v')).toBe('text');
    expect(timeline).toHaveBeenCalledWith({ userId: USER.id, email: undefined, from: 'a', to: 'b', video: 'v' });
    await controller.timeline(admin, response, undefined, undefined, undefined, undefined, undefined, undefined, 'device-9');
    expect(timeline).toHaveBeenLastCalledWith(expect.objectContaining({ deviceId: 'device-9' }));
    expect(response.type).toHaveBeenCalledWith('text/plain; charset=utf-8');
    expect(await controller.timeline(admin, response, undefined, 'e', undefined, undefined, undefined, 'json')).toEqual({ events: [] });
  });
});

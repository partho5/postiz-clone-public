// ai.video-editing (L5): the trace bundle and the render receipt. The service runs on in-memory stand-ins for the edits and
// the trace rows, with the real TraceService; needs no database, no network and no Temporal. Covers the receipt (own workspace
// only, idempotent per attempt, hash match, never failing for the trace, the DTO refusing free text; TSD-07: the whole
// receipt kept as a `render_report` stage row, the applied record and the failures in the trace), the bundle (ordered,
// filtered, the served body only in `full` mode) and the admin route's gate.
import 'reflect-metadata';
import { createHash } from 'crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AdminAiEditsController } from '@gitroom/backend/api/routes/admin.ai.edits.controller';
import { planAndValidate } from '@gitroom/nestjs-libraries/ai-video-edit/core/edit.pipeline';
import { toEditWords } from '@gitroom/nestjs-libraries/ai-video-edit/core/edit.words';
import {
  GOLDEN_FIXTURES,
  MULTI_PALETTE,
  goldenRequest,
} from '@gitroom/nestjs-libraries/ai-video-edit/core/fixtures/edit.golden.fixtures';
import { AiVideoEditsService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.service';
import { TraceService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import { plannerInputTrace } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.helpers';
import { AiVideoEditRenderReportDto, RENDER_WARNING_CODES } from '@gitroom/nestjs-libraries/dtos/ai-video-edits/ai.video.edit.render.report.dto';

jest.mock('@gitroom/nestjs-libraries/upload/r2.uploader', () => ({
  R2: { send: jest.fn() },
  R2_BUCKET: 'test-bucket',
  deleteObject: jest.fn(),
  readObject: jest.fn(),
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository',
  () => ({ AiVideoEditsRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.repository',
  () => ({ AiVideoEditTraceRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.charging.service',
  () => ({ AiChargingService: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));

const ORG = 'org-1';
const OTHER_ORG = 'org-2';
const EDIT = 'edit-1';
const SESSION = '2f1d1c9e-6f0a-4c55-9a39-0d3c6f1f8a11';

const fixture = GOLDEN_FIXTURES[0];
const input = {
  sessionId: SESSION,
  level: 'heavy' as const,
  request: goldenRequest(fixture),
  words: toEditWords(fixture.words),
  palette: MULTI_PALETTE,
};
const plan = planAndValidate(input).plan;
const delivered = JSON.parse(JSON.stringify({ id: EDIT, status: 'READY', cost: 3, plan, assets: [] }));
const deliveredSha = createHash('sha256').update(JSON.stringify(delivered)).digest('hex');

// The edits as the service reads them.
class FakeEdits {
  edits: any[] = [
    {
      id: EDIT,
      organizationId: ORG,
      sessionId: SESSION,
      level: 'heavy',
      status: 'READY',
      error: null,
      language: 'eng',
      sourceSeconds: 40,
      cost: 3,
      request: input.request,
      plan,
      assets: [],
      delivered,
      log: null,
      deletedAt: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
  ];
  getEditById = async (id: string) => this.edits.find((e) => e.id === id) || null;
  getEdit = async (organizationId: string, id: string) =>
    this.edits.find((e) => e.id === id && e.organizationId === organizationId && !e.deletedAt) || null;
}

// The trace rows as the trace service writes and reads them.
class FakeTraceRepository {
  rows: any[] = [];
  failAppend: Error | null = null;
  constructor(private _edits: FakeEdits) {}
  async organizationOf(editId: string) {
    return this._edits.edits.find((e) => e.id === editId)?.organizationId ?? null;
  }
  async append(row: any) {
    if (this.failAppend) {
      throw this.failAppend;
    }
    this.rows.push({ ...row, id: `row-${this.rows.length + 1}`, seq: this.rows.length + 1, createdAt: new Date(1700000000000 + this.rows.length * 1000) });
  }
  async list(organizationId: string, editId: string, filter: { step?: string; kind?: string } = {}) {
    return this.rows.filter(
      (r) => r.editId === editId && r.organizationId === organizationId && (!filter.step || r.step === filter.step) && (!filter.kind || r.kind === filter.kind)
    );
  }
}

// The stage rows as the stage repository writes and counts them (one per edit, stage and task id).
class FakeStages {
  rows: any[] = [];
  failCreate: Error | null = null;
  async create(data: any) {
    if (this.failCreate) {
      throw this.failCreate;
    }
    if (this.rows.some((r) => r.editId === data.editId && r.stage === data.stage && r.taskId === data.taskId)) {
      return null;
    }
    const row = { ...data, answer: data.answer ?? null, createdAt: new Date(1700000000000 + this.rows.length * 1000) };
    this.rows.push(row);
    return row;
  }
  async count(editId: string, stage: string) {
    return this.rows.filter((r) => r.editId === editId && r.stage === stage).length;
  }
}

const build = () => {
  const edits = new FakeEdits();
  const repository = new FakeTraceRepository(edits);
  const trace = new TraceService(repository as any);
  const stages = new FakeStages();
  const service = new AiVideoEditsService(edits as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, trace, stages as any);
  return { edits, repository, trace, stages, service };
};

const report = (over: Record<string, unknown> = {}) =>
  plainToInstance(AiVideoEditRenderReportDto, {
    attemptId: 'attempt-1',
    served_sha256: deliveredSha,
    parse_ok: true,
    app_version: '1.4.2',
    device: 'Pixel 7',
    outputs: [
      { ratio: '9:16', ok: true, duration_ms: 31000, bytes: 9000000 },
      { ratio: '4:5', ok: false, error_code: 'encoder_failed' },
    ],
    warnings: [{ code: 'text_shrunk', item_id: 'i3' }],
    ...over,
  });

// The post-render checks as the app's PostChecks.toJson sends them: codes and numbers only.
const POST_CHECKS = {
  ok: false,
  failed: 1,
  checks: [
    { name: 'sound_peak', ok: true, value: -3.2 },
    { name: 'audio_lag', ratio: '9:16', ok: false, value: 142 },
    { name: 'cuts_14', ratio: '4:5', ok: true },
  ],
};

// What the phone applied (app TAD-02, RenderReceipt.applied): per ratio and the sound mix.
const APPLIED = {
  ratios: {
    '9:16': {
      ratio: '9:16',
      items: [
        { id: 'i3', kind: 'text', layer: 'overlay', planned_ms: [1000, 2500], drawn_ms: [1000, 2500], facts: { size_px: 64, lines: 2 } },
        { id: 'i7', kind: 'face_move', planned_ms: [4000, 5000], skipped: 'face_not_in_frame' },
      ],
    },
  },
  sound: { effects: [{ id: 's1', file: 'whoosh_02.mp3', at_ms: 3000, gain_db: -6 }], music: null },
};

// The failed media steps (app TAD-03, FailureRecord).
const FAILURES = [
  {
    step: 'post_mix',
    code: 'ffmpeg_failed',
    rc: 1,
    command: '-y -i voice.m4a -i whoosh_02.mp3 -filter_complex amix=inputs=2 out.m4a',
    log_tail: 'Error while filtering: Invalid argument',
    exception: 'java.lang.IllegalStateException',
    message: 'ffmpeg returned 1',
    ratio: '9:16',
    at_ms: 41250,
  },
];

// An applied record of more than 3 MB: many items, each with a long drawn text.
const bigApplied = () => ({
  ratios: {
    '9:16': {
      items: Array.from({ length: 6000 }, (_, i) => ({
        id: `i${i}`,
        kind: 'text',
        planned_ms: [i * 100, i * 100 + 900],
        drawn_ms: [i * 100 + 5, i * 100 + 905],
        facts: { text: 'x'.repeat(480) },
      })),
    },
  },
  sound: { effects: [] },
});

let savedMode: string | undefined;
beforeEach(() => {
  savedMode = process.env.AI_EDIT_TRACE;
  process.env.AI_EDIT_TRACE = 'full';
});
afterEach(() => {
  if (savedMode === undefined) {
    delete process.env.AI_EDIT_TRACE;
  } else {
    process.env.AI_EDIT_TRACE = savedMode;
  }
});

describe('ai.video-editing: render report', () => {
  it('answers 404 EDIT_NOT_FOUND for another workspace and writes nothing', async () => {
    const h = build();

    await expect(h.service.renderReport(OTHER_ORG, EDIT, report())).rejects.toMatchObject({ status: 404 });
    await expect(h.service.renderReport(ORG, 'nope', report())).rejects.toMatchObject({ status: 404 });

    expect(h.repository.rows).toEqual([]);
  });

  it('stores a render_report row with the ids, the codes and whether the served body is the delivered one', async () => {
    const h = build();

    await expect(h.service.renderReport(ORG, EDIT, report(), 'req-9')).resolves.toEqual({ ok: true, duplicate: false });

    const [row] = h.repository.rows;
    expect(row).toMatchObject({ editId: EDIT, organizationId: ORG, step: 'render_report', kind: 'metric', ok: false });
    expect(row.payload).toMatchObject({
      editId: EDIT,
      sessionId: SESSION,
      requestId: 'req-9',
      attempt_id: 'attempt-1',
      hash_match: true,
      delivered_sha256: deliveredSha,
      app_version: '1.4.2',
      outputs_failed: 1,
      outputs_by_ratio: { '4:5': { ok: false, error_code: 'encoder_failed' } },
      warnings: { w1: { code: 'text_shrunk', item_id: 'i3' } },
    });
  });

  it('records a hash that does not match the delivered body', async () => {
    const h = build();

    await h.service.renderReport(ORG, EDIT, report({ served_sha256: 'a'.repeat(64) }));

    expect(h.repository.rows[0].payload).toMatchObject({ hash_match: false, delivered_sha256: deliveredSha });
  });

  it('is idempotent per attempt: a repeat writes nothing, a new attempt writes a row', async () => {
    const h = build();

    await h.service.renderReport(ORG, EDIT, report());
    await expect(h.service.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: true });
    expect(h.repository.rows).toHaveLength(1);

    // a restarted process knows the attempt from the stored row
    const again = new AiVideoEditsService(h.edits as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, h.trace, h.stages as any);
    await expect(again.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: true });
    expect(h.repository.rows).toHaveLength(1);

    await expect(h.service.renderReport(ORG, EDIT, report({ attemptId: 'attempt-2' }))).resolves.toEqual({ ok: true, duplicate: false });
    expect(h.repository.rows).toHaveLength(2);
  });

  it('tells the workflow of an edit of flow v2 that the render was reported, once per new report, and never fails for it', async () => {
    const h = build();
    h.edits.edits[0].request = { ...input.request, flow: 'v2' };
    const signal = jest.fn().mockResolvedValue(undefined);
    const temporal = { client: { getRawClient: () => ({ workflow: { getHandle: jest.fn(() => ({ signal })) } }) } };
    const service = new AiVideoEditsService(h.edits as any, {} as any, {} as any, temporal as any, {} as any, {} as any, {} as any, {} as any, h.trace, h.stages as any);

    await service.renderReport(ORG, EDIT, report());
    await service.renderReport(ORG, EDIT, report());

    expect(signal).toHaveBeenCalledTimes(1);
    expect(signal).toHaveBeenCalledWith('aiEditStage', { stage: 'render-report', taskId: 'attempt-1' });
    signal.mockRejectedValue(new Error('no workflow'));
    await expect(service.renderReport(ORG, EDIT, report({ attemptId: 'attempt-2' }))).resolves.toEqual({ ok: true, duplicate: false });
  });

  it('does not signal for an edit of today\'s flow', async () => {
    const h = build();
    const getRawClient = jest.fn();
    const temporal = { client: { getRawClient } };
    const service = new AiVideoEditsService(h.edits as any, {} as any, {} as any, temporal as any, {} as any, {} as any, {} as any, {} as any, h.trace, h.stages as any);

    await service.renderReport(ORG, EDIT, report());

    expect(getRawClient).not.toHaveBeenCalled();
  });

  it('stores the post-render checks with the receipt, in full and in meta mode, and never lets them change the row or the edit', async () => {
    for (const mode of ['full', 'meta']) {
      process.env.AI_EDIT_TRACE = mode;
      const h = build();

      await expect(
        h.service.renderReport(ORG, EDIT, report({ outputs: [{ ratio: '9:16', ok: true }], warnings: [], post_render_checks: POST_CHECKS }))
      ).resolves.toEqual({ ok: true, duplicate: false });

      const [row] = h.repository.rows;
      expect(row).toMatchObject({ step: 'render_report', ok: true });
      expect(row.payload.post_render_checks).toEqual({
        ok: false,
        failed: 1,
        count: 3,
        checks: {
          c1: { code: 'sound_peak', ok: true, value: -3.2 },
          c2: { code: 'audio_lag', ratio: '9:16', ok: false, value: 142 },
          c3: { code: 'cuts_14', ratio: '4:5', ok: true },
        },
      });
      // a failed check changes nothing of the edit
      expect(h.edits.edits[0]).toMatchObject({ status: 'READY', cost: 3, error: null });
    }
  });

  it('keeps a receipt without the field exactly as before', async () => {
    const h = build();

    await h.service.renderReport(ORG, EDIT, report());

    expect(h.repository.rows[0].payload).not.toHaveProperty('post_render_checks');
  });

  it('answers the phone even when the trace cannot be written', async () => {
    const h = build();
    h.repository.failAppend = new Error('db down');

    await expect(h.service.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: false });
  });

  it('keeps an old app\'s receipt as a stage row too, and its trace row without applied or failures (TSD-07)', async () => {
    const h = build();

    await expect(h.service.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: false });

    expect(h.stages.rows).toHaveLength(1);
    expect(h.stages.rows[0]).toMatchObject({ editId: EDIT, stage: 'render_report', taskId: 'attempt-1', answer: { ok: true } });
    expect(h.stages.rows[0].request).toEqual(JSON.parse(JSON.stringify(report())));
    expect(h.repository.rows[0].payload).not.toHaveProperty('applied');
    expect(h.repository.rows[0].payload).not.toHaveProperty('failures');
  });

  it('keeps a 3 MB applied record and the failures in the stage row and in the full trace row (TSD-07)', async () => {
    const h = build();
    const applied = bigApplied();

    await expect(h.service.renderReport(ORG, EDIT, report({ applied, failures: FAILURES }))).resolves.toEqual({ ok: true, duplicate: false });

    const [stage] = h.stages.rows;
    expect(stage.request.applied).toEqual(applied);
    expect(stage.request.failures).toEqual(FAILURES);
    const [row] = h.repository.rows;
    expect(row.payload).not.toHaveProperty('truncated');
    expect(row.payload.applied).toEqual(applied);
    expect(row.payload.failure_count).toBe(1);
    expect(row.payload.failures).toEqual({ f1: FAILURES[0] });
    // the receipt's own row says ok as before: a failure is written down, it changes nothing
    expect(row.ok).toBe(false);
    expect(h.edits.edits[0]).toMatchObject({ status: 'READY', cost: 3, error: null });
  });

  it('summarises the applied record and keeps the failures\' codes in meta mode, the stage row whole (TSD-07)', async () => {
    process.env.AI_EDIT_TRACE = 'meta';
    const h = build();

    await h.service.renderReport(ORG, EDIT, report({ applied: APPLIED, failures: FAILURES }));

    expect(h.stages.rows[0].request.applied).toEqual(APPLIED);
    const { payload } = h.repository.rows[0];
    expect(payload.failures.f1).toMatchObject({ step: 'post_mix', code: 'ffmpeg_failed', rc: 1, ratio: '9:16', at_ms: 41250 });
    expect(payload.failures.f1).not.toHaveProperty('log_tail');
    expect(payload.failures.f1.log_tail_chars).toBe(FAILURES[0].log_tail.length);
    expect(payload.applied).toBeDefined();
  });

  it('keeps a warning code the list does not name (TSD-07)', async () => {
    const h = build();

    await h.service.renderReport(ORG, EDIT, report({ warnings: [{ code: 'face_not_in_frame', item_id: 'i7' }] }));

    expect(h.repository.rows[0].payload.warnings).toEqual({ w1: { code: 'face_not_in_frame', item_id: 'i7' } });
    expect(h.stages.rows[0].request.warnings).toEqual([{ code: 'face_not_in_frame', item_id: 'i7' }]);
  });

  it('answers a repeat with applied and failures as duplicate and writes nothing (TSD-07)', async () => {
    const h = build();
    const body = () => report({ applied: APPLIED, failures: FAILURES });

    await h.service.renderReport(ORG, EDIT, body());
    await expect(h.service.renderReport(ORG, EDIT, body())).resolves.toEqual({ ok: true, duplicate: true });
    const again = new AiVideoEditsService(h.edits as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, h.trace, h.stages as any);
    await expect(again.renderReport(ORG, EDIT, body())).resolves.toEqual({ ok: true, duplicate: true });

    expect(h.stages.rows).toHaveLength(1);
    expect(h.repository.rows).toHaveLength(1);
  });

  it('knows a repeat from the stage row when the trace is off, and keeps at most 50 receipts (TSD-07)', async () => {
    process.env.AI_EDIT_TRACE = 'off';
    const h = build();

    await expect(h.service.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: false });
    expect(h.repository.rows).toEqual([]);
    expect(h.stages.rows).toHaveLength(1);
    const again = new AiVideoEditsService(h.edits as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, h.trace, h.stages as any);
    await expect(again.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: true });
    expect(h.stages.rows).toHaveLength(1);

    for (let i = 2; i <= 50; i++) {
      await h.service.renderReport(ORG, EDIT, report({ attemptId: `attempt-${i}` }));
    }
    expect(h.stages.rows).toHaveLength(50);
    await expect(h.service.renderReport(ORG, EDIT, report({ attemptId: 'attempt-51' }))).resolves.toEqual({ ok: true, duplicate: true });
    expect(h.stages.rows).toHaveLength(50);
  });

  it('answers the phone and still traces the receipt when the stage row cannot be written (TSD-07)', async () => {
    const h = build();
    h.stages.failCreate = new Error('db down');

    await expect(h.service.renderReport(ORG, EDIT, report())).resolves.toEqual({ ok: true, duplicate: false });
    expect(h.repository.rows).toHaveLength(1);
  });

  it('keeps the codes of the receipt in meta mode', async () => {
    process.env.AI_EDIT_TRACE = 'meta';
    const h = build();

    await h.service.renderReport(ORG, EDIT, report());

    expect(h.repository.rows[0].payload).toMatchObject({
      attempt_id: 'attempt-1',
      hash_match: true,
      device_model: 'Pixel 7',
      outputs_by_ratio: { '4:5': { ok: false, error_code: 'encoder_failed' } },
      warnings: { w1: { code: 'text_shrunk', item_id: 'i3' } },
    });
  });
});

describe('ai.video-editing: render report body', () => {
  const check = (body: Record<string, unknown>) =>
    validate(plainToInstance(AiVideoEditRenderReportDto, body), { whitelist: true, forbidNonWhitelisted: true });
  const valid = { ...report() } as unknown as Record<string, unknown>;

  it('accepts a receipt of codes, ids and numbers', async () => {
    expect(await check(valid)).toEqual([]);
  });

  it('accepts the 16:9 output of a receipt, last, and all four ratios at once (TSW-02)', async () => {
    const outputs = [
      { ratio: '9:16', ok: true, duration_ms: 31000, bytes: 9000000 },
      { ratio: '4:5', ok: true, duration_ms: 31000, bytes: 4000000 },
      { ratio: '1:1', ok: true, duration_ms: 31000, bytes: 3000000 },
      { ratio: '16:9', ok: false, error_code: 'encoder_failed' },
    ];
    expect(await check({ ...valid, outputs })).toEqual([]);
    expect(await check({ ...valid, outputs: [{ ratio: '16:9', ok: true, duration_ms: 31000, bytes: 7000000 }] })).toEqual([]);
  });

  it.each(['property_not_drawn', 'text_wrapped', 'layer_clipped'])('accepts the warning code %s with an item id', async (code) => {
    expect(RENDER_WARNING_CODES).toContain(code);
    expect(await check({ ...valid, warnings: [{ code, item_id: 'i3' }] })).toEqual([]);
  });

  it.each(['layer_cropped', 'face_not_in_frame', 'no_geometry', 'not_drawn'])(
    'accepts a warning code the list does not name when it is shaped as a code (TSD-07): %s',
    async (code) => {
      expect(await check({ ...valid, warnings: [{ code, item_id: 'i3' }] })).toEqual([]);
    }
  );

  it('accepts 1000 warnings', async () => {
    const warnings = Array.from({ length: 1000 }, (_, i) => ({ code: 'not_drawn', item_id: `i${i}` }));
    expect(await check({ ...valid, warnings })).toEqual([]);
  });

  it('accepts the applied record and the failures as the app sends them (TSD-07)', async () => {
    expect(await check({ ...valid, applied: APPLIED, failures: FAILURES })).toEqual([]);
    expect(await check({ ...valid, applied: { ratios: {} } })).toEqual([]);
    expect(await check({ ...valid, failures: [{ step: 'post_mix', code: 'ffmpeg_failed' }] })).toEqual([]);
    expect(await check({ ...valid, failures: [] })).toEqual([]);
  });

  it('accepts a 3 MB applied record', async () => {
    const applied = bigApplied();
    expect(JSON.stringify(applied).length).toBeGreaterThan(3_000_000);
    expect(await check({ ...valid, applied })).toEqual([]);
  });

  it('accepts 200 failures with every text at its cap', async () => {
    const failures = Array.from({ length: 200 }, () => ({
      ...FAILURES[0],
      command: 'c'.repeat(4000),
      log_tail: 'l'.repeat(16000),
      exception: 'e'.repeat(2000),
      message: 'm'.repeat(2000),
    }));
    expect(await check({ ...valid, failures })).toEqual([]);
  });

  const oneFailure = (over: Record<string, unknown>) => [{ ...FAILURES[0], ...over }];

  it.each([
    ['an applied record that is a list', { applied: [{ ratio: '9:16' }] }],
    ['an applied record that is text', { applied: 'drawn' }],
    ['201 failures', { failures: Array.from({ length: 201 }, () => ({ step: 'post_mix', code: 'ffmpeg_failed' })) }],
    ['failures that are not a list', { failures: { step: 'post_mix', code: 'ffmpeg_failed' } }],
    ['a command over 4000 characters', { failures: oneFailure({ command: 'c'.repeat(4001) }) }],
    ['a log tail over 16000 characters', { failures: oneFailure({ log_tail: 'l'.repeat(16001) }) }],
    ['a message over 2000 characters', { failures: oneFailure({ message: 'm'.repeat(2001) }) }],
    ['an exception over 2000 characters', { failures: oneFailure({ exception: 'e'.repeat(2001) }) }],
    ['a step that is text', { failures: oneFailure({ step: 'mixing the sound' }) }],
    ['a failure without a code', { failures: oneFailure({ code: undefined }) }],
    ['a return code that is not an integer', { failures: oneFailure({ rc: 1.5 }) }],
    ['a negative time', { failures: oneFailure({ at_ms: -1 }) }],
    ['an unknown field in a failure', { failures: oneFailure({ path: '/sdcard/DCIM/a.mp4' }) }],
  ])('rejects %s', async (_name, over) => {
    expect((await check({ ...valid, ...over })).length).toBeGreaterThan(0);
  });

  it.each([
    ['a path in an error code', { outputs: [{ ratio: '9:16', ok: false, error_code: 'could not write /sdcard/DCIM/a.mp4' }] }],
    ['a sentence as the device', { device: 'my phone is slow, please fix it '.repeat(4) }],
    ['a free text field', { message: 'the text overlay was ugly' }],
    ['a free text warning', { warnings: [{ code: 'the text was cut' }] }],
    ['a free text item id', { warnings: [{ code: 'text_shrunk', item_id: 'Save two hours every week' }] }],
    ['an unknown ratio', { outputs: [{ ratio: '3:4', ok: true }] }],
    ['a hash that is not a sha256', { served_sha256: 'abc' }],
    ['too many outputs', { outputs: Array.from({ length: 5 }, () => ({ ratio: '9:16', ok: true })) }],
    ['too many warnings', { warnings: Array.from({ length: 1001 }, () => ({ code: 'text_shrunk' })) }],
    ['no attempt id', { attemptId: undefined }],
  ])('rejects %s', async (_name, over) => {
    expect((await check({ ...valid, ...over })).length).toBeGreaterThan(0);
  });

  it('accepts the post-render checks as the app sends them, and a receipt without them', async () => {
    expect(await check({ ...valid, post_render_checks: POST_CHECKS })).toEqual([]);
    expect(await check({ ...valid, post_render_checks: { ok: true, failed: 0, checks: [] } })).toEqual([]);
    expect(await check(valid)).toEqual([]);
  });

  it('accepts 60 post-render checks', async () => {
    const checks = Array.from({ length: 60 }, (_, i) => ({ name: `check_${i}`, ok: true }));
    expect(await check({ ...valid, post_render_checks: { ok: true, failed: 0, checks } })).toEqual([]);
  });

  const checks = (over: Record<string, unknown>) => ({ ...POST_CHECKS, ...over });
  const oneCheck = (over: Record<string, unknown>) => checks({ checks: [{ name: 'audio_lag', ok: true, ...over }] });

  it.each([
    ['61 post-render checks', checks({ checks: Array.from({ length: 61 }, () => ({ name: 'sound_peak', ok: true })) })],
    ['a string value', oneCheck({ value: '142' })],
    ['an infinite value', oneCheck({ value: Infinity })],
    ['a NaN value', oneCheck({ value: NaN })],
    ['a check name over 64 characters', oneCheck({ name: 'a'.repeat(65) })],
    ['a check name that is text', oneCheck({ name: 'the sound is too loud' })],
    ['a ratio over 8 characters', oneCheck({ ratio: '123456789' })],
    ['a check without ok', checks({ checks: [{ name: 'audio_lag' }] })],
    ['a negative failed count', checks({ failed: -1 })],
    ['a failed count that is not an integer', checks({ failed: 1.5 })],
    ['no checks list', { ok: true, failed: 0 }],
    ['an unknown field in the summary', checks({ message: 'text' })],
    ['an unknown field in a check', oneCheck({ message: 'text' })],
  ])('rejects %s in post_render_checks', async (_name, post) => {
    expect((await check({ ...valid, post_render_checks: post })).length).toBeGreaterThan(0);
  });
});

describe('ai.video-editing: trace bundle', () => {
  // A few rows of an edit, across steps.
  const seeded = async () => {
    const h = build();
    await h.trace.record(EDIT, { step: 'create', kind: 'decision', payload: { decision: 'new_edit' } });
    await h.trace.record(EDIT, { step: 'structure', kind: 'input', payload: plannerInputTrace({ ...input }).payload });
    await h.trace.record(EDIT, { step: 'deliver', kind: 'output', ok: true, payload: { sha256: deliveredSha, delivered } });
    await h.service.renderReport(ORG, EDIT, report());
    return h;
  };

  it('answers the edit, its request, the steps by seq, the served body and the receipts', async () => {
    const h = await seeded();

    const bundle = await h.service.traceBundle(EDIT);

    expect(bundle.edit).toMatchObject({ id: EDIT, status: 'READY', level: 'heavy', sessionId: SESSION, language: 'eng', sourceSeconds: 40, cost: 3, error: null });
    expect(bundle.request).toEqual(input.request);
    expect(bundle.steps.map((s) => s.seq)).toEqual([1, 2, 3, 4]);
    expect(bundle.steps.map((s) => `${s.step}/${s.kind}`)).toEqual(['create/decision', 'structure/input', 'deliver/output', 'render_report/metric']);
    expect(bundle.delivered).toEqual(delivered);
    expect(bundle.receipts).toHaveLength(1);
    expect(bundle.receipts[0].payload).toMatchObject({ attempt_id: 'attempt-1' });
  });

  it('narrows the steps by step and kind, and keeps every receipt', async () => {
    const h = await seeded();

    expect((await h.service.traceBundle(EDIT, { step: 'structure' })).steps.map((s) => s.step)).toEqual(['structure']);
    expect((await h.service.traceBundle(EDIT, { kind: 'output' })).steps.map((s) => s.kind)).toEqual(['output']);
    expect((await h.service.traceBundle(EDIT, { step: 'create', kind: 'output' })).steps).toEqual([]);
    expect((await h.service.traceBundle(EDIT, { step: 'create' })).receipts).toHaveLength(1);
  });

  it('reads an edit of any workspace by id, and answers 404 for an id that does not exist', async () => {
    const h = await seeded();
    h.edits.edits[0].organizationId = OTHER_ORG;

    await expect(h.service.traceBundle(EDIT)).resolves.toMatchObject({ edit: { id: EDIT } });
    await expect(h.service.traceBundle('nope')).rejects.toMatchObject({ status: 404 });
  });

  it('gives the served body only in full mode: in meta mode its hash, size and counts', async () => {
    process.env.AI_EDIT_TRACE = 'meta';
    const h = await seeded();

    const bundle = await h.service.traceBundle(EDIT);

    expect(bundle.delivered).toEqual({
      sha256: deliveredSha,
      bytes: Buffer.byteLength(JSON.stringify(delivered)),
      status: 'READY',
      plan_items: plan.items.length,
      assets_count: 0,
    });
    expect(JSON.stringify(bundle)).not.toContain('Save');
    // the meta rows hold no word of the transcript
    const structure = bundle.steps.find((s) => s.step === 'structure')!;
    expect(JSON.stringify(structure.payload)).not.toContain(fixture.words[0].text + '"');
  });
});

describe('ai.video-editing: the admin route', () => {
  const bundle = { edit: { id: EDIT } };
  const controller = (traceBundle: jest.Mock) => new AdminAiEditsController({ traceBundle } as any);

  it('answers 404 to a user who is not a super admin, and never reads the edit', async () => {
    const traceBundle = jest.fn().mockResolvedValue(bundle);

    await expect(controller(traceBundle).trace({ isSuperAdmin: false } as any, EDIT)).rejects.toMatchObject({ status: 404 });
    await expect(controller(traceBundle).trace(undefined as any, EDIT)).rejects.toMatchObject({ status: 404 });

    expect(traceBundle).not.toHaveBeenCalled();
  });

  it('gives a super admin the bundle, with the step and kind filters', async () => {
    const traceBundle = jest.fn().mockResolvedValue(bundle);

    await expect(controller(traceBundle).trace({ isSuperAdmin: true } as any, EDIT, 'assemble', 'decision')).resolves.toBe(bundle);

    expect(traceBundle).toHaveBeenCalledWith(EDIT, { step: 'assemble', kind: 'decision' });
  });
});

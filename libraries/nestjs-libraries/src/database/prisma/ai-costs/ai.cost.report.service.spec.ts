// The numbers of the super admin's AI costs page, over a stand-in repository. One job is one row: a video edited twice
// is two runs, each with its own cost, and a row written before its model had a price is priced again when read.
import {
  AiCostReportService,
  costOfGroup,
  spread,
} from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.report.service';

const HAIKU = 'claude-haiku-5-5';

// One `groupBy` group of the ledger.
const g = (
  keys: Record<string, string | null>,
  model: string,
  sums: { cost?: number; input?: number; output?: number; audio?: number; calls?: number; priced?: boolean }
) => ({
  ...keys,
  model,
  priced: sums.priced ?? true,
  _count: { _all: sums.calls ?? 1 },
  _sum: {
    costMicroUsd: sums.cost ?? 0,
    inputTokens: sums.input ?? 0,
    outputTokens: sums.output ?? 0,
    cachedTokens: 0,
    audioSeconds: sums.audio ?? null,
  },
});

const at = new Date('2026-12-12T10:00:00Z');
const run = (id: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  userId: 'user-1',
  aiCaptionId: 'cap-1',
  status,
  createdAt: at,
  deletedAt: null,
  log: null,
  ...extra,
});
const caption = { id: 'cap-1', organizationId: 'org-1', userId: 'user-1', status: 'READY', createdAt: at, deletedAt: null };

// One video edited twice: run 1 failed after its effects step ($0.0424), run 2 finished ($0.0306); the caption job's
// own rows are Clef calls written before Clef had a price, and one transcription.
const runGroups = [
  g({ editId: 'run-1' }, HAIKU, { cost: 42_437, input: 9_752, output: 82_923, calls: 2 }),
  g({ editId: 'run-2' }, HAIKU, { cost: 30_620, input: 9_678, output: 59_303, calls: 2 }),
];
const captionGroups = [
  g({ captionId: 'cap-1' }, 'clef-omni', { input: 100_000, calls: 10, priced: false }),
  g({ captionId: 'cap-1' }, 'scribe_v2', { audio: 600, priced: false }),
];

const repository = (overrides: Record<string, any> = {}) => ({
  runIds: jest.fn().mockResolvedValue([
    { id: 'run-1', status: 'FAILED' },
    { id: 'run-2', status: 'READY' },
  ]),
  captionIds: jest.fn().mockResolvedValue([{ id: 'cap-1', status: 'READY' }]),
  byArea: jest.fn().mockResolvedValue([
    g({ area: 'video_edit' }, HAIKU, { cost: 73_057, calls: 4 }),
    g({ area: 'captions' }, 'clef-omni', { input: 100_000, calls: 10, priced: false }),
    g({ area: 'other' }, 'unknown-model', { input: 10, calls: 3, priced: false }),
  ]),
  jobsOfRows: jest.fn().mockResolvedValue([
    ...runGroups,
    g({ editId: null, captionId: 'cap-gone' }, HAIKU, { cost: 5_000 }),
  ]),
  byUser: jest.fn().mockResolvedValue([
    g({ userId: 'user-1', organizationId: 'org-1' }, HAIKU, { cost: 73_057, calls: 4 }),
  ]),
  runsPerUser: jest.fn().mockResolvedValue([{ userId: 'user-1', _count: { _all: 2 } }]),
  costOfRuns: jest.fn().mockResolvedValue(runGroups),
  costOfCaptions: jest.fn().mockResolvedValue(captionGroups),
  runsByIds: jest.fn().mockResolvedValue([run('run-1', 'FAILED'), run('run-2', 'READY')]),
  captionsByIds: jest.fn().mockResolvedValue([caption]),
  runsPage: jest.fn().mockResolvedValue([
    run('run-2', 'READY'),
    run('run-1', 'FAILED', { log: { failure: { step: 'effects' } } }),
  ]),
  run: jest.fn().mockResolvedValue(run('run-2', 'READY')),
  caption: jest.fn().mockResolvedValue(caption),
  runsOfCaption: jest.fn().mockResolvedValue([
    run('run-2', 'READY'),
    run('run-1', 'FAILED', { log: { failure: { step: 'effects' } } }),
  ]),
  stepsOfRuns: jest.fn().mockResolvedValue([
    { ...g({ editId: 'run-1' }, HAIKU, { cost: 42_437, calls: 2 }), area: 'video_edit', step: 'effects' },
    { ...g({ editId: 'run-2' }, HAIKU, { cost: 30_620, calls: 2 }), area: 'video_edit', step: 'effects' },
  ]),
  stepsOfCaption: jest.fn().mockResolvedValue(
    captionGroups.map((c, i) => ({ ...c, area: 'captions', step: i ? 'transcribe' : 'post_text' }))
  ),
  users: jest.fn().mockResolvedValue([{ id: 'user-1', name: 'Ana', email: 'ana@example.com' }]),
  organizations: jest.fn().mockResolvedValue([{ id: 'org-1', name: 'Bakery' }]),
  ...overrides,
});

const filter = { from: new Date('2026-12-01T00:00:00Z'), to: new Date('2026-12-13T00:00:00Z') };

describe('AI costs page', () => {
  it('prices an unpriced Clef or Scribe row from the price list as it is now', () => {
    // Clef Omni: $0.150 per 1M input tokens, no output charge
    expect(costOfGroup(g({}, 'clef-omni', { input: 157_190, output: 5_000, priced: false }))).toMatchObject({
      costMicroUsd: 23_579,
      unpricedCalls: 0,
    });
    // Scribe v2: $0.20 per hour of audio, so 10 minutes is $0.0333
    expect(costOfGroup(g({}, 'scribe_v2', { audio: 600, priced: false }))).toMatchObject({
      costMicroUsd: 33_333,
      unpricedCalls: 0,
    });
    // Muse Spark 1.3 written before it had a price is re-priced on read
    expect(costOfGroup(g({}, 'muse-spark-1.3', { input: 10_000, output: 1_000, priced: false }))).toMatchObject({
      costMicroUsd: 16_750,
      unpricedCalls: 0,
    });
    // a row priced when it was written keeps its cost
    expect(costOfGroup(g({}, HAIKU, { cost: 42_437, input: 9_752, output: 82_923 })).costMicroUsd).toBe(42_437);
    // a model still missing from the list counts as unpriced calls
    expect(costOfGroup(g({}, 'clef-windows', { input: 10, calls: 3, priced: false }))).toMatchObject({
      costMicroUsd: 0,
      unpricedCalls: 3,
    });
  });

  it('counts a finished run and a failed run apart, and the caption job on its own', async () => {
    const service = new AiCostReportService(repository() as any);
    const summary = await service.summary(filter);
    expect(summary.runs).toMatchObject({ started: 2, finished: 1, failed: 1, running: 0 });
    // the cost of one finished run is run 2 alone, not the total of both
    expect(summary.runs.perFinished.averageMicroUsd).toBe(30_620);
    expect(summary.runs.failedMicroUsd).toBe(42_437);
    expect(summary.runs.totalMicroUsd).toBe(73_057);
    // the caption job: 100,000 Clef Omni tokens ($0.015) and 10 minutes of Scribe ($0.0333)
    expect(summary.captions.totalMicroUsd).toBe(15_000 + 33_333);
    // the rows of a caption job that is gone (deleted with its account)
    expect(summary.deletedAccountsMicroUsd).toBe(5_000);
    // the model with no price yet makes the total incomplete and names the area and model
    expect(summary.total.unpricedCalls).toBe(3);
    expect(summary.unpricedModels).toEqual([{ area: 'other', model: 'unknown-model', calls: 3 }]);
    expect(summary.notTied.map((a) => a.area)).toEqual(['other']);
    expect(summary.users[0]).toMatchObject({ userEmail: 'ana@example.com', organizationName: 'Bakery', runs: 2 });
  });

  it('lists a video edited twice as two runs, each with its own cost', async () => {
    const service = new AiCostReportService(repository() as any);
    const page = await service.jobs({ ...filter, kind: 'runs' });
    expect(page.nextCursor).toBeNull();
    expect(page.rows.map((r) => [r.id, r.status, r.costMicroUsd, r.failedStep])).toEqual([
      ['run-2', 'READY', 30_620, null],
      ['run-1', 'FAILED', 42_437, 'effects'],
    ]);
    expect(page.rows.every((r) => r.videoId === 'cap-1')).toBe(true);
  });

  it('opens a video with each run as its own section and the caption job apart', async () => {
    const service = new AiCostReportService(repository() as any);
    const video = await service.video('run-2');
    expect(video.runs.map((r) => [r.id, r.costMicroUsd])).toEqual([
      ['run-2', 30_620],
      ['run-1', 42_437],
    ]);
    expect(video.caption?.costMicroUsd).toBe(48_333);
    expect(video.costMicroUsd).toBe(30_620 + 42_437 + 48_333);
    expect(video.userEmail).toBe('ana@example.com');
  });

  it('spreads the amounts', () => {
    expect(spread([])).toEqual({ averageMicroUsd: 0, medianMicroUsd: 0, highestMicroUsd: 0 });
    expect(spread([1, 3, 8])).toEqual({ averageMicroUsd: 4, medianMicroUsd: 3, highestMicroUsd: 8 });
  });
});

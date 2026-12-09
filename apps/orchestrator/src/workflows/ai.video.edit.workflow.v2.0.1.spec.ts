// AI video editing, flow v2: aiVideoEditWorkflowV201 runs the steps in the guide's order per level, waits for the phone's signals, retries a
// failed call 3 times, and fails the edit with a refund when a step fails, the phone stops it or the phone does not answer in time.
//
// Runs the built workflow (pnpm run build:orchestrator) on a real Temporal server with stand-in activities that record their calls.
// The workflow waits for the phone for minutes, so the failure tests run a bundle of the same workflow whose clock constants are
// scaled down (ten milliseconds per second); the order tests run it as built. The workflow's task queue is replaced by the test's. Run
// from the repo root:
//   TEST_TEMPORAL_ADDRESS=127.0.1.1:7233 npx jest -c libraries/nestjs-libraries/jest.config.cjs \
//     ai.video.edit.workflow.v2.0.1 --roots '<rootDir>/apps/orchestrator/src'
import { ApplicationFailure } from '@temporalio/common';
import { Client, Connection } from '@temporalio/client';
import { DefaultLogger, NativeConnection, Runtime, Worker, bundleWorkflowCode } from '@temporalio/worker';
import { randomUUID } from 'crypto';
import { existsSync } from 'fs';
import { resolve } from 'path';

const address = process.env.TEST_TEMPORAL_ADDRESS;
const describeRun = address ? describe : describe.skip;

jest.setTimeout(120000);

// The workflow as the orchestrator bundles it in production.
const workflowsPath = resolve(__dirname, '../../dist/apps/orchestrator/src/workflows/ai.video.edit.workflow.v2.0.1.js');

type Handler = (args: any) => unknown;

// A step of the order: one activity, or a group of activities that run side by side (any order inside the group).
type Step = string | string[];

describeRun('aiVideoEditWorkflowV201 (Temporal)', () => {
  let client: Client;
  let connection: Connection;
  let nativeConnection: NativeConnection;
  let normal: { worker: Worker; done: Promise<void> };
  let fast: { worker: Worker; done: Promise<void> };
  const normalQueue = 'ai-edit-v2-' + randomUUID();
  const fastQueue = 'ai-edit-v2-fast-' + randomUUID();
  const started: string[] = [];

  // What each stand-in activity was called with, by edit id, in order; and what a test makes one do instead of the default.
  const log = new Map<string, { name: string; args: any }[]>();
  const behaviours = new Map<string, Record<string, Handler>>();

  // What each step answers by default: a transcript with speech, a B-roll task, two rounds of picture tasks, music openings to check, go.
  const defaults: Record<string, Handler> = {
    transcribeEditV2: () => ({ noSpeech: false }),
    // one clip: the first call asks for it, the call that settles its answer has no choice left
    planBrollV2: ({ answeredTaskId }) => ({ ask: answeredTaskId ? null : { kind: 'cut_broll', items: [{ chunk: 'c1' }] } }),
    planPicturesV2: ({ round }) =>
      round === 0
        ? { ask: { kind: 'check_icons', items: [] } }
        : round === 1
          ? { ask: { kind: 'measure_pictures', items: [] } }
          : { ask: null },
    soundCallsV2: () => ({ ask: { kind: 'measure_openings', items: [] } }),
    gateResultV2: () => ({ go: true }),
  };

  const ACTIVITIES = [
    'transcribeEditV2',
    'markStageV2',
    'askPhoneV2',
    'clefProfileV2',
    'planPrepareV2',
    'planTextV2',
    'planEffectsV2',
    'planBrollCallV2',
    'planBrollV2',
    'planVariationV2',
    'planPicturesV2',
    'planBuildV2',
    'checkGatesV2',
    'answerPlanV2',
    'gateResultV2',
    'soundCallsV2',
    'soundAnswerV2',
    'finishEditV2',
    'failEditV2',
  ];

  // The stand-in activities: each records its call under the edit id and answers as the test says, else as `defaults`.
  const activities = Object.fromEntries(
    ACTIVITIES.map((name) => [
      name,
      async (args: { editId: string }) => {
        log.set(args.editId, [...(log.get(args.editId) ?? []), { name, args }]);
        return (behaviours.get(args.editId)?.[name] ?? defaults[name])?.(args);
      },
    ])
  );

  const startWorker = async (queue: string, code: string) => {
    const worker = await Worker.create({
      connection: nativeConnection,
      taskQueue: queue,
      workflowBundle: { code },
      activities,
      shutdownGraceTime: '100 ms',
    });
    return { worker, done: worker.run() };
  };

  beforeAll(async () => {
    if (!existsSync(workflowsPath)) {
      throw new Error(`Build the orchestrator first (pnpm run build:orchestrator): ${workflowsPath} is missing`);
    }
    Runtime.install({ logger: new DefaultLogger('WARN') });
    connection = await Connection.connect({ address });
    client = new Client({ connection });
    nativeConnection = await NativeConnection.connect({ address });

    const { code } = await bundleWorkflowCode({ workflowsPath });
    // the steps go to the test's queue, not to the orchestrator's
    const onQueue = (queue: string, text: string) => text.replace(/taskQueue: ['"]main['"]/g, `taskQueue: '${queue}'`);
    const built = onQueue(normalQueue, code);
    expect(built).not.toBe(code);
    // ten milliseconds per second: 15 minutes of waiting for the phone are 9 s, a retry's 30 s are 300 ms
    const scaled = onQueue(fastQueue, code).replace(/const SECOND = 1000;/, 'const SECOND = 10;');
    expect(scaled).not.toBe(onQueue(fastQueue, code));
    normal = await startWorker(normalQueue, built);
    fast = await startWorker(fastQueue, scaled);
  });

  afterAll(async () => {
    for (const workflowId of started) {
      await client.workflow
        .getHandle(workflowId)
        .terminate('test over')
        .catch(() => undefined);
    }
    normal?.worker.shutdown();
    fast?.worker.shutdown();
    await normal?.done;
    await fast?.done;
    await nativeConnection?.close();
    await connection?.close();
  });

  // Starts an edit of a level; `signals` are sent at once (the workflow keeps what it is signalled before it waits for it).
  const run = async (
    level: string,
    options: { queue?: string; switches?: Record<string, boolean>; signals?: [string, string][]; behave?: Record<string, Handler> } = {}
  ) => {
    const editId = 'edit-' + randomUUID();
    if (options.behave) {
      behaviours.set(editId, options.behave);
    }
    const workflowId = 'ai_video_edit_' + editId;
    const handle = await client.workflow.start('aiVideoEditWorkflowV201', {
      taskQueue: options.queue ?? normalQueue,
      workflowId,
      args: [{ editId, level, switches: options.switches }],
    });
    started.push(workflowId);
    for (const [stage, taskId] of options.signals ?? []) {
      await signal(handle, stage, taskId);
    }
    return { editId, handle };
  };

  const signal = (handle: { signal: (name: string, arg: unknown) => Promise<void> }, stage: string, taskId: string) =>
    handle.signal('aiEditStage', { stage, taskId });

  const calls = (editId: string) => log.get(editId) ?? [];
  const names = (editId: string) => calls(editId).map((c) => c.name).filter((name) => name !== 'markStageV2');
  const called = (editId: string, name: string) => calls(editId).some((c) => c.name === name);

  // Polls until check passes or `seconds` have gone.
  const eventually = async (check: () => boolean, seconds = 30) => {
    for (let i = 0; i < seconds * 10; i++) {
      if (check()) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };

  // The recorded calls against the expected order; a group is steps that run side by side, so its order is not asserted.
  const expectOrder = (actual: string[], expected: Step[]) => {
    const flat: string[] = [];
    let at = 0;
    for (const step of expected) {
      const size = Array.isArray(step) ? step.length : 1;
      const got = actual.slice(at, at + size);
      flat.push(...(Array.isArray(step) ? [...got].sort() : got));
      at += size;
    }
    expect(flat).toEqual(expected.flatMap((step) => (Array.isArray(step) ? [...step].sort() : [step])));
    expect(actual).toHaveLength(at);
  };

  const done = async (editId: string, handle: { result: () => Promise<unknown> }) => {
    await handle.result();
    return calls(editId);
  };

  // Every hand-over of an edit that goes through to the end, by task id (the workflow numbers its tasks task-1, task-2, ...).
  const through = (tasks: [string, string][]): [string, string][] => [
    ['clef-windows', 'clef-1'],
    ['plan-request', ''],
    ...tasks,
    ['gate-results', ''],
    ['sound-request', ''],
    ['render-report', 'attempt-1'],
  ];

  it('Basic: no Clef, no B-roll, no pictures; text, effects, variation, build, gates, then the gate result, the sound and the credits', async () => {
    const { editId, handle } = await run('basic', { signals: through([['music-openings', 'task-1']]) });

    await done(editId, handle);

    expectOrder(names(editId), [
      'transcribeEditV2',
      'planPrepareV2',
      ['planTextV2', 'planEffectsV2'],
      'planVariationV2',
      'planBuildV2',
      'checkGatesV2',
      'answerPlanV2',
      'gateResultV2',
      'soundCallsV2',
      'askPhoneV2',
      'soundAnswerV2',
      'finishEditV2',
    ]);
    expect(calls(editId).find((c) => c.name === 'finishEditV2')!.args).toEqual({ editId, reported: true });
  });

  it('Standard: Clef beside the phone, the pictures with their checks and measures, no B-roll', async () => {
    const { editId, handle } = await run('standard', {
      signals: through([
        ['icon-checks', 'task-1'],
        ['picture-measures', 'task-2'],
        ['music-openings', 'task-3'],
      ]),
    });

    await done(editId, handle);

    expectOrder(names(editId), [
      'transcribeEditV2',
      'clefProfileV2',
      'planPrepareV2',
      ['planTextV2', 'planEffectsV2'],
      ['planVariationV2', 'planPicturesV2'],
      'askPhoneV2',
      'planPicturesV2',
      'askPhoneV2',
      'planPicturesV2',
      'planBuildV2',
      'checkGatesV2',
      'answerPlanV2',
      'gateResultV2',
      'soundCallsV2',
      'askPhoneV2',
      'soundAnswerV2',
      'finishEditV2',
    ]);
    expect(called(editId, 'planBrollV2')).toBe(false);
    // the phone was asked for the tasks in order, one id each
    expect(calls(editId).filter((c) => c.name === 'askPhoneV2').map((c) => [c.args.taskId, c.args.kind])).toEqual([
      ['task-1', 'check_icons'],
      ['task-2', 'measure_pictures'],
      ['task-3', 'measure_openings'],
    ]);
  });

  it('Standard: the round after the variation runs even when round 0 asked nothing (no static icon to check), then the measures', async () => {
    const { editId, handle } = await run('standard', {
      signals: through([
        ['picture-measures', 'task-1'],
        ['music-openings', 'task-2'],
      ]),
      behave: { planPicturesV2: ({ round }) => ({ ask: round === 1 ? { kind: 'measure_pictures', items: [] } : null }) },
    });

    await done(editId, handle);

    expect(calls(editId).filter((c) => c.name === 'planPicturesV2').map((c) => [c.args.round, c.args.answeredTaskId])).toEqual([
      [0, undefined],
      [1, undefined],
      [2, 'task-1'],
    ]);
    expect(calls(editId).filter((c) => c.name === 'askPhoneV2').map((c) => [c.args.taskId, c.args.kind])).toEqual([
      ['task-1', 'measure_pictures'],
      ['task-2', 'measure_openings'],
    ]);
  });

  it('Standard: no measures to ask ends the pictures after one round past the variation', async () => {
    const { editId, handle } = await run('standard', {
      signals: through([['music-openings', 'task-1']]),
      behave: { planPicturesV2: () => ({ ask: null }) },
    });

    await done(editId, handle);

    expect(calls(editId).filter((c) => c.name === 'planPicturesV2').map((c) => c.args.round)).toEqual([0, 1]);
  });

  it('Heavy: the B-roll call beside text and effects, the clip task goes out first, the variation and the first pictures run while the phone cuts it, then everything else', async () => {
    const { editId, handle } = await run('heavy', {
      signals: through([
        ['broll-results', 'task-1'],
        ['icon-checks', 'task-2'],
        ['picture-measures', 'task-3'],
        ['music-openings', 'task-4'],
      ]),
    });

    await done(editId, handle);

    expectOrder(names(editId), [
      'transcribeEditV2',
      'clefProfileV2',
      'planPrepareV2',
      ['planTextV2', 'planEffectsV2', 'planBrollCallV2'],
      'planBrollV2',
      // the last one settles the phone's answer to the clip
      ['planVariationV2', 'planPicturesV2', 'askPhoneV2', 'planBrollV2'],
      'askPhoneV2',
      'planPicturesV2',
      'askPhoneV2',
      'planPicturesV2',
      'planBuildV2',
      'checkGatesV2',
      'answerPlanV2',
      'gateResultV2',
      'soundCallsV2',
      'askPhoneV2',
      'soundAnswerV2',
      'finishEditV2',
    ]);
    expect(calls(editId).filter((c) => c.name === 'askPhoneV2').map((c) => c.args.kind)).toEqual([
      'cut_broll',
      'check_icons',
      'measure_pictures',
      'measure_openings',
    ]);
  });

  it('Heavy: one round trip per clip (Q11 a): each answer is settled before the next clip is picked, and the pictures wait for the last clip', async () => {
    const { editId, handle } = await run('heavy', {
      behave: {
        planBrollV2: ({ answeredTaskId }) => ({
          ask: answeredTaskId === 'task-2' ? null : { kind: 'cut_broll', items: [{ chunk: answeredTaskId ? 'c2' : 'c1' }] },
        }),
      },
      signals: through([
        ['broll-results', 'task-1'],
        ['broll-results', 'task-2'],
        ['icon-checks', 'task-3'],
        ['picture-measures', 'task-4'],
        ['music-openings', 'task-5'],
      ]),
    });

    await done(editId, handle);

    expect(calls(editId).filter((c) => c.name === 'planBrollV2').map((c) => c.args)).toEqual([
      { editId },
      { editId, answeredTaskId: 'task-1' },
      { editId, answeredTaskId: 'task-2' },
    ]);
    expect(calls(editId).filter((c) => c.name === 'askPhoneV2').map((c) => [c.args.taskId, c.args.kind, c.args.items])).toEqual([
      ['task-1', 'cut_broll', [{ chunk: 'c1' }]],
      ['task-2', 'cut_broll', [{ chunk: 'c2' }]],
      ['task-3', 'check_icons', []],
      ['task-4', 'measure_pictures', []],
      ['task-5', 'measure_openings', []],
    ]);
    // the later pictures round starts only after the last clip was settled
    const order = names(editId);
    expect(order.lastIndexOf('planBrollV2')).toBeLessThan(order.indexOf('planPicturesV2', order.indexOf('planPicturesV2') + 1));
  });

  it('a B-roll call that chose no clip asks the phone for nothing, and the edit goes on', async () => {
    const { editId, handle } = await run('heavy', {
      behave: { planBrollV2: () => ({ ask: null }) },
      signals: through([
        ['icon-checks', 'task-1'],
        ['picture-measures', 'task-2'],
        ['music-openings', 'task-3'],
      ]),
    });

    await done(editId, handle);

    expect(calls(editId).filter((c) => c.name === 'askPhoneV2').map((c) => c.args.kind)).toEqual([
      'check_icons',
      'measure_pictures',
      'measure_openings',
    ]);
    expect(called(editId, 'finishEditV2')).toBe(true);
  });

  it('a switch that is off removes its part: no Clef and no pictures at Standard', async () => {
    const { editId, handle } = await run('standard', {
      switches: { clef_profile: false, pictures: false },
      signals: through([['music-openings', 'task-1']]),
    });

    await done(editId, handle);

    expect(called(editId, 'clefProfileV2')).toBe(false);
    expect(called(editId, 'planPicturesV2')).toBe(false);
    expect(called(editId, 'finishEditV2')).toBe(true);
  });

  it('a recording without speech ends the workflow at once: the step closed and refunded it', async () => {
    const { editId, handle } = await run('basic', { behave: { transcribeEditV2: () => ({ noSpeech: true }) } });

    await handle.result();

    expect(names(editId)).toEqual(['transcribeEditV2']);
  });

  it('a phone signal resumes the wait it is for and no other', async () => {
    const { editId, handle } = await run('basic');
    expect(await eventually(() => called(editId, 'transcribeEditV2'))).toBe(true);

    // a hand-over of a later stage does not move the plan request wait
    await signal(handle, 'sound-request', '');
    await new Promise((r) => setTimeout(r, 500));
    expect(called(editId, 'planPrepareV2')).toBe(false);

    await signal(handle, 'plan-request', 'req-1');
    expect(await eventually(() => called(editId, 'planPrepareV2'))).toBe(true);
    expect(calls(editId).find((c) => c.name === 'planPrepareV2')!.args).toEqual({ editId, taskId: 'req-1' });
    // and it now waits for the gate result: nothing after it ran
    expect(await eventually(() => called(editId, 'answerPlanV2'))).toBe(true);
    await new Promise((r) => setTimeout(r, 500));
    expect(called(editId, 'gateResultV2')).toBe(false);

    await signal(handle, 'gate-results', '');
    expect(await eventually(() => called(editId, 'gateResultV2'))).toBe(true);
  });

  it('a task answer of another task id does not resume the wait for this task', async () => {
    const { editId, handle } = await run('standard', {
      signals: [
        ['plan-request', ''],
        ['icon-checks', 'task-9'],
      ],
    });

    expect(await eventually(() => calls(editId).filter((c) => c.name === 'askPhoneV2').length === 1)).toBe(true);
    await new Promise((r) => setTimeout(r, 500));
    expect(calls(editId).filter((c) => c.name === 'planPicturesV2')).toHaveLength(1);

    await signal(handle, 'icon-checks', 'task-1');
    expect(await eventually(() => calls(editId).filter((c) => c.name === 'planPicturesV2').length === 2)).toBe(true);
  });

  it('a step that keeps failing is tried 3 times, then the edit fails with a refund and the later steps never run', async () => {
    const { editId, handle } = await run('basic', {
      queue: fastQueue,
      behave: {
        planTextV2: () => {
          throw new Error('provider down');
        },
      },
      signals: [['plan-request', '']],
    });

    await handle.result();

    expect(calls(editId).filter((c) => c.name === 'planTextV2')).toHaveLength(3);
    expect(called(editId, 'planVariationV2')).toBe(false);
    expect(called(editId, 'finishEditV2')).toBe(false);
    expect(calls(editId).find((c) => c.name === 'failEditV2')!.args).toMatchObject({ editId, code: 'stage_failed', stage: 'plan' });
  });

  it('a step that fails for good is not retried', async () => {
    const { editId, handle } = await run('basic', {
      queue: fastQueue,
      behave: {
        checkGatesV2: () => {
          throw ApplicationFailure.nonRetryable('a gate failed', 'ai_edit_gate_failed');
        },
      },
      signals: [['plan-request', '']],
    });

    await handle.result();

    expect(calls(editId).filter((c) => c.name === 'checkGatesV2')).toHaveLength(1);
    expect(called(editId, 'answerPlanV2')).toBe(false);
    expect(calls(editId).find((c) => c.name === 'failEditV2')!.args).toMatchObject({ code: 'gate_failed', stage: 'build' });
  });

  it('a phone that does not send the plan request in time fails the edit with a refund', async () => {
    const { editId, handle } = await run('basic', { queue: fastQueue });

    await handle.result();

    expect(called(editId, 'planPrepareV2')).toBe(false);
    expect(calls(editId).find((c) => c.name === 'failEditV2')!.args).toMatchObject({ editId, code: 'phone_timeout', stage: 'plan' });
  });

  it('a phone that does not answer a task in time fails the edit with a refund', async () => {
    const { editId, handle } = await run('standard', { queue: fastQueue, signals: [['plan-request', '']] });

    await handle.result();

    expect(calls(editId).find((c) => c.name === 'failEditV2')!.args).toMatchObject({ code: 'phone_timeout' });
    expect(called(editId, 'planBuildV2')).toBe(false);
  });

  it('a gate result of stop fails the edit with a refund and the sound never runs', async () => {
    const { editId, handle } = await run('basic', {
      behave: { gateResultV2: () => ({ go: false }) },
      signals: [
        ['plan-request', ''],
        ['gate-results', ''],
      ],
    });

    await handle.result();

    expect(called(editId, 'soundCallsV2')).toBe(false);
    expect(calls(editId).find((c) => c.name === 'failEditV2')!.args).toMatchObject({
      code: 'gate_stopped',
      stage: 'render',
      error: 'This edit did not pass its quality check, so it was stopped before rendering. Its videos are given back.',
    });
  });

  it('a render report that never comes still settles the credits: everything was delivered', async () => {
    const { editId, handle } = await run('basic', {
      queue: fastQueue,
      signals: [
        ['plan-request', ''],
        ['gate-results', ''],
        ['sound-request', ''],
        ['music-openings', 'task-1'],
      ],
    });

    await handle.result();

    expect(calls(editId).find((c) => c.name === 'finishEditV2')!.args).toEqual({ editId, reported: false });
    expect(called(editId, 'failEditV2')).toBe(false);
  });
});

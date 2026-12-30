// Unit tests for aiVideoEditWorkflowV202 with @temporalio/workflow mocked so topology,
// concurrency, retry config, non-fatal Ember failures, and cancellation propagation run
// without requiring a live Temporal server.
type ActivityCall = { name: string; args: any; phase: 'start' | 'end' };

interface Deferred<T = unknown> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

const createDeferred = <T = unknown>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (turns = 10) => {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
};

const mockProxyCalls: Array<{ options: any; methods: string[] }> = [];
const mockEvents: ActivityCall[] = [];
const mockHandlers: Record<string, (args: any) => unknown> = {};
const mockCancellations = new Set<unknown>();
let mockSignalHandler: ((signal: any) => void) | undefined;
let mockConditionWaiters: Array<{ predicate: () => boolean; resolve: (ok: boolean) => void }> = [];
let mockNonCancellableCalls = 0;

class MockApplicationFailure extends Error {
  constructor(message: string, public type?: string) {
    super(message);
  }
  static nonRetryable(message: string, type?: string) {
    return new MockApplicationFailure(message, type);
  }
}

class MockActivityFailure extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
  }
}

const mockInvoke = async (name: string, args: any) => {
  mockEvents.push({ name, args, phase: 'start' });
  try {
    const handler = mockHandlers[name];
    const result = handler ? await handler(args) : undefined;
    mockEvents.push({ name, args, phase: 'end' });
    return result;
  } catch (err) {
    mockEvents.push({ name, args, phase: 'end' });
    throw err;
  }
};

jest.mock('@temporalio/workflow', () => ({
  ActivityFailure: MockActivityFailure,
  ApplicationFailure: MockApplicationFailure,
  CancellationScope: {
    nonCancellable: async <T>(fn: () => Promise<T>) => {
      mockNonCancellableCalls++;
      return fn();
    },
  },
  condition: async (predicate: () => boolean) => {
    if (predicate()) {
      return true;
    }
    return new Promise<boolean>((resolve) => {
      mockConditionWaiters.push({ predicate, resolve });
    });
  },
  defineSignal: (name: string) => name,
  isCancellation: (err: unknown) => mockCancellations.has(err),
  setHandler: (_signal: unknown, handler: (signal: any) => void) => {
    mockSignalHandler = handler;
  },
  proxyActivities: (options: any) => {
    const entry = { options, methods: [] as string[] };
    mockProxyCalls.push(entry);
    return new Proxy(
      {},
      {
        get: (_target, prop) => {
          const name = String(prop);
          entry.methods.push(name);
          return (args: any) => mockInvoke(name, args);
        },
      }
    );
  },
}));

import { aiVideoEditWorkflowV202 } from './ai.video.edit.workflow.v2.0.2';

const sendSignal = (stage: string, taskId: string) => {
  mockSignalHandler?.({ stage, taskId });
  const stillWaiting: typeof mockConditionWaiters = [];
  for (const waiter of mockConditionWaiters) {
    if (waiter.predicate()) {
      waiter.resolve(true);
    } else {
      stillWaiting.push(waiter);
    }
  }
  mockConditionWaiters = stillWaiting;
};

const startsOf = (name: string) => mockEvents.filter((e) => e.name === name && e.phase === 'start');
const endsOf = (name: string) => mockEvents.filter((e) => e.name === name && e.phase === 'end');
const startIndex = (name: string, occurrence = 0) =>
  mockEvents.reduce<number[]>((acc, e, i) => (e.name === name && e.phase === 'start' ? [...acc, i] : acc), [])[occurrence];
const endIndex = (name: string, occurrence = 0) =>
  mockEvents.reduce<number[]>((acc, e, i) => (e.name === name && e.phase === 'end' ? [...acc, i] : acc), [])[occurrence];

const defaultHandlers = (): Record<string, (args: any) => unknown> => ({
  transcribeEditV2: () => ({ noSpeech: false }),
  planBrollV2: ({ answeredTaskId }) => ({ ask: answeredTaskId ? null : { kind: 'cut_broll', items: [{ chunk: 'c1' }] } }),
  planPicturesV2: ({ round }) =>
    round === 0
      ? { ask: { kind: 'check_icons', items: [] } }
      : round === 1
        ? { ask: { kind: 'measure_pictures', items: [] } }
        : { ask: null },
  gateResultV2: () => ({ go: true }),
  soundCallsV2: () => ({ ask: { kind: 'measure_openings', items: [] } }),
});

describe('aiVideoEditWorkflowV202', () => {
  beforeEach(() => {
    mockEvents.length = 0;
    mockCancellations.clear();
    mockSignalHandler = undefined;
    mockConditionWaiters = [];
    mockNonCancellableCalls = 0;
    for (const key of Object.keys(mockHandlers)) {
      delete mockHandlers[key];
    }
    Object.assign(mockHandlers, defaultHandlers());
  });

  it('configures a dedicated proxyActivities for planHtmlAnimationsV2 with 4m timeout and maximumAttempts: 1', () => {
    const htmlAnimProxy = mockProxyCalls.find((call) => call.methods.includes('planHtmlAnimationsV2'));
    expect(htmlAnimProxy).toBeDefined();
    expect(htmlAnimProxy!.methods).toEqual(['planHtmlAnimationsV2']);
    expect(htmlAnimProxy!.options).toMatchObject({
      startToCloseTimeout: 4 * 60 * 1000,
      taskQueue: 'main',
      retry: { maximumAttempts: 1 },
    });
  });

  it('awaits Step 4a (planTextV2 + planEffectsV2) before starting Step 4b, runs HTML animations concurrently with B-roll/variation/pictures, and awaits it before planBuildV2', async () => {
    const textGate = createDeferred<void>();
    const effectsGate = createDeferred<void>();
    const brollCallGate = createDeferred<void>();
    const htmlAnimGate = createDeferred<void>();
    const variationGate = createDeferred<void>();
    const pictures0Gate = createDeferred<{ ask: { kind: string; items: unknown[] } | null }>();

    mockHandlers.planTextV2 = () => textGate.promise;
    mockHandlers.planEffectsV2 = () => effectsGate.promise;
    mockHandlers.planBrollCallV2 = () => brollCallGate.promise;
    mockHandlers.planHtmlAnimationsV2 = () => htmlAnimGate.promise;
    mockHandlers.planVariationV2 = () => variationGate.promise;
    mockHandlers.planPicturesV2 = ({ round }) =>
      round === 0
        ? pictures0Gate.promise
        : round === 1
          ? { ask: { kind: 'measure_pictures', items: [] } }
          : { ask: null };

    const run = aiVideoEditWorkflowV202({ editId: 'edit-1', level: 'heavy' });
    await flushMicrotasks();

    sendSignal('clef-windows', 'clef-1');
    sendSignal('plan-request', 'req-1');
    await flushMicrotasks();

    // Both Step 4a activities have started; neither has finished yet.
    expect(startsOf('planTextV2')).toHaveLength(1);
    expect(startsOf('planEffectsV2')).toHaveLength(1);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(0);
    expect(startsOf('planBrollCallV2')).toHaveLength(0);
    expect(startsOf('planVariationV2')).toHaveLength(0);
    expect(startsOf('planPicturesV2')).toHaveLength(0);

    // Finishing only planTextV2 must NOT release Step 4b.
    textGate.resolve(undefined);
    await flushMicrotasks();
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(0);
    expect(startsOf('planBrollCallV2')).toHaveLength(0);
    expect(startsOf('planVariationV2')).toHaveLength(0);
    expect(startsOf('planPicturesV2')).toHaveLength(0);

    // Finishing planEffectsV2 releases all Step 4b branches concurrently.
    effectsGate.resolve(undefined);
    await flushMicrotasks();
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(startsOf('planBrollCallV2')).toHaveLength(1);
    expect(startsOf('planVariationV2')).toHaveLength(1);
    expect(startsOf('planPicturesV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(0);

    // Resolve B-roll, variation, pictures round 0, and drive phone loops while HTML animations remain pending.
    brollCallGate.resolve(undefined);
    variationGate.resolve(undefined);
    pictures0Gate.resolve({ ask: { kind: 'check_icons', items: [] } });
    await flushMicrotasks(20);

    // B-roll opens task-1 (cut_broll) first; pictures phone loop must wait until cut_broll completes.
    expect(startsOf('askPhoneV2').map((c) => [c.args.taskId, c.args.kind])).toEqual([['task-1', 'cut_broll']]);
    sendSignal('broll-results', 'task-1');
    await flushMicrotasks(20);

    expect(startsOf('askPhoneV2').map((c) => [c.args.taskId, c.args.kind])).toEqual([
      ['task-1', 'cut_broll'],
      ['task-2', 'check_icons'],
    ]);
    sendSignal('icon-checks', 'task-2');
    await flushMicrotasks(20);

    expect(startsOf('askPhoneV2').map((c) => [c.args.taskId, c.args.kind])).toEqual([
      ['task-1', 'cut_broll'],
      ['task-2', 'check_icons'],
      ['task-3', 'measure_pictures'],
    ]);
    sendSignal('picture-measures', 'task-3');
    await flushMicrotasks(20);

    // All of Step 4b -> 7 finished, yet planBuildV2 MUST still wait for planHtmlAnimationsV2.
    expect(endsOf('planPicturesV2')).toHaveLength(3);
    expect(endsOf('planHtmlAnimationsV2')).toHaveLength(0);
    expect(startsOf('planBuildV2')).toHaveLength(0);

    // Completing HTML animations unlocks Step 8 through finishEditV2.
    htmlAnimGate.resolve(undefined);
    await flushMicrotasks(20);

    expect(startsOf('planBuildV2')).toHaveLength(1);
    sendSignal('gate-results', 'gate-1');
    await flushMicrotasks(20);
    sendSignal('sound-request', 'sound-1');
    await flushMicrotasks(20);
    sendSignal('music-openings', 'task-4');
    await flushMicrotasks(20);
    sendSignal('render-report', 'attempt-1');
    await run;

    expect(endIndex('planTextV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planEffectsV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planTextV2')).toBeLessThan(startIndex('planBrollCallV2'));
    expect(endIndex('planEffectsV2')).toBeLessThan(startIndex('planBrollCallV2'));
    expect(endIndex('planHtmlAnimationsV2')).toBeLessThan(startIndex('planBuildV2'));
    expect(startsOf('planHtmlAnimationsV2')[0].args).toEqual({ editId: 'edit-1' });
    expect(startsOf('finishEditV2')[0].args).toEqual({ editId: 'edit-1', reported: true });
    expect(startsOf('failEditV2')).toHaveLength(0);
  });

  it('does not abort the edit when planHtmlAnimationsV2 rejects with a non-cancellation error', async () => {
    mockHandlers.planHtmlAnimationsV2 = () => Promise.reject(new Error('Ember provider error'));

    const run = aiVideoEditWorkflowV202({ editId: 'edit-fail-ok', level: 'heavy' });
    await flushMicrotasks(20);

    sendSignal('clef-windows', 'clef-1');
    sendSignal('plan-request', 'req-1');
    await flushMicrotasks(20);
    sendSignal('broll-results', 'task-1');
    await flushMicrotasks(20);
    sendSignal('icon-checks', 'task-2');
    await flushMicrotasks(20);
    sendSignal('picture-measures', 'task-3');
    await flushMicrotasks(20);
    sendSignal('gate-results', 'gate-1');
    await flushMicrotasks(20);
    sendSignal('sound-request', 'sound-1');
    await flushMicrotasks(20);
    sendSignal('music-openings', 'task-4');
    await flushMicrotasks(20);
    sendSignal('render-report', 'attempt-1');
    await run;

    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(1);
    expect(startsOf('checkGatesV2')).toHaveLength(1);
    expect(startsOf('answerPlanV2')).toHaveLength(1);
    expect(startsOf('finishEditV2')).toHaveLength(1);
    expect(startsOf('failEditV2')).toHaveLength(0);
  });

  it('rethrows cancellation from planHtmlAnimationsV2 before planBuildV2 and closes via failEditV2 in nonCancellable scope', async () => {
    const cancelErr = new Error('workflow cancelled');
    mockCancellations.add(cancelErr);
    mockHandlers.planHtmlAnimationsV2 = () => Promise.reject(cancelErr);

    const run = aiVideoEditWorkflowV202({ editId: 'edit-cancel', level: 'basic' });
    await flushMicrotasks(20);

    sendSignal('plan-request', 'req-1');
    await run;

    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(0);
    expect(startsOf('finishEditV2')).toHaveLength(0);
    expect(mockNonCancellableCalls).toBe(1);
    expect(startsOf('failEditV2')).toHaveLength(1);
    expect(startsOf('failEditV2')[0].args).toMatchObject({
      editId: 'edit-cancel',
      code: 'stage_failed',
    });
  });

  it('Basic: still runs planHtmlAnimationsV2 after Step 4a and awaits it before planBuildV2', async () => {
    const htmlAnimGate = createDeferred<void>();
    mockHandlers.planHtmlAnimationsV2 = () => htmlAnimGate.promise;

    const run = aiVideoEditWorkflowV202({ editId: 'edit-basic', level: 'basic' });
    await flushMicrotasks(20);

    sendSignal('plan-request', 'req-1');
    await flushMicrotasks(20);

    expect(startsOf('planBrollCallV2')).toHaveLength(0);
    expect(startsOf('planPicturesV2')).toHaveLength(0);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(endsOf('planVariationV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(0);

    htmlAnimGate.resolve(undefined);
    await flushMicrotasks(20);
    sendSignal('gate-results', 'gate-1');
    await flushMicrotasks(20);
    sendSignal('sound-request', 'sound-1');
    await flushMicrotasks(20);
    sendSignal('music-openings', 'task-1');
    await flushMicrotasks(20);
    sendSignal('render-report', 'attempt-1');
    await run;

    expect(endIndex('planTextV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planEffectsV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planHtmlAnimationsV2')).toBeLessThan(startIndex('planBuildV2'));
    expect(startsOf('finishEditV2')).toHaveLength(1);
  });
});

// Unit tests for aiVideoEditWorkflowV203 with @temporalio/workflow mocked so topology,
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

import { aiVideoEditWorkflowV203 } from './ai.video.edit.workflow.v2.0.3';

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

describe('aiVideoEditWorkflowV203', () => {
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

  it('configures dedicated proxyActivities for planHtmlAnimationDecisionV2 (3m, attempts: 1) and planHtmlAnimationsV2 (4m, attempts: 1)', () => {
    const decisionProxy = mockProxyCalls.find((call) => call.methods.includes('planHtmlAnimationDecisionV2'));
    expect(decisionProxy).toBeDefined();
    expect(decisionProxy!.methods).toEqual(['planHtmlAnimationDecisionV2']);
    expect(decisionProxy!.options).toMatchObject({
      startToCloseTimeout: 3 * 60 * 1000,
      taskQueue: 'main',
      retry: { maximumAttempts: 1 },
    });

    const htmlAnimProxy = mockProxyCalls.find((call) => call.methods.includes('planHtmlAnimationsV2'));
    expect(htmlAnimProxy).toBeDefined();
    expect(htmlAnimProxy!.methods).toEqual(['planHtmlAnimationsV2']);
    expect(htmlAnimProxy!.options).toMatchObject({
      startToCloseTimeout: 4 * 60 * 1000,
      taskQueue: 'main',
      retry: { maximumAttempts: 1 },
    });
  });

  it('runs planHtmlAnimationDecisionV2 after planPrepareV2, fans out planHtmlAnimationsV2 with text/effects/brollCall and variation/pictures, and awaits it before planBuildV2', async () => {
    const prepareGate = createDeferred<void>();
    const decisionGate = createDeferred<void>();
    const htmlAnimGate = createDeferred<void>();
    const textGate = createDeferred<void>();
    const effectsGate = createDeferred<void>();
    const brollCallGate = createDeferred<void>();
    const variationGate = createDeferred<void>();
    const pictures0Gate = createDeferred<{ ask: { kind: string; items: unknown[] } | null }>();

    mockHandlers.planPrepareV2 = () => prepareGate.promise;
    mockHandlers.planHtmlAnimationDecisionV2 = () => decisionGate.promise;
    mockHandlers.planHtmlAnimationsV2 = () => htmlAnimGate.promise;
    mockHandlers.planTextV2 = () => textGate.promise;
    mockHandlers.planEffectsV2 = () => effectsGate.promise;
    mockHandlers.planBrollCallV2 = () => brollCallGate.promise;
    mockHandlers.planVariationV2 = () => variationGate.promise;
    mockHandlers.planPicturesV2 = ({ round }) =>
      round === 0
        ? pictures0Gate.promise
        : round === 1
          ? { ask: { kind: 'measure_pictures', items: [] } }
          : { ask: null };

    const run = aiVideoEditWorkflowV203({ editId: 'edit-1', level: 'heavy' });
    await flushMicrotasks();

    sendSignal('clef-windows', 'clef-1');
    sendSignal('plan-request', 'req-1');
    await flushMicrotasks();

    // While planPrepareV2 is pending, Step 4a must not start yet.
    expect(startsOf('planPrepareV2')).toHaveLength(1);
    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(0);

    // Resolving planPrepareV2 starts Step 4a (planHtmlAnimationDecisionV2) only; Step 4b must wait for it.
    prepareGate.resolve(undefined);
    await flushMicrotasks();
    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(1);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(0);
    expect(startsOf('planTextV2')).toHaveLength(0);
    expect(startsOf('planEffectsV2')).toHaveLength(0);
    expect(startsOf('planBrollCallV2')).toHaveLength(0);

    // Resolving planHtmlAnimationDecisionV2 launches Step 4b in parallel: HTML animations + text + effects + B-roll call.
    decisionGate.resolve(undefined);
    await flushMicrotasks();
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(startsOf('planTextV2')).toHaveLength(1);
    expect(startsOf('planEffectsV2')).toHaveLength(1);
    expect(startsOf('planBrollCallV2')).toHaveLength(1);
    expect(startsOf('planVariationV2')).toHaveLength(0);
    expect(startsOf('planPicturesV2')).toHaveLength(0);
    expect(startsOf('planBrollV2')).toHaveLength(0);

    // Step 5-7 waits for text, effects, and brollCall, while planHtmlAnimationsV2 stays in flight concurrently.
    textGate.resolve(undefined);
    effectsGate.resolve(undefined);
    await flushMicrotasks();
    expect(startsOf('planVariationV2')).toHaveLength(0);

    brollCallGate.resolve(undefined);
    await flushMicrotasks(15);
    expect(startsOf('planVariationV2')).toHaveLength(1);
    expect(startsOf('planPicturesV2')).toHaveLength(1);
    expect(startsOf('planBrollV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(0);

    // Resolve variation, pictures round 0, and drive phone loops while HTML animations remain pending.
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

    expect(endIndex('planPrepareV2')).toBeLessThan(startIndex('planHtmlAnimationDecisionV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planTextV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planEffectsV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planBrollCallV2'));
    expect(startIndex('planHtmlAnimationsV2')).toBeLessThan(startIndex('planVariationV2'));
    expect(endIndex('planHtmlAnimationsV2')).toBeLessThan(startIndex('planBuildV2'));
    expect(startsOf('planHtmlAnimationDecisionV2')[0].args).toEqual({ editId: 'edit-1' });
    expect(startsOf('planHtmlAnimationsV2')[0].args).toEqual({ editId: 'edit-1' });
    expect(startsOf('finishEditV2')[0].args).toEqual({ editId: 'edit-1', reported: true });
    expect(startsOf('failEditV2')).toHaveLength(0);
  });

  it('does not abort the edit when planHtmlAnimationDecisionV2 or planHtmlAnimationsV2 rejects with a non-cancellation error', async () => {
    mockHandlers.planHtmlAnimationDecisionV2 = () => Promise.reject(new Error('Decision LLM timeout'));
    mockHandlers.planHtmlAnimationsV2 = () => Promise.reject(new Error('Ember provider error'));

    const run = aiVideoEditWorkflowV203({ editId: 'edit-fail-ok', level: 'heavy' });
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

    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(1);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(startsOf('planBuildV2')).toHaveLength(1);
    expect(startsOf('checkGatesV2')).toHaveLength(1);
    expect(startsOf('answerPlanV2')).toHaveLength(1);
    expect(startsOf('finishEditV2')).toHaveLength(1);
    expect(startsOf('failEditV2')).toHaveLength(0);
  });

  it('rethrows cancellation from planHtmlAnimationDecisionV2 and closes via failEditV2 in nonCancellable scope', async () => {
    const cancelErr = new Error('decision cancelled');
    mockCancellations.add(cancelErr);
    mockHandlers.planHtmlAnimationDecisionV2 = () => Promise.reject(cancelErr);

    const run = aiVideoEditWorkflowV203({ editId: 'edit-decision-cancel', level: 'basic' });
    await flushMicrotasks(20);

    sendSignal('plan-request', 'req-1');
    await run;

    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(1);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(0);
    expect(startsOf('planTextV2')).toHaveLength(0);
    expect(startsOf('planBuildV2')).toHaveLength(0);
    expect(startsOf('finishEditV2')).toHaveLength(0);
    expect(mockNonCancellableCalls).toBe(1);
    expect(startsOf('failEditV2')).toHaveLength(1);
    expect(startsOf('failEditV2')[0].args).toMatchObject({
      editId: 'edit-decision-cancel',
      code: 'stage_failed',
    });
  });

  it('rethrows cancellation from planHtmlAnimationsV2 before planBuildV2 and closes via failEditV2 in nonCancellable scope', async () => {
    const cancelErr = new Error('workflow cancelled');
    mockCancellations.add(cancelErr);
    mockHandlers.planHtmlAnimationsV2 = () => Promise.reject(cancelErr);

    const run = aiVideoEditWorkflowV203({ editId: 'edit-cancel', level: 'basic' });
    await flushMicrotasks(20);

    sendSignal('plan-request', 'req-1');
    await run;

    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(1);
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

  it('Basic: runs planHtmlAnimationDecisionV2 then fans out planHtmlAnimationsV2 without broll/pictures and awaits it before planBuildV2', async () => {
    const htmlAnimGate = createDeferred<void>();
    mockHandlers.planHtmlAnimationsV2 = () => htmlAnimGate.promise;

    const run = aiVideoEditWorkflowV203({ editId: 'edit-basic', level: 'basic' });
    await flushMicrotasks(20);

    sendSignal('plan-request', 'req-1');
    await flushMicrotasks(20);

    expect(startsOf('planHtmlAnimationDecisionV2')).toHaveLength(1);
    expect(startsOf('planBrollCallV2')).toHaveLength(0);
    expect(startsOf('planBrollV2')).toHaveLength(0);
    expect(startsOf('planPicturesV2')).toHaveLength(0);
    expect(startsOf('planHtmlAnimationsV2')).toHaveLength(1);
    expect(endsOf('planTextV2')).toHaveLength(1);
    expect(endsOf('planEffectsV2')).toHaveLength(1);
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

    expect(endIndex('planPrepareV2')).toBeLessThan(startIndex('planHtmlAnimationDecisionV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planHtmlAnimationsV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planTextV2'));
    expect(endIndex('planHtmlAnimationDecisionV2')).toBeLessThan(startIndex('planEffectsV2'));
    expect(endIndex('planHtmlAnimationsV2')).toBeLessThan(startIndex('planBuildV2'));
    expect(startsOf('finishEditV2')).toHaveLength(1);
  });
});

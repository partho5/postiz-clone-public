// Feature: ai.video-editing — AI video edit workflow v2.0.3 (flow v2): same contract as v2.0.2,
// except Step 4a runs `planHtmlAnimationDecisionV2` right after `planPrepareV2`, and Step 4b fans out
// `planHtmlAnimationsV2` in parallel with `planTextV2`, `planEffectsV2`, and `planBrollCallV2` before
// Step 5-7 (B-roll pick/cuts || variation || pictures) and Step 8 (`planBuildV2`).
import {
  ActivityFailure,
  ApplicationFailure,
  CancellationScope,
  condition,
  defineSignal,
  isCancellation,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import type { AiVideoEditV2Activity } from '@gitroom/orchestrator/activities/ai.video.edit.v2.activity';
import {
  AI_EDIT_STAGE_SIGNAL,
  AiEditFlowInput,
  AiEditProgress,
  AiEditStageSignal,
  PHONE_TASK_RESULT,
  PhoneStage,
  PhoneTaskKind,
  flowOf,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

// How long the workflow waits for the phone at each hand-over before it gives up and fails the edit (guide D6.1: the give-up counts per
// stage). `sound-request` also covers the phone's render between the gate and the request.
const GIVE_UP_MS: Record<Exclude<PhoneStage, 'pause-labels'>, number> = {
  'clef-windows': 15 * MINUTE,
  'plan-request': 15 * MINUTE,
  'broll-results': 15 * MINUTE,
  'icon-checks': 15 * MINUTE,
  'picture-measures': 15 * MINUTE,
  'gate-results': 15 * MINUTE,
  'sound-request': 30 * MINUTE,
  'music-openings': 15 * MINUTE,
  'render-report': 15 * MINUTE,
};

// The most B-roll clips the edit asks the phone to cut (the model's choices are at most `broll_max`, 1.5 a minute: far fewer).
const MAX_BROLL_ROUNDS = 20;

// The most rounds of the pictures (the icon checks of S7 step 5 and the measures) before the edit is given up as stuck.
const MAX_PICTURE_ROUNDS = 20;

// What fails for good and is not tried again: a step that says so, an edit that is gone, a gate that stopped the edit.
const NOT_RETRIED = ['ai_video_edit_stop', 'ai_edit_step_not_built', 'ai_edit_unknown_task', 'ai_edit_gate_failed'];

// Transcribing waits on the speech-to-text service for up to 10 minutes of audio; running it again only costs the call and overwrites the
// same words
const { transcribeEditV2 } = proxyActivities<AiVideoEditV2Activity>({
  startToCloseTimeout: 15 * MINUTE,
  taskQueue: 'main',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: 1 * MINUTE,
    nonRetryableErrorTypes: NOT_RETRIED,
  },
});

// A call to a model or an API is made again with the same request, up to 3 tries (Q14); then the edit fails and is refunded.
const { clefProfileV2, planTextV2, planEffectsV2, planBrollCallV2, planBrollV2, planVariationV2, planPicturesV2, soundCallsV2 } =
  proxyActivities<AiVideoEditV2Activity>({
    startToCloseTimeout: 12 * MINUTE,
    taskQueue: 'main',
    retry: {
      maximumAttempts: 3,
      backoffCoefficient: 1,
      initialInterval: 30 * SECOND,
      nonRetryableErrorTypes: NOT_RETRIED,
    },
  });

// HTML animation decision: single 3-minute attempt so a slow or failed decision degrades gracefully instead of blocking the edit.
const { planHtmlAnimationDecisionV2 } = proxyActivities<Pick<AiVideoEditV2Activity, 'planHtmlAnimationDecisionV2'>>({
  startToCloseTimeout: 3 * MINUTE,
  taskQueue: 'main',
  retry: {
    maximumAttempts: 1,
  },
});

// HTML canvas animations (Muse Ember): bounded concurrency runs inside the activity; a single 4-minute attempt ensures
// one slow or failed run degrades gracefully instead of blocking the edit across 3 retries.
const { planHtmlAnimationsV2 } = proxyActivities<Pick<AiVideoEditV2Activity, 'planHtmlAnimationsV2'>>({
  startToCloseTimeout: 4 * MINUTE,
  taskQueue: 'main',
  retry: {
    maximumAttempts: 1,
  },
});

// Pure computation over the kept hand-overs; running it again writes the same rows
const { planPrepareV2, planBuildV2, checkGatesV2, answerPlanV2, gateResultV2, soundAnswerV2 } =
  proxyActivities<AiVideoEditV2Activity>({
    startToCloseTimeout: 3 * MINUTE,
    taskQueue: 'main',
    retry: {
      maximumAttempts: 3,
      backoffCoefficient: 1,
      initialInterval: 30 * SECOND,
      nonRetryableErrorTypes: NOT_RETRIED,
    },
  });

// Writing a stage or a task row replaces the same row
const { markStageV2, askPhoneV2 } = proxyActivities<AiVideoEditV2Activity>({
  startToCloseTimeout: 1 * MINUTE,
  taskQueue: 'main',
  retry: {
    maximumAttempts: 5,
    backoffCoefficient: 2,
    initialInterval: 5 * SECOND,
    nonRetryableErrorTypes: NOT_RETRIED,
  },
});

// Settling the credits is idempotent: ride out an outage of a few minutes
const { finishEditV2, failEditV2 } = proxyActivities<AiVideoEditV2Activity>({
  startToCloseTimeout: 2 * MINUTE,
  taskQueue: 'main',
  retry: {
    maximumAttempts: 10,
    backoffCoefficient: 2,
    initialInterval: 10 * SECOND,
    maximumInterval: 2 * MINUTE,
  },
});

// The short code the poll answers as `error` for a failure, by the type of the failure (anything else is `stage_failed`).
const FAILURE_CODES: Record<string, string> = {
  ai_edit_phone_timeout: 'phone_timeout',
  ai_edit_gate_failed: 'gate_failed',
  ai_edit_too_many_rounds: 'too_many_rounds',
  ai_edit_step_not_built: 'not_built',
  ai_video_edit_stop: 'stopped',
};

// The type of a failure: the workflow only sees the activity failure wrapper, the reason is its cause.
const typeOf = (err: any) => {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  return cause instanceof ApplicationFailure ? cause.type : undefined;
};

// What the customer reads when the phone's check of the cuts stops the edit (sent as an "ai_video_edit_stop", the type that carries a text written for the customer)
const GATE_STOP_TEXT =
  'This edit did not pass its quality check, so it was stopped before rendering. Its videos are given back.';

// Only an "ai_video_edit_stop" was written for the customer, anything else (a provider's answer, a timeout) is for the logs
const customerError = (err: any) => {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  return cause instanceof ApplicationFailure && cause.type === 'ai_video_edit_stop' ? cause.message : undefined;
};

const stageSignal = defineSignal<[AiEditStageSignal]>(AI_EDIT_STAGE_SIGNAL);

// The edit of flow v2.0.3: words, [Clef beside the phone's cuts], the plan request,
// Step 4a (planHtmlAnimationDecisionV2),
// Step 4b (HTML canvas animations || text || effects || B-roll call),
// Step 5-7 ([B-roll pick -> phone cuts] || variation || [pictures + phone loop]),
// build, the gates, the plan answer, the phone's gate result, the sound, the render report, the credits.
// A job that fails or is cancelled is closed in a scope that cannot be cancelled, so its credits are always given back (Q15).
export async function aiVideoEditWorkflowV203(input: AiEditFlowInput) {
  const { editId } = input;
  const flow = flowOf(input);
  let stage = 'transcribe';
  // The code of a stop the workflow itself raises as an "ai_video_edit_stop" (its type alone would read as `stopped`)
  let stopCode: string | undefined;

  // What the phone has handed over so far, as the signals told it (the request itself is read from its stage row)
  const received: AiEditStageSignal[] = [];
  setHandler(stageSignal, (signal) => {
    received.push(signal);
  });
  const find = (name: PhoneStage, taskId?: string) =>
    received.find((signal) => signal.stage === name && (taskId === undefined || signal.taskId === taskId));

  // Waits for the phone's hand-over (of the task `taskId` when given) and answers its task id; gives up after the stage's limit
  const waitFor = async (name: Exclude<PhoneStage, 'pause-labels'>, taskId?: string) => {
    const arrived = await condition(() => !!find(name, taskId), GIVE_UP_MS[name]);
    if (!arrived) {
      throw ApplicationFailure.nonRetryable(`The phone did not send ${name}`, 'ai_edit_phone_timeout');
    }
    return find(name, taskId)!.taskId;
  };

  const mark = (name: AiEditProgress) => {
    stage = name;
    return markStageV2({ editId, stage: name });
  };

  // A task for the phone gets the next id of this edit; the phone's answer to it is waited for with `waitTask`
  let tasks = 0;
  const ask = async (task: { kind: PhoneTaskKind; items: unknown[] }) => {
    const taskId = `task-${++tasks}`;
    await askPhoneV2({ editId, taskId, kind: task.kind, items: task.items });
    return taskId;
  };
  const waitTask = (kind: PhoneTaskKind, taskId: string) => waitFor(PHONE_TASK_RESULT[kind], taskId);

  // Step 1: the Clef profile from the phone's window clips, beside the phone's cuts (Q5). The phone sends its windows before the plan
  // request, so a plan request without them means no Clef for this edit. A Clef that cannot be made leaves the edit without one (S10).
  const makeClef = async () => {
    await condition(() => !!find('clef-windows') || !!find('plan-request'), GIVE_UP_MS['clef-windows']);
    const windows = find('clef-windows');
    if (!windows) {
      return;
    }
    await mark('clef_profile');
    try {
      await clefProfileV2({ editId, taskId: windows.taskId });
    } catch (err) {
      if (isCancellation(err)) {
        throw err;
      }
    }
  };

  try {
    const { noSpeech } = await transcribeEditV2({ editId });
    // a job without speech was closed and refunded by the step that found it
    if (noSpeech) {
      return;
    }
    const clef = flow.clef ? makeClef() : Promise.resolve();
    // no one else waits for it: a failure of the main line must not leave this one unhandled
    clef.catch(() => undefined);

    // The plan request: the phone's cuts, trimmed inputs and time map
    stage = 'plan';
    const request = await waitFor('plan-request');
    await clef;
    await mark('plan');
    await planPrepareV2({ editId, taskId: request });

    // Step 4a: decide HTML animation placement before fanning out; non-cancellation failures degrade gracefully.
    await planHtmlAnimationDecisionV2({ editId }).catch((err) => {
      if (isCancellation(err)) {
        throw err;
      }
    });

    // Step 4b: HTML canvas animations fan out in parallel with text, effects, and B-roll call.
    // A non-cancellation failure leaves `plan_html_animations` absent/empty and never aborts the edit.
    // Capture cancellation without throwing synchronously so sibling promises never trigger unhandledRejection.
    let htmlAnimCancel: { err: unknown } | undefined;
    const htmlAnimPromise = planHtmlAnimationsV2({ editId }).catch((err) => {
      if (isCancellation(err)) {
        htmlAnimCancel = { err };
      }
      return undefined;
    });

    await Promise.all([
      planTextV2({ editId }),
      planEffectsV2({ editId }),
      flow.broll ? planBrollCallV2({ editId }) : Promise.resolve(),
    ]);

    // Step 5-7: B-roll (Heavy): `planBrollCallV2` already ran in Step 4b, so pick one clip at a time (Q11 a):
    // the server picks it, the phone downloads and cuts it, the server settles the result and picks the next.
    // Phone cuts run while variation and round-0 pictures run, and finish before the Step 7 pictures phone loop so only one `phone_task` is open at a time.
    const runBroll = async () => {
      if (!flow.broll) {
        return;
      }
      let next = await planBrollV2({ editId });
      let clips = 0;
      while (next.ask) {
        if (++clips > MAX_BROLL_ROUNDS) {
          throw ApplicationFailure.nonRetryable('The B-roll did not end', 'ai_edit_too_many_rounds');
        }
        const taskId = await ask(next.ask);
        await waitTask(next.ask.kind, taskId);
        next = await planBrollV2({ editId, answeredTaskId: taskId });
      }
    };

    await mark(flow.broll ? 'broll' : 'pictures');
    let round = 0;
    const [, first] = await Promise.all([
      planVariationV2({ editId }),
      flow.pictures ? planPicturesV2({ editId, round }) : Promise.resolve({ ask: null }),
      runBroll(),
    ]);

    // The pictures (Standard, Heavy): round 0 searched (and may have asked the phone's icon checks); the round after the variation picks and asks the phone to
    // measure, the last keeps the measures. One task at a time; the round after the variation runs even when round 0 asked nothing
    if (flow.broll && flow.pictures) {
      await mark('pictures');
    }
    let step = first;
    let again = flow.pictures;
    while (again) {
      if (++round > MAX_PICTURE_ROUNDS) {
        throw ApplicationFailure.nonRetryable('The pictures did not end', 'ai_edit_too_many_rounds');
      }
      let answered: string | undefined;
      if (step.ask) {
        answered = await ask(step.ask);
        await waitTask(step.ask.kind, answered);
      }
      step = await planPicturesV2({ editId, round, answeredTaskId: answered });
      again = !!step.ask;
    }

    // Step 8: wait for HTML canvas animations right before `planBuildV2` reads `plan_html_animations`.
    try {
      await htmlAnimPromise;
      if (htmlAnimCancel) {
        throw htmlAnimCancel.err;
      }
    } catch (err) {
      if (isCancellation(err)) {
        throw err;
      }
    }

    // The plan, its gates and its answer; then the phone checks its cuts and renders
    await mark('build');
    await planBuildV2({ editId });
    await checkGatesV2({ editId });
    await answerPlanV2({ editId });
    await mark('render');
    const gate = await waitFor('gate-results');
    const { go } = await gateResultV2({ editId, taskId: gate });
    if (!go) {
      stopCode = 'gate_stopped';
      throw ApplicationFailure.nonRetryable(GATE_STOP_TEXT, 'ai_video_edit_stop');
    }

    // The sound: the calls after the render's length, the phone's check of the music openings, the answer
    await mark('sound');
    const sound = await waitFor('sound-request');
    const { ask: openings } = await soundCallsV2({ editId, taskId: sound });
    let opened: string | undefined;
    if (openings) {
      opened = await ask(openings);
      await waitTask(openings.kind, opened);
    }
    await soundAnswerV2({ editId, answeredTaskId: opened });

    // The render report ends the job; one that never comes does not take back what was delivered
    stage = 'render';
    const reported = await condition(() => !!find('render-report'), GIVE_UP_MS['render-report']);
    await finishEditV2({ editId, reported });
  } catch (err: any) {
    await CancellationScope.nonCancellable(() =>
      failEditV2({
        editId,
        code: stopCode ?? FAILURE_CODES[typeOf(err) ?? ''] ?? 'stage_failed',
        stage,
        error: customerError(err),
      })
    );
  }
}

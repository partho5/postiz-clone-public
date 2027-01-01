// AI video editing (ai.video-editing), flow v2: the steps of `aiVideoEditWorkflowV201` (guide V7). The workflow keeps the order and
// the waits for the phone; each step here is one activity: it reads the phone's stored hand-overs, does the server's work, writes
// the rows the poll answers from, and traces what it did under its stage name (Q30). A step that cannot do its work for a reason retrying cannot
// change fails without a retry: the edit fails and the credits are given back (Q15).
import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApplicationFailure } from '@temporalio/common';
import { AiEditProgress, PHONE_TASK_RESULT, PhoneTaskKind, htmlAnimationEnabled, soundFlowOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { EditRequest, EditWord } from '@gitroom/nestjs-libraries/ai-video-edit/contract/edit.contract';
import { ClefOmniClient } from '@gitroom/nestjs-libraries/ai-video-edit/clef.omni.client';
import { PexelsClient } from '@gitroom/nestjs-libraries/ai-video-edit/assets/pexels.client';
import { askWindows, clefWindowQuestions, clefWindows, windowState } from '@gitroom/nestjs-libraries/ai-video-edit/v2/clef/ai.edit.clef.windows';
import type { LlmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';
import { AiCostService } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';
import { buildClefProfile, clefMoodPeakLines, clefMusicLine, clefProfileOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/clef/ai.edit.clef.profile';
import { activityRows } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.abridge';
import { TextOverlay, buildTextPrompt, parseOverlays } from '@gitroom/nestjs-libraries/ai-video-edit/v2/text/ai.edit.text';
import {
  EffectItem,
  HTML_ANIMATION_ID,
  buildEffectsPrompts,
  buildTargetedClefPrompt,
  checkEffects,
  dropHtmlAnimations,
  dropPictures,
  effectsCachePrefix,
  filterEffectsOffHtmlWindows,
  hydrateEffectLineIds,
  mergeEffects,
  parseEffects,
  parsePlainEffects,
  sanitizeHtmlAnimations,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/effects/ai.edit.effects';
import {
  MIDDLE_MIN_MS,
  PhoneClip,
  brollStateOf,
  buildBrollPrompt,
  chunks as brollChunks,
  factLine,
  newBrollState,
  parseBroll,
  pickNext,
  sentenceSpans,
  settleClip,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/broll/ai.edit.broll';
import { BROLL_END_GUARD_S, BROLL_START_GUARD_S } from '@gitroom/nestjs-libraries/ai-video-edit/v2/layout/ai.edit.layout.constants';
import { layoutOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/effects/ai.edit.effects';
import { LayoutEventLog, cutPointsOf, punchTimes } from '@gitroom/nestjs-libraries/ai-video-edit/v2/layout/ai.edit.layout';
import { CONTRACT_MIRROR } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/contract.mirror';
import { COLOR_NAMES } from '@gitroom/nestjs-libraries/ai-video-edit/v2/registry/ai.edit.registry.constants';
import {
  VariationAnswer,
  applyChoices,
  coreItems,
  parseChoices,
  phoneTextOptions,
  prepareVariation,
  variationOf,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/variation/ai.edit.variation';
import { formatG, pyRound } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { AnswerError } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import {
  HTML_ANIM_DEFAULT_FADE_MS,
  HTML_ANIM_FPS,
  HTML_ANIM_HEIGHT,
  HTML_ANIM_MAX_DURATION_S,
  HTML_ANIM_MAX_PER_VIDEO,
  HTML_ANIM_MIN_DURATION_S,
  HTML_ANIM_WIDTH,
  HtmlAnimationDecisionResult,
  HtmlAnimationDecisionSlot,
  HtmlAnimationJob,
  buildHtmlAnimationDecisionPrompt,
  buildHtmlAnimationPrompt,
  extractHtml,
  hashHtml,
  htmlAnimationJobs,
  parseHtmlAnimationDecisions,
  validateAnimationHtml,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/html-animation/ai.edit.html.animation';
import { PlacedHtmlAnimation, placeFallbackForMissingHtmlAnimations } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build.html';
import { EditAssetsService } from '@gitroom/nestjs-libraries/ai-video-edit/assets/edit.assets.service';
import { MUSE_CHAT_DEFAULT_MODEL, MuseEmptyContentError } from '@gitroom/nestjs-libraries/muse/muse.chat.service';
import { PyRandom } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/random';
import { ClefLogRow, DroppedMoment, PlaceContext, SoundPlanItem, drawingWindows, effectCap, parseMoments, pickEffects, placeMoments, soundVisuals, speechSpans, visualLines } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound';
import { MusicOpening, SkippedMusicCandidate, chooseOpening, musicShortlist, parseMusic } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.music';
import { SoundAnswer, SoundPicks, effectAnswer, effectRow, inhalesDucked, musicAnswer, musicRow, soundBaseUrlOf, soundPicksOf, soundReport, soundSeedOf, soundUrlOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.answer';
import { clefTags, closedLists, libraryPoolLog, noClefTags, soundLibrary } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import { CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';
import { momentsPrompt, musicPrompt } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.prompts';
import { buildInputOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build.input';
import { PlanDoc } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build';
import { Decision, Placement } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build.types';
import { failureText, placementInOrder, runGates } from '@gitroom/nestjs-libraries/ai-video-edit/v2/gates/ai.edit.gates';
import { buildWithPicturePriority } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build.priority';
import { assetForOf, measuredPictureOf, picturesStateOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures.rounds';
import { buildRegistry } from '@gitroom/nestjs-libraries/ai-video-edit/v2/registry/ai.edit.registry';
import { spokenWords, transcript } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.transcript';
import {
  EventLogFile,
  PlanInputsError,
  planInputsOf,
  SubtitleFile,
  parseCuts,
  storedPlanInputs,
  trimmedInputs,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.plan.inputs';
import { MOBILE_UPLOAD_PURPOSE_EDIT_PROXY } from '@gitroom/nestjs-libraries/dtos/mobile-upload/mobile.upload.create.dto';
import { readObject } from '@gitroom/nestjs-libraries/upload/r2.uploader';
import { AiVideoEditStageRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import { AiVideoEditsService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.service';
import { AiVideoEditPicturesService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.pictures.service';
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import {
  TraceEntry,
  TraceService,
  TraceStep,
} from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import {
  activityTrace,
  correlation,
  failureCause,
} from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.helpers';

// How long one try of a model call may take (sim: common.py:post, 300 s). The SDK tries twice and the activity has 12 minutes.
const MODEL_CALL_TIMEOUT_MS = 300 * 1000;

export const HTML_ANIM_CONCURRENCY = 3;
const HTML_ANIM_MIN_MS = pyRound(HTML_ANIM_MIN_DURATION_S * 1000);
const HTML_ANIM_MAX_MS = pyRound(HTML_ANIM_MAX_DURATION_S * 1000);

export interface HtmlAnimationPlanSummary {
  animations: PlacedHtmlAnimation[];
  requested: number;
  placed: number;
  retried: number;
  dropped: number;
}

const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> => {
  if (!items.length) {
    return [];
  }
  const results = new Array<PromiseSettledResult<R>>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const idx = next++;
      try {
        results[idx] = { status: 'fulfilled', value: await fn(items[idx], idx) };
      } catch (reason) {
        results[idx] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.allSettled(
    Array.from({ length: Math.min(Math.max(1, concurrency), items.length) }, () => worker())
  );
  return results;
};

// Statuses after which an edit is not failed again.
const FINAL = ['READY', 'NO_SPEECH', 'FAILED'];

// A task of the phone as a step asks for it: its kind and its items (guide S6).
export interface AiEditPhoneAsk {
  kind: PhoneTaskKind;
  items: unknown[];
}

// The effect fields that carry spoken or model-written text (the transcript line, the anchor word, the reason, creative_direction). The effects trace keeps no
// transcript words or creative direction (TSD-06), so its lists carry every other field (id, times, visual, params) without these.
const EFFECT_WORD_FIELDS = new Set(['script_reference', 'anchor', 'reason', 'creative_direction']);
export const withoutWords = (items: EffectItem[]) =>
  items.map((item) => Object.fromEntries(Object.entries(item ?? {}).filter(([key]) => !EFFECT_WORD_FIELDS.has(key))));

// The words as the phone keeps them (its subtitle file, guide S6): the spoken words with their times, in whole milliseconds. The
// transcript's segments are not kept with the edit, so none are sent; the words are what the cuts read.
const subtitleFile = (words: EditWord[], language: string | null) => ({
  words: words.map((word) => ({ text: word.w, startMs: word.start_ms, endMs: word.end_ms, type: 'word' })),
  segments: [],
  language,
});

@Injectable()
export class AiVideoEditFlowService {
  private readonly _logger = new Logger(AiVideoEditFlowService.name);

  // Receives the stage rows, the edit jobs, the service of today's steps (transcribing, settling), the trace, Clef, the model call, Pexels and the pictures.
  constructor(
    private _stages: AiVideoEditStageRepository,
    private _edits: AiVideoEditsRepository,
    private _aiVideoEditsService: AiVideoEditsService,
    private _trace: TraceService,
    private _clef: ClefOmniClient,
    private _model: AiVideoEditModelService,
    private _pexels: PexelsClient,
    private _pictures: AiVideoEditPicturesService,
    // the AI cost ledger (TCL-02): the Clef calls of the profile write their cost rows
    private _aiCost?: AiCostService,
    @Optional() private _assets?: EditAssetsService
  ) {}

  // Step 0: gets the words as today and, when the server transcribed the audio (no caption was named), answers them as `words`
  // before the cuts (guide S7 step 0). `noSpeech` says the job ended without enough words (credits given back, as today).
  async transcribe(editId: string): Promise<{ noSpeech: boolean }> {
    const { noSpeech } = await this._aiVideoEditsService.transcribeEdit(editId);
    if (noSpeech) {
      return { noSpeech };
    }
    const edit = await this.job(editId);
    if (!edit.aiCaptionId && Array.isArray(edit.words)) {
      const file = subtitleFile(edit.words as unknown as EditWord[], edit.language);
      await this._stages.put({
        editId,
        stage: 'words',
        taskId: '',
        request: { source: 'audio' },
        answer: file as unknown as Prisma.InputJsonValue,
      });
    }
    return { noSpeech };
  }

  // Keeps where the workflow stands, the `stage` of the poll answer.
  async markStage(editId: string, stage: AiEditProgress) {
    await this._stages.put({ editId, stage: 'progress', taskId: '', request: { stage }, answer: { stage } });
  }

  // Asks the phone for a task: writes the `phone_task` row (the poll answers it until the phone's answer row for that task
  // id exists). Writing it again replaces the same row.
  async askPhone(editId: string, taskId: string, kind: PhoneTaskKind, items: unknown[]) {
    if (!PHONE_TASK_RESULT[kind]) {
      throw ApplicationFailure.nonRetryable(`Unknown phone task ${String(kind)}`, 'ai_edit_unknown_task');
    }
    const edit = await this.job(editId);
    await this._stages.put({
      editId,
      stage: 'phone_task',
      taskId,
      request: { kind, items } as unknown as Prisma.InputJsonValue,
    });
    await this.trace(edit, {
      step: 'phone',
      kind: 'decision',
      // diagnosis trace (TSD-06): the items the phone was sent, next to their count
      payload: { decision: 'phone_task', task_kind: kind, task_id: taskId, item_count: items.length, items },
    });
  }

  // The phone's check of the cuts (`gate-results`): whether it said go (the route answered `go` "render"). Traced with what the
  // phone reported, which stays for the developer when the edit stops (Q15).
  async gateResult(editId: string, taskId: string): Promise<{ go: boolean }> {
    const edit = await this.job(editId);
    const row = await this._stages.find(editId, 'gate-results', taskId);
    const go = (row?.answer as { go?: string } | null)?.go === 'render';
    const request = (row?.request ?? {}) as { gate?: string; ok?: boolean; fails?: string[] };
    await this.trace(edit, {
      step: 'gates',
      kind: 'decision',
      // diagnosis trace (TSD-06): the phone's whole report as it came (`request`), next to the fields read from it
      payload: { decision: go ? 'render' : 'stop', gate: request.gate ?? null, ok: request.ok ?? null, fails: request.fails ?? [], request: row?.request ?? null },
    });
    return { go };
  }

  // The edit's credits are settled for a job that ran to its end (as today's `finishEdit`). `reported` says the phone's render report
  // came; without it (the phone never sent one) the edit is settled all the same: everything the server owed was answered.
  async finish(editId: string, reported: boolean) {
    const edit = await this.job(editId);
    await this.trace(edit, {
      step: 'sound',
      kind: 'decision',
      payload: { decision: 'finish', reason_code: reported ? 'render_reported' : 'render_report_missing' },
    });
    await this._aiVideoEditsService.finishEdit(editId);
  }

  // Ends an edit that failed (Q15): the `error` row carries a short code for the poll (and the customer's text, when the failing step wrote one), the stage and code go to the trace, and the
  // credits are given back (the plan, if one was kept, is not delivered). `error` is the text for the customer when the failing step
  // wrote one. An edit that already ended is left as it is.
  async fail(editId: string, code: string, stage: string, error?: string) {
    const edit = await this._edits.getEditById(editId);
    if (!edit) {
      return;
    }
    if (!FINAL.includes(edit.status)) {
      await this._stages.put({ editId, stage: 'error', taskId: '', request: { code }, answer: { code, ...(error ? { message: error } : {}) } });
      await this.trace(edit, { step: 'fail', kind: 'decision', ok: false, payload: { decision: 'flow_v2_failed', code, stage } });
    }
    await this._aiVideoEditsService.failEdit(editId, error, true);
  }

  // Step 1 (guide S7): the Clef profile of the source from the phone's window clips (`clef-windows`, task id `taskId`). Each clip is
  // asked the sim's questions (6 at a time, 3 failed calls in a row switch Clef off, S10); the profile in SRC seconds is kept in the
  // `clef_profile` row, the controls being the stored ones (Q4 a). No answer at all means no profile and the edit goes on without
  // Clef. A repeat of the step (a retried activity) finds the row and does nothing.
  clefProfile(editId: string, taskId: string) {
    return this.run(editId, 'clef_profile', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'clef_profile', ''))?.answer) {
        return;
      }
      const decide = (decision: string, payload?: object) =>
        this.trace(edit, { step: 'clef_profile', kind: 'decision', payload: { decision, ...payload } });
      if (!this._clef.isConfigured()) {
        return decide('clef_off', { reason_code: 'not_configured' });
      }
      const request = (await this._stages.find(editId, 'clef-windows', taskId))?.request as unknown as
        | { source_duration_s: number; windows: { t0_s: number; t1_s: number; upload_id: string }[] }
        | undefined;
      if (!request?.windows?.length) {
        throw ApplicationFailure.nonRetryable('The Clef windows are missing', 'ai_edit_clef_windows_missing');
      }
      // the words of the SOURCE as the window state reads them
      const words = Array.isArray(edit.words)
        ? (edit.words as unknown as EditWord[]).map((word) => ({ text: word.w, startMs: word.start_ms }))
        : null;
      const dur = request.source_duration_s;
      const ws = request.windows.map((w): [number, number] => [w.t0_s, w.t1_s]);
      // the sim's own windows (the phone cuts the same ones); a video under 6 s has none, so no profile
      const own = clefWindows(dur);
      if (!own.length) {
        return decide('clef_off', { reason_code: 'video_too_short', source_duration_s: dur });
      }
      // Experimental (AI_EDIT_EXP_CLEF_EVEN=1): skip odd overlapping windows (~50% lower Clef cost) without changing the phone app.
      const expClefEven = process.env.AI_EDIT_EXP_CLEF_EVEN === '1';
      const chosenIndices =
        expClefEven && ws.length > 2
          ? (() => {
              const idxs = ws.map((_, k) => k).filter((k) => k % 2 === 0);
              const lastIdx = ws.length - 1;
              if (idxs[idxs.length - 1] !== lastIdx && ws[lastIdx][1] - ws[idxs[idxs.length - 1]][1] >= 1.0) {
                idxs.push(lastIdx);
              }
              return idxs;
            })()
          : ws.map((_, k) => k);
      const runWs = chosenIndices.map((k) => ws[k]);
      const jobs = chosenIndices.map((k) => {
        const [t0, t1] = ws[k];
        return {
          state: windowState(words, t0, t1),
          video: async () => {
            const upload = await this._edits.upload(edit.organizationId, request.windows[k].upload_id);
            if (!upload || upload.purpose !== MOBILE_UPLOAD_PURPOSE_EDIT_PROXY || upload.status !== 'completed') {
              throw new Error('The window clip is not an upload of this edit');
            }
            return readObject(upload.objectKey);
          },
        };
      });
      const questions = clefWindowQuestions();
      await this.trace(edit, {
        step: 'clef_profile',
        kind: 'input',
        payload: {
          source_duration_s: dur,
          windows: runWs.length,
          ...(expClefEven ? { exp_clef_even: true, source_windows: ws.length } : {}),
          windows_as_sim: own.length === ws.length && own.every((w, k) => Math.abs(w[0] - ws[k][0]) < 0.0015 && Math.abs(w[1] - ws[k][1]) < 0.0015),
          questions: Object.keys(questions).length,
          states: jobs.map((job) => job.state),
        },
      });
      const started = Date.now();
      const usage: LlmUsage[] = [];
      const { answers, stats } = await askWindows(jobs, (video, state, asked) => this._clef.askClip(video, state, asked, usage), questions);
      // one cost row per Clef call made (a window answered from the cache made none)
      await this._aiCost?.record('video_edit', 'clef_profile', usage, {
        editId: edit.id,
        captionId: edit.aiCaptionId,
        organizationId: edit.organizationId,
        userId: edit.userId,
      });
      const answered = answers.filter((answer) => answer !== null).length;
      await this.trace(edit, {
        step: 'clef_profile',
        kind: 'output',
        durationMs: Date.now() - started,
        ok: answered > 0,
        payload: { windows: runWs.length, ...(expClefEven ? { exp_clef_even: true } : {}), answered, ...stats, answers },
      });
      if (!answered) {
        return decide('clef_off', { reason_code: 'no_window_answered' });
      }
      // diagnosis trace (TSD-05): every window of every question, a peak or why not, with the numbers (no words); trace only. The rows ride on the
      // `clef_profile` decision row (a separate row would change the step's trace rows)
      const candidatesLog = new CandidatesLog();
      const profile = buildClefProfile(runWs, answers, dur, undefined, candidatesLog);
      await this._stages.put({
        editId,
        stage: 'clef_profile',
        taskId: '',
        request: { task_id: taskId },
        answer: profile as unknown as Prisma.InputJsonValue,
      });
      await decide('clef_profile', {
        video_mood: profile.video_mood.label,
        voice_energy: profile.voice_energy,
        families_on: profile.families_on,
        ...(expClefEven ? { exp_clef_even: true, windows_run: runWs.length, windows_source: ws.length } : {}),
        rows: candidatesLog.rows,
      });
    });
  }

  // Steps 8-10 (round trip D, Q6 b): the stored plan request (`plan-request`, task id `taskId`: the phone's cuts.json) built into the planner's
  // inputs: the time map's cuts, the trimmed words and event log in output time, and the Clef profile mapped to output time. Kept in the
  // `plan_inputs` row for the plan steps (abridging and the transcript are made from it where a prompt needs them). The phone's own
  // `trimmed` field is not read (the server builds them). A repeat of the step (a retried activity) finds the row and does nothing.
  planPrepare(editId: string, taskId: string) {
    return this.run(editId, 'plan_request', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_inputs', ''))?.answer) {
        return;
      }
      const row = await this._stages.find(editId, 'plan-request', taskId);
      const body = row?.request as unknown as { cuts?: unknown; trimmed?: unknown } | undefined;
      if (!body?.cuts) {
        throw ApplicationFailure.nonRetryable('The plan request is missing', 'ai_edit_plan_request_missing');
      }
      if (!Array.isArray(edit.words)) {
        throw ApplicationFailure.nonRetryable('The words of the edit are missing', 'ai_edit_words_missing');
      }
      const request = edit.request as unknown as EditRequest;
      try {
        const cuts = parseCuts(body.cuts);
        const trimmed = trimmedInputs(cuts, {
          sub: subtitleFile(edit.words as unknown as EditWord[], edit.language) as SubtitleFile,
          eventlog: {
            video: { duration_ms: cuts.source_ms, width: request.video.width, height: request.video.height },
            activity_map: request.activity_map ?? [],
            chapters: request.chapters ?? null,
            facecam_track: request.facecam_track ?? [],
          } as unknown as EventLogFile,
        });
        const profile = clefProfileOf((await this._stages.find(editId, 'clef_profile', ''))?.answer);
        const stored = storedPlanInputs(cuts, trimmed, profile);
        await this._stages.put({
          editId,
          stage: 'plan_inputs',
          taskId: '',
          request: { task_id: taskId },
          answer: stored as unknown as Prisma.InputJsonValue,
        });
        await this.trace(edit, {
          step: 'plan_request',
          kind: 'decision',
          payload: {
            decision: 'plan_inputs',
            source_ms: cuts.source_ms,
            output_ms: stored.output_ms,
            cuts: cuts.cuts.length,
            words_in: edit.words.length,
            words_out: trimmed.sub.words.length,
            activity_events: trimmed.eventlog.activity_map.length,
            chapters: trimmed.eventlog.chapters?.length ?? 0,
            clef: !!stored.clef,
            phone_trimmed_ignored: body.trimmed !== undefined,
            // diagnosis trace (TSD-06): the trimmed words and event log in output time, as the `plan_inputs` row keeps them
            words: stored.sub.words,
            eventlog: stored.eventlog,
          },
        });
      } catch (err) {
        throw err instanceof PlanInputsError ? ApplicationFailure.nonRetryable(err.message, 'ai_edit_plan_request_invalid') : err;
      }
    });
  }

  // Step 10b (Heavy, `html_animations` + capability `html_animation`): decides HTML canvas animation windows and visual
  // descriptions before `planText`, `planEffects`, and `planBrollCall` so downstream planners treat them as busy windows.
  // Fail-open on model/parse errors so the edit proceeds without HTML animations.
  planHtmlAnimationDecision(editId: string) {
    return this.run(editId, 'html_animation_decision', async () => {
      const edit = await this.job(editId);
      const existing = (await this._stages.find(editId, 'plan_html_animation_decision', ''))?.answer as
        | { jobs?: unknown }
        | null
        | undefined;
      if (existing && Array.isArray(existing.jobs)) {
        return;
      }

      const keep = async (
        stored: { jobs: HtmlAnimationJob[]; slots: HtmlAnimationDecisionSlot[]; rawCount: number },
        decision: string,
        extra?: Record<string, unknown>
      ) => {
        await this._stages.put({
          editId,
          stage: 'plan_html_animation_decision',
          taskId: '',
          request: {},
          answer: stored as unknown as Prisma.InputJsonValue,
        });
        await this.trace(edit, {
          step: 'html_animation_decision',
          kind: 'decision',
          payload: {
            decision,
            requested: stored.rawCount,
            kept: stored.jobs.length,
            dropped: stored.slots.filter((s) => s.status === 'dropped').length,
            slots: stored.slots,
            ...extra,
          },
        });
      };

      const request = edit.request as unknown as EditRequest | null | undefined;
      if (
        !htmlAnimationEnabled({
          level: edit.level,
          switches: request?.switches,
          capabilities: request?.capabilities,
        })
      ) {
        return keep({ jobs: [], slots: [], rawCount: 0 }, 'html_animation_decision_off', { reason_code: 'disabled' });
      }

      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }

      const activity = activityRows(inputs.eventlog);
      const durationS = inputs.output_ms / 1000;
      const prompt = buildHtmlAnimationDecisionPrompt({
        words: inputs.sub.words,
        activity,
        durationS,
      });

      let answer: string;
      try {
        answer = await this._model.ask(edit, {
          step: 'html_animation_decision',
          call: 'html_animation_decision',
          effort: 'medium',
          prompt,
          timeoutMs: MODEL_CALL_TIMEOUT_MS,
        });
      } catch (err) {
        return keep({ jobs: [], slots: [], rawCount: 0 }, 'html_animation_decision_failed', {
          reason_code: 'model_error',
          error_class: (err as Error)?.name ?? 'Error',
        });
      }

      let parsed: HtmlAnimationDecisionResult;
      try {
        parsed = parseHtmlAnimationDecisions(answer, { durationS, activity });
      } catch (err) {
        return keep({ jobs: [], slots: [], rawCount: 0 }, 'html_animation_decision_failed', {
          reason_code: 'bad_shape',
          error_class: err instanceof AnswerError ? 'AnswerError' : ((err as Error)?.name ?? 'Error'),
        });
      }

      await keep(parsed, parsed.jobs.length ? 'html_animation_decision' : 'html_animation_decision_none');
    });
  }

  private async decidedHtmlAnimationJobs(
    editId: string,
    outputMs: number
  ): Promise<{ hasStage: boolean; jobs: HtmlAnimationJob[] }> {
    const answer = (await this._stages.find(editId, 'plan_html_animation_decision', ''))?.answer as
      | { jobs?: unknown }
      | null
      | undefined;
    if (!answer || !Array.isArray(answer.jobs)) {
      return { hasStage: false, jobs: [] };
    }
    const durationS = outputMs / 1000;
    if (!Number.isFinite(durationS) || durationS < HTML_ANIM_MIN_DURATION_S) {
      return { hasStage: true, jobs: [] };
    }
    const raw = (answer.jobs as HtmlAnimationJob[])
      .map((j, idx): HtmlAnimationJob | null => {
        if (!j || typeof j.start !== 'number' || !Number.isFinite(j.start) || j.start < 0 || j.start >= durationS) {
          return null;
        }
        const creativeDirection = typeof j.creative_direction === 'string' ? j.creative_direction.trim() : '';
        if (!creativeDirection) {
          return null;
        }
        const rawDuration =
          typeof j.duration_s === 'number' && Number.isFinite(j.duration_s) && j.duration_s > 0
            ? j.duration_s
            : typeof j.end === 'number' && Number.isFinite(j.end) && j.end > j.start
              ? j.end - j.start
              : 0;
        if (rawDuration <= 0) {
          return null;
        }
        const remaining = durationS - j.start;
        if (remaining < HTML_ANIM_MIN_DURATION_S) {
          return null;
        }
        const clampedDuration = Math.min(HTML_ANIM_MAX_DURATION_S, Math.max(HTML_ANIM_MIN_DURATION_S, rawDuration));
        const effectiveDuration = Math.min(clampedDuration, remaining);
        const end =
          typeof j.end === 'number' && Number.isFinite(j.end) && j.end > j.start
            ? Math.min(j.end, j.start + effectiveDuration, durationS)
            : j.start + effectiveDuration;
        return {
          ...j,
          index: typeof j.index === 'number' && Number.isFinite(j.index) ? j.index : idx,
          duration_s: effectiveDuration,
          end,
          creative_direction: creativeDirection,
        };
      })
      .filter((j): j is HtmlAnimationJob => j !== null)
      .sort((a, b) => a.start - b.start || a.index - b.index);

    const kept: HtmlAnimationJob[] = [];
    for (const job of raw) {
      if (kept.length >= HTML_ANIM_MAX_PER_VIDEO) {
        break;
      }
      const prev = kept[kept.length - 1];
      if (prev && job.start < prev.end) {
        continue;
      }
      kept.push(job);
    }
    return { hasStage: true, jobs: kept };
  }

  private async resolvedHtmlAnimationJobs(editId: string, outputMs: number): Promise<HtmlAnimationJob[]> {
    const decided = await this.decidedHtmlAnimationJobs(editId, outputMs);
    if (decided.hasStage) {
      return decided.jobs;
    }
    const effects = ((await this._stages.find(editId, 'plan_effects', ''))?.answer as { effects?: EffectItem[] } | null | undefined)?.effects;
    return htmlAnimationJobs(effects, outputMs / 1000);
  }

  // Step 11 (guide S7): the text call, one Haiku call from the trimmed transcript, the busy times and the Clef mood (sim:
  // run-textovertlay-suggets.py). The overlays it suggested are kept in the `plan_text` row for the variation and the plan. A failed call or
  // an answer that is no JSON of the shape is made again with the same request, by the activity's retry policy (3 tries, Q14); then the
  // edit fails and is refunded. `switches.text_overlays` off keeps no text and makes no call. A repeat of the step finds the row and does nothing.
  planText(editId: string) {
    return this.run(editId, 'text', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_text', ''))?.answer) {
        return;
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const request = edit.request as unknown as EditRequest | null | undefined;
      const switches = request?.switches;
      const keep = (overlays: unknown[], decision: string) =>
        this._stages
          .put({ editId, stage: 'plan_text', taskId: '', request: {}, answer: { overlays } as unknown as Prisma.InputJsonValue })
          // diagnosis trace (TSD-06): the overlays kept, next to their count
          .then(() => this.trace(edit, { step: 'text', kind: 'decision', payload: { decision, overlays: overlays.length, overlays_list: overlays } }));
      if (switches?.text_overlays === false) {
        return keep([], 'text_off');
      }
      const htmlAnimation = htmlAnimationEnabled({
        level: edit.level,
        switches,
        capabilities: request?.capabilities,
      });
      const decided = htmlAnimation ? await this.decidedHtmlAnimationJobs(editId, inputs.output_ms) : { hasStage: false, jobs: [] };
      const htmlAnimationWindows = decided.jobs.map((j): readonly [number, number] => [j.start, j.end]);
      const prompt = buildTextPrompt({
        words: inputs.sub.words,
        activity: activityRows(inputs.eventlog),
        clef: inputs.clef,
        moodToText: switches?.clef_mood_to_text !== false,
        ...(htmlAnimationWindows.length ? { htmlAnimationWindows } : {}),
      });
      const answer = await this._model.ask(edit, { step: 'text', call: 'text', prompt, timeoutMs: MODEL_CALL_TIMEOUT_MS, accept: parseOverlays });
      await keep(parseOverlays(answer), 'text_overlays');
    });
  }

  // Step 12 (guide S7): the effects call, from the trimmed transcript, the activity, the still stretches and the NO PICTURE times of the
  // layout, the menu of the level (sim: run.py). One plain Haiku call and, when a Clef profile gave speaker moments or a known mood, the Clef
  // call beside it; the Clef answer only adds to the plain one (`mergeEffects`), and a Clef call that fails or answers no JSON of the shape
  // leaves the plain answer. A failed plain call, or an answer that is no JSON of the shape, is made again with the same request by the
  // activity's retry policy (3 tries, Q14); then the edit fails and is refunded. The merged effects (and what the sim's `check` found, which
  // only reports) are kept in the `plan_effects` row for the variation and the plan. Basic has no picture parts in its prompt (Q27 a); a
  // picture the model names without them is dropped. A repeat of the step finds the row and does nothing.
  planEffects(editId: string) {
    return this.run(editId, 'effects', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_effects', ''))?.answer) {
        return;
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const request = edit.request as unknown as EditRequest;
      let registry: ReturnType<typeof buildRegistry>;
      try {
        registry = buildRegistry({ level: edit.level, switches: request.switches, capabilities: request.capabilities });
      } catch {
        throw ApplicationFailure.nonRetryable('The level of the edit is not known', 'ai_edit_level_unknown');
      }
      const htmlAnimation =
        htmlAnimationEnabled({ level: edit.level, switches: request.switches, capabilities: request.capabilities }) &&
        registry.allowed.has(HTML_ANIMATION_ID);
      const decided = htmlAnimation
        ? await this.decidedHtmlAnimationJobs(editId, inputs.output_ms)
        : { hasStage: false, jobs: [] as HtmlAnimationJob[] };
      const htmlAnimationWindows = decided.jobs.map((j): readonly [number, number] => [j.start, j.end]);
      const expMediaPrompt = process.env.AI_EDIT_EXP_MEDIA_PROMPT === '1';
      const expLineId = process.env.AI_EDIT_EXP_EFFECTS_LINE_ID === '1';
      const expClefTargeted = process.env.AI_EDIT_EXP_EFFECTS_CLEF_TARGETED === '1';
      const expPromptCache = process.env.AI_EDIT_EXP_PROMPT_CACHE === '1';
      const built = buildEffectsPrompts({
        registry,
        words: inputs.sub.words,
        eventlog: inputs.eventlog,
        cuts: inputs.cuts,
        tm: inputs.tm,
        clef: inputs.clef,
        moodToText: request.switches?.clef_mood_to_text !== false,
        expMediaPrompt,
        lineIdOnly: expLineId,
        htmlAnimation: false,
        ...(htmlAnimationWindows.length ? { htmlAnimationWindows } : {}),
      });
      const transcriptText = built.transcriptText ?? transcript(inputs.sub.words);
      const cachePrefix = expPromptCache ? effectsCachePrefix(built.plain) : undefined;
      // side by side as the sim does; a failure of the Clef call never fails the step. Both at effort low (owner 2026-12-15: low
      // gave the same edit as high for a fraction of the thinking; at high a call could spend its whole 64k budget and answer nothing)
      const plainCall = this._model.ask(edit, {
        step: 'effects',
        call: 'effects',
        effort: 'low',
        prompt: built.plain,
        ...(cachePrefix ? { cachePrefix } : {}),
        timeoutMs: MODEL_CALL_TIMEOUT_MS,
        accept: parsePlainEffects,
      });
      let plain: EffectItem[];
      let clefAnswer: string | null;
      if (expClefTargeted && built.clef) {
        plain = parsePlainEffects(await plainCall);
        if (expLineId) {
          plain = hydrateEffectLineIds(plain, transcriptText);
        }
        const targetedPrompt = buildTargetedClefPrompt(built, plain, { lineIdOnly: expLineId, expMediaPrompt, htmlAnimation: false });
        clefAnswer = await this._model
          .ask(edit, { step: 'effects', call: 'effects_clef', effort: 'low', prompt: targetedPrompt, timeoutMs: MODEL_CALL_TIMEOUT_MS })
          .then((text): string | null => text, (): string | null => null);
      } else {
        const clefCall = built.clef
          ? this._model
              .ask(edit, {
                step: 'effects',
                call: 'effects_clef',
                effort: 'low',
                prompt: built.clef,
                ...(cachePrefix ? { cachePrefix } : {}),
                timeoutMs: MODEL_CALL_TIMEOUT_MS,
              })
              .then((text): string | null => text, (): string | null => null)
          : Promise.resolve(null);
        plain = parsePlainEffects(await plainCall);
        if (expLineId) {
          plain = hydrateEffectLineIds(plain, transcriptText);
        }
        clefAnswer = await clefCall;
      }
      const rawClefItems = clefAnswer === null ? null : parseEffects(clefAnswer);
      const clefItems = rawClefItems && expLineId ? hydrateEffectLineIds(rawClefItems, transcriptText) : rawClefItems;
      // diagnosis trace (TSD-04): every Clef item merged or skipped, every picture dropped, every problem found, with its reason; trace only
      const candidatesLog = new CandidatesLog();
      const merged = clefItems ? mergeEffects(plain, clefItems, built.spans, built.context, built.mood, transcriptText, candidatesLog) : null;
      const withPictures = registry.allowed.has('icon') ? (merged?.merged ?? plain) : dropPictures(merged?.merged ?? plain, candidatesLog);
      const afterHtml =
        htmlAnimation && !decided.hasStage
          ? sanitizeHtmlAnimations(withPictures, built.context, candidatesLog)
          : dropHtmlAnimations(withPictures, candidatesLog);
      const kept =
        decided.hasStage && htmlAnimationWindows.length
          ? filterEffectsOffHtmlWindows(afterHtml, htmlAnimationWindows, new Set(registry.layers.get('facecam')?.keys()), candidatesLog)
          : afterHtml;
      const problems = checkEffects(kept, built.context, candidatesLog);
      await this._stages.put({
        editId,
        stage: 'plan_effects',
        taskId: '',
        request: {},
        answer: { effects: kept, clef_merge: merged?.info ?? null, problems } as unknown as Prisma.InputJsonValue,
      });
      await this.trace(edit, {
        step: 'effects',
        kind: 'decision',
        payload: {
          decision: 'effects',
          level: edit.level,
          exp_media_prompt: expMediaPrompt,
          ...(expLineId ? { exp_effects_line_id: true } : {}),
          ...(expClefTargeted ? { exp_effects_clef_targeted: true } : {}),
          ...(expPromptCache ? { exp_prompt_cache: true } : {}),
          plain: plain.length,
          clef_call: !built.clef ? 'none' : clefAnswer === null ? 'failed' : clefItems ? 'merged' : 'bad_shape',
          added: merged?.info.added.length ?? 0,
          skipped: merged?.info.skipped.length ?? 0,
          effects: kept.length,
          pictures_dropped: (merged?.merged ?? plain).length - withPictures.length,
          problems,
          // diagnosis trace (TSD-06): the effects kept, the Clef merge (added and skipped, with why) and the plain answer, without their spoken text
          effects_list: withoutWords(kept),
          clef_merge: merged?.info ?? null,
          plain_list: withoutWords(plain),
        },
      });
      await this.trace(edit, { step: 'effects', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
    });
  }

  // Step 12b (Heavy, `html_animations` + capability `html_animation`): generates self-contained HTML canvas animations from
  // `plan_effects` via Muse Ember with bounded concurrency (3), 1 retry on empty/invalid output or `MuseEmptyContentError`,
  // R2 upload + conflict-safe `AiEditAsset` upsert, and per-slot failure isolation so one bad slot never fails the edit.
  // Never traces customer scripts, `creative_direction`, or generated HTML.
  planHtmlAnimations(editId: string): Promise<HtmlAnimationPlanSummary> {
    return this.run(editId, 'html_animation', async () => {
      const edit = await this.job(editId);
      const existing = (await this._stages.find(editId, 'plan_html_animations', ''))?.answer as unknown as
        | Partial<HtmlAnimationPlanSummary>
        | null
        | undefined;
      if (existing && Array.isArray(existing.animations)) {
        return {
          animations: existing.animations,
          requested: typeof existing.requested === 'number' ? existing.requested : existing.animations.length,
          placed: typeof existing.placed === 'number' ? existing.placed : existing.animations.length,
          retried: typeof existing.retried === 'number' ? existing.retried : 0,
          dropped: typeof existing.dropped === 'number' ? existing.dropped : 0,
        };
      }

      const empty: HtmlAnimationPlanSummary = { animations: [], requested: 0, placed: 0, retried: 0, dropped: 0 };
      const keep = async (summary: HtmlAnimationPlanSummary, decision: string, payload?: object) => {
        await this._stages.put({
          editId,
          stage: 'plan_html_animations',
          taskId: '',
          request: {},
          answer: summary as unknown as Prisma.InputJsonValue,
        });
        await this.trace(edit, {
          step: 'html_animation',
          kind: 'decision',
          payload: {
            decision,
            requested: summary.requested,
            placed: summary.placed,
            retried: summary.retried,
            dropped: summary.dropped,
            ...payload,
          },
        });
        return summary;
      };

      const request = edit.request as unknown as EditRequest | null | undefined;
      if (
        !htmlAnimationEnabled({
          level: edit.level,
          switches: request?.switches,
          capabilities: request?.capabilities,
        })
      ) {
        return keep(empty, 'html_animations_off', { reason_code: 'disabled' });
      }

      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const outputMs = inputs.output_ms;
      const jobs = await this.resolvedHtmlAnimationJobs(editId, outputMs);
      if (!jobs.length) {
        return keep(empty, 'html_animations_none', { reason_code: 'no_jobs' });
      }
      if (!this._assets) {
        return keep(
          { animations: [], requested: jobs.length, placed: 0, retried: 0, dropped: jobs.length },
          'html_animations_skipped',
          { reason_code: 'assets_service_unavailable' }
        );
      }

      const assets = this._assets;
      type SlotTrace = {
        slot_index: number;
        retried: boolean;
        outcome: 'placed' | 'dropped';
        reason_code?: string;
        error_class?: string;
        asset_id?: string;
        hash?: string;
        start_ms?: number;
        end_ms?: number;
      };
      type SlotResult =
        | { ok: true; retried: boolean; placed: PlacedHtmlAnimation; slot: SlotTrace }
        | { ok: false; retried: boolean; slot: SlotTrace };

      const settled = await mapWithConcurrency(jobs, HTML_ANIM_CONCURRENCY, async (job, idx): Promise<SlotResult> => {
        const startMs = pyRound(job.start * 1000);
        const nextStartMs = idx + 1 < jobs.length ? pyRound(jobs[idx + 1].start * 1000) : undefined;
        let endMs = pyRound(job.end * 1000);
        if (endMs - startMs < HTML_ANIM_MIN_MS) {
          endMs = startMs + HTML_ANIM_MIN_MS;
        } else if (endMs - startMs > HTML_ANIM_MAX_MS) {
          endMs = startMs + HTML_ANIM_MAX_MS;
        }
        const windowMs = endMs - startMs;
        if (
          startMs < 0 ||
          windowMs < HTML_ANIM_MIN_MS ||
          windowMs > HTML_ANIM_MAX_MS ||
          endMs > outputMs ||
          (nextStartMs !== undefined && endMs > nextStartMs)
        ) {
          return {
            ok: false,
            retried: false,
            slot: { slot_index: job.index, retried: false, outcome: 'dropped', reason_code: 'invalid_rounded_window' },
          };
        }

        const prompt = buildHtmlAnimationPrompt({
          creativeDirection: job.creative_direction,
          durationSec: job.duration_s,
          width: HTML_ANIM_WIDTH,
          height: HTML_ANIM_HEIGHT,
          fps: HTML_ANIM_FPS,
        });

        const tryGenerate = async (
          call: 'html_animation' | 'html_animation_retry',
          userPrompt: string
        ): Promise<{ ok: boolean; html?: string; retryable?: boolean; reason?: string; errorClass?: string }> => {
          let answer: string;
          try {
            answer = await this._model.ask(edit, {
              step: 'html_animation',
              call,
              provider: 'meta',
              model: MUSE_CHAT_DEFAULT_MODEL,
              effort: 'medium',
              system: prompt.system,
              prompt: userPrompt,
              timeoutMs: MODEL_CALL_TIMEOUT_MS,
            });
          } catch (err) {
            const errorClass = (err as Error)?.name ?? 'Error';
            if (err instanceof MuseEmptyContentError) {
              return { ok: false, retryable: true, reason: 'empty_content', errorClass };
            }
            return { ok: false, retryable: false, reason: 'model_error', errorClass };
          }
          const html = extractHtml(answer);
          if (!html) {
            return { ok: false, retryable: true, reason: 'empty_html' };
          }
          const check = validateAnimationHtml(html);
          if (!check.ok) {
            return { ok: false, retryable: true, reason: (check as { ok: false; reason: string }).reason };
          }
          return { ok: true, html };
        };

        let retried = false;
        let gen = await tryGenerate('html_animation', prompt.user);
        if (!gen.ok && gen.retryable) {
          retried = true;
          const retryPrompt = `${prompt.user}\n\nYour previous output failed validation (${gen.reason}). Fix that error and output ONLY the complete valid HTML5 document.`;
          gen = await tryGenerate('html_animation_retry', retryPrompt);
        }
        if (!gen.ok || !gen.html) {
          return {
            ok: false,
            retried,
            slot: {
              slot_index: job.index,
              retried,
              outcome: 'dropped',
              reason_code: gen.reason ?? 'empty_html',
              ...(gen.errorClass ? { error_class: gen.errorClass } : {}),
            },
          };
        }

        const hash32 = hashHtml(gen.html);
        const nativeDurationMs = Math.min(HTML_ANIM_MAX_MS, Math.max(HTML_ANIM_MIN_MS, pyRound(job.duration_s * 1000)));
        let saved: { assetId: string; url: string };
        try {
          saved = await assets.saveHtmlAnimation({
            html: gen.html,
            hash32,
            durationMs: nativeDurationMs,
            width: HTML_ANIM_WIDTH,
            height: HTML_ANIM_HEIGHT,
          });
        } catch (err) {
          return {
            ok: false,
            retried,
            slot: {
              slot_index: job.index,
              retried,
              outcome: 'dropped',
              reason_code: 'storage_failed',
              error_class: (err as Error)?.name ?? 'Error',
              hash: hash32,
            },
          };
        }

        return {
          ok: true,
          retried,
          placed: {
            assetId: saved.assetId,
            url: saved.url,
            start_ms: startMs,
            end_ms: endMs,
            native_duration_ms: nativeDurationMs,
            width: HTML_ANIM_WIDTH,
            height: HTML_ANIM_HEIGHT,
            fade_ms: HTML_ANIM_DEFAULT_FADE_MS,
            reason: 'html_animation',
          },
          slot: {
            slot_index: job.index,
            retried,
            outcome: 'placed',
            asset_id: saved.assetId,
            hash: hash32,
            start_ms: startMs,
            end_ms: endMs,
          },
        };
      });

      const animations: PlacedHtmlAnimation[] = [];
      const slots: SlotTrace[] = [];
      let retriedCount = 0;
      let droppedCount = 0;
      for (let i = 0; i < settled.length; i++) {
        const res = settled[i];
        if (res.status === 'fulfilled') {
          if (res.value.retried) {
            retriedCount += 1;
          }
          slots.push(res.value.slot);
          if (res.value.ok) {
            animations.push(res.value.placed);
          } else {
            droppedCount += 1;
          }
        } else {
          droppedCount += 1;
          slots.push({
            slot_index: jobs[i].index,
            retried: false,
            outcome: 'dropped',
            reason_code: 'unexpected_error',
            error_class: (res.reason as Error)?.name ?? 'Error',
          });
        }
      }
      animations.sort((a, b) => a.start_ms - b.start_ms || a.end_ms - b.end_ms);

      return keep(
        {
          animations,
          requested: jobs.length,
          placed: animations.length,
          retried: retriedCount,
          dropped: droppedCount,
        },
        'html_animations',
        { slots }
      );
    });
  }

  // Step 13 (Heavy, `apply_broll`): the B-roll call, from the trimmed transcript and one fact line per allowed chunk (sim: broll.py:run), made beside the
  // effects call. Its choices are kept in the `plan_broll` row; `planBroll` then picks and asks for one clip at a time. The step never stops the edit
  // (S10): no Pexels key, no chunk, a layout that cannot be read, or a failed call keep no choice and the edit goes on without B-roll. A bad answer is
  // read as the sim reads it (no choice), never asked again. A repeat of the step finds the row and does nothing.
  planBrollCall(editId: string) {
    return this.run(editId, 'broll', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_broll', ''))?.answer) {
        return;
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const state = newBrollState(inputs.output_ms);
      const keep = (decision: string, payload?: object) =>
        this._stages
          .put({ editId, stage: 'plan_broll', taskId: '', request: {}, answer: state as unknown as Prisma.InputJsonValue })
          .then(() => this.trace(edit, { step: 'broll', kind: 'decision', payload: { decision, max: state.max, ...payload } }));
      if (!this._pexels.isConfigured()) {
        return keep('broll_off', { reason_code: 'not_configured' });
      }
      const words = spokenWords(inputs.sub.words);
      const request = edit.request as unknown as EditRequest | null | undefined;
      const htmlAnimation = htmlAnimationEnabled({
        level: edit.level,
        switches: request?.switches,
        capabilities: request?.capabilities,
      });
      const excludedMs: Array<[number, number]> = [];
      if (htmlAnimation) {
        for (const job of await this.resolvedHtmlAnimationJobs(editId, inputs.output_ms)) {
          excludedMs.push([pyRound(job.start * 1000), pyRound(job.end * 1000)]);
        }
      }
      const rawRows = brollChunks(words, inputs.output_ms);
      const rows = excludedMs.length ? brollChunks(words, inputs.output_ms, excludedMs) : rawRows;
      const excludedCount = rawRows.length - rows.length;
      if (!rows.length) {
        const excludedAll = rawRows.length > 0 && excludedCount > 0;
        state.log.push(
          excludedAll
            ? `all ${rawRows.length} candidate chunks overlap html_animation windows (${excludedMs.length}): no chunks, no model call`
            : `the middle (${formatG(BROLL_START_GUARD_S)} s to ${formatG(inputs.output_ms / 1000 - BROLL_END_GUARD_S)} s) is shorter than ${formatG(MIDDLE_MIN_MS / 1000)} s or holds no whole sentence: no chunks, no model call`
        );
        return keep('broll_none', {
          reason_code: excludedAll ? 'excluded_by_html_animation' : 'no_chunks',
          ...(excludedMs.length ? { html_animation_excluded_count: excludedCount } : {}),
        });
      }
      const layout = layoutOf(inputs.eventlog, words);
      if (!layout) {
        return keep('broll_off', { reason_code: 'layout_unreadable' });
      }
      for (const chunk of rows) {
        chunk.facts = factLine(layout, chunk.start_ms, chunk.end_ms);
      }
      const expMediaPrompt = process.env.AI_EDIT_EXP_MEDIA_PROMPT === '1';
      let answer: string;
      try {
        answer = await this._model.ask(edit, {
          step: 'broll',
          call: 'broll',
          prompt: buildBrollPrompt(words, rows, state.max, expMediaPrompt),
          timeoutMs: MODEL_CALL_TIMEOUT_MS,
        });
      } catch (err) {
        return keep('broll_off', { reason_code: 'model_call_failed', error_class: (err as Error)?.name ?? 'Error' });
      }
      Object.assign(state, parseBroll(answer, rows, words, sentenceSpans(words), state.max, { allowAboveThreshold: expMediaPrompt }));
      await keep('broll_choices', {
        exp_media_prompt: expMediaPrompt,
        ...(excludedMs.length ? { html_animation_excluded_count: excludedCount } : {}),
        chunks: state.chunks.length,
        needing: state.chunks.filter((c) => c.needs_broll).length,
        choices: state.choices.length,
        rejected: state.rejected,
      });
    });
  }

  // Steps 13-14, one round trip per clip (Q11 a, the sim's `used` set): settles the phone's answer to the task `answeredTaskId` (a `cut_broll` task: a
  // clip that was cut is kept and its Pexels id is used from now on, any other answer leaves that choice without a clip), then picks the clip of the
  // next choice (Pexels search `show`, then `show_backup`; none usable skips the choice) and answers it as the next `cut_broll` task with one item, or
  // null when no choice is left. Nothing here stops the edit (S10). Everything is read from the `plan_broll` row and written back once at the end,
  // so a repeat of the step settles nothing twice and asks for the same clip again.
  planBroll(editId: string, answeredTaskId?: string): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this.run(editId, 'broll', async () => {
      const edit = await this.job(editId);
      const state = brollStateOf((await this._stages.find(editId, 'plan_broll', ''))?.answer);
      if (!state) {
        throw ApplicationFailure.nonRetryable('The B-roll choices are missing', 'ai_edit_broll_missing');
      }
      // diagnosis trace (TSD-05): what the phone's cut was settled as, every Pexels result looked at, every choice left without a clip; trace only (never
      // kept in the state row)
      const candidatesLog = new CandidatesLog();
      if (answeredTaskId !== undefined && state.pending) {
        const result = (await this._stages.find(editId, 'broll-results', answeredTaskId))?.request as unknown as { clips?: PhoneClip[] } | undefined;
        const chunk = state.pending.chunk;
        const settled = state.answered.length;
        settleClip(state, answeredTaskId, result?.clips, candidatesLog);
        if (state.answered.length > settled) {
          await this.trace(edit, {
            step: 'broll',
            kind: 'decision',
            // diagnosis trace (TSD-06): the clips the phone reported for the task (`phone_clips`), as it sent them
            payload: { decision: state.clips[chunk] ? 'broll_cut' : 'broll_not_cut', chunk, used: state.used.length, ...(state.clips[chunk] ? {} : { why: state.skipped[state.skipped.length - 1]?.why }), phone_clips: result?.clips ?? null },
          });
        }
      }
      const logged = state.log.length;
      // a step that already picked (and was tried again) asks for the same clip again
      const item = state.pending ? state.pending.item : await pickNext(state, (query) => this._pexels.search(query), candidatesLog);
      await this._stages.put({ editId, stage: 'plan_broll', taskId: '', request: {}, answer: state as unknown as Prisma.InputJsonValue });
      await this.trace(edit, {
        step: 'broll',
        kind: 'decision',
        // diagnosis trace (TSD-06): the whole cut_broll item sent to the phone (`item`), next to its chunk, Pexels id and number
        payload: { decision: item ? 'broll_pick' : 'broll_done', ...(item ? { chunk: item.chunk, pexels_id: item.pexels_id, n: item.n, item } : { clips: Object.keys(state.clips).length, skipped: state.skipped.length }), log: state.log.slice(logged) },
      });
      if (candidatesLog.rows.length) {
        await this.trace(edit, { step: 'broll', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
      }
      return { ask: item ? { kind: 'cut_broll', items: [item] } : null };
    });
  }

  // Step 15 (guide S7, Q12 b): the variation call, made while the phone cuts the B-roll and the pictures are searched. The core decisions (the text overlays of
  // `plan_text` and the effects of `plan_effects`, ids t1.. and e1.., moved onto their anchor words) go to one Haiku call that chooses how each looks; code keeps
  // only the allowed values (sim: run-variation.py). The items with their variation are kept in the `plan_variation` row for the plan. A failed call, or an
  // answer that is no JSON of the shape, is made again with the same request by the activity's retry policy (3 tries, Q14); then the edit fails and is refunded.
  // A repeat of the step finds the row and does nothing.
  planVariation(editId: string) {
    return this.run(editId, 'variation', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_variation', ''))?.answer) {
        return;
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      if (!inputs) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const overlays = ((await this._stages.find(editId, 'plan_text', ''))?.answer as { overlays?: TextOverlay[] } | null | undefined)?.overlays;
      const effects = ((await this._stages.find(editId, 'plan_effects', ''))?.answer as { effects?: EffectItem[] } | null | undefined)?.effects;
      if (!Array.isArray(overlays) || !Array.isArray(effects)) {
        throw ApplicationFailure.nonRetryable('The text and effects decisions are missing', 'ai_edit_plan_decisions_missing');
      }
      const request = edit.request as unknown as EditRequest;
      let registry: ReturnType<typeof buildRegistry>;
      try {
        registry = buildRegistry({ level: edit.level, switches: request.switches, capabilities: request.capabilities });
      } catch {
        throw ApplicationFailure.nonRetryable('The level of the edit is not known', 'ai_edit_level_unknown');
      }
      const words = spokenWords(inputs.sub.words);
      const timingNotes: string[] = [];
      // diagnosis trace (TSD-04): the motion gaps kept, the items left out, the options offered and every choice validated; trace only
      const candidatesLog = new CandidatesLog();
      const core = coreItems(
        { overlays, effects, words, layout: layoutOf(inputs.eventlog, words), punchMs: punchTimes(inputs.cuts, inputs.tm), limitS: registry.stillLimitS },
        timingNotes,
        candidatesLog
      );
      const text = phoneTextOptions(request.capabilities);
      const { items, options, prompt } = prepareVariation(core, text, candidatesLog);
      const answer = await this._model.ask(edit, { step: 'variation', call: 'variation', prompt, timeoutMs: MODEL_CALL_TIMEOUT_MS, accept: parseChoices });
      const variationNotes: string[] = [];
      applyChoices(items, options, parseChoices(answer), variationNotes, candidatesLog);
      const kept: VariationAnswer = {
        palette: CONTRACT_MIRROR.palette.multi,
        color_names: COLOR_NAMES,
        items,
        timing_notes: timingNotes,
        variation_notes: variationNotes,
      };
      await this._stages.put({ editId, stage: 'plan_variation', taskId: '', request: {}, answer: kept as unknown as Prisma.InputJsonValue });
      await this.trace(edit, {
        step: 'variation',
        kind: 'decision',
        payload: {
          decision: 'variation',
          level: edit.level,
          items: items.length,
          texts: items.filter((i) => i.kind === 'text').length,
          timing_notes: timingNotes,
          variation_notes: variationNotes,
          // diagnosis trace (TSD-06): the items with their variation, and the options each was offered (by item id; a Map is no JSON)
          items_list: items,
          options: Object.fromEntries(options),
        },
      });
      await this.trace(edit, { step: 'variation', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
    });
  }

  // Steps 17-19 (Standard, Heavy): one round of the pictures (`AiVideoEditPicturesService`). Round 0 searches (beside the variation); a later round
  // reads the phone's answer to the task `answeredTaskId` (`check_icons` or `measure_pictures`) and goes on: the picks, then the measures. Answers
  // the next task, or null when the pictures are done. The placement on the top band (Step 20) is `PlanBuild.placePictures`, run by `planBuild`
  // from the `plan_pictures` row (`picturesStateOf`, `assetForOf`, `measuredPictureOf`).
  planPictures(editId: string, round: number, answeredTaskId?: string): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this.run(editId, 'pictures', () => this._pictures.round(editId, round, answeredTaskId));
  }

  // Steps 16-24: the plan, to its end (sim: build-plan.py, `build_with_picture_priority`): the decisions of the variation, the pictures the phone measured and
  // the B-roll it cut, built into the plan on the 9:16 layout (the pictures on the top band, the texts, the late guards, the B-roll, the picture-priority passes).
  // The plan, its placement table, the pictures table and the smooth-zoom report are kept in the `plan_build` row for the gates and the answer; the build log
  // goes to the trace only. The plan is no phone answer yet (`edit.plan` is set by `answerPlan`). A repeat of the step finds the row and does nothing.
  planBuild(editId: string) {
    return this.run(editId, 'build', async () => {
      const edit = await this.job(editId);
      if ((await this._stages.find(editId, 'plan_build', ''))?.answer) {
        return;
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      const variation = variationOf((await this._stages.find(editId, 'plan_variation', ''))?.answer);
      if (!inputs || !variation) {
        throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
      }
      const request = edit.request as unknown as EditRequest;
      const registry = this.registryOf(edit);
      // no pictures row (Basic, or the pictures are off): no picture has an asset; no B-roll row: no clip
      const pictures = picturesStateOf((await this._stages.find(editId, 'plan_pictures', ''))?.answer);
      const htmlOn = htmlAnimationEnabled({
        level: edit.level,
        switches: request.switches,
        capabilities: request.capabilities,
      });
      const rawHtmlAnimations = htmlOn
        ? ((await this._stages.find(editId, 'plan_html_animations', ''))?.answer as { animations?: unknown } | null | undefined)?.animations
        : undefined;
      const htmlAnimations = Array.isArray(rawHtmlAnimations) ? (rawHtmlAnimations as PlacedHtmlAnimation[]) : [];
      // diagnosis trace (TSD-04): the switches, guards, texts, layout, code variations, B-roll and picture-priority passes of the kept build; trace only
      const candidatesLog = new CandidatesLog();
      const buildInput = buildInputOf(inputs, variation, request.switches, registry.ecOn, {}, candidatesLog);
      if (htmlAnimations.length) {
        buildInput.htmlAnimations = htmlAnimations;
      }
      const built = buildWithPicturePriority(
        {
          input: buildInput,
          assetFor: pictures ? assetForOf(pictures) : () => false,
          measureOf: pictures ? measuredPictureOf(pictures) : () => null,
          broll: brollStateOf((await this._stages.find(editId, 'plan_broll', ''))?.answer),
          meta: { sessionId: edit.sessionId, level: edit.level, contractVersion: CONTRACT_MIRROR.contract_version },
          cuts: { source_ms: inputs.source_ms, output_ms: inputs.output_ms, cuts: inputs.cuts, tm: inputs.tm },
        },
        undefined,
        candidatesLog
      );
      if (htmlOn) {
        const decided = await this.decidedHtmlAnimationJobs(editId, inputs.output_ms);
        const missingSlots = decided.jobs
          .map((job) => ({ start_ms: pyRound(job.start * 1000), end_ms: pyRound(job.end * 1000) }))
          .filter(
            ({ start_ms, end_ms }) =>
              !htmlAnimations.some((a) => Number.isFinite(a?.start_ms) && Number.isFinite(a?.end_ms) && a.start_ms < end_ms && start_ms < a.end_ms)
          );
        if (missingSlots.length) {
          placeFallbackForMissingHtmlAnimations(built.plan, missingSlots, inputs.output_ms, built.log);
        }
      }
      await this._stages.put({
        editId,
        stage: 'plan_build',
        taskId: '',
        request: {},
        answer: {
          plan: built.plan,
          placement: built.placement,
          // jsonb keeps no key order: the gates read the placement table in the build's order (`placementInOrder`)
          placement_order: Object.keys(built.placement),
          pictures: built.pictures,
          smooth_zoom: built.smooth_zoom,
        } as unknown as Prisma.InputJsonValue,
      });
      await this.trace(edit, {
        step: 'build',
        kind: 'decision',
        payload: {
          decision: 'plan',
          level: edit.level,
          items: built.plan.items.length,
          assets: built.plan.assets.length,
          pictures_placed: built.pictures.filter((p) => p.status !== 'left out').length,
          pictures_left_out: built.pictures.filter((p) => p.status === 'left out').length,
          shrunk: built.smooth_zoom?.shrunk ?? {},
          log: built.log,
          // diagnosis trace (TSD-06): what the `plan_build` row keeps: the plan, its placement table (and its order: jsonb keeps none), the pictures table, the smooth zoom
          plan: built.plan,
          placement: built.placement,
          placement_order: Object.keys(built.placement),
          pictures: built.pictures,
          smooth_zoom: built.smooth_zoom,
        },
      });
      await this.trace(edit, { step: 'build', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
    });
  }

  // Step 25: the server's gates on the plan (sim: `run-all.py:gates`, `check-word-sync.py` and `check-layout.py`), on what the build kept. The lines the sim prints
  // go to the trace; a failing gate stops the edit with a failure that is not retried (Q15 a): the workflow fails it and gives the credits back, the trace stays
  // for the developer. A repeat of the step runs the same gates on the same rows.
  checkGates(editId: string) {
    return this.run(editId, 'gates', async () => {
      const edit = await this.job(editId);
      const { built, inputs, variation } = await this.builtPlan(editId);
      const request = edit.request as unknown as EditRequest;
      const result = runGates({
        decisions: variation.items as unknown as Decision[],
        plan: built.plan,
        placement: placementInOrder(built.placement, built.placement_order),
        eventlog: inputs.eventlog as unknown as LayoutEventLog,
        words: inputs.sub.words,
        cutPoints: cutPointsOf(inputs.cuts, inputs.tm),
        // the clips the phone cut (sim: the clip files of the run's folder)
        cutAssets: new Set(Object.values(brollStateOf((await this._stages.find(editId, 'plan_broll', ''))?.answer)?.clips ?? {}).map((clip) => clip.asset_id)),
        stillLimitS: this.registryOf(edit).stillLimitS,
        firstSecondGuard: request.switches?.first_second_guard !== false,
      });
      await this.trace(edit, {
        step: 'gates',
        kind: 'output',
        ok: result.ok,
        payload: {
          decision: result.ok ? 'gates_passed' : 'gates_failed',
          word_sync: result.wordSync.lines,
          layout: result.layout.lines,
          fails: [...result.wordSync.fails, ...result.layout.fails],
          // diagnosis trace (TSD-06): each gate's own verdict (`runGates` has these two gates; every line of both is above)
          word_sync_ok: result.wordSync.ok,
          layout_ok: result.layout.ok,
        },
      });
      if (!result.ok) {
        await this._stages.put({
          editId,
          stage: 'plan_gates',
          taskId: '',
          request: {},
          answer: {
            ok: false,
            word_sync_ok: result.wordSync.ok,
            layout_ok: result.layout.ok,
            fails: [...result.wordSync.fails, ...result.layout.fails],
            word_sync_fails: result.wordSync.fails,
            layout_fails: result.layout.fails,
          } as unknown as Prisma.InputJsonValue,
        });
        throw ApplicationFailure.nonRetryable(failureText(result), 'ai_edit_gate_failed');
      }
    });
  }

  // Step 25: answers the `plan` row of the poll with the plan the build kept (plan.json, its assets inside; `PlanParser` reads `plan.assets`), once the gates
  // passed. `edit.plan` stays unset until the end (the old READY path). Writing the row again replaces the same row.
  answerPlan(editId: string) {
    return this.run(editId, 'plan', async () => {
      const edit = await this.job(editId);
      const { built } = await this.builtPlan(editId);
      await this._stages.put({ editId, stage: 'plan', taskId: '', request: {}, answer: built.plan as unknown as Prisma.InputJsonValue });
      await this.trace(edit, {
        step: 'plan',
        kind: 'decision',
        payload: { decision: 'plan_answered', items: built.plan.items.length, assets: built.plan.assets.length },
      });
    });
  }

  // What the build kept (`plan_build`) with the plan inputs and the variation it was built from; none of them is a reason retrying can change.
  private async builtPlan(editId: string) {
    const built = (await this._stages.find(editId, 'plan_build', ''))?.answer as unknown as
      | { plan: PlanDoc; placement: Placement; placement_order?: string[] }
      | null
      | undefined;
    const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
    const variation = variationOf((await this._stages.find(editId, 'plan_variation', ''))?.answer);
    if (!built?.plan || !inputs || !variation) {
      throw ApplicationFailure.nonRetryable('The plan is missing', 'ai_edit_plan_inputs_missing');
    }
    return { built, inputs, variation };
  }

  // The effect registry of the edit's level and switches; a level the edit does not know is a reason retrying cannot change.
  private registryOf(edit: { level: string; request: Prisma.JsonValue }) {
    const request = edit.request as unknown as EditRequest;
    try {
      return buildRegistry({ level: edit.level, switches: request.switches, capabilities: request.capabilities });
    } catch {
      throw ApplicationFailure.nonRetryable('The level of the edit is not known', 'ai_edit_level_unknown');
    }
  }

  // Steps 29-30 (guide S7): the sound calls after the phone's `sound-request` (task id `taskId`: the render's length and the voice loudness). The
  // moments call (not at Basic; `switches.sound_effects`) and the music call (`switches.music_bed`) run side by side, as the sim's; code snaps each moment
  // onto its word or visual and picks a library file for it with `Random(seed)`, and shortlists the music tracks and puts the best five in the order
  // `Random(seed + 1)` gives (seed = crc32(edit id) % 100000, Q20). What was picked is kept in the `sound_picks` row; the answer is the `measure_openings`
  // task for the phone (the candidates in order), or null when there is no music to check. A failed call, or an answer that is no JSON of the shape, is
  // made again with the same request by the activity's retry policy (3 tries, Q14); then the edit fails and is refunded. Without
  // AI_EDIT_SOUNDS_BASE_URL no file can be served: the edit has no sound (traced), as an edit without Clef or B-roll keys. A repeat of the step finds
  // the row and answers the same task.
  soundCalls(editId: string, taskId: string): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this.run(editId, 'sound', async () => {
      const edit = await this.job(editId);
      const kept = soundPicksOf((await this._stages.find(editId, 'sound_picks', ''))?.answer);
      if (kept) {
        return { ask: kept.ask };
      }
      const asked = (await this._stages.find(editId, 'sound-request', taskId))?.request as unknown as { duration_s?: number; voice_lufs?: number } | undefined;
      if (typeof asked?.duration_s !== 'number' || typeof asked?.voice_lufs !== 'number') {
        throw ApplicationFailure.nonRetryable('The sound request is missing', 'ai_edit_sound_request_missing');
      }
      const { built, inputs } = await this.builtPlan(editId);
      const request = edit.request as unknown as EditRequest;
      const flow = soundFlowOf({ level: edit.level, switches: request.switches, options: request.options });
      const seed = soundSeedOf(edit.id);
      const durationS = asked.duration_s;
      const picks: SoundPicks = {
        seed,
        duration_s: durationS,
        voice_lufs: asked.voice_lufs,
        cap: effectCap(durationS),
        effects: [],
        dropped: [],
        notes: [],
        clef_sfx: [],
        shortlist: null,
        ask: null,
      };
      const keep = async (decision: string, payload?: object) => {
        await this._stages.put({ editId, stage: 'sound_picks', taskId: '', request: { task_id: taskId }, answer: picks as unknown as Prisma.InputJsonValue });
        await this.trace(edit, { step: 'sound', kind: 'decision', payload: { decision, seed, ...payload } });
        return { ask: picks.ask };
      };
      const base = soundBaseUrlOf(process.env.AI_EDIT_SOUNDS_BASE_URL);
      if (!base) {
        this._logger.warn('AI_EDIT_SOUNDS_BASE_URL is not set: the edit has no sound');
        return keep('sound_off', { reason_code: 'base_url_missing' });
      }
      if (!flow.effects && !flow.music) {
        return keep('sound_off', { reason_code: 'switches_off' });
      }

      const lib = soundLibrary();
      const lists = closedLists(lib);
      const tags = flow.clefTags ? clefTags() : noClefTags();
      // diagnosis trace (TSD-03): every option each sound choice looked at and why it lost; trace only, the picks do not read it
      const candidatesLog = new CandidatesLog();
      libraryPoolLog(candidatesLog);
      const words = spokenWords(inputs.sub.words);
      const transcribed = transcript(inputs.sub.words);
      const vis = soundVisuals(built.plan.items as unknown as SoundPlanItem[]);
      // the Clef profile in output time (sim: sound.py PROFILE; null without Clef)
      const momentsText = flow.effects ? momentsPrompt(lists.sfx, picks.cap, transcribed, visualLines(vis), clefMoodPeakLines(inputs.clef)) : null;
      const musicText = flow.music ? musicPrompt(lists.music, transcribed, clefMusicLine(inputs.clef)) : null;
      const [momentsAnswer, musicAnswerText] = await Promise.all([
        momentsText === null ? null : this._model.ask(edit, { step: 'sound', call: 'moments', prompt: momentsText, timeoutMs: MODEL_CALL_TIMEOUT_MS, accept: parseMoments }),
        musicText === null ? null : this._model.ask(edit, { step: 'sound', call: 'music', prompt: musicText, timeoutMs: MODEL_CALL_TIMEOUT_MS, accept: parseMusic }),
      ]);

      const rngFx = new PyRandom(seed);
      const rngMu = new PyRandom(seed + 1);
      const ctx: PlaceContext = {
        words,
        vis,
        drawing: drawingWindows(activityRows(inputs.eventlog)),
        cutPointsS: punchTimes(inputs.cuts, inputs.tm).map((p) => p / 1000),
        durationS,
      };
      const rawMoments = momentsAnswer === null ? [] : parseMoments(momentsAnswer);
      const placedMoments = placeMoments(rawMoments, lists.sfx, ctx, picks.notes, candidatesLog);
      const visEffect = new Map(vis.map((v) => [v.id, v.effect]));
      for (const m of placedMoments.kept) {
        if (m.visual_id) {
          m.visual_effect = visEffect.get(m.visual_id);
        }
      }
      const dropped: DroppedMoment[] = placedMoments.dropped;
      const clefSfx: ClefLogRow[] = [];
      const placed = pickEffects(
        placedMoments.kept,
        { lib, tags, spans: speechSpans(words), durationS, drawing: ctx.drawing, cutPointsS: ctx.cutPointsS },
        rngFx,
        dropped,
        picks.notes,
        clefSfx,
        candidatesLog
      );
      picks.effects = placed.map((p) => effectRow(p, asked.voice_lufs as number));
      picks.dropped = dropped;
      picks.clef_sfx = clefSfx;
      if (musicAnswerText !== null) {
        picks.shortlist = musicShortlist(parseMusic(musicAnswerText), lib, tags, durationS, rngMu, picks.notes, candidatesLog);
        const items = picks.shortlist.candidates.map((candidate) => {
          const f = lib.music.find((item) => item.id === candidate.id)!;
          return {
            file_id: f.id,
            url: soundUrlOf(base, f),
            sha256: f.sha256,
            start_s: candidate.start_s,
            beat_ms: f.beat_ms || 0,
            loop_end_ms: f.loop_end_ms || f.duration_ms,
            duration_ms: f.duration_ms,
          };
        });
        picks.ask = items.length ? { kind: 'measure_openings', items } : null;
      }
      await this.trace(edit, { step: 'sound', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
      return keep('sound_picks', {
        moments_asked: momentsAnswer === null ? null : rawMoments.length,
        moments_kept: placedMoments.kept.length,
        effects: picks.effects.length,
        music_candidates: picks.shortlist?.candidates.length ?? null,
        // diagnosis trace (TSD-06): the whole picks as computed, as the `sound_picks` row keeps them
        picks,
      });
    });
  }

  // Step 31 (guide S7), Q19: the music opening rule and the `sound` row of the poll, after the phone's `music-openings` (task id `answeredTaskId`, when
  // the music was asked): the first candidate whose opening is within 3 dB of its body wins, else the closest. The `sound` row (guide S6 item 9) has the
  // effects and the music with the numbers of the mix, each file's URL and sha256, and the inhales to turn down (output seconds); no envelope (Q22 a).
  // The sim's whole `sounds.json` record goes to the trace. Writing the row again replaces the same row.
  soundAnswer(editId: string, answeredTaskId?: string) {
    return this.run(editId, 'sound', async () => {
      const edit = await this.job(editId);
      const picks = soundPicksOf((await this._stages.find(editId, 'sound_picks', ''))?.answer);
      if (!picks) {
        throw ApplicationFailure.nonRetryable('The sound picks are missing', 'ai_edit_sound_picks_missing');
      }
      const inputs = planInputsOf((await this._stages.find(editId, 'plan_inputs', ''))?.answer);
      const request = edit.request as unknown as EditRequest;
      const flow = soundFlowOf({ level: edit.level, switches: request.switches, options: request.options });
      const tags = flow.clefTags ? clefTags() : noClefTags();
      const lib = soundLibrary();
      const base = soundBaseUrlOf(process.env.AI_EDIT_SOUNDS_BASE_URL);
      const notes = [...picks.notes];
      const answer: SoundAnswer = {
        seed: picks.seed,
        effects: [],
        music: null,
        inhales_ducked_s: inhalesDucked(inputs?.inhales_kept_src, inputs?.tm ?? null),
      };
      let music: ReturnType<typeof musicRow> | null = null;
      if (base) {
        answer.effects = picks.effects.map((row) => {
          const item = lib.sfx.find((f) => f.id === row.file_id)!;
          return effectAnswer(row, item, soundUrlOf(base, item));
        });
        if (picks.shortlist) {
          const openingsRow = answeredTaskId
            ? ((await this._stages.find(editId, 'music-openings', answeredTaskId))?.request as unknown as {
                openings?: MusicOpening[];
                skipped?: SkippedMusicCandidate[];
              } | undefined)
            : undefined;
          const openings = openingsRow?.openings ?? [];
          const skipped = openingsRow?.skipped ?? [];
          const candidatesLog = new CandidatesLog();
          const choice = chooseOpening(picks.shortlist, lib, openings, candidatesLog, skipped);
          await this.trace(edit, { step: 'sound', kind: 'decision', payload: { decision: 'candidates', rows: candidatesLog.rows } });
          if (skipped.length > 0) {
            const total = picks.shortlist.candidates.length;
            const majority = skipped.length * 2 >= total;
            const summary = skipped
              .map((s) => `${s.file_id}:${s.reason}${s.status !== undefined ? `(${s.status})` : ''}`)
              .join(', ');
            this._logger.warn(
              `ai edit sound skipped edit=${editId} failed=${skipped.length}/${total} majority=${majority} items=[${summary}]`
            );
            notes.push(`music: skipped ${skipped.length}/${total} candidates (${summary})`);
            await this.trace(edit, {
              step: 'sound',
              kind: 'error',
              ok: false,
              payload: {
                code: majority ? 'sound_resources_majority_failed' : 'sound_resource_skipped',
                failed: skipped.length,
                total,
                items: skipped,
              },
            });
          }
          if (choice) {
            if (choice.note) {
              notes.push(choice.note);
            }
            music = musicRow(picks.shortlist, choice, picks.duration_s, picks.voice_lufs, tags);
            answer.music = musicAnswer(music, choice.f, soundUrlOf(base, choice.f));
          }
        }
      }
      await this._stages.put({ editId, stage: 'sound', taskId: '', request: {}, answer: answer as unknown as Prisma.InputJsonValue });
      await this.trace(edit, {
        step: 'sound',
        kind: 'output',
        payload: {
          decision: 'sound_answered',
          ...soundReport({
            seed: picks.seed,
            cap: picks.cap,
            durationS: picks.duration_s,
            voiceLufs: picks.voice_lufs,
            effects: answer.effects.length ? picks.effects : [],
            music,
            dropped: picks.dropped,
            notes,
            cutPointsS: inputs ? punchTimes(inputs.cuts, inputs.tm).map((p) => p / 1000) : [],
            inhales: answer.inhales_ducked_s,
            tags: Object.keys(tags.tags).length ? tags : null,
            clefSfx: picks.clef_sfx,
            clefMusic: picks.shortlist?.clef_music ?? [],
          }),
          // diagnosis trace (TSD-06): the whole stored picks this answer was made from
          picks,
        },
      });
    });
  }

  // Runs a step: a `metric` row with its duration when it ends, an `error` row (codes only) when it throws; the error goes on
  // as it came, so Temporal retries or fails it as the workflow's policy says (Q14).
  private async run<T>(editId: string, step: TraceStep, work: () => Promise<T> | T): Promise<T> {
    const edit = await this.job(editId);
    const started = Date.now();
    try {
      const result = await work();
      await this.trace(edit, { step, kind: 'metric', durationMs: Date.now() - started, ok: true });
      return result;
    } catch (err) {
      await this.trace(edit, {
        step,
        kind: 'error',
        durationMs: Date.now() - started,
        ok: false,
        payload: failureCause(err, step, activityTrace().attempt),
      });
      throw err;
    }
  }

  // The edit a step works on; a missing one is a reason retrying cannot change.
  private async job(editId: string) {
    const edit = await this._edits.getEditById(editId);
    if (!edit) {
      throw ApplicationFailure.nonRetryable('Edit not found', 'ai_video_edit_stop');
    }
    return edit;
  }

  // Appends a trace row with the ids that tie it to the edit and the workflow run; never fails the step.
  private async trace(edit: { id: string; sessionId: string }, entry: TraceEntry) {
    try {
      const activity = activityTrace();
      await this._trace.record(edit.id, {
        ...entry,
        attempt: entry.attempt ?? activity.attempt,
        payload: { ...correlation(edit, undefined, activity), ...(entry.payload as object | undefined) },
      });
    } catch (err) {
      this._logger.warn(`A trace row could not be recorded: ${(err as Error)?.name}`);
    }
  }
}

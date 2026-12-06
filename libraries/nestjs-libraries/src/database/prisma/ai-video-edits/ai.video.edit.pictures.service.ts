// AI video editing (ai.video-editing), flow v2: the rounds of the pictures (guide Steps 17, 19, S6 items 5-6, Q7-Q10). Round 0 searches IconScout for the
// static pictures (every try of every picture at once, Q7 c) and asks the phone to check which hits show on a dark background (`check_icons`); the next
// round picks (a Haiku call per picture, the sim's `find`, with the Lottie fallback), reads the cache, and asks the phone to measure the assets that
// reach the plan (`measure_pictures`, Q8 a); the last round keeps the measures. The state is the `plan_pictures` row; the server-wide cache (Q9 a) is
// written as pictures are found and measured. A call that fails (Q10 b) is made again with the same request, then that picture is left out (logged).
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApplicationFailure } from '@temporalio/common';
import { IconscoutClient } from '@gitroom/nestjs-libraries/ai-video-edit/assets/iconscout.client';
import { ASSET_CACHE_SEED } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/asset.cache.seed';
import { EffectItem } from '@gitroom/nestjs-libraries/ai-video-edit/v2/effects/ai.edit.effects';
import { PlanBuild } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build';
import { buildInputOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/build/ai.edit.build.input';
import { planInputsOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.plan.inputs';
import { PictureAsset, FindIo, assetFor, keptHits, parsePick, pickCall, queries, pictureJobs } from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures';
import { capPictures } from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures.band';
import {
  PicturesState,
  assetForOf,
  checkItemsOf,
  measureItemsOf,
  measuredAsset,
  picturesStateOf,
  settleMeasures,
  visibleKey,
  visibleOf,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures.rounds';
import { buildRegistry } from '@gitroom/nestjs-libraries/ai-video-edit/v2/registry/ai.edit.registry';
import { variationOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/variation/ai.edit.variation';
import { EditRequest } from '@gitroom/nestjs-libraries/ai-video-edit/contract/edit.contract';
import { AiEditPictureCacheRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.edit.picture.cache.repository';
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { AiVideoEditStageRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import { activityTrace, correlation } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.helpers';
import { TraceEntry, TraceService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import { CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';

// The step's answer to the workflow: the next task for the phone, or null.
export interface PicturesAsk {
  kind: 'check_icons' | 'measure_pictures';
  items: unknown[];
}

// How often one request is tried (Q10 b: the same request again, then the picture is left out; Q14's three tries) and how long one pick call may take.
const CALL_TRIES = 3;
const PICK_TIMEOUT_MS = 300 * 1000;

@Injectable()
export class AiVideoEditPicturesService {
  // The wait between two tries of a failed request (a spec sets it to 0).
  retryDelayMs = 2000;

  // Receives the stage rows, the edit jobs, the cache of pictures, IconScout, the model call and the trace.
  constructor(
    private _stages: AiVideoEditStageRepository,
    private _edits: AiVideoEditsRepository,
    private _cache: AiEditPictureCacheRepository,
    private _iconscout: IconscoutClient,
    private _model: AiVideoEditModelService,
    private _trace: TraceService
  ) {}

  // One round of the pictures. Round 0 (made beside the variation) searches; a later round goes on from the state: it reads the phone's answer to the task
  // `answeredTaskId` (the checks, then the measures) and asks the next task, or answers null when the pictures are done. A repeat of a round (Temporal tries
  // the step again) finds its phase in the row and gives the same answer.
  async round(editId: string, round: number, answeredTaskId?: string): Promise<{ ask: PicturesAsk | null }> {
    const edit = await this.job(editId);
    let state = picturesStateOf((await this._stages.find(editId, 'plan_pictures', ''))?.answer);
    if (!state) {
      state = await this.search(edit);
      return { ask: this.checkAsk(state) };
    }
    if (state.phase === 'searched') {
      if (round === 0) {
        return { ask: this.checkAsk(state) };
      }
      const checks = state.check_items.length ? (await this._stages.find(editId, 'icon-checks', answeredTaskId ?? ''))?.request : undefined;
      if (state.check_items.length && checks === undefined) {
        throw ApplicationFailure.nonRetryable('The icon checks are missing', 'ai_edit_phone_answer_missing');
      }
      state = await this.pick(edit, state, checks);
    }
    if (state.phase === 'picked') {
      const measures = answeredTaskId !== undefined ? (await this._stages.find(editId, 'picture-measures', answeredTaskId))?.request : undefined;
      if (measures === undefined || !state.measure_items.length) {
        return { ask: state.measure_items.length ? { kind: 'measure_pictures', items: state.measure_items } : await this.finish(edit, state) };
      }
      await this.settle(edit, state, measures);
    }
    return { ask: null };
  }

  // ---- round 0: the static searches ----

  private async search(edit: { id: string; sessionId: string; request: unknown }): Promise<PicturesState> {
    const effects = ((await this._stages.find(edit.id, 'plan_effects', ''))?.answer as { effects?: EffectItem[] } | null | undefined)?.effects;
    if (!Array.isArray(effects)) {
      throw ApplicationFailure.nonRetryable('The effects decisions are missing', 'ai_edit_plan_decisions_missing');
    }
    const jobs = pictureJobs(effects);
    await this._cache.addMissing(ASSET_CACHE_SEED);
    const state: PicturesState = { phase: 'searched', jobs, assets: {}, failed: {}, searches: [], check_items: [], measure_items: [], measures: {}, log: [] };
    Object.assign(state.assets, await this._cache.find(jobs.map((j) => j.key)));
    // a repeated visual skips the search and the pick (sim: the cache key); every other static picture is searched with every try at once
    const todo = jobs.filter((j) => !(j.key in state.assets));
    await Promise.all(
      todo
        .filter((j) => j.effect_id === 'icon')
        .map(async (j) => {
          try {
            for (const query of queries(j.visual)) {
              const hits = await this.tries(() => this._iconscout.searchItems(query, false));
              state.searches.push({ key: j.key, query, hits });
            }
          } catch {
            state.failed[j.key] = 'search';
            state.log.push(`${j.key}: the IconScout search failed, left out`);
          }
        })
    );
    state.check_items = checkItemsOf(state.searches, jobs);
    await this.keep(edit.id, state);
    await this.trace(edit, {
      step: 'pictures',
      kind: 'decision',
      payload: { decision: 'pictures_search', pictures: jobs.length, cached: jobs.length - todo.length, searched: state.searches.length, checks: state.check_items.length, failed: Object.keys(state.failed).length },
    });
    return state;
  }

  private checkAsk(state: PicturesState): PicturesAsk | null {
    return state.check_items.length ? { kind: 'check_icons', items: state.check_items } : null;
  }

  // ---- the round after the checks: picks, the cache, the measures to ask ----

  private async pick(edit: { id: string; sessionId: string; request: unknown; level: string }, state: PicturesState, checks: unknown): Promise<PicturesState> {
    const visible = visibleOf(checks);
    const idOf = new Map(state.jobs.map((j) => [j.key, j.picture_id]));
    const found: { [key: string]: PictureAsset | null } = {};
    // diagnosis trace (TSD-05): every hit kept or not, every pick, every fallback and the cap of the pictures to measure; trace only, as `rows` of the
    // `pictures_picked` decision row (a separate row would change the step's trace rows)
    const candidatesLog = new CandidatesLog();
    await Promise.all(
      state.jobs
        .filter((j) => !(j.key in state.assets) && !(j.key in state.failed))
        .map(async (j) => {
          const io: FindIo = {
            hits: async (query, lottie) =>
              lottie
                ? keptHits(await this.tries(() => this._iconscout.searchItems(query, true)), null, undefined, candidatesLog, { key: j.key, picture_id: j.picture_id, query, lottie })
                : keptHits(
                    state.searches.find((s) => s.key === j.key && s.query === query)?.hits ?? [],
                    visible.get(visibleKey(idOf.get(j.key) as string, query)) ?? new Set(),
                    undefined,
                    candidatesLog,
                    { key: j.key, picture_id: j.picture_id, query, lottie }
                  ),
            pick: async (meaning, hits, lottie) => {
              const call = pickCall(meaning, hits, lottie);
              return parsePick(
                await this.tries(() =>
                  this._model.ask(edit, { step: 'pictures', call: 'pick', prompt: call.prompt, images: call.images, timeoutMs: PICK_TIMEOUT_MS })
                )
              );
            },
          };
          try {
            found[j.key] = await assetFor(io, j.effect_id, j.visual, j.reason, candidatesLog);
          } catch {
            state.failed[j.key] = 'call';
            state.log.push(`${j.key}: a call failed, left out`);
          }
        })
    );
    await this._cache.addMissing(found);
    Object.assign(state.assets, found);
    // the assets that reach the plan: the build of this plan, up to the pictures (the sim's cap on the decisions' own starts), says which
    const variation = variationOf((await this._stages.find(edit.id, 'plan_variation', ''))?.answer);
    const inputs = planInputsOf((await this._stages.find(edit.id, 'plan_inputs', ''))?.answer);
    if (!variation || !inputs) {
      throw ApplicationFailure.nonRetryable('The plan inputs are missing', 'ai_edit_plan_inputs_missing');
    }
    const request = edit.request as EditRequest;
    const registry = buildRegistry({ level: edit.level, switches: request.switches, capabilities: request.capabilities });
    const probe = new PlanBuild(buildInputOf(inputs, variation, request.switches, registry.ecOn));
    probe.start();
    probe.settlePictures(assetForOf(state));
    state.measure_items = measureItemsOf(capPictures(probe.pictures, [], {}, candidatesLog), state.assets);
    state.phase = 'picked';
    await this.keep(edit.id, state);
    await this.trace(edit, {
      step: 'pictures',
      kind: 'decision',
      payload: {
        decision: 'pictures_picked',
        found: Object.values(found).filter((a) => a !== null).length,
        no_result: Object.values(found).filter((a) => a === null).length,
        failed: Object.keys(state.failed).length,
        measure: state.measure_items.length,
        rows: candidatesLog.rows,
      },
    });
    return state;
  }

  // ---- the round after the measures ----

  // No asset reaches the plan: nothing to measure, the pictures are done.
  private async finish(edit: { id: string; sessionId: string }, state: PicturesState): Promise<null> {
    state.phase = 'measured';
    await this.keep(edit.id, state);
    return null;
  }

  private async settle(edit: { id: string; sessionId: string }, state: PicturesState, request: unknown): Promise<void> {
    // diagnosis trace (TSD-05): every measure kept or why not, every art cached or not; trace only, as `rows` of the `pictures_measured` decision row
    const candidatesLog = new CandidatesLog();
    settleMeasures(state, request, candidatesLog);
    // the clip's length and the art go into the server-wide cache (sim: asset_for / place_pictures write them)
    for (const j of state.jobs) {
      const asset = state.assets[j.key];
      const m = asset ? state.measures[asset.id] : undefined;
      if (asset && m) {
        const measured = measuredAsset(asset, m, candidatesLog);
        if (JSON.stringify(measured) !== JSON.stringify(asset)) {
          await this._cache.setAsset(j.key, measured);
        }
      }
    }
    state.phase = 'measured';
    await this.keep(edit.id, state);
    await this.trace(edit, {
      step: 'pictures',
      kind: 'decision',
      payload: { decision: 'pictures_measured', asked: state.measure_items.length, measured: Object.keys(state.measures).length, rows: candidatesLog.rows },
    });
  }

  // ---- helpers ----

  // The same request again (Q10 b), up to CALL_TRIES tries; the last error goes on.
  private async tries<T>(call: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await call();
      } catch (err) {
        if (attempt >= CALL_TRIES) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
      }
    }
  }

  private keep(editId: string, state: PicturesState) {
    return this._stages.put({ editId, stage: 'plan_pictures', taskId: '', request: {}, answer: state as unknown as Prisma.InputJsonValue });
  }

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
    } catch {
      // a trace row is never worth failing a step for
    }
  }
}

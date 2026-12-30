// AI edit flow v2 (TS2-12, guide Steps 16, 18, 21, 22): build-plan part 1, ported from the sim (`build-plan.py:main`, in its order: load_cuts /
// clear_entrances / enforce / length clamps (Step 16), the effects (Step 18: stroke_box, smooth_length), the layout, [pictures: TS2-13], the texts
// (Step 21), the late guards and code variations (Step 22), [B-roll and the finish: TS2-14]).
//
// A build is one object (the sim keeps its state in module variables and runs `main` in a fresh process per pass). The steps are methods, called in
// order; the two seams for the cards that continue this port are marked:
//   - TS2-13 (pictures, done): `pictureDecisions()` lists the pictures after `start()`; `settlePictures(assetFor)` drops the ones with no asset (the sim's
//     asset_for check); after `makeLayout()`, `placePictures(measureOf)` places them on the top band, adds their `i_scale_pop` items (and `assets`) and sets
//     `placed` (the placed pictures' decisions, which rule A of the texts reads) before `placeAllTexts()`.
//   - TS2-14 (B-roll, finish, done): after `lateGuards()` the B-roll placement (`placeBroll`), then `finish()`: the sort, ids `e1..`, `firstNotes` into the log, the
//     plan (plan.json) with its cut structure. The picture-priority passes (`options.smoothZoom` false = the reference pass; `options.shrink` = the zooms to
//     shorten or drop) are `ai.edit.build.priority.ts`.
// The old (effects collection off) paths of the sim are not ported (guide S9): no snap_zoom_blurs, variety_prune, fill_idle. `snap_to_stress` (Clef K3)
// is not ported (guide Step 2: it does nothing without the stressed-word file). The sim's `cuts` is truthy whenever cuts.json exists; the plan request
// always carries one, so the cut branches always run.
import { CONTRACT_MIRROR, ContractEffect } from '../../data/contract.mirror';
import { py } from '../../effects/ai.edit.effects';
import { Layout, LayoutEventLog } from '../../layout/ai.edit.layout';
import { VISUAL_BAND_COLOR, VISUAL_BAND_TRANSITION } from '../../layout/ai.edit.layout.constants';
import { formatFixed, formatG, pyRound } from '../../py/format';
import { contractEffects } from '../../registry/ai.edit.registry';
import { ActivityRow, activityRows } from '../ai.edit.abridge';
import { LEAD_S, PY_SPACE, SubtitleWord, spokenWords } from '../ai.edit.transcript';
import { BrollState } from '../../broll/ai.edit.broll';
import { MeasuredPicture, capPictures, placePictures } from '../../pictures/ai.edit.pictures.band';
import { CAMERA_PREFIXES, DEFAULT_TEXT_LOOK, DEFAULT_ZONE, SMOOTH_GAP_S, SMOOTH_IDS, TEXT_EFFECT, TEXT_FIRST_ZONE, TEXT_PARAMS } from './ai.edit.build.constants';
import { placeBroll } from './ai.edit.build.broll';
import { PlacedHtmlAnimation, placeHtmlAnimations } from './ai.edit.build.html';
import { BuildCuts, PlanMeta, cutStructure, silenceLine } from './ai.edit.build.finish';
import { clearEntrances, enforce, entranceOnCut, firstSecondGuard, head } from './ai.edit.build.guards';
import { placeTexts, textZone } from './ai.edit.build.texts';
import { Decision, FateTable, Placement, PlanItem, Shrink, SmoothRow } from './ai.edit.build.types';
import { varyAlternating, varyPace, varyZoomBlurs } from './ai.edit.build.variations';
import { CandidatesLog } from '../../trace/ai.edit.candidates';

// What the request's switches say about the build (guide S9). A switch that is absent keeps the sim's default (on).
export interface BuildOptions {
  smoothZoom: boolean; // E1: every zoom carries curve=smooth and the zooms with a `smooth_duration_ms` are stretched into it
  effectVariations: boolean; // section 13a
  nonlinearPace: boolean; // EC12
  firstSecondGuard: boolean; // EC13
  ecOn: string[]; // the effect ids ON (the registry's `ecOn`)
  shrink: Shrink; // picture priority (TS2-14): the zooms to shorten (level 1) or drop (level 2)
}

// `log` (diagnosis trace, TSD-04): one `build_options` row: each switch of the build, on or `switched_off`, with the value the request gave
// (`null`: absent, so on). It changes nothing.
export const buildOptionsOf = (
  switches: { [name: string]: boolean | string[] | undefined } | undefined,
  ecOn: string[],
  shrink: Shrink = {},
  log?: CandidatesLog
): BuildOptions => {
  const options: BuildOptions = {
    smoothZoom: switches?.smooth_zoom !== false,
    effectVariations: switches?.effect_variations !== false,
    nonlinearPace: switches?.nonlinear_pace !== false,
    firstSecondGuard: switches?.first_second_guard !== false,
    ecOn,
    shrink,
  };
  log?.add(() => ({
    point: 'build_options',
    subject: { ec_on: ecOn, shrink },
    picked: null,
    candidates: (['smooth_zoom', 'effect_variations', 'nonlinear_pace', 'first_second_guard'] as const).map((name) => {
      const given = switches?.[name];
      return given === false
        ? { id: name, ok: false, reason: 'switched_off', detail: { given } }
        : { id: name, ok: true, detail: { given: given === undefined ? null : given } };
    }),
  }));
  return options;
};

// What a build reads (the plan inputs of the edit: output time, the same as the sim's `trimmed/` folder).
export interface BuildInput {
  // The variation answer: the colours and every decision, in seconds (copied: a build changes its copy only).
  decisions: { palette: string[]; color_names: { [hex: string]: string }; items: Decision[] };
  eventlog: LayoutEventLog; // the trimmed event log
  words: SubtitleWord[]; // the trimmed subtitle words
  cutPoints: number[]; // `cutPointsOf`: the output ms of every cut (the layout's: a band may not enter there)
  jumpCutPoints: number[]; // `punchTimes`: the output ms of every JUMP cut (the sim's CUT_POINTS: entrances, face moves)
  options: BuildOptions;
  htmlAnimations?: PlacedHtmlAnimation[]; // validated HTML canvas animations from `plan_html_animations` (absent/empty: untouched)
}

// A picture's asset, as far as part 1 needs to know: does the picture have one. The sim's asset_for may log (cache hits); `log` is the build's log.
export type AssetFor = (decision: Decision, log: string[]) => boolean;

// sim: build-plan.py:main, the plan dict (guide S11): key order as the sim writes it.
export interface PlanDoc {
  contract_version: number;
  plan_version: number;
  session_id: string;
  level: string;
  video: { output_duration_ms: number };
  structure: { cuts: unknown[]; speed_segments: unknown[]; cut_punch?: unknown[] };
  facecam_track: Array<{ t_ms: number; cx: number; cy: number; radius: number | null }>;
  captions: { effect: string; emphasis_words: string[] };
  palette: { mode: string; colors: string[] };
  warnings: string[];
  items: PlanItem[];
  assets: Array<{ [name: string]: unknown }>;
}

// sim: pictures.json: where each picture of the decisions ended up, or why it was left out.
export interface PictureRow {
  id: string;
  picture: string;
  anchor_s: unknown;
  status: string;
  why?: string;
  [name: string]: unknown;
}

const SPACE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');
const pyStrip = (text: string): string => text.replace(SPACE, '');
const isPicture = (d: Decision) => d.kind === 'icon' || d.kind === 'animated_clip';

export class PlanBuild {
  readonly options: BuildOptions;
  readonly reg: Map<string, ContractEffect> = contractEffects();
  readonly log: string[] = [];
  // The plan items so far (the sim's `items`), the assets they use ({id: {id, url, kind, ...}}), and each decision's placement.
  readonly items: PlanItem[] = [];
  readonly assets: { [id: string]: { [name: string]: unknown } } = {};
  // The asset ids in the order they were added (the plan lists them so; an object would put a number-like id first).
  private readonly assetOrder: string[] = [];
  readonly placement: Placement = {};
  // plan item of step 1 -> its decision's id (the picture priority may drop it)
  readonly owner = new Map<PlanItem, string>();
  readonly fate: FateTable = {};
  readonly smoothTable: SmoothRow[] = [];
  // [item or null, text] of the first-second guard; the finish logs them after the ids are numbered.
  readonly firstNotes: Array<[PlanItem | null, string]> = [];
  readonly decisions: Decision[];
  readonly durationMs: number;
  readonly track: Array<{ t_ms: number; cx: number; cy: number; radius: number | undefined }>;
  readonly acts: ActivityRow[];
  readonly words: SubtitleWord[];
  readonly textMax: number;
  readonly palette: string[];
  private readonly slot: { [name: string]: number } = {};
  private readonly hexOf: { [name: string]: string } = {};
  private readonly face: { cy: number };
  private readonly strokes: Array<{ start_ms: number; end_ms: number; region: { x: number; y: number; w: number; h: number } }>;
  // The decisions that are not texts and survived `start()`: the pictures and the effects.
  others: Decision[] = [];
  pictures: Decision[] = [];
  effectsOnly: Decision[] = [];
  // The placed pictures' decisions (TS2-13 sets it): rule A of the texts reads them.
  placed: Decision[] = [];
  // The kept texts of `placeAllTexts` (the decisions, with their final times).
  texts: Decision[] = [];
  private htmlAnimationsPlaced = false;
  lay!: Layout;

  // `candidates` (diagnosis trace, TSD-04): the build's choice points write their rows there (guards, texts, layout, variations, B-roll); null: nothing
  // is collected. It never changes the plan.
  constructor(
    private readonly input: BuildInput,
    private readonly candidates?: CandidatesLog
  ) {
    this.options = input.options;
    this.decisions = JSON.parse(JSON.stringify(input.decisions.items));
    const log = input.eventlog;
    // sim: common.py:video_facts: the video length and the facecam track in the plan's shape.
    this.durationMs = log.video.duration_ms;
    this.track = (log.facecam_track as Array<{ t_ms: number; cx: number; cy: number; radius?: number; r?: number }>).map((f) => ({
      t_ms: f.t_ms,
      cx: f.cx,
      cy: f.cy,
      radius: 'radius' in f ? f.radius : f.r,
    }));
    this.face = this.track.length ? this.track[0] : { cy: 0.42 };
    this.palette = input.decisions.palette;
    this.palette.forEach((c, k) => {
      this.slot[input.decisions.color_names[c] ?? c] = k;
    });
    for (const [hex, name] of Object.entries(input.decisions.color_names)) this.hexOf[name] = hex;
    this.words = spokenWords(input.words);
    this.acts = activityRows(log as Parameters<typeof activityRows>[0]);
    this.strokes = (log.activity_map as Array<{ type: string; start_ms: number; end_ms: number; region: { x: number; y: number; w: number; h: number } }>).filter(
      (a) => a.type === 'brush'
    );
    this.textMax = (this.reg.get(TEXT_EFFECT) as ContractEffect).max_duration_ms / 1000;
  }

  // ---- Step 16: build-plan start ----

  // sim: build-plan.py:main, before step 1: clear_entrances (T17), enforce, the length clamps. Returns nothing; `others` is set. Deterministic: calling
  // it again on a fresh build gives the same list, so the picture code (TS2-13) can run it first to learn which pictures to search for.
  start(): void {
    const cut = this.input.jumpCutPoints;
    clearEntrances(this.decisions, this.words, cut, this.log, this.fate, this.candidates);
    this.others = enforce(
      this.decisions.filter((d) => d.kind !== 'text'),
      this.reg,
      this.log,
      this.durationMs / 1000,
      this.acts,
      this.options.ecOn,
      cut,
      this.fate,
      this.candidates
    );
    // lengths into the registry's limits now, so texts are placed against the real end times
    for (const d of this.others) {
      const e = this.reg.get(isPicture(d) ? 'i_scale_pop' : d.effect_id) as ContractEffect;
      if (this.options.smoothZoom && e.smooth_duration_ms) {
        continue; // E1: a smooth zoom's length is set in step 1 (smoothLength)
      }
      const lo = e.min_duration_ms / 1000;
      const hi = e.max_duration_ms / 1000;
      if (!(lo - 0.0005 <= d.end - d.start && d.end - d.start <= hi + 0.0005)) {
        const newEnd = pyRound(d.start + Math.max(lo, Math.min(hi, d.end - d.start)), 3);
        this.log.push(`${d.effect_id} ${py(d.start)}-${py(d.end)}: length clamped to ${formatG(lo)}-${formatG(hi)} s -> ends ${py(newEnd)}`);
        this.lengthRow(d.id, d.effect_id, d.start, d.end, newEnd, lo, hi, 'decision');
        d.end = newEnd;
      }
    }
  }

  // The `guard_length` row of a length clamped into the registry's limits (seconds; diagnosis only).
  private lengthRow(id: string | null, eid: string, start: number, end: number, newEnd: number, lo: number, hi: number, on: string): void {
    this.candidates?.add(() => ({
      point: 'guard_length',
      subject: { id, effect_id: eid, start, end, on },
      picked: `ends ${py(newEnd)}`,
      candidates: [{ id: `ends ${py(end)}`, ok: false, reason: end - start < lo ? 'shorter_than_min' : 'longer_than_max', detail: { min_s: lo, max_s: hi, end: newEnd } }],
    }));
  }

  // The pictures that survived `start()` (the sim's `pictures` before the asset check), in decision order.
  pictureDecisions(): Decision[] {
    return this.others.filter((d) => isPicture(d));
  }

  // sim: build-plan.py:main: a picture with no fitting asset never reaches the screen, so it must not push a text away. The sim asks `asset_for` twice
  // (once to log the fate, once to filter); so does this, which keeps the log identical.
  settlePictures(assetFor: AssetFor): void {
    for (const d of this.others) {
      if (isPicture(d) && !assetFor(d, this.log)) {
        this.fate[d.id] = { status: 'left out', why: 'no picture found that shows it' };
        this.candidates?.add(() => ({
          point: 'guard_no_asset',
          subject: { id: d.id, kind: d.kind, visual: d.visual ?? null, start: d.start, end: d.end },
          picked: null,
          candidates: [{ id: d.id, ok: false, reason: 'no_asset' }],
          note: 'no picture found that shows it',
        }));
      }
    }
    this.others = this.others.filter((d) => !isPicture(d) || assetFor(d, this.log));
    this.pictures = this.others.filter((d) => isPicture(d));
    this.effectsOnly = this.others.filter((d) => !isPicture(d));
  }

  // ---- Step 18: the effects ----

  // The sim's `assets[id] = {...}`: a dict keeps the place of an id it already has.
  setAsset(id: string, asset: { [name: string]: unknown }): void {
    if (!Object.prototype.hasOwnProperty.call(this.assets, id)) {
      this.assetOrder.push(id);
    }
    this.assets[id] = asset;
  }

  // sim: build-plan.py:add (the closure of main): a plan item of effect `effectId` with its registry defaults, the length clamped into the registry's
  // limits unless `keepLength`, and the decision's placement entry.
  add(effectId: string, start: number, end: number, extra: Partial<PlanItem> | null, params: { [name: string]: unknown } | null, src: Decision | null, keepLength = false): PlanItem {
    const e = this.reg.get(effectId) as ContractEffect;
    const sMs = pyRound(start * 1000);
    let eMs = pyRound(end * 1000);
    const lo = e.min_duration_ms;
    const hi = e.max_duration_ms;
    if (!keepLength && !(lo <= eMs - sMs && eMs - sMs <= hi)) {
      const newEnd = sMs + Math.max(lo, Math.min(hi, eMs - sMs));
      this.log.push(`${effectId} ${py(start)}-${py(end)}: length clamped to ${lo}-${hi} ms -> ends ${py(newEnd / 1000)}`);
      this.lengthRow(src ? src.id : null, effectId, sMs / 1000, eMs / 1000, newEnd / 1000, lo / 1000, hi / 1000, 'plan item');
      eMs = newEnd;
    }
    const it: PlanItem = {
      id: '',
      layer: e.layer,
      effect: effectId,
      target: e.target as string,
      start_ms: sMs,
      end_ms: eMs,
      params: { ...(e.default_params ?? {}), ...(params ?? {}) },
    };
    Object.assign(it, extra ?? {});
    this.items.push(it);
    if (src) {
      this.placement[src.id] = {
        start: sMs / 1000,
        end: eMs / 1000,
        ...('rule_a_after' in src ? { rule_a_after: src.rule_a_after } : {}),
        ...('moved_off_cut' in src ? { anchor_ms: src.anchor_ms, moved_off_cut: src.moved_off_cut } : {}),
        ...('repaired_from' in src ? { anchor_ms: src.anchor_ms, repaired_from: src.repaired_from } : {}),
        ...('model_time_cut' in src ? { anchor_ms: src.anchor_ms, model_time_cut: src.model_time_cut } : {}),
      };
    }
    return it;
  }

  // sim: build-plan.py:stroke_box: the union of the stroke boxes drawn during the item (master fractions) as [x0, y0, x1, y1], or null.
  strokeBox(startMs: number, endMs: number): [number, number, number, number] | null {
    const boxes = this.strokes.filter((s) => s.start_ms - 600 <= endMs && startMs <= s.end_ms + 600).map((s) => s.region);
    if (!boxes.length) {
      return null;
    }
    return [
      Math.min(...boxes.map((b) => b.x)),
      Math.min(...boxes.map((b) => b.y)),
      Math.max(...boxes.map((b) => b.x + b.w)),
      Math.max(...boxes.map((b) => b.y + b.h)),
    ];
  }

  // sim: build-plan.py:smooth_length (E1): the length (ms) a smooth punch-in, crop or push-in of decision `d` gets, keeping its start; null drops it (logged).
  // The model's length is held inside the contract's `smooth_duration_ms` (a 0.4 s punch becomes 1.6 s), then cut back to end SMOOTH_GAP_S before the next
  // camera, facecam or transition item (or the video end); less than the minimum left = no room, the zoom is dropped. `options.shrink` (picture
  // priority) shortens it to the minimum or drops it.
  smoothLength(d: Decision, span: [number, number]): number | null {
    const [lo, hi] = span;
    const eid = d.effect_id;
    const aMs = pyRound(d.start * 1000);
    const bMs = pyRound(d.end * 1000);
    const cur = bMs - aMs;
    const row: SmoothRow = { id: d.id, effect: eid, start_ms: aMs, model_ms: cur, min_ms: lo, max_ms: hi };
    this.smoothTable.push(row);
    const cut = this.options.shrink[d.id];
    // the `build_smooth_zoom` row (diagnosis only)
    const traceRow = (ms: number | null, reason: string | null, detail: { [key: string]: unknown }) =>
      this.candidates?.add(() => ({
        point: 'build_smooth_zoom',
        subject: { id: d.id, effect_id: eid, start_ms: aMs, model_ms: cur, min_ms: lo, max_ms: hi },
        picked: ms === null ? null : `${ms} ms`,
        candidates: [{ id: ms === null ? `${cur} ms` : `${ms} ms`, ok: ms !== null, ...(reason === null ? {} : { reason }), detail }],
      }));
    if (cut?.level === 2) {
      this.log.push(`smooth zoom: ${eid} ${formatG(aMs / 1000)} s dropped to keep a picture: ${cut.why ?? ''}`);
      traceRow(null, 'dropped_for_picture', { why: cut.why ?? '' });
      row.ms = null;
      row.why = 'dropped for a picture';
      return null;
    }
    // the next camera, facecam or transition item that starts at or after this one: the smallest (start ms, effect id)
    let nxt: [number, string] | null = null;
    for (const x of this.effectsOnly) {
      if (x === d || !CAMERA_PREFIXES.some((p) => x.effect_id.startsWith(p)) || !(pyRound(x.start * 1000) >= aMs)) {
        continue;
      }
      const cand: [number, string] = [pyRound(x.start * 1000), x.effect_id];
      if (nxt === null || cand[0] < nxt[0] || (cand[0] === nxt[0] && cand[1] < nxt[1])) nxt = cand;
    }
    let limit = this.durationMs;
    let before = 'the end of the video';
    if (nxt !== null && nxt[0] - SMOOTH_GAP_S * 1000 < limit) {
      limit = nxt[0] - Math.trunc(SMOOTH_GAP_S * 1000);
      before = `${nxt[1]} at ${formatG(nxt[0] / 1000)} s`;
    }
    const room = limit - aMs;
    const want = cut?.level === 1 ? lo : Math.max(lo, Math.min(hi, cur));
    const ms = Math.min(want, room);
    if (ms < lo) {
      this.log.push(
        `smooth zoom: no room before ${before}: ${eid} ${formatG(aMs / 1000)}-${formatG(bMs / 1000)} s needs ${formatG(lo / 1000)} s, has ${formatG(Math.max(0, room) / 1000)} s, dropped`
      );
      traceRow(null, 'no_room', { before, room_ms: Math.max(0, room) });
      row.ms = null;
      row.why = `no room before ${before}`;
      return null;
    }
    if (ms !== cur) {
      this.log.push(
        `smooth zoom: ${eid} ${formatG(aMs / 1000)} s: ${formatG(cur / 1000)} -> ${formatG(ms / 1000)} s` +
          (ms < want ? ` (room before ${before})` : '') +
          (cut?.level === 1 ? ` (shortened to keep a picture: ${cut.why})` : '')
      );
      traceRow(ms, cut?.level === 1 ? 'shortened_for_picture' : ms < want ? 'room_before_next' : 'held_in_smooth_span', { want_ms: want, room_ms: room, before });
    }
    row.ms = ms;
    return ms;
  }

  // sim: build-plan.py:main, "1. the effects first, so the layout knows every face move and zoom": every effect decision becomes a plan item with its
  // params (the variation's, the facecam direction and the spotlight box from the recorder's stroke boxes, the smooth curve and length).
  effects(): void {
    for (const d of [...this.effectsOnly].sort((x, y) => x.start - y.start)) {
      const eid = d.effect_id;
      if (eid === 'html_animation') {
        this.log.push(`${eid}: placed from plan_html_animations, skipped`);
        this.effectRow(d, 'html_animation_separate');
        continue;
      }
      const a = d.start;
      let b = d.end;
      const entry = this.reg.get(eid);
      if (!entry) {
        this.log.push(`${eid}: not in the registry, skipped`);
        this.effectRow(d, 'not_in_registry');
        continue;
      }
      const params: { [name: string]: unknown } = { ...(d.variation ?? {}) };
      if (typeof params.color === 'string' && !params.color.startsWith('#')) {
        params.color = this.hexOf[params.color] ?? '#111111';
      }
      const box = this.strokeBox(a * 1000, b * 1000);
      if (eid === 'f_step_aside' || eid === 'f_dodge') {
        const down = box === null || (box[1] + box[3]) / 2 < this.face.cy;
        params[eid === 'f_step_aside' ? 'direction' : 'to'] = down ? 'down' : 'right';
      }
      if (eid === 'v_spotlight') {
        if (box === null) {
          this.log.push(`v_spotlight ${py(a)}-${py(b)}: no stroke drawn then, skipped`);
          this.effectRow(d, 'spotlight_no_stroke');
          continue;
        }
        const x0 = Math.max(0, box[0] - 0.03);
        const y0 = Math.max(0, box[1] - 0.02);
        const x1 = Math.min(1, box[2] + 0.03);
        const y1 = Math.min(1, box[3] + 0.02);
        Object.assign(params, { x: pyRound(x0, 4), y: pyRound(y0, 4), w: pyRound(x1 - x0, 4), h: pyRound(y1 - y0, 4) });
      }
      let keepLength = false;
      if (this.options.smoothZoom && SMOOTH_IDS.includes(eid)) {
        params.curve = 'smooth';
        const span = entry.smooth_duration_ms;
        if (span) {
          const ms = this.smoothLength(d, span);
          if (ms === null) {
            continue;
          }
          b = (pyRound(a * 1000) + ms) / 1000;
          keepLength = true;
        }
      }
      this.owner.set(this.add(eid, a, b, { reason: head(d.reason, 120) }, params, d, keepLength), d.id);
    }
    // (the sim's E2 variety second pass runs only without the effects collection: not ported)
  }

  // The `build_effect` row of an effect decision that gets no plan item (diagnosis only).
  private effectRow(d: Decision, reason: string): void {
    this.candidates?.add(() => ({
      point: 'build_effect',
      subject: { id: d.id, effect_id: d.effect_id, start: d.start, end: d.end },
      picked: null,
      candidates: [{ id: d.id, ok: false, reason }],
    }));
  }

  // ---- the layout (sim: build-plan.py:main, "2. pictures", its first lines) ----

  // The layout of the items so far (every face move and zoom): `captions` are off (out of this pipeline); a band may not enter within a guard of any cut.
  // Logs what the sim logs here; the picture code (TS2-13) continues from this layout.
  makeLayout(): Layout {
    this.lay = new Layout({ eventlog: this.input.eventlog, words: this.input.words, planItems: this.items, captions: false });
    this.lay.cutPoints = this.input.cutPoints;
    this.lay.candidates = this.candidates ?? null;
    if (this.lay.notes.length) {
      this.log.push(...this.lay.notes.map((n) => `layout: ${n}`));
    }
    const chapters = this.input.eventlog.chapters;
    this.log.push(`layout: title regions from ${chapters && chapters.length ? 'event log' : 'title region unknown (log has no chapters, no fixture)'}`);
    this.log.push(`top band: ${VISUAL_BAND_TRANSITION}, colour ${VISUAL_BAND_COLOR}`);
    return this.lay;
  }

  // ---- Step 20: the pictures on the top band ----

  // sim: build-plan.py:main, "2. pictures", from `overlay_starts` on: the pictures that kept an asset are capped (at most PICTURES_MAX_PER_MIN in any minute), placed
  // on the top band and added as `i_scale_pop` items (an image, or a clip with its native length and, when longer than the band, a speed-up). `measureOf` gives
  // the phone's measure of a picture's asset (`art_of` and `trim_asset` of the sim); a picture it has none for is left out. Sets `placed` for rule A of the texts.
  placePictures(measureOf: (d: Decision) => MeasuredPicture | null): void {
    const { items, log, lay } = this;
    const overlayStarts = [...this.pictures, ...this.decisions.filter((d) => d.kind === 'text')].map((x) => pyRound(x.start * 1000)).sort((a, b) => a - b);
    const kept = capPictures(this.pictures, log, this.fate, this.candidates);
    const placed = placePictures(kept, lay, items, this.words, measureOf, log, this.fate, overlayStarts, VISUAL_BAND_TRANSITION, this.candidates);
    for (const { d, g, measured } of placed) {
      const { asset } = measured;
      const aid = g.asset_id as string;
      let comp: { [name: string]: unknown };
      if (asset.lottie) {
        comp = { type: 'icon_video', asset_id: aid, native_duration_ms: asset.ms };
        this.setAsset(aid, { id: aid, url: asset.url, kind: 'video', native_duration_ms: asset.ms });
      } else {
        comp = { type: 'icon_image', asset_id: aid };
        this.setAsset(aid, { id: aid, url: asset.url, kind: 'icon' });
      }
      const v = d.variation ?? {};
      const params: { [name: string]: unknown } = {};
      if ('entry_ms' in v) params.entry_ms = v.entry_ms;
      const box = g.box as { size: number };
      Object.assign(params, {
        size: box.size,
        card: g.card,
        band: { color: g.band_color, transition: g.transition, enter_ms: g.enter_ms, exit_ms: g.exit_ms, bottom: g.band_bottom, pic_top: g.band_pic_top },
      });
      const it = this.add('i_scale_pop', d.start, d.end, { position: { zone: DEFAULT_ZONE }, component: comp, reason: `${d.effect_id}: ${d.visual}` }, params, d, true);
      const dur = it.end_ms - it.start_ms;
      if (asset.lottie && (asset.ms as number) > dur) {
        comp.fit = {
          mode: 'speed_up',
          factor: pyRound(Math.min(CONTRACT_MIRROR.speed.clip_max_factor ?? 2.5, (asset.ms as number) / dur), 2),
        };
      }
      Object.assign(this.placement[d.id], { kind: d.effect_id, what: d.visual, ...g });
    }
    this.placed = placed.map((p) => p.d);
  }

  // ---- Step 21: the texts ----

  // sim: build-plan.py:main, "3. texts": rule A against the placed pictures (`placed`), then a zone whose landing box is clear of face, title and ink.
  placeAllTexts(): void {
    const { lay } = this;
    const videoEnd = this.durationMs / 1000;
    const texts = placeTexts(
      this.decisions.filter((d) => d.kind === 'text'),
      this.placed,
      this.textMax,
      this.log,
      videoEnd,
      this.acts,
      this.candidates
    );
    this.texts = texts;
    const zones = lay.zones;
    texts.forEach((d) => {
      const v = d.variation ?? {};
      const want = TEXT_FIRST_ZONE;
      const sMs = pyRound(d.start * 1000);
      const eMs = pyRound(Math.min(d.end, d.start + this.textMax) * 1000);
      const [z, box, firstWhy, over] = textZone(lay, zones, want, sMs, eMs, this.candidates, { id: d.id, text: d.text ?? null });
      if (z === null) {
        this.log.push(
          `text "${d.text}" ${py(d.start)}-${py(d.end)}: every zone would cover the face, leave the safe area or be cut by a crop (${(firstWhy ?? []).join(', ')}), dropped`
        );
        return;
      }
      if (over.length) {
        this.log.push(
          `text "${d.text}" ${py(d.start)}-${py(d.end)}: no zone clear of ${(firstWhy ?? []).join(', ')}; stays on its word in zone ${z}, over ${over.join(', ')}`
        );
      } else if (z !== want) {
        this.log.push(`text "${d.text}": zone ${want} covers ${(firstWhy ?? []).join(', ')}, moved to ${z}`);
      }
      const params: { [name: string]: unknown } = {};
      for (const key of TEXT_PARAMS) {
        if (key in v && v[key] !== 'none') params[key] = v[key];
      }
      const text = pyStrip(d.text as string);
      this.add(
        TEXT_EFFECT,
        d.start,
        d.end,
        {
          position: { zone: z },
          reason: head(d.reason, 120),
          component: {
            type: 'styled_text',
            kind: 'commentary',
            text,
            style_preset: 'look' in v ? v.look : DEFAULT_TEXT_LOOK,
            color_slot: this.slot[v.color as string] ?? 0,
          },
        },
        params,
        d
      );
      Object.assign(this.placement[d.id], {
        kind: 'text',
        what: text,
        zone: z,
        text_rect: (box as number[]).map((x) => pyRound(x, 4)),
        layout_reason: over.length
          ? `text in zone ${z}, over ${over.join(', ')} (no zone clear at its moment), clear of the face for ${formatFixed(sMs / 1000, 1)}-${formatFixed(eMs / 1000, 1)} s`
          : `text in zone ${z}, clear of face, title and ink for ${formatFixed(sMs / 1000, 1)}-${formatFixed(eMs / 1000, 1)} s` +
            (z !== want ? ` (zone ${want} covered ${(firstWhy ?? []).join(', ')})` : ''),
      });
      if (over.length) {
        this.placement[d.id].overlaps = over;
      }
    });
  }

  // ---- Step 22: late guards and code variations ----

  // sim: build-plan.py:main, after the texts: entrance_on_cut, [snap_to_stress: not ported], first_second_guard, vary_zoom_blurs, vary_alternating,
  // vary_pace, first_second_guard again. (The sim's fill_idle runs only without the effects collection: not ported.)
  lateGuards(): void {
    const { items, log } = this;
    const cut = this.input.jumpCutPoints;
    const o = this.options;
    const c = this.candidates;
    const droppedIds = new Set<string>();
    for (let i = 0; i < items.length; ) {
      const it = items[i];
      const picIds = it.effect.startsWith('i_')
        ? Object.entries(this.placement)
            .filter(([, v]) => v.kind && pyRound((v.start as number) * 1000) === it.start_ms)
            .map(([k]) => k)
        : [];
      if (entranceOnCut(it, this.placement, log, cut, c)) {
        for (const id of picIds) droppedIds.add(id);
        items.splice(i, 1);
      } else {
        i += 1;
      }
    }
    if (droppedIds.size) {
      // Drop any rule-A text that followed a picture removed by entranceOnCut (same rule as placeBroll)
      const followStarts = new Set<number>();
      for (const [tid, v] of Object.entries(this.placement)) {
        if (typeof v.rule_a_after === 'string' && droppedIds.has(v.rule_a_after)) {
          if (typeof v.start === 'number') followStarts.add(pyRound(v.start * 1000));
          delete this.placement[tid];
        }
      }
      if (followStarts.size) {
        for (let i = 0; i < items.length; ) {
          if (items[i].effect === 'x_pop' && followStarts.has(items[i].start_ms)) {
            log.push(`${items[i].effect} ${py(items[i].start_ms / 1000)}-${py(items[i].end_ms / 1000)}: followed a picture dropped at a cut (rule A), left out`);
            items.splice(i, 1);
          } else {
            i += 1;
          }
        }
      }
    }
    firstSecondGuard(items, this.reg, this.firstNotes, cut, o.firstSecondGuard, c); // EC13: before the variations, so they see the final items
    varyZoomBlurs(items, log, o.effectVariations, c);
    varyAlternating(items, log, o.effectVariations, () => new Layout({ eventlog: this.input.eventlog, words: this.input.words, planItems: items, captions: false }), c);
    varyPace(items, this.reg, log, this.durationMs, o.nonlinearPace, c);
    firstSecondGuard(items, this.reg, this.firstNotes, cut, o.firstSecondGuard, c); // EC13 again: the dip colour's flash length re-centres it and may start it earlier
  }

  // ---- Step 23: the B-roll clips ----

  // sim: build-plan.py:place_broll, last, on the finished items: a clip takes the screen. `broll` is the job's B-roll state (the phone's clips); null = no B-roll.
  placeBroll(broll: BrollState | null): void {
    placeBroll(
      {
        items: this.items,
        setAsset: (id, asset) => this.setAsset(id, asset),
        lay: this.lay,
        reg: this.reg,
        placement: this.placement,
        owner: this.owner,
        fate: this.fate,
        smoothTable: this.smoothTable,
        words: this.words,
        log: this.log,
      },
      broll,
      this.candidates
    );
  }

  // ---- Step 23b: HTML canvas animations ----

  // Places validated HTML canvas animations onto the finished plan items, dropping overlapping video (except `b_roll` / `html_animation`),
  // transition, text (including `x_pop`) and icon items while leaving facecam, captions and sound untouched.
  placeHtmlAnimations(animations?: readonly PlacedHtmlAnimation[] | null): void {
    this.htmlAnimationsPlaced = true;
    placeHtmlAnimations(
      {
        items: this.items,
        setAsset: (id, asset) => this.setAsset(id, asset),
        reg: this.reg,
        placement: this.placement,
        owner: this.owner,
        fate: this.fate,
        smoothTable: this.smoothTable,
        log: this.log,
      },
      animations ?? null
    );
  }

  // ---- Step 24: finish the plan ----

  // sim: build-plan.py:main, after place_broll: the items sorted by start (stable), numbered e1.., the first-second guard's notes into the log, the plan dict and
  // its cut structure. `meta`: the job's own values (Q26: `level` is the job's); `cuts`: the cuts of the edit.
  finish(meta: PlanMeta, cuts: BuildCuts): PlanDoc {
    const { items, log } = this;
    if (!this.htmlAnimationsPlaced && this.input.htmlAnimations?.length) {
      this.placeHtmlAnimations(this.input.htmlAnimations);
    }
    items.sort((x, y) => x.start_ms - y.start_ms);
    items.forEach((it, k) => {
      it.id = `e${k + 1}`;
    });
    for (const [it, text] of this.firstNotes) {
      log.push(`first-second guard: ${it ? `${it.id} ` : ''}${text}`);
    }
    const plan: PlanDoc = {
      contract_version: meta.contractVersion,
      plan_version: 1,
      session_id: meta.sessionId,
      level: meta.level,
      video: { output_duration_ms: this.durationMs },
      structure: { cuts: [], speed_segments: [] },
      facecam_track: this.track.map((f) => ({ ...f, radius: f.radius ?? null })),
      captions: { effect: 'c_word_highlight', emphasis_words: [] },
      palette: { mode: 'multi', colors: this.palette },
      warnings: [],
      items,
      assets: this.assetOrder.map((id) => this.assets[id]),
    };
    Object.assign(plan.structure, cutStructure(cuts, items, log));
    log.push(silenceLine(cuts));
    return plan;
  }

  // sim: build-plan.py:main, pictures.json: every picture of the decisions, where it ended up, or why it was left out.
  pictureRows(): PictureRow[] {
    const rows: PictureRow[] = [];
    for (const d of this.decisions) {
      if (!isPicture(d)) {
        continue;
      }
      const pl = this.placement[d.id] ?? {};
      const fate = this.fate[d.id] ?? { status: 'left out', why: 'not placed' };
      const row: PictureRow = {
        id: d.id,
        picture: `${d.effect_id} ${d.visual ?? 'None'}`,
        anchor_s: fate.anchor_s ?? pyRound(d.anchor_ms !== null && d.anchor_ms !== undefined ? d.anchor_ms / 1000 : d.start + LEAD_S, 2),
        ...fate,
      };
      if (pl.home === 'band' && fate.status !== 'left out') {
        Object.assign(row, { band_start_s: pl.enter_start, band_end_s: pl.exit_end, B: pl.band_bottom, art_px: pl.art_px, in_place_s: pl.hold_start });
      }
      rows.push(row);
    }
    return rows;
  }
}

// AI edit flow v2 (TS2-14, guide Step 24): the whole build and the picture-priority passes, ported from the sim (`build-plan.py:build_pass`,
// `build_with_picture_priority`). The sim runs every pass in its own process (a build keeps module state); here a pass is one `PlanBuild`, so the passes
// share nothing.
import { BrollState } from '../../broll/ai.edit.broll';
import { MeasuredPicture } from '../../pictures/ai.edit.pictures.band';
import { AssetFor, BuildInput, PictureRow, PlanBuild, PlanDoc } from './ai.edit.build';
import { BROLL_DROP_WHY } from './ai.edit.build.broll';
import { BuildCuts, PlanMeta } from './ai.edit.build.finish';
import { Decision, Placement, Shrink, SmoothRow } from './ai.edit.build.types';
import { CandidatesLog } from '../../trace/ai.edit.candidates';

// sim: build-plan.py:SHRINK_ROUNDS: at most this many extra builds to give a picture back its place.
export const SHRINK_ROUNDS = 12;

// What a plan is built from, besides the decisions and the layout inputs (`input`): the pictures the phone measured, the B-roll the phone cut and the
// edit's own values.
export interface PlanSources {
  // `options.smoothZoom` is the switch; `options.shrink` is ignored (the passes set it).
  input: BuildInput;
  assetFor: AssetFor;
  measureOf: (d: Decision) => MeasuredPicture | null;
  broll: BrollState | null;
  meta: PlanMeta;
  cuts: BuildCuts;
}

// What one pass gives (the sim's plan.json, placement.json, pictures.json, smooth_zoom table and build-log.txt).
export interface BuiltPass {
  plan: PlanDoc;
  placement: Placement;
  pictures: PictureRow[];
  smoothTable: SmoothRow[];
  log: string[];
}

// sim: build-plan.py:smooth_zoom.json.
export interface SmoothZoomReport {
  zooms: SmoothRow[];
  pictures_placed_smooth_off: number;
  pictures_placed_smooth_on: number;
  shrunk: Shrink;
}

export interface BuiltPlan extends BuiltPass {
  // null when the smooth zoom is off (the sim writes no smooth_zoom.json then).
  smooth_zoom: SmoothZoomReport | null;
}

// sim: build-plan.py:build_pass / main: one whole build of the same decisions, in the sim's order. `smooth` false builds the picture priority's reference: the
// smooth zoom off and no B-roll (the sim's scratch folder holds no broll.json). `candidates` (diagnosis trace, TSD-04): the rows of this pass's choice
// points; it changes nothing.
export const buildPass = (sources: PlanSources, smooth: boolean, shrink: Shrink, withBroll: boolean, candidates?: CandidatesLog): BuiltPass => {
  const b = new PlanBuild({ ...sources.input, options: { ...sources.input.options, smoothZoom: smooth, shrink } }, candidates);
  b.start();
  b.settlePictures(sources.assetFor);
  b.effects();
  b.makeLayout();
  b.placePictures(sources.measureOf);
  b.placeAllTexts();
  b.lateGuards();
  b.placeBroll(withBroll ? sources.broll : null);
  const plan = b.finish(sources.meta, sources.cuts);
  return { plan, placement: b.placement, pictures: b.pictureRows(), smoothTable: b.smoothTable, log: b.log };
};

const placed = (rows: readonly PictureRow[]) => rows.filter((r) => r.status !== 'left out');

// sim: build-plan.py:build_with_picture_priority (`__main__`): with the smooth zoom off, one build. With it on (E1 step 5, pictures keep priority: a longer zoom can
// take the band's room): build once with the smooth zoom off (the reference), then with it on; a picture the reference places and the smooth build leaves out
// gets its zoom shortened to the zoom's minimum, then dropped (the nearest stretched zoom first, one step per build), until no picture is newly left out. The
// picture never yields. A picture a B-roll clip took is not "lost". Every step is in the log. `pass` is the build of one pass (a spec scripts it).
// With `candidates` (diagnosis trace, TSD-04): the rows of the pass whose plan is kept (each pass collects its own; the others are thrown away), and,
// with the smooth zoom on, one `priority_pass` row per smooth build: the pictures it lost (`lost_to_zoom`) and the zoom chosen to shorten or drop (the
// nearest; the others `farther`), or why the passes stop. The log changes nothing.
export const buildWithPicturePriority = (sources: PlanSources, pass: typeof buildPass = buildPass, candidates?: CandidatesLog): BuiltPlan => {
  if (!sources.input.options.smoothZoom) {
    return { ...pass(sources, false, {}, true, candidates), smooth_zoom: null };
  }
  const decisions = new Map(sources.input.decisions.items.map((d) => [d.id, d]));
  const reference = pass(sources, false, {}, false);
  const wanted = new Set(placed(reference.pictures).map((r) => r.id));
  const shrink: Shrink = {};
  const notes: string[] = [];
  let last!: BuiltPass;
  let lost: string[] = [];
  let finished = false;
  // the rows of the last pass (the one whose plan is kept), and the `priority_pass` rows (diagnosis only)
  let passRows: CandidatesLog | undefined;
  const priority = candidates ? new CandidatesLog() : undefined;
  for (let round = 0; round <= SHRINK_ROUNDS; round += 1) {
    passRows = candidates ? new CandidatesLog() : undefined;
    last = pass(sources, true, shrink, true, passRows);
    const kept = new Set(last.pictures.filter((r) => r.status !== 'left out' || r.why === BROLL_DROP_WHY).map((r) => r.id)); // C5: a clip took it, not a zoom
    lost = [...wanted].filter((id) => !kept.has(id)).sort();
    const shrinkNow: Shrink = priority ? JSON.parse(JSON.stringify(shrink)) : {};
    const passRow = (picked: string | null, zooms: Array<{ id: string; ok: boolean; reason?: string; score?: number; detail?: { [key: string]: unknown } }>, note: string) =>
      priority?.add(() => ({
        point: 'priority_pass',
        subject: { round, wanted: [...wanted].sort(), shrink: shrinkNow },
        picked,
        candidates: [...lost.map((id) => ({ id, ok: false, reason: 'lost_to_zoom' })), ...zooms],
        note,
      }));
    if (!lost.length) {
      passRow(null, [], 'every picture the reference places is placed: this pass is kept');
      finished = true;
      break;
    }
    const pic = decisions.get(lost[0]) as Decision;
    const lo = pic.start - 2.0;
    const hi = pic.end + 2.0;
    // a zoom still in the plan that the smooth build changed for the layout: longer than the model asked (or a crop, which only counts as a zoom to the layout
    // when smooth), and overlapping the picture's moment
    const near = last.smoothTable.filter(
      (z) =>
        z.ms &&
        (shrink[z.id]?.level ?? 0) < 2 &&
        (z.ms > z.model_ms || z.effect === 'v_alt_crop') &&
        z.start_ms / 1000 < hi &&
        lo < (z.start_ms + z.ms) / 1000
    );
    if (!near.length) {
      notes.push(`smooth zoom: picture ${lost[0]} (${pic.visual ?? ''}) is left out and no stretched zoom is near it; the smooth zoom is not the cause`);
      passRow(null, [], `no stretched zoom near picture ${lost[0]}: the smooth zoom is not the cause, this pass is kept`);
      finished = true;
      break;
    }
    const gap = (z: SmoothRow) => Math.max(0, z.start_ms / 1000 - pic.end, pic.start - (z.start_ms + (z.ms as number)) / 1000);
    const z = near.reduce((best, x) => (gap(x) < gap(best) ? x : best));
    const level = (z.ms as number) <= z.min_ms || shrink[z.id]?.level === 1 ? 2 : 1;
    passRow(
      z.id,
      near.map((x) =>
        x === z
          ? { id: x.id, ok: true, score: gap(x), detail: { effect: x.effect, ms: x.ms, min_ms: x.min_ms, level: level === 2 ? 'drop' : 'shorten' } }
          : { id: x.id, ok: false, reason: 'farther', score: gap(x), detail: { effect: x.effect, ms: x.ms, min_ms: x.min_ms } }
      ),
      `picture ${lost[0]} had no room: the nearest stretched zoom is ${level === 2 ? 'dropped' : 'shortened to its minimum'} in the next build`
    );
    shrink[z.id] = { level, why: `picture ${lost[0]} (${pic.visual ?? ''}) had no room` };
  }
  if (!finished) {
    notes.push(`smooth zoom: picture(s) ${lost.join(', ')} still left out after ${SHRINK_ROUNDS} builds`);
  }
  last.log.push(...notes);
  if (candidates) {
    for (const r of passRows?.rows ?? []) candidates.add(r);
    for (const r of priority?.rows ?? []) candidates.add(r);
  }
  return {
    ...last,
    smooth_zoom: {
      zooms: last.smoothTable,
      pictures_placed_smooth_off: wanted.size,
      pictures_placed_smooth_on: placed(last.pictures).length,
      shrunk: shrink,
    },
  };
};

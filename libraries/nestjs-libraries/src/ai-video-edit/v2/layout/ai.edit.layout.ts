// AI edit flow v2 (TS2-09, guide Step 12): the layout facts the effects call reads, ported from the sim (`layout.py`: ratio_frames, board_height_share,
// title_words, art_px, resolve_slices, is_zoom, face_move_pose, Layout (constructor, to_out, face_home, obstacles, face_top, band_bottom,
// marks_between, marks, band_blockers, title_spoken, no_picture_windows), idle_stretches, idle_context). Pure code from the recorder's event log
// (the phone is the recorder; never a vision step). Times are the OUTPUT timeline's (the trimmed event log); the layout runs exactly as the sim
// with `captions=False` (guide D6.8). TS2-12 added the text boxes (text_box, bounds, span_obstacles, is_clear, phone_place) and the reframe side (reframe_cutoffs,
// reframe_side); TS2-13 added band_spacing and pictures_over_limit; TS2-14 added broll_blockers; TS2-15 made `covers` (the sim's `_covers`) public for the gates. The rest of `Layout` (the box search) is ported by the card that first needs it.
// The sim's old fixture `extra.json` (a log without chapters) is not ported (guide D6.7 c): a log without chapters has none, as a phone's does.
import { CONTRACT_MIRROR, ContractEffect } from '../data/contract.mirror';
import { SubtitleWord, spokenWords } from '../plan/ai.edit.transcript';
import { TimeMap, TimeMapCut } from '../plan/ai.edit.timemap';
import { formatFixed, formatG, pyRound } from '../py/format';
import { Candidate, CandidatesLog, CandidatesRow } from '../trace/ai.edit.candidates';
import {
  BAND_AFTER_SLIDE_S,
  BAND_END_GUARD_S,
  BAND_FACE_MOVE_GUARD_S,
  BAND_FILL,
  BAND_FLICKER_GAP_S,
  BAND_FRESH_INK_S,
  BAND_GAP_H,
  BAND_INK_GAP_H,
  BAND_MAX_H,
  BAND_PULSE_GUARD_S,
  BAND_START_GUARD_S,
  BOARD_PAD_MS,
  BROLL_AFTER_SLIDE_S,
  BROLL_END_GUARD_S,
  BROLL_GAP_MIN_S,
  BROLL_START_GUARD_S,
  ENTRANCE_CUT_GUARD_S,
  FACE_MOVES,
  GRID_MS,
  INK_LEAD_MS,
  LOW_EDGE_NO_CAPTIONS,
  OFF_MARGIN,
  PAD_W,
  PICTURE_MIN_PX,
  PICTURES_MAX_PER_MIN,
  PICTURES_WINDOW_S,
  PULSE_STRENGTH,
  RATIOS,
  SAFE_TOP_H,
  SLICE_MAX_STEPS,
  SLICE_TOL_H,
  TEXT_HALF,
  TITLE_SPOKEN_MARGIN_S,
  TITLE_SPOKEN_WORDS,
  ZOOMS,
} from './ai.edit.layout.constants';

// The event log cannot be read (no size, no duration): the sim's OSError / KeyError / ValueError. A caller with a fallback catches it.
export class LayoutInputError extends Error {}

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

// One thing that changed on screen (the request's `activity_map` entry); only what the layout reads.
export interface LayoutActivity {
  type: string;
  start_ms: number;
  end_ms: number;
  region?: Region;
  strength?: number;
}

// A chapter (a slide) of the event log. The sim's log names its time `t_ms`, the phone's request `start_ms`.
export interface LayoutChapter {
  t_ms?: number;
  start_ms?: number;
  kind?: string;
  title?: string | null;
  region?: Region | null;
}

export interface LayoutEventLog {
  video: { duration_ms: number; width?: unknown; height?: unknown; [key: string]: unknown };
  activity_map: unknown[];
  chapters?: unknown[] | null;
  facecam_track: unknown[];
  [key: string]: unknown;
}

// A plan item as the layout reads it (face moves, zooms; the plan's own items carry more).
export interface LayoutItem {
  effect?: string;
  layer?: string;
  start_ms: number;
  end_ms: number;
  params?: { [name: string]: unknown } | null;
  [key: string]: unknown;
}

export interface LayoutInput {
  eventlog: LayoutEventLog;
  // The words of the trimmed subtitles (output time); non-spoken entries are left out as the sim does.
  words: SubtitleWord[];
  planItems?: LayoutItem[];
  captions?: boolean;
}

// A keep-out shape at one moment, output fractions: ['rect', x0, y0, x1, y1] or ['circle', cx, cy, rw, rh].
export type Shape = ['rect', number, number, number, number] | ['circle', number, number, number, number];
export type Obstacle = [string, Shape];
type Circle = [number, number, number, number];
export type Rect = [number, number, number, number];

export interface RatioFrame {
  crop_h: number;
  out_w: number;
  out_h: number;
  safe: { x0: number; x1: number; y0: number; y1: number };
}

// sim: layout.py:ratio_frames: per output ratio, the top-anchored full-width crop of the master (OutputTimeline.cropFor), its size and safe rect.
export const ratioFrames = (vw: number, vh: number): { [ratio: string]: RatioFrame } => {
  const out: { [ratio: string]: RatioFrame } = {};
  for (const r of RATIOS) {
    const spec = CONTRACT_MIRROR.outputs[r];
    const [a, b] = r.split(':').map((x) => parseInt(x, 10));
    out[r] = { crop_h: Math.min(vh, Math.floor((vw * b) / a)), out_w: spec.width, out_h: spec.height, safe: spec.safe };
  }
  return out;
};

// sim: layout.py:board_height_share: the board panel's height as a share of the master height (a square of the screen width, portrait).
export const boardHeightShare = (vw: number, vh: number): number => Math.min(1.0, vw / vh);

// sim: layout.py:title_words: the words of a title or of speech for the "title is being spoken" test: lowercase, letters (and marks) only, words
// of two letters or fewer dropped.
export const titleWords = (text: string): string[] => {
  const out: string[] = [];
  for (const tok of text.split(/\s+/).filter((t) => t !== '')) {
    const w = [...tok.normalize('NFC').toLowerCase()].filter((ch) => /^[\p{L}\p{M}]$/u.test(ch));
    if (w.length > 2) {
      out.push(w.join(''));
    }
  }
  return out;
};

// sim: layout.py:art_px: the visible art's height (px) of a picture on a band `bottom` high: BAND_FILL of the usable height (B - SAFE_TOP_H).
export const artPx = (bottom: number, outH: number): number => BAND_FILL * (bottom - SAFE_TOP_H) * outH;

// sim: layout.py:resolve_slices: the band edge `bottom` (output height share) so that no box [label, y0, y1] is cut in half by it. The highest
// straddling box is resolved first, then every box is checked again (at most SLICE_MAX_STEPS steps): (a) raise the edge to just above it when
// the picture's art stays PICTURE_MIN_PX; else (b) when it is not fresh ink (labels in `fresh`), lower the edge to just below it (covered
// completely), only up to `faceCap` and never over a fresh mark; else blocked. Returns [bottom, null] or [null, why naming the box].
export const resolveSlices = (
  bottom: number,
  faceCap: number,
  boxes: ReadonlyArray<readonly [string, number, number]>,
  fresh: ReadonlySet<string>,
  outH: number
): [number | null, string | null] => {
  let cut: Array<readonly [string, number, number]> = [];
  for (let step = 0; step <= SLICE_MAX_STEPS; step++) {
    cut = boxes.filter((b) => b[1] < bottom - SLICE_TOL_H && b[2] > bottom + SLICE_TOL_H).sort((x, y) => x[1] - y[1]);
    if (!cut.length) {
      return [pyRound(bottom, 4), null];
    }
    const [label, y0, y1] = cut[0];
    if (artPx(y0 - BAND_INK_GAP_H, outH) >= PICTURE_MIN_PX - 1e-6) {
      bottom = y0 - BAND_INK_GAP_H; // (a) raise: the mark is fully visible below
    } else if (
      !fresh.has(label) &&
      y1 + BAND_INK_GAP_H <= faceCap + 1e-9 &&
      boxes.filter((b) => fresh.has(b[0])).every((b) => b[1] >= y1 + BAND_INK_GAP_H - SLICE_TOL_H)
    ) {
      bottom = y1 + BAND_INK_GAP_H; // (b) lower: the stale mark is fully covered
    } else {
      break;
    }
  }
  const [label, y0, y1] = cut[0];
  return [null, `the band edge would cut ${label} in half (it spans ${formatFixed(y0, 2)}-${formatFixed(y1, 2)} H)`];
};

// sim: layout.py:is_zoom: a zoom the layout keeps clear of the face (it holds zoomed, so the face top moves). The effects collection is always on
// (the menu decides), so the collection's zooms count; a smooth `v_alt_crop` holds the close crop for at least 0.6 s, a snap one never did.
const COLLECTION_ZOOMS = ['tr_zoom_blur', 'tr_focus_in', 'v_crash_zoom', 'v_reframe'];
export const isZoom = (item: Pick<LayoutItem, 'effect' | 'params'>): boolean => {
  const e = item.effect;
  if (e !== undefined && COLLECTION_ZOOMS.includes(e)) {
    return true;
  }
  return (e !== undefined && ZOOMS.includes(e)) || (e === 'v_alt_crop' && (item.params ?? {}).curve === 'smooth');
};

// ---- the renderer's easing and face-move maths (Ease.java, FaceMove, FaceStepAside, FaceDodge, FaceHero, FaceRoll, FaceLayout) ----
const clamp01 = (v: number) => Math.max(0.0, Math.min(1.0, v));

const progress = (t: number, start: number, length: number): number => {
  if (length <= 0) {
    return t >= start ? 1.0 : 0.0;
  }
  return clamp01((t - start) / length);
};

const inCubic = (p: number) => {
  const q = clamp01(p);
  return q * q * q;
};

const outCubic = (p: number) => {
  const q = 1 - clamp01(p);
  return 1 - q * q * q;
};

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

const hold = (centre: number, radius: number) => (radius >= 0.5 ? 0.5 : Math.max(radius, Math.min(1 - radius, centre)));

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// sim: layout.py:p_num: a number param of the item, else the registry entry's default, else `fallback`.
export const pNum = (item: Pick<LayoutItem, 'params'>, entry: ContractEffect | undefined, key: string, fallback: number): number => {
  const v = (item.params ?? {})[key];
  if (isNumber(v)) {
    return v;
  }
  const d = (entry?.default_params ?? {})[key];
  return isNumber(d) ? d : fallback;
};

// sim: layout.py:p_enum: an enum param of the item when it is one of the entry's allowed values, else the entry's default, else `fallback`.
export const pEnum = (item: Pick<LayoutItem, 'params'>, entry: ContractEffect | undefined, key: string, fallback: string): unknown => {
  const v = (item.params ?? {})[key];
  const allowed = entry?.param_enums?.[key];
  const d = key in (entry?.default_params ?? {}) ? entry!.default_params![key] : fallback;
  return typeof v === 'string' && (!allowed || !allowed.length || allowed.includes(v)) ? v : d;
};

// The `layout_face_move` row of faceMovePose, or null when the pose follows the params as written (nothing is added then). Reads only.
const faceMoveRow = (item: LayoutItem & { effect: string }, entry: ContractEffect | undefined, t: number, c: Circle): CandidatesRow | null => {
  const eid = item.effect;
  const [, , rw, rh] = c;
  const looked: Candidate[] = [];
  // the enum params the pose reads, with the fallbacks faceMovePose uses
  const enums: Array<[string, string]> = eid === 'f_roll' ? [['direction', 'right']] : eid === 'f_step_aside' ? [['direction', 'down']] : eid === 'f_dodge' ? [['to', 'left']] : [];
  for (const [key, fallback] of enums) {
    const asked = (item.params ?? {})[key];
    const used = pEnum(item, entry, key, fallback);
    if (asked !== undefined && asked !== used) {
      looked.push({ id: key, ok: false, reason: 'not_allowed', detail: { asked, used } });
    }
  }
  if (eid === 'f_hero') {
    const want = Math.max(1.0, pNum(item, entry, 'scale_to', 1.4));
    let sc = want;
    if (rw > 0) {
      sc = Math.min(sc, 0.5 / rw);
    }
    if (rh > 0) {
      sc = Math.min(sc, 0.5 / rh);
    }
    sc = Math.max(1.0, sc);
    if (sc !== want) {
      looked.push({ id: 'scale_to', ok: true, reason: 'held_inside_frame', detail: { asked: want, used: sc, face_w: rw, face_h: rh } });
    }
  }
  if (!looked.length) {
    return null;
  }
  return {
    point: 'layout_face_move',
    subject: { effect: eid, start_ms: item.start_ms, end_ms: item.end_ms, t_ms: t },
    picked: null,
    candidates: looked,
  };
};

// sim: layout.py:face_move_pose: the face copy during a move at output time t, given the home circle c = [cx, cy, rw, rh] in output fractions:
// a list of circles (empty when the face is off screen). Ported from the renderer's FaceMove subclasses. With a `log` (diagnosis trace, TSD-04), one
// `layout_face_move` row when the pose does not follow the move's params as written: an enum value the contract does not allow (the default is used)
// or the f_hero scale held so the face stays inside the frame. The log changes nothing.
export const faceMovePose = (item: LayoutItem & { effect: string }, entry: ContractEffect | undefined, t: number, c: Circle, log?: CandidatesLog): Circle[] => {
  log?.add(() => faceMoveRow(item, entry, t, c));
  const eid = item.effect;
  const s = item.start_ms;
  const e = item.end_ms;
  const span = e - s;
  const [cx, cy, rw, rh] = c;
  if (eid === 'y_face_grow_slide_shrink' || eid === 'y_slide_grow_face_shrink') {
    const inMs = Math.min(Math.max(pyRound(pNum(item, entry, 'in_ms', 200)), 0), span);
    const outMs = Math.min(Math.max(pyRound(pNum(item, entry, 'out_ms', 150)), 0), span - inMs);
    const enter = outCubic(progress(t, s, inMs));
    const mix =
      eid === 'y_face_grow_slide_shrink'
        ? Math.min(enter, 1 - outCubic(progress(t, e - outMs, outMs)))
        : Math.min(enter, 1 - outCubic(progress(t, s + inMs, e - s - inMs)));
    const frame = lerp(1, Math.min(1.0, pNum(item, entry, 'frame_scale_to', 0.92)), mix);
    const grow = lerp(1, Math.max(1.0, pNum(item, entry, 'face_scale_to', 1.5)), mix);
    const x = 0.5 + (cx - 0.5) * frame;
    const y = 0.5 + (cy - 0.5) * frame;
    const w = rw * frame * grow;
    const h = rh * frame * grow;
    return [[hold(x, w), hold(y, h), w, h]];
  }
  if (eid === 'f_hero') {
    const inMs = Math.min(Math.max(pyRound(pNum(item, entry, 'in_ms', 300)), 0), span);
    const outMs = Math.min(Math.max(pyRound(pNum(item, entry, 'out_ms', 300)), 0), span - inMs);
    const a = Math.min(outCubic(progress(t, s, inMs)), 1 - inCubic(progress(t, e - outMs, outMs)));
    let sc = Math.max(1.0, pNum(item, entry, 'scale_to', 1.4));
    if (rw > 0) {
      sc = Math.min(sc, 0.5 / rw);
    }
    if (rh > 0) {
      sc = Math.min(sc, 0.5 / rh);
    }
    sc = Math.max(1.0, sc);
    const tx = hold(0.5, rw * sc);
    const ty = hold(pNum(item, entry, 'center_y', 0.45), rh * sc);
    const k = lerp(1, sc, a);
    return [[lerp(cx, tx, a), lerp(cy, ty, a), rw * k, rh * k]];
  }
  if (eid === 'f_roll') {
    const right = pEnum(item, entry, 'direction', 'right') !== 'left';
    const ex = right ? 1 + rw + OFF_MARGIN : -rw - OFF_MARGIN;
    const nx = right ? -rw - OFF_MARGIN : 1 + rw + OFF_MARGIN;
    const p = progress(t, s, span);
    let x: number;
    if (p < 0.45) {
      x = lerp(cx, ex, inCubic(p / 0.45));
    } else if (p < 0.55) {
      x = ex;
    } else {
      x = lerp(nx, cx, outCubic((p - 0.55) / 0.45));
    }
    return [[x, cy, rw, rh]];
  }
  // f_step_aside, f_dodge: there and back
  const inMs = Math.min(Math.max(pyRound(pNum(item, entry, 'in_ms', 350)), 0), span);
  const outMs = Math.min(Math.max(pyRound(pNum(item, entry, 'out_ms', 350)), 0), span - inMs);
  const a = Math.min(inCubic(progress(t, s, inMs)), 1 - outCubic(progress(t, e - outMs, outMs)));
  let tx: number;
  let ty: number;
  if (eid === 'f_step_aside') {
    const d = pEnum(item, entry, 'direction', 'down');
    [tx, ty] = d === 'left' ? [-rw - OFF_MARGIN, cy] : d === 'right' ? [1 + rw + OFF_MARGIN, cy] : [cx, 1 + rh + OFF_MARGIN];
  } else {
    const to = pEnum(item, entry, 'to', 'left');
    const dist = pNum(item, entry, 'distance', 0.3);
    const dy = rw > 0 ? (dist * rh) / rw : 0;
    [tx, ty] = to === 'right' ? [cx + dist, cy] : to === 'up' ? [cx, cy - dy] : to === 'down' ? [cx, cy + dy] : [cx - dist, cy];
    tx = hold(tx, rw);
    ty = hold(ty, rh);
  }
  return [[lerp(cx, tx, a), lerp(cy, ty, a), rw, rh]];
};

const ENTRIES: Map<string, ContractEffect> = new Map(CONTRACT_MIRROR.effects.map((e): [string, ContractEffect] => [e.id, e]));

// sim: layout.py:sec.
const sec = (ms: number) => formatFixed(ms / 1000, 1);

// sim: common.py: `(x or "")`/`str()` of a title or kind in a label.
const labelOf = (value: unknown): string => (value === null || value === undefined ? 'None' : String(value));

const required = (value: unknown, what: string): number => {
  if (!isNumber(value)) {
    throw new LayoutInputError(`the event log has no ${what}`);
  }
  return value;
};

// sim: layout.py:Layout.
export class Layout {
  readonly vw: number;
  readonly vh: number;
  readonly dur: number;
  readonly frames: { [ratio: string]: RatioFrame };
  readonly captions: boolean;
  readonly notes: string[] = [];
  readonly track: Array<[number, number, number, number]>;
  readonly boardRect: Region;
  // The text zones of the contract: zone -> [x, y] of its centre in the safe rect.
  readonly zones: { [zone: string]: [number, number] } = CONTRACT_MIRROR.zones;
  readonly slideTs: number[];
  // [t0, t1, label, region]
  readonly titles: Array<[number, number, string, Region]> = [];
  // [t0, t1, the title's text, region]: only titles that have a real text
  readonly titleTexts: Array<[number, number, string, Region]> = [];
  // [from, to, board's region]
  readonly boards: Array<[number, number, Region]> = [];
  // [t0, t1, label, region]: visible from INK_LEAD_MS before the stroke to the slide change
  readonly inks: Array<[number, number, string, Region]> = [];
  // [stroke end ms, visible from, visible to, label, region]: the strokes, not pulses
  readonly freshInks: Array<[number, number, number, string, Region]> = [];
  readonly drawings: Array<[number, number]> = [];
  readonly strokes: Array<[number, number]> = [];
  readonly pulses: Array<[number, number]> = [];
  readonly moves: LayoutItem[];
  readonly zooms: LayoutItem[];
  readonly planItems: LayoutItem[];
  readonly words: SubtitleWord[];
  // The output ms of every cut: a run sets it (sim: layout.cut_points(run_dir)); a band may not enter there.
  cutPoints: number[] = [];
  // Diagnosis trace (TSD-04): a build sets it so the face moves' `layout_face_move` rows are written, once per move and ratio (the first time a pose
  // is looked at). Null: nothing is collected. Reading it never changes a box.
  candidates: CandidatesLog | null = null;
  private readonly posesLogged = new Set<string>();

  constructor(input: LayoutInput) {
    const video = input.eventlog?.video;
    this.vw = required(video?.width, 'video width');
    this.vh = required(video?.height, 'video height');
    this.dur = required(video?.duration_ms, 'video duration');
    this.frames = ratioFrames(this.vw, this.vh);
    this.captions = input.captions ?? false;
    const planItems = input.planItems ?? [];

    this.track = (input.eventlog.facecam_track as Array<{ t_ms: number; cx: number; cy: number; r?: number; radius?: number }>)
      .map((f): [number, number, number, number] => [f.t_ms, f.cx, f.cy, (('r' in f ? f.r : f.radius) as number) ?? NaN])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || x[3] - y[3]);
    if (!this.track.length) {
      this.notes.push('no facecam track in the log: the face is not a keep-out');
    }
    const acts = [...(input.eventlog.activity_map as LayoutActivity[])].sort((x, y) => x.start_ms - y.start_ms || x.end_ms - y.end_ms);

    // chapters (title regions): the log's, else unknown
    const chapters = ((input.eventlog.chapters as LayoutChapter[] | null | undefined) ?? []).map((c) => ({
      ...c,
      at: (c.t_ms ?? c.start_ms) as number,
    }));
    if (!chapters.length) {
      this.notes.push('title region unknown');
    }
    // The board keep-out covers the board panel and its own controls (pencil, Clear): the app sizes the panel as a square as wide as the screen
    // at the top (MainActivity.sizeDrawingBoard), the tool bar inside it
    this.boardRect = { x: 0.0, y: 0.0, w: 1.0, h: boardHeightShare(this.vw, this.vh) };
    this.slideTs = [
      ...new Set([...acts.filter((a) => a.type === 'slide_change').map((a) => a.start_ms), ...chapters.filter((c) => c.at > 0).map((c) => c.at)]),
    ].sort((x, y) => x - y);

    const nextSlide = (t: number) => this.slideTs.find((s) => s > t) ?? this.dur;

    chapters.forEach((c, k) => {
      if (c.region) {
        this.titles.push([c.at, nextSlide(c.at), `title c${k + 1} '${labelOf(c.title || c.kind)}'`, c.region]);
        if ((c.title || '').trim()) {
          this.titleTexts.push([c.at, nextSlide(c.at), (c.title as string).trim(), c.region]);
        }
      }
    });

    let open: LayoutActivity | null = null;
    for (const a of acts) {
      if (a.type === 'board_show' && open === null) {
        open = a;
      } else if (a.type === 'board_hide' && open !== null) {
        this.boards.push([open.start_ms, a.start_ms, open.region as Region]);
        open = null;
      }
    }
    if (open !== null) {
      this.boards.push([open.start_ms, this.dur, open.region as Region]);
    }

    let n = 0;
    for (const a of acts) {
      if (a.type !== 'brush') {
        continue;
      }
      n += 1;
      const board = this.boards.find((b) => b[0] <= a.start_ms && a.start_ms <= b[1]);
      let t1: number;
      let what: string;
      if ((a.strength ?? 1) < PULSE_STRENGTH) {
        [t1, what] = [a.end_ms, 'pulse'];
      } else if (board) {
        [t1, what] = [Math.min(board[1], nextSlide(a.start_ms)), 'board ink'];
      } else {
        [t1, what] = [nextSlide(a.start_ms), 'ink'];
      }
      this.inks.push([a.start_ms - INK_LEAD_MS, Math.max(t1, a.end_ms), `${what} d${n}`, a.region as Region]);
      if (what !== 'pulse') {
        this.freshInks.push([a.end_ms, a.start_ms - INK_LEAD_MS, Math.max(t1, a.end_ms), `${what} d${n}`, a.region as Region]);
      }
    }

    // When the speaker is drawing: each stroke (not a pulse) while it is drawn, and the board while it shows
    for (const a of acts) {
      if (a.type === 'brush' && (a.strength ?? 1) >= PULSE_STRENGTH) {
        this.drawings.push([a.start_ms, a.end_ms]);
        this.strokes.push([a.start_ms, a.end_ms]);
      }
    }
    for (const [b0, b1] of this.boards) {
      this.drawings.push([b0, b1]);
    }
    // Pulses (undo, clear, board text: the speaker pointing at something), while they last
    for (const a of acts) {
      if (a.type === 'brush' && (a.strength ?? 1) < PULSE_STRENGTH) {
        this.pulses.push([a.start_ms, a.end_ms]);
      }
    }
    this.moves = planItems.filter((i) => i.effect !== undefined && FACE_MOVES.includes(i.effect));
    this.zooms = planItems.filter((i) => isZoom(i));
    this.planItems = [...planItems];
    this.words = spokenWords(input.words ?? []);
  }

  // sim: Layout.to_out: a master-fraction region {x, y, w, h} as an output rect [x0, y0, x1, y1].
  toOut(region: Region, ratio: string): Rect {
    const k = this.vh / this.frames[ratio].crop_h;
    return [region.x, region.y * k, region.x + region.w, (region.y + region.h) * k];
  }

  // sim: Layout.face_home: the facecam's home circle [cx, cy, rw, rh] at time t (output fractions), or null without a track.
  faceHome(t: number, ratio: string): Circle | null {
    let key: [number, number, number, number] | null = null;
    for (const f of this.track) {
      if (f[0] <= t) {
        key = f;
      }
    }
    key = key ?? this.track[0] ?? null;
    if (key === null) {
      return null;
    }
    const ch = this.frames[ratio].crop_h;
    return [key[1], (key[2] * this.vh) / ch, key[3], (key[3] * this.vw) / ch];
  }

  // sim: Layout.obstacles: every keep-out at output time t: [label, shape].
  obstacles(t: number, ratio: string): Obstacle[] {
    const res: Obstacle[] = [];
    for (const [t0, t1, label, reg] of [...this.titles, ...this.inks]) {
      if (t0 <= t && t < t1) {
        res.push([label, ['rect', ...this.toOut(reg, ratio)]]);
      }
    }
    for (const [b0, b1] of this.boards) {
      if (b0 - BOARD_PAD_MS <= t && t <= b1 + BOARD_PAD_MS) {
        res.push(['board', ['rect', ...this.toOut(this.boardRect, ratio)]]);
      }
    }
    const home = this.faceHome(t, ratio);
    if (home) {
      const moving = this.moves.filter((m) => m.start_ms <= t && t < m.end_ms);
      if (moving.length) {
        // the baked circle is painted over; the copy is where the move puts it
        const m = moving[moving.length - 1];
        // the trace's row of this move, the first time it is looked at in this ratio (diagnosis only)
        let poseLog: CandidatesLog | undefined;
        if (this.candidates) {
          const key = `${ratio}|${m.effect}|${m.start_ms}|${m.end_ms}`;
          if (!this.posesLogged.has(key)) {
            this.posesLogged.add(key);
            poseLog = this.candidates;
          }
        }
        for (const c of faceMovePose(m as LayoutItem & { effect: string }, ENTRIES.get(m.effect as string), t, home, poseLog)) {
          res.push([`face (${m.effect})`, ['circle', ...c]]);
        }
      } else {
        res.push(['face', ['circle', ...home]]);
      }
    }
    const zooms = this.zooms.filter((z) => z.start_ms <= t && t < z.end_ms);
    if (zooms.length) {
      // zoomed and unzoomed both count (the curve is not followed)
      let k = 1.0;
      for (const z of zooms) {
        k *= Math.max(1.0, pNum(z, ENTRIES.get(z.effect as string), 'scale_to', 1.1));
      }
      const z = zooms[zooms.length - 1];
      const entry = ENTRIES.get(z.effect as string);
      let zx: number;
      let zy: number;
      if (z.effect === 'v_spotlight') {
        const [ox0, oy0, ox1, oy1] = this.toOut(
          { x: pNum(z, undefined, 'x', 0), y: pNum(z, undefined, 'y', 0), w: pNum(z, undefined, 'w', 1), h: pNum(z, undefined, 'h', 1) },
          ratio
        );
        [zx, zy] = [clamp01((ox0 + ox1) / 2), clamp01((oy0 + oy1) / 2)];
      } else if (z.effect === 'v_alt_crop' || z.effect === 'v_reframe') {
        // the crop's own centre (center_x / center_y, default 0.5 / 0.5)
        [zx, zy] = [pNum(z, entry, 'center_x', 0.5), pNum(z, entry, 'center_y', 0.5)];
      } else {
        [zx, zy] = [pNum(z, undefined, 'cx', 0.5), pNum(z, undefined, 'cy', 0.5)];
      }
      for (const [label, sh] of [...res]) {
        if (sh[0] === 'rect') {
          res.push([label, ['rect', zx + (sh[1] - zx) * k, zy + (sh[2] - zy) * k, zx + (sh[3] - zx) * k, zy + (sh[4] - zy) * k]]);
        } else {
          res.push([label, ['circle', zx + (sh[1] - zx) * k, zy + (sh[2] - zy) * k, sh[3] * k, sh[4] * k]]);
        }
      }
    }
    return res;
  }

  // sim: Layout.face_top: the face's highest point (output height share) anywhere in [t0, t1) ms, zooms counted; null: no face.
  faceTop(t0: number, t1: number, ratio: string = '9:16'): number | null {
    const tops: number[] = [];
    let t = t0;
    const end = Math.max(t0, t1 - 1);
    for (;;) {
      for (const [lb, sh] of this.obstacles(t, ratio)) {
        if (lb.startsWith('face') && sh[0] === 'circle') {
          tops.push(sh[2] - sh[4]);
        }
      }
      if (t >= end) {
        break;
      }
      t = Math.min(end, t + GRID_MS);
    }
    return tops.length ? Math.min(...tops) : null;
  }

  // sim: Layout._face_band_bottom: the band's bottom from the face alone: its top minus BAND_GAP_H, stopped at BAND_MAX_H.
  faceBandBottom(t0: number, t1: number, ratio: string = '9:16'): number {
    const top = this.faceTop(t0, t1, ratio);
    return top === null ? BAND_MAX_H : Math.min(BAND_MAX_H, top - BAND_GAP_H);
  }

  // sim: Layout.band_bottom: [bottom, null] for a band shown t0..t1 ms: the face's top minus BAND_GAP_H, stopped at BAND_MAX_H, and lowered to
  // just above any fresh ink (a stroke drawn in the last BAND_FRESH_INK_S s before the band that is still on screen); fixed for the whole span.
  // Then its edge never cuts a drawn mark or a title in half (resolveSlices). [null, why] when the picture's visible art would be under
  // PICTURE_MIN_PX or an edge cannot be placed.
  bandBottom(t0: number, t1: number, ratio: string = '9:16'): [number | null, string | null] {
    const f = this.frames[ratio];
    const faceCap = this.faceBandBottom(t0, t1, ratio);
    let bottom = faceCap;
    let inkWhy: string | null = null;
    for (const [end, v0, v1, label, reg] of this.freshInks) {
      if (end >= t0 - BAND_FRESH_INK_S * 1000 && v0 < t1 && t0 < v1) {
        const top = this.toOut(reg, ratio)[1];
        if (top < bottom) {
          bottom = top - BAND_INK_GAP_H;
          inkWhy = `fresh ink at ${label} (drawn until ${sec(end)} s, top at ${formatFixed(top, 2)} H)`;
        }
      }
    }
    const px = artPx(bottom, f.out_h);
    if (px < PICTURE_MIN_PX - 1e-6) {
      const what = inkWhy ? `${inkWhy}: ` : '';
      return [null, `${what}the band above would leave a picture ${formatFixed(Math.max(px, 0), 0)} px tall, under ${PICTURE_MIN_PX} px`];
    }
    // the band's edge clears every mark and title completely or covers it completely, never cuts one in half
    const fresh = new Set(this.freshInks.filter(([end]) => end >= t0 - BAND_FRESH_INK_S * 1000).map((x) => x[3]));
    return resolveSlices(bottom, faceCap, this.marksBetween(t0, t1, ratio), fresh, f.out_h);
  }

  // sim: Layout.marks_between: the drawn marks and titles on screen at some moment of [t0, t1) ms, no pulses: [label, y0, y1] as output height
  // shares. Next to the band's edge a mark must lie wholly above or wholly below it.
  marksBetween(t0: number, t1: number, ratio: string = '9:16'): Array<[string, number, number]> {
    return this.marks(ratio)
      .filter(([a, b]) => a < t1 && t0 < b)
      .map(([, , label, y0, y1]): [string, number, number] => [label, y0, y1]);
  }

  // sim: Layout.marks: every drawn stroke (board ink included, not pulses) and every title region: [visible from, visible to ms, label, y0, y1].
  marks(ratio: string = '9:16'): Array<[number, number, string, number, number]> {
    return [...this.titles, ...this.inks.filter((i) => !i[2].startsWith('pulse'))].map(([t0, t1, label, reg]) => {
      const r = this.toOut(reg, ratio);
      return [t0, t1, label, r[1], r[3]];
    });
  }

  // sim: Layout.band_blockers: why a band may not show anywhere in [t0, t1) ms (spacing aside): plain reasons, empty when it may.
  // `items`: the plan items whose face moves count (default: the ones this layout was made with).
  bandBlockers(t0: number, t1: number, items?: LayoutItem[]): string[] {
    const why: string[] = [];
    const hit = (a: number, b: number) => a < t1 && t0 < b;
    const draw = this.drawings.find(([a, b]) => hit(a, b));
    if (draw) {
      why.push(`a drawing is in progress ${sec(draw[0])}-${sec(draw[1])} s`);
    }
    const board = this.boards.find(([a, b]) => hit(a - BOARD_PAD_MS, b + BOARD_PAD_MS));
    if (board) {
      why.push(`the board shows ${sec(board[0])}-${sec(board[1])} s`);
    }
    const after = BAND_AFTER_SLIDE_S * 1000;
    const slide = this.slideTs.find((s) => hit(s, s + after));
    if (slide !== undefined) {
      why.push(`within ${formatG(BAND_AFTER_SLIDE_S)} s after the slide change at ${sec(slide)} s`);
    }
    const guard = BAND_FACE_MOVE_GUARD_S * 1000;
    const moves = (items ?? this.planItems).filter((i) => i.layer === 'facecam' || (i.effect !== undefined && FACE_MOVES.includes(i.effect)));
    const move = moves.find((m) => hit(m.start_ms - guard, m.end_ms + guard));
    if (move) {
      why.push(`within ${formatG(BAND_FACE_MOVE_GUARD_S)} s of the face move ${move.effect} ${sec(move.start_ms)}-${sec(move.end_ms)} s`);
    }
    const pg = BAND_PULSE_GUARD_S * 1000;
    const pulse = this.pulses.find(([a, b]) => hit(a - pg, b + pg));
    if (pulse) {
      why.push(`a pulse (the speaker pointing) is live ${sec(pulse[0])}-${sec(pulse[1])} s`);
    }
    if (t0 < BAND_START_GUARD_S * 1000) {
      why.push(`in the first ${formatG(BAND_START_GUARD_S)} s of the video`);
    }
    if (t1 > this.dur - BAND_END_GUARD_S * 1000) {
      why.push(`in the last ${formatG(BAND_END_GUARD_S)} s of the video`);
    }
    const spoken = this.titleSpoken(t0, t1);
    if (spoken) {
      why.push(spoken);
    }
    const cut = this.cutPoints.find((c) => Math.abs(c - t0) < ENTRANCE_CUT_GUARD_S * 1000 - 1e-6);
    if (cut !== undefined) {
      why.push(`the band would enter within ${formatG(ENTRANCE_CUT_GUARD_S)} s of the cut at ${sec(cut)} s`);
    }
    return why;
  }

  // sim: Layout.broll_blockers (C5): why a B-roll clip may not show in [t0, t1) ms, plain reasons, empty when it may. `items`: the plan items whose face moves count
  // (default: the ones this layout was made with; a b_roll item itself is never a face move). `others`: [start ms, end ms] of the other clips (BROLL_GAP_MIN_S apart).
  brollBlockers(t0: number, t1: number, items?: LayoutItem[], others: ReadonlyArray<readonly [number, number]> = []): string[] {
    const why: string[] = [];
    const hit = (a: number, b: number) => a < t1 && t0 < b;
    const draw = this.drawings.find(([a, b]) => hit(a, b));
    if (draw) {
      why.push(`a drawing is in progress ${sec(draw[0])}-${sec(draw[1])} s`);
    }
    const board = this.boards.find(([a, b]) => hit(a - BOARD_PAD_MS, b + BOARD_PAD_MS));
    if (board) {
      why.push(`the board shows ${sec(board[0])}-${sec(board[1])} s`);
    }
    const after = BROLL_AFTER_SLIDE_S * 1000;
    const slide = this.slideTs.find((s) => hit(s, s + after));
    if (slide !== undefined) {
      why.push(`within ${formatG(BROLL_AFTER_SLIDE_S)} s after the slide change at ${sec(slide)} s`);
    }
    const moves = (items ?? this.planItems).filter((i) => i.layer === 'facecam' || (i.effect !== undefined && FACE_MOVES.includes(i.effect)));
    const move = moves.find((m) => hit(m.start_ms, m.end_ms));
    if (move) {
      why.push(`it overlaps the face move ${move.effect} ${sec(move.start_ms)}-${sec(move.end_ms)} s`);
    }
    if (t0 < BROLL_START_GUARD_S * 1000) {
      why.push(`in the first ${formatG(BROLL_START_GUARD_S)} s of the video (the hook)`);
    }
    if (t1 > this.dur - BROLL_END_GUARD_S * 1000) {
      why.push(`in the last ${formatG(BROLL_END_GUARD_S)} s of the video (the payoff)`);
    }
    const gap = BROLL_GAP_MIN_S * 1000 - 1e-6;
    const near = [...others].sort((x, y) => x[0] - y[0] || x[1] - y[1]).find(([a, b]) => !(a === t0 && b === t1) && a < t1 + gap && t0 < b + gap);
    if (near) {
      why.push(`less than ${formatG(BROLL_GAP_MIN_S)} s from the b-roll at ${sec(near[0])}-${sec(near[1])} s`);
    }
    return why;
  }

  // sim: Layout.title_spoken: a plain reason when the band would cover a title (its top above the band's bottom) while the speaker says its words
  // (TITLE_SPOKEN_WORDS or more distinct title words within TITLE_SPOKEN_MARGIN_S of the band), else null.
  titleSpoken(t0: number, t1: number, ratio: string = '9:16'): string | null {
    if (!this.titleTexts.length || !this.words.length) {
      return null;
    }
    const bottom = this.faceBandBottom(t0, t1, ratio);
    const m = TITLE_SPOKEN_MARGIN_S * 1000;
    let said: Set<string> | null = null;
    for (const [a, b, text, reg] of this.titleTexts) {
      if (!(a < t1 && t0 < b) || this.toOut(reg, ratio)[1] >= bottom) {
        continue;
      }
      if (said === null) {
        said = new Set(this.words.filter((x) => x.startMs < t1 + m && x.endMs > t0 - m).flatMap((x) => titleWords(x.text)));
      }
      const common = [...new Set(titleWords(text))].filter((w) => said!.has(w)).sort();
      if (common.length >= TITLE_SPOKEN_WORDS) {
        return `the title '${text}' is being spoken (words: ${common.join(', ')})`;
      }
    }
    return null;
  }

  // sim: Layout.band_spacing: why a band t0..t1 ms breaks the anti-flicker gap against the other bands [start ms, end ms], or null: one band's exit and the next
  // band's enter must be BAND_FLICKER_GAP_S or more apart.
  static bandSpacing(t0: number, t1: number, bands: ReadonlyArray<readonly [number, number]>): string | null {
    const need = BAND_FLICKER_GAP_S * 1000 - 1e-6;
    const sorted = [...bands].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    for (const [b0, b1] of sorted) {
      if (b0 === t0 && b1 === t1) {
        continue;
      }
      if (b0 < t0 && t0 - b1 < need) {
        return `less than ${formatG(BAND_FLICKER_GAP_S)} s after the band that ends at ${sec(b1)} s`;
      }
      if (b0 >= t0 && b0 - t1 < need) {
        return `less than ${formatG(BAND_FLICKER_GAP_S)} s before the band at ${sec(b0)} s`;
      }
    }
    return null;
  }

  // sim: Layout.no_picture_windows: the stretches of the output timeline where no picture may start (V14), [start ms, end ms]: every step of
  // stepMs from 0 to the end where a nominal nominalMs band is blocked (bandBlockers) or has no room for a PICTURE_MIN_PX picture (bandBottom),
  // merged; stretches under minMs are dropped.
  noPictureWindows(items?: LayoutItem[], stepMs = 100, nominalMs = 2000, minMs = 300): Array<[number, number]> {
    const out: Array<[number, number]> = [];
    let cur: [number, number] | null = null;
    for (let t = 0; t < this.dur; t += stepMs) {
      const t1 = Math.min(this.dur, t + nominalMs);
      if (this.bandBlockers(t, t1, items).length || this.bandBottom(t, t1)[0] === null) {
        cur = cur ? [cur[0], t + stepMs] : [t, t + stepMs];
      } else if (cur) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) {
      out.push(cur);
    }
    return out.map(([a, b]): [number, number] => [a, Math.min(b, this.dur)]).filter(([a, b]) => b - a >= minMs);
  }

  // ---- text boxes and the clear-box check (TS2-12, guide Step 21) ----

  // sim: Layout.text_box: where the phone draws a one-line text of `zone` at time t: output rect [x0, y0, x1, y1], or null when it fits nowhere
  // (the phone skips it). The phone's maths: the zone's centre in the safe rect, pushed off the home face. `log` (diagnosis trace, TSD-04): the
  // `layout_text_place` row of phonePlace when the box is pushed off the face or fits nowhere; it changes nothing.
  textBox(zone: string, t: number, ratio: string = '9:16', zones?: { [zone: string]: [number, number] }, log?: CandidatesLog): Rect | null {
    const f = this.frames[ratio];
    const ow = f.out_w;
    const oh = f.out_h;
    const safe = f.safe;
    const [zx, zy] = (zones ?? this.zones)[zone];
    const half: [number, number] = [TEXT_HALF[0] * ow, TEXT_HALF[1] * ow];
    const home = this.faceHome(t, ratio);
    const circle: [number, number, number] | null = home ? [home[0] * ow, home[1] * oh, home[2] * ow] : null;
    const want: [number, number] = [(safe.x0 + zx * (safe.x1 - safe.x0)) * ow, (safe.y0 + zy * (safe.y1 - safe.y0)) * oh];
    const p = phonePlace(want, half, safe, ow, oh, circle, log, { zone, t_ms: t, ratio });
    if (p === null) {
      return null;
    }
    return [(p[0] - half[0]) / ow, (p[1] - half[1]) / oh, (p[0] + half[0]) / ow, (p[1] + half[1]) / oh];
  }

  // sim: Layout.bounds: where a visual may sit: the safe rect, reaching down past the caption band when there are no captions.
  bounds(ratio: string): Rect {
    const s = this.frames[ratio].safe;
    return [s.x0, s.y0, s.x1, this.captions ? s.y1 : Math.max(s.y1, LOW_EDGE_NO_CAPTIONS)];
  }

  // sim: Layout.span_obstacles: the keep-outs met anywhere in [t0, t1) (an item shows from start_ms up to end_ms), deduplicated.
  spanObstacles(t0: number, t1: number, ratio: string): Obstacle[] {
    const seen = new Set<string>();
    const res: Obstacle[] = [];
    const end = Math.max(t0, t1 - 1);
    let t = t0;
    for (;;) {
      for (const [label, sh] of this.obstacles(t, ratio)) {
        // the sim's key: (label, shape with floats rounded to 4 places)
        const key = JSON.stringify([label, sh.map((v) => (typeof v === 'number' ? pyRound(v, 4) : v))]);
        if (!seen.has(key)) {
          seen.add(key);
          res.push([label, sh]);
        }
      }
      if (t >= end) {
        break;
      }
      t = Math.min(end, t + GRID_MS);
    }
    return res;
  }

  // sim: Layout._covers: whether an output rect comes within `pad` (share of the width) of the shape.
  covers(box: Rect, sh: Shape, ratio: string, pad: number = PAD_W): boolean {
    const f = this.frames[ratio];
    const aspect = f.out_w / f.out_h; // one width-share in height-shares
    const px = pad;
    const py = pad * aspect;
    const [x0, y0, x1, y1] = box;
    if (sh[0] === 'rect') {
      return !(x1 <= sh[1] - px || x0 >= sh[3] + px || y1 <= sh[2] - py || y0 >= sh[4] + py);
    }
    const [, cx, cy, rw] = sh;
    const nx = Math.max(x0, Math.min(cx, x1));
    const ny = Math.max(y0, Math.min(cy, y1));
    const dx = nx - cx;
    const dy = (ny - cy) / aspect; // in width shares
    return dx * dx + dy * dy < (rw + pad) ** 2;
  }

  // sim: Layout.is_clear: [ok, what it covers or why not]. `box`: an output rect, or {x, y (centre), w (share of the width), h (share of the height)}.
  isClear(box: Rect | { x: number; y: number; w: number; h: number }, t0: number, t1: number, ratio: string = '9:16'): [boolean, string[]] {
    const rect: Rect = Array.isArray(box) ? box : [box.x - box.w / 2, box.y - box.h / 2, box.x + box.w / 2, box.y + box.h / 2];
    const [bx0, by0, bx1, by1] = this.bounds(ratio);
    const bad: string[] = [];
    const tol = 1e-3; // boxes are rounded to 4 decimals
    if (rect[0] < bx0 - tol || rect[2] > bx1 + tol || rect[1] < by0 - tol || rect[3] > by1 + tol) {
      bad.push('outside the frame\'s safe area');
    }
    for (const [label, sh] of this.spanObstacles(t0, t1, ratio)) {
      if (!bad.includes(label) && this.covers(rect, sh, ratio)) {
        bad.push(label);
      }
    }
    return [!bad.length, bad];
  }

  // sim: Layout.text_cover (owner, 2026-12-04): what a text box at [t0, t1) covers, split by the rule: [bad, hard, soft, area]. `bad` as isClear gives
  // it; `hard` what a text never covers (outside the frame's safe area, the face); `soft` the slide titles, ink and the board, which a text may cover when
  // no zone is clear at its moment; `area` the summed overlap of the box with the soft rects (output shares, width x height).
  textCover(box: Rect, t0: number, t1: number, ratio: string = '9:16'): [string[], string[], string[], number] {
    const [, bad] = this.isClear(box, t0, t1, ratio);
    const hard = bad.filter((b) => b === "outside the frame's safe area" || b.startsWith('face'));
    const soft = bad.filter((b) => !hard.includes(b));
    let area = 0.0;
    for (const [label, sh] of this.spanObstacles(t0, t1, ratio)) {
      if (soft.includes(label) && sh[0] === 'rect') {
        area += Math.max(0.0, Math.min(box[2], sh[3]) - Math.max(box[0], sh[1])) * Math.max(0.0, Math.min(box[3], sh[4]) - Math.max(box[1], sh[2]));
      }
    }
    return [bad, hard, soft, area];
  }

  // ---- the instant reframe's side (EC7; the effect is off in the menu, the alternation still checks it) ----

  // sim: Layout.reframe_cutoffs: what an off-centre whole-frame crop (`v_reframe`: scale_to about center_x / center_y, held from start to end) would cut
  // off the picture: the face and every title on screen must lie wholly inside the zoomed frame ([0, 1] +- tol). One line per thing and side (the worst
  // moment): [label, side, overshoot, at ms]; empty when nothing is cut. Reads only.
  reframeCutoffs(item: LayoutItem & { effect: string }, ratio: string = '9:16', tol = 0.005): Array<[string, string, number, number]> {
    const e = ENTRIES.get(item.effect);
    const k = Math.max(1.0, pNum(item, e, 'scale_to', 1.18));
    const zx = pNum(item, e, 'center_x', 0.5);
    const zy = pNum(item, e, 'center_y', 0.5);
    const worst = new Map<string, [string, string, number, number]>();
    const note = (label: string, side: string, over: number, t: number) => {
      const key = JSON.stringify([label, side]);
      if (over > tol && over > (worst.get(key)?.[2] ?? 0)) {
        worst.set(key, [label, side, over, t]);
      }
    };
    let t = item.start_ms;
    const end = Math.max(item.start_ms, item.end_ms - 1);
    for (;;) {
      const home = this.faceHome(t, ratio);
      if (home) {
        const cx = zx + (home[0] - zx) * k;
        const cy = zy + (home[1] - zy) * k;
        const rw = home[2] * k;
        const rh = home[3] * k;
        note('face', 'left', -(cx - rw), t);
        note('face', 'right', cx + rw - 1, t);
        note('face', 'top', -(cy - rh), t);
        note('face', 'bottom', cy + rh - 1, t);
      }
      for (const [t0, t1, label, reg] of this.titles) {
        if (t0 <= t && t < t1) {
          const [x0, y0, x1, y1] = this.toOut(reg, ratio);
          note(label, 'left', -(zx + (x0 - zx) * k), t);
          note(label, 'right', zx + (x1 - zx) * k - 1, t);
          note(label, 'top', -(zy + (y0 - zy) * k), t);
          note(label, 'bottom', zy + (y1 - zy) * k - 1, t);
        }
      }
      if (t >= end) {
        break;
      }
      t = Math.min(end, t + GRID_MS);
    }
    // sorted by (label, side) as Python sorts the dict's items; a title's label is ASCII ("title c1 '...'")
    return [...worst.values()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0))
      .map(([lb, side, o, at]): [string, string, number, number] => [lb, side, pyRound(o, 3), at]);
  }

  // sim: Layout.reframe_side: the side of one `v_reframe` is code's choice only where the face and every title stay inside the crop. Tries `preferred` (a
  // center_x), then the other value(s) of `values`. [center_x, null] for the first that cuts nothing, or [null, the preferred side's cut-offs] when every
  // side would cut something. Reads only.
  reframeSide(
    item: LayoutItem & { effect: string },
    values: number[],
    preferred: number,
    ratio: string = '9:16'
  ): [number | null, Array<[string, string, number, number]> | null] {
    let first: Array<[string, string, number, number]> | null = null;
    for (const v of [preferred, ...values.filter((x) => x !== preferred)]) {
      const cut = this.reframeCutoffs({ ...item, params: { ...(item.params ?? {}), center_x: v } }, ratio);
      if (!cut.length) {
        return [v, null];
      }
      first = first && first.length ? first : cut;
    }
    return [null, first];
  }
}

// sim: layout.py:phone_place (s0_facts.place = the phone's TextPlacement.place), in output pixels: the centre of a text box of half size `half` nearest
// to `want` that stays in the safe rect and clear of the face circle [cx, cy, r], or null. With a `log` (diagnosis trace, TSD-04), one
// `layout_text_place` row when the box cannot stay where the zone puts it (`on_face`): where it went (moved up / down / sideways, by how many pixels)
// or that it fits nowhere. `about` goes into the row's subject. The log changes nothing.
export const phonePlace = (
  want: [number, number],
  half: [number, number],
  safe: { x0: number; x1: number; y0: number; y1: number },
  outW: number,
  outH: number,
  circle: [number, number, number] | null,
  log?: CandidatesLog,
  about: { [key: string]: unknown } = {}
): [number, number] | null => {
  const clamp = (c: number, h: number, lo: number, hi: number) => (h * 2 >= hi - lo ? (lo + hi) / 2 : Math.max(lo + h, Math.min(hi - h, c)));
  const clear = (x: number, y: number) => {
    if (circle === null) {
      return true;
    }
    const [cx, cy, r] = circle;
    const nx = Math.max(x - half[0], Math.min(cx, x + half[0]));
    const ny = Math.max(y - half[1], Math.min(cy, y + half[1]));
    const reach = r + 0.01 * outW;
    return (cx - nx) ** 2 + (cy - ny) ** 2 >= reach * reach;
  };
  const s = [safe.x0 * outW, safe.y0 * outH, safe.x1 * outW, safe.y1 * outH];
  const x = clamp(want[0], half[0], s[0], s[2]);
  const y = clamp(want[1], half[1], s[1], s[3]);
  // the row of a box the face pushed (diagnosis only)
  const moved = (at: [number, number] | null, axis: string | null, byPx: number | null): [number, number] | null => {
    log?.add(() => ({
      point: 'layout_text_place',
      subject: { ...about, want_px: want, half_px: half, face_px: circle },
      picked: at ? `${axis} ${formatFixed(byPx as number, 1)} px` : null,
      candidates: [
        { id: 'at_zone', ok: false, reason: 'on_face', detail: { x, y } },
        at ? { id: `${axis} ${formatFixed(byPx as number, 1)} px`, ok: true, detail: { x: at[0], y: at[1], axis, by_px: byPx } } : { id: 'any_shift', ok: false, reason: 'no_clear_place' },
      ],
      ...(at ? {} : { note: 'fits nowhere off the face: the phone skips it' }),
    }));
    return at;
  };
  if (clear(x, y)) {
    return [x, y];
  }
  let d = 0.02 * outH;
  while (d <= s[3] - s[1]) {
    for (const sign of [-1, 1]) {
      const cy = clamp(y + sign * d, half[1], s[1], s[3]);
      if (clear(x, cy)) {
        return moved([x, cy], sign < 0 ? 'up' : 'down', d);
      }
    }
    d += 0.02 * outH;
  }
  d = 0.02 * outW;
  while (d <= s[2] - s[0]) {
    for (const sign of [-1, 1]) {
      const cx = clamp(x + sign * d, half[0], s[0], s[2]);
      if (clear(cx, y)) {
        return moved([cx, y], sign < 0 ? 'left' : 'right', d);
      }
    }
    d += 0.02 * outW;
  }
  return moved(null, null, null);
};

// sim: layout.py:idle_stretches: the stretches longer than limitS with no visible change, [start ms, end ms] (single source section 2, "the screen
// never goes dead"). Changes: a slide change, a stroke, the board showing or hiding, a pulse, a picture or text entering, any other item while
// it plays (face and camera moves, transitions, looks), a cut punch (punchMs). With `moveCountS` an item that is not a text or a picture counts
// as a change only for its first moveCountS seconds (a held move does not fake life); null: as before.
export const idleStretches = (
  lay: Layout,
  items: LayoutItem[],
  punchMs: number[],
  limitS: number,
  moveCountS: number | null = null
): Array<[number, number]> => {
  const busy: Array<[number, number]> = [...lay.slideTs.map((t): [number, number] => [t, t]), ...lay.strokes, ...lay.pulses];
  for (const [b0, b1] of lay.boards) {
    busy.push([b0, b0], [b1, b1]);
  }
  for (const it of items) {
    const e = it.effect ?? '';
    if (e.startsWith('x_') || e.startsWith('i_')) {
      busy.push([it.start_ms, it.start_ms]);
    } else if (moveCountS === null) {
      busy.push([it.start_ms, it.end_ms]);
    } else {
      busy.push([it.start_ms, Math.min(it.end_ms, it.start_ms + moveCountS * 1000)]);
    }
  }
  busy.push(...punchMs.map((t): [number, number] => [t, t]));
  busy.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  let last = 0;
  for (const [a, b] of busy) {
    if (a - last > limitS * 1000 + 1e-6) {
      out.push([last, a]);
    }
    last = Math.max(last, b);
  }
  if (lay.dur - last > limitS * 1000 + 1e-6) {
    out.push([last, lay.dur]);
  }
  return out;
};

// sim: layout.py:idle_context: the jump cuts' punch times in output ms, as the gate sees them before any effect exists: the output time of every
// cut of cuts.json that is a jump cut (the sim reads <run>/cuts.json), sorted.
export const punchTimes = (cuts: TimeMapCut[], tm: TimeMap): number[] =>
  cuts
    .filter((c) => c.jump_cut)
    .map((c) => tm.s2o(c.src_start_ms))
    .sort((a, b) => a - b);

// sim: layout.py:pictures_over_limit: the start (ms) of the first PICTURES_WINDOW_S window that holds more than PICTURES_MAX_PER_MIN picture starts, or null.
// With a `log` (diagnosis trace, TSD-04), one `layout_pictures_over_limit` row when a window is over: the starts in it (`over_limit`). `about` goes into
// the row's subject. The log changes nothing.
export const picturesOverLimit = (startsMs: readonly number[], log?: CandidatesLog, about: { [key: string]: unknown } = {}): number | null => {
  const s = [...startsMs].sort((a, b) => a - b);
  const win = PICTURES_WINDOW_S * 1000;
  for (const a of s) {
    if (s.filter((x) => a <= x && x < a + win).length > PICTURES_MAX_PER_MIN) {
      log?.add(() => ({
        point: 'layout_pictures_over_limit',
        subject: { ...about, window_from_ms: a, window_s: PICTURES_WINDOW_S, max: PICTURES_MAX_PER_MIN },
        picked: null,
        candidates: s.filter((x) => a <= x && x < a + win).map((x) => ({ id: `${x} ms`, ok: false, reason: 'over_limit', detail: { start_ms: x } })),
      }));
      return a;
    }
  }
  return null;
};

// sim: layout.py:cut_points: the output time (ms) of every cut of cuts.json (jump cuts or not), sorted; [] without cuts.
export const cutPointsOf = (cuts: TimeMapCut[], tm: TimeMap): number[] => cuts.map((c) => tm.s2o(c.src_start_ms)).sort((a, b) => a - b);

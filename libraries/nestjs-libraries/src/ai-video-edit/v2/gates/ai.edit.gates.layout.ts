// AI edit flow v2 (TS2-15, guide Step 25): the layout gate on the plan, ported from the sim (`check-layout.py:check`, `band_checks`, `step_purposes`) with its
// thresholds, on the 9:16 layout with `captions` false (guide D6.8). Every overlay of the plan is checked against the recorder's log (`Layout`) with the plan's own
// face moves: a picture has ONE home, the top band; a text keeps above the face's top and clear of the face, titles and ink; a face step-aside has a drawing;
// nothing starts in the first second; a B-roll clip clears everything (C5). Production differences: the effects collection is always on (the sim's old paths,
// gate 11 `variety` included, are not ported: guide S9), the idle stretches are a WARN only, and a B-roll clip's file is "there" when the phone cut it
// (`cutAssets`, from the B-roll state) instead of a file of the run's folder. Pure code; the lines are the sim's, for the trace.
import { CONTRACT_MIRROR } from '../data/contract.mirror';
import { Layout, LayoutEventLog, Rect, idleStretches, picturesOverLimit } from '../layout/ai.edit.layout';
import {
  BAND_FILL,
  BAND_GAP_H,
  BAND_HOLD_MAX_S,
  BAND_HOLD_MIN_S,
  BAND_MAX_H,
  BAND_MIN_ART_W,
  BAND_TRANSITIONS,
  BROLL_MAX_S,
  BROLL_MIN_S,
  EFFECT_FIRST_FREE_S,
  PICTURE_MIN_PX,
  PICTURES_MAX_PER_MIN,
  PICTURES_WINDOW_S,
  SAFE_TOP_H,
  SLICE_TOL_H,
} from '../layout/ai.edit.layout.constants';
import { PlanDoc } from '../plan/build/ai.edit.build';
import { Placement, PlanItem } from '../plan/build/ai.edit.build.types';
import { SubtitleWord } from '../plan/ai.edit.transcript';
import { formatFixed, formatG, pyRound, reprStr } from '../py/format';
import { GateReport, cut, padLeft, padRight, str } from './ai.edit.gates.format';

const RATIO = '9:16';
const BAND_FILL_TOL = 0.05; // "about BAND_FILL": the art may fill this much less of the usable height
const STEP_MS = 40; // every moment of a span is checked at this step
const TOL = 1e-3; // boxes are rounded to 4 decimals
const EC_CALM_STEP_MAX_S = 3.0; // EC1b: the longest step-out with no drawing (the menu says "in a calm stretch keep it short, 1 to 3 s")

// What the gate reads: the plan and its placement table (the build's), the trimmed inputs the layout is made from, and what the phone did.

// sim: check-layout.py:text_cover_status (owner, 2026-12-04): a text never covers the face or leaves the safe area. It may cover slide titles, ink or the
// board only when no zone is clear (and crop-safe) for its whole span, and then only in the zone that covers the least of them (textZone). The status
// lines: FAIL lines, or one note for an allowed overlap.
const textCoverStatus = (lay: Layout, rect: Rect, sMs: number, eMs: number): string[] => {
  const [bad, hard, soft, area] = lay.textCover(rect, sMs, eMs, RATIO);
  if (hard.length) {
    return [`FAIL covers ${bad.join(', ')}`];
  }
  if (!soft.length) {
    return [];
  }
  const clear: string[] = [];
  let least = area;
  for (const z of Object.keys(lay.zones)) {
    const box = lay.textBox(z, sMs, RATIO);
    if (!box) {
      continue;
    }
    const cropped = spanTimes(sMs, eMs).some((t) => {
      const b = lay.textBox(z, t, RATIO);
      const top = lay.faceTop(t, t + 1);
      return b !== null && top !== null && b[3] > top + TOL;
    });
    if (cropped) {
      continue;
    }
    const [zbad, zhard, , zarea] = lay.textCover(box, sMs, eMs, RATIO);
    if (zhard.length) {
      continue;
    }
    if (!zbad.length) {
      clear.push(z);
    }
    least = Math.min(least, zarea);
  }
  if (clear.length) {
    return [`FAIL covers ${soft.join(', ')} although zone ${clear[0]} is clear`];
  }
  if (area > least + 1e-9) {
    return [`FAIL covers ${soft.join(', ')} more than another zone would (${formatFixed(area, 4)} > ${formatFixed(least, 4)})`];
  }
  return [`over ${soft.join(', ')}: no zone clear at its moment (allowed, least covered)`];
};

export interface LayoutGateInput {
  plan: PlanDoc;
  placement: Placement;
  eventlog: LayoutEventLog;
  words: SubtitleWord[];
  cutPoints: number[]; // `cutPointsOf(cuts, tm)`: the output time of every cut
  cutAssets: ReadonlySet<string>; // the ids of the B-roll clips the phone cut (sim: `<run>/assets/<id>.mp4` is a file)
  stillLimitS: number; // the level's still limit (sim: `layout.IDLE_GAP_MAX_S`)
  firstSecondGuard: boolean; // EC13 (the switch `first_second_guard`)
}

type Entry = { [name: string]: any };

// sim: check-layout.py:span_times: every STEP_MS from a to b (b not included), at least [a].
const spanTimes = (a: number, b: number): number[] => {
  const out: number[] = [];
  for (let t = a; t < b; t += STEP_MS) {
    out.push(t);
  }
  return out.length ? out : [a];
};

const overlap = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const isBand = (params: Entry) => typeof params.band === 'object' && params.band !== null && !Array.isArray(params.band);

// sim: check-layout.py:band_checks: a picture on the top band: [the rect it covers, its visible art width, art px, FAIL reasons]. `bands`: every band's [start, end].
const bandChecks = (lay: Layout, it: PlanItem, geo: Entry, bands: Array<[number, number]>, items: PlanItem[]): [Rect, number, number, string[]] => {
  const f = lay.frames[RATIO];
  const k = f.out_w / f.out_h;
  const p = it.params as Entry;
  const band = p.band as Entry;
  const [a, b] = [it.start_ms, it.end_ms];
  const bad: string[] = [];
  const bottom: number = band.bottom || 0;
  let picTop: number | null | undefined = band.pic_top;
  const side: number = p.size ?? 0;
  if (bottom <= 0) {
    bad.push('FAIL band_bottom is missing');
  }
  if (picTop === null || picTop === undefined || picTop < SAFE_TOP_H - TOL) {
    bad.push(`FAIL band_pic_top ${str(picTop)} is not at or below the safe top ${str(SAFE_TOP_H)} H`);
  }
  picTop = picTop === null || picTop === undefined ? SAFE_TOP_H : picTop;
  const picH = geo.kh * side * k; // the picture (its card) centred in the band, height share
  const mid = (picTop + bottom) / 2;
  if (mid - picH / 2 < picTop - TOL || mid + picH / 2 > bottom + TOL) {
    bad.push(`FAIL the picture box (${formatFixed(picH, 3)} H) is not inside [${formatFixed(picTop, 3)}, ${formatFixed(bottom, 3)}] H`);
  }
  const rect: Rect = [0.0, 0.0, 1.0, Math.max(bottom, mid + picH / 2)];
  const faces = lay.spanObstacles(a, b, RATIO).filter(([lb, sh]) => lb.startsWith('face') && lay.covers(rect, sh, RATIO)).map(([lb]) => lb);
  if (faces.length) {
    bad.push(`FAIL band covers the ${faces[0]}`);
  }
  for (const t of spanTimes(a, b)) {
    const top = lay.faceTop(t, t + 1);
    if (top !== null && bottom > top - BAND_GAP_H + TOL) {
      bad.push(`FAIL band bottom ${formatFixed(bottom, 3)} H is not ${str(BAND_GAP_H)} H above the face's top ${formatFixed(top, 3)} H at ${formatFixed(t / 1000, 2)} s`);
      break;
    }
  }
  if (bottom > BAND_MAX_H + TOL) {
    bad.push(`FAIL band height ${formatFixed(bottom, 3)} H, over ${str(BAND_MAX_H)} H`);
  }
  const [limit, why] = lay.bandBottom(a, b);
  if (limit === null) {
    bad.push(`FAIL ${why}`);
  } else if (bottom > limit + TOL) {
    bad.push(`FAIL band bottom ${formatFixed(bottom, 3)} H is lower than ${formatFixed(limit, 3)} H, which keeps fresh ink uncovered`);
  }
  const enterMs: number = band.enter_ms || 0;
  const exitMs: number = band.exit_ms || 0;
  const marks = lay.marks(RATIO);
  for (const t of spanTimes(a + enterMs, Math.max(a + enterMs + 1, b - exitMs))) {
    // the hold: the band is at rest
    const m = marks.find((x) => x[0] <= t && t < x[1] && x[3] < bottom - SLICE_TOL_H && x[4] > bottom + SLICE_TOL_H);
    if (m) {
      bad.push(`FAIL the band edge (${formatFixed(bottom, 3)} H) cuts ${m[2]} in half (${formatFixed(m[3], 3)}-${formatFixed(m[4], 3)} H) at ${formatFixed(t / 1000, 2)} s`);
      break;
    }
  }
  bad.push(...lay.bandBlockers(a, b, items).map((w) => `FAIL band ${w}`));
  const spacing = Layout.bandSpacing(a, b, bands.filter((x) => !(x[0] === a && x[1] === b)));
  if (spacing) {
    bad.push(`FAIL band ${spacing}`);
  }
  if (!(BAND_TRANSITIONS as readonly string[]).includes(band.transition) || enterMs <= 0 || exitMs <= 0) {
    bad.push(`FAIL band has no transition (${band.transition === undefined || band.transition === null ? 'None' : reprStr(String(band.transition))}, in ${enterMs} ms, out ${exitMs} ms)`);
  }
  const hold = (b - exitMs - a - enterMs) / 1000;
  if (!(BAND_HOLD_MIN_S - 1e-3 <= hold && hold <= BAND_HOLD_MAX_S + 1e-3)) {
    bad.push(`FAIL band holds ${formatFixed(hold, 2)} s, outside ${formatG(BAND_HOLD_MIN_S)}-${formatG(BAND_HOLD_MAX_S)} s`);
  }
  const vis = side * geo.vis;
  const px = side * (geo.art_h ?? 0) * f.out_w;
  if (px < PICTURE_MIN_PX - 0.5) {
    bad.push(`FAIL the picture's art is ${formatFixed(px, 0)} px tall, under ${PICTURE_MIN_PX} px`);
  }
  const usable = (bottom - picTop) * f.out_h;
  const share = usable > 0 ? px / usable : 0;
  if (vis < BAND_MIN_ART_W - TOL && share < BAND_FILL - BAND_FILL_TOL) {
    bad.push(`FAIL visible ${formatFixed(vis, 2)} W on the band < ${str(BAND_MIN_ART_W)} and the art fills ${formatFixed(share * 100, 0)}% of the usable height`);
  }
  return [rect, vis, px, bad];
};

// sim: check-layout.py:step_purposes: [item id, purpose or null] for every f_step_aside: a drawing in progress during it.
const stepPurposes = (lay: Layout, plan: PlanItem[]): Array<[string, string | null]> =>
  plan
    .filter((it) => it.effect === 'f_step_aside')
    .map((it): [string, string | null] => {
      const draw = lay.drawings.find(([x, y]) => x < it.end_ms && it.start_ms < y);
      return [it.id, draw ? `drawing in progress ${formatFixed(draw[0] / 1000, 2)}-${formatFixed(draw[1] / 1000, 2)} s` : null];
    });

// sim: check-layout.py:check: every check on one plan; the lines it prints and the FAIL lines (none: the plan passes).
export const checkLayout = (input: LayoutGateInput): GateReport => {
  const { plan, placement } = input;
  const items = plan.items;
  const lay = new Layout({ eventlog: input.eventlog, words: input.words, planItems: items, captions: false });
  lay.cutPoints = input.cutPoints;
  const byTime = new Map<string, Array<[string, Entry]>>();
  for (const [pid, v] of Object.entries(placement) as Array<[string, Entry]>) {
    if ('kind' in v) {
      const key = `${pyRound(v.start * 1000)}|${v.kind === 'text'}`;
      byTime.set(key, [...(byTime.get(key) ?? []), [pid, v]]);
    }
  }
  const fails: string[] = [];
  const lines: string[] = [];
  const rows: Array<[PlanItem, Rect | null]> = [];
  const keys = new Map<number, string[]>();
  const bands = items.filter((i) => i.effect === 'i_scale_pop' && isBand(i.params)).map((i): [number, number] => [i.start_ms, i.end_ms]);
  for (const it of items) {
    if (it.effect !== 'i_scale_pop' && it.effect !== 'x_pop') {
      continue;
    }
    const text = it.effect === 'x_pop';
    const pl: Entry = byTime.get(`${it.start_ms}|${text}`)?.[0]?.[1] ?? {};
    const what = ((it.component as Entry | undefined)?.text as string) || (pl.what as string) || it.reason || '';
    const status: string[] = [];
    if (!it.reason || !pl.layout_reason) {
      status.push('FAIL no logged reason');
    }
    let rect: Rect | null = null;
    let size = '-';
    let where = '-';
    if (text) {
      const zone = it.position?.zone ?? 'lower_center';
      rect = lay.textBox(zone, it.start_ms, RATIO);
      where = `zone ${zone}`;
      for (const t of spanTimes(it.start_ms, it.end_ms)) {
        const box = lay.textBox(zone, t, RATIO);
        const top = lay.faceTop(t, t + 1);
        if (box && top !== null && box[3] > top + TOL) {
          status.push(`FAIL the text reaches below the face's top (${formatFixed(box[3], 2)} > ${formatFixed(top, 2)} H) at ${formatFixed(t / 1000, 2)} s: a crop would cut it`);
          break;
        }
      }
      if (rect === null) {
        status.push('FAIL fits nowhere (the phone would skip it)');
      } else {
        status.push(...textCoverStatus(lay, rect, it.start_ms, it.end_ms));
      }
    } else if (!isBand(it.params)) {
      status.push('FAIL a picture that is not on the top band (a picture has one home)');
      where = 'NOT ON THE BAND';
    } else if (!('geometry' in pl)) {
      status.push('FAIL no geometry in placement.json');
    } else {
      const [r, vis, px, bad] = bandChecks(lay, it, pl.geometry, bands, items);
      rect = r;
      size = `${formatFixed(vis, 2)}/${formatFixed(px, 0)}px`;
      where = `band ${str((it.params.band as Entry).transition ?? '?')}`;
      status.push(...bad);
      if (pl.size_intent === 'key') {
        const sec = lay.slideTs.filter((s) => s <= it.start_ms).length;
        keys.set(sec, [...(keys.get(sec) ?? []), it.id]);
      }
    }
    rows.push([it, rect]);
    if (status.some((x) => x.startsWith('FAIL'))) {
      fails.push(...status.filter((x) => x.startsWith('FAIL')).map((x) => `${it.id}: ${x}`));
    }
    lines.push(
      `${padLeft(it.id, 4)} ${formatFixed(it.start_ms / 1000, 2, { width: 6 })}-${padRight(formatFixed(it.end_ms / 1000, 2), 6)} ` +
        `${padRight(text ? 'text' : 'picture', 7)} ${padRight(cut(str(what), 30), 30)} ${padLeft(size, 11)} ${padRight(str(pl.size_intent ?? '-'), 10)} ` +
        `${padRight(where, 16)} ${status.join('; ') || 'ok'}`
    );
  }
  for (const [sec, ids] of keys) {
    if (ids.length > 1) {
      fails.push(`${ids.join(', ')}: FAIL ${ids.length} key visuals in section ${sec}`);
      lines.push(fails[fails.length - 1]);
    }
  }
  const over = picturesOverLimit(bands.map(([a]) => a));
  if (over !== null) {
    fails.push(`FAIL more than ${PICTURES_MAX_PER_MIN} pictures within ${formatG(PICTURES_WINDOW_S)} s from ${formatFixed(over / 1000, 2)} s`);
    lines.push(fails[fails.length - 1]);
  }
  rows.forEach(([a, ra], k) => {
    for (const [b, rb] of rows.slice(k + 1)) {
      if (ra && rb && a.start_ms < b.end_ms && b.start_ms < a.end_ms && overlap(ra, rb)) {
        fails.push(`${a.id}, ${b.id}: FAIL overlap on screen`);
        lines.push(fails[fails.length - 1]);
      }
    }
  });
  for (const [fid, found] of stepPurposes(lay, items)) {
    let purpose = found;
    if (purpose === null) {
      // EC1b: the menu's best-use text allows a short step-out (1 to 3 s) in a calm stretch
      const it = items.find((i) => i.id === fid) as PlanItem;
      if ((it.end_ms - it.start_ms) / 1000 <= EC_CALM_STEP_MAX_S + 1e-6) {
        purpose = `a short step-out in a calm stretch (${formatG((it.end_ms - it.start_ms) / 1000)} s, no drawing)`;
      }
    }
    if (purpose === null) {
      fails.push(`${fid}: FAIL f_step_aside with no drawing in progress`);
    }
    lines.push(`${purpose ? 'ok  ' : 'FAIL'} ${fid} f_step_aside: ${purpose ?? 'no drawing in progress'}`);
  }
  // EC7: an off-centre whole-frame crop must not cut off the face or a title (a FAIL = it would be cut)
  const reframeDefault = CONTRACT_MIRROR.effects.find((e) => e.id === 'v_reframe')?.default_params ?? {};
  for (const it of items.filter((i) => i.effect === 'v_reframe')) {
    const cutoffs = lay.reframeCutoffs(it, RATIO);
    const params = (it.params ?? {}) as Entry;
    const cx = params.center_x ?? reframeDefault.center_x;
    if (cutoffs.length) {
      const text = cutoffs.map(([lb, side, o, at]) => `${lb} cut off at the ${side} by ${formatFixed(o, 3)} at ${formatFixed(at / 1000, 2)} s`).join('; ');
      fails.push(`${it.id}: FAIL v_reframe (center_x ${str(cx)}): ${text}`);
      lines.push(fails[fails.length - 1]);
    } else {
      lines.push(`ok   ${it.id} v_reframe (center_x ${str(cx)}, scale ${params.scale_to === undefined ? '-' : str(params.scale_to)}): face and titles stay inside the crop`);
    }
  }
  if (input.firstSecondGuard) {
    // EC13: the first moment of the video has no effect (the app picks the thumbnail there)
    const free = EFFECT_FIRST_FREE_S * 1000;
    const early = items.filter((i) => ['video', 'transition', 'facecam'].includes(i.layer) && i.start_ms < free - 1e-6);
    for (const it of early) {
      fails.push(`${it.id}: FAIL ${it.effect} starts at ${formatFixed(it.start_ms / 1000, 2)} s, before ${formatG(EFFECT_FIRST_FREE_S)} s (the thumbnail's moment must have no effect)`);
      lines.push(fails[fails.length - 1]);
    }
    if (!early.length) {
      lines.push(`ok   no video, transition or facecam effect starts before ${formatG(EFFECT_FIRST_FREE_S)} s`);
    }
  }
  // C5: a stock clip takes the screen; the face stays on top
  const brolls = items.filter((i) => i.effect === 'b_roll');
  for (const it of brolls) {
    const [a, b] = [it.start_ms, it.end_ms];
    const bad = lay.brollBlockers(
      a,
      b,
      items.filter((i) => i !== it),
      brolls.filter((x) => x !== it).map((x): [number, number] => [x.start_ms, x.end_ms])
    );
    if (!(BROLL_MIN_S * 1000 - 1e-6 <= b - a && b - a <= BROLL_MAX_S * 1000 + 1e-6)) {
      bad.push(`it is ${formatG((b - a) / 1000)} s long, outside ${formatG(BROLL_MIN_S)}-${formatG(BROLL_MAX_S)} s`);
    }
    for (const x of items) {
      if (x !== it && x.effect !== 'b_roll' && ['facecam', 'video', 'transition', 'text', 'icon'].includes(x.layer) && x.start_ms < b && a < x.end_ms) {
        bad.push(`it overlaps ${x.id} ${x.effect} ${formatFixed(x.start_ms / 1000, 2)}-${formatFixed(x.end_ms / 1000, 2)} s`);
      }
    }
    const asset: string = ((it.params ?? {}) as Entry).asset ?? '';
    if (!asset || !input.cutAssets.has(asset)) {
      bad.push(`its asset file assets/${asset}.mp4 is missing`);
    }
    if (!(plan.assets ?? []).some((x) => x.id === asset && x.kind === 'video')) {
      bad.push(`its asset ${reprStr(asset)} is not a video entry of the plan's assets`);
    }
    if (bad.length) {
      fails.push(`${it.id}: FAIL b_roll ${formatFixed(a / 1000, 2)}-${formatFixed(b / 1000, 2)} s: ${bad.join('; ')}`);
      lines.push(fails[fails.length - 1]);
    } else {
      lines.push(
        `ok   ${it.id} b_roll ${formatFixed(a / 1000, 2)}-${formatFixed(b / 1000, 2)} s: clear of face moves, drawings, the board, slide changes, the hook and the payoff; nothing else plays under it; clip ${asset}.mp4 is there`
      );
    }
  }
  // HTML canvas animations: valid contract duration, matching html_animation asset, and no overlap with b_roll or other html_animation items.
  const htmlAnims = items.filter((i) => i.effect === 'html_animation');
  const htmlAnimContract = CONTRACT_MIRROR.effects.find((e) => e.id === 'html_animation');
  const htmlAnimMinMs = htmlAnimContract?.min_duration_ms ?? 2000;
  const htmlAnimMaxMs = htmlAnimContract?.max_duration_ms ?? 5000;
  for (const it of htmlAnims) {
    const [a, b] = [it.start_ms, it.end_ms];
    const bad: string[] = [];
    const durationMs = b - a;
    if (!Number.isFinite(a) || !Number.isFinite(b) || durationMs <= 0) {
      bad.push(
        Number.isFinite(durationMs)
          ? `invalid duration ${formatG(durationMs / 1000)} s (end_ms must be greater than start_ms)`
          : 'invalid duration (start_ms and end_ms must be finite numbers)'
      );
    } else if (!(htmlAnimMinMs - 1e-6 <= durationMs && durationMs <= htmlAnimMaxMs + 1e-6)) {
      bad.push(
        `it is ${formatG(durationMs / 1000)} s long, outside ${formatG(htmlAnimMinMs / 1000)}-${formatG(htmlAnimMaxMs / 1000)} s`
      );
    }
    for (const x of items) {
      if (
        x !== it &&
        (x.effect === 'b_roll' || x.effect === 'html_animation') &&
        a < b &&
        x.start_ms < x.end_ms &&
        x.start_ms < b &&
        a < x.end_ms
      ) {
        bad.push(`it overlaps ${x.id} ${x.effect} ${formatFixed(x.start_ms / 1000, 2)}-${formatFixed(x.end_ms / 1000, 2)} s`);
      }
    }
    const rawAsset = ((it.params ?? {}) as Entry).asset;
    const asset = typeof rawAsset === 'string' ? rawAsset : '';
    if (!asset.trim() || !(plan.assets ?? []).some((x) => x.id === asset && x.kind === 'html_animation')) {
      bad.push(`its asset ${reprStr(asset)} is not an html_animation entry of the plan's assets`);
    }
    if (bad.length) {
      fails.push(`${it.id}: FAIL html_animation ${formatFixed(a / 1000, 2)}-${formatFixed(b / 1000, 2)} s: ${bad.join('; ')}`);
      lines.push(fails[fails.length - 1]);
    } else {
      lines.push(
        `ok   ${it.id} html_animation ${formatFixed(a / 1000, 2)}-${formatFixed(b / 1000, 2)} s: valid duration; clear of b_roll and other html_animation; asset ${asset} present`
      );
    }
  }
  // EC1: the idle stretches are a REPORT only; a move counts its first 2 s (as the prompt says); the answer to a gap is the prompt
  const punch = ((plan.structure.cut_punch ?? []) as Array<{ t_ms: number }>).map((k) => k.t_ms);
  const idle = idleStretches(lay, items, punch, input.stillLimitS, 2.0);
  for (const [a, b] of idle) {
    lines.push(
      `WARN idle ${formatFixed(a / 1000, 2)}-${formatFixed(b / 1000, 2)} s: ${formatFixed((b - a) / 1000, 1)} s with no visible change (max ${formatG(input.stillLimitS)} s; a move counts its first 2 s)`
    );
  }
  if (!idle.length) {
    lines.push(`ok   no stretch over ${formatG(input.stillLimitS)} s without a visible change`);
  }
  const n = rows.length;
  const badIds = new Set(fails.map((f) => f.split(':')[0]));
  const clear = rows.filter(([it]) => !badIds.has(it.id)).length;
  const pics = rows.filter(([it]) => it.effect === 'i_scale_pop').length;
  const chapters = input.eventlog.chapters as unknown[] | null | undefined;
  lines.push(
    `--- layout: ${clear}/${n} overlays clear of face, title and ink, crop-safe, sized and explained; ${pics} pictures, all on the top band; key visuals per ` +
      `section: ${Math.max(0, ...[...keys.values()].map((v) => v.length))} max; title regions from ${chapters && chapters.length ? 'event log' : 'title region unknown (log has no chapters, no fixture)'}` +
      (fails.length ? `; FAILED: ${fails.length}` : '; OK')
  );
  return { lines, fails, ok: !fails.length };
};

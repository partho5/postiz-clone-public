// AI edit flow v2 (TS2-13, guide Step 20): the pictures on the top band, ported line by line from the sim (`build-plan.py`: picture_geometry, section_of,
// word_gaps, band_times, band_size, band_plan, alternative_anchors (in ai.edit.build.texts), place_pictures, cap_pictures). The size comes from the model's
// intent (key / supporting: only which to keep when a minute holds too many), the spot from the recorder's logs: the band is where no mark, ink, title or
// face move is. The art (the picture's visible box) is the phone's measure (round trip G): `measureOf` gives it, in place of the sim's `art_of`,
// `trim_asset` and `asset_for`.
import { py } from '../effects/ai.edit.effects';
import { Layout, picturesOverLimit } from '../layout/ai.edit.layout';
import {
  BAND_FILL,
  BAND_FLICKER_GAP_S,
  BAND_HOLD_MAX_S,
  BAND_HOLD_MIN_S,
  BAND_PIC_MAX_W,
  PICTURE_MIN_PX,
  PICTURES_MAX_PER_MIN,
  PICTURES_WINDOW_S,
  SAFE_TOP_H,
  SIZE_SIDE_MIN,
  VISUAL_BAND_COLOR,
  VISUAL_BAND_TRANSITION,
  bandMs,
} from '../layout/ai.edit.layout.constants';
import { formatFixed, formatG, pyRound, reprStr } from '../py/format';
import { LEAD_S, SubtitleWord } from '../plan/ai.edit.transcript';
import { CARD_PAD_SHARE, GAP_AFTER_TEXT, ICON_BOX_MAX } from '../plan/build/ai.edit.build.constants';
import { sentences } from '../plan/build/ai.edit.build.guards';
import { alternativeAnchors } from '../plan/build/ai.edit.build.texts';
import { Decision, FateTable, PlanItem } from '../plan/build/ai.edit.build.types';
import { PictureArt, PictureAsset } from './ai.edit.pictures';
import { Candidate, CandidatesLog } from '../trace/ai.edit.candidates';

// sim: build-plan.py:picture_geometry: per unit box side S (share of the output width): the box that must stay clear as width kw and height kh in width
// units, its centre's offset from the box centre, and vis = the visible art's longer side. The clear box is the whole picture (or its card), not just the
// visible art: the phone's face keep-out tests the whole picture.
export interface PictureGeometry {
  kw: number;
  kh: number;
  ox: number;
  oy: number;
  vis: number;
  art_w: number;
  art_h: number;
}
export const pictureGeometry = (art: PictureArt, card: boolean): PictureGeometry => {
  const a = art.aspect;
  const [pw, ph] = a >= 1 ? [1.0, 1.0 / a] : [a, 1.0];
  const [bx0, by0, bx1, by1] = art.bbox;
  const vis = Math.max((bx1 - bx0) * pw, (by1 - by0) * ph);
  const pad = card ? 2 * CARD_PAD_SHARE : 0.0;
  return { kw: pw + pad, kh: ph + pad, ox: 0.0, oy: 0.0, vis, art_w: pyRound((bx1 - bx0) * pw, 4), art_h: pyRound((by1 - by0) * ph, 4) };
};

// sim: build-plan.py:section_of: the number of slide changes at or before t.
export const sectionOf = (lay: Layout, tMs: number): number => lay.slideTs.filter((s) => s <= tMs).length;

// sim: build-plan.py:word_gaps: the silences between spoken words, [start ms, end ms], and the one after the last word.
export const wordGaps = (words: readonly SubtitleWord[], durMs: number): Array<[number, number]> => {
  const gaps: Array<[number, number]> = [];
  for (let k = 0; k + 1 < words.length; k++) {
    if (words[k + 1].startMs > words[k].endMs) {
      gaps.push([words[k].endMs, words[k + 1].startMs]);
    }
  }
  if (words.length && durMs > words[words.length - 1].endMs) {
    gaps.push([words[words.length - 1].endMs, durMs]);
  }
  return gaps;
};

// sim: build-plan.py:band_times: candidate band timings for a picture whose word starts at `anchor` (ms), best first: [enter start, exit start, exit end].
// In place at the word's start (the enter runs before it); the hold is BAND_HOLD_MIN_S..BAND_HOLD_MAX_S; the exit starts in a gap between words, preferring
// a gap that holds the whole exit, then one that ends before `limit` (the next overlay), then the hold nearest `wantHold`.
export const bandTimes = (anchor: number, wantHold: number, gaps: ReadonlyArray<[number, number]>, limit: number, enter: number, exit: number): Array<[number, number, number]> => {
  const loH = BAND_HOLD_MIN_S * 1000;
  const hiH = BAND_HOLD_MAX_S * 1000;
  const cands: Array<[boolean, boolean, number, number]> = [];
  for (const [g0, g1] of gaps) {
    const lo = Math.max(g0, anchor + loH);
    const hi = Math.min(g1, anchor + hiH);
    if (lo > hi) {
      continue;
    }
    let x = Math.min(Math.max(anchor + wantHold, lo), hi);
    if (x + exit > g1 && g1 - exit >= lo) {
      x = g1 - exit; // the whole exit fits in this gap: keep it there
    }
    x = pyRound(x);
    cands.push([x + exit <= limit, x + exit <= g1, -Math.abs(x - anchor - wantHold), x]);
  }
  // Python's `sort(reverse=True)` on tuples: element by element, bigger first
  cands.sort((p, q) => {
    for (let i = 0; i < 4; i++) {
      if (p[i] === q[i]) continue;
      return p[i] < q[i] ? 1 : -1;
    }
    return 0;
  });
  return cands.map(([, , , x]): [number, number, number] => [anchor - enter, x, x + exit]);
};

// sim: build-plan.py:band_size: box side S (share of the output width) of a picture on a band whose bottom is `bottom` (share of the output height): its
// visible art BAND_FILL of the usable height (bottom - SAFE_TOP_H), at most BAND_PIC_MAX_W wide, the whole box (card included) inside [SAFE_TOP_H, bottom].
// The phone never draws a box under SIZE_SIDE_MIN, so S is raised to it. [S, visible art's longer side, art height in px at the output's width, whether the
// box fits the usable height].
export const bandSize = (art: PictureArt, geo: PictureGeometry, bottom: number, lay: Layout): [number, number, number, boolean] => {
  const f = lay.frames['9:16'];
  const usableW = ((bottom - SAFE_TOP_H) * f.out_h) / f.out_w; // the usable height in output-width units
  const a = art.aspect;
  const [pw, ph] = a >= 1 ? [1.0, 1.0 / a] : [a, 1.0];
  const [bx0, by0, bx1, by1] = art.bbox;
  const artW = (bx1 - bx0) * pw;
  const artH = (by1 - by0) * ph;
  let side = Math.min((BAND_FILL * usableW) / artH, BAND_PIC_MAX_W / artW, ICON_BOX_MAX, usableW / geo.kh);
  side = Math.max(side, SIZE_SIDE_MIN);
  return [pyRound(side, 4), pyRound(side * geo.vis, 3), side * artH * f.out_w, geo.kh * side <= usableW + 1e-6];
};

// What a band holds (sim: the dict band_plan returns).
export interface BandPlan {
  t0: number;
  hold_start: number;
  exit_start: number;
  t1: number;
  bottom: number;
  S: number;
  visible_w: number;
  art_px: number;
  art_share_of_usable: number;
  transition: string;
  enter_ms: number;
  exit_ms: number;
  limit: number;
  before_next_overlay: boolean;
}

// sim: build-plan.py:band_plan: the picture on the top band: [plan, null], or [null, why it cannot show at this moment]. `bands()`: every placed band's
// [start ms, end ms]. `makeRoom(t0)`: shortens the earlier band when it is all that breaks the anti-flicker gap (true when it did).
export const bandPlan = (
  d: Decision,
  art: PictureArt,
  geo: PictureGeometry,
  lay: Layout,
  items: PlanItem[],
  bands: () => Array<[number, number]>,
  gaps: ReadonlyArray<[number, number]>,
  overlayStarts: readonly number[],
  transition: string,
  makeRoom?: (t0: number) => boolean
): [BandPlan | null, string | null] => {
  const [enter, exit] = bandMs(transition);
  const anchor = d.anchor_ms ?? pyRound((d.start + LEAD_S) * 1000);
  const want = Math.min(Math.max((d.end - d.start) * 1000, BAND_HOLD_MIN_S * 1000), BAND_HOLD_MAX_S * 1000);
  const nxt = overlayStarts.filter((s) => s > anchor);
  const limit = nxt.length ? Math.min(...nxt) - pyRound(GAP_AFTER_TEXT * 1000) : lay.dur;
  const times = bandTimes(anchor, want, gaps, limit, enter, exit);
  if (!times.length) {
    return [null, `no gap between words to leave in, ${formatG(BAND_HOLD_MIN_S)}-${formatG(BAND_HOLD_MAX_S)} s after its word`];
  }
  let firstWhy: string[] | null = null;
  for (const [t0, x, t1] of times) {
    const why = lay.bandBlockers(t0, t1, items);
    const [bottom, short] = lay.bandBottom(t0, t1);
    if (short) {
      why.push(short);
    }
    let sized: [number, number, number, boolean] | null = null;
    if (bottom !== null) {
      sized = bandSize(art, geo, bottom, lay);
      if (sized[2] < PICTURE_MIN_PX - 1e-6) {
        why.push(`the picture's art would be ${formatFixed(sized[2], 0)} px tall, under ${PICTURE_MIN_PX} px`);
      } else if (!sized[3]) {
        why.push('the picture does not fit between the safe top and the band\'s bottom');
      }
    }
    if (!why.length) {
      let spacing = Layout.bandSpacing(t0, t1, bands());
      if (spacing && makeRoom && makeRoom(t0)) {
        spacing = Layout.bandSpacing(t0, t1, bands());
      }
      if (spacing) {
        why.push(spacing);
      }
    }
    if (why.length) {
      firstWhy = firstWhy ?? why;
      continue;
    }
    const [side, vis, px] = sized as [number, number, number, boolean];
    const usableW = ((bottom as number - SAFE_TOP_H) * lay.frames['9:16'].out_h) / lay.frames['9:16'].out_w;
    const a = art.aspect;
    const artH = (art.bbox[3] - art.bbox[1]) * (a >= 1 ? 1.0 / a : 1.0);
    return [
      {
        t0,
        hold_start: anchor,
        exit_start: x,
        t1,
        bottom: bottom as number,
        S: side,
        visible_w: vis,
        art_px: pyRound(px, 1),
        art_share_of_usable: pyRound((side * artH) / usableW, 3),
        transition,
        enter_ms: enter,
        exit_ms: exit,
        limit,
        before_next_overlay: t1 <= limit,
      },
      null,
    ];
  }
  return [null, (firstWhy ?? []).join('; ')];
};

// sim: build-plan.py:cap_pictures (V14): at most PICTURES_MAX_PER_MIN pictures in any PICTURES_WINDOW_S window, on the decisions' own starts: a supporting
// picture is dropped before a key one, then the later one (logged). Returns the kept pictures, by start. `candidates` (diagnosis trace, TSD-04): the
// `layout_pictures_over_limit` row of each window found over; it changes nothing.
const sizeOf = (d: Decision): unknown => (d.variation ?? {}).size ?? 'supporting';
export const capPictures = (pictures: readonly Decision[], log: string[], fate: FateTable, candidates?: CandidatesLog): Decision[] => {
  const keep = [...pictures].sort((a, b) => a.start - b.start);
  for (;;) {
    const over = picturesOverLimit(
      keep.map((d) => pyRound(d.start * 1000)),
      candidates,
      { on: 'decision starts' }
    );
    if (over === null) {
      return keep;
    }
    const win = keep.filter((d) => over <= d.start * 1000 && d.start * 1000 < over + PICTURES_WINDOW_S * 1000);
    let gone = win[0];
    for (const d of win) {
      const better = (sizeOf(d) !== 'key') !== (sizeOf(gone) !== 'key') ? sizeOf(d) !== 'key' : d.start > gone.start;
      if (better) gone = d;
    }
    keep.splice(keep.indexOf(gone), 1);
    const msg = `${gone.effect_id} ${reprStr(gone.visual ?? '')} ${py(gone.start)}: more than ${PICTURES_MAX_PER_MIN} pictures within ${formatG(PICTURES_WINDOW_S)} s, left out (supporting goes before key, then the later one)`;
    fate[gone.id] = { status: 'left out', why: msg.slice(msg.indexOf(': ') + 2) };
    log.push(msg);
  }
};

// What the phone measured of an asset (round trip G), as the sim's `art_of` and `trim_asset` give it: the asset, the id the plan uses for it (the trimmed
// file's, or the asset's own) and the art of that file.
export interface MeasuredPicture {
  asset: PictureAsset;
  assetId: string;
  art: PictureArt;
}

// One placed picture (sim: the `(decision, g)` pair): the decision (its start / end are now the band's visible span), what it was placed with and the asset.
export interface PlacedPicture {
  d: Decision;
  g: { [name: string]: unknown };
  band: BandPlan;
  measured: MeasuredPicture;
  intent: string;
}

interface Rec {
  d: Decision;
  name: string;
  orig_s: number;
  measured: MeasuredPicture;
  art: PictureArt;
  geo: PictureGeometry;
  band: BandPlan;
  moved: { from_anchor_ms: number; from_word: string | null | undefined } | null;
  intent: string;
}

// sim: build-plan.py:place_pictures: the top band for every picture, in time order. A picture has one home. A moment the band may not show at is repaired by
// moment: the earlier band is shortened when only the anti-flicker gap is at stake, else the picture moves to the nearest word of its own sentence where it
// can show, else it is left out (logged). `fate` is the sim's FATE. A picture the phone did not measure (no `measureOf`) is left out too.
export const placePictures = (
  pictures: readonly Decision[],
  lay: Layout,
  items: PlanItem[],
  words: readonly SubtitleWord[],
  measureOf: (d: Decision) => MeasuredPicture | null,
  log: string[],
  fate: FateTable,
  overlayStarts: readonly number[] = [],
  transition: string = VISUAL_BAND_TRANSITION,
  candidates?: CandidatesLog
): PlacedPicture[] => {
  const recs: Rec[] = [];
  const keys = new Set<number>();
  const gaps = wordGaps(words, lay.dur);
  const spans = sentences(words);
  const bands = (): Array<[number, number]> => recs.map((r): [number, number] => [r.band.t0, r.band.t1]);

  const makeRoom = (t0: number): boolean => {
    const need = t0 - pyRound(BAND_FLICKER_GAP_S * 1000);
    const before = recs.filter((r) => r.band.t0 < t0 && r.band.t1 > need);
    if (!before.length) {
      return false;
    }
    let prev = before[0];
    for (const r of before) {
      if (r.band.t1 > prev.band.t1) prev = r;
    }
    const b = prev.band;
    for (const [, x, t1] of bandTimes(b.hold_start, BAND_HOLD_MIN_S * 1000, gaps, b.limit, b.enter_ms, b.exit_ms)) {
      if (t1 <= need && !lay.bandBlockers(b.t0, t1, items).length && lay.bandBottom(b.t0, t1)[0] === b.bottom) {
        log.push(
          `${prev.name}: band shortened from ${py(b.t0 / 1000)}-${py(b.t1 / 1000)} s to ${py(b.t0 / 1000)}-${py(t1 / 1000)} s (hold ${formatFixed((x - b.hold_start) / 1000, 2)} s), so the band at ${py(t0 / 1000)} s keeps the ${formatG(BAND_FLICKER_GAP_S)} s anti-flicker gap`
        );
        Object.assign(b, { exit_start: x, t1, before_next_overlay: t1 <= b.limit });
        prev.d.end = t1 / 1000;
        return true;
      }
    }
    return false;
  };

  for (const d of [...pictures].sort((a, b) => a.start - b.start)) {
    const name = `${d.effect_id} ${reprStr(d.visual ?? '')} ${py(d.start)}-${py(d.end)}`;
    const measured = measureOf(d);
    if (measured === null) {
      fate[d.id] = { status: 'left out', why: 'the picture could not be measured' };
      log.push(`${name}: could not be measured by the phone, left out`);
      continue;
    }
    const art = measured.art;
    const geo = pictureGeometry(art, art.card);
    const orig = { anchor_ms: d.anchor_ms ?? null, anchor_word: d.anchor_word ?? null, start: d.start, end: d.end };
    const origS = pyRound(orig.anchor_ms !== null ? orig.anchor_ms / 1000 : orig.start + LEAD_S, 2);
    const length = d.end - d.start;
    let [band, bandWhy] = bandPlan(d, art, geo, lay, items, bands, gaps, overlayStarts, transition, makeRoom);
    let moved: Rec['moved'] = null;
    let lastAlt: string | null = null;
    if (!band) {
      // diagnosis trace (TSD-04): the `text_anchor` row: its own word, then every other word of its sentence (nearest first) with why it had no band,
      // the one it moved to, and the words never tried after it
      const alternatives = alternativeAnchors(d, words, spans);
      const tried: Candidate[] = [{ id: `${orig.anchor_word ?? 'None'} ${py(origS)}`, ok: false, reason: 'no_band', detail: { why: bandWhy } }];
      let pickedWord: string | null = null;
      for (const w of alternatives) {
        d.anchor_ms = w.startMs;
        d.anchor_word = w.text;
        d.start = pyRound(Math.max(0.0, w.startMs / 1000 - LEAD_S), 2);
        d.end = pyRound(d.start + length, 2);
        let altWhy: string | null;
        [band, altWhy] = bandPlan(d, art, geo, lay, items, bands, gaps, overlayStarts, transition, makeRoom);
        if (!band && lastAlt === null) {
          lastAlt = altWhy; // the nearest other word's reason
        }
        const wid = `${w.text} ${py(w.startMs / 1000)}`;
        tried.push(band ? { id: wid, ok: true, detail: { anchor_ms: w.startMs } } : { id: wid, ok: false, reason: 'no_band', detail: { anchor_ms: w.startMs, why: altWhy } });
        if (band) {
          pickedWord = wid;
          moved = { from_anchor_ms: orig.anchor_ms !== null ? orig.anchor_ms : pyRound((orig.start + LEAD_S) * 1000), from_word: orig.anchor_word };
          log.push(`${name}: no band at its word (${bandWhy}); moved ${formatFixed(moved.from_anchor_ms / 1000, 2)} -> ${formatFixed(w.startMs / 1000, 2)} s (${reprStr(w.text)}, same sentence)`);
          break;
        }
      }
      candidates?.add(() => ({
        point: 'text_anchor',
        subject: { id: d.id, kind: d.kind, visual: d.visual ?? null, anchor_word: orig.anchor_word, anchor_s: origS },
        picked: pickedWord,
        candidates: [
          ...tried,
          ...alternatives.slice(tried.length - 1).map((w) => ({ id: `${w.text} ${py(w.startMs / 1000)}`, ok: false, reason: 'not_tried', detail: { anchor_ms: w.startMs } })),
        ],
        ...(alternatives.length ? {} : { note: 'no other word in its sentence' }),
      }));
      if (!band) {
        Object.assign(d, orig);
        if (lastAlt && lastAlt !== bandWhy) {
          bandWhy = `${bandWhy}; at the nearest other word of its sentence: ${lastAlt}`;
        }
        fate[d.id] = { status: 'left out', why: bandWhy, anchor_s: origS };
        log.push(`${name}: no band at its word or at any other word of its sentence, left out (${bandWhy})`);
        continue;
      }
    }
    d.start = band.t0 / 1000; // the band's visible span (rule A, add())
    d.end = band.t1 / 1000;
    recs.push({ d, name, orig_s: origS, measured, art, geo, band, moved, intent: String(sizeOf(d)) });
  }

  // at most PICTURES_MAX_PER_MIN in any 60 s, on the final starts: a supporting one goes before a key one, then the later
  for (;;) {
    const over = picturesOverLimit(
      recs.map((r) => r.band.t0),
      candidates,
      { on: 'band starts' }
    );
    if (over === null) {
      break;
    }
    const win = recs.filter((r) => over <= r.band.t0 && r.band.t0 < over + PICTURES_WINDOW_S * 1000);
    let gone = win[0];
    for (const r of win) {
      const better = (r.intent !== 'key') !== (gone.intent !== 'key') ? r.intent !== 'key' : r.band.t0 > gone.band.t0;
      if (better) gone = r;
    }
    recs.splice(recs.indexOf(gone), 1);
    fate[gone.d.id] = { status: 'left out', anchor_s: gone.orig_s, why: `more than ${PICTURES_MAX_PER_MIN} pictures in 60 s` };
    log.push(`${gone.name}: more than ${PICTURES_MAX_PER_MIN} pictures within ${formatG(PICTURES_WINDOW_S)} s, left out (${gone.intent} goes before a key one, then the later one)`);
  }

  const placed: PlacedPicture[] = [];
  for (const r of recs) {
    const { d, band, art, geo, moved } = r;
    let intent = r.intent;
    const sec = sectionOf(lay, band.hold_start);
    if (intent === 'key' && keys.has(sec)) {
      log.push(`${r.name}: a second key visual in this section, made supporting`);
      intent = 'supporting';
    }
    if (intent === 'key') {
      keys.add(sec);
    }
    const hold = (band.exit_start - band.hold_start) / 1000;
    const why =
      `${intent} visual ${formatFixed(band.visible_w, 2)} W (${formatFixed(band.art_px, 0)} px tall) on the top band ` +
      `(${formatFixed(band.bottom, 3)} H, art ${formatFixed(band.art_share_of_usable * 100, 0)}% of the usable height below the ` +
      `${formatG(SAFE_TOP_H)} H safe top), ${band.transition} in ${formatFixed(band.t0 / 1000, 2)} s, in place on its word at ` +
      `${formatFixed(band.hold_start / 1000, 2)} s, holds ${formatFixed(hold, 2)} s, out ${formatFixed(band.exit_start / 1000, 2)}-` +
      `${formatFixed(band.t1 / 1000, 2)} s in a gap between words; covers the title and ink, clear of the face` +
      (art.card ? `; on a card: ${art.card_why}` : '');
    log.push(`${r.name}: on the top band ${py(band.t0 / 1000)}-${py(band.t1 / 1000)} s (${band.transition}, hold ${formatFixed(hold, 2)} s, ${formatFixed(band.art_px, 0)} px)`);
    fate[d.id] = {
      status: moved ? 'moved' : 'placed',
      anchor_s: r.orig_s,
      why: moved ? `moved ${formatFixed(moved.from_anchor_ms / 1000, 2)} -> ${formatFixed(band.hold_start / 1000, 2)} s` : '',
    };
    const g: { [name: string]: unknown } = {
      asset_id: r.measured.assetId,
      trimmed: !!art.trimmed,
      size_intent: intent,
      section: sec,
      box: { size: band.S },
      visible_w: band.visible_w,
      art_px: band.art_px,
      card: art.card,
      card_why: art.card_why,
      where: 'on the top band',
      geometry: geo,
      layout_reason: why,
      home: 'band',
      reason: why,
      band_bottom: band.bottom,
      band_pic_top: SAFE_TOP_H,
      band_color: VISUAL_BAND_COLOR,
      transition: band.transition,
      enter_ms: band.enter_ms,
      exit_ms: band.exit_ms,
      enter_start: band.t0 / 1000,
      hold_start: band.hold_start / 1000,
      hold: pyRound(hold, 3),
      exit_start: band.exit_start / 1000,
      exit_end: band.t1 / 1000,
      art_share_of_band: band.art_share_of_usable,
      before_next_overlay: band.before_next_overlay,
    };
    if (moved) {
      Object.assign(g, { anchor_ms: band.hold_start, repaired_from: moved });
    }
    placed.push({ d, g, band, measured: r.measured, intent });
  }
  return placed;
};

// AI edit flow v2 (TS2-12, guide Steps 16, 22): the rules code guarantees on the model's decisions and on the finished plan, ported line by line from
// the sim (`build-plan.py`: near_cut, sentences, entrance_clear, clear_entrances, enforce, entrance_on_cut, first_second_guard). The effects collection is
// always on (guide S9), so only its branch of `enforce` is ported: what stays is what the phone cannot render or would draw wrong.
// The cut points are passed in (the sim keeps them in a module variable, `CUT_POINTS`: the output ms of every JUMP cut).
import { ContractEffect } from '../../data/contract.mirror';
import { bandMs, EFFECT_FIRST_FREE_S, ENTRANCE_CUT_GUARD_S, VISUAL_BAND_TRANSITION } from '../../layout/ai.edit.layout.constants';
import { ActivityRow } from '../ai.edit.abridge';
import { py } from '../../effects/ai.edit.effects';
import { formatFixed, formatG, pyRound, reprStr } from '../../py/format';
import { PAUSE_MS, SENTENCE_END, LEAD_S, SubtitleWord } from '../ai.edit.transcript';
import { CLEARS, FACE_MOVE_CUT_GUARD_S } from './ai.edit.build.constants';
import { Decision, FateTable, PlanItem, Placement } from './ai.edit.build.types';

export type Registry = Map<string, ContractEffect>;

// The first 120 (or 40) characters of a reason, counted in code points as Python slices.
export const head = (text: string | undefined | null, n: number): string => [...(text ?? '')].slice(0, n).join('');

// sim: build-plan.py:near_cut: the cut point within guardS of t (ms), or null.
export const nearCut = (cutPoints: readonly number[], tMs: number, guardS: number): number | null =>
  cutPoints.find((p) => Math.abs(p - tMs) < guardS * 1000 - 1e-6) ?? null;

// Python `repr(x)` of a string or None.
const reprOrNone = (v: string | null | undefined): string => (v === undefined || v === null ? 'None' : reprStr(v));

const isPicture = (eid: string) => eid === 'icon' || eid === 'animated_clip';

// sim: build-plan.py:sentences: [first index, last index] of the transcript's sentences, the way `transcript` splits them.
export const sentences = (words: readonly SubtitleWord[]): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  let first = 0;
  words.forEach((w, k) => {
    const nxt = k + 1 < words.length ? words[k + 1] : null;
    if (nxt === null || SENTENCE_END.some((end) => w.text.endsWith(end)) || nxt.startMs - w.endMs >= PAUSE_MS) {
      out.push([first, k]);
      first = k + 1;
    }
  });
  return out;
};

// sim: build-plan.py:entrance_clear: whether a text or picture anchored here enters ENTRANCE_CUT_GUARD_S or more from every cut: as a text or a picture
// below the face (LEAD_S before its word) and as a band (its enter before its word).
export const entranceClear = (cutPoints: readonly number[], anchorMs: number): boolean =>
  [anchorMs - LEAD_S * 1000, anchorMs - bandMs(VISUAL_BAND_TRANSITION)[0]].every((t) => nearCut(cutPoints, t, ENTRANCE_CUT_GUARD_S) === null);

// sim: build-plan.py:clear_entrances (T17): a text or picture whose entrance would fall within ENTRANCE_CUT_GUARD_S of a cut moves to the nearest word of
// the same sentence where it enters clear of every cut; with none, it is left out (logged). `decisionItems` is changed in place.
export const clearEntrances = (
  decisionItems: Decision[],
  words: readonly SubtitleWord[],
  cutPoints: readonly number[],
  log: string[],
  fate: FateTable
): void => {
  const spans = sentences(words);
  for (const d of [...decisionItems]) {
    if (!['text', 'icon', 'animated_clip'].includes(d.kind) || d.anchor_ms === undefined || d.anchor_ms === null || entranceClear(cutPoints, d.anchor_ms)) {
      continue;
    }
    const idx = words.findIndex((w) => w.startMs === d.anchor_ms);
    const k = idx < 0 ? null : idx;
    const span = spans.find(([a, b]) => k !== null && a <= k && k <= b);
    const options: SubtitleWord[] = [];
    if (span) {
      for (let i = span[0]; i <= span[1]; i++) {
        if (entranceClear(cutPoints, words[i].startMs)) options.push(words[i]);
      }
    }
    const what = d.text || d.visual || d.kind;
    if (!options.length) {
      log.push(
        `${d.kind} ${reprStr(what)} on ${reprOrNone(d.anchor_word)} ${py(d.anchor_ms / 1000)} s: enters within ` +
          `${formatG(ENTRANCE_CUT_GUARD_S)} s of a cut and no word of its sentence is clear, left out`
      );
      if (d.kind !== 'text') {
        fate[d.id] = { status: 'left out', why: 'enters within a cut\'s guard and no word of its sentence is clear' };
      }
      decisionItems.splice(decisionItems.indexOf(d), 1);
      continue;
    }
    // the nearest word (the first of equals)
    let w = options[0];
    for (const o of options) {
      if (Math.abs(o.startMs - d.anchor_ms) < Math.abs(w.startMs - d.anchor_ms)) w = o;
    }
    const length = d.end - d.start;
    log.push(
      `${d.kind} ${reprStr(what)}: moved from ${reprOrNone(d.anchor_word)} ${py(d.anchor_ms / 1000)} s to ${reprStr(w.text)} ` +
        `${py(w.startMs / 1000)} s, so it enters ${formatG(ENTRANCE_CUT_GUARD_S)} s or more from a cut`
    );
    d.moved_off_cut = { from_anchor_ms: d.anchor_ms, from_word: d.anchor_word };
    d.anchor_ms = w.startMs;
    d.anchor_word = w.text;
    d.start = pyRound(Math.max(0.0, w.startMs / 1000 - LEAD_S), 2);
    d.end = pyRound(d.start + length, 2);
  }
};

// sim: build-plan.py:enforce (the effects collection on, single source section 12g, owner decision 2): the model's answer is used as given on the
// non-text decisions (time order, the earlier one wins). What stays is only what the phone cannot render or would draw wrong: an id that is unknown or
// not ON, a move that serves a drawing stretched over it, a face move at a cut, a picture on activity, a picture over its count or cooldown, an item that
// starts before 0 or runs past the end. Returns the kept decisions; a dropped picture's fate goes to `fate`.
export const enforce = (
  items: Decision[],
  reg: Registry,
  log: string[],
  videoEnd: number,
  acts: readonly ActivityRow[],
  ecOn: readonly string[],
  cutPoints: readonly number[],
  fate: FateTable
): Decision[] => {
  const ranges = acts.filter(([x, y]) => y > x).map(([x, y]): [number, number] => [x, y]);
  const kept: Decision[] = [];
  const lastEnd: { [group: string]: number } = {};
  const count: { [group: string]: number } = {};

  // Log a dropped decision; a picture's fate also goes to the pictures table.
  const drop = (d: Decision, msg: string) => {
    log.push(msg);
    if (isPicture(d.effect_id)) {
      const at = msg.indexOf(': ');
      fate[d.id] = { status: 'left out', why: at < 0 ? msg : msg.slice(at + 2) };
    }
  };

  for (const d of [...items].sort((x, y) => x.start - y.start)) {
    const eid = d.effect_id;
    let a = d.start;
    let b = d.end;
    const picture = isPicture(eid);
    if (!picture && (!reg.has(eid) || !ecOn.includes(eid))) {
      drop(d, `${eid} ${py(a)}-${py(b)}: ${!reg.has(eid) ? 'not in the registry' : 'its switch is off (not in EC_EFFECTS)'}, no renderer, dropped`);
      continue;
    }
    if (CLEARS.includes(eid)) {
      const over = ranges.filter(([x, y]) => x < b && a < y);
      if (over.length && eid === 'v_spotlight') {
        // owner 2026-12-02 (option A, single source section 10 / 12g): a spotlight keeps the model's start (it may sit inside the drawing) and is only
        // extended at the END to the end of the drawing; never shortened. Face moves are stretched below.
        const nb = Math.max(...over.map(([, y]) => y));
        if (nb > b + 1e-9) {
          log.push(`${eid} ${py(a)}-${py(b)}: spotlight keeps its start, end set to the drawing end ${py(nb)}`);
          d.end = b = nb;
        }
      } else if (over.length) {
        const na = Math.min(...over.map(([x]) => x));
        const nb = Math.max(...over.map(([, y]) => y));
        if (na !== a || nb !== b) {
          log.push(`${eid} ${py(a)}-${py(b)}: set to cover the activity ${py(na)}-${py(nb)}`);
        }
        d.start = a = na;
        d.end = b = nb;
      }
    }
    if (reg.get(eid)?.layer === 'facecam' && (nearCut(cutPoints, a * 1000, FACE_MOVE_CUT_GUARD_S) !== null || nearCut(cutPoints, b * 1000, FACE_MOVE_CUT_GUARD_S) !== null)) {
      const ma = d.model_start;
      const mb = d.model_end;
      if (
        ma !== undefined &&
        ma !== null &&
        (ma !== a || mb !== b) &&
        nearCut(cutPoints, ma * 1000, FACE_MOVE_CUT_GUARD_S) === null &&
        nearCut(cutPoints, (mb as number) * 1000, FACE_MOVE_CUT_GUARD_S) === null
      ) {
        // EC2: word timing moved this face move (f_hero) to a cut; the model's own time is clear of every cut, so it is kept
        log.push(`${eid} ${py(a)}-${py(b)}: word timing put it within ${formatG(FACE_MOVE_CUT_GUARD_S)} s of a cut, model time ${py(ma)}-${py(mb)} kept`);
        d.start = a = ma;
        d.end = b = mb as number;
        // sim quirk, kept: a is already the model's start here, so away_s is always 0
        d.model_time_cut = { anchor_word: d.anchor_word, anchor_ms: d.anchor_ms, away_s: pyRound(ma - a, 2) };
      } else {
        drop(d, `${eid} ${py(a)}-${py(b)}: starts or ends within ${formatG(FACE_MOVE_CUT_GUARD_S)} s of a cut, dropped`);
        continue;
      }
    }
    if (picture) {
      const hit = acts.find(([x, y]) => a < y + 0.01 && x - 0.01 < b);
      if (hit) {
        drop(d, `${eid} ${py(a)}-${py(b)}: on screen activity ${py(hit[0])}-${py(hit[1])}, dropped`);
        continue;
      }
    }
    const e = reg.get(picture ? 'i_scale_pop' : eid) as ContractEffect;
    const group = picture ? 'picture' : eid;
    // the count and spacing drops stay for pictures only (they share i_scale_pop)
    const taste = picture;
    if (taste && (count[group] ?? 0) >= e.max_per_video) {
      drop(d, `${eid} ${py(a)}: more than ${e.max_per_video} per video, dropped`);
      continue;
    }
    if (taste && group in lastEnd && a - lastEnd[group] < e.cooldown_ms / 1000 - 0.01) {
      drop(d, `${eid} ${py(a)}: closer than ${formatG(e.cooldown_ms / 1000)} s to the last one, dropped`);
      continue;
    }
    if (d.start < 0) {
      drop(d, `${eid} ${py(d.start)}-${py(d.end)}: starts before the video, dropped`);
      continue;
    }
    if (d.end > videoEnd) {
      drop(d, `${eid} ${py(d.start)}-${py(d.end)}: runs past the end of the video, dropped`);
      continue;
    }
    kept.push(d);
    count[group] = (count[group] ?? 0) + 1;
    lastEnd[group] = b;
  }
  return kept;
};

// sim: build-plan.py:entrance_on_cut: true (logged, and its placement entry removed) when a placed text or picture still enters within
// ENTRANCE_CUT_GUARD_S of a cut, e.g. a text moved after a picture.
export const entranceOnCut = (it: PlanItem, placement: Placement, log: string[], cutPoints: readonly number[]): boolean => {
  if (!it.effect.startsWith('x_') && !it.effect.startsWith('i_')) {
    return false;
  }
  const cut = nearCut(cutPoints, it.start_ms, ENTRANCE_CUT_GUARD_S);
  if (cut === null) {
    return false;
  }
  for (const [k, v] of Object.entries(placement)) {
    if (v.kind && pyRound((v.start as number) * 1000) === it.start_ms) {
      delete placement[k];
    }
  }
  log.push(
    `${it.effect} ${py(it.start_ms / 1000)}-${py(it.end_ms / 1000)} (${head(it.reason, 40)}): enters ` +
      `within ${formatG(ENTRANCE_CUT_GUARD_S)} s of the cut at ${py(cut / 1000)} s, left out`
  );
  return true;
};

// sim: build-plan.py:first_second_guard (EC13, switch first_second_guard, owner rule 2026-12-02): the very first moment of the video has no effect, because
// the app picks the thumbnail from there. On the finished plan items every item of the layers video, transition and facecam that starts before
// EFFECT_FIRST_FREE_S is moved to start at exactly that time, keeping its end, when its remaining length is still at least the effect's registry
// min_duration_ms; else it is dropped. A facecam move that would then start within FACE_MOVE_CUT_GUARD_S of a cut is dropped too. Each change is appended
// to `notes` as [item or null, text]: the finish logs it after the ids are numbered. Off: nothing happens.
export const firstSecondGuard = (items: PlanItem[], reg: Registry, notes: Array<[PlanItem | null, string]>, cutPoints: readonly number[], enabled: boolean): void => {
  if (!enabled) {
    return;
  }
  const free = pyRound(EFFECT_FIRST_FREE_S * 1000);
  for (const it of [...items]) {
    if (!['video', 'transition', 'facecam'].includes(it.layer) || it.start_ms >= free) {
      continue;
    }
    const eid = it.effect;
    const lo = reg.has(eid) ? (reg.get(eid) as ContractEffect).min_duration_ms : 0;
    const what = `${eid} ${formatFixed(it.start_ms / 1000, 2)}-${formatFixed(it.end_ms / 1000, 2)} s`;
    if (it.end_ms - free < lo) {
      items.splice(items.indexOf(it), 1);
      notes.push([null, `${what} dropped (would be shorter than its minimum)`]);
    } else if (it.layer === 'facecam' && nearCut(cutPoints, free, FACE_MOVE_CUT_GUARD_S) !== null) {
      items.splice(items.indexOf(it), 1);
      notes.push([null, `${what} dropped (moved start would be within ${formatG(FACE_MOVE_CUT_GUARD_S)} s of a cut)`]);
    } else {
      it.start_ms = free;
      notes.push([it, `${eid} moved to ${formatFixed(free / 1000, 2)} s`]);
    }
  }
};

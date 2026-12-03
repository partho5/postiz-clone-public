// AI edit flow v2 (TS2-12, guide Step 21): where the texts go, ported line by line from the sim (`build-plan.py`: place_texts, text_zone,
// alternative_anchors, alt_text_slot). Rule A: a text never shares the screen with a picture or another text; a text sits in a zone whose landing box is
// clear of face, title and ink and never reaches below the face's top (a crop keeps it), else on another word of its sentence, else it is dropped.
import { py } from '../../effects/ai.edit.effects';
import { Layout } from '../../layout/ai.edit.layout';
import { ENTRANCE_CUT_GUARD_S } from '../../layout/ai.edit.layout.constants';
import { formatFixed, pyRound } from '../../py/format';
import { ActivityRow } from '../ai.edit.abridge';
import { LEAD_S, SubtitleWord } from '../ai.edit.transcript';
import { GAP_AFTER_TEXT, TEXT_MIN_S } from './ai.edit.build.constants';
import { nearCut, sentences } from './ai.edit.build.guards';
import { Decision } from './ai.edit.build.types';

// The sim writes a text in its log with plain double quotes: text "Raw works!" 34.57-36.57.
const pyStr = (text: unknown): string => `"${text}"`;

type Rect = [number, number, number, number];
type Zones = { [zone: string]: [number, number] };

// sim: build-plan.py:place_texts: rule A, after the pictures are settled. A text that starts on its word before screen activity or a picture ends just
// before it when TEXT_MIN_S or more is left (it stays on its word). Otherwise a text on screen activity is dropped, and a text that meets a picture starts
// GAP_AFTER_TEXT after it; when that hits activity, a later picture, another text or the video end, it is dropped. Returns the kept texts (start / end
// set, rule_a_after = the picture id it follows). `pictures` are the placed pictures' decisions.
export const placeTexts = (
  texts: Decision[],
  pictures: readonly Decision[],
  textMax: number,
  log: string[],
  videoEnd: number,
  acts: readonly ActivityRow[]
): Decision[] => {
  const onAct = (a: number, b: number) => acts.find(([x, y]) => a < y + 0.01 && x - 0.01 < b);
  const kept: Decision[] = [];
  for (const t of [...texts].sort((x, y) => x.start - y.start)) {
    let a = t.start;
    let b = Math.min(t.end, t.start + textMax);
    const hit = onAct(a, b);
    if (hit) {
      if (hit[0] - 0.1 - a >= TEXT_MIN_S) {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: ends before the screen activity at ${py(hit[0])}`);
        b = pyRound(hit[0] - 0.1, 2);
      } else {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: on screen activity ${py(hit[0])}-${py(hit[1])}, dropped`);
        continue;
      }
    }
    let pics = pictures.filter((p) => p.start < b && a < p.end);
    const first = pics.length ? pics.reduce((m, q) => (q.start < m.start ? q : m)) : null;
    if (first && first.start - GAP_AFTER_TEXT - a >= TEXT_MIN_S) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: ends before ${first.effect_id} ${first.id} at ${py(first.start)}`);
      b = pyRound(first.start - GAP_AFTER_TEXT, 2);
      pics = [];
    }
    if (pics.length) {
      const p = pics.reduce((m, q) => (q.end > m.end ? q : m));
      const na = pyRound(p.end + GAP_AFTER_TEXT, 2);
      const nb = pyRound(na + (b - a), 2);
      const why =
        (onAct(na, nb) ? 'screen activity' : null) ??
        (pictures.some((q) => q.start < nb && na < q.end) ? 'a later picture' : null) ??
        (nb > videoEnd ? 'the video end' : null);
      if (why) {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: shares the screen with ${p.effect_id} ${p.id} and moving it after the picture hits ${why}, dropped`);
        continue;
      }
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: shares the screen with ${p.effect_id} ${p.id}, moved after it to ${py(na)}-${py(nb)}`);
      a = na;
      b = nb;
      t.rule_a_after = p.id;
    }
    const clash = kept.find((k) => k.start < b && a < k.end);
    if (clash) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: overlaps text ${pyStr(clash.text)}, dropped`);
      continue;
    }
    if (b > videoEnd) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: runs past the end of the video, dropped`);
      continue;
    }
    t.start = a;
    t.end = b;
    kept.push(t);
  }
  return kept;
};

// sim: build-plan.py:text_zone: [zone, box, why the first zone tried was not used or null] for the first zone, nearest to `want`, whose landing box is
// clear of face, title and ink for the text's span AND never reaches below the face's top at any moment of it (a crop keeps the text); else
// [null, null, why of the first zone tried].
export const textZone = (lay: Layout, zones: Zones, want: string, sMs: number, eMs: number): [string | null, Rect | null, string[] | null] => {
  const dist = (z: string) => (zones[z][0] - zones[want][0]) ** 2 + (zones[z][1] - zones[want][1]) ** 2;
  const order = [want, ...Object.keys(zones).filter((z) => z !== want).sort((x, y) => dist(x) - dist(y))];
  let firstWhy: string[] | null = null;
  for (const z of order) {
    const box = lay.textBox(z, sMs);
    let [ok, why]: [boolean, string[]] = box ? lay.isClear(box, sMs, eMs) : [false, ['fits nowhere off the face']];
    if (ok) {
      // every 40 ms, as check-layout.py does
      for (let t = sMs; t < Math.max(eMs, sMs + 1); t += 40) {
        const b = lay.textBox(z, t);
        const top = lay.faceTop(t, t + 1);
        if (b && top !== null && b[3] > top + 1e-3) {
          ok = false;
          why = [`reaches below the face's top (${formatFixed(b[3], 2)} > ${formatFixed(top, 2)} H) at ${formatFixed(t / 1000, 2)} s`];
          break;
        }
      }
    }
    if (ok) {
      return [z, box, firstWhy];
    }
    firstWhy = firstWhy && firstWhy.length ? firstWhy : why;
  }
  return [null, null, firstWhy];
};

// sim: build-plan.py:alternative_anchors: the words of the picture's (or text's) own sentence, nearest to its anchor first, the anchor itself left out.
export const alternativeAnchors = (d: Decision, words: readonly SubtitleWord[], spans: ReadonlyArray<[number, number]>): SubtitleWord[] => {
  const anchor = d.anchor_ms ?? pyRound((d.start + LEAD_S) * 1000);
  let k: number | null = null;
  if (words.length) {
    k = 0;
    words.forEach((w, i) => {
      if (Math.abs(w.startMs - anchor) < Math.abs(words[k as number].startMs - anchor)) k = i;
    });
  }
  const span = spans.find(([a, b]) => k !== null && a <= k && k <= b);
  if (!span) {
    return [];
  }
  const cands = words.slice(span[0], span[1] + 1).filter((w) => w.startMs !== anchor);
  return cands.sort((x, y) => Math.abs(x.startMs - anchor) - Math.abs(y.startMs - anchor));
};

// sim: build-plan.py:alt_text_slot (V12): a text with no crop-safe zone moves to another word of its own sentence (nearest first): the first one whose span
// keeps rule A (no picture, no other text, no screen activity, GAP_AFTER_TEXT from a picture), is clear of the cuts, inside the video, and has a crop-safe
// zone. Returns [start, end, word, zone, box] or null.
export const altTextSlot = (
  d: Decision,
  texts: readonly Decision[],
  pictures: readonly Decision[],
  lay: Layout,
  zones: Zones,
  want: string,
  textMax: number,
  videoEnd: number,
  words: readonly SubtitleWord[],
  acts: readonly ActivityRow[],
  cutPoints: readonly number[]
): [number, number, SubtitleWord, string, Rect] | null => {
  const length = Math.min(d.end, d.start + textMax) - d.start;
  for (const w of alternativeAnchors(d, words, sentences(words))) {
    const a = pyRound(Math.max(0.0, w.startMs / 1000 - LEAD_S), 2);
    const b = pyRound(a + length, 2);
    if (b > videoEnd || nearCut(cutPoints, a * 1000, ENTRANCE_CUT_GUARD_S) !== null) {
      continue;
    }
    if (acts.some(([x, y]) => x < b + 0.01 && a - 0.01 < y)) {
      continue;
    }
    if (pictures.some((p) => p.start - GAP_AFTER_TEXT < b && a < p.end + GAP_AFTER_TEXT)) {
      continue;
    }
    if (texts.some((t) => t !== d && t.start < b && a < t.end)) {
      continue;
    }
    const [z, box] = textZone(lay, zones, want, pyRound(a * 1000), pyRound(b * 1000));
    if (z) {
      return [a, b, w, z, box as Rect];
    }
  }
  return null;
};

// AI edit flow v2 (TS2-12, guide Step 21): where the texts go, ported line by line from the sim (`build-plan.py`: place_texts, text_zone,
// alternative_anchors). Rule A: a text never shares the screen with a picture or another text; a text sits in a zone whose landing box is clear of face,
// title and ink and never reaches below the face's top (a crop keeps it); with no such zone it stays on its word and covers the least of the titles, ink and
// board (owner, 2026-12-04), never the face; when every zone would cover the face, it is dropped.
import { py } from '../../effects/ai.edit.effects';
import { Layout } from '../../layout/ai.edit.layout';
import { formatFixed, pyRound } from '../../py/format';
import { ActivityRow } from '../ai.edit.abridge';
import { LEAD_S, SubtitleWord } from '../ai.edit.transcript';
import { GAP_AFTER_TEXT, TEXT_MIN_S } from './ai.edit.build.constants';
import { Decision } from './ai.edit.build.types';
import { Candidate, CandidatesLog } from '../../trace/ai.edit.candidates';

// The sim writes a text in its log with plain double quotes: text "Raw works!" 34.57-36.57.
const pyStr = (text: unknown): string => `"${text}"`;

type Rect = [number, number, number, number];
type Zones = { [zone: string]: [number, number] };

// sim: build-plan.py:place_texts: rule A, after the pictures are settled. A text that starts on its word before screen activity or a picture ends just
// before it when TEXT_MIN_S or more is left (it stays on its word). Otherwise a text on screen activity is dropped, and a text that meets a picture starts
// GAP_AFTER_TEXT after it; when that hits activity, a later picture, another text or the video end, it is dropped. Returns the kept texts (start / end
// set, rule_a_after = the picture id it follows). `pictures` are the placed pictures' decisions. With `candidates` (diagnosis trace, TSD-04), one
// `text_place` row per text: each step that changed or dropped it (reason codes `ends_before_activity`, `on_activity`, `ends_before_picture`,
// `moved_after_picture`, `after_picture_hits_activity` / `_picture` / `_end`, `overlaps_text`, `past_video_end`) and its final time. The log
// changes nothing.
export const placeTexts = (
  texts: Decision[],
  pictures: readonly Decision[],
  textMax: number,
  log: string[],
  videoEnd: number,
  acts: readonly ActivityRow[],
  candidates?: CandidatesLog
): Decision[] => {
  const onAct = (a: number, b: number) => acts.find(([x, y]) => a < y + 0.01 && x - 0.01 < b);
  const kept: Decision[] = [];
  for (const t of [...texts].sort((x, y) => x.start - y.start)) {
    let a = t.start;
    let b = Math.min(t.end, t.start + textMax);
    // the steps of this text, for its row (diagnosis only)
    const steps: Candidate[] = [];
    const row = (keptAt: [number, number] | null) =>
      candidates?.add(() => ({
        point: 'text_place',
        subject: { id: t.id, text: t.text ?? null, start: t.start, end: t.end, anchor_word: t.anchor_word ?? null },
        picked: keptAt ? t.id : null,
        candidates: [...steps, ...(keptAt ? [{ id: 'placed', ok: true, detail: { start: keptAt[0], end: keptAt[1] } }] : [])],
      }));
    const hit = onAct(a, b);
    if (hit) {
      if (hit[0] - 0.1 - a >= TEXT_MIN_S) {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: ends before the screen activity at ${py(hit[0])}`);
        b = pyRound(hit[0] - 0.1, 2);
        steps.push({ id: 'own_time', ok: true, reason: 'ends_before_activity', detail: { activity_start: hit[0], end: b } });
      } else {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: on screen activity ${py(hit[0])}-${py(hit[1])}, dropped`);
        steps.push({ id: 'own_time', ok: false, reason: 'on_activity', detail: { start: a, end: b, activity_start: hit[0], activity_end: hit[1], min_s: TEXT_MIN_S } });
        row(null);
        continue;
      }
    }
    let pics = pictures.filter((p) => p.start < b && a < p.end);
    const first = pics.length ? pics.reduce((m, q) => (q.start < m.start ? q : m)) : null;
    if (first && first.start - GAP_AFTER_TEXT - a >= TEXT_MIN_S) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: ends before ${first.effect_id} ${first.id} at ${py(first.start)}`);
      b = pyRound(first.start - GAP_AFTER_TEXT, 2);
      pics = [];
      steps.push({ id: 'own_time', ok: true, reason: 'ends_before_picture', detail: { picture: first.id, picture_start: first.start, end: b } });
    }
    if (pics.length) {
      const p = pics.reduce((m, q) => (q.end > m.end ? q : m));
      const na = pyRound(p.end + GAP_AFTER_TEXT, 2);
      const nb = pyRound(na + (b - a), 2);
      const why =
        (onAct(na, nb) ? 'screen activity' : null) ??
        (pictures.some((q) => q.start < nb && na < q.end) ? 'a later picture' : null) ??
        (nb > videoEnd ? 'the video end' : null);
      steps.push({ id: 'own_time', ok: false, reason: 'shares_screen_with_picture', detail: { picture: p.id, start: a, end: b } });
      if (why) {
        log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: shares the screen with ${p.effect_id} ${p.id} and moving it after the picture hits ${why}, dropped`);
        const code = why === 'screen activity' ? 'after_picture_hits_activity' : why === 'a later picture' ? 'after_picture_hits_picture' : 'after_picture_hits_end';
        steps.push({ id: 'after_picture', ok: false, reason: code, detail: { picture: p.id, start: na, end: nb } });
        row(null);
        continue;
      }
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: shares the screen with ${p.effect_id} ${p.id}, moved after it to ${py(na)}-${py(nb)}`);
      steps.push({ id: 'after_picture', ok: true, reason: 'moved_after_picture', detail: { picture: p.id, from: a, start: na, end: nb } });
      a = na;
      b = nb;
      t.rule_a_after = p.id;
    }
    const clash = kept.find((k) => k.start < b && a < k.end);
    if (clash) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: overlaps text ${pyStr(clash.text)}, dropped`);
      steps.push({ id: 'final', ok: false, reason: 'overlaps_text', detail: { start: a, end: b, other: clash.id, other_start: clash.start, other_end: clash.end } });
      row(null);
      continue;
    }
    if (b > videoEnd) {
      log.push(`text ${pyStr(t.text)} ${py(a)}-${py(b)}: runs past the end of the video, dropped`);
      steps.push({ id: 'final', ok: false, reason: 'past_video_end', detail: { start: a, end: b, video_end: videoEnd } });
      row(null);
      continue;
    }
    t.start = a;
    t.end = b;
    kept.push(t);
    row([a, b]);
  }
  return kept;
};

// sim: build-plan.py:text_zone: [zone, box, why the first zone tried was not used or null, what the text covers] for the first zone, nearest to `want`,
// whose landing box is clear of face, title and ink for the text's span AND never reaches below the face's top at any moment of it (a crop keeps the
// text); `what it covers` is then []. Owner, 2026-12-04: a text always stays on its own word and moment. When no zone is clear, it takes the zone that
// covers the least of the slide titles, ink and board (summed overlap area; the nearest to `want` on a tie) and `what it covers` names them; it never
// covers the face, never leaves the frame's safe area (the caption band) and is never cut by a crop. [null, null, why, []] when every zone would.
// With `candidates` (diagnosis trace, TSD-04), one `text_zone` row: every zone tried in order with why it was not taken (`fits_nowhere`,
// `below_face_top`, `covers` with what it covers and the area) and the one taken (`least_cover` when none was clear), plus the `layout_text_place`
// rows of each zone's first box. `about` goes into the row's subject. The log changes nothing.
export const textZone = (
  lay: Layout,
  zones: Zones,
  want: string,
  sMs: number,
  eMs: number,
  candidates?: CandidatesLog,
  about: { [key: string]: unknown } = {}
): [string | null, Rect | null, string[] | null, string[]] => {
  const dist = (z: string) => (zones[z][0] - zones[want][0]) ** 2 + (zones[z][1] - zones[want][1]) ** 2;
  const order = [want, ...Object.keys(zones).filter((z) => z !== want).sort((x, y) => dist(x) - dist(y))];
  let firstWhy: string[] | null = null;
  let best: [number, string, Rect, string[]] | null = null;
  // every zone tried, for the row (diagnosis only)
  const tried: Candidate[] = [];
  const row = (picked: string | null, note?: string) =>
    candidates?.add(() => ({
      point: 'text_zone',
      subject: { ...about, first_zone: want, start_ms: sMs, end_ms: eMs },
      picked,
      candidates: tried.map((c) => (c.id === picked ? { ...c, ok: true } : c)),
      ...(note === undefined ? {} : { note }),
    }));
  for (const z of order) {
    const box = lay.textBox(z, sMs, undefined, undefined, candidates);
    if (!box) {
      firstWhy = firstWhy && firstWhy.length ? firstWhy : ['fits nowhere off the face'];
      tried.push({ id: z, ok: false, reason: 'fits_nowhere' });
      continue;
    }
    let crop: string[] | null = null;
    // every 40 ms, as check-layout.py does
    for (let t = sMs; t < Math.max(eMs, sMs + 1); t += 40) {
      const b = lay.textBox(z, t);
      const top = lay.faceTop(t, t + 1);
      if (b && top !== null && b[3] > top + 1e-3) {
        crop = [`reaches below the face's top (${formatFixed(b[3], 2)} > ${formatFixed(top, 2)} H) at ${formatFixed(t / 1000, 2)} s`];
        break;
      }
    }
    const [bad, hard, soft, area] = lay.textCover(box, sMs, eMs);
    if (!bad.length && !crop) {
      tried.push({ id: z, ok: true, detail: { box } });
      row(z);
      return [z, box, firstWhy, []];
    }
    tried.push({ id: z, ok: false, reason: crop ? 'below_face_top' : 'covers', score: area, detail: { box, covers: bad, hard, soft, area, ...(crop ? { crop } : {}) } });
    firstWhy = firstWhy && firstWhy.length ? firstWhy : bad.length ? bad : crop;
    if (!hard.length && !crop && (best === null || area < best[0])) {
      best = [area, z, box, soft];
    }
  }
  if (best) {
    const z = best[1];
    tried.forEach((c, k) => {
      if (c.id === z) tried[k] = { ...c, reason: 'least_cover' };
    });
    row(z, 'no zone clear: it stays on its word in the zone that covers the least of the titles, ink and board');
    return [best[1], best[2], firstWhy, best[3]];
  }
  row(null, 'every zone would cover the face, leave the safe area or be cut by a crop: dropped');
  return [null, null, firstWhy, []];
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

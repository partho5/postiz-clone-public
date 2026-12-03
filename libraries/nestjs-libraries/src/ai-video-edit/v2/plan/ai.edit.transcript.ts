// AI edit flow v2 (TS2-07, guide Steps 10, 11, 12, 16): the transcript helpers every prompt and every word-timed item reads
// (sim: common.py: SENTENCE_END, PAUSE_MS, LONG_MS, SHORT_PAUSE_MS, transcript, PUNCT, norm, find_anchor, word_time, model_text).
// They read the TRIMMED words (output time), spoken words only.
import { sequenceRatio } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/difflib';
import { formatFixed, formatG, pyRound, reprFloat, reprStr } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';

// A subtitle word as the sim reads it: `type` is "word" for a spoken word (a missing type counts as one).
export interface SubtitleWord {
  text: string;
  startMs: number;
  endMs: number;
  type?: string;
}

// sim: common.py:SENTENCE_END (the last one is the Bengali danda), PAUSE_MS, LONG_MS, SHORT_PAUSE_MS.
export const SENTENCE_END = ['.', '?', '!', '।'];
export const PAUSE_MS = 1200; // a pause this long also ends a sentence
export const LONG_MS = 5000; // a line past 5 s ends at the next 0.35 s pause
export const SHORT_PAUSE_MS = 350;

// sim: common.py:subtitle_words. The spoken words only.
export const spokenWords = <T extends SubtitleWord>(words: T[]): T[] => words.filter((word) => (word.type ?? 'word') === 'word');

// sim: common.py:transcript. The words as numbered sentences with times: "s1 [0.88-4.04]: words ...". A sentence ends at `.`, `?`, `!`,
// `।`, a gap of 1200 ms or more, or a line over 5000 ms at a gap of 350 ms or more.
export const transcript = (allWords: SubtitleWord[]): string => {
  const words = spokenWords(allWords);
  const lines: string[] = [];
  let cur: SubtitleWord[] = [];
  words.forEach((w, k) => {
    cur.push(w);
    const nxt = k + 1 < words.length ? words[k + 1] : null;
    const gap = nxt ? nxt.startMs - w.endMs : 0;
    const longLine = w.endMs - cur[0].startMs > LONG_MS && gap >= SHORT_PAUSE_MS;
    if (nxt === null || SENTENCE_END.some((end) => w.text.endsWith(end)) || gap >= PAUSE_MS || longLine) {
      lines.push(`s${lines.length + 1} [${formatG(cur[0].startMs / 1000)}-${formatG(cur[cur.length - 1].endMs / 1000)}]: ${cur.map((x) => x.text).join(' ')}`);
      cur = [];
    }
  });
  return lines.join('\n');
};

// Python's whitespace (`\s` of a str pattern and `str.split()`): the characters `str.isspace()` is true for. JS `\s` differs (it has U+FEFF,
// and lacks U+001C to U+001F and U+0085).
export const PY_SPACE = '\\t\\n\\v\\f\\r \\x1c-\\x1f\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';

// sim: common.py:PUNCT.
const PUNCT = new RegExp(`[${PY_SPACE}.,?!।॥;:'"“”‘’\\-—…()\\[\\]]+`, 'g');

// sim: common.py:norm. NFC, punctuation and spaces dropped, lower case: the form two words are compared in.
export const norm = (text: string): string => text.normalize('NFC').replace(PUNCT, '').toLowerCase();

// sim: common.py:find_anchor. The index of the anchor's first word, at the occurrence nearest `nearS`; null when not found. First the words
// must be equal, then (difflib ratio of 0.8 or more) nearly equal; a phrase that is not found whole is looked for by its first word.
export const findAnchor = (anchor: string | null | undefined, nearS: number, words: SubtitleWord[]): number | null => {
  const toks = (anchor || '')
    .split(new RegExp(`[${PY_SPACE}]+`))
    .filter((token) => token !== '')
    .map(norm)
    .filter((token) => token !== '');
  if (!toks.length) {
    return null;
  }
  const W = words.map((word) => norm(word.text));
  const same = [(a: string, b: string) => a === b, (a: string, b: string) => sequenceRatio(a, b) >= 0.8];
  for (const eq of same) {
    let hits: number[] = [];
    for (let i = 0; i < W.length - toks.length + 1; i += 1) {
      if (toks.every((token, k) => eq(W[i + k], token))) hits.push(i);
    }
    if (!hits.length) {
      hits = W.map((_, i) => i).filter((i) => eq(W[i], toks[0]));
    }
    if (hits.length) {
      return hits.reduce((best, i) => (Math.abs(words[i].startMs / 1000 - nearS) < Math.abs(words[best].startMs / 1000 - nearS) ? i : best));
    }
  }
  return null;
};

// sim: common.py:WORD_TIMED (an item's kind or effect id), LEAD_S, MOTION_ANCHOR_FAR_S.
export const WORD_TIMED = ['text', 'icon', 'animated_clip', 'f_hero', 'v_punch_in', 'v_push_in'];
export const LEAD_S = 0.15; // an item appears this long before its word
export const MOTION_ANCHOR_FAR_S = 1.0; // a motion effect keeps the model's time when its anchor word is further than this

// An item of the plan as the model's decisions make it (sim: run-variation.py:core_items): times in seconds.
export interface TimedItem {
  id: string;
  kind: string;
  effect_id: string;
  start: number;
  end: number;
  anchor?: string | null;
  [key: string]: unknown;
}

// A number as Python's `str` prints it in the sim's notes. The notes are for the developer only (never in a prompt), and a model time that
// is a whole number reads without ".0" (the JSON's int and float are not told apart here).
const numberText = (x: number) => (Number.isInteger(x) ? String(x) : reprFloat(x));

// sim: common.py:word_time (the effect collection on, the only path ported). A word-timed item starts LEAD_S before its anchor word and keeps
// the model's length. The model's own times stay in model_start / model_end; a missing or unmatched anchor keeps the model's times and adds a
// note; a motion effect whose anchor word is more than MOTION_ANCHOR_FAR_S away keeps the model's time (moving it would open a still gap).
export const wordTime = <T extends TimedItem>(item: T, words: SubtitleWord[], notes: string[]): T => {
  if (!WORD_TIMED.includes(item.kind) && !WORD_TIMED.includes(item.effect_id)) {
    return item;
  }
  const a = item.start;
  const b = item.end;
  const anchorText = item.anchor === null || item.anchor === undefined ? 'None' : reprStr(item.anchor);
  const k = findAnchor(item.anchor, a, words);
  if (k === null) {
    notes.push(`${item.id}: anchor ${anchorText} not found in the subtitles, model time ${numberText(a)}-${numberText(b)} kept`);
    return item;
  }
  const w = words[k];
  const start = Math.max(0.0, w.startMs / 1000 - LEAD_S);
  if (item.kind === 'effect' && Math.abs(start - a) > MOTION_ANCHOR_FAR_S) {
    const away = pyRound(start - a, 2);
    (item as TimedItem).model_time_kept = { anchor_word: w.text, anchor_ms: w.startMs, away_s: away };
    notes.push(
      `${item.id}: anchor ${anchorText} is ${formatG(Math.abs(away))} s away (${formatFixed(w.startMs / 1000, 2)} s), model time ${numberText(a)}-${numberText(b)} kept`
    );
    return item;
  }
  Object.assign(item, {
    model_start: a,
    model_end: b,
    anchor_word: w.text,
    anchor_ms: w.startMs,
    start: pyRound(start, 2),
    end: pyRound(start + (b - a), 2),
  });
  return item;
};

// sim: common.py:model_text. A registry text as a model may see it: the sentence about `pace` (appended by EC11) is removed.
export const modelText = (text: string | null | undefined): string => (text || '').replace(new RegExp(`\\.?[${PY_SPACE}]*With pace\\b[^.]*\\.?`, 'g'), '');

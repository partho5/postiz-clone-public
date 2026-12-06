// AI edit flow v2 (TS2-06, guide Step 6, S6 item 2, S10): the pause-label call and the warm-up call of the cuts step. The phone measures
// the audio and finds the pauses; this step only turns them into the sim's two small prompts, reads the model's answers and says what the
// phone does next: a label per inner pause (null = the phone's punctuation rules), and how many opening words are a warm-up (0 = none).
// Pure: the model call is the `ask` the caller passes (sim: cuts.py:ask, one Haiku call), so the rules here run without a network.
import {
  PauseCandidate,
  SENTENCE_END,
  SpokenWord,
  labelsPrompt,
  warmupPrompt,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/cuts/ai.edit.cuts.prompts';
import { formatG, reprFloat, reprStr } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { Candidate, CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';

// sim: cuts.py:LABEL_KEEP_S keys (no "breath": breaths come from the audio and are never cut), DEFAULT_LABEL, WARMUP_MAX_WORDS, WARMUP_PAUSE_S.
export const LABELS = ['word_search', 'self_correction', 'sentence_end', 'list_beat', 'question', 'topic_change', 'emphasis'];
export const DEFAULT_LABEL = 'sentence_end';
export const WARMUP_MAX_WORDS = 3;
export const WARMUP_PAUSE_S = 0.4;

// sim: cuts.py:PUNCT_TAIL.
const PUNCT_TAIL = /["'”’)\]]+$/;

// A transcript word as the sim reads it (the subtitle file's word, `type` "word" only) and a segment of the transcript.
export interface TranscriptWord extends SpokenWord {
  type?: string;
}
export interface TranscriptSegment {
  text?: string;
  words?: TranscriptWord[];
}

// sim: cuts.py:word_ends. The sentence-ending punctuation of each word ('' when none) and a note when it came from elsewhere: the words'
// own text, else the segments' text matched word by word, else none (the punctuation rules are skipped, noted once).
export const wordEnds = (words: SpokenWord[], segments?: TranscriptSegment[]): { ends: string[]; note: string | null } => {
  const tail = (text: string | undefined) => {
    const t = (text ?? '').trim().replace(PUNCT_TAIL, '');
    return t && SENTENCE_END.includes(t[t.length - 1]) ? t[t.length - 1] : '';
  };
  const ends = words.map((w) => tail(w.text));
  if (ends.some(Boolean)) return { ends, note: null };
  if (segments?.length) {
    const byStart = new Map<number, string>();
    for (const seg of segments) {
      const toks = (seg.text ?? '').split(/\s+/).filter(Boolean);
      const sw = (seg.words ?? []).filter((w) => (w.type ?? 'word') === 'word');
      if (toks.length === sw.length) toks.forEach((tok, i) => byStart.set(sw[i].startMs, tail(tok)));
    }
    if ([...byStart.values()].some(Boolean)) {
      return { ends: words.map((w) => byStart.get(w.startMs) ?? ''), note: "punctuation taken from the segments' text" };
    }
  }
  return {
    ends,
    note: 'the transcript carries no punctuation: the question and sentence-end rules are skipped for this video',
  };
};

// An error of Python's, for the note of an answer that is no JSON (`invalid answer (<class>)`).
class PyError extends Error {
  constructor(readonly pyClass: string) {
    super(pyClass);
  }
}

// Python `int(x)` of a JSON value: numbers truncate, a whole-number string reads, everything else is a TypeError / ValueError.
const pyIntOf = (x: unknown): number => {
  if (typeof x === 'number' && Number.isFinite(x)) return Math.trunc(x) || 0;
  if (typeof x === 'boolean') return x ? 1 : 0;
  if (typeof x === 'string' && /^\s*[+-]?\d+\s*$/.test(x)) return Number(x.trim());
  throw new PyError(typeof x === 'string' || typeof x === 'number' ? 'ValueError' : 'TypeError');
};

// Python `str(x)` of a JSON value, the way the note reads it. A list or object has no exact Python text here; only a label that is
// not in the list ever shows it, and then it is replaced by the default label all the same.
const pyStrOf = (x: unknown): string => {
  if (typeof x === 'string') return x;
  if (x === null || x === undefined) return 'None';
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'number') return Number.isInteger(x) ? String(x) : reprFloat(x);
  return JSON.stringify(x);
};

// sim: cuts.py:parse_labels. ({n: label}, notes) for the pause numbers `ns`: an unknown or invalid label means DEFAULT_LABEL (T17).
// `labels` is null, with one note, when the answer is no usable JSON at all. `given` (diagnosis trace, TSD-05), when passed, is filled with what the
// model gave per pause number (before the default replaced it) once the answer was read; it changes nothing.
export const parseLabels = (
  answer: string | null,
  ns: number[],
  given?: Map<number, string>
): { labels: Map<number, string> | null; notes: string[] } => {
  let got: Map<number, string>;
  try {
    const m = /\{[\s\S]*\}/.exec(answer ?? '');
    if (!m) throw new PyError('AttributeError');
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[0]);
    } catch {
      throw new PyError('JSONDecodeError');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new PyError('TypeError');
    if (!('pauses' in parsed)) throw new PyError('KeyError');
    const rows = (parsed as { pauses: unknown }).pauses;
    const list = Array.isArray(rows) ? rows : rows && typeof rows === 'object' ? Object.keys(rows) : null;
    if (!list) throw new PyError('TypeError');
    got = new Map();
    for (const r of list) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) throw new PyError('TypeError');
      if (!('n' in r)) throw new PyError('KeyError');
      const row = r as { n: unknown; label?: unknown };
      got.set(pyIntOf(row.n), 'label' in row ? pyStrOf(row.label).trim() : '');
    }
  } catch (err) {
    if (err instanceof PyError) return { labels: null, notes: [`invalid answer (${err.pyClass})`] };
    throw err;
  }
  got.forEach((label, n) => given?.set(n, label));
  const labels = new Map<number, string>();
  const notes: string[] = [];
  for (const n of ns) {
    let label = got.get(n);
    if (label === undefined || !LABELS.includes(label)) {
      notes.push(
        `pause ${n}: label ${label === undefined ? 'None' : reprStr(label)} is not in the list, ${DEFAULT_LABEL} used`
      );
      label = DEFAULT_LABEL;
    }
    labels.set(n, label);
  }
  return { labels, notes };
};

// sim: cuts.py:run (inline). The warm-up question's word count k: the first i + 1 spoken words (i < min(3, words - 1)) followed by a gap of
// 0.4 s or more; null when there is none, and then no call is made.
export const warmupCount = (spoken: SpokenWord[]): number | null => {
  const room = Math.min(WARMUP_MAX_WORDS, spoken.length - 1);
  for (let i = 0; i < room; i += 1) {
    if (spoken[i + 1].startMs - spoken[i].endMs >= WARMUP_PAUSE_S * 1000) return i + 1;
  }
  return null;
};

// sim: cuts.py:screen_facts (the slide times only): slide_change starts and chapter starts after 0, sorted, each once. In production they are
// in the request's `activity_map` and `chapters` (SRC ms).
export const slideTimes = (
  activityMap: { type: string; start_ms: number }[] | undefined,
  chapters: { start_ms: number }[] | undefined
): number[] =>
  [
    ...new Set([
      ...(activityMap ?? []).filter((a) => a.type === 'slide_change').map((a) => a.start_ms),
      ...(chapters ?? []).filter((c) => c.start_ms > 0).map((c) => c.start_ms),
    ]),
  ].sort((a, b) => a - b);

// One pause as the phone sends it (guide S6 item 2): `before` and `after` index the SPOKEN words, the edges are SRC ms.
export interface PhonePause {
  n: number;
  kind: 'start' | 'pause' | 'end';
  before: number | null;
  after: number | null;
  edge0_ms: number;
  edge1_ms: number;
  length_ms: number;
}

export interface PauseLabelsInput {
  words: TranscriptWord[];
  segments?: TranscriptSegment[];
  phantomIdx: number[];
  pauses: PhonePause[];
  slides: number[];
}

// The answer of `pause-labels` (S6 item 2).
export interface PauseLabelsAnswer {
  labels: Record<string, string> | null;
  label_notes: string[];
  warmup_words: number;
  warmup_note: string;
}

// The two calls' steps, as the trace and the cache name them.
export type PauseStep = 'pause-labels' | 'warm-up';

// One small model call: the answer text, or null and why (sim: cuts.py:ask answers `(None, "no model answer (...)")` on any failure).
export type PauseAsk = (step: PauseStep, prompt: string) => Promise<{ answer: string | null; why: string | null }>;

// The request does not fit the edit (a phantom or pause index outside the words): the phone's bug, a 400.
export class PauseLabelsInputError extends Error {}

// sim: cuts.py:run, steps 5-7. The label call only when an inner pause exists, the warm-up call only when k exists (they do not depend on
// each other, so they run together). No answer at all: `labels` null (the phone uses its punctuation rules); no valid warm-up answer: 0. `candidates`
// (diagnosis trace, TSD-05): a `pause_label` row per pause (its label, what the model gave and why it was replaced) and one `pause_warmup` row (the
// gaps looked at, the count and the model's answer); numbers and codes, no words. It changes nothing.
export const makePauseLabels = async (input: PauseLabelsInput, ask: PauseAsk, candidates?: CandidatesLog): Promise<PauseLabelsAnswer> => {
  const { words, phantomIdx } = input;
  if (phantomIdx.some((i) => i >= words.length)) {
    throw new PauseLabelsInputError('phantom_word_idx is outside the words');
  }
  const phantom = new Set(phantomIdx);
  const ends = wordEnds(words, input.segments).ends;
  const spoken = words.filter((_, i) => !phantom.has(i));
  const spokenEnds = ends.filter((_, i) => !phantom.has(i));
  const inner: PauseCandidate[] = input.pauses
    .filter((p) => p.kind === 'pause')
    .map((p) => {
      if (p.before === null || p.before >= spoken.length) {
        throw new PauseLabelsInputError(`pause ${p.n}: before is outside the spoken words`);
      }
      return { n: p.n, before: p.before, edge0: p.edge0_ms, edge1: p.edge1_ms, lengthMs: p.length_ms };
    });
  const k = warmupCount(spoken);
  const first = k ? spoken.slice(0, k).map((w) => w.text).join(' ') : '';
  const [labelsRes, warmRes] = await Promise.all([
    inner.length ? ask('pause-labels', labelsPrompt(inner, spoken, spokenEnds, input.slides)) : null,
    k ? ask('warm-up', warmupPrompt(first)) : null,
  ]);

  let labels: Record<string, string> | null = null;
  const labelNotes: string[] = [];
  const given = new Map<number, string>();
  let noLabels: string | null = null;
  if (labelsRes) {
    const fallback = (why: string) => {
      noLabels = why;
      labelNotes.push(`pause labels: ${why}; the punctuation rules are used`);
    };
    if (labelsRes.answer === null) {
      fallback(labelsRes.why ?? 'no model answer');
    } else {
      const parsed = parseLabels(labelsRes.answer, inner.map((c) => c.n), given);
      if (parsed.labels === null) {
        fallback(parsed.notes[0]);
      } else {
        labels = Object.fromEntries([...parsed.labels].map(([n, label]) => [String(n), label]));
        labelNotes.push(...parsed.notes);
      }
    }
  }

  let warmupWords = 0;
  let warmupNote = `opening: no pause of ${formatG(WARMUP_PAUSE_S)} s after the first ${formatG(WARMUP_MAX_WORDS)} words, no warm-up check`;
  if (k && warmRes) {
    const m = /"warmup"\s*:\s*"(yes|no)"/.exec(warmRes.answer ?? '');
    if (m && m[1] === 'yes') warmupWords = k;
    warmupNote =
      `opening "${first}": ` +
      (warmupWords ? 'a warm-up, cut with its pause' : m ? 'not a warm-up' : `no valid answer (${warmRes.why ?? 'format'}), kept`);
  }
  if (candidates) {
    for (const p of input.pauses) {
      candidates.add(() => pauseLabelRow(p, spokenEnds, labels, given, noLabels));
    }
    candidates.add(() => {
      // warmupCount's loop: the gaps after the first 1..room words, up to the first one long enough
      const room = Math.min(WARMUP_MAX_WORDS, spoken.length - 1);
      const gaps: Candidate[] = [];
      for (let i = 0; i < room; i += 1) {
        const gapMs = spoken[i + 1].startMs - spoken[i].endMs;
        const long = gapMs >= WARMUP_PAUSE_S * 1000;
        gaps.push({ id: `after_${i + 1}`, ok: long, ...(long ? {} : { reason: 'gap_too_short' }), detail: { gap_ms: gapMs } });
        if (long) break;
      }
      const said = k && warmRes ? (/"warmup"\s*:\s*"(yes|no)"/.exec(warmRes.answer ?? '')?.[1] ?? null) : null;
      return {
        point: 'pause_warmup',
        subject: { max_words: WARMUP_MAX_WORDS, pause_s: WARMUP_PAUSE_S, spoken_words: spoken.length, k: k ?? 0 },
        picked: warmupWords ? String(warmupWords) : null,
        candidates: gaps,
        note: !k ? 'no_gap: no call' : warmRes?.answer === null ? `no_answer: ${warmRes.why ?? ''}` : said === null ? 'not_a_valid_answer' : `model_said_${said}`,
      };
    });
  }
  return { labels, label_notes: labelNotes, warmup_words: warmupWords, warmup_note: warmupNote };
};

// The `pause_label` row of one pause (TSD-05): the label used (null: the phone's punctuation rules), what the model gave and why it was replaced
// (`model_missing`: no label for this pause, `not_a_label`: a label not in LABELS; both mean DEFAULT_LABEL). Only inner pauses are labelled.
const pauseLabelRow = (
  p: PhonePause,
  spokenEnds: string[],
  labels: Record<string, string> | null,
  given: Map<number, string>,
  noLabels: string | null
) => {
  const subject = {
    n: p.n,
    kind: p.kind,
    before: p.before,
    after: p.after,
    edge0_ms: p.edge0_ms,
    edge1_ms: p.edge1_ms,
    length_ms: p.length_ms,
    end_punct: p.before !== null && p.before < spokenEnds.length ? spokenEnds[p.before] : null,
  };
  if (p.kind !== 'pause') {
    return { point: 'pause_label', subject, picked: null, candidates: [], note: `not_inner: ${p.kind}` };
  }
  if (labels === null) {
    return { point: 'pause_label', subject, picked: null, candidates: [], note: `punctuation_rules: ${noLabels ?? 'no label call'}` };
  }
  const label = labels[String(p.n)];
  const said = given.get(p.n);
  const candidate: Candidate =
    said === undefined
      ? { id: DEFAULT_LABEL, ok: true, reason: 'model_missing' }
      : LABELS.includes(said)
        ? { id: said, ok: true }
        : { id: DEFAULT_LABEL, ok: true, reason: 'not_a_label', detail: { given: said } };
  return { point: 'pause_label', subject, picked: label ?? null, candidates: [candidate] };
};

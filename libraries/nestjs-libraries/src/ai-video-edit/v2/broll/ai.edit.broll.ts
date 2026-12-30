// AI edit flow v2 (TS2-10, guide Steps 13-14): the B-roll call's input and answer, and the Pexels pick. Ported from the sim (`broll.py`:
// sentence_spans, chunks, broll_max, fact_line, window_for, parse_answer, best_file, pexels_pick, pick_for_choice). All times are OUTPUT ms (the trimmed
// words). Nothing here decodes, cuts or downloads a video: the phone does (Step 14, `cut_broll`); the server only chooses.
import { PexelsError, PexelsFile, PexelsVideo } from '@gitroom/nestjs-libraries/ai-video-edit/assets/pexels.client';
import {
  BROLL_END_GUARD_S,
  BROLL_MAX_S,
  BROLL_MIN_S,
  BROLL_START_GUARD_S,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/layout/ai.edit.layout.constants';
import { Layout } from '@gitroom/nestjs-libraries/ai-video-edit/v2/layout/ai.edit.layout';
import { AnswerError, answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { formatFixed, formatG, pyRound, reprFloat, reprStr } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import {
  LEAD_S,
  LONG_MS,
  PAUSE_MS,
  PY_SPACE,
  SENTENCE_END,
  SHORT_PAUSE_MS,
  SubtitleWord,
  findAnchor,
  transcript,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.transcript';
import { brollPrompt } from '@gitroom/nestjs-libraries/ai-video-edit/v2/broll/ai.edit.broll.prompts';
import { brollPromptExp } from '@gitroom/nestjs-libraries/ai-video-edit/v2/broll/ai.edit.broll.prompts.exp';
import { Candidate, CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';

// sim: broll.py constants.
export const CHUNK_MIN_MS = 8000; // a chunk's length (it ends at a sentence end) ...
export const CHUNK_MAX_MS = 12000;
export const TAIL_MIN_MS = 5000; // a last chunk shorter than CHUNK_MIN_MS is kept only from this length (else merged or dropped)
export const MIDDLE_MIN_MS = 6000; // less middle than this: no chunks, no call
export const NEEDS_BELOW = 5.0; // a chunk whose average score is below this needs B-roll
export const SIGNALS = ['repetition', 'abstract', 'emotion', 'novelty', 'pace'] as const;
export const CUT_PAD_MS = 300; // the cut is this much longer than the item (handles for the fade)
export const OUT_W = 1080;
export const OUT_H = 1920;

// Python `str.strip()` (its whitespace is not JS's: see PY_SPACE).
const pyStrip = (text: string): string => text.replace(new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g'), '');

// Python `str(x)` of a value read from the model's JSON, where `x or ""` was already applied (falsy = ""): the text the sim stores.
const textOf = (value: unknown): string => {
  if (value === null || value === undefined || value === '' || value === 0 || value === false) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : reprFloat(value);
  }
  return value === true ? 'True' : JSON.stringify(value);
};

// Python `repr(x)` of a value read from the model's JSON (for the reason a choice was rejected).
const reprOf = (value: unknown): string => {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'string') return reprStr(value);
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : reprFloat(value);
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return JSON.stringify(value);
};

// sim: broll.py:sentence_spans. [first, last] word indexes of the transcript's lines s1, s2, ... split exactly as `transcript` splits them.
export const sentenceSpans = (words: SubtitleWord[]): Array<[number, number]> => {
  const out: Array<[number, number]> = [];
  let first = 0;
  words.forEach((w, k) => {
    const nxt = k + 1 < words.length ? words[k + 1] : null;
    const gap = nxt ? nxt.startMs - w.endMs : 0;
    const longLine = w.endMs - words[first].startMs > LONG_MS && gap >= SHORT_PAUSE_MS;
    if (nxt === null || SENTENCE_END.some((end) => w.text.endsWith(end)) || gap >= PAUSE_MS || longLine) {
      out.push([first, k]);
      first = k + 1;
    }
  });
  return out;
};

// An allowed chunk, the model's scores once they are read, and the fact line the prompt shows.
export interface BrollChunk {
  id: string;
  start_ms: number;
  end_ms: number;
  first: number;
  last: number;
  facts?: string;
}
export interface ScoredChunk extends BrollChunk {
  scores: { [signal: string]: number };
  score: number | null;
  needs_broll: boolean;
}

// sim: broll.py:chunks. Consecutive whole sentences inside the middle (from the hook's end to the payoff's start), 8-12 s each, each ending at a
// sentence end. A middle under MIDDLE_MIN_MS: none. When `excludedMs` is provided, candidate chunks overlapping any half-open [start_ms, end_ms)
// excluded window (e.g. `html_animation`) are omitted; omitted/empty leaves output unchanged.
export const chunks = (
  words: SubtitleWord[],
  durMs: number,
  excludedMs?: ReadonlyArray<readonly [number, number]>
): BrollChunk[] => {
  const lo = Math.trunc(BROLL_START_GUARD_S * 1000);
  const hi = durMs - Math.trunc(BROLL_END_GUARD_S * 1000);
  if (hi - lo < MIDDLE_MIN_MS) {
    return [];
  }
  type Sentence = [number, number, number, number];
  const sents = sentenceSpans(words)
    .map(([a, b]): Sentence => [words[a].startMs, words[b].endMs, a, b])
    .filter((s) => s[0] >= lo && s[1] <= hi);
  const groups: Sentence[][] = [];
  let cur: Sentence[] = [];
  for (const s of sents) {
    // this sentence would make the chunk too long: close the chunk before it
    if (cur.length && s[1] - cur[0][0] > CHUNK_MAX_MS) {
      groups.push(cur);
      cur = [];
    }
    cur.push(s);
    if (cur[cur.length - 1][1] - cur[0][0] >= CHUNK_MIN_MS) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) {
    // the rest of the middle: join the last chunk when it still fits, else keep it only when long enough
    const span = cur[cur.length - 1][1] - cur[0][0];
    if (groups.length && cur[cur.length - 1][1] - groups[groups.length - 1][0][0] <= CHUNK_MAX_MS) {
      groups[groups.length - 1] = [...groups[groups.length - 1], ...cur];
    } else if (span >= TAIL_MIN_MS) {
      groups.push(cur);
    }
  }
  const built = groups.map((g, k) => ({
    id: `c${k + 1}`,
    start_ms: g[0][0],
    end_ms: g[g.length - 1][1],
    first: g[0][2],
    last: g[g.length - 1][3],
  }));
  if (!excludedMs?.length) {
    return built;
  }
  const active = excludedMs.filter(
    ([exStart, exEnd]) => Number.isFinite(exStart) && Number.isFinite(exEnd) && exStart < exEnd
  );
  if (!active.length) {
    return built;
  }
  return built.filter((c) => !active.some(([exStart, exEnd]) => c.start_ms < exEnd && exStart < c.end_ms));
};

// sim: broll.py:broll_max. The most clips: 2 per minute, rounded half up, at least 1 (owner 2026-12-15; was 1 up to a minute, then
// 1.5 a minute). The clip length (BROLL_MIN_S..BROLL_MAX_S) and the spacing rules are unchanged.
export const brollMax = (outputS: number): number => Math.max(1, Math.trunc((2 * outputS) / 60 + 0.5));

// sim: broll.py:fact_line. One short fact line for a chunk, from the event log (trimmed): slide changes, seconds of drawing, the board.
export const factLine = (lay: Pick<Layout, 'slideTs' | 'drawings' | 'boards'>, aMs: number, bMs: number): string => {
  const slides = lay.slideTs.filter((t) => aMs <= t && t < bMs).length;
  const spans = lay.drawings
    .filter(([a, b]) => a < bMs && aMs < b)
    .map(([a, b]): [number, number] => [Math.max(a, aMs), Math.min(b, bMs)])
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let drawing = 0;
  let last = aMs;
  // the union of the drawings, so a stroke on the board counts once
  for (const [from, to] of spans) {
    const a = Math.max(from, last);
    if (to > a) {
      drawing += to - a;
      last = to;
    }
  }
  const board = lay.boards.some(([a, b]) => a < bMs && aMs < b);
  return `slides changed ${slides}x, drawing ${formatFixed(drawing / 1000, 1)} s, board shown ${board ? 'yes' : 'no'}`;
};

// sim: broll.py:window_for. The b-roll window [start_ms, end_ms] for the word at `idx`: LEAD_S before the word to the end of its sentence, held to
// BROLL_MIN_S..BROLL_MAX_S.
export const windowFor = (idx: number, words: SubtitleWord[], spans: Array<[number, number]>): [number, number] => {
  const start = pyRound(words[idx].startMs - LEAD_S * 1000);
  const last = spans.find(([a, b]) => a <= idx && idx <= b)?.[1] ?? idx;
  const length = Math.max(Math.trunc(BROLL_MIN_S * 1000), Math.min(Math.trunc(BROLL_MAX_S * 1000), words[last].endMs - start));
  return [start, start + length];
};

// sim: broll.py:prompt, with `transcript_block` = the trimmed words' transcript. `chunkRows` need their `facts`.
// `expMediaPrompt` (default false): temporary opt-in to `ai.edit.broll.prompts.exp.ts` (AI_EDIT_EXP_MEDIA_PROMPT=1).
export const buildBrollPrompt = (words: SubtitleWord[], chunkRows: BrollChunk[], maxN: number, expMediaPrompt = false): string =>
  (expMediaPrompt ? brollPromptExp : brollPrompt)(
    transcript(words),
    chunkRows.map((c) => `${c.id} [${formatG(c.start_ms / 1000)}-${formatG(c.end_ms / 1000)} s]: ${c.facts}`).join('\n'),
    maxN
  );

// One clip the model chose (sim: parse_answer's choice).
export interface BrollChoice {
  chunk: string;
  score: number;
  anchor: string;
  anchor_idx: number;
  anchor_word: string;
  anchor_ms: number;
  signal: string;
  why: string;
  show: string;
  show_backup: string;
  start_ms: number;
  end_ms: number;
}
export interface BrollRejected {
  chunk: unknown;
  why: string;
}

// sim: broll.py:parse_answer. The model's answer checked against the chunks: the scored chunk rows, the choices and the rejected ones. Scores are
// 1-10, the chunk score is their average (code), `needs_broll` is score < NEEDS_BELOW. A choice must name a known chunk that needs B-roll, a unique
// chunk, an anchor that is a word of that chunk, a why and a show; at most `maxN` are kept, the lowest scores first. An answer with no JSON, or
// without a list, has none (the sim does not ask again).
export const parseBroll = (
  text: string,
  chunkRows: BrollChunk[],
  words: SubtitleWord[],
  spans: Array<[number, number]>,
  maxN: number,
  options?: { allowAboveThreshold?: boolean }
): { chunks: ScoredChunk[]; choices: BrollChoice[]; rejected: BrollRejected[] } => {
  const allowAboveThreshold = options?.allowAboveThreshold === true;
  const listOf = (key: string): unknown[] => {
    try {
      const value = answerJson(text, key);
      return Array.isArray(value) ? value : [];
    } catch (err) {
      if (err instanceof AnswerError) {
        return [];
      }
      throw err;
    }
  };
  const scored = listOf('chunks');
  const raw = listOf('choices');
  const byId = new Map<string, ScoredChunk>(chunkRows.map((c) => [c.id, { ...c, scores: {}, score: null, needs_broll: false }]));
  const isObject = (r: unknown): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r);
  for (const r of scored) {
    const c = isObject(r) && typeof r.id === 'string' ? byId.get(r.id) : undefined;
    if (!c || !isObject(r)) {
      continue;
    }
    const vals = SIGNALS.map((k) => r[k]);
    if (vals.every((v) => typeof v === 'number')) {
      c.scores = Object.fromEntries(SIGNALS.map((k, i) => [k, Math.max(1.0, Math.min(10.0, vals[i] as number))]));
      c.score = pyRound(SIGNALS.reduce((sum, k) => sum + c.scores[k], 0) / SIGNALS.length, 2);
      c.needs_broll = c.score < NEEDS_BELOW;
    }
  }
  const choices: BrollChoice[] = [];
  const rejected: BrollRejected[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!isObject(r)) {
      continue;
    }
    const cid = r.chunk;
    const c = typeof cid === 'string' ? byId.get(cid) : undefined;
    let whyNot: string | null = null;
    if (!c) {
      whyNot = 'not a chunk';
    } else if (c.score === null) {
      whyNot = 'the chunk has no complete scores';
    } else if (!allowAboveThreshold && !c.needs_broll) {
      whyNot = `its score ${formatG(c.score)} is not below ${formatG(NEEDS_BELOW)}`;
    } else if (seen.has(cid as string)) {
      whyNot = 'a second clip for the same chunk';
    } else if (!pyStrip(textOf(r.why)) || !pyStrip(textOf(r.show))) {
      whyNot = 'no why or no show';
    }
    let idx: number | null = null;
    if (whyNot === null) {
      idx = findAnchor(textOf(r.anchor), c!.start_ms / 1000, words);
      if (idx === null || !(c!.first <= idx && idx <= c!.last)) {
        whyNot = `the anchor ${reprOf(r.anchor)} is not a word of the chunk`;
      }
    }
    if (whyNot !== null) {
      rejected.push({ chunk: cid ?? null, why: whyNot });
      continue;
    }
    seen.add(cid as string);
    let signal = pyStrip(textOf(r.signal)).toLowerCase();
    if (!(SIGNALS as readonly string[]).includes(signal)) {
      // the signal that dropped most: the first lowest score
      signal = SIGNALS.reduce((low, k) => (c!.scores[k] < c!.scores[low] ? k : low), SIGNALS[0]) as string;
    }
    const [a, b] = windowFor(idx!, words, spans);
    choices.push({
      chunk: cid as string,
      score: c!.score as number,
      anchor: pyStrip(textOf(r.anchor)),
      anchor_idx: idx!,
      anchor_word: words[idx!].text,
      anchor_ms: words[idx!].startMs,
      signal,
      why: pyStrip(textOf(r.why)),
      show: pyStrip(textOf(r.show)),
      show_backup: pyStrip(textOf(r.show_backup)),
      start_ms: a,
      end_ms: b,
    });
  }
  choices.sort((x, y) => x.score - y.score || x.start_ms - y.start_ms);
  for (const extra of choices.slice(maxN)) {
    rejected.push({ chunk: extra.chunk, why: `more than the maximum ${maxN}` });
  }
  return { chunks: [...byId.values()], choices: choices.slice(0, maxN), rejected };
};

// sim: broll.py:best_file. The highest mp4 file variant of a Pexels video with height <= OUT_H, usable only when it is OUT_W x OUT_H (height >= 1920
// and width >= 1080); else null. Of two equal files the first stays.
export const bestFile = (video: PexelsVideo): PexelsFile | null => {
  const files = (video.video_files ?? []).filter((f) => f.file_type === 'video/mp4' && f.link && (f.height || 0) <= OUT_H && f.width);
  if (!files.length) {
    return null;
  }
  const best = files.reduce((top, f) => ((f.height || 0) > (top.height || 0) || ((f.height || 0) === (top.height || 0) && f.width! > top.width!) ? f : top));
  return (best.height || 0) >= OUT_H && best.width! >= OUT_W ? best : null;
};

// What the phone is told to download and cut (guide S6 item 4), and what the plan keeps of the Pexels video (sim: a pick).
export interface PexelsPick {
  id: number;
  url: string;
  link: string;
  width: number;
  height: number;
  duration: number;
  query: string;
  which?: 'primary' | 'backup';
}

// The words of a number in the sim's notes (a Pexels id is an int).
const idText = (id: unknown) => (id === undefined || id === null ? 'None' : String(id));

// sim: broll.py:pexels_pick. [pick or null, log lines]. Walk the results in order; skip the wrong orientation, a video below 1080x1920, an id already
// used in this video, and one with no 1080x1920 mp4 file; prefer a duration of needS + 1 or more (else the first valid one). First match wins: no
// model pick. A failed search is no pick (the sim's RuntimeError). `candidates` (diagnosis trace, TSD-05): one `broll_pick` row with every result looked
// at and why it is out (`subject` names the chunk and the show it was searched for); it changes nothing.
export const pexelsPick = async (
  query: string,
  needS: number,
  used: ReadonlySet<number>,
  search: (query: string) => Promise<PexelsVideo[]>,
  candidates?: CandidatesLog,
  subject: Record<string, unknown> = {}
): Promise<{ pick: PexelsPick | null; log: string[] }> => {
  let videos: PexelsVideo[];
  try {
    videos = await search(query);
  } catch (err) {
    if (err instanceof PexelsError) {
      candidates?.add(() => ({ point: 'broll_pick', subject: { ...subject, query, need_s: needS }, picked: null, candidates: [], note: `search_failed: ${err.message}` }));
      return { pick: null, log: [`search ${reprStr(query)}: ${err.message}`] };
    }
    throw err;
  }
  const log: string[] = [];
  const valid: Array<[PexelsVideo, PexelsFile]> = [];
  // the reason each result is out (TSD-05), by its place in the results; the ones that pass are ranked below
  const out = new Map<number, string>();
  videos.forEach((v, k) => {
    const w = v.width || 0;
    const h = v.height || 0;
    if (h <= w) {
      log.push(`  skip ${idText(v.id)}: not portrait`);
      out.set(k, 'not_portrait');
    } else if (w < OUT_W || h < OUT_H) {
      log.push(`  skip ${idText(v.id)}: ${w}x${h} is below ${OUT_W}x${OUT_H}`);
      out.set(k, 'too_small');
    } else if (used.has(v.id as number)) {
      log.push(`  skip ${idText(v.id)}: already used in this video`);
      out.set(k, 'already_used');
    } else {
      const f = bestFile(v);
      if (f === null) {
        log.push(`  skip ${idText(v.id)}: no ${OUT_W}x${OUT_H} mp4 file`);
        out.set(k, 'no_mp4_at_size');
      } else {
        valid.push([v, f]);
      }
    }
  });
  const long = valid.filter(([v]) => (v.duration || 0) >= needS + 1);
  const pool = long.length ? long : valid;
  candidates?.add(() => {
    const fileOf = new Map(valid.map(([vv, ff]) => [vv, ff]));
    const won = pool.length ? pool[0][0] : null;
    return {
      point: 'broll_pick',
      subject: { ...subject, query, need_s: needS, results: videos.length, long_enough: long.length },
      picked: won ? idText(won.id) : null,
      candidates: videos.map((vv, k): Candidate => {
        const detail = { w: vv.width || 0, h: vv.height || 0, duration_s: vv.duration || 0 };
        const reason = out.get(k);
        if (reason) {
          return { id: idText(vv.id), ok: false, reason, detail };
        }
        const ff = fileOf.get(vv)!;
        const file = { w: ff.width, h: ff.height };
        // first match wins (no score): one that passed loses by being shorter than the window + 1 s while a long one exists, or by coming later
        return vv === won
          ? { id: idText(vv.id), ok: true, detail: { ...detail, file } }
          : { id: idText(vv.id), ok: true, reason: long.length && !long.some(([lv]) => lv === vv) ? 'shorter_than_window' : 'later_result', detail: { ...detail, file } };
      }),
      ...(won ? {} : { note: 'none_usable' }),
    };
  });
  if (!pool.length) {
    return { pick: null, log: [`search ${reprStr(query)}: ${videos.length} results, none usable`, ...log] };
  }
  const [v, f] = pool[0];
  const pick: PexelsPick = { id: v.id as number, url: v.url ?? '', link: f.link as string, width: f.width as number, height: f.height as number, duration: v.duration || 0, query };
  return { pick, log: [`search ${reprStr(query)}: ${videos.length} results, took ${pick.id} (${pick.width}x${pick.height}, ${pick.duration} s)`, ...log] };
};

// sim: broll.py:pick_for_choice. The clip for one choice: `show`, then `show_backup`; none usable -> null and the choice is skipped (no generic search).
// `candidates` (diagnosis trace, TSD-05): a `broll_pick` row per query searched.
export const pickForChoice = async (
  choice: Pick<BrollChoice, 'show' | 'start_ms' | 'end_ms'> & { show_backup?: string | null; chunk?: string },
  used: ReadonlySet<number>,
  search: (query: string) => Promise<PexelsVideo[]>,
  candidates?: CandidatesLog
): Promise<{ pick: PexelsPick | null; log: string[] }> => {
  const need = (choice.end_ms - choice.start_ms) / 1000;
  const log: string[] = [];
  for (const [which, query] of [
    ['primary', choice.show],
    ['backup', choice.show_backup || ''],
  ] as const) {
    if (!pyStrip(query)) {
      continue;
    }
    const found = await pexelsPick(query, need, used, search, candidates, { chunk: choice.chunk ?? null, show: choice.show, which });
    log.push(...found.log);
    if (found.pick) {
      return { pick: { ...found.pick, which }, log };
    }
  }
  return { pick: null, log: [...log, 'no usable Pexels clip for the show or the backup: skipped'] };
};

// The `cut_broll` task's item for one picked clip (guide S6 item 4): the phone downloads `link`, probes it and cuts `cut_ms` of it (Step 14).
export interface CutBrollItem {
  chunk: string;
  n: number;
  asset_id: string;
  pexels_id: number;
  link: string;
  width: number;
  height: number;
  pexels_duration_s: number;
  cut_ms: number;
}

// sim: broll.py:run. The nth clip's item (n counts the clips that were cut, so a failed one leaves no gap) for the choice and its pick; the cut is
// the window plus the handles.
export const cutBrollItem = (choice: Pick<BrollChoice, 'chunk' | 'start_ms' | 'end_ms'>, pick: PexelsPick, n: number): CutBrollItem => ({
  chunk: choice.chunk,
  n,
  asset_id: `broll_${n}`,
  pexels_id: pick.id,
  link: pick.link,
  width: pick.width,
  height: pick.height,
  pexels_duration_s: pick.duration,
  cut_ms: choice.end_ms - choice.start_ms + CUT_PAD_MS,
});

// ---- the state kept with the job (the `plan_broll` row): the model's choices and, one round trip per choice (Q11 a), what the phone cut ----

// What the phone did with one clip (guide S6 item 4): `cut` and `cut_ms` when it worked, `why` (a short code) when not.
export interface PhoneClip {
  chunk: string;
  asset_id?: string;
  ok: boolean;
  why?: string;
  cut?: { start: number; take: number; speed: number; loop: boolean };
  cut_ms?: number;
}

// A clip the phone cut: the sim's `clips[chunk]` of broll.json (without `file`: the phone keeps the file). The plan reads `pexels` (the link and the
// query), `cut_ms` and `asset_id`.
export interface BrollClip {
  n: number;
  asset_id: string;
  pexels: PexelsPick;
  cut: { start: number; take: number; speed: number; loop: boolean };
  cut_ms: number;
}

// A choice that got no clip (sim: broll.json `skipped`).
export interface BrollSkip {
  chunk: string;
  show: string;
  why: string;
}

// The clip the phone is cutting now: its choice, the pick and the item it was told.
export interface BrollPending {
  chunk: string;
  show: string;
  pick: PexelsPick;
  item: CutBrollItem;
}

// sim: broll.json. `used` is the Pexels ids already cut in this video (Q11: added only when the cut was ok); `next` the index of the next choice to
// pick; `answered` the task ids whose result is already settled (a repeat of a step settles nothing twice). TS2-14 reads `choices`, `chunks`,
// `clips` and `skipped`.
export interface BrollState {
  output_ms: number;
  max: number;
  chunks: ScoredChunk[];
  choices: BrollChoice[];
  rejected: BrollRejected[];
  clips: { [chunk: string]: BrollClip };
  skipped: BrollSkip[];
  log: string[];
  used: number[];
  next: number;
  pending: BrollPending | null;
  answered: string[];
}

// A state with no choice yet (no chunks, a failed or refused call, B-roll off).
export const newBrollState = (outputMs: number): BrollState => ({
  output_ms: outputMs,
  max: brollMax(outputMs / 1000),
  chunks: [],
  choices: [],
  rejected: [],
  clips: {},
  skipped: [],
  log: [],
  used: [],
  next: 0,
  pending: null,
  answered: [],
});

// The state of the stored row's answer; null when the row is not there yet.
export const brollStateOf = (stored: unknown): BrollState | null => {
  const d = stored as BrollState | null | undefined;
  return d && typeof d === 'object' && Array.isArray(d.choices) && Array.isArray(d.used) && d.clips ? d : null;
};

// sim: broll.py:run, the cut's end. The phone's answer for the clip being cut: a clip that was cut is kept and its Pexels id is used from now on (Q11 a);
// anything else (a clip not cut, no answer for it) leaves the choice without a clip and the id free. The task is settled once. `candidates` (diagnosis
// trace, TSD-05): a `broll_settle` row (what the phone answered and whether the clip was kept) and a `broll_skipped` row for a choice left without a clip.
export const settleClip = (state: BrollState, taskId: string, clips: PhoneClip[] | null | undefined, candidates?: CandidatesLog): void => {
  const pending = state.pending;
  if (!pending || state.answered.includes(taskId)) {
    candidates?.add(() => ({
      point: 'broll_settle',
      subject: { task_id: taskId, chunk: pending?.chunk ?? null },
      picked: null,
      candidates: [],
      note: pending ? 'already_settled' : 'nothing_pending',
    }));
    return;
  }
  const got = (clips ?? []).find((c) => c.chunk === pending.chunk);
  if (got?.ok && got.cut) {
    state.clips[pending.chunk] = { n: pending.item.n, asset_id: pending.item.asset_id, pexels: pending.pick, cut: got.cut, cut_ms: got.cut_ms ?? pending.item.cut_ms };
    state.used.push(pending.pick.id);
  } else {
    const why = got?.why || 'the phone did not cut the clip';
    state.skipped.push({ chunk: pending.chunk, show: pending.show, why });
    state.log.push(`  skipped: ${why}`);
  }
  candidates?.add(() => {
    const kept = !!(got?.ok && got.cut);
    // the phone's own code when it sent one; else what was missing
    const reason = kept ? undefined : !got ? 'no_answer_for_chunk' : got.ok ? 'no_cut_given' : got.why ? `phone:${got.why}` : 'phone_not_cut';
    return {
      point: 'broll_settle',
      subject: { task_id: taskId, chunk: pending.chunk, show: pending.show, asset_id: pending.item.asset_id },
      picked: kept ? String(pending.pick.id) : null,
      candidates: [
        {
          id: String(pending.pick.id),
          ok: kept,
          ...(reason ? { reason } : {}),
          detail: { answered: !!got, phone_ok: got?.ok ?? null, cut: got?.cut ?? null, cut_ms: got?.cut_ms ?? null, asked_cut_ms: pending.item.cut_ms },
        },
      ],
    };
  });
  if (!(got?.ok && got.cut)) {
    candidates?.add(() => ({ point: 'broll_skipped', subject: { chunk: pending.chunk, show: pending.show }, picked: null, candidates: [], note: state.skipped[state.skipped.length - 1].why }));
  }
  state.answered.push(taskId);
  state.pending = null;
};

// sim: broll.py:run, per choice. Picks the clip of the next choice that has one (a choice with none is skipped and logged, the edit goes on) and
// answers the item the phone is told to cut; null when no choice is left. `search` is the Pexels search. `candidates` (diagnosis trace, TSD-05): the
// `broll_pick` rows of every search and a `broll_skipped` row for a choice with no usable clip.
export const pickNext = async (state: BrollState, search: (query: string) => Promise<PexelsVideo[]>, candidates?: CandidatesLog): Promise<CutBrollItem | null> => {
  while (state.next < state.choices.length) {
    const choice = state.choices[state.next];
    state.next += 1;
    const { pick, log } = await pickForChoice(choice, new Set(state.used), search, candidates);
    state.log.push(`${choice.chunk} ${reprStr(choice.show)}:`, ...log.map((line) => `  ${line}`));
    if (!pick) {
      state.skipped.push({ chunk: choice.chunk, show: choice.show, why: 'no usable Pexels clip (show and backup)' });
      candidates?.add(() => ({ point: 'broll_skipped', subject: { chunk: choice.chunk, show: choice.show }, picked: null, candidates: [], note: state.skipped[state.skipped.length - 1].why }));
      continue;
    }
    // the clips cut so far number the next one, so a clip that failed leaves no gap
    const item = cutBrollItem(choice, pick, Object.keys(state.clips).length + 1);
    state.pending = { chunk: choice.chunk, show: choice.show, pick, item };
    return item;
  }
  return null;
};

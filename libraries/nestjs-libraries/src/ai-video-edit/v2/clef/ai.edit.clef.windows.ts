// AI edit flow v2 (TS2-05, guide Step 1, S10, S12, V4): the Clef K2 window clips and the questions put to them, ported from the sim
// (`clef_profile.py`: windows, window_state, questions_for; `clef.py`: ask, ask_many, _note_failure, FAIL_LIMIT). The phone cuts the
// clips (Q3); the server asks Clef about each one and keeps the answers. Nothing here reads a clip's picture or sound.
import { createHash } from 'crypto';
import { ClefClipAnswers, ClefClipQuestions } from '../../clef.omni.client';
import { CLEF_BANK } from '../data/clef.bank';
import { formatFixed, jsonDumps, pyRound } from '../py/format';

// sim: clef_profile.py: the window, its step, and the shortest video that gets a profile (seconds).
const WIN_S = 10;
const HOP_S = 5;
const MIN_VIDEO_S = 6;

// sim: clef_profile.py: what Clef is told when nobody is heard, or when the video has no transcript.
export const STATE_NO_WORDS = 'A clip from a talk video.';
export const STATE_VIDEO = 'A clip from a video.';

// sim: clef.py:FAIL_LIMIT: this many failed calls in a row switch Clef off for the job; and ask_many's pool (6 in parallel).
export const CLEF_FAIL_LIMIT = 3;
export const CLEF_PARALLEL = 6;

// One window in SOURCE seconds: [t0, t1].
export type ClefWindow = [number, number];

// sim: clef_profile.py:windows: 10 s every 5 s (the last ending at the end of the video, when its start is 1 s or more after the
// previous one), a video under 10 s one window, under 6 s none (a clip that short tells Clef nothing). The phone makes the same
// windows (guide S7 step 1); the server only needs the function to check theirs.
export const clefWindows = (dur: number): ClefWindow[] => {
  if (dur < MIN_VIDEO_S) {
    return [];
  }
  if (dur < WIN_S) {
    return [[0, pyRound(dur, 3)]];
  }
  const ws: ClefWindow[] = [];
  for (let s = 0; s + WIN_S <= dur + 1e-9; s += HOP_S) {
    ws.push([s, s + WIN_S]);
  }
  const last: ClefWindow = [Math.max(0, dur - WIN_S), dur];
  if (last[0] - ws[ws.length - 1][0] >= 1.0) {
    ws.push([pyRound(last[0], 3), pyRound(last[1], 3)]);
  }
  return ws;
};

// A word of the SOURCE transcript as the window state reads it (the phone's subtitle-file shape; a word without `type` is a word).
export interface ClefWord {
  text: string;
  startMs: number;
  type?: string;
}

// What Clef is told about a window (the model's `state`): a text, or the window's transcript lines.
export type ClefState = string | { transcript_with_times_in_clip: string[] };

// sim: clef_profile.py:window_state: the SOURCE words of type word that start inside the window as "<t - t0, 1 decimal>s <word>", or a
// plain sentence when nobody is heard (or there is no transcript).
export const windowState = (words: ClefWord[] | null, t0: number, t1: number): ClefState => {
  if (words === null) {
    return STATE_VIDEO;
  }
  const lines = words
    .filter((w) => (w.type ?? 'word') === 'word' && t0 * 1000 <= w.startMs && w.startMs < t1 * 1000)
    .map((w) => `${formatFixed(w.startMs / 1000 - t0, 1)}s ${w.text}`);
  return lines.length ? { transcript_with_times_in_clip: lines } : STATE_NO_WORDS;
};

// sim: clef_profile.py:questions_for("window"): every window-stage question of the bank (25), in one call per window.
export const clefWindowQuestions = (): ClefClipQuestions =>
  Object.fromEntries(
    CLEF_BANK.questions.map((q) => [
      q.id,
      { type: q.type, instructions: q.instructions, ...(q.criteria ? { criteria: q.criteria } : {}) },
    ])
  );

// One call of the window pass: what Clef is told and the clip, read when the call starts (a clip that cannot be read is a window
// without an answer, not a failure of Clef).
export interface ClefWindowJob {
  state: ClefState;
  video: () => Promise<Buffer>;
}

// The call itself: the clip, the state and the questions in; the valid answers and the tokens the call read out, or null when
// it failed (`ClefOmniClient.askClip`).
export type ClefAsk = (
  video: Buffer,
  state: ClefState,
  questions: ClefClipQuestions
) => Promise<{ answers: ClefClipAnswers; inputTokens: number } | null>;

// What the window pass did, for the trace (no clip, no state, no answer in it).
export interface ClefRunStats {
  calls: number;
  cacheHits: number;
  failures: number;
  inputTokens: number;
  // Clef was switched off by CLEF_FAIL_LIMIT failed calls in a row
  off: boolean;
}

// sim: clef.py:ask's cache key: sha256 of the clip's bytes, the state and the questions (sorted keys, Python's json.dumps).
const cacheKey = (video: Buffer, state: ClefState, questions: ClefClipQuestions) =>
  createHash('sha256')
    .update('videos')
    .update(video)
    .update(jsonDumps(state, { sortKeys: true }))
    .update(jsonDumps(questions, { sortKeys: true }))
    .digest('hex');

// sim: clef.py:ask + ask_many: the answers of every window in job order (null where there is none). Six calls at a time; a per-job
// cache keyed by the clip, the state and the questions (S12); a call that gave no valid answer is a failure, CLEF_FAIL_LIMIT in a
// row switch Clef off, and a job that starts after that is not asked (null). A job that throws (a clip that cannot be read) is null
// and not counted. `parallel` is the sim's pool size (a spec sets 1 to get the jobs one after another).
export const askWindows = async (
  jobs: ClefWindowJob[],
  ask: ClefAsk,
  questions: ClefClipQuestions = clefWindowQuestions(),
  parallel = CLEF_PARALLEL
): Promise<{ answers: (ClefClipAnswers | null)[]; stats: ClefRunStats }> => {
  const stats: ClefRunStats = { calls: 0, cacheHits: 0, failures: 0, inputTokens: 0, off: false };
  const cache = new Map<string, ClefClipAnswers>();
  let fails = 0;

  const one = async (job: ClefWindowJob): Promise<ClefClipAnswers | null> => {
    try {
      if (stats.off) {
        return null;
      }
      const video = await job.video();
      const key = cacheKey(video, job.state, questions);
      const hit = cache.get(key);
      if (hit) {
        stats.cacheHits++;
        return hit;
      }
      const result = await ask(video, job.state, questions);
      stats.calls++;
      if (!result) {
        stats.failures++;
        fails++;
        if (fails >= CLEF_FAIL_LIMIT) {
          stats.off = true;
        }
        return null;
      }
      stats.inputTokens += result.inputTokens;
      fails = 0;
      cache.set(key, result.answers);
      return result.answers;
    } catch {
      return null;
    }
  };

  const answers: (ClefClipAnswers | null)[] = jobs.map(() => null);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const at = next++;
      answers[at] = await one(jobs[at]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
  return { answers, stats };
};

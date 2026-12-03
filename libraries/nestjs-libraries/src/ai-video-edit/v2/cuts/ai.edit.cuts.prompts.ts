// AI edit flow v2 (TS2-06, guide Step 6, V2): the prompts of the cuts step, byte-identical to the sim's for the same input (one different
// byte can give another model answer). Pure: they only build text. The calls are in `AiVideoEditStagesService.pauseLabels`.
import { formatFixed } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';

// One pause the label call is asked about: its number, the spoken words around it (`before` indexes the spoken words), its edges in
// SRC ms and its length (sim: the candidate dicts of cuts.py:find_pauses).
export interface PauseCandidate {
  n: number;
  before: number;
  edge0: number;
  edge1: number;
  lengthMs: number;
}

// The tokens of the spoken words (sim: cuts.py word dicts, `text`, `startMs`, `endMs`).
export interface SpokenWord {
  text: string;
  startMs: number;
  endMs: number;
}

export const SENTENCE_END = ['.', '!', '?'];

// sim: cuts.py:context. The tokens within `spanMs` before and after a pause (at most `most` each side), joined by a space.
export const pauseContext = (words: SpokenWord[], e0: number, e1: number, spanMs = 3000, most = 12): [string, string] => {
  const pre = words
    .filter((w) => e0 - spanMs <= w.endMs && w.endMs <= e0 + 1 && w.startMs < e0)
    .slice(-most)
    .map((w) => w.text);
  const post = words
    .filter((w) => e1 - 1 <= w.startMs && w.startMs <= e1 + spanMs)
    .slice(0, most)
    .map((w) => w.text);
  return [pre.join(' '), post.join(' ')];
};

// sim: cuts.py:labels_prompt. `ends[i]` is the sentence-ending punctuation of spoken word i ('' when none); `slides` the slide change
// times in SRC ms.
export const labelsPrompt = (cands: PauseCandidate[], words: SpokenWord[], ends: string[], slides: number[]): string => {
  const lines = cands.map((c) => {
    const [pre, post] = pauseContext(words, c.edge0, c.edge1);
    const slide = slides.some((t) => c.edge0 - 200 <= t && t <= c.edge1 + 200);
    const e = ends[c.before];
    return (
      `${c.n} (${formatFixed(c.lengthMs / 1000, 1)} s): "${pre} ‖ ${post}" ` +
      `[question before: ${e === '?' ? 'yes' : 'no'}; sentence ends before: ` +
      `${SENTENCE_END.includes(e) ? 'yes' : 'no'}; slide change here: ${slide ? 'yes' : 'no'}]`
    );
  });
  return `You are a video editor's assistant who listens to the pauses in a short talk video.
Goal: the edit removes dead air so the talk stays tight, yet keeps every pause that does a job for the viewer.
Your answer decides how much of each pause stays.

Your job: for each marked pause (‖), name why the speaker paused, from the list. Judge from the words around it.

LABELS:
- word_search: hesitating mid-thought, looking for the next word
- sentence_end: a normal stop after a finished sentence
- topic_change: moving on to a new point or section
- emphasis: letting a strong line land, or building up to one
- question: after a question, giving the viewer a moment to think
- list_beat: a beat between the items of a list
- self_correction: stopping to restart or fix what was just said

PAUSES (number, length, words before ‖ words after, facts):
${lines.join('\n')}

OUTPUT: only this JSON, one entry per pause.
{"pauses": [{"n": <number>, "label": "<from LABELS>"}]}`;
};

// sim: cuts.py:warmup_prompt with `setting_up` False (K5 is not ported, guide Step 6): no FACT line.
export const warmupPrompt = (firstWords: string): string => `You are a video editor's assistant checking how a short talk video opens.
Goal: a video should start on its first real word. A warm-up before it ("okay so", "um so", "right, so") is
trimmed; a greeting ("hi everyone") or the start of the message stays.

Your job: say whether these opening words are only a warm-up.

OPENING WORDS (then a pause): "${firstWords}"

OUTPUT: only this JSON.
{"warmup": "yes" | "no"}`;

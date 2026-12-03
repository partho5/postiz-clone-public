// AI edit flow v2 (TS2-03): the replay harness (guide D6.13). "Same" means: the same prompt bytes for the same inputs, and the same
// code result for the same model answers. A sim run folder copied into `__fixtures__/<run>/` holds the answers the model gave;
// a spec feeds them to the production step and compares its result with the sim run's own files (plan.json, sounds.json, ...).
// Each later card copies the run files it names (cuts.json, decisions.json, ...) into the same folders and reads them with
// `ReplayRun.json` / `ReplayRun.text`. Never used outside specs.
import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

// The two proof runs (guide S4): the reference and the newest one.
export const REPLAY_RUNS = {
  reference: '20261202-225917-10-34-01-PM-2026-11-27-Face-haiku',
  newest: '20261202-231411-01-48-48-PM-2026-12-02-Face-haiku',
} as const;
export type ReplayRunName = keyof typeof REPLAY_RUNS;

// The file of a sim run folder that holds each model call's answer (sim: cuts.py:ask, run.py, run-all.py, broll.py, sound.py).
// `json: true` = the sim saved {prompt_sha, model, effort, tokens_in, tokens_out, seconds, prompt, answer}; otherwise the raw answer text.
export const REPLAY_ANSWER_FILES = {
  'pause-labels': { file: 'output-cut-labels.txt', json: true },
  'warm-up': { file: 'output-cut-warmup.txt', json: true },
  text: { file: 'output-textoverlay-haiku.txt', json: false },
  'effects-plain': { file: 'output-effects-haiku-plain.txt', json: false },
  'effects-clef': { file: 'output-effects-haiku-clef.txt', json: false },
  effects: { file: 'output-effects-haiku.txt', json: false }, // the merged answer the sim wrote after the two calls
  broll: { file: 'output-broll-haiku.txt', json: false },
  variation: { file: 'output-variation-haiku.txt', json: false },
  'sound-moments': { file: 'output-sound-moments.txt', json: false },
  'sound-music': { file: 'output-sound-music.txt', json: false },
} as const;
export type ReplayStage = keyof typeof REPLAY_ANSWER_FILES;

// sim: cuts.py:ask: sha256 of the prompt's UTF-8 bytes, first 16 hex characters.
export const promptHash = (prompt: string): string => createHash('sha256').update(prompt, 'utf8').digest('hex').slice(0, 16);

// The prompt a step built is not the one the sim saved with its answer.
export class ReplayPromptMismatch extends Error {
  constructor(stage: string, got: string, saved: string) {
    super(`replay ${stage}: the prompt hash ${got} is not the sim's ${saved}`);
  }
}

export const REPLAY_FIXTURES_DIR = join(__dirname, '__fixtures__');

export class ReplayRun {
  constructor(readonly name: string, private readonly dir: string) {}

  has(file: string): boolean {
    return existsSync(join(this.dir, file));
  }

  // A text file of the run folder (a fixture copied by a card), as the sim wrote it.
  text(file: string): string {
    const path = join(this.dir, file);
    if (!existsSync(path)) throw new Error(`replay ${this.name}: ${file} is not in the fixtures (copy it from the sim run folder)`);
    return readFileSync(path, 'utf8');
  }

  json<T = any>(file: string): T {
    return JSON.parse(this.text(file)) as T;
  }

  private saved(stage: ReplayStage): { prompt_sha: string; prompt: string; answer: string } {
    return this.json(REPLAY_ANSWER_FILES[stage].file);
  }

  // The saved model answer of a stage. For the stages the sim saved with their prompt (pause labels, warm-up) the prompt hash must
  // be the sim's, or it throws: the step built another prompt. The other stages have only the answer (their prompt is compared by
  // the card that builds it); `promptHash` is then not checked.
  replayAnswer(stage: ReplayStage, hash?: string): string {
    const { file, json } = REPLAY_ANSWER_FILES[stage];
    if (!json) return this.text(file).replace(/\n$/, '');
    const saved = this.saved(stage);
    if (hash !== undefined && hash !== saved.prompt_sha) throw new ReplayPromptMismatch(stage, hash, saved.prompt_sha);
    return saved.answer;
  }

  // The prompt the sim saved with its answer (pause labels, warm-up only), for a byte diff against the production prompt.
  savedPrompt(stage: 'pause-labels' | 'warm-up'): string {
    return this.saved(stage).prompt;
  }
}

// Loads a proof run (`'reference'`, `'newest'` or a folder name) from `__fixtures__/<run>/` (or from `root`).
export const loadReplayRun = (run: ReplayRunName | string, root: string = REPLAY_FIXTURES_DIR): ReplayRun => {
  const name = Object.prototype.hasOwnProperty.call(REPLAY_RUNS, run) ? REPLAY_RUNS[run as ReplayRunName] : run;
  const dir = join(root, name);
  if (!existsSync(dir)) throw new Error(`replay: no fixture folder ${name} under ${root}`);
  return new ReplayRun(name, dir);
};

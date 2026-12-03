// TS2-03: the replay loader reads both proof runs and returns the model answers the sim saved.
import {
  REPLAY_ANSWER_FILES,
  REPLAY_RUNS,
  ReplayPromptMismatch,
  ReplayStage,
  loadReplayRun,
  promptHash,
} from './ai.edit.replay';

const STAGES = Object.keys(REPLAY_ANSWER_FILES) as ReplayStage[];
const SAVED_STAGES = STAGES.filter((stage) => stage !== 'warm-up'); // the proof runs have no warm-up call

describe('replay: both proof runs load', () => {
  it.each(['reference', 'newest'] as const)('%s: every saved stage has an answer', (run) => {
    const replay = loadReplayRun(run);
    expect(replay.name).toBe(REPLAY_RUNS[run]);
    for (const stage of SAVED_STAGES) {
      expect(replay.replayAnswer(stage).length).toBeGreaterThan(0);
    }
  });

  it.each(['reference', 'newest'] as const)('%s: the JSON stages hold a JSON object', (run) => {
    const replay = loadReplayRun(run);
    for (const stage of SAVED_STAGES.filter((s) => s !== 'pause-labels')) {
      const match = /\{[\s\S]*\}/.exec(replay.replayAnswer(stage));
      expect(match).not.toBeNull();
      expect(() => JSON.parse(match![0])).not.toThrow();
    }
  });

  it('a run folder name loads the same run as its short name', () => {
    expect(loadReplayRun(REPLAY_RUNS.reference).replayAnswer('broll')).toBe(loadReplayRun('reference').replayAnswer('broll'));
  });

  it('an unknown run, a missing file and a missing stage fail loudly', () => {
    expect(() => loadReplayRun('no-such-run')).toThrow(/no fixture folder/);
    expect(() => loadReplayRun('newest').replayAnswer('warm-up')).toThrow(/not in the fixtures/);
    expect(() => loadReplayRun('newest').json('plan.json')).toThrow(/not in the fixtures/);
  });
});

describe('replay: stages the sim saved with their prompt', () => {
  it.each(['reference', 'newest'] as const)('%s: the saved prompt hashes to the saved sha (sim: cuts.py:ask)', (run) => {
    const replay = loadReplayRun(run);
    const saved = replay.json<{ prompt_sha: string }>('output-cut-labels.txt');
    expect(promptHash(replay.savedPrompt('pause-labels'))).toBe(saved.prompt_sha);
  });

  it('the answer comes back only for the sim prompt hash', () => {
    const replay = loadReplayRun('reference');
    const hash = promptHash(replay.savedPrompt('pause-labels'));
    expect(replay.replayAnswer('pause-labels', hash)).toContain('"pauses"');
    expect(() => replay.replayAnswer('pause-labels', '0000000000000000')).toThrow(ReplayPromptMismatch);
  });
});

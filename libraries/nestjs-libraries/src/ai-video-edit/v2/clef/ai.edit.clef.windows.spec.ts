// TS2-05: the Clef window clips and the pass over them against the sim: windows and window_state from the vectors printed by
// `to-build/golden/print_clef_data.py vectors` (clef_profile.py); the ask_many rules (6 in parallel, the per-job cache, 3 failures
// in a row switch Clef off) from clef.py.
import { readFileSync } from 'fs';
import { join } from 'path';
import { CLEF_BANK } from '../data/clef.bank';
import {
  CLEF_FAIL_LIMIT,
  CLEF_PARALLEL,
  ClefAsk,
  ClefWindowJob,
  STATE_NO_WORDS,
  askWindows,
  clefWindowQuestions,
  clefWindows,
  windowState,
} from './ai.edit.clef.windows';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'clef-vectors.json'), 'utf8'));

describe('clef windows: equal the sim (golden, clef_profile.py:windows)', () => {
  it.each(Object.keys(vectors.windows))('a video of %s s', (dur) => {
    expect(clefWindows(Number(dur))).toEqual(vectors.windows[dur]);
  });

  it('the sim selftest cases: the reference has 13 windows, 20 s has 3 with no duplicate last', () => {
    const w = clefWindows(67.700589);
    expect(w).toHaveLength(13);
    expect(w[w.length - 2]).toEqual([55, 65]);
    expect(w[w.length - 1][1]).toBeCloseTo(67.7006, 3);
    expect([22.881, 17.221, 8, 5].map((d) => clefWindows(d).length)).toEqual([4, 3, 1, 0]);
    expect(clefWindows(20)).toEqual([[0, 10], [5, 15], [10, 20]]);
  });
});

describe('clef windows: the window state equals the sim (golden, clef_profile.py:window_state)', () => {
  it.each(vectors.states.map((s: any, k: number) => [k, s]))('case %i', (_k, s: any) => {
    expect(windowState(s.words, s.t0, s.t1)).toEqual(s.state);
  });

  it('says what the sim says when nobody is heard', () => {
    expect(windowState([{ text: 'late', startMs: 11000 }], 0, 10)).toBe(STATE_NO_WORDS);
  });
});

describe('clef windows: the questions', () => {
  it('are the 25 window questions of the bank, in its order, in the shape the model takes', () => {
    const questions = clefWindowQuestions();
    expect(Object.keys(questions)).toEqual(CLEF_BANK.questions.map((q) => q.id));
    expect(Object.keys(questions)).toHaveLength(25);
    expect(questions.energy).toEqual({
      type: 'score',
      instructions: expect.any(String),
      criteria: ['flat, low', 'normal', 'lively', 'very high, intense'],
    });
    expect(questions.gesture).toEqual({ type: 'noul', instructions: 'The speaker uses visible hand gestures while talking.' });
  });
});

const jobsOf = (n: number): ClefWindowJob[] =>
  Array.from({ length: n }, (_, k) => ({ state: `window ${k}`, video: async () => Buffer.from(`clip ${k}`) }));
const good = (k: number) => ({ answers: { gesture: { noul: k / 100 } }, inputTokens: 10 });

describe('clef windows: askWindows (clef.py:ask_many)', () => {
  it('answers every window in job order and counts the calls and tokens', async () => {
    const ask: ClefAsk = async (video) => good(Number(video.toString().split(' ')[1]));

    const { answers, stats } = await askWindows(jobsOf(5), ask);

    expect(answers.map((a) => a?.gesture)).toEqual([0, 0.01, 0.02, 0.03, 0.04].map((noul) => ({ noul })));
    expect(stats).toEqual({ calls: 5, cacheHits: 0, failures: 0, inputTokens: 50, off: false });
  });

  it('runs at most 6 calls at a time', async () => {
    let open = 0;
    let most = 0;
    const ask: ClefAsk = async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open--;
      return good(1);
    };

    await askWindows(jobsOf(14), ask);

    expect(most).toBe(CLEF_PARALLEL);
  });

  it('asks the same clip, state and questions once (the per-job cache)', async () => {
    const ask = jest.fn(async () => good(2));
    const same = (): ClefWindowJob => ({ state: 'same', video: async () => Buffer.from('same clip') });
    const other = (): ClefWindowJob => ({ state: 'other', video: async () => Buffer.from('same clip') });

    const { answers, stats } = await askWindows([same(), same(), other(), same()], ask, undefined, 1);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(stats).toMatchObject({ calls: 2, cacheHits: 2, failures: 0, inputTokens: 20 });
    expect(answers).toEqual([good(2).answers, good(2).answers, good(2).answers, good(2).answers]);
  });

  it('a call without a valid answer is one failure; 3 in a row switch Clef off and later jobs are not asked', async () => {
    const ask = jest.fn(async () => null);

    const { answers, stats } = await askWindows(jobsOf(5), ask, undefined, 1);

    expect(ask).toHaveBeenCalledTimes(CLEF_FAIL_LIMIT);
    expect(answers).toEqual([null, null, null, null, null]);
    expect(stats).toEqual({ calls: 3, cacheHits: 0, failures: 3, inputTokens: 0, off: true });
  });

  it('a success resets the failure count, so failures that are not in a row never switch Clef off', async () => {
    const results = [null, null, good(1), null, null, good(1), null];
    let at = 0;
    const ask: ClefAsk = async () => results[at++];

    const { answers, stats } = await askWindows(jobsOf(results.length), ask, undefined, 1);

    expect(answers.filter((a) => a !== null)).toHaveLength(2);
    expect(stats).toMatchObject({ calls: 7, failures: 5, off: false });
  });

  it('a clip that cannot be read is a window without an answer, not a failure of Clef', async () => {
    const jobs: ClefWindowJob[] = [
      { state: 'a', video: async () => Promise.reject(new Error('gone')) },
      { state: 'b', video: async () => Buffer.from('b') },
    ];

    const { answers, stats } = await askWindows(jobs, async () => good(3));

    expect(answers[0]).toBeNull();
    expect(answers[1]).toEqual({ gesture: { noul: 0.03 } });
    expect(stats.failures).toBe(0);
  });
});

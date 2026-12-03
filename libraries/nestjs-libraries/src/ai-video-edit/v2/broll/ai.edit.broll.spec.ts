// TS2-10: the B-roll call against the sim (`broll.py`). Golden: the two proof runs' trimmed inputs give the chunks, their fact lines and the prompt the
// sim sends (byte for byte), and the run's saved answer gives the scored chunks, choices and rejected ones the sim read from it; made-up words,
// answers and canned Pexels results give vectors of every pure function (`to-build/golden/print_broll.py run <name>` / `pure`). No network and no
// model call: Pexels is a stand-in search.
import { readFileSync } from 'fs';
import { join } from 'path';
import { PexelsError, PexelsVideo } from '../../assets/pexels.client';
import { BROLL_END_GUARD_S, BROLL_MAX_S, BROLL_MIN_S, BROLL_START_GUARD_S } from '../layout/ai.edit.layout.constants';
import { Layout } from '../layout/ai.edit.layout';
import { parseCuts, trimmedInputs } from '../plan/ai.edit.plan.inputs';
import { spokenWords } from '../plan/ai.edit.transcript';
import { loadReplayRun } from '../replay/ai.edit.replay';
import {
  CHUNK_MAX_MS,
  CHUNK_MIN_MS,
  CUT_PAD_MS,
  MIDDLE_MIN_MS,
  NEEDS_BELOW,
  OUT_H,
  OUT_W,
  SIGNALS,
  TAIL_MIN_MS,
  bestFile,
  brollMax,
  buildBrollPrompt,
  chunks,
  cutBrollItem,
  factLine,
  newBrollState,
  parseBroll,
  pexelsPick,
  pickNext,
  pickForChoice,
  sentenceSpans,
  settleClip,
  windowFor,
} from './ai.edit.broll';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const vectors = read('__fixtures__/broll-vectors.json');

// A stand-in Pexels search: the canned results by query; "error" is a failed request.
const searchOf = (table: { [query: string]: PexelsVideo[] | 'error' }) => async (query: string) => {
  const found = table[query];
  if (found === 'error') {
    throw new PexelsError('Pexels request failed (TimeoutError)');
  }
  return found ?? [];
};

describe.each(['reference', 'newest'] as const)('B-roll call: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/broll-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  // the reference log has no chapters: the sim read them from its fixture, the phone's request carries them
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const words = spokenWords(made.sub.words);
  const spans = sentenceSpans(words);
  const lay = new Layout({ eventlog: made.eventlog, words, captions: false });
  const rows = chunks(words, made.tm.outputMs).map((c) => ({ ...c, facts: factLine(lay, c.start_ms, c.end_ms) }));
  const answer = loadReplayRun(run).replayAnswer('broll');

  it('has the sim\'s output length, maximum and chunks, with their fact lines', () => {
    expect(made.tm.outputMs).toBe(f.dur_ms);
    expect(brollMax(made.tm.outputMs / 1000)).toBe(f.max);
    expect(rows).toEqual(f.chunks);
  });

  it('builds the prompt the sim sends, byte for byte', () => {
    expect(buildBrollPrompt(words, rows, f.max)).toBe(f.prompt);
  });

  it('reads the run\'s saved answer as the sim does: scored chunks, choices (with their windows) and rejected ones', () => {
    expect(parseBroll(answer, rows, words, spans, f.max)).toEqual({ chunks: f.scored, choices: f.choices, rejected: f.rejected });
  });

  it('picks the run\'s Pexels clips when Pexels answers with them, and tells the phone to cut each for its window plus the handles', async () => {
    const used = new Set<number>();
    let n = 0;
    for (const choice of f.choices) {
      const saved = f.clips[choice.chunk];
      const video: PexelsVideo = {
        id: saved.pexels.id,
        url: saved.pexels.url,
        width: 1080,
        height: 1920,
        duration: saved.pexels.duration,
        video_files: [{ file_type: 'video/mp4', width: saved.pexels.width, height: saved.pexels.height, link: saved.pexels.link }],
      };
      const search = searchOf({ [choice.show]: saved.pexels.which === 'primary' ? [video] : 'error', [choice.show_backup]: [video] });
      const { pick, log } = await pickForChoice(choice, used, search);
      expect(pick).toEqual(saved.pexels);
      expect(log[0].startsWith(`search '${choice.show}'`)).toBe(true);
      n += 1;
      const item = cutBrollItem(choice, pick!, n);
      expect(item).toEqual({
        chunk: choice.chunk,
        n: saved.n,
        asset_id: saved.asset_id,
        pexels_id: saved.pexels.id,
        link: saved.pexels.link,
        width: 1080,
        height: 1920,
        pexels_duration_s: saved.pexels.duration,
        cut_ms: saved.cut_ms,
      });
      used.add(pick!.id);
    }
  });
});

describe('B-roll call: the constants are the sim\'s', () => {
  it('has the sim\'s numbers', () => {
    expect({ CHUNK_MIN_MS, CHUNK_MAX_MS, TAIL_MIN_MS, MIDDLE_MIN_MS, NEEDS_BELOW, CUT_PAD_MS, OUT_W, OUT_H }).toEqual({
      CHUNK_MIN_MS: vectors.constants.CHUNK_MIN_MS,
      CHUNK_MAX_MS: vectors.constants.CHUNK_MAX_MS,
      TAIL_MIN_MS: vectors.constants.TAIL_MIN_MS,
      MIDDLE_MIN_MS: vectors.constants.MIDDLE_MIN_MS,
      NEEDS_BELOW: vectors.constants.NEEDS_BELOW,
      CUT_PAD_MS: vectors.constants.CUT_PAD_MS,
      OUT_W: vectors.constants.OUT_W,
      OUT_H: vectors.constants.OUT_H,
    });
    expect([...SIGNALS]).toEqual(vectors.constants.SIGNALS);
    expect({ BROLL_START_GUARD_S, BROLL_END_GUARD_S, BROLL_MIN_S, BROLL_MAX_S }).toEqual(vectors.layout_constants);
  });
});

describe('B-roll call: the pure functions equal the sim (golden vectors)', () => {
  it('splits the sentences as the transcript does (a period, a danda, a 1.2 s pause, a long line at a short pause)', () => {
    for (const c of vectors.sentence_spans) {
      expect(sentenceSpans(c.words)).toEqual(c.spans);
    }
  });

  it('makes whole-sentence chunks of 8-12 s inside the middle, and none for a short middle or no words', () => {
    const named: { [name: string]: any } = { tail: vectors.tail_words, empty: [] };
    for (const c of vectors.chunks) {
      expect(chunks(c.words ? named[c.words] : vectors.words, c.dur_ms)).toEqual(c.chunks);
    }
  });

  it('allows one clip up to a minute, then about 1.5 a minute rounded half up', () => {
    for (const c of vectors.max) {
      expect(brollMax(c.s)).toBe(c.res);
    }
  });

  it('writes the fact line: slides, the union of the drawings in seconds, the board', () => {
    const lay = { slideTs: [5000, 12000], drawings: [[6000, 7500], [7000, 8000], [20000, 21000]] as Array<[number, number]>, boards: [[18000, 19000, {}]] as any };
    for (const c of vectors.fact_lines) {
      expect(factLine(lay, c.a, c.b)).toBe(c.res);
    }
  });

  it('starts the window LEAD_S before the word and ends it at the sentence end, held to 2-4 s', () => {
    const short = [
      { text: 'a', startMs: 0, endMs: 100 },
      { text: 'b.', startMs: 150, endMs: 400 },
      { text: 'c', startMs: 500, endMs: 600 },
      { text: 'd.', startMs: 700, endMs: 900 },
    ];
    for (const c of vectors.windows) {
      const words = c.words === 'short' ? short : vectors.words;
      expect(windowFor(c.idx, words, sentenceSpans(words))).toEqual(c.res);
    }
  });

  it('reads every kind of answer as the sim does (a fence, bad scores, a choice that breaks a rule, no JSON), for a maximum of 0, 1 and 2', () => {
    const rows = vectors.chunk_rows;
    for (const c of vectors.parse) {
      expect({ name: c.name, max: c.max, ...parseBroll(c.text, rows, vectors.words, sentenceSpans(vectors.words), c.max) }).toEqual({
        name: c.name,
        max: c.max,
        chunks: c.scored,
        choices: c.choices,
        rejected: c.rejected,
      });
    }
  });

  it('takes the highest mp4 of at most 1920 high, and only when it is 1080 x 1920 or more', () => {
    for (const c of vectors.best_file) {
      expect(bestFile(c.video)).toEqual(c.res);
    }
  });

  it('picks a Pexels video as the sim does: the skips, the duration preference, the used ids, a failed search', async () => {
    const sets: { [name: string]: any } = { res: vectors.videos, odd_files: vectors.odd_videos, empty: [] };
    for (const c of vectors.pexels_pick) {
      const search = async () => {
        if (c.videos === 'error') {
          throw new PexelsError('Pexels HTTP 429');
        }
        return sets[c.videos];
      };
      expect(await pexelsPick(c.query, c.need_s, new Set<number>(c.used), search)).toEqual({ pick: c.pick, log: c.log });
    }
  });

  it('searches the show, then the backup, then stops (no generic search); a blank query is not searched', async () => {
    for (const c of vectors.pick_for_choice) {
      const asked: string[] = [];
      const search = async (query: string) => {
        asked.push(query);
        return searchOf(vectors.searches)(query);
      };
      expect(await pickForChoice(c.choice, new Set<number>(c.used ?? []), search)).toEqual({ pick: c.pick, log: c.log });
      expect(asked.length).toBeLessThanOrEqual(2);
      expect(asked.every((q) => q.trim() !== '')).toBe(true);
    }
  });
});

describe('B-roll call: the cases of the pick and the item', () => {
  it('never lets a failed search stop the choice: the failure is logged and the backup is tried', async () => {
    const found = await pickForChoice(
      { show: 'one', show_backup: 'two', start_ms: 0, end_ms: 3000 },
      new Set<number>(),
      searchOf({ one: 'error', two: vectors.videos })
    );
    expect(found.log[0]).toBe("search 'one': Pexels request failed (TimeoutError)");
    expect(found.pick).toMatchObject({ id: 4, which: 'backup', query: 'two' });
  });

  it('rethrows what is not a failed Pexels search (a bug is not a skipped clip)', async () => {
    await expect(
      pexelsPick('q', 3, new Set<number>(), async () => {
        throw new TypeError('x');
      })
    ).rejects.toThrow(TypeError);
  });

  it('numbers the clips from 1 for the item, whatever the chunk was, and cuts the window plus the 300 ms handles', () => {
    const choice = { chunk: 'c4', start_ms: 32530, end_ms: 34530 };
    const pick = { id: 7126537, url: 'u', link: 'https://x/a.mp4', width: 1080, height: 1920, duration: 10, query: 'q', which: 'backup' as const };
    expect(cutBrollItem(choice, pick, 1)).toEqual({
      chunk: 'c4',
      n: 1,
      asset_id: 'broll_1',
      pexels_id: 7126537,
      link: 'https://x/a.mp4',
      width: 1080,
      height: 1920,
      pexels_duration_s: 10,
      cut_ms: 2300,
    });
    expect(cutBrollItem(choice, pick, 3).asset_id).toBe('broll_3');
  });
});

describe('B-roll call: one clip at a time (Q11 a), the sim\'s `used` set', () => {
  const f = read('__fixtures__/broll-reference.json');
  const [first, second] = f.choices;
  const video = (id: number, duration = 20): PexelsVideo => ({
    id,
    url: 'u',
    width: 1080,
    height: 1920,
    duration,
    video_files: [{ file_type: 'video/mp4', width: 1080, height: 1920, link: `https://videos.pexels.com/${id}.mp4` }],
  });
  // the second choice's search lists the first clip's video first: it must be skipped once that clip was cut
  const search = async (query: string) => (query === first.show ? [video(1)] : query === second.show ? [video(1), video(2)] : []);
  const fresh = () => ({ ...newBrollState(f.dur_ms), choices: f.choices });
  const cut = { start: 1, take: 2.3, speed: 1, loop: false };

  it('adds the Pexels id to `used` only when the cut was ok, and numbers the clips from 1', async () => {
    const state = fresh();

    const one = await pickNext(state, search);
    expect(one).toMatchObject({ chunk: first.chunk, n: 1, asset_id: 'broll_1', pexels_id: 1, cut_ms: first.end_ms - first.start_ms + 300 });
    expect(state.used).toEqual([]);
    settleClip(state, 'task-1', [{ chunk: first.chunk, ok: true, cut, cut_ms: 2300 }]);
    expect(state.used).toEqual([1]);
    expect(state.clips[first.chunk]).toMatchObject({ n: 1, asset_id: 'broll_1', cut_ms: 2300, pexels: { id: 1, which: 'primary' } });

    const two = await pickNext(state, search);
    expect(two).toMatchObject({ chunk: second.chunk, n: 2, pexels_id: 2 });
    expect(state.log.join('\n')).toContain('skip 1: already used in this video');
    settleClip(state, 'task-2', [{ chunk: second.chunk, ok: false, why: 'too_short' }]);
    expect(state.used).toEqual([1]);
    expect(state.skipped).toEqual([{ chunk: second.chunk, show: second.show, why: 'too_short' }]);
    await expect(pickNext(state, search)).resolves.toBeNull();
  });

  it('settles a task once, and a failed clip leaves no gap in the numbers', async () => {
    const state = fresh();
    await pickNext(state, search);
    settleClip(state, 'task-1', []);
    settleClip(state, 'task-1', [{ chunk: first.chunk, ok: true, cut, cut_ms: 1 }]);
    expect(state.used).toEqual([]);
    expect(state.skipped).toEqual([{ chunk: first.chunk, show: first.show, why: 'the phone did not cut the clip' }]);
    expect(state.answered).toEqual(['task-1']);

    await expect(pickNext(state, search)).resolves.toMatchObject({ chunk: second.chunk, n: 1, asset_id: 'broll_1' });
  });

  it('skips a choice with no usable clip, logs it as the sim does, and never stops', async () => {
    const state = fresh();
    const down = async () => {
      throw new PexelsError('Pexels HTTP 500');
    };

    await expect(pickNext(state, down)).resolves.toBeNull();

    expect(state.skipped.map((x) => x.why)).toEqual(['no usable Pexels clip (show and backup)', 'no usable Pexels clip (show and backup)']);
    expect(state.log.slice(0, 4)).toEqual([
      `${first.chunk} '${first.show}':`,
      `  search '${first.show}': Pexels HTTP 500`,
      `  search '${first.show_backup}': Pexels HTTP 500`,
      '  no usable Pexels clip for the show or the backup: skipped',
    ]);
  });
});

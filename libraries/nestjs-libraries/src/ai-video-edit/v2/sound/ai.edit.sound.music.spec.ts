// TS2-16: the music bed against the sim. Golden vectors (`to-build/golden/print_sound.py vectors`): the order of the candidates for other seeds, with the Clef tags
// on and off, the pick after the phone's openings (all failing: the closest; the third passing), the notes and the reason, and `start_point`, `steadiness` and
// `music_segments` of the sim for a sample of the tracks. The cases of the rule (Q19) are written out below. No network.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError } from '../py/answer';
import { PyRandom } from '../py/random';
import { loadReplayRun } from '../replay/ai.edit.replay';
import { CandidatesLog } from '../trace/ai.edit.candidates';
import { MusicItem, SoundLibrary, clefTags, noClefTags } from './ai.edit.sound.library';
import { libraryAsOf20261202 } from './__fixtures__/sound-library-as-of';
import {
  MusicShortlist,
  chooseOpening,
  musicReason,
  musicSegments,
  musicShortlist,
  parseMusic,
  startPoint,
  steadiness,
} from './ai.edit.sound.music';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
// the vectors replay the reference run of 2026-12-02: the library of that day
const lib = libraryAsOf20261202();
const answer = parseMusic(loadReplayRun('reference').replayAnswer('sound-music'));
const DURATION = read('__fixtures__/sound-reference.json').duration_s;

describe('music: the picks of other seeds equal the sim\'s (golden vectors)', () => {
  const v = read('__fixtures__/sound-vectors.json');

  const cases: [string, any][] = v.music.map((m: any): [string, any] => [
    `seed ${m.seed}, Clef tags ${m.clef ? 'on' : 'off'}, ${m.pass_at === null ? 'no opening passes' : 'the third opening passes'}`,
    m,
  ]);

  it.each(cases)(
    'gives the sim\'s candidates, pick, notes and reason for %s',
    (_name: string, m: any) => {
      const tags = m.clef ? clefTags() : noClefTags();
      const notes: string[] = [];
      const shortlist = musicShortlist(answer, lib, tags, DURATION, new PyRandom(m.seed + 1), notes);
      const asked = shortlist.candidates.slice(0, m.calls.length);
      // what the phone reports: the candidates up to the one that passes, a quarter beat nudge on that one
      const openings = asked.map((c, k) => {
        const beat = (lib.music.find((x) => x.id === c.id)!.beat_ms || 0) / 1000 || 1.0;
        return k === m.pass_at
          ? { file_id: c.id, start_s: Math.round((c.start_s + beat / 4) * 1000) / 1000, deficit_db: 0.5 }
          : { file_id: c.id, start_s: c.start_s, deficit_db: Math.round((9.0 - k * 0.7) * 10) / 10 };
      });

      const choice = chooseOpening(shortlist, lib, openings)!;

      expect(asked.map((c) => ({ file_id: c.id, start_s: c.start_s }))).toEqual(m.calls);
      expect(choice.f.id).toBe(m.picked);
      expect(choice.note === null ? notes : [...notes, choice.note]).toEqual(m.notes);
      expect(musicReason(shortlist, choice, tags)).toBe(m.reason);
      expect(shortlist.vocals_note).toBe(m.vocals_check);
      expect(shortlist.clef_music).toEqual(m.clef_log);
    }
  );

  it('gives the sim\'s start point, steadiness and loop segments for a sample of the tracks', () => {
    expect(v.tracks.length).toBeGreaterThan(100);
    for (const t of v.tracks) {
      const item = lib.music.find((x) => x.id === t.id)!;
      const start = startPoint(item, t.seconds);

      expect({ start, steady: steadiness(item, t.seconds, start), ...musicSegments(item, t.seconds, start) }).toEqual({
        start: t.start_point,
        steady: t.steadiness,
        segments: t.segments,
        crossfade_s: t.crossfade_s,
      });
    }
  });

  it('puts the best five tracks in the order Random(seed + 1).sample gives, so another seed can give another order', () => {
    const order = (seed: number) => musicShortlist(answer, lib, clefTags(), DURATION, new PyRandom(seed + 1), []).candidates.map((c) => c.id);

    expect(order(1)).toHaveLength(5);
    expect([...order(1)].sort()).toEqual([...order(2)].sort());
    expect(new Set([0, 1, 2, 3, 4, 5, 6, 7].map((seed) => order(seed)[0])).size).toBeGreaterThan(1);
  });
});

describe('music: the answer of the model', () => {
  it('is an object under `music`; a different shape is made again', () => {
    expect(parseMusic('```json\n{"music": {"mood": "calm", "energy": "low", "setting": "tech", "why": "x"}}\n```')).toMatchObject({ mood: 'calm' });
    for (const bad of ['Sorry', '{"moments": []}', '{"music": "calm"}', '{"music": ["calm"]}', '{"music": null}']) {
      expect(() => parseMusic(bad)).toThrow(AnswerError);
    }
  });

  it('keeps the library\'s own energy limit for an energy it does not know', () => {
    const odd = musicShortlist({ mood: 'calm', energy: 'wild', setting: 'tech' }, lib, noClefTags(), DURATION, new PyRandom(1), []);
    const medium = musicShortlist({ mood: 'calm', energy: 'medium', setting: 'tech' }, lib, noClefTags(), DURATION, new PyRandom(1), []);

    expect(odd.emax).toBe(0.62);
    expect(odd).toEqual({ ...medium, energy: 'wild' });
  });

  it('keeps no tag name or text that is not a text', () => {
    const odd = musicShortlist({ mood: 5, energy: null, setting: ['x'], why: 7 }, lib, noClefTags(), DURATION, new PyRandom(1), []);

    expect(odd).toMatchObject({ mood: null, energy: null, setting: null, why: '' });
    expect(odd.candidates).toHaveLength(5);
  });
});

describe('music: the opening rule (Q19)', () => {
  const shortlist = musicShortlist(answer, lib, noClefTags(), DURATION, new PyRandom(3), []);
  const [a, b, c] = shortlist.candidates;
  const opening = (id: string, start_s: number, deficit_db: number) => ({ file_id: id, start_s, deficit_db });
  const beat = (id: string) => (lib.music.find((x) => x.id === id)!.beat_ms || 0) / 1000 || 1.0;

  it('takes the first candidate in order whose opening is within 3 dB of its body, at the start the phone measured', () => {
    const choice = chooseOpening(shortlist, lib, [opening(a.id, a.start_s, 3.4), opening(b.id, b.start_s + beat(b.id) / 4, 3.0), opening(c.id, c.start_s, 0.1)])!;

    expect(choice.f.id).toBe(b.id);
    expect(choice.start_in_track_s).toBe(b.start_s + beat(b.id) / 4);
    expect(choice.deficit_db).toBe(3.0);
    expect(choice.note).toBeNull();
  });

  it('takes the closest when none opens within the limit (the first of equals), and says so', () => {
    const choice = chooseOpening(shortlist, lib, [opening(a.id, a.start_s, 5.5), opening(b.id, b.start_s, 4.2), opening(c.id, c.start_s, 4.2)].concat(shortlist.candidates.slice(3).map((x) => opening(x.id, x.start_s, 9))))!;

    expect(choice.f.id).toBe(b.id);
    expect(choice.note).toBe(`music: no top track opens within 3 dB of its body; the closest, ${b.id}, is used (4.2 dB under)`);
  });

  it('counts a candidate the phone did not report as one it could not decode: it passes at its start point (the sim\'s opening_start gives 0.0 then)', () => {
    const choice = chooseOpening(shortlist, lib, [])!;

    expect(choice.f.id).toBe(a.id);
    expect(choice.start_in_track_s).toBe(a.start_s);
    expect(choice.deficit_db).toBe(0);
  });

  it('keeps the start point when the phone reports a start no nudge can reach', () => {
    const early = chooseOpening(shortlist, lib, [opening(a.id, a.start_s - 1, 0.2)])!;
    const late = chooseOpening(shortlist, lib, [opening(a.id, a.start_s + 2 * beat(a.id), 0.2)])!;

    expect(early.start_in_track_s).toBe(a.start_s);
    expect(late.start_in_track_s).toBe(a.start_s);
  });

  it('has no choice without a candidate', () => {
    expect(chooseOpening({ ...shortlist, candidates: [] } as MusicShortlist, lib, [])).toBeNull();
  });
});

describe('music: where in the track it starts and how steady it is', () => {
  const track = (over: Partial<MusicItem>) => ({ id: 't', duration_ms: 100000, energy_per_sec: [], ...over }) as unknown as MusicItem;
  const ramp = [0.1, 0.1, 1, 1, 1, 1, 1, 1, 1, 1];

  it('starts at 0 for a track that is in from its first 2 s, or has too short an energy list', () => {
    expect(startPoint(track({ energy_per_sec: [1, 1, 1, 1, 1, 1, 1, 1] }), 8)).toBe(0);
    expect(startPoint(track({ energy_per_sec: [0.1, 1, 1] }), 8)).toBe(0);
    expect(startPoint(track({}), 8)).toBe(0);
  });

  it('starts where the track is in (at least its intro), on a beat, and never too near the loop end', () => {
    expect(startPoint(track({ energy_per_sec: ramp }), 8)).toBe(2);
    expect(startPoint(track({ energy_per_sec: ramp, intro_end_ms: 3000 }), 8)).toBe(3);
    expect(startPoint(track({ energy_per_sec: ramp, beat_ms: 500, first_beat_ms: 100 }), 8)).toBe(2.1);
    expect(startPoint(track({ energy_per_sec: ramp, duration_ms: 9000, loop_start_ms: 1500 }), 8)).toBe(1.5);
  });

  it('reads a flat track as steady and a short stretch as 0, 0', () => {
    expect(steadiness(track({ energy_per_sec: new Array(30).fill(0.5) }), 20)).toEqual([0, 0]);
    expect(steadiness(track({ energy_per_sec: new Array(8).fill(0.5) }), 20)).toEqual([0, 0]);
  });

  it('reads a drop under a calm talk as a range in dB', () => {
    const [range, jump] = steadiness(track({ energy_per_sec: [...new Array(10).fill(1), ...new Array(10).fill(0.1), ...new Array(10).fill(1)] }), 28);

    expect(range).toBeGreaterThan(10);
    expect(jump).toBeGreaterThan(10);
  });
});

describe('music: the segments that cover the video', () => {
  const track = (over: object) => ({ id: 't', ...over }) as unknown as MusicItem;

  it('plays a long enough track once, from the start, with no crossfade', () => {
    expect(musicSegments(track({ duration_ms: 100000 }), 60, 0)).toEqual({ segments: [[0, 60]], crossfade_s: 0 });
    expect(musicSegments(track({ duration_ms: 100000 }), 60, 32.75)).toEqual({ segments: [[32.75, 92.75]], crossfade_s: 0 });
  });

  it('loops between the loop points with the track\'s crossfade until the video is covered', () => {
    expect(musicSegments(track({ duration_ms: 40000, loop_start_ms: 4000, loop_end_ms: 36000, loop_crossfade_ms: 2000 }), 100, 0)).toEqual({
      segments: [[0, 36], [4, 36], [4, 36], [4, 36]],
      crossfade_s: 2,
    });
  });

  it('loops the whole track from the start point, with a 0.5 s crossfade, when it has no loop points', () => {
    expect(musicSegments(track({ duration_ms: 30000 }), 60, 5)).toEqual({ segments: [[5, 30], [5, 30], [5, 30]], crossfade_s: 0.5 });
  });

  it('never crossfades for less than 0.05 s', () => {
    expect(musicSegments(track({ duration_ms: 40000, loop_start_ms: 4000, loop_end_ms: 36000, loop_crossfade_ms: 10 }), 50, 0).crossfade_s).toBe(0.05);
  });

  it('stops adding pieces that could never cover the video (a piece no longer than its crossfade)', () => {
    expect(musicSegments(track({ duration_ms: 10000 }), 60, 9.8)).toEqual({ segments: [[9.8, 10]], crossfade_s: 0.5 });
  });
});

describe('music: a library without a track', () => {
  it('has no candidate', () => {
    const empty: SoundLibrary = { ...lib, music: [] };

    const shortlist = musicShortlist(answer, empty, noClefTags(), DURATION, new PyRandom(1), []);

    expect(shortlist.candidates).toEqual([]);
    expect(chooseOpening(shortlist, empty, [])).toBeNull();
  });
});

describe('music: the candidates log (TSD-03, diagnosis trace only)', () => {
  const opening = (id: string, start_s: number, deficit_db: number) => ({ file_id: id, start_s, deficit_db });

  it.each([
    ['on', clefTags()],
    ['off', noClefTags()],
  ])('gives the same shortlist, notes and random state with a log as without (Clef tags %s)', (_name, tags) => {
    const go = (log?: CandidatesLog) => {
      const rng = new PyRandom(11);
      const notes: string[] = [];
      const shortlist = musicShortlist(answer, lib, tags, DURATION, rng, notes, log);
      return { out: JSON.parse(JSON.stringify({ shortlist, notes, rng })), next: rng.random() };
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(log.rows).toHaveLength(1);
  });

  it('lists every track of the pool once: why it is out, its score parts, or its place in the order the phone checks', () => {
    const log = new CandidatesLog();
    const shortlist = musicShortlist(answer, lib, clefTags(), DURATION, new PyRandom(4), [], log);
    const [row] = log.rows;

    expect(row).toMatchObject({ point: 'music_shortlist', picked: null, subject: { mood: shortlist.mood, emax: shortlist.emax, steady: shortlist.steady, best: shortlist.best } });
    expect(row.candidates.map((c) => c.id)).toEqual(lib.music.map((f) => f.id));
    const five = row.candidates.filter((c) => c.ok).sort((a, b) => (a.detail!.order as number) - (b.detail!.order as number));
    expect(five.map((c) => c.id)).toEqual(shortlist.candidates.map((c) => c.id));
    five.forEach((c, k) => {
      expect(c.detail).toMatchObject({ start_s: shortlist.candidates[k].start_s, range_db: shortlist.candidates[k].steady[0], jump_db: shortlist.candidates[k].steady[1] });
      expect(c.score).toBeCloseTo((c.detail!.fit as number) - 0.15 * (c.detail!.range_db as number) - 0.2 * (c.detail!.jump_db as number) + (c.detail!.clef_bonus as number), 9);
    });
    const codes = new Set(row.candidates.filter((c) => !c.ok).map((c) => c.reason));
    expect([...codes].every((code) => ['vocals', 'clef_vocals', 'clef_not_bed', 'energy', 'not_steady', 'lower_score'].includes(code!))).toBe(true);
    // the steady tracks are the five and the ones with a lower score
    expect(row.candidates.filter((c) => c.reason === 'lower_score' || c.ok)).toHaveLength(shortlist.steady);
    // a lower score is never above the lowest of the five
    const lowest = Math.min(...five.map((c) => c.score!));
    expect(row.candidates.filter((c) => c.reason === 'lower_score').every((c) => c.score! <= lowest)).toBe(true);
    // the Clef exclusions are the ones the shortlist logs
    expect(row.candidates.filter((c) => c.reason === 'clef_vocals' || c.reason === 'clef_not_bed').map((c) => c.id).sort()).toEqual(shortlist.clef_music.map((c) => c.id));
  });

  it('writes the opening rule: the first within 3 dB picked, the ones before it too quiet, the ones after not checked, every number kept', () => {
    const shortlist = musicShortlist(answer, lib, noClefTags(), DURATION, new PyRandom(3), []);
    const [a, b, c, d] = shortlist.candidates;
    const log = new CandidatesLog();

    const choice = chooseOpening(shortlist, lib, [opening(a.id, a.start_s, 3.4), opening(b.id, b.start_s, 1.0), opening(c.id, c.start_s, 0.1)], log)!;
    const without = chooseOpening(shortlist, lib, [opening(a.id, a.start_s, 3.4), opening(b.id, b.start_s, 1.0), opening(c.id, c.start_s, 0.1)])!;

    expect(choice).toEqual(without);
    const [row] = log.rows;
    expect(row).toMatchObject({ point: 'music_opening', picked: b.id });
    expect(row.note).toBeUndefined();
    expect(row.candidates.map((x) => [x.id, x.ok, x.reason ?? null])).toEqual([
      [a.id, false, 'opening_too_quiet'],
      [b.id, true, null],
      [c.id, false, 'not_checked'],
      [d.id, false, 'not_checked'],
      [shortlist.candidates[4].id, false, 'not_checked'],
    ]);
    expect(row.candidates[0].detail).toMatchObject({ order: 0, reported: true, deficit_db: 3.4, start_s: a.start_s });
    expect(row.candidates[2].detail).toMatchObject({ reported: true, deficit_db: 0.1 });
    expect(row.candidates[3].detail).toMatchObject({ reported: false, deficit_db: 0, start_s: d.start_s });
  });

  it('writes the closest when none opens within the limit, with the note, and the others too quiet', () => {
    const shortlist = musicShortlist(answer, lib, noClefTags(), DURATION, new PyRandom(3), []);
    const log = new CandidatesLog();
    const reports = shortlist.candidates.map((x, k) => opening(x.id, x.start_s, k === 2 ? 4.0 : 6.0));

    const choice = chooseOpening(shortlist, lib, reports, log)!;

    const [row] = log.rows;
    expect(row.picked).toBe(choice.f.id);
    expect(row.picked).toBe(shortlist.candidates[2].id);
    expect(row.note).toBe(choice.note);
    expect(row.candidates.filter((x) => !x.ok).every((x) => x.reason === 'opening_too_quiet')).toBe(true);
  });

  it('writes a row with no pick when there is no candidate', () => {
    const shortlist = musicShortlist(answer, lib, noClefTags(), DURATION, new PyRandom(3), []);
    const log = new CandidatesLog();

    expect(chooseOpening({ ...shortlist, candidates: [] } as MusicShortlist, lib, [], log)).toBeNull();
    expect(log.rows[0]).toMatchObject({ point: 'music_opening', picked: null, candidates: [] });
  });

  it('skips candidates marked skipped instead of treating them as deficit 0, and returns null when all are skipped', () => {
    const shortlist = musicShortlist(answer, lib, noClefTags(), DURATION, new PyRandom(3), []);
    const [a, b] = shortlist.candidates;
    const log = new CandidatesLog();

    const choice = chooseOpening(
      shortlist,
      lib,
      [opening(b.id, b.start_s, 1.5)],
      log,
      [{ file_id: a.id, reason: 'http_404', status: 404 }]
    )!;
    expect(choice.f.id).toBe(b.id);
    expect(log.rows[0].candidates[0]).toMatchObject({ id: a.id, ok: false, reason: 'unavailable', detail: { skip_reason: 'http_404', http_status: 404 } });

    const allSkipped = shortlist.candidates.map((x) => ({ file_id: x.id, reason: 'timeout' }));
    const logAll = new CandidatesLog();
    expect(chooseOpening(shortlist, lib, [], logAll, allSkipped)).toBeNull();
    expect(logAll.rows[0]).toMatchObject({ point: 'music_opening', picked: null });
  });
});

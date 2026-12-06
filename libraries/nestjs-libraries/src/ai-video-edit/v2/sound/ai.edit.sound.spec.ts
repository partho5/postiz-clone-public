// TS2-16: the moments and the effects of the sound step against the sim. Golden: the two proof runs' saved model answers, their seed and their trimmed
// inputs give the prompts the sim's `sound.py` sends (byte for byte) and the effect rows of the run's `sounds.json`
// (`to-build/golden/print_sound.py run <name>`); other seeds, with the Clef tags on and off, come from `... vectors`. No network: the model is never called.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError } from '../py/answer';
import { PyRandom } from '../py/random';
import { clefMoodPeakLines, clefMusicLine, mapToOutput } from '../clef/ai.edit.clef.profile';
import { activityRows } from '../plan/ai.edit.abridge';
import { parseCuts, trimmedInputs } from '../plan/ai.edit.plan.inputs';
import { spokenWords, transcript } from '../plan/ai.edit.transcript';
import { punchTimes } from '../layout/ai.edit.layout';
import { loadReplayRun } from '../replay/ai.edit.replay';
import { chooseOpening, musicShortlist, parseMusic } from './ai.edit.sound.music';
import {
  effectAnswer,
  effectRow,
  inhalesDucked,
  musicRow,
  soundBaseUrlOf,
  soundReport,
  soundSeedOf,
  soundUrlOf,
} from './ai.edit.sound.answer';
import { CandidatesLog, CandidatesRow } from '../trace/ai.edit.candidates';
import { SfxItem, SoundLibrary, clefTags, closedLists, noClefTags } from './ai.edit.sound.library';
import { libraryAsOf20261202 } from './__fixtures__/sound-library-as-of';
import { momentsPrompt, musicPrompt } from './ai.edit.sound.prompts';
import {
  Moment,
  SoundPlanItem,
  drawingWindows,
  effectCap,
  parseMoments,
  pickEffects,
  placeMoments,
  soundVisuals,
  speechSpans,
  visualLines,
} from './ai.edit.sound';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
// both proof runs ran on 2026-12-02: they replay with the library of that day (the owner dropped the cartoon "thank you" effect on 2026-12-05)
const lib = libraryAsOf20261202();
const lists = closedLists(lib);

// What a run gives the sound step: the trimmed inputs and Clef profile in output time, the plan, the cut points and the speech.
const inputsOf = (run: 'reference' | 'newest') => {
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const planFixture = read(`../plan/build/__fixtures__/plan-${run}.json`);
  const cuts = parseCuts(planFixture.cuts); // the phone's whole cuts.json: jump_cut flags and inhales_kept_src
  const made = trimmedInputs(cuts, trimmed.source);
  const clef = mapToOutput(read(`../clef/__fixtures__/profile-${run}.json`).source_profile, made.tm);
  const words = spokenWords(made.sub.words);
  return {
    cuts,
    made,
    clef,
    words,
    plan: planFixture.saved.plan as { items: SoundPlanItem[] },
    drawing: drawingWindows(activityRows(made.eventlog)),
    cutPointsS: punchTimes(cuts.cuts, made.tm).map((p) => p / 1000),
    spans: speechSpans(words),
  };
};

describe.each(['reference', 'newest'] as const)('sound: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/sound-${run}.json`);
  const input = inputsOf(run);
  const saved = loadReplayRun(run);
  const vis = soundVisuals(input.plan.items);
  const place = (notes: string[]) =>
    placeMoments(parseMoments(saved.replayAnswer('sound-moments')), lists.sfx, { words: input.words, vis, drawing: input.drawing, cutPointsS: input.cutPointsS, durationS: f.duration_s }, notes);
  const pickInput = { lib, tags: clefTags(), spans: input.spans, durationS: f.duration_s, drawing: input.drawing, cutPointsS: input.cutPointsS };
  // the sim's moments as pick_effects gets them: a visual's effect is added after the snap
  const withEffects = (moments: ReturnType<typeof place>['kept']) =>
    moments.map((m) => (m.visual_id ? Object.assign(m, { visual_effect: vis.find((v) => v.id === m.visual_id)!.effect }) : m));

  it('takes the seed from the run folder\'s name (crc32 % 100000, Q20)', () => {
    expect(soundSeedOf(f.run)).toBe(f.seed);
  });

  it('builds the transcript, the visuals and the closed lists as the sim', () => {
    expect(transcript(input.made.sub.words)).toBe(f.transcript);
    expect(JSON.parse(JSON.stringify(vis))).toEqual(f.visuals);
    expect(JSON.stringify(lists)).toBe(JSON.stringify(f.closed_lists));
    expect(effectCap(f.duration_s)).toBe(f.cap);
  });

  it('builds the moments prompt and the music prompt the sim sends, byte for byte', () => {
    const talk = transcript(input.made.sub.words);

    expect(momentsPrompt(lists.sfx, f.cap, talk, visualLines(vis), clefMoodPeakLines(input.clef))).toBe(f.moments_prompt);
    expect(musicPrompt(lists.music, talk, clefMusicLine(input.clef))).toBe(f.music_prompt);
  });

  it('leaves the Clef parts out of the prompts without a profile and changes nothing else', () => {
    const talk = transcript(input.made.sub.words);

    const plain = momentsPrompt(lists.sfx, f.cap, talk, visualLines(vis), []);

    expect(plain.includes('HOW THE SPEAKER COMES ACROSS')).toBe(false);
    expect(musicPrompt(lists.music, talk, null).includes('HOW THE SPEAKER COMES ACROSS')).toBe(false);
    expect(plain).toBe(f.moments_prompt.replace(/HOW THE SPEAKER COMES ACROSS \(heard and seen\):\n[\s\S]*?excited → brighter hits\.\n\n/, ''));
  });

  it('snaps the saved moments onto words and visuals as the sim and keeps the same ones', () => {
    const placed = place([]);

    expect(JSON.parse(JSON.stringify(withEffects(placed.kept)))).toEqual(f.moments_kept);
    expect(placed.cap).toBe(f.cap);
  });

  it('picks the files the run picked, with the run\'s seed, and gives the numbers of its sounds.json', () => {
    const notes: string[] = [];
    const placed = place(notes);
    const clefLog: { id: string; why: string }[] = [];

    const picked = pickEffects(withEffects(placed.kept), pickInput, new PyRandom(f.seed), placed.dropped, notes, clefLog);

    expect(JSON.parse(JSON.stringify(picked.map((p) => effectRow(p, f.voice_lufs))))).toEqual(f.effects);
    expect(placed.dropped.map((d) => ({ time: d.time ?? null, reason_left_out: d.reason_left_out }))).toEqual(f.moments_dropped);
    expect(clefLog).toEqual(f.saved.clef_tags.excluded_sfx);
    // the notes of the music pick follow the effects' (the sim's order)
    const shortlist = musicShortlist(parseMusic(saved.replayAnswer('sound-music')), lib, clefTags(), f.duration_s, new PyRandom(f.seed + 1), notes);
    expect(notes).toEqual(f.saved.notes);
    expect(shortlist.clef_music).toEqual(f.saved.clef_tags.excluded_music);
  });

  it('ends in the run\'s music row, its inhales to duck and the record of the trace', () => {
    const notes: string[] = [];
    const placed = place(notes);
    const clefLog: { id: string; why: string }[] = [];
    const picked = pickEffects(withEffects(placed.kept), pickInput, new PyRandom(f.seed), placed.dropped, notes, clefLog);
    const rows = picked.map((p) => effectRow(p, f.voice_lufs));
    const shortlist = musicShortlist(parseMusic(saved.replayAnswer('sound-music')), lib, clefTags(), f.duration_s, new PyRandom(f.seed + 1), notes);
    const choice = chooseOpening(shortlist, lib, f.openings)!;
    const row = musicRow(shortlist, choice, f.duration_s, f.voice_lufs, clefTags());
    const inhales = inhalesDucked(input.cuts.inhales_kept_src, input.made.tm);

    expect(choice.note).toBeNull();
    expect(JSON.parse(JSON.stringify(row))).toEqual(f.saved.music);
    expect(inhales).toEqual(f.saved.inhales_ducked_s);
    const report = soundReport({
      seed: f.seed,
      cap: f.cap,
      durationS: f.duration_s,
      voiceLufs: f.voice_lufs,
      effects: rows,
      music: row,
      dropped: placed.dropped,
      notes,
      cutPointsS: input.cutPointsS,
      inhales,
      tags: clefTags(),
      clefSfx: clefLog,
      clefMusic: shortlist.clef_music,
    });
    expect(report.summary).toBe(f.saved.summary);
    expect(JSON.parse(JSON.stringify(report.not_used))).toEqual(f.saved.not_used);
    expect(JSON.parse(JSON.stringify(report.clef_tags))).toEqual(f.saved.clef_tags);
  });

  it('answers the phone the numbers of the mix, the URL of each file and its hash, with no envelope', () => {
    const notes: string[] = [];
    const placed = place(notes);
    const picked = pickEffects(withEffects(placed.kept), pickInput, new PyRandom(f.seed), placed.dropped, notes, []);
    const base = 'https://cdn.test/';

    const answers = picked.map((p) => effectAnswer(effectRow(p, f.voice_lufs), p.f, soundUrlOf(soundBaseUrlOf(base)!, p.f)));

    expect(answers).toHaveLength(f.saved.effects.length);
    answers.forEach((a, k) => {
      const want = f.saved.effects[k];
      expect(a).toEqual({
        file_id: want.file_id,
        url: `https://cdn.test/${picked[k].f.r2_key}`,
        sha256: picked[k].f.sha256,
        start_s: want.start_s,
        trim_from_s: want.trim_from_s,
        play_s: want.play_s,
        fade_in_s: want.fade_in_s,
        fade_out_s: want.fade_out_s,
        volume_db: want.volume_db,
        hit_s: want.hit_s,
        cut: want.cut,
        over_speech: want.over_speech,
      });
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    });
  });
});

describe('sound: the effect picks of other seeds, Clef tags on and off equal the sim (golden vectors)', () => {
  const v = read('__fixtures__/sound-vectors.json');
  const input = inputsOf('reference');
  const f = read('__fixtures__/sound-reference.json');
  const vis = soundVisuals(input.plan.items);

  const cases: [string, any][] = v.effects.map((e: any): [string, any] => [`seed ${e.seed}, Clef tags ${e.clef ? 'on' : 'off'}`, e]);

  it.each(cases)('picks as the sim for %s', (_name: string, e: any) => {
    const notes: string[] = [];
    const placed = placeMoments(
      parseMoments(loadReplayRun('reference').replayAnswer('sound-moments')),
      lists.sfx,
      { words: input.words, vis, drawing: input.drawing, cutPointsS: input.cutPointsS, durationS: f.duration_s },
      notes
    );
    for (const m of placed.kept) {
      if (m.visual_id) {
        m.visual_effect = vis.find((x) => x.id === m.visual_id)!.effect;
      }
    }
    const log: { id: string; why: string }[] = [];

    const got = pickEffects(placed.kept, { lib, tags: e.clef ? clefTags() : noClefTags(), spans: input.spans, durationS: f.duration_s, drawing: input.drawing, cutPointsS: input.cutPointsS }, new PyRandom(e.seed), placed.dropped, notes, log);

    expect(got.map((p) => ({ file_id: p.f.id, start: p.start, play: p.play, cut: p.cut, level: p.level, over_speech: p.over_speech }))).toEqual(e.placed);
    expect(notes).toEqual(e.notes);
    expect(placed.dropped.map((d) => d.reason_left_out)).toEqual(e.dropped);
    expect(log).toEqual(e.clef_log);
  });
});

describe('sound: the cases of the moments', () => {
  const word = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs, type: 'word' });
  const words = [word('Hi', 200, 400), word('Hello', 1000, 1400), word('world', 1500, 1900), word('again', 5000, 5400), word('later', 20000, 20400)];
  const sfx = { moment: { hook: 'a', win: 'b' }, mood: { funny: 'c' }, intensity: { clear: 'd', big: 'e' } };
  const ctx = (over: object = {}) => ({ words, vis: [] as any[], drawing: [] as [number, number][], cutPointsS: [] as number[], durationS: 30, ...over });
  const one = (moment: object, over: object = {}, notes: string[] = []) => placeMoments([{ moment: 'hook', ...moment }], sfx, ctx(over), notes);

  it('puts a moment on its anchor word: the word\'s start is the hit, intensity and mood fall back when the lists do not have them', () => {
    const { kept } = one({ time: 1.5, anchor: 'world', intensity: 'loud', mood: 'angry', why: 'x' });

    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ hit: 1.5, on: 'word', word: 'world', word_s: 1.5, intensity: 'clear', mood: null, visual_id: null, rank: 1 });
  });

  it('leaves a moment out that is not in the list, and says why', () => {
    expect(one({ moment: 'nope', anchor: 'world', time: 1.5 }).dropped[0].reason_left_out).toBe("moment 'nope' is not in the list");
    expect(one({ moment: null, anchor: 'world', time: 1.5 }).dropped[0].reason_left_out).toBe('moment None is not in the list');
  });

  it('reads a time that is a number in a text, as Python float() does', () => {
    expect(one({ time: ' 1.5 ', anchor: 'zzz' }).kept[0]).toMatchObject({ word: 'world', hit: 1.5 });
  });

  it('snaps to the nearest word start within 1 s when the anchor is not found, and writes a note', () => {
    const notes: string[] = [];

    const { kept } = one({ time: 5.4, anchor: 'zzz' }, {}, notes);

    expect(kept[0]).toMatchObject({ word: 'again', hit: 5 });
    expect(notes).toEqual(["rank 1: anchor 'zzz' not found, snapped to 'again'"]);
    expect(one({ time: 9, anchor: 'zzz' }).dropped[0].reason_left_out).toBe('its time lands on no word and no visual');
    expect(one({ anchor: 'zzz' }).dropped[0].reason_left_out).toBe('its time lands on no word and no visual');
  });

  it.each([
    ['in the first half second', [{ moment: 'hook', anchor: 'Hi', time: 0.2 }], {}, 'in the first 0.5 s'],
    ["over the speaker's drawing", [{ moment: 'hook', anchor: 'again', time: 5 }], { drawing: [[4.9, 5.5]] }, "over the speaker's own drawing"],
    ['near a cut', [{ moment: 'hook', anchor: 'later', time: 20 }], { cutPointsS: [20.2] }, 'within 0.3 s of a cut'],
    [
      'over the density cap',
      [
        { moment: 'hook', anchor: 'Hello', time: 1 },
        { moment: 'win', anchor: 'later', time: 20 },
      ],
      { durationS: 15 },
      'over the density cap (1 for 15 s)',
    ],
  ])('leaves a moment out that is %s', (_name, rows, over, reason) => {
    const { dropped } = placeMoments(rows, sfx, ctx(over), []);

    expect(dropped.map((d) => d.reason_left_out)).toEqual([reason]);
  });

  it('keeps sounds 3 s apart: the later one is left out and the earlier one named', () => {
    const { kept, dropped } = placeMoments(
      [
        { moment: 'hook', anchor: 'Hello', time: 1 },
        { moment: 'win', anchor: 'world', time: 1.5 },
      ],
      sfx,
      ctx(),
      []
    );

    expect(kept.map((m) => m.hit)).toEqual([1]);
    expect(dropped[0].reason_left_out).toBe('within 3 s of a more important sound at 1.00 s');
  });

  it('puts a moment on its visual when that is within 1 s of the word, else on the word (with a note)', () => {
    const vis = [{ id: 'e1', at: 5.4, start: 5.3, what: 'text "x"', effect: 'x_pop' }];
    const near = one({ anchor: 'again', time: 5, visual: 'e1' }, { vis });
    const notes: string[] = [];
    const far = one({ anchor: 'again', time: 5, visual: 'e1' }, { vis: [{ ...vis[0], at: 8 }] }, notes);

    expect(near.kept[0]).toMatchObject({ on: 'visual', hit: 5.4, visual_id: 'e1', visual_what: 'text "x"' });
    expect(far.kept[0]).toMatchObject({ on: 'word', hit: 5, visual_id: null });
    expect(notes).toEqual(['rank 1: visual e1 is over 1 s from the word, the sound stays on the word']);
  });

  it('returns the kept moments in time order', () => {
    const { kept } = placeMoments(
      [
        { moment: 'hook', anchor: 'again', time: 5 },
        { moment: 'win', anchor: 'Hello', time: 1 },
      ],
      sfx,
      ctx(),
      []
    );

    expect(kept.map((m) => [m.rank, m.hit])).toEqual([
      [2, 1],
      [1, 5],
    ]);
  });
});

describe('sound: the cases of the density, the visuals and the answers', () => {
  it('allows one effect per 10 s of the render and at least one (Python float floor division)', () => {
    expect(effectCap(66.64127)).toBe(6);
    expect(effectCap(9.99)).toBe(1);
    expect(effectCap(3)).toBe(1);
    expect(effectCap(30)).toBe(3);
    expect(effectCap(29.999999999999996)).toBe(2);
  });

  it('lists a visual by what it is: text, an icon or animation without its prefix, else the registry\'s plain sentence', () => {
    const vis = soundVisuals([
      { id: 'e1', effect: 'x_pop', start_ms: 1000, end_ms: 2000, component: { type: 'styled_text', text: 'Wait' }, params: {} },
      { id: 'e2', effect: 'i_scale_pop', start_ms: 3000, end_ms: 4000, component: { type: 'icon_image' }, params: { band: { enter_ms: 200 } }, reason: 'icon: a rocket' },
      { id: 'e3', effect: 'i_scale_pop', start_ms: 5000, end_ms: 6000, component: { type: 'icon_video' }, params: { entry_ms: 900 }, reason: 'animated_clip:  a bell' },
      { id: 'e4', effect: 'tr_whip', start_ms: 7000, end_ms: 7400, component: null, params: {} },
      { id: 'e5', effect: 'v_push_in', start_ms: 9000, end_ms: 9500, params: {} },
    ]);

    expect(vis.map((v) => [v.id, v.what])).toEqual([
      ['e1', 'text "Wait"'],
      ['e2', 'icon: a rocket'],
      ['e3', 'animation: a bell'],
      ['e4', expect.any(String)],
      ['e5', expect.any(String)],
    ]);
    // the entrance is half of the entry (at most 300 ms) after the start; a transition without one uses its own length
    expect(vis.map((v) => v.at)).toEqual([1, 3.1, 5.15, 7.15, 9]);
    expect(vis[3].what.endsWith('.')).toBe(false);
    expect(visualLines([])).toBe('- none');
    expect(visualLines(vis.slice(0, 2))).toBe('- e1 1 s: text "Wait"\n- e2 3.1 s: icon: a rocket');
  });

  it('keeps a moment answer only as a list of objects, and says so for a different shape', () => {
    expect(parseMoments('```json\n{"moments": [{"time": 1}]}\n```')).toEqual([{ time: 1 }]);
    expect(parseMoments('{"moments": []}')).toEqual([]);
    for (const bad of ['Sorry', '{"effects": []}', '{"moments": {"a": 1}}', '{"moments": ["x"]}', '{"moments": [[1]]}']) {
      expect(() => parseMoments(bad)).toThrow(AnswerError);
    }
  });

  it('serves a file at the base URL, a slash and the r2_key (a trailing slash or blank base is as none)', () => {
    expect(soundBaseUrlOf('https://cdn.test/')).toBe('https://cdn.test');
    expect(soundBaseUrlOf(' https://cdn.test ')).toBe('https://cdn.test');
    expect(soundBaseUrlOf('')).toBeNull();
    expect(soundBaseUrlOf(undefined)).toBeNull();
    expect(soundUrlOf('https://cdn.test', { r2_key: 'ai-edit/assets/sounds/sfx/a.wav' })).toBe('https://cdn.test/ai-edit/assets/sounds/sfx/a.wav');
  });

  it('turns the kept part of each inhale to output seconds, and has none without a time map', () => {
    expect(inhalesDucked([[1000, 1200]], null)).toEqual([]);
    expect(inhalesDucked(undefined, null)).toEqual([]);
  });
});

// TSD-03 (diagnosis trace): the candidates log writes down every option each sound choice looked at; it must change no pick.
describe.each(['reference', 'newest'] as const)('sound: the candidates log of the %s proof run changes nothing and lists every file', (run) => {
  const f = read(`__fixtures__/sound-${run}.json`);
  const input = inputsOf(run);
  const saved = loadReplayRun(run);
  const vis = soundVisuals(input.plan.items);

  // the whole sound step of the run as the flow service runs it, with or without a log
  const go = (log?: CandidatesLog, library: SoundLibrary = lib) => {
    const notes: string[] = [];
    const placed = placeMoments(
      parseMoments(saved.replayAnswer('sound-moments')),
      closedLists(library).sfx,
      { words: input.words, vis, drawing: input.drawing, cutPointsS: input.cutPointsS, durationS: f.duration_s },
      notes,
      log
    );
    for (const m of placed.kept) {
      if (m.visual_id) {
        m.visual_effect = vis.find((v) => v.id === m.visual_id)!.effect;
      }
    }
    const clefLog: { id: string; why: string }[] = [];
    const rng = new PyRandom(f.seed);
    const rngMu = new PyRandom(f.seed + 1);
    const pickInput = { lib: library, tags: clefTags(), spans: input.spans, durationS: f.duration_s, drawing: input.drawing, cutPointsS: input.cutPointsS };
    const picked = pickEffects(placed.kept, pickInput, rng, placed.dropped, notes, clefLog, log);
    const shortlist = musicShortlist(parseMusic(saved.replayAnswer('sound-music')), library, clefTags(), f.duration_s, rngMu, notes, log);
    const choice = chooseOpening(shortlist, library, f.openings, log);
    const out = JSON.parse(JSON.stringify({ placed, picked, notes, clefLog, shortlist, choice, rng, rngMu }));
    return { ...out, next: [rng.random(), rngMu.random()], kept: placed.kept, effects: picked };
  };
  const rowsOf = (log: CandidatesLog, point: string): CandidatesRow[] => log.rows.filter((r) => r.point === point);

  it('gives the same moments, picks, notes, drops, Clef log, music and random state with a log as without', () => {
    const log = new CandidatesLog();

    const withLog = go(log);
    const without = go();

    expect(withLog.placed).toEqual(without.placed);
    expect(withLog.picked).toEqual(without.picked);
    expect(withLog.notes).toEqual(without.notes);
    expect(withLog.clefLog).toEqual(without.clefLog);
    expect(withLog.shortlist).toEqual(without.shortlist);
    expect(withLog.choice).toEqual(without.choice);
    expect(withLog.rng).toEqual(without.rng);
    expect(withLog.rngMu).toEqual(without.rngMu);
    expect(withLog.next).toEqual(without.next);
    expect(log.rows.length).toBeGreaterThan(0);
  });

  it('writes one sound_moment row per model moment: kept, or the code of why it was left out', () => {
    const log = new CandidatesLog();
    const { placed } = go(log);
    const rows = rowsOf(log, 'sound_moment');

    expect(rows).toHaveLength(parseMoments(saved.replayAnswer('sound-moments')).length);
    expect(rows.filter((r) => r.picked !== null).map((r) => r.subject.rank).sort()).toEqual(placed.kept.map((m: Moment) => m.rank).sort());
    for (const r of rows) {
      expect(r.candidates).toHaveLength(1);
      expect(r.candidates[0].reason === undefined).toBe(r.picked !== null);
    }
    expect(rows.filter((r) => r.picked === null).map((r) => r.note)).toEqual(placed.dropped.filter((d: any) => !d.reason_left_out.startsWith('no kept file')).map((d: any) => d.reason_left_out));
  });

  it('writes one sound_effect row per kept moment with EVERY library file once, the placed file picked and the numbers it was placed with', () => {
    const log = new CandidatesLog();
    const { kept, effects } = go(log);
    const rows = rowsOf(log, 'sound_effect');

    expect(rows).toHaveLength(kept.length);
    let next = 0;
    rows.forEach((r, k) => {
      expect(r.subject).toMatchObject({ index: k, hit: kept[k].hit, moment: kept[k].moment });
      expect(r.candidates.map((c) => c.id)).toEqual(lib.sfx.map((x) => x.id));
      expect(r.candidates.every((c) => c.ok || typeof c.reason === 'string')).toBe(true);
      if (r.picked === null) {
        expect(r.note).toEqual(expect.any(String));
        expect(r.candidates.some((c) => c.ok)).toBe(false);
        return;
      }
      const placed = effects[next];
      next += 1;
      expect(r.picked).toBe(placed.f.id);
      const winner = r.candidates.filter((c) => c.ok && c.reason === undefined);
      expect(winner.map((c) => c.id)).toEqual([placed.f.id]);
      expect(winner[0].detail).toMatchObject({ cut: placed.cut, human_voice: placed.f.human_voice });
      expect(winner[0].detail!.start as number).toBeCloseTo(placed.start, 3);
      // the others that fit lost on the score or on the seeded draw among equals
      const best = Math.max(...r.candidates.filter((c) => c.ok).map((c) => c.score!));
      expect(winner[0].score).toBe(best);
      for (const c of r.candidates.filter((x) => x.ok && x.reason !== undefined)) {
        expect(c.reason).toBe(c.score === best ? 'random_tie' : 'lower_score');
      }
    });
    expect(next).toBe(effects.length);
  });

  it('writes the music_shortlist row with the five in the order of the draw, and the music_opening row with the chosen track', () => {
    const log = new CandidatesLog();
    const { shortlist, choice } = go(log);
    const [list] = rowsOf(log, 'music_shortlist');
    const [opening] = rowsOf(log, 'music_opening');

    expect(list.candidates.map((c) => c.id)).toEqual(lib.music.map((x) => x.id));
    const five = list.candidates.filter((c) => c.ok).sort((a, b) => (a.detail!.order as number) - (b.detail!.order as number));
    expect(five.map((c) => c.id)).toEqual(shortlist.candidates.map((c: { id: string }) => c.id));
    expect(opening.picked).toBe(choice.f.id);
    expect(opening.candidates.map((c) => c.id)).toEqual(shortlist.candidates.map((c: { id: string }) => c.id));
  });
});

describe('sound: the candidates log makes the 2026-12-05 cartoon voice readable (TSD-03)', () => {
  const CARTOON = 'mixkit-sfx-383-old-cartoon-says-thank-you';
  const f = read('__fixtures__/sound-newest.json');
  const input = inputsOf('newest');
  const saved = loadReplayRun('newest');
  const vis = soundVisuals(input.plan.items);
  // the library as it was when the edit ran: the owner dropped the cartoon afterwards (only its review changed)
  const then = libraryAsOf20261202();

  it('lists it in a sound_effect row: picked over the words, ok, with human_voice false (the title rule missed "says")', () => {
    const log = new CandidatesLog();
    const notes: string[] = [];
    const placed = placeMoments(
      parseMoments(saved.replayAnswer('sound-moments')),
      closedLists(then).sfx,
      { words: input.words, vis, drawing: input.drawing, cutPointsS: input.cutPointsS, durationS: f.duration_s },
      notes,
      log
    );
    for (const m of placed.kept) {
      if (m.visual_id) {
        m.visual_effect = vis.find((v) => v.id === m.visual_id)!.effect;
      }
    }

    const picked = pickEffects(
      placed.kept,
      { lib: then, tags: clefTags(), spans: input.spans, durationS: f.duration_s, drawing: input.drawing, cutPointsS: input.cutPointsS },
      new PyRandom(f.seed),
      placed.dropped,
      notes,
      [],
      log
    );

    // the run's cartoon pick (the other picks' snapping is the golden specs' business: one moment now lands on a face
    // move the 2026-12-02 run did not offer as a visual)
    expect(picked.map((p) => effectRow(p, f.voice_lufs).file_id)).toContain(CARTOON);
    const rows = log.rows.filter((r) => r.point === 'sound_effect');
    expect(rows.every((r) => r.candidates.some((c) => c.id === CARTOON))).toBe(true);
    const row = rows.find((r) => r.picked === CARTOON)!;
    expect(row.subject).toMatchObject({ word: 'Wow!', moment: 'punchline', mood: 'funny', intensity: 'clear' });
    const cartoon = row.candidates.find((c) => c.id === CARTOON)!;
    expect(cartoon).toMatchObject({ ok: true, detail: { human_voice: false } });
    expect(cartoon.detail!.on_speech_s as number).toBeGreaterThan(0.05);
  });
});

describe('sound: the reason codes of the effect pick (TSD-03, crafted)', () => {
  const file = (id: string, over: object = {}) =>
    ({
      id,
      title: id,
      description: '',
      slot: 'hit',
      moments: ['hook'],
      moods: ['funny'],
      clap_moods: [],
      intensity: 'clear',
      review: { heard: true },
      hit_ms: 100,
      lead_silence_ms: 100,
      audible_end_ms: 1100,
      shape: 'hit',
      human_voice: false,
      ...over,
    }) as unknown as SfxItem;
  const files = [
    file('a-voice', { human_voice: true }),
    file('b-sad', { moods: ['sad'] }),
    file('c-unpro'),
    file('d-good'),
    file('e-win', { moments: ['win'] }),
    file('f-big', { intensity: 'big' }),
    file('g-unheard', { review: { heard: false } }),
    file('h-subtle', { intensity: 'subtle' }),
    file('i-build', { hit_ms: 1100 }), // a 1 s lead-in
    file('j-untagged'),
    file('k-good'),
  ];
  const lib: SoundLibrary = { sfx: files, music: [], ambience: [], dropped: new Set(), axes: { sfx: {}, music: {} } };
  const tag = (noul: number) => ({ professional: { noul }, character: { choice: 'neutral' } });
  // the library's 25th percentile of `professional` is 0.5: c-unpro is under it
  const tags = { tags: { 'c-unpro': tag(0.01), 'd-good': tag(0.5), 'k-good': tag(0.5), 'e-win': tag(0.6), 'f-big': tag(0.7) }, off: new Set<string>() };
  const moment = (hit: number, over: object = {}) =>
    ({ rank: 1, moment: 'hook', mood: 'funny', intensity: 'clear', hit, on: 'word', word: 'w', word_s: hit, visual_id: null, visual_what: null, ...over }) as Moment;
  // speech from 0.9 s to 3.0 s; the first moment is on the words, the second right after the first sound, the third has no file
  const run = (log?: CandidatesLog) => {
    const moments = [moment(2.0), moment(3.2, { rank: 2 }), moment(10, { rank: 3, moment: 'nothing' })];
    const rng = new PyRandom(7);
    const notes: string[] = [];
    const dropped: any[] = [];
    const clefLog: { id: string; why: string }[] = [];
    const placed = pickEffects(moments, { lib, tags, spans: [[0.9, 3.0]], durationS: 30, drawing: [], cutPointsS: [] }, rng, dropped, notes, clefLog, log);
    return { out: JSON.parse(JSON.stringify({ placed, notes, dropped, clefLog, rng })), next: rng.random(), placed };
  };
  const reasons = (row: CandidatesRow) => Object.fromEntries(row.candidates.map((c) => [c.id, c.reason ?? 'picked']));

  it('picks the same with and without a log', () => {
    const withLog = run(new CandidatesLog());
    const without = run();

    expect(withLog.out).toEqual(without.out);
    expect(withLog.next).toBe(without.next);
  });

  it('gives each file its first failing reason, in the order of the card', () => {
    const log = new CandidatesLog();
    const { placed } = run(log);
    const [first, second, third] = log.rows;
    const won = placed[0].f.id;
    const tie = won === 'd-good' ? 'k-good' : 'd-good';

    expect(log.rows.map((r) => r.point)).toEqual(['sound_effect', 'sound_effect', 'sound_effect']);
    expect(['d-good', 'k-good']).toContain(won);
    expect(first.picked).toBe(won);
    expect(reasons(first)).toEqual({
      'a-voice': 'voice_over_speech',
      'b-sad': 'mood_mismatch',
      'c-unpro': 'not_professional',
      [won]: 'picked',
      'e-win': 'moment_mismatch',
      'f-big': 'intensity_big',
      'g-unheard': 'heard_round',
      'h-subtle': 'intensity_subtle',
      'i-build': 'build_over_words',
      'j-untagged': 'lower_score',
      [tie]: 'random_tie',
    });
    const voice = first.candidates.find((c) => c.id === 'a-voice')!;
    expect(voice.detail).toMatchObject({ human_voice: true, start: 2 });
    expect(voice.detail!.on_speech_s as number).toBeGreaterThan(0.05);
    expect(first.candidates.find((c) => c.id === 'c-unpro')!.detail).toEqual({ professional: 0.01, pro_min: 0.5 });
    expect(first.candidates.find((c) => c.id === won)).toMatchObject({ ok: true, score: 2, detail: { start: 2, cut: true, human_voice: false } });
    expect(first.candidates.find((c) => c.id === 'j-untagged')).toMatchObject({ ok: true, score: 1 });

    expect(second.candidates.find((c) => c.id === won)!.reason).toBe('used');
    expect(second.candidates.find((c) => c.id === 'i-build')).toMatchObject({ ok: false, reason: 'overlaps_last' });

    expect(third.picked).toBeNull();
    expect(third.note).toEqual(expect.any(String));
    expect(third.candidates.every((c) => !c.ok)).toBe(true);
  });
});

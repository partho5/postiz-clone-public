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
import { clefTags, closedLists, noClefTags, soundLibrary } from './ai.edit.sound.library';
import { momentsPrompt, musicPrompt } from './ai.edit.sound.prompts';
import {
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
const lib = soundLibrary();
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

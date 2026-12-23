// TS2-09: the effects call against the sim. Golden: the two proof runs' trimmed inputs, event log, cuts and Clef profile give the prompts the
// sim's `run.py` sends (byte for byte), and the run's saved plain and Clef answers give the merged effects the sim saved
// (`scripts/golden/print_effects_prompt.py run <name>` / `parse`). No network: the model is never called here.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError } from '../py/answer';
import { mapToOutput } from '../clef/ai.edit.clef.profile';
import { parseCuts, trimmedInputs } from '../plan/ai.edit.plan.inputs';
import { transcript } from '../plan/ai.edit.transcript';
import { loadReplayRun } from '../replay/ai.edit.replay';
import { buildRegistry } from '../registry/ai.edit.registry';
import {
  EffectItem,
  EffectsContext,
  anchorInLine,
  buildEffectsPrompts,
  checkEffects,
  clefPrompt,
  dropPictures,
  mergeEffects,
  momentRows,
  parseEffects,
  parsePlainEffects,
  transcriptLine,
} from './ai.edit.effects';
import { CandidatesLog } from '../trace/ai.edit.candidates';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`, the parsed JSON cannot tell it from `41`: only a reason in the trace differs by it
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

describe.each(['reference', 'newest'] as const)('effects call: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/effects-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  // the reference log has no chapters: the sim read them from its fixture, the phone's request carries them
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const clef = mapToOutput(read(`../clef/__fixtures__/profile-${run}.json`).source_profile, made.tm);
  // the heavy level has the sim's still limit (4 s)
  const input = { registry: buildRegistry({ level: 'heavy' }), words: made.sub.words, eventlog: made.eventlog, cuts: f.cuts, tm: made.tm, clef, moodToText: true };
  const built = buildEffectsPrompts(input);
  const answers = loadReplayRun(run);
  const plainItems = parsePlainEffects(answers.replayAnswer('effects-plain'));
  const clefItems = parseEffects(answers.replayAnswer('effects-clef'))!;
  const merge = (items: EffectItem[], pictures = built.mood) => mergeEffects(plainItems, items, built.spans, built.context, pictures, transcript(made.sub.words));

  it('builds the prompt the sim sends, byte for byte', () => {
    expect(built.plain).toBe(f.prompt);
  });

  it('has the same facts in it: no-picture times, still stretches, speaker moments, known mood', () => {
    expect(built.durationS).toBe(f.duration_s);
    expect(built.context.noPicture).toEqual(f.no_picture);
    expect(built.stretches).toEqual(f.gate_stretches);
    expect(momentRows(clef).lines).toEqual(f.moments);
    expect(built.spans).toEqual(f.spans);
    expect(built.mood).toBe(f.mood !== '');
  });

  it('builds the Clef prompt the sim sends for the second call', () => {
    expect(built.clef).toBe(f.clef_prompt);
    expect(clefPrompt(built.plain, momentRows(clef).lines, f.mood, undefined)).toBe(f.clef_prompt);
  });

  it('merges the saved plain and Clef answers into the effects the sim saved', () => {
    const merged = merge(clefItems);

    expect(plain(plainItems)).toEqual(f.plain);
    expect(plain(merged.merged)).toEqual(f.merged);
    expect(floats(merged.info)).toEqual(floats(f.merge_info));
    expect(merged.log.map((line) => line.replace(/ \(.*\)$/, ''))).toEqual(floats(f.merge_log.map((line: string) => line.replace(/ \(.*\)$/, ''))));
  });

  it('merges a made-up Clef answer with the picture rules of the known mood, and without them', () => {
    for (const [key, pictures] of [['pictures', true], ['no_pictures', false]] as const) {
      const got = merge(f.synthetic_clef, pictures);

      expect(plain(got.merged)).toEqual(f.synthetic_merge[key].merged);
      expect(floats(got.info)).toEqual(floats(f.synthetic_merge[key].info));
    }
  });

  it('finds the same problems in the saved answers as the sim\'s check', () => {
    expect(checkEffects(plainItems, built.context)).toEqual(f.check_plain);
    expect(checkEffects(merge(clefItems).merged, built.context)).toEqual(f.check_merged);
  });

  it('makes the single call (no Clef prompt) without a profile, and drops the mood section when the switch is off', () => {
    expect(buildEffectsPrompts({ ...input, clef: null }).clef).toBeNull();
    expect(buildEffectsPrompts({ ...input, clef: null }).plain).toBe(f.prompt);
    const off = buildEffectsPrompts({ ...input, moodToText: false });
    expect(off.mood).toBe(false);
    expect(off.plain).toBe(f.prompt);
    expect((off.clef ?? '').includes('KNOWN MOOD')).toBe(false);
  });
});

describe('effects call: the level', () => {
  const trimmed = read('../plan/__fixtures__/trimmed-newest.json');
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  const input = (level: string, over: object = {}) => ({
    registry: buildRegistry({ level }),
    words: made.sub.words,
    eventlog: made.eventlog,
    cuts: [],
    tm: made.tm,
    clef: null,
    moodToText: true,
    ...over,
  });
  const full = buildEffectsPrompts(input('heavy')).plain;

  it('puts the level\'s still limit in the rules and the stretches (heavy 4 s, standard 6 s, basic 8 s)', () => {
    expect(full).toContain('No stretch longer than 4 s may pass');
    expect(buildEffectsPrompts(input('standard')).plain).toContain('No stretch longer than 6 s may pass');
    expect(buildEffectsPrompts(input('basic')).plain).toContain('No stretch longer than 8 s may pass');
  });

  it('leaves every picture part out at Basic (Q27 a) and changes nothing else of the menu and the facts', () => {
    const basic = buildEffectsPrompts(input('basic'));

    for (const gone of ['PICTURES (', 'NO PICTURE', 'ICON', 'ANIMATED CLIP', 'icon', 'animated', 'visual']) {
      expect(basic.plain).not.toContain(gone);
    }
    expect(basic.context.noPicture).toEqual([]);
    expect(basic.plain.slice(0, basic.plain.indexOf('RULES\n'))).toBe(full.slice(0, full.indexOf('PICTURES (')));
    expect(basic.plain).toContain('TRANSCRIPT (times in seconds):');
    expect(basic.plain).toContain('STILL STRETCHES (nothing happens here yet');
    expect(basic.plain.endsWith('"reason": "<one short line>"\n  }\n]}')).toBe(true);
  });

  it('keeps the pictures at Standard and Heavy, and drops them with the pictures switch off', () => {
    expect(buildEffectsPrompts(input('standard')).plain).toContain('PICTURES (');
    const off = buildEffectsPrompts({ ...input('heavy'), registry: buildRegistry({ level: 'heavy', switches: { pictures: false } }) });
    expect(off.plain).not.toContain('PICTURES (');
  });

  it('makes no Clef prompt when no speaker moment and no known mood exist', () => {
    expect(buildEffectsPrompts(input('heavy')).clef).toBeNull();
  });
});

describe('effects call: the answers', () => {
  const v = read('__fixtures__/effects-vectors.json');

  it('reads the effects of an answer as the sim does (a fence and text around are fine)', () => {
    for (const c of v.parse) {
      expect(plain(parseEffects(c.answer))).toEqual(c.parsed);
    }
  });

  it('refuses a plain answer that is no JSON of the shape, so the call is made again (Q14), and never puts a word in the error', () => {
    expect(() => parsePlainEffects('Sorry, no. secret words')).toThrow(AnswerError);
    expect(() => parsePlainEffects('{"effects": ["secret"]}')).toThrow(new AnswerError('ValueError'));
    expect(parsePlainEffects('{"effects": []}')).toEqual([]);
  });

  it('finds the transcript line a script_reference copies, with or without its "sN [a-b]:" prefix, with spaces squeezed', () => {
    const lines = 's1 [0-4.5]: A nicely edited video.\ns2 [4.5-9]: But if you show your face!';
    for (const c of v.transcript_line) {
      expect(transcriptLine(c.ref, lines)).toBe(c.line);
    }
  });

  it('finds an anchor whose words stand one after the other in the line', () => {
    for (const c of v.anchor_in_line) {
      expect(anchorInLine(c.anchor, c.line)).toBe(c.ok);
    }
  });
});

describe('effects call: the cases of the merge and the check', () => {
  const registry = buildRegistry({ level: 'heavy' });
  const ctx: EffectsContext = { registry, activity: [[10, 14, 'drawing']], noPicture: [[0, 3]] };
  const item = (effect_id: string, start: number, end: number, extra: object = {}): EffectItem => ({ effect_id, start, end, ...extra });
  const merge = (base: EffectItem[], clef: EffectItem[], spans: Array<[number, number]> = [[20, 30]]) =>
    mergeEffects(base, clef, spans, ctx, false, 's1 [0-9]: a b c');

  it('only adds: the plain answer stays whole, a Clef item at a speaker moment joins, in order of start', () => {
    const got = merge([item('tr_whip', 5, 5.2), item('v_push_in', 40, 42)], [item('tr_flash_cut', 21, 21.3)]);

    expect(got.merged.map((e) => e.effect_id)).toEqual(['tr_whip', 'tr_flash_cut', 'v_push_in']);
    expect(got.info.added).toEqual([expect.objectContaining({ effect_id: 'tr_flash_cut', start: 21, end: 21.3 })]);
  });

  it('skips a Clef item outside every speaker moment (margin 0.5 s), with a bad shape, or that the plan has already', () => {
    const got = merge(
      [item('tr_whip', 24, 24.2)],
      [item('tr_flash_cut', 19.5, 19.8), item('tr_flash_cut', 19.4, 19.7), item('nope', 22, 23), item('tr_flash_cut', 22, 21), item('tr_whip', 24.5, 24.7)]
    );

    expect(got.info.added.map((a) => a.start)).toEqual([19.5]);
    expect(got.info.skipped.map((s) => s.why)).toEqual([
      'starts outside every speaker-moment span (+-0.5 s)',
      'not an allowed effect or bad times',
      'not an allowed effect or bad times',
      'the plain answer has tr_whip at 24-24.2 (kept)',
    ]);
  });

  it('keeps the rules: nothing within 1 s of another effect, the cap, the cooldown, no overlap with the activity unless it is a face move', () => {
    const got = merge([item('tr_whip', 21, 21.2)], [item('tr_flash_cut', 21.5, 21.8)], [[0, 100]]);
    expect(got.info.skipped[0].why).toBe('within 1 s of tr_whip 21');

    const busy = merge([], [item('v_push_in', 11, 13), item('f_step_aside', 11, 13)], [[0, 100]]);
    expect(busy.info.skipped.map((s) => s.why)).toEqual(['overlaps the activity 10-14 (drawing)']);
    expect(busy.info.added.map((a) => a.effect_id)).toEqual(['f_step_aside']);

    const cool = merge([item('tr_whip', 21, 21.2)], [item('tr_whip', 22.4, 22.6)], [[0, 100]]);
    expect(cool.info.skipped[0].why).toBe('closer than 1.5 s to another tr_whip');

    const cap = merge([item('v_push_in', 40, 42), item('v_push_in', 50, 52), item('v_push_in', 60, 62)], [item('v_push_in', 21, 23)], [[0, 100]]);
    expect(cap.info.skipped[0].why).toBe('v_push_in is at its cap of 3');
  });

  it('adds a face move beside a spotlight (the pair is allowed) but not beside another effect', () => {
    const got = merge([item('v_spotlight', 21, 23)], [item('f_step_aside', 21.3, 23)], [[0, 100]]);

    expect(got.info.added.map((a) => a.effect_id)).toEqual(['f_step_aside']);
  });

  it('checks every rule of the sim\'s check', () => {
    const effects = [
      item('nope', 1, 2),
      item('tr_whip', 8, 7),
      item('tr_whip', 20, 25),
      item('v_push_in', 30, 30.2),
      item('v_push_in', 30.5, 33),
      item('icon', 1, 2.4, { visual: null }),
    ];

    const problems = checkEffects(effects, ctx);

    expect(problems).toEqual([
      '#1 nope 1-2: not an allowed effect_id, the app cannot play it',
      '#2 tr_whip 8-7: bad times',
      '#3 tr_whip 20-25: lasts 5.00 s, allowed 0.15-0.3 s',
      '#4 v_push_in 30-30.2: lasts 0.20 s, allowed 2-4 s',
      '#6 icon 1-2.4: no visual',
      '#6 icon 1-2.4: starts in the no-picture time 0.0-3.0',
      'v_push_in: 30.2 -> 30.5 is closer than 8 s apart',
      'two marks at one moment: v_push_in 30 + v_push_in 30.5',
    ]);
    expect(checkEffects(null, ctx)).toEqual(['answer is not the JSON shape asked for']);
    expect(checkEffects([], ctx)).toEqual([]);
  });
});

// TSD-04: the candidates log of the effects. It only writes down: the merge and the check give the same results with and without a log on both proof
// runs, and every point gives its rows with the reason codes. No word of the transcript goes into a row.
describe.each(['reference', 'newest'] as const)('effects call: the candidates log changes nothing on the %s proof run (TSD-04)', (run) => {
  const f = read(`__fixtures__/effects-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const clef = mapToOutput(read(`../clef/__fixtures__/profile-${run}.json`).source_profile, made.tm);
  const input = { registry: buildRegistry({ level: 'heavy' }), words: made.sub.words, eventlog: made.eventlog, cuts: f.cuts, tm: made.tm, clef, moodToText: true };
  const built = buildEffectsPrompts(input);
  const answers = loadReplayRun(run);
  const plainItems = () => parsePlainEffects(answers.replayAnswer('effects-plain'));
  const clefItems = () => parseEffects(answers.replayAnswer('effects-clef'))!;
  const merge = (items: EffectItem[], pictures: boolean, log?: CandidatesLog) =>
    mergeEffects(plainItems(), items, built.spans, built.context, pictures, transcript(made.sub.words), log);

  it('merges and checks the saved answers the same with and without a log, one effect_merge row per Clef item', () => {
    const log = new CandidatesLog();
    const withLog = merge(clefItems(), built.mood, log);
    const bare = merge(clefItems(), built.mood);

    expect(plain(withLog)).toEqual(plain(bare));
    expect(plain(withLog.merged)).toEqual(f.merged);
    const rows = log.rows.filter((r) => r.point === 'effect_merge');
    expect(rows).toHaveLength(1 + clefItems().length);
    expect(rows[0]).toMatchObject({ subject: { source: 'plain' }, picked: null });
    expect(rows.filter((r) => r.picked !== null)).toHaveLength(bare.info.added.length);
    expect(rows.filter((r) => r.subject.source === 'clef' && r.picked === null).length).toBeGreaterThanOrEqual(bare.info.skipped.length);

    const checkLog = new CandidatesLog();
    expect(checkEffects(withLog.merged, built.context, checkLog)).toEqual(f.check_merged);
    expect(checkLog.rows).toHaveLength(f.check_merged.length);
    expect(checkLog.rows.map((r) => r.note)).toEqual(f.check_merged);
  });

  it('merges the made-up Clef answer the same with and without a log, with and without the picture rules', () => {
    for (const pictures of [true, false]) {
      const log = new CandidatesLog();
      expect(plain(merge(f.synthetic_clef, pictures, log))).toEqual(plain(merge(f.synthetic_clef, pictures)));
      expect(log.rows).toHaveLength(1 + f.synthetic_clef.length);
    }
  });

  it('puts no word of the answers into a row', () => {
    const log = new CandidatesLog();
    checkEffects(merge(clefItems(), built.mood, log).merged, built.context, log);
    const text = JSON.stringify(log.rows);

    for (const e of [...plainItems(), ...clefItems()]) {
      for (const field of ['script_reference', 'reason']) {
        if (typeof e[field] === 'string' && (e[field] as string).length > 12) {
          expect(text).not.toContain(e[field] as string);
        }
      }
    }
  });
});

describe('effects call: the candidates log at each point (TSD-04)', () => {
  const registry = buildRegistry({ level: 'heavy' });
  const ctx: EffectsContext = { registry, activity: [[10, 14, 'drawing']], noPicture: [[0, 3]] };
  const item = (effect_id: string, start: number, end: number, extra: object = {}): EffectItem => ({ effect_id, start, end, ...extra });
  const pic = (effect_id: string, start: number, end: number, extra: object = {}) => item(effect_id, start, end, { script_reference: 'a b c', anchor: 'b', visual: 'v', ...extra });
  const reasons = (base: EffectItem[], clef: EffectItem[], pictures = false, spans: Array<[number, number]> = [[20, 30]]) => {
    const log = new CandidatesLog();
    const got = mergeEffects(base, clef, spans, ctx, pictures, 's1 [0-9]: a b c', log);
    expect(plain(got)).toEqual(plain(mergeEffects(base, clef, spans, ctx, pictures, 's1 [0-9]: a b c')));
    return log.rows.filter((r) => r.subject.source === 'clef').map((r) => (r.picked === null ? r.candidates[0].reason : 'added'));
  };

  it('effect_merge: each reason a Clef item is skipped, and added', () => {
    expect(
      reasons(
        [item('tr_whip', 24, 24.2)],
        [item('tr_flash_cut', 19.5, 19.8), item('tr_flash_cut', 19.4, 19.7), item('nope', 22, 23), item('tr_flash_cut', 22, 21), item('tr_whip', 24.5, 24.7)]
      )
    ).toEqual(['added', 'outside_speaker_moment', 'not_allowed', 'bad_times', 'plain_has_it']);
    expect(reasons([item('tr_whip', 21, 21.2)], [item('tr_flash_cut', 21.5, 21.8)], false, [[0, 100]])).toEqual(['near_other_effect']);
    expect(reasons([], [item('v_push_in', 11, 13), item('f_step_aside', 11, 13)], false, [[0, 100]])).toEqual(['on_activity', 'added']);
    expect(reasons([item('tr_whip', 21, 21.2)], [item('tr_whip', 22.4, 22.6)], false, [[0, 100]])).toEqual(['cooldown']);
    expect(reasons([item('v_push_in', 40, 42), item('v_push_in', 50, 52), item('v_push_in', 60, 62)], [item('v_push_in', 21, 23)], false, [[0, 100]])).toEqual(['at_cap']);
  });

  it('effect_merge: the picture reasons of the known mood, and a picture without it', () => {
    expect(reasons([], [pic('icon', 21, 22.4)], false)).toEqual(['picture_only_from_plain']);
    expect(
      reasons([], [pic('icon', 21, 22.4, { script_reference: 'no such line' }), pic('icon', 21, 22.4, { anchor: 'zz' }), pic('icon', 21, 22.4, { visual: null }), pic('icon', 21, 21.1)], true)
    ).toEqual(['picture_reference_not_in_transcript', 'picture_anchor_not_in_line', 'picture_no_visual', 'picture_length']);
    expect(reasons([], [pic('icon', 1, 2.4)], true)).toEqual(['no_picture_time']);
    expect(reasons([pic('animated_clip', 30, 32.5)], [pic('icon', 31.2, 32.6)], true)).toEqual(['picture_overlap']);
    expect(reasons([pic('icon', 20, 21.4), pic('animated_clip', 30, 32.5), pic('icon', 40, 41.4)], [pic('animated_clip', 50, 52.5)], true)).toEqual(['pictures_per_window']);
    expect(reasons([], [pic('icon', 21, 22.4)], true)).toEqual(['added']);
  });

  it('effect_check: one row per problem with its reason code, the problems as without a log', () => {
    const effects = [
      item('nope', 1, 2),
      item('tr_whip', 8, 7),
      item('tr_whip', 20, 25),
      item('v_push_in', 30, 30.2),
      item('v_push_in', 30.5, 33),
      item('icon', 1, 2.4, { visual: null }),
      item('icon', 11, 12.4, { visual: 'v' }),
      item('animated_clip', 11.5, 14, { visual: 'v' }),
      item('icon', 40, 41.4, { visual: 'v' }),
    ];
    const log = new CandidatesLog();
    const problems = checkEffects(effects, ctx, log);

    expect(problems).toEqual(checkEffects(effects, ctx));
    expect(log.rows.map((r) => r.note)).toEqual(problems);
    expect(new Set(log.rows.map((r) => r.candidates[0].reason))).toEqual(
      new Set(['not_allowed', 'bad_times', 'length', 'picture_no_visual', 'no_picture_time', 'picture_on_activity', 'picture_overlap', 'pictures_per_window', 'cooldown', 'two_at_one_moment'])
    );
    expect(log.rows.every((r) => r.point === 'effect_check' && r.picked === null)).toBe(true);

    const capLog = new CandidatesLog();
    checkEffects([item('v_push_in', 30, 32), item('v_push_in', 41, 43), item('v_push_in', 52, 54), item('v_push_in', 63, 65)], ctx, capLog);
    expect(capLog.rows.map((r) => r.candidates[0].reason)).toEqual(['over_cap']);

    const shapeLog = new CandidatesLog();
    expect(checkEffects(null, ctx, shapeLog)).toEqual(['answer is not the JSON shape asked for']);
    expect(shapeLog.rows[0].candidates[0].reason).toBe('not_json_shape');
  });

  it('dropPictures: every picture left out at a level without pictures (no_pictures_at_level)', () => {
    const log = new CandidatesLog();
    const effects = [item('tr_whip', 5, 5.2), item('icon', 8, 9.4, { visual: 'v' })];

    expect(dropPictures(effects, log)).toEqual(dropPictures(effects));
    expect(log.rows).toEqual([expect.objectContaining({ point: 'effect_check', subject: expect.objectContaining({ effect_id: 'icon', index: 2 }) })]);
    expect(log.rows[0].candidates[0].reason).toBe('no_pictures_at_level');
  });
});

describe('effects call: temporary expMediaPrompt flag', () => {
  const f = read('__fixtures__/effects-reference.json');
  const trimmed = read('../plan/__fixtures__/trimmed-reference.json');
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const clef = mapToOutput(read('../clef/__fixtures__/profile-reference.json').source_profile, made.tm);
  const base = (level: string, expMediaPrompt?: boolean) => ({
    registry: buildRegistry({ level }),
    words: made.sub.words,
    eventlog: made.eventlog,
    cuts: f.cuts,
    tm: made.tm,
    clef,
    moodToText: true,
    expMediaPrompt,
  });

  it('keeps the original prompt byte-identical when off and switches to the target copy when on', () => {
    const off = buildEffectsPrompts(base('heavy', false));
    const on = buildEffectsPrompts(base('heavy', true));

    expect(off.plain).toBe(f.prompt);
    expect(off.clef).toBe(f.clef_prompt);

    expect(on.plain).toContain('TARGET (best effort, not forced): aim for about 2 picture(s)');
    expect(on.plain).toContain('at least 1 animated_clip (2 to 4 s) and at least 1 icon (1 to 1.5 s)');
    expect(on.plain).toContain('Actively look for at least one moment');
    expect(on.plain).toContain('NO PICTURE');
    expect(on.clef).not.toBeNull();
    expect(on.clef).toContain('TARGET (best effort, not forced)');
    expect(on.clef).toContain('though a strong key point may inspire a picture only outside ACTIVITY and NO PICTURE windows');
  });

  it('leaves the Basic level free of picture instructions even when expMediaPrompt is on', () => {
    const basicOff = buildEffectsPrompts(base('basic', false));
    const basicOn = buildEffectsPrompts(base('basic', true));
    expect(basicOn.plain).toBe(basicOff.plain);
    expect(basicOn.plain).not.toContain('animated_clip');
    expect(basicOn.plain).not.toContain('TARGET (best effort, not forced)');
  });
});

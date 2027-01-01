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
import { CONTENT, buildRegistry } from '../registry/ai.edit.registry';
import {
  EffectItem,
  EffectsContext,
  HTML_ANIMATION_ID,
  anchorInLine,
  buildEffectsPrompts,
  buildTargetedClefPrompt,
  checkEffects,
  clefPrompt,
  dropHtmlAnimations,
  dropPictures,
  effectsCachePrefix,
  filterEffectsOffHtmlWindows,
  hydrateEffectLineIds,
  mergeEffects,
  momentRows,
  parseEffects,
  parsePlainEffects,
  sanitizeHtmlAnimations,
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

describe('effects call: experimental cost flags', () => {
  const f = read('__fixtures__/effects-reference.json');
  const trimmed = read('../plan/__fixtures__/trimmed-reference.json');
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const clef = mapToOutput(read('../clef/__fixtures__/profile-reference.json').source_profile, made.tm);
  const input = (opts: { lineIdOnly?: boolean; expMediaPrompt?: boolean } = {}) => ({
    registry: buildRegistry({ level: 'heavy' }),
    words: made.sub.words,
    eventlog: made.eventlog,
    cuts: f.cuts,
    tm: made.tm,
    clef,
    moodToText: true,
    ...opts,
  });

  it('switches script_reference to line_id only when lineIdOnly is true and hydrates it back', () => {
    const off = buildEffectsPrompts(input());
    const on = buildEffectsPrompts(input({ lineIdOnly: true }));

    expect(off.plain).toBe(f.prompt);
    expect(on.plain).toContain('"line_id": "<the transcript line id it belongs to, e.g. s12>"');
    expect(on.plain).not.toContain('"script_reference":');

    const transcriptText = 's1 [0.5-2.0]: Hello world.\ns2 [2.5-5.0]: Second line here.';
    const hydrated = hydrateEffectLineIds(
      [
        { line_id: 's2', effect_id: 'tr_whip', start: 2.5, end: 2.7 },
        { script_reference: 's1 [0.5-2.0]: Hello world.', line_id: 's2', effect_id: 'f_hero', start: 0.5, end: 2.0 },
      ],
      transcriptText
    );
    expect(hydrated[0].script_reference).toBe('s2 [2.5-5.0]: Second line here.');
    expect(hydrated[1].script_reference).toBe('s1 [0.5-2.0]: Hello world.');
  });

  it('returns the static prefix before TRANSCRIPT for prompt caching', () => {
    const built = buildEffectsPrompts(input());
    const prefix = effectsCachePrefix(built.plain);
    expect(prefix).toBeDefined();
    expect(built.plain.startsWith(prefix!)).toBe(true);
    expect(prefix).not.toContain('TRANSCRIPT (times in seconds):');
    expect(prefix).toContain('RULES');
  });

  it('builds a targeted Clef prompt referencing ALREADY PLANNED items without duplicating full RULES', () => {
    const built = buildEffectsPrompts(input({ lineIdOnly: true }));
    const targeted = buildTargetedClefPrompt(built, [{ effect_id: 'tr_whip', start: 3.0, end: 3.2 }], { lineIdOnly: true });
    expect(targeted).toContain('ALREADY PLANNED');
    expect(targeted).toContain('- 3-3.2 s: tr_whip');
    expect(targeted).toContain('"line_id":');
    expect(targeted).not.toContain('STILL STRETCHES');
  });
});

describe('effects call: html_animation (Phase 2.5)', () => {
  const f = read('__fixtures__/effects-reference.json');
  const trimmed = read('../plan/__fixtures__/trimmed-reference.json');
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const clef = mapToOutput(read('../clef/__fixtures__/profile-reference.json').source_profile, made.tm);
  const registryWithHtml = () => {
    const base = buildRegistry({ level: 'heavy' });
    const allowed = new Map(base.allowed);
    allowed.set(HTML_ANIMATION_ID, { describe: 'html animation', minS: 2.0, maxS: 6.0, maxPerVideo: 18, gapS: 0 });
    return { ...base, allowed };
  };
  const promptInput = (opts: { htmlAnimation?: boolean; expMediaPrompt?: boolean; lineIdOnly?: boolean } = {}) => ({
    registry: buildRegistry({ level: 'heavy' }),
    words: made.sub.words,
    eventlog: made.eventlog,
    cuts: f.cuts,
    tm: made.tm,
    clef,
    moodToText: true,
    ...opts,
  });
  const htmlItem = (start: number, duration_s: unknown, creative_direction: unknown, extra: object = {}): EffectItem => ({
    effect_id: HTML_ANIMATION_ID,
    start,
    end: typeof start === 'number' && typeof duration_s === 'number' ? start + duration_s : start + 3,
    duration_s: duration_s as number,
    creative_direction: creative_direction as string,
    reason: 'illustrates concept',
    ...extra,
  });

  it('keeps html_animation outside CONTENT, omits html_animation instructions from plain/clef/targeted prompts, and stays byte-identical', () => {
    expect(Object.keys(CONTENT)).toEqual(['icon', 'animated_clip']);
    expect(dropPictures([htmlItem(2, 3, 'Kept by dropPictures'), { effect_id: 'icon', start: 6, end: 7, visual: 'clock' }]).map((e) => e.effect_id)).toEqual([
      HTML_ANIMATION_ID,
    ]);

    const baseDefault = buildEffectsPrompts(promptInput());
    const offDefault = buildEffectsPrompts(promptInput({ htmlAnimation: false }));
    const onFlag = buildEffectsPrompts(promptInput({ htmlAnimation: true }));
    expect(offDefault.plain).toBe(baseDefault.plain);
    expect(offDefault.clef).toBe(baseDefault.clef);
    expect(onFlag.plain).toBe(baseDefault.plain);
    expect(onFlag.clef).toBe(baseDefault.clef);

    const onRegistry = buildEffectsPrompts({
      ...promptInput({ htmlAnimation: true }),
      registry: buildRegistry({ level: 'heavy', switches: { html_animations: true }, capabilities: { effects: ['tr_whip', HTML_ANIMATION_ID] } }),
    });
    expect(onRegistry.plain).not.toContain('html_animation');
    expect(onRegistry.plain).not.toContain('HTML CANVAS ANIMATIONS');
    expect(onRegistry.plain).not.toContain('"duration_s"');
    expect(onRegistry.plain).not.toContain('"creative_direction"');
    expect(onRegistry.clef ?? '').not.toContain('html_animation');
    expect(onRegistry.clef ?? '').not.toContain('HTML CANVAS ANIMATIONS');

    const expDefault = buildEffectsPrompts(promptInput({ expMediaPrompt: true }));
    const expOn = buildEffectsPrompts(promptInput({ expMediaPrompt: true, htmlAnimation: true }));
    expect(expOn.plain).toBe(expDefault.plain);
    expect(expOn.clef).toBe(expDefault.clef);
    expect(expOn.plain).not.toContain('html_animation');
    expect(expOn.plain).not.toContain('HTML CANVAS ANIMATIONS');
    expect(expOn.plain).not.toContain('An html_animation (see below) may replace a picture');
  });

  it('omits html_animation across experimental flags and targeted Clef prompts while preserving cache prefix and line_id hydration', () => {
    const noPicsHtml = buildEffectsPrompts({
      ...promptInput({ htmlAnimation: true }),
      registry: buildRegistry({ level: 'heavy', switches: { pictures: false, html_animations: true }, capabilities: { effects: [HTML_ANIMATION_ID] } }),
    });
    expect(noPicsHtml.plain).not.toContain('HTML CANVAS ANIMATIONS');
    expect(noPicsHtml.plain).not.toContain('html_animation');
    expect(noPicsHtml.plain).toContain('"effect_id": "<an effect_id from the menu>"');
    expect(noPicsHtml.plain).not.toContain('"visual":');
    const noPicsTargeted = buildTargetedClefPrompt(noPicsHtml, [{ effect_id: 'tr_whip', start: 3.0, end: 3.2 }], { htmlAnimation: true });
    expect(noPicsTargeted).not.toContain('HTML CANVAS ANIMATIONS');
    expect(noPicsTargeted).not.toContain('html_animation');
    expect(noPicsTargeted).toContain('"effect_id": "<an effect_id from the menu>"');
    expect(noPicsTargeted).not.toContain('"visual":');

    const built = buildEffectsPrompts(promptInput({ htmlAnimation: true, expMediaPrompt: true, lineIdOnly: true }));
    expect(built.plain).not.toContain('HTML CANVAS ANIMATIONS');
    expect(built.plain).not.toContain('html_animation');
    expect(built.plain).toContain('TARGET (best effort, not forced)');
    expect(built.plain).toContain('"effect_id": "<an effect_id from the menu, or icon, or animated_clip>"');
    expect(built.plain).not.toContain('"duration_s"');
    expect(built.plain).not.toContain('"creative_direction"');
    expect(built.clef).not.toBeNull();

    const plainPrefix = effectsCachePrefix(built.plain);
    const clefPrefix = effectsCachePrefix(built.clef!);
    expect(plainPrefix).toBeDefined();
    expect(clefPrefix).toBe(plainPrefix);

    const targeted = buildTargetedClefPrompt(built, [{ effect_id: 'tr_whip', start: 3.0, end: 3.2 }], {
      lineIdOnly: true,
      expMediaPrompt: true,
      htmlAnimation: true,
    });
    expect(targeted).not.toContain('HTML CANVAS ANIMATIONS');
    expect(targeted).not.toContain('html_animation');
    expect(targeted).toContain('"effect_id": "<an effect_id from the menu>"');
    expect(targeted).not.toContain('"duration_s"');
    expect(targeted).not.toContain('"creative_direction"');

    const targetedWithMood = buildTargetedClefPrompt(
      { ...built, mood: true, moodText: 'KNOWN MOOD:\n- sarcastic: 0-10 s' },
      [{ effect_id: 'tr_whip', start: 3.0, end: 3.2 }],
      { lineIdOnly: true, expMediaPrompt: true, htmlAnimation: true }
    );
    expect(targetedWithMood).not.toContain('HTML CANVAS ANIMATIONS');
    expect(targetedWithMood).not.toContain('html_animation');
    expect(targetedWithMood).toContain('"effect_id": "<an effect_id from the menu, or icon, or animated_clip>"');
    expect(targetedWithMood).not.toContain('"duration_s"');
    expect(targetedWithMood).not.toContain('"creative_direction"');

    const transcriptText = 's1 [0.5-2.0]: Put your phone away before bed.';
    const hydrated = hydrateEffectLineIds(
      [
        {
          line_id: 's1',
          effect_id: 'tr_whip',
          anchor: 'phone away',
          start: 1.0,
          end: 1.2,
        },
      ],
      transcriptText
    );
    expect(hydrated[0]).toMatchObject({
      script_reference: 's1 [0.5-2.0]: Put your phone away before bed.',
    });
  });

  it('injects htmlAnimationWindows into ACTIVITY, NO PICTURE, STILL STRETCHES, and expMediaPrompt note', () => {
    const base = buildEffectsPrompts(promptInput());
    expect(base.stretches.length).toBeGreaterThan(0);
    const [sa, sb] = base.stretches[0];
    const built = buildEffectsPrompts({
      ...promptInput({ expMediaPrompt: true }),
      htmlAnimationWindows: [
        [sa, sb],
        [5, 5],
        [9, 7],
      ],
    });

    expect(built.context.activity).toContainEqual([sa, sb, 'html animation']);
    expect(built.context.activity.some(([, , what], idx, arr) => idx > 0 && arr[idx - 1][0] > arr[idx][0])).toBe(false);
    expect(built.plain).toContain(`${sa}-${sb} s: html animation`);
    expect(built.context.noPicture).toContainEqual([sa, sb]);
    expect(built.plain).toContain(`- no picture: ${sa.toFixed(1)}-${sb.toFixed(1)} s`);
    expect(built.stretches.some(([x, y]) => Math.abs(x - sa) < 0.01 && Math.abs(y - sb) < 0.01)).toBe(false);
    expect(built.plain).toContain(
      'Note: 1 HTML canvas animation(s) are already placed (listed in ACTIVITY); only add icons or animated clips if separate strong moments remain.'
    );
    expect(built.plain).not.toContain('HTML CANVAS ANIMATIONS');
    expect(built.plain).not.toContain('html_animation');

    const expNoWindows = buildEffectsPrompts({ ...promptInput({ expMediaPrompt: true }), htmlAnimationWindows: [] });
    expect(expNoWindows.plain).not.toContain('HTML canvas animation(s) are already placed');

    const noPics = buildEffectsPrompts({
      ...promptInput(),
      registry: buildRegistry({ level: 'heavy', switches: { pictures: false } }),
      htmlAnimationWindows: [[sa, sb]],
    });
    expect(noPics.context.noPicture).toEqual([]);
    expect(noPics.context.activity).toContainEqual([sa, sb, 'html animation']);
    expect(noPics.stretches.some(([x, y]) => Math.abs(x - sa) < 0.01 && Math.abs(y - sb) < 0.01)).toBe(false);

    const noLayoutBuilt = buildEffectsPrompts({
      ...promptInput(),
      eventlog: { video: { duration_ms: 14000 }, activity_map: [], facecam_track: [] } as unknown as typeof made.eventlog,
      htmlAnimationWindows: [[3, 11]],
    });
    expect(noLayoutBuilt.context.activity).toContainEqual([3, 11, 'html animation']);
    expect(noLayoutBuilt.stretches).toEqual([]);
  });

  it('clamps duration_s to [2.0, 6.0] and drops missing, string, 0, negative duration_s or empty creative_direction', () => {
    const ctx: EffectsContext = { registry: registryWithHtml(), activity: [], noPicture: [] };
    const log = new CandidatesLog();
    const got = sanitizeHtmlAnimations(
      [
        htmlItem(2, 1.2, 'Short scene'),
        htmlItem(6, 6.5, 'Long scene'),
        htmlItem(14, undefined, 'Missing'),
        htmlItem(18, '3.0', 'String'),
        htmlItem(22, 0, 'Zero'),
        htmlItem(26, -1, 'Negative'),
        htmlItem(30, 3.0, '   '),
        htmlItem(34, 3.0, undefined),
      ],
      ctx,
      log
    );

    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ start: 2, end: 4, duration_s: 2, creative_direction: 'Short scene' });
    expect(got[1]).toMatchObject({ start: 6, end: 12, duration_s: 6, creative_direction: 'Long scene' });
    expect(log.rows).toHaveLength(6);
    expect(JSON.stringify(log.rows)).not.toContain('Short scene');
    expect(JSON.stringify(log.rows)).not.toContain('Missing');
  });

  it('drops html_animation on active ACTIVITY overlap, keeps items in top-band NO PICTURE, and prevents overlaps without rigid 8s gap', () => {
    const ctx: EffectsContext = {
      registry: registryWithHtml(),
      activity: [[15, 19, 'drawing']],
      noPicture: [[0, 6]],
      durationS: 30,
      words: [{ text: 'phone', startMs: 4150, endMs: 4500, type: 'word' }],
    };
    const log = new CandidatesLog();
    const got = sanitizeHtmlAnimations(
      [
        htmlItem(4.4, 3.0, 'Early calm hook', { anchor: 'phone' }), // snaps to 4.0 -> [4, 7], inside NO PICTURE [0, 6]
        htmlItem(6.5, 2.5, 'Overlaps first'), // overlaps [4, 7] -> dropped
        htmlItem(7.2, 2.5, 'Close non-overlapping'), // gap 0.2 s, no rigid 8 s gap -> kept [7.2, 9.7]
        htmlItem(14.0, 3.0, 'Hits drawing'), // overlaps ACTIVITY [15, 19] -> dropped
        htmlItem(27.0, 4.0, 'Clamped to end'), // clamped to [27, 30] -> duration_s 3.0 -> kept
        htmlItem(28.5, 3.0, 'Too short at end'), // remaining 1.5 s < 2.0 -> dropped
      ],
      ctx,
      log
    );

    expect(got.map((e) => [e.start, e.end, e.duration_s])).toEqual([
      [4, 7, 3],
      [7.2, 9.7, 2.5],
      [27, 30, 3],
    ]);
    expect(log.rows.map((r) => r.candidates[0].reason)).toEqual([
      'html_animation_on_activity',
      'html_animation_too_short_at_end',
      'html_animation_overlap',
    ]);
    expect(JSON.stringify(log.rows)).not.toContain('Overlaps first');
    expect(JSON.stringify(log.rows)).not.toContain('Hits drawing');
  });

  it('drops html_animation when not allowed in registry and handles mergeEffects + checkEffects without requiring visual', () => {
    const disabledCtx: EffectsContext = { registry: buildRegistry({ level: 'heavy' }), activity: [], noPicture: [] };
    expect(sanitizeHtmlAnimations([htmlItem(2, 3, 'Should drop')], disabledCtx)).toEqual([]);

    const ctx: EffectsContext = { registry: registryWithHtml(), activity: [[12, 14, 'drawing']], noPicture: [[0, 6]] };
    const log = new CandidatesLog();
    const merged = mergeEffects(
      [htmlItem(1, 3, 'Plain in no-picture')],
      [
        htmlItem(4.5, 2.5, 'Clef valid close'),
        htmlItem(3.5, 2.5, 'Clef overlaps plain'),
        htmlItem(12.5, 2.5, 'Clef hits activity'),
      ],
      [[0, 30]],
      ctx,
      false,
      '',
      log
    );
    expect(merged.merged.map((e) => [e.start, e.end, e.duration_s])).toEqual([
      [1, 4, 3],
      [4.5, 7, 2.5],
    ]);
    const overlapRow = log.rows.find((r) => r.point === 'effect_merge' && r.subject.source === 'clef' && r.subject.index === 2);
    expect(overlapRow?.candidates[0].reason).toBe('html_animation_overlap');
    expect(checkEffects(merged.merged, ctx)).toEqual([]);
    expect(JSON.stringify(log.rows)).not.toContain('Clef valid close');
    expect(JSON.stringify(log.rows)).not.toContain('Plain in no-picture');

    const badProblems = checkEffects(
      [
        htmlItem(1, 0, 'Zero duration'),
        htmlItem(5, 3, '  '),
        htmlItem(11, 3, 'On drawing'),
        htmlItem(12, 3, 'Overlaps prev'),
      ],
      ctx
    );
    expect(badProblems.length).toBeGreaterThanOrEqual(4);
    expect(badProblems.some((p) => p.includes('closer than 0 s apart'))).toBe(false);
    expect(JSON.stringify(badProblems)).not.toContain('Zero duration');
  });

  it('dropHtmlAnimations removes html_animation while preserving other effects and logs reason without creative_direction', () => {
    const log = new CandidatesLog();
    const items: EffectItem[] = [
      { effect_id: 'tr_whip', start: 2, end: 2.2 },
      htmlItem(4, 3, 'Secret visual prompt'),
      { effect_id: 'icon', start: 9, end: 10.2, visual: 'clock' },
    ];
    const kept = dropHtmlAnimations(items, log);
    expect(kept.map((e) => e.effect_id)).toEqual(['tr_whip', 'icon']);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0].candidates[0].reason).toBe('html_animation_disabled');
    expect(JSON.stringify(log.rows)).not.toContain('Secret visual prompt');
  });

  it('filterEffectsOffHtmlWindows drops non-facecam overlapping effects while keeping facecam moves and non-overlapping effects', () => {
    const registry = buildRegistry({ level: 'heavy' });
    const facecamIds = registry.layers.get('facecam');
    const log = new CandidatesLog();
    const items: EffectItem[] = [
      { effect_id: 'v_push_in', start: 4.5, end: 6.0 },
      { effect_id: 'icon', start: 6.995, end: 8.2, visual: 'chart' },
      { effect_id: 'f_dodge', start: 5.0, end: 6.5 },
      { effect_id: 'v_spotlight', start: 8.0, end: 10.0 },
      { effect_id: 'tr_whip', start: 1.5, end: 2.0 },
      { effect_id: 'v_zoom_out' },
    ];
    const kept = filterEffectsOffHtmlWindows(
      items,
      [
        [4.0, 7.0],
        [10.0, 10.0],
        [Number.NaN, 12.0],
      ],
      facecamIds,
      log
    );

    expect(kept).toEqual([
      { effect_id: 'f_dodge', start: 5.0, end: 6.5 },
      { effect_id: 'v_spotlight', start: 8.0, end: 10.0 },
      { effect_id: 'tr_whip', start: 1.5, end: 2.0 },
      { effect_id: 'v_zoom_out' },
    ]);
    expect(log.rows).toHaveLength(2);
    expect(log.rows.map((r) => [r.point, r.subject.effect_id, r.subject.index, r.candidates[0].reason])).toEqual([
      ['effect_check', 'v_push_in', 1, 'on_activity'],
      ['effect_check', 'icon', 2, 'on_activity'],
    ]);
    expect(filterEffectsOffHtmlWindows(items, [])).toBe(items);
  });
});

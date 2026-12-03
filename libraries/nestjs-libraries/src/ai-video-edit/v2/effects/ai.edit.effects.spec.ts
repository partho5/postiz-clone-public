// TS2-09: the effects call against the sim. Golden: the two proof runs' trimmed inputs, event log, cuts and Clef profile give the prompts the
// sim's `run.py` sends (byte for byte), and the run's saved plain and Clef answers give the merged effects the sim saved
// (`to-build/golden/print_effects_prompt.py run <name>` / `parse`). No network: the model is never called here.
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
  mergeEffects,
  momentRows,
  parseEffects,
  parsePlainEffects,
  transcriptLine,
} from './ai.edit.effects';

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

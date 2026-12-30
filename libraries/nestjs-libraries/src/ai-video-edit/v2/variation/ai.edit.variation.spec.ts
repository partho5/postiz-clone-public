// TS2-11: the variation call against the sim. Golden: the two proof runs' trimmed inputs and saved text and effects answers give the core items,
// the options and the prompt the sim's `run-variation.py` sends (byte for byte), and the run's saved answer gives the validated items and notes
// the sim saved in its decisions.json (`to-build/golden/print_variation.py run <name>` / `vectors`). No network: the model is never called here.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AnswerError, answerJson } from '../py/answer';
import { layoutOf } from '../effects/ai.edit.effects';
import { punchTimes } from '../layout/ai.edit.layout';
import { parseCuts, trimmedInputs } from '../plan/ai.edit.plan.inputs';
import { modelText } from '../plan/ai.edit.transcript';
import { loadReplayRun } from '../replay/ai.edit.replay';
import { parseOverlays } from '../text/ai.edit.text';
import { CONTRACT_MIRROR } from '../data/contract.mirror';
import { COLOR_NAMES } from '../registry/ai.edit.registry.constants';
import {
  Options,
  VariationItem,
  applyChoices,
  buildVariationPrompt,
  coreItems,
  describe as describeItem,
  groupOf,
  keepMotionGaps,
  knownItems,
  lookWords,
  numberOf,
  optionsFor,
  optionsText,
  parseChoices,
  phoneTextOptions,
  prepareVariation,
  validateChoice,
  variationOf,
} from './ai.edit.variation';
import { CandidatesLog } from '../trace/ai.edit.candidates';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`, the parsed JSON cannot tell it from `41`: only a note in the trace differs by it
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

describe.each(['reference', 'newest'] as const)('variation call: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/variation-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  // the reference log has no chapters: the sim read them from its fixture, the phone's request carries them
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const answers = loadReplayRun(run);
  const overlays = parseOverlays(answers.replayAnswer('text'));
  const effects = answerJson(answers.replayAnswer('effects'), 'effects') as Array<{ [key: string]: unknown }>;
  const input = () => ({
    overlays,
    effects,
    words: made.sub.words,
    layout: layoutOf(made.eventlog, made.sub.words),
    punchMs: punchTimes(f.cuts, made.tm),
    limitS: f.idle_gap_max_s,
  });
  const text = phoneTextOptions(f.capabilities);

  it('takes the text looks and motions the phone sent as the sim reads them from the phone code', () => {
    expect(text).toEqual(f.text_options);
  });

  it('makes the core items the sim makes: ids, word timing, kept model times, order', () => {
    const notes: string[] = [];
    const core = coreItems(input(), notes);

    expect(floats(plain(core))).toEqual(floats(f.core_items));
    expect(floats(notes)).toEqual(floats(f.timing_notes));
  });

  it('makes the same options and the prompt the sim sends, byte for byte', () => {
    const { items, options, prompt } = prepareVariation(coreItems(input(), []), text);

    expect([...options].map(([id, o]) => [id, o])).toEqual(f.options);
    expect(items.map((i) => i.id)).toEqual(f.options.map(([id]: [string]) => id));
    expect(prompt).toBe(f.prompt);
  });

  it('applies the run\'s saved answer to the items the sim saved, with its notes', () => {
    const { items, options } = prepareVariation(coreItems(input(), []), text);
    const notes: string[] = [];
    applyChoices(items, options, parseChoices(answers.replayAnswer('variation')), notes);

    expect(floats(plain(items))).toEqual(floats(f.items));
    expect(notes).toEqual(f.variation_notes);
  });

  it('keeps the contract\'s palette and colour names the plan reads', () => {
    expect(CONTRACT_MIRROR.palette.multi).toEqual(f.palette);
    expect(COLOR_NAMES).toEqual(f.color_names);
  });

  it('keeps the model time of a moved motion effect when the move would open a still stretch, as the sim', () => {
    const { layout, punchMs, limitS } = input();

    for (const c of f.keep_cases) {
      const notes: string[] = [];
      const out = keepMotionGaps(plain(c.in) as VariationItem[], notes, layout, punchMs, limitS);

      expect(plain(out)).toEqual(c.out);
      expect(notes).toEqual(c.notes);
    }
  });

  it('leaves the items as they are when the layout cannot be read', () => {
    const items = plain(f.keep_cases[0].in) as VariationItem[];

    expect(keepMotionGaps(items, [], null, [], 4)).toEqual(f.keep_cases[0].in);
  });
});

describe('variation call: the sim\'s own helpers on made-up input (golden)', () => {
  const f = read('__fixtures__/variation-vectors.json');

  it('reads a number as the sim does: finite numbers and number strings, never a bool or other text', () => {
    for (const { value, out } of f.number) {
      expect(numberOf(value)).toBe(out);
    }
  });

  it('keeps allowed values, clamps numbers into their range and writes the same notes', () => {
    const opts: Options = { look: ['a', 'b'], n: { range: [0.5, 2] }, m: { range: [0.3, 0.7] }, z: ['x'] };

    for (const { choice, out, notes } of f.validate) {
      const got: string[] = [];

      expect(validateChoice({ id: 'e1' }, opts, choice, got)).toEqual(out);
      expect(got).toEqual(notes);
    }
  });

  it('writes the options as text the sim does', () => {
    for (const { opts, text } of f.options_text) {
      expect(optionsText(opts as Options)).toBe(text);
    }
  });

  it('describes every text look in the sim\'s words', () => {
    for (const style of CONTRACT_MIRROR.text_styles) {
      expect(lookWords(style)).toBe(f.look_words[style.id]);
    }
    expect(Object.keys(f.look_words)).toEqual(CONTRACT_MIRROR.text_styles.map((s) => s.id));
  });

  it('describes and groups an item as the sim does', () => {
    for (const { item, text, group } of f.describe) {
      expect(describeItem(item)).toBe(text);
      expect(groupOf(item)).toBe(group);
    }
  });

  it('removes the sentence about pace from a registry text', () => {
    for (const { in: input, out } of f.model_text) {
      expect(modelText(input)).toBe(out);
    }
  });

  it('takes the phone\'s lists, and the legacy motions and the shipped looks with a background when it sent none', () => {
    expect(phoneTextOptions(f.capabilities)).toEqual(f.text_options);
    const none = phoneTextOptions(null);

    // owner, 2026-12-04 (HL1): only a look with a box or a bar is offered; sticker, 3d, glow and gradient never are
    expect(none.looks).toEqual(['label_pill', 'highlighter']);
    expect(none.entry).toEqual(['pop', 'stamp', 'slide_up', 'word_by_word', 'sweep']);
    expect(none.hold).toEqual(['none']);
    expect(none.exit).toEqual([]);
    expect(phoneTextOptions({ text_styles: ['glow', 'highlighter', 'nope'], text_motions: ['hold_float', 'exit_fade', 'fade'] })).toEqual({
      looks: ['highlighter'],
      entry: ['pop', 'stamp', 'slide_up', 'word_by_word', 'sweep', 'fade'],
      hold: ['none', 'float'],
      exit: ['fade'],
    });
  });
});

describe('variation call: the answer and the stored result', () => {
  it('reads the choices by item id and ignores what is no object or has no text id', () => {
    const choices = parseChoices('Here:\n{"choices": [{"id": "e1", "a": 1}, "x", {"id": 3}, {"no": 1}, {"id": "t1", "why": "w"}]}');

    expect([...choices.keys()]).toEqual(['e1', 't1']);
    expect(parseChoices('{"choices": {"a": 1}}').size).toBe(0);
    expect(parseChoices('{"choices": "text"}').size).toBe(0);
  });

  it('refuses an answer with no JSON or no choices list, so the call is made again (Q14)', () => {
    for (const bad of ['Sorry', '{"effects": []}', '{"choices": 5}', '{"choices": null}', '{"choices": [}', '[1]']) {
      expect(() => parseChoices(bad)).toThrow(AnswerError);
    }
  });

  it('gives an item with no choice, or an empty one, its defaults and a note', () => {
    const items: VariationItem[] = [
      { id: 'e1', kind: 'effect', effect_id: 'v_push_in', start: 1, end: 2 },
      { id: 'e2', kind: 'effect', effect_id: 'v_push_in', start: 3, end: 4 },
    ];
    const options = new Map(items.map((i) => [i.id, optionsFor(i, phoneTextOptions(null))] as const));
    const notes: string[] = [];
    applyChoices(items, options, parseChoices('{"choices": [{"id": "e2"}]}'), notes);

    expect(items.map((i) => i.variation)).toEqual([{}, {}]);
    expect(items.map((i) => i.variation_why)).toEqual(['', '']);
    expect(notes).toEqual(['e1: no choice given, defaults kept', 'e2: no choice given, defaults kept']);
  });

  it('offers a picture only its size and entry time, and never offers a code-owned param', () => {
    const picture = optionsFor({ kind: 'icon', effect_id: 'icon' }, phoneTextOptions(null));

    expect(Object.keys(picture)).toEqual(['size', 'entry_ms']);
    expect(picture.size).toEqual(['supporting', 'key']);
    for (const [effectId, owned] of [['tr_zoom_blur', ['scale_to', 'arrive_from', 'in_ms', 'blur']], ['f_step_aside', ['direction', 'pace']]] as const) {
      const options = optionsFor({ kind: 'effect', effect_id: effectId }, phoneTextOptions(null));

      for (const name of owned) {
        expect(Object.keys(options)).not.toContain(name);
      }
    }
  });

  it('leaves an effect the contract does not know out of the prompt', () => {
    const items: VariationItem[] = [
      { id: 'e1', kind: 'effect', effect_id: 'not_an_effect', start: 1, end: 2 },
      { id: 'e2', kind: 'effect', effect_id: 'v_push_in', start: 3, end: 4 },
    ];
    const { items: known, prompt } = prepareVariation(items, phoneTextOptions(null));

    expect(known.map((i) => i.id)).toEqual(['e2']);
    expect(knownItems(items)).toEqual(known);
    expect(prompt).not.toContain('not_an_effect');
    expect(buildVariationPrompt(known, new Map([['e2', optionsFor(known[0], phoneTextOptions(null))]]), phoneTextOptions(null))).toBe(prompt);
  });

  it('leaves an effect with no effect id or no times out of the items, and keeps the numbers of the others', () => {
    const notes: string[] = [];
    const items = coreItems(
      {
        overlays: [],
        effects: [{ start: 1, end: 2 }, { effect_id: 'v_push_in', start: 'x', end: 2 }, { effect_id: 'v_push_in', start: 3, end: 4 }],
        words: [],
        layout: null,
        punchMs: [],
        limitS: 4,
      },
      notes
    );

    expect(items.map((i) => i.id)).toEqual(['e3']);
  });

  it('reads the stored answer back, or null for anything else', () => {
    const kept = { palette: ['#FF3B30'], color_names: { '#FF3B30': 'red' }, items: [] as VariationItem[], timing_notes: [] as string[], variation_notes: [] as string[] };

    expect(variationOf(kept)).toBe(kept);
    expect(variationOf(null)).toBeNull();
    expect(variationOf({ items: [] })).toBeNull();
  });

  it('skips html_animation across optionsFor, coreItems, knownItems, buildVariationPrompt and applyChoices without changing other effects', () => {
    const text = phoneTextOptions(null);
    expect(optionsFor({ kind: 'effect', effect_id: 'html_animation' }, text)).toEqual({});
    expect(Object.keys(optionsFor({ kind: 'effect', effect_id: 'b_roll' }, text))).toEqual(['clip_in_ms', 'fade_ms']);

    const coreLog = new CandidatesLog();
    const timingNotes: string[] = [];
    const fromCore = coreItems(
      {
        overlays: [],
        effects: [
          { effect_id: 'html_animation', start: 1, end: 4, reason: 'custom anim', anchor: 'clock' },
          { effect_id: 'v_push_in', start: 5, end: 7, reason: 'push' },
        ],
        words: [],
        layout: null,
        punchMs: [],
        limitS: 4,
      },
      timingNotes,
      coreLog
    );
    expect(fromCore.map((i) => [i.id, i.effect_id])).toEqual([['e2', 'v_push_in']]);
    expect(timingNotes).toEqual(['e2: anchor None not found in the subtitles, model time 5-7 kept']);
    expect(coreLog.rows.map((r) => [r.point, r.subject.id, r.subject.effect_id, r.candidates[0].reason])).toEqual([
      ['variation_core', 'e1', 'html_animation', 'code_owned'],
    ]);

    const htmlItem: VariationItem = { id: 'e1', kind: 'effect', effect_id: 'html_animation', start: 1, end: 4, reason: 'custom anim' };
    const pushItem: VariationItem = { id: 'e2', kind: 'effect', effect_id: 'v_push_in', start: 5, end: 7, reason: 'push' };
    const raw = [htmlItem, pushItem];

    const knownLog = new CandidatesLog();
    expect(knownItems(raw, knownLog)).toEqual([pushItem]);
    expect(knownLog.rows.map((r) => [r.point, r.subject.id, r.candidates[0].reason])).toEqual([
      ['variation_core', 'e1', 'code_owned'],
    ]);

    const prepared = prepareVariation(raw, text);
    expect(prepared.items).toEqual([pushItem]);
    expect(prepared.options.has('e1')).toBe(false);
    expect(prepared.prompt).not.toContain('html_animation');
    expect(prepared.prompt).not.toContain('clip_in_ms');
    expect(prepared.prompt).not.toContain('fade_ms');

    const directPrompt = buildVariationPrompt(
      raw,
      new Map([
        ['e1', { clip_in_ms: { range: [0, 600000] }, fade_ms: { range: [0, 300] } }],
        ['e2', optionsFor(pushItem, text)],
      ]),
      text
    );
    expect(directPrompt).toBe(prepared.prompt);

    const choiceNotes: string[] = [];
    applyChoices(
      raw,
      new Map([['e2', optionsFor(pushItem, text)]]),
      parseChoices('{"choices": [{"id": "e1", "fade_ms": 200, "why": "should ignore"}]}'),
      choiceNotes
    );
    expect(htmlItem.variation).toBeUndefined();
    expect(htmlItem.variation_why).toBeUndefined();
    expect(choiceNotes).toEqual(['e2: no choice given, defaults kept']);
  });
});

// TSD-04: the candidates log of the variation. It only writes down: every output equals the run without a log, on both proof runs; each point gives
// its rows with the reason codes.
describe.each(['reference', 'newest'] as const)('variation call: the candidates log changes nothing on the %s proof run (TSD-04)', (run) => {
  const f = read(`__fixtures__/variation-${run}.json`);
  const trimmed = read(`../plan/__fixtures__/trimmed-${run}.json`);
  const made = trimmedInputs(parseCuts(trimmed.cuts), trimmed.source);
  if (f.chapters && !made.eventlog.chapters) {
    made.eventlog.chapters = f.chapters;
  }
  const answers = loadReplayRun(run);
  const input = () => ({
    overlays: parseOverlays(answers.replayAnswer('text')),
    effects: answerJson(answers.replayAnswer('effects'), 'effects') as Array<{ [key: string]: unknown }>,
    words: made.sub.words,
    layout: layoutOf(made.eventlog, made.sub.words),
    punchMs: punchTimes(f.cuts, made.tm),
    limitS: f.idle_gap_max_s,
  });
  const text = phoneTextOptions(f.capabilities);
  const whole = (log?: CandidatesLog) => {
    const timing: string[] = [];
    const core = coreItems(input(), timing, log);
    const { items, options, prompt } = prepareVariation(core, text, log);
    const notes: string[] = [];
    applyChoices(items, options, parseChoices(answers.replayAnswer('variation')), notes, log);
    return plain({ items, options: [...options], prompt, timing, notes });
  };

  it('gives the same items, options, prompt and notes with and without a log', () => {
    const log = new CandidatesLog();

    expect(whole(log)).toEqual(whole());
    expect(floats(whole(log).items)).toEqual(floats(f.items));
    expect(log.rows.length).toBeGreaterThan(0);
  });

  it('writes one variation_choice row per item, the options offered and what each became', () => {
    const log = new CandidatesLog();
    const out = whole(log);
    const choices = log.rows.filter((r) => r.point === 'variation_choice');

    expect(choices.map((r) => r.subject.id)).toEqual(out.items.map((i: VariationItem) => i.id));
    for (const r of choices) {
      const item = out.items.find((i: VariationItem) => i.id === r.subject.id);
      for (const c of r.candidates.filter((x) => x.ok)) {
        expect(item.variation[c.id]).toEqual((c.detail as { used: unknown }).used);
      }
    }
    // every effect item says which of its registry params were offered and which code owns
    expect(log.rows.filter((r) => r.point === 'variation_options').length).toBe(out.items.filter((i: VariationItem) => i.kind === 'effect').length);
  });

  it('writes a variation_motion_gap row for every moved motion effect of the keep cases, with the still time of both', () => {
    const { layout, punchMs, limitS } = input();
    for (const c of f.keep_cases) {
      const log = new CandidatesLog();
      const out = keepMotionGaps(plain(c.in) as VariationItem[], [], layout, punchMs, limitS, log);

      expect(plain(out)).toEqual(c.out);
      const moved = (c.in as VariationItem[]).filter((i) => i.kind === 'effect' && 'model_start' in i);
      expect(log.rows.filter((r) => r.point === 'variation_motion_gap')).toHaveLength(moved.length);
      for (const r of log.rows) {
        const kept = c.notes.some((n: string) => n.startsWith(`${r.subject.id}:`));
        expect(r.picked).toBe(kept ? 'model_time' : 'word_time');
        expect(r.candidates.map((x) => x.id)).toEqual(['word_time', 'model_time']);
      }
    }
  });
});

describe('variation call: the candidates log at each point (TSD-04)', () => {
  const opts: Options = { look: ['a', 'b'], n: { range: [0.5, 2] }, m: { range: [0.3, 0.7] }, z: ['x'] };

  it('validateChoice: not_allowed, clamped, not_a_number, not_given and not_offered, the output as without a log', () => {
    const choice = { look: 'c', n: 5, m: 'many', z: 'x', size: 'huge', why: 'because' };
    const log = new CandidatesLog();
    const notes: string[] = [];
    const got = validateChoice({ id: 'e1' }, opts, choice, notes, log);
    const bare: string[] = [];

    expect(got).toEqual(validateChoice({ id: 'e1' }, opts, choice, bare));
    expect(notes).toEqual(bare);
    expect(log.rows).toHaveLength(1);
    const row = log.rows[0];
    expect(row).toMatchObject({ point: 'variation_choice', subject: { id: 'e1', why: 'because' }, picked: 'e1' });
    expect(row.candidates.map((c) => [c.id, c.ok, c.reason])).toEqual([
      ['look', false, 'not_allowed'],
      ['n', true, 'clamped'],
      ['m', false, 'not_a_number'],
      ['z', true, undefined],
      ['size', false, 'not_offered'],
    ]);
    expect(row.candidates[1].detail).toEqual({ offered: { range: [0.5, 2] }, asked: 5, used: 2 });
  });

  it('validateChoice: an item with no choice says so, every option not_given', () => {
    const log = new CandidatesLog();
    applyChoices([{ id: 'e1', kind: 'effect', effect_id: 'v_push_in', start: 1, end: 2 }], new Map([['e1', opts]]), new Map(), [], log);

    expect(log.rows[0]).toMatchObject({ point: 'variation_choice', picked: null, note: 'no choice given, defaults kept' });
    expect(log.rows[0].candidates.every((c) => c.reason === 'not_given')).toBe(true);
  });

  it('optionsFor: the code-owned params of an effect are written down as code_owned, the options as without a log', () => {
    const log = new CandidatesLog();
    const got = optionsFor({ kind: 'effect', effect_id: 'tr_zoom_blur' }, phoneTextOptions(null), log);

    expect(got).toEqual(optionsFor({ kind: 'effect', effect_id: 'tr_zoom_blur' }, phoneTextOptions(null)));
    expect(log.rows[0].point).toBe('variation_options');
    const owned = log.rows[0].candidates.filter((c) => c.reason === 'code_owned').map((c) => c.id);
    // arrive_from left the zoom blur's params with the owner's punch (FZ1, 2026-12-04)
    for (const name of ['scale_to', 'in_ms', 'blur']) {
      expect(owned).toContain(name);
    }
    expect(log.rows[0].candidates.filter((c) => c.ok).map((c) => c.id)).toEqual(Object.keys(got));
  });

  it('knownItems and coreItems: an item left out is written down (not_in_contract, no_effect_id_or_times)', () => {
    const log = new CandidatesLog();
    const items: VariationItem[] = [
      { id: 'e1', kind: 'effect', effect_id: 'not_an_effect', start: 1, end: 2 },
      { id: 'e2', kind: 'effect', effect_id: 'v_push_in', start: 3, end: 4 },
    ];
    expect(knownItems(items, log)).toEqual(knownItems(items));
    coreItems({ overlays: [], effects: [{ start: 1, end: 2 }], words: [], layout: null, punchMs: [], limitS: 4 }, [], log);

    expect(log.rows.map((r) => [r.point, r.subject.id, r.candidates[0].reason])).toEqual([
      ['variation_core', 'e1', 'not_in_contract'],
      ['variation_core', 'e1', 'no_effect_id_or_times'],
    ]);
  });
});

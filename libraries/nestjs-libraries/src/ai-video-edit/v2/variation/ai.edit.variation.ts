// AI edit flow v2 (TS2-11, guide Step 15): the variation call, ported from the sim (`run-variation.py`: java_list / phone_text_options,
// look_words, options_for, options_text, keep_motion_gaps, core_items, describe, group_of, build_prompt, _number, validate and the answer part
// of main). After the core decisions (what, when) one Haiku call chooses HOW each looks; code checks every choice against the options and a
// wrong or missing one keeps the registry default. The call is in `AiVideoEditFlowService.planVariation`. The effects collection is always on
// (guide S9), so the sim's `EFFECT_COLLECTION` branches are the only ones ported.
import { CONTRACT_MIRROR, ContractColor, ContractTextStyle } from '../data/contract.mirror';
import { py } from '../effects/ai.edit.effects';
import { Layout, idleStretches } from '../layout/ai.edit.layout';
import { PY_SPACE, SubtitleWord, TimedItem, modelText, wordTime } from '../plan/ai.edit.transcript';
import { TextOverlay } from '../text/ai.edit.text';
import { AnswerError, answerJson } from '../py/answer';
import { formatG, pyRound, reprStr } from '../py/format';
import { CODE_OWNED, CODE_OWNED_BY_EFFECT, COLOR_NAMES, SIZE_INTENT } from '../registry/ai.edit.registry.constants';
import { contractEffects } from '../registry/ai.edit.registry';
import { variationPrompt } from './ai.edit.variation.prompts';
import { Candidate, CandidatesLog } from '../trace/ai.edit.candidates';

// sim: Capabilities.java:LEGACY_TEXT_MOTIONS (every installed phone draws them; assumed when the request lists no motions) and
// TextLookSupport.java:SHIPPED_LOOKS (the looks that need no feature; assumed when the request lists no looks).
export const LEGACY_TEXT_MOTIONS = ['pop', 'stamp', 'slide_up', 'word_by_word', 'sweep'];
export const SHIPPED_LOOKS = ['sticker', 'label_pill', '3d', 'glow', 'gradient', 'highlighter'];

// sim: run-variation.py:ROLE_WORDS: a colour role as words.
const ROLE_WORDS: { [role: string]: string } = {
  accent: 'the colour',
  accent_light: 'a light tint of the colour',
  accent_dark: 'a dark shade of the colour',
  ink: 'black',
  paper: 'white',
  on_accent: 'black or white, whichever reads on the colour',
};

// The group name of every picture item in the options and the prompt (sim: run-variation.py:group_of).
const PICTURE_GROUP = 'ICON / ANIMATED CLIP';
const TEXT_GROUP = 'TEXT OVERLAY';

// What the model may choose for one option: a list of values, or a range (the sim's list and tuple).
export type Allowed = string[] | { range: [number, number] };
export interface Options {
  [name: string]: Allowed;
}

// One decided item: the core fields of `TimedItem` (seconds) and what the word timing and the variation add. Field names are the sim's.
export interface VariationItem extends TimedItem {
  variation?: { [name: string]: unknown };
  variation_why?: unknown;
}

// What a run keeps for the plan (sim: the combined decisions file, without the recording name and the model): every item with its
// `variation`, the notes of the word timing and of the validation, and the colours the plan reads.
export interface VariationAnswer {
  palette: string[];
  color_names: { [hex: string]: string };
  items: VariationItem[];
  timing_notes: string[];
  variation_notes: string[];
}

export interface TextOptions {
  looks: string[];
  entry: string[];
  hold: string[];
  exit: string[];
}

// The request's `capabilities`, the parts the variation reads (guide V3).
export interface PhoneCapabilities {
  text_styles?: string[] | null;
  text_motions?: string[] | null;
}

const isObject = (value: unknown): value is { [key: string]: unknown } => !!value && typeof value === 'object' && !Array.isArray(value);
const has = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

// What the candidates log (diagnosis trace, TSD-04) shows of a decided item.
const itemSubject = (item: Partial<VariationItem>): { [key: string]: unknown } => ({
  id: item.id ?? null,
  kind: item.kind ?? null,
  effect_id: item.effect_id ?? null,
  start: item.start ?? null,
  end: item.end ?? null,
});
const allowedOf = (allowed: Allowed): unknown => (Array.isArray(allowed) ? allowed : { range: allowed.range });

// Python truthiness of a JSON value.
const truthy = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : isObject(value) ? Object.keys(value).length > 0 : !!value;

// Python `repr(x)` of a JSON value (the notes quote what the model wrote).
const repr = (value: unknown): string => {
  if (typeof value === 'string') return reprStr(value);
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`;
  if (isObject(value)) return `{${Object.entries(value).map(([k, v]) => `${reprStr(k)}: ${repr(v)}`).join(', ')}}`;
  return py(value);
};

const reg = (effectId: string) => {
  const entry = contractEffects().get(effectId);
  if (!entry) {
    throw new Error(`the contract has no effect ${effectId}`);
  }
  return entry;
};

// sim: run-variation.py:phone_text_options. The text looks and motions the phone draws: the request's lists (the phone's own, `Capabilities.java`),
// else the legacy ones. The looks keep the contract's order; only a look with a background (a `box` or a `bar`) is offered (owner, 2026-12-04,
// HL1: every text sits on a rectangle). A motion is an entry, or `hold_<id>` / `exit_<id>` (those two without the prefix;
// a hold may also be `none`).
export const phoneTextOptions = (capabilities: PhoneCapabilities | null | undefined): TextOptions => {
  const passed = new Set(Array.isArray(capabilities?.text_styles) ? capabilities!.text_styles : SHIPPED_LOOKS);
  const looks = CONTRACT_MIRROR.text_styles.filter((style) => passed.has(style.id) && (truthy(style.box) || truthy(style.bar))).map((style) => style.id);
  const motions = [...new Set([...LEGACY_TEXT_MOTIONS, ...(Array.isArray(capabilities?.text_motions) ? capabilities!.text_motions : [])])];
  return {
    looks,
    entry: motions.filter((m) => !m.startsWith('hold_') && !m.startsWith('exit_')),
    hold: ['none', ...motions.filter((m) => m.startsWith('hold_')).map((m) => m.slice(5))],
    exit: motions.filter((m) => m.startsWith('exit_')).map((m) => m.slice(5)),
  };
};

const textStyle = (id: string): ContractTextStyle => {
  const style = CONTRACT_MIRROR.text_styles.find((entry) => entry.id === id);
  if (!style) {
    throw new Error(`the contract has no text look ${id}`);
  }
  return style;
};

const role = (color: unknown): string => (typeof color === 'string' && has(ROLE_WORDS, color) ? ROLE_WORDS[color] : py(color));
const colour = (color: ContractColor | undefined): string =>
  isObject(color) ? `a gradient from ${role(color.from)} to ${role(color.to)}` : role(color);

// sim: run-variation.py:look_words: a short visual description of one text look from its contract definition.
export const lookWords = (spec: ContractTextStyle): string => {
  const box = spec.box;
  if (!box && spec.bar) {
    return `square block in ${colour(spec.bar.color)} behind each line, full letter height, letters in ${colour(spec.fill)}`;
  }
  if (!box) {
    return `no box, letters in ${colour(spec.fill)}`;
  }
  const fill = box.fill;
  const inside = fill.kind === 'gradient' ? `a gradient from ${colour(fill.from)} to ${colour(fill.to)}` : colour(fill.color);
  const bits = [`${box.shape} box filled with ${inside}`];
  if (box.border) {
    bits.push(`${colour(box.border.color)} border${truthy(box.border.ring) ? ' with an outer ring' : ''}`);
  }
  if (box.glow) {
    bits.push('glowing edge');
  }
  if (box.shadow) {
    bits.push(`${box.shadow.style} shadow`);
  }
  bits.push(`letters in ${colour(spec.fill)}`);
  return bits.join(', ');
};

const paletteNames = (): string[] => CONTRACT_MIRROR.palette.multi.map((c) => COLOR_NAMES[c] ?? c);
const entryRange = (effectId: string): [number, number] => {
  const limit = reg(effectId).param_limits?.entry_ms;
  if (!limit) {
    throw new Error(`the contract has no entry_ms limit for ${effectId}`);
  }
  return [limit[0], limit[1]];
};

// sim: run-variation.py:options_for: {option: allowed values list | (lo, hi) range} for one decided item. Code-owned params are never offered.
// With a `log` (diagnosis trace, TSD-04), one `variation_options` row per effect item: every param of its registry defaults, offered (with what may be
// chosen) or why not (`code_owned`, `no_choice_list`). The log changes nothing.
export const optionsFor = (item: Pick<VariationItem, 'kind' | 'effect_id'>, text: TextOptions, log?: CandidatesLog): Options => {
  if (item.kind === 'text') {
    return {
      look: text.looks,
      color: paletteNames(),
      entry: text.entry,
      hold: text.hold,
      exit: text.exit,
      exit_dir: ['left', 'right', 'top', 'bottom'],
      entry_ms: { range: entryRange('x_pop') },
    };
  }
  if (item.kind === 'icon' || item.kind === 'animated_clip') {
    return { size: Object.keys(SIZE_INTENT), entry_ms: { range: entryRange('i_scale_pop') } };
  }
  if (item.effect_id === 'html_animation') {
    return {};
  }
  const e = reg(item.effect_id);
  const skip = new Set([...CODE_OWNED, ...(CODE_OWNED_BY_EFFECT[e.id] ?? [])]);
  const out: Options = {};
  const looked: Candidate[] = [];
  for (const name of Object.keys(e.default_params ?? {})) {
    if (skip.has(name)) {
      looked.push({ id: name, ok: false, reason: 'code_owned' });
      continue;
    }
    if (has(e.param_enums ?? {}, name)) {
      out[name] = e.param_enums![name].map(String);
    } else if (has(e.param_limits ?? {}, name)) {
      out[name] = { range: [e.param_limits![name][0], e.param_limits![name][1]] };
    } else if (name === 'color') {
      out[name] = ['#000000', '#111111', ...CONTRACT_MIRROR.palette.multi].map((c) => COLOR_NAMES[c] ?? c);
    } else if (name === 'direction') {
      // a free direction with no enum in the registry (tr_whip)
      out[name] = ['left', 'right'];
    }
    looked.push(has(out, name) ? { id: name, ok: true, detail: { offered: allowedOf(out[name]) } } : { id: name, ok: false, reason: 'no_choice_list' });
  }
  log?.add(() => ({ point: 'variation_options', subject: itemSubject(item as Partial<VariationItem>), picked: null, candidates: looked }));
  return out;
};

// sim: run-variation.py:options_text.
export const optionsText = (opts: Options): string =>
  Object.entries(opts)
    .map(([name, allowed]) => (Array.isArray(allowed) ? `${name}: ${allowed.join(' | ')}` : `${name}: ${formatG(allowed.range[0])} to ${formatG(allowed.range[1])}`))
    .join('; ');

// sim: run-variation.py:keep_motion_gaps (EC1b): a motion effect that word timing moved keeps the model's own time when the move would open
// more still screen than the model's time has (the gate's definition: `idleStretches` with a move counting its first 2 s, the recording's slide
// changes, strokes, board and cuts; only motion effects count as changes here). Code only refuses a shift; it adds and picks nothing.
// `layout` null (the event log cannot be read): the items stay as they are, as the sim's `except`. `limitS` = the level's still limit, the
// sim's `layout.IDLE_GAP_MAX_S`; `punchMs` = the jump cuts' output times.
// With a `log` (diagnosis trace, TSD-04), one `variation_motion_gap` row per moved motion effect: the word time and the model's time with the still
// screen each leaves (ms), and the one kept. The log changes nothing.
export const keepMotionGaps = (
  items: VariationItem[],
  notes: string[],
  layout: Layout | null,
  punchMs: number[],
  limitS: number,
  log?: CandidatesLog
): VariationItem[] => {
  if (!layout) {
    return items;
  }
  const over = (): number => {
    const pseudo = items
      .filter((i) => i.kind === 'effect')
      .map((i) => ({ effect: i.effect_id, start_ms: pyRound(i.start * 1000), end_ms: pyRound(i.end * 1000) }));
    return idleStretches(layout, pseudo, punchMs, limitS, 2.0).reduce((sum, [a, b]) => sum + (b - a), 0);
  };
  // over() with `item` at its moved time
  const overMoved = (item: VariationItem, moved: [number, number]): number => {
    const now: [number, number] = [item.start, item.end];
    [item.start, item.end] = moved;
    try {
      return over();
    } finally {
      [item.start, item.end] = now;
    }
  };
  const moved = items.filter((i) => i.kind === 'effect' && has(i, 'model_start')).sort((a, b) => a.start - b.start);
  for (const i of moved) {
    const to: [number, number] = [i.start, i.end];
    [i.start, i.end] = [i.model_start as number, i.model_end as number];
    // the same two calls in the same order as before (`over() < overMoved(i, to)`), kept for the trace
    const modelOver = over();
    const wordOver = overMoved(i, to);
    const keepModel = modelOver < wordOver;
    log?.add(() => ({
      point: 'variation_motion_gap',
      subject: { ...itemSubject(i), anchor_word: i.anchor_word ?? null },
      picked: keepModel ? 'model_time' : 'word_time',
      candidates: [
        { id: 'word_time', ok: !keepModel, ...(keepModel ? { reason: 'opens_still_stretch' } : {}), score: wordOver, detail: { start: to[0], end: to[1], still_ms: wordOver } },
        { id: 'model_time', ok: keepModel, ...(keepModel ? {} : { reason: 'no_less_still' }), score: modelOver, detail: { start: i.start, end: i.end, still_ms: modelOver } },
      ],
    }));
    if (keepModel) {
      const away = pyRound(to[0] - i.start, 2);
      i.model_time_kept = { anchor_word: i.anchor_word, anchor_ms: i.anchor_ms, away_s: away };
      delete i.anchor_word;
      delete i.anchor_ms;
      notes.push(`${i.id}: word timing would move it ${formatG(away, { plus: true })} s and open a still stretch, model time ${py(i.start)}-${py(i.end)} kept`);
      delete i.model_start;
      delete i.model_end;
    } else {
      [i.start, i.end] = to;
    }
  }
  return items;
};

export interface CoreInput {
  overlays: TextOverlay[];
  effects: Array<{ [key: string]: unknown }>;
  // the trimmed words of the plan (spoken words only)
  words: SubtitleWord[];
  layout: Layout | null;
  punchMs: number[];
  limitS: number;
}

// sim: run-variation.py:core_items: the core decisions as one time-ordered list with ids: t1.. text overlays, e1.. other effects (numbered by their
// place in the answer). Word-timed items move onto their anchor word; the model's times stay in model_start / model_end. An effect that has no
// effect id or no times is left out (the sim's run stops there); it keeps its number. `log` (diagnosis trace, TSD-04): a `variation_core` row per
// effect left out and the `variation_motion_gap` rows of keepMotionGaps; it changes nothing.
export const coreItems = (input: CoreInput, notes: string[], log?: CandidatesLog): VariationItem[] => {
  const items: VariationItem[] = input.overlays.map((t, n) => ({
    id: `t${n + 1}`,
    kind: 'text',
    effect_id: 'x_pop',
    start: t.start,
    end: t.end,
    text: t.overlay_text,
    anchor: t.anchor,
    reason: t.why,
    script_reference: t.script_reference,
  }));
  input.effects.forEach((e, n) => {
    if (typeof e.effect_id !== 'string' || typeof e.start !== 'number' || typeof e.end !== 'number') {
      log?.add(() => ({
        point: 'variation_core',
        subject: { id: `e${n + 1}`, effect_id: e.effect_id ?? null, start: e.start ?? null, end: e.end ?? null },
        picked: null,
        candidates: [{ id: `e${n + 1}`, ok: false, reason: 'no_effect_id_or_times' }],
      }));
      return;
    }
    if (e.effect_id === 'html_animation') {
      log?.add(() => ({
        point: 'variation_core',
        subject: { id: `e${n + 1}`, effect_id: e.effect_id, start: e.start, end: e.end },
        picked: null,
        candidates: [{ id: `e${n + 1}`, ok: false, reason: 'code_owned' }],
      }));
      return;
    }
    items.push({
      id: `e${n + 1}`,
      kind: e.effect_id === 'icon' || e.effect_id === 'animated_clip' ? e.effect_id : 'effect',
      effect_id: e.effect_id,
      start: e.start,
      end: e.end,
      visual: e.visual === undefined ? null : e.visual,
      anchor: typeof e.anchor === 'string' ? e.anchor : null,
      reason: e.reason === undefined ? '' : e.reason,
      script_reference: e.script_reference === undefined ? '' : e.script_reference,
    });
  });
  const timed = keepMotionGaps(
    items.map((i) => wordTime(i, input.words, notes)),
    notes,
    input.layout,
    input.punchMs,
    input.limitS,
    log
  );
  return timed.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
};

// sim: run-variation.py:describe.
export const describe = (item: VariationItem): string => {
  const what =
    item.kind === 'text'
      ? `text overlay "${py(item.text)}"`
      : item.kind === 'icon'
        ? `icon of "${py(item.visual)}"`
        : item.kind === 'animated_clip'
          ? `animated clip of "${py(item.visual)}"`
          : item.effect_id;
  return `${item.id} [${formatG(item.start)}-${formatG(item.end)} s] ${what} - ${py(item.reason)}`;
};

// sim: run-variation.py:group_of.
export const groupOf = (item: VariationItem): string => (item.kind === 'text' ? TEXT_GROUP : item.kind === 'icon' || item.kind === 'animated_clip' ? PICTURE_GROUP : item.effect_id);

// sim: run-variation.py:build_prompt: the prompt the sim sends, from the decided items and every item's options.
export const buildVariationPrompt = (items: VariationItem[], allOpts: Map<string, Options>, text: TextOptions): string => {
  const lookList = text.looks.map((k) => `- ${k}: ${lookWords(textStyle(k))}`).join('\n');
  const shown = items.filter((i) => i.effect_id !== 'html_animation');
  const groups = new Map<string, Options>();
  for (const i of shown) {
    const group = groupOf(i);
    if (!groups.has(group)) {
      groups.set(group, allOpts.get(i.id)!);
    }
  }
  const optionList = [...groups]
    .map(([g, o]) => {
      const known = contractEffects().get(g);
      const sizes =
        'size' in o && g === PICTURE_GROUP
          ? Object.entries(SIZE_INTENT)
              .map(([k, [meaning, use, avoid]]) => `\n    size ${k}: ${meaning}. Use when ${use}; avoid when ${avoid}.`)
              .join('')
          : '';
      return `- ${g}${known ? ` (${modelText(known.describe ?? '')})` : ''}\n    ${optionsText(o) || 'nothing to choose'}${sizes}`;
    })
    .join('\n');
  return variationPrompt(lookList, optionList, shown.map((i) => `${describe(i)}   [options: ${groupOf(i)}]`).join('\n'));
};

// sim: run-variation.py:_number: the model's value as a finite number, or null. A string that parses as a finite number ("1.2", " 0.85 ") counts as
// that number; a bool, a non-finite value or any other text does not. (Python's `float()` also reads non-ASCII digits; a model writing a
// number in them is not ported.)
const SPACES = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
export const numberOf = (value: unknown): number | null => {
  let v = value;
  if (typeof v === 'string') {
    const text = v.replace(SPACES, '');
    if (text.includes('_') || !NUMBER.test(text)) {
      return null;
    }
    v = Number(text);
  }
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

// sim: run-variation.py:validate: keep only the allowed values; numbers are clamped into their range. With a `log` (diagnosis trace, TSD-04), one
// `variation_choice` row for the item: every option offered (what may be chosen), what the model asked and what is used (`default`: the registry's),
// the reason code of a refused or changed value (`not_given`, `not_allowed`, `clamped`, `not_a_number`) and the model's fields no option offers
// (`not_offered`). The log changes nothing.
export const validateChoice = (
  item: Pick<VariationItem, 'id'>,
  opts: Options,
  choice: { [name: string]: unknown },
  notes: string[],
  log?: CandidatesLog
): { [name: string]: unknown } => {
  const out: { [name: string]: unknown } = {};
  const looked: Candidate[] = [];
  for (const [name, allowed] of Object.entries(opts)) {
    if (!has(choice, name)) {
      looked.push({ id: name, ok: false, reason: 'not_given', detail: { offered: allowedOf(allowed), used: 'default' } });
      continue;
    }
    const v = choice[name];
    if (Array.isArray(allowed)) {
      if (typeof v === 'string' && allowed.includes(v)) {
        out[name] = v;
        looked.push({ id: name, ok: true, detail: { offered: allowed, asked: v, used: v } });
      } else {
        notes.push(`${item.id} ${name}=${repr(v)} not allowed, default kept`);
        looked.push({ id: name, ok: false, reason: 'not_allowed', detail: { offered: allowed, asked: v === undefined ? null : v, used: 'default' } });
      }
    } else if (numberOf(v) !== null) {
      const n = numberOf(v)!;
      const [lo, hi] = allowed.range;
      out[name] = Math.max(lo, Math.min(hi, n));
      if (out[name] !== n) {
        notes.push(`${item.id} ${name}=${py(n)} clamped to ${py(out[name])}`);
      }
      looked.push({
        id: name,
        ok: true,
        ...(out[name] !== n ? { reason: 'clamped' } : {}),
        detail: { offered: allowedOf(allowed), asked: v === undefined ? null : v, used: out[name] },
      });
    } else {
      notes.push(`${item.id} ${name}=${repr(v)} is not a number, default kept`);
      looked.push({ id: name, ok: false, reason: 'not_a_number', detail: { offered: allowedOf(allowed), asked: v === undefined ? null : v, used: 'default' } });
    }
  }
  log?.add(() => {
    for (const name of Object.keys(choice)) {
      if (name !== 'id' && name !== 'why' && !has(opts, name)) {
        looked.push({ id: name, ok: false, reason: 'not_offered', detail: { asked: choice[name] === undefined ? null : choice[name] } });
      }
    }
    const given = Object.keys(choice).length > 0;
    return {
      point: 'variation_choice',
      subject: { ...itemSubject(item as Partial<VariationItem>), why: has(choice, 'why') ? choice.why : null },
      picked: given ? item.id : null,
      candidates: looked,
      ...(given ? {} : { note: 'no choice given, defaults kept' }),
    };
  });
  return out;
};

// sim: run-variation.py:main, the answer part: `{c.get("id"): c for c in answer_json(answer, "choices") if isinstance(c, dict)}`. Throws
// `AnswerError` for an answer with no JSON or no `choices` list (the sim's run stops there, here the call is made again, Q14).
export const parseChoices = (answer: string): Map<string, { [name: string]: unknown }> => {
  const rows = answerJson(answer, 'choices');
  if (rows === null || typeof rows === 'number' || typeof rows === 'boolean') {
    throw new AnswerError('TypeError');
  }
  const choices = new Map<string, { [name: string]: unknown }>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (isObject(row) && typeof row.id === 'string') {
      choices.set(row.id, row);
    }
  }
  return choices;
};

// The options of every item the contract knows (sim: `items = [i for i ... i["effect_id"] in reg]`, then `options_for`). `log` (diagnosis trace,
// TSD-04): a `variation_core` row per item left out (`not_in_contract`); it changes nothing.
export const knownItems = (items: VariationItem[], log?: CandidatesLog): VariationItem[] =>
  items.filter((i) => {
    if (i.effect_id === 'html_animation') {
      log?.add(() => ({ point: 'variation_core', subject: itemSubject(i), picked: null, candidates: [{ id: i.id, ok: false, reason: 'code_owned' }] }));
      return false;
    }
    const keep = i.kind !== 'effect' || contractEffects().has(i.effect_id);
    if (!keep) {
      log?.add(() => ({ point: 'variation_core', subject: itemSubject(i), picked: null, candidates: [{ id: i.id, ok: false, reason: 'not_in_contract' }] }));
    }
    return keep;
  });

// sim: run-variation.py:main, from the answer on: each item gets its validated `variation` and the model's reason. Changes `items` in place. `log`
// (diagnosis trace, TSD-04): the `variation_choice` row of every item (validateChoice); it changes nothing.
export const applyChoices = (
  items: VariationItem[],
  allOpts: Map<string, Options>,
  choices: Map<string, { [name: string]: unknown }>,
  notes: string[],
  log?: CandidatesLog
): VariationItem[] => {
  for (const i of items) {
    if (i.effect_id === 'html_animation') {
      continue;
    }
    const c = choices.get(i.id) ?? {};
    if (!Object.keys(c).length) {
      notes.push(`${i.id}: no choice given, defaults kept`);
    }
    i.variation = validateChoice(i, allOpts.get(i.id)!, c, notes, log);
    i.variation_why = has(c, 'why') ? c.why : '';
  }
  return items;
};

// What the plan reads back from the stored `plan_variation` answer, or null when it has none of the shape.
export const variationOf = (answer: unknown): VariationAnswer | null => {
  const a = answer as Partial<VariationAnswer> | null | undefined;
  return a && Array.isArray(a.items) && Array.isArray(a.palette) && isObject(a.color_names) ? (a as VariationAnswer) : null;
};

// The whole step from the model's side: the options and the prompt of the decided items, then (after the call) the answer applied. `log` (diagnosis
// trace, TSD-04): the rows of knownItems and optionsFor; it changes nothing.
export const prepareVariation = (
  items: VariationItem[],
  text: TextOptions,
  log?: CandidatesLog
): { items: VariationItem[]; options: Map<string, Options>; prompt: string } => {
  const known = knownItems(items, log);
  const options = new Map(known.map((i) => [i.id, optionsFor(i, text, log)] as const));
  return { items: known, options, prompt: buildVariationPrompt(known, options, text) };
};

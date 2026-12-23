// AI edit flow v2 (TS2-09, guide Step 12): the effects call's inputs, its Clef second call, the merge and the check, ported from the sim
// (`run.py`: no_picture_windows, no_picture_text, gate_still_stretches, still_text, effects_prompt, moment_rows, mood_section, clef_prompt,
// parse_effects, transcript_line, anchor_in_line, merge_effects, check; `layout.py`: idle_context). The calls themselves are in
// `AiVideoEditFlowService.planEffects`. The effects collection is always on (guide S9): the old prompt, the old menu and the variety guard of
// the old path are not ported. The sim runs the plain call and the Clef call side by side; so does the step.
import { ClefProfile, PEAK_MOODS, clefPeaks, knownMoodSection } from '../clef/ai.edit.clef.profile';
import { Layout, LayoutInputError, idleStretches, punchTimes } from '../layout/ai.edit.layout';
import { EFFECT_FIRST_FREE_S, PICTURES_MAX_PER_MIN, PICTURES_WINDOW_S } from '../layout/ai.edit.layout.constants';
import { ActivityRow, activityRows, activityText } from '../plan/ai.edit.abridge';
import { EventLogFile } from '../plan/ai.edit.plan.inputs';
import { TimeMap, TimeMapCut } from '../plan/ai.edit.timemap';
import { PY_SPACE, SubtitleWord, norm, transcript } from '../plan/ai.edit.transcript';
import { AnswerError, answerJson } from '../py/answer';
import { formatFixed, formatG, reprFloat } from '../py/format';
import { CONTENT, EffectRegistry, collectionMenu, lookGroupsText, stillStretches, stillText } from '../registry/ai.edit.registry';
import { EC_ACTIVITY_HEAD, EC_MENU_SEED } from '../registry/ai.edit.registry.constants';
import { SECTION_HEAD, effectsPrompt, effectsRules } from './ai.edit.effects.prompts';
import { PICTURE_GUIDE_EXP, SECTION_HEAD_EXP, effectsPromptExp, effectsRulesExp } from './ai.edit.effects.prompts.exp';
import { CandidatesLog } from '../trace/ai.edit.candidates';

// sim: run.py:TOGETHER_S, PAIRS_OK, MOMENT_MARGIN_S.
export const TOGETHER_S = 1.0; // two effects starting closer than this count as one moment
export const MOMENT_MARGIN_S = 0.5; // a Clef item counts as "at a speaker moment" within this of a SPEAKER MOMENTS span
const PAIRS_OK = [
  ['f_step_aside', 'v_spotlight'],
  ['f_dodge', 'v_spotlight'],
]; // may share a moment
const pairOk = (a: unknown, b: unknown) => PAIRS_OK.some(([x, y]) => (a === x && b === y) || (a === y && b === x));

// One effect of an answer: the fields the sim reads; the model's other fields are kept as they came.
export interface EffectItem {
  effect_id?: unknown;
  start?: unknown;
  end?: unknown;
  script_reference?: unknown;
  anchor?: unknown;
  visual?: unknown;
  reason?: unknown;
  [key: string]: unknown;
}
type Timed = EffectItem & { start: number; end: number };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const timed = (e: EffectItem): e is Timed => isNum(e.start) && isNum(e.end);
const isContent = (eid: unknown): boolean => typeof eid === 'string' && Object.prototype.hasOwnProperty.call(CONTENT, eid);

// How the candidates log (diagnosis trace, TSD-04) names one effect of an answer, and the fields it shows of it (as written by the model). The effects
// trace carries no word of the transcript (no script_reference, anchor, visual or reason), only ids, times and reason codes.
const effectTag = (e: EffectItem): string => `${py(e.effect_id)} ${py(e.start)}-${py(e.end)}`;
const effectSubject = (e: EffectItem, extra: { [key: string]: unknown } = {}): { [key: string]: unknown } => ({
  effect_id: e.effect_id === undefined ? null : e.effect_id,
  start: e.start === undefined ? null : e.start,
  end: e.end === undefined ? null : e.end,
  ...extra,
});

// Python `str(x)` for a JSON value, in a line that only goes to the trace (a float with no fraction prints as an int: the parsed JSON cannot tell).
export const py = (v: unknown): string => {
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : reprFloat(v);
  return String(v);
};

// ---- the inputs of the prompt ----

// What the effects prompt is made from: the trimmed inputs of the plan (output time), the Clef profile mapped to it (null: no Clef), the
// registry of the level and the switch `clef_mood_to_text` (K7, the sim's CLEF_MOOD_TO_TEXT).
export interface EffectsInput {
  registry: EffectRegistry;
  words: SubtitleWord[];
  eventlog: EventLogFile;
  cuts: TimeMapCut[];
  tm: TimeMap;
  clef: ClefProfile | null;
  moodToText: boolean;
  // Temporary experiment flag (AI_EDIT_EXP_MEDIA_PROMPT=1): uses `ai.edit.effects.prompts.exp.ts`.
  expMediaPrompt?: boolean;
}

// The facts the prompt, the merge and the check share (sim: run.py ACTIVITY, NO_PICTURE, ALLOWED).
export interface EffectsContext {
  registry: EffectRegistry;
  activity: ActivityRow[];
  // [a, b] seconds where no picture may start (empty without pictures)
  noPicture: Array<[number, number]>;
}

// sim: run.py:no_picture_windows: the times (s, on the video's own timeline) where no picture may start, from the recorder's logs. [] when the
// event log cannot be read (the sim's OSError / KeyError / ValueError).
export const noPictureOf = (layout: Layout | null): Array<[number, number]> =>
  layout ? layout.noPictureWindows().map(([a, b]): [number, number] => [a / 1000, b / 1000]) : [];

// sim: run.py:no_picture_text.
export const noPictureText = (windows: ReadonlyArray<readonly [number, number]>): string =>
  windows.map(([a, b]) => `- no picture: ${formatFixed(a, 1)}-${formatFixed(b, 1)} s`).join('\n') || '- none';

// The layout of the trimmed event log, or null when it cannot be read (the sim's fallbacks then apply).
export const layoutOf = (eventlog: EventLogFile, words: SubtitleWord[]): Layout | null => {
  try {
    return new Layout({ eventlog, words });
  } catch (err) {
    if (err instanceof LayoutInputError) {
      return null;
    }
    throw err;
  }
};

// sim: run.py:gate_still_stretches: [a, b] seconds of every still stretch by the same definition as the gate (the real slide changes, strokes,
// pulses, board shows and hides and the jump cuts' punches, with no effect yet). A pause between two strokes of one drawing is a still stretch
// here, as it is to the gate. Falls back to ACTIVITY alone when the layout cannot be read. `limitS`: the level's still limit.
export const gateStillStretches = (
  layout: Layout | null,
  cuts: TimeMapCut[],
  tm: TimeMap,
  act: readonly (readonly [number, number, string])[],
  durS: number,
  limitS: number
): Array<[number, number]> =>
  layout
    ? idleStretches(layout, [], punchTimes(cuts, tm), limitS).map(([a, b]): [number, number] => [a / 1000, b / 1000])
    : stillStretches(act, durS, limitS);

// sim: run.py:moment_rows: the SPEAKER MOMENTS section's lines and spans from the video profile (hints only), or empty without a profile or
// when no usable signal peaks. Times are on the prompt's own timeline (trimmed).
export const momentRows = (clef: ClefProfile | null): { lines: string[]; spans: Array<[number, number]> } => {
  if (!clef) {
    return { lines: [], spans: [] };
  }
  const spans: Array<[string, number, number]> = clefPeaks(clef, 'key_point').map(([a, b]): [string, number, number] => ['key point', a, b]);
  spans.push(...clefPeaks(clef, 'gesture').map(([a, b]): [string, number, number] => ['lively hand gestures', a, b]));
  const moods: Array<[number, number, string]> = [];
  for (const m of PEAK_MOODS) {
    moods.push(...clefPeaks(clef, m).map(([a, b]): [number, number, string] => [a, b, m]));
  }
  moods.sort((x, y) => x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0));
  spans.push(...moods.map(([a, b, m]): [string, number, number] => [m, a, b]));
  const lines = spans.map(([what, a, b]) =>
    what === 'key point'
      ? `- the speaker makes a key point: ${formatG(a)}-${formatG(b)} s`
      : what === 'lively hand gestures'
        ? `- lively hand gestures: ${formatG(a)}-${formatG(b)} s`
        : `- ${what}: ${formatG(a)}-${formatG(b)} s`
  );
  return { lines, spans: spans.map(([, a, b]): [number, number] => [a, b]) };
};

// sim: run.py:clef_prompt: the Clef-hinted prompt: the plain one, plus K7's KNOWN MOOD section directly after the TRANSCRIPT block (before
// ACTIVITY) and the SPEAKER MOMENTS section before OUTPUT FORMAT; a section that is empty is left out.
export const clefPrompt = (
  plain: string,
  moments: string[],
  mood: string,
  activityHead: string = EC_ACTIVITY_HEAD,
  sectionHead: string = SECTION_HEAD
): string => {
  const head = 'OUTPUT FORMAT (JSON only):';
  let out = plain;
  if (mood) {
    out = out.replace(activityHead, () => `${mood}\n\n${activityHead}`);
  }
  if (moments.length) {
    out = out.replace(head, () => `${sectionHead}\n${moments.join('\n')}\n\n${head}`);
  }
  return out;
};

// sim: run.py:TYPES (the owner's two picture types: their name and when to use them).
const PICTURE_NAMES: { [kind: string]: { name: string; guide: string } } = {
  icon: { name: 'ICON', guide: 'Use it when a picture says the spoken idea at a glance, within 1 to 1.5 s.' },
  animated_clip: { name: 'ANIMATED CLIP', guide: 'Use it when the idea needs 2 s or more on screen to be understood.' },
};

// What the step sends and what the merge needs.
export interface EffectsPrompts {
  context: EffectsContext;
  durationS: number;
  stretches: Array<[number, number]>;
  plain: string;
  // The Clef-hinted prompt, or null (no profile, nothing usable: today's single call).
  clef: string | null;
  // The speaker-moment spans in the Clef prompt; K7: whether it carried a KNOWN MOOD section.
  spans: Array<[number, number]>;
  mood: boolean;
}

// sim: run.py:effects_prompt, main (the prompt, the speaker moments and the mood section). At Basic (no pictures in the registry) the picture
// parts are left out and no NO PICTURE time is computed (guide Q27 a).
export const buildEffectsPrompts = (input: EffectsInput): EffectsPrompts => {
  const { registry } = input;
  const exp = input.expMediaPrompt === true;
  const pictures = registry.allowed.has('icon');
  const activity = activityRows(input.eventlog);
  const layout = layoutOf(input.eventlog, input.words);
  const noPicture = pictures ? noPictureOf(layout) : [];
  const durationS = input.eventlog.video.duration_ms / 1000; // sim: common.video_facts()[0] / 1000
  const limitS = registry.stillLimitS;
  const stretches = gateStillStretches(layout, input.cuts, input.tm, activity, durationS, limitS);
  const pictureNames = exp && pictures ? PICTURE_GUIDE_EXP : PICTURE_NAMES;
  const pics = Object.entries(CONTENT)
    .map(([kind, c], n) => `${n + 1}. ${pictureNames[kind].name}\n${pictureNames[kind].guide}\nAllowed effect_id:\n  - ${kind} (${formatG(c.minS)} to ${formatG(c.maxS)} s, at most ${c.maxPerVideo} per video, ${formatG(c.gapS)} s apart): ${c.describe}`)
    .join('\n\n');
  const makeRules = exp && pictures ? effectsRulesExp : effectsRules;
  const makePrompt = exp && pictures ? effectsPromptExp : effectsPrompt;
  const plain = makePrompt({
    menu: collectionMenu(registry, EC_MENU_SEED),
    rules: makeRules({
      limit: formatG(limitS),
      first: formatG(EFFECT_FIRST_FREE_S),
      groups: lookGroupsText(registry),
      pmax: String(PICTURES_MAX_PER_MIN),
      pwin: formatG(PICTURES_WINDOW_S),
      pictures,
    }),
    transcript: transcript(input.words),
    activityHead: EC_ACTIVITY_HEAD,
    activity: activityText(activity),
    durationS: formatFixed(durationS, 1),
    stillText: stillText(stretches, limitS),
    pictures,
    pics,
    noPicture: noPictureText(noPicture),
  });
  const moments = momentRows(input.clef);
  const mood = pictures ? knownMoodSection('icon or animated clip', input.clef, input.moodToText) : '';
  return {
    context: { registry, activity, noPicture },
    durationS,
    stretches,
    plain,
    clef: moments.lines.length || mood ? clefPrompt(plain, moments.lines, mood, EC_ACTIVITY_HEAD, exp && pictures ? SECTION_HEAD_EXP : SECTION_HEAD) : null,
    spans: moments.spans,
    mood: !!mood,
  };
};

// The effects of a level without pictures (Basic, or the `pictures` switch off) carry no picture: a model that names one anyway is not followed
// (guide Q2, Q27: the prompt has no picture parts, so the registry has no picture either). With a `log` (diagnosis trace, TSD-04), one `effect_check`
// row per picture left out (`no_pictures_at_level`); the log changes nothing.
export const dropPictures = (effects: EffectItem[], log?: CandidatesLog): EffectItem[] =>
  effects.filter((e, index) => {
    const keep = !isContent(e.effect_id);
    if (!keep) {
      log?.add(() => ({
        point: 'effect_check',
        subject: effectSubject(e, { index: index + 1 }),
        picked: null,
        candidates: [{ id: effectTag(e), ok: false, reason: 'no_pictures_at_level' }],
        note: 'the level has no pictures: a picture the model names is not followed',
      }));
    }
    return keep;
  });

// ---- the answers ----

// sim: run.py:parse_effects: the effects list of an answer (the text from the first `{` to the last `}`), or null when it is no JSON of the
// shape (a list of objects).
export const parseEffects = (answer: string): EffectItem[] | null => {
  let effects: unknown;
  try {
    effects = answerJson(answer, 'effects');
  } catch (err) {
    if (err instanceof AnswerError) {
      return null;
    }
    throw err;
  }
  return Array.isArray(effects) && effects.every((e) => e && typeof e === 'object' && !Array.isArray(e)) ? (effects as EffectItem[]) : null;
};

// The plain call's answer: one that is no JSON of the shape is made again with the same request (guide Q14); the sim's check printed "not the
// JSON shape" and its next step failed. The answer's words are never put in the error.
export const parsePlainEffects = (answer: string): EffectItem[] => {
  const effects = parseEffects(answer);
  if (!effects) {
    throw new AnswerError('ValueError');
  }
  return effects;
};

const LINE_PREFIX = /^s\d+ \[[\d.]+-[\d.]+\]:\s*/;
const WORDS = new RegExp(`[${PY_SPACE}]+`);
// Python `str.split()` then `" ".join(...)`: the words with single spaces.
const squash = (text: string): string => text.split(WORDS).filter((w) => w !== '').join(' ');
// Python `str.splitlines()`.
const splitLines = (text: string): string[] => {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
};

// sim: run.py:transcript_line (K7): the transcript line (its words, without the "sN [a-b]:" prefix) a script_reference copies, or null when it is
// not a real line of the transcript.
export const transcriptLine = (ref: unknown, transcriptText: string): string | null => {
  const wanted = squash(ref ? String(ref) : '');
  for (const line of splitLines(transcriptText)) {
    const body = squash(line.trim().replace(LINE_PREFIX, ''));
    if (wanted && (wanted === body || wanted === squash(line))) {
      return body;
    }
  }
  return null;
};

// sim: run.py:anchor_in_line (K7): the anchor's words (2-3 words or one) stand one after the other in the line.
export const anchorInLine = (anchor: unknown, line: string | null): boolean => {
  const words = (text: string) => text.split(WORDS).map(norm).filter((t) => t !== '');
  const a = words(anchor ? String(anchor) : '');
  const w = words(line || '');
  if (!a.length) {
    return false;
  }
  for (let i = 0; i <= w.length - a.length; i += 1) {
    if (a.every((token, k) => w[i + k] === token)) {
      return true;
    }
  }
  return false;
};

export interface EffectsMergeInfo {
  added: Array<{ effect_id: unknown; start: number; end: number; why: string }>;
  skipped: Array<{ effect_id: unknown; start: unknown; end: unknown; why: string }>;
}

// sim: run.py:merge_effects (K3 step 0): Clef hints may only ADD, never remove. Base = the plain answer's full effect list, unchanged. A candidate
// from the Clef answer is a non-picture item (not in CONTENT) whose start lies inside a SPEAKER MOMENTS span (+-MOMENT_MARGIN_S; `spans` are the
// ones in the prompt, same time base) and that has no plain item with the same effect_id starting within TOGETHER_S (then the plain one stays,
// even when the Clef times differ). Candidates are tried in Clef-answer order and added only when, against the base plus the ones already added:
// no other item starts within TOGETHER_S (unless the pair is in PAIRS_OK), the per-id cap and cooldown hold, and it does not overlap an ACTIVITY
// span unless it is a facecam move. Returns the merged list (by start), the log lines and the added and skipped ones, each with its reason.
// K7 (`pictures` true, i.e. the Clef prompt carried a KNOWN MOOD section): a picture item of the Clef answer may also be added when its
// script_reference is a real transcript line and its anchor is in that line, and it passes the same checks plus the picture checks of
// `checkEffects`: its length, no overlap with a picture, not starting in a NO PICTURE time, at most PICTURES_MAX_PER_MIN per PICTURES_WINDOW_S.
// It needs no speaker-moment span. `transcriptText`: the transcript the prompt carried. The transition-style and variety guards of the sim's old
// path are not ported (the collection is always on).
// With `candidates` (diagnosis trace, TSD-04): one `effect_merge` row for the plain base (every item kept) and one per Clef item, added or the reason
// code it was skipped with the numbers that decided it. The log changes nothing here.
export const mergeEffects = (
  plain: EffectItem[],
  clef: EffectItem[],
  spans: ReadonlyArray<readonly [number, number]>,
  ctx: EffectsContext,
  pictures: boolean,
  transcriptText: string,
  candidates?: CandidatesLog
): { merged: EffectItem[]; log: string[]; info: EffectsMergeInfo } => {
  const { allowed, layers } = ctx.registry;
  const facecam = layers.get('facecam');
  const out: EffectItem[] = [...plain];
  const log = plain.map(
    (e) => `plain   keep ${py(e.effect_id)} ${py(e.start)}-${py(e.end)}` + (e.visual ? ` (${py(e.visual)})` : '')
  );
  const info: EffectsMergeInfo = { added: [], skipped: [] };
  candidates?.add(() => ({
    point: 'effect_merge',
    subject: { source: 'plain', items: plain.length },
    picked: null,
    candidates: plain.map((e) => ({ id: effectTag(e), ok: true, detail: effectSubject(e) })),
    note: 'the plain answer is the base and stays whole',
  }));
  // one row per Clef item (`index`: its place in the Clef answer, from 1)
  const row = (e: EffectItem, index: number, ok: boolean, reason?: string, detail: { [key: string]: unknown } = {}, note?: string) =>
    candidates?.add(() => ({
      point: 'effect_merge',
      subject: effectSubject(e, { source: 'clef', index }),
      picked: ok ? effectTag(e) : null,
      candidates: [{ id: effectTag(e), ok, ...(reason === undefined ? {} : { reason }), detail }],
      ...(note === undefined ? {} : { note }),
    }));

  const skip = (e: EffectItem, why: string, index = 0, code = 'skipped', detail: { [key: string]: unknown } = {}) => {
    info.skipped.push({ effect_id: e.effect_id, start: e.start, end: e.end, why });
    log.push(`clef    skip ${py(e.effect_id)} ${py(e.start)}-${py(e.end)}: ${why}`);
    row(e, index, false, code, detail, why);
  };

  for (let k = 0; k < clef.length; k += 1) {
    const e = clef[k];
    const index = k + 1;
    const eid = e.effect_id;
    if (isContent(eid) && !pictures) {
      row(e, index, false, 'picture_only_from_plain', {}, 'pictures come only from the plain answer (the Clef prompt carried no KNOWN MOOD)');
      continue; // pictures come only from the plain answer
    }
    if (typeof eid !== 'string' || !allowed.has(eid) || !timed(e) || e.end < e.start) {
      skip(e, 'not an allowed effect or bad times', index, typeof eid !== 'string' || !allowed.has(eid) ? 'not_allowed' : 'bad_times');
      continue;
    }
    const picture = isContent(eid);
    if (picture) {
      const line = transcriptLine(e.script_reference, transcriptText);
      if (line === null) {
        skip(e, 'picture: its script_reference is not a transcript line', index, 'picture_reference_not_in_transcript');
        continue;
      }
      if (!anchorInLine(e.anchor, line)) {
        skip(e, 'picture: its anchor is not in that line', index, 'picture_anchor_not_in_line');
        continue;
      }
      if (!e.visual) {
        skip(e, 'picture: no visual', index, 'picture_no_visual');
        continue;
      }
    } else if (!spans.some(([a, b]) => a - MOMENT_MARGIN_S <= e.start && e.start <= b + MOMENT_MARGIN_S)) {
      skip(e, `starts outside every speaker-moment span (+-${formatG(MOMENT_MARGIN_S)} s)`, index, 'outside_speaker_moment', { margin_s: MOMENT_MARGIN_S, spans: spans.length });
      continue;
    }
    const twin = plain.find((x): x is Timed => x.effect_id === eid && timed(x) && Math.abs(x.start - e.start) < TOGETHER_S);
    if (twin) {
      skip(
        e,
        twin.start !== e.start || twin.end !== e.end ? `the plain answer has ${eid} at ${py(twin.start)}-${py(twin.end)} (kept)` : `the plain answer has the same ${eid}`,
        index,
        'plain_has_it',
        { plain_start: twin.start, plain_end: twin.end }
      );
      continue;
    }
    const { maxPerVideo: cap, gapS: gap } = allowed.get(eid)!;
    const a = e.start;
    const b = e.end;
    const near = out.find((x): x is Timed => timed(x) && Math.abs(x.start - a) < TOGETHER_S && !pairOk(x.effect_id, eid));
    const same = out.filter((x): x is Timed => x.effect_id === eid && timed(x));
    const busy = ctx.activity.find(([x, y]) => a < y + 0.01 && x - 0.01 < b);
    const isFacecam = !!facecam && facecam.has(eid);
    let why: string | null = null;
    // the candidates log's reason code and numbers for `why` (diagnosis trace only)
    let code = 'skipped';
    let detail: { [key: string]: unknown } = {};
    if (near) {
      why = `within ${formatG(TOGETHER_S)} s of ${py(near.effect_id)} ${py(near.start)}`;
      code = 'near_other_effect';
      detail = { other: near.effect_id, other_start: near.start, together_s: TOGETHER_S };
    } else if (same.length >= cap) {
      why = `${eid} is at its cap of ${cap}`;
      code = 'at_cap';
      detail = { cap, used: same.length };
    } else if (same.some((x) => a - x.end < gap - 0.01 && x.start - b < gap - 0.01)) {
      why = `closer than ${formatG(gap)} s to another ${eid}`;
      code = 'cooldown';
      detail = { gap_s: gap };
    } else if (busy && !isFacecam) {
      why = `overlaps the activity ${formatG(busy[0])}-${formatG(busy[1])} (${busy[2]})`;
      code = 'on_activity';
      detail = { activity_start: busy[0], activity_end: busy[1], activity: busy[2] };
    } else if (picture) {
      // K7: the picture checks of check()
      const { minS: lo, maxS: hi } = allowed.get(eid)!;
      const pics = out.filter((x): x is Timed => isContent(x.effect_id) && timed(x));
      const starts = [...pics.map((x) => x.start)].sort((x, y) => x - y).concat([a]);
      if (!(lo - 0.05 <= b - a && b - a <= hi + 0.05)) {
        why = `lasts ${formatFixed(b - a, 2)} s, allowed ${formatG(lo)}-${formatG(hi)} s`;
        code = 'picture_length';
        detail = { length_s: b - a, min_s: lo, max_s: hi };
      } else if (pics.some((x) => a < x.end && x.start < b)) {
        why = 'overlaps another picture';
        code = 'picture_overlap';
      } else if (ctx.noPicture.some(([x, y]) => x <= a && a < y)) {
        why = 'starts in a no-picture time';
        code = 'no_picture_time';
      } else if (starts.some((s0) => starts.filter((t) => s0 <= t && t < s0 + PICTURES_WINDOW_S).length > PICTURES_MAX_PER_MIN)) {
        why = `more than ${PICTURES_MAX_PER_MIN} pictures within ${formatG(PICTURES_WINDOW_S)} s`;
        code = 'pictures_per_window';
        detail = { max: PICTURES_MAX_PER_MIN, window_s: PICTURES_WINDOW_S };
      }
    }
    if (why) {
      skip(e, why, index, code, detail);
      continue;
    }
    out.push(e);
    const reason = picture
      ? 'a picture with its reason in the transcript (the prompt carried a KNOWN MOOD), nothing like it in the plain answer'
      : 'at a speaker moment, nothing like it in the plain answer';
    info.added.push({ effect_id: eid, start: a, end: b, why: reason });
    log.push(`clef    add  ${eid} ${py(a)}-${py(b)}: ${reason}`);
    row(e, index, true, undefined, { picture }, reason);
  }
  out.sort((x, y) => (isNum(x.start) ? x.start : 0) - (isNum(y.start) ? y.start : 0));
  return { merged: out, log, info };
};

// sim: run.py:check: every rule the answer breaks. The model is not trusted; this is what code would enforce. The sim prints it; the step records
// it in the trace and goes on. `effects` null: the answer was no JSON of the shape. With a `log` (diagnosis trace, TSD-04), one `effect_check` row per
// problem: the item (or the effect id / the pictures for a rule over several), the reason code and the numbers; the log changes nothing.
export const checkEffects = (effects: EffectItem[] | null, ctx: EffectsContext, log?: CandidatesLog): string[] => {
  // a problem: its line (as before) and, for the trace only, its row
  const problem = (problems: string[], text: string, subject: () => { [key: string]: unknown }, id: string, reason: string, detail: { [key: string]: unknown } = {}) => {
    problems.push(text);
    log?.add(() => ({ point: 'effect_check', subject: subject(), picked: null, candidates: [{ id, ok: false, reason, detail }], note: text }));
  };
  if (!Array.isArray(effects)) {
    const problems: string[] = [];
    problem(problems, 'answer is not the JSON shape asked for', () => ({ answer: 'not_json_shape' }), 'answer', 'not_json_shape');
    return problems;
  }
  const { allowed } = ctx.registry;
  const problems: string[] = [];
  const shown: Array<[number, number, number]> = [];
  effects.forEach((e, index) => {
    const n = index + 1;
    const eid = e.effect_id;
    const a = e.start;
    const b = e.end;
    const tag = `#${n} ${py(eid)} ${py(a)}-${py(b)}`;
    const subject = () => effectSubject(e, { index: n });
    const flag = (text: string, reason: string, detail: { [key: string]: unknown } = {}) => problem(problems, text, subject, tag, reason, detail);
    if (typeof eid !== 'string' || !allowed.has(eid)) {
      flag(`${tag}: not an allowed effect_id, the app cannot play it`, 'not_allowed');
      return;
    }
    if (!isNum(a) || !isNum(b) || b < a) {
      flag(`${tag}: bad times`, 'bad_times');
      return;
    }
    const { minS: lo, maxS: hi } = allowed.get(eid)!;
    if (!(lo - 0.05 <= b - a && b - a <= hi + 0.05)) {
      flag(`${tag}: lasts ${formatFixed(b - a, 2)} s, allowed ${formatG(lo)}-${formatG(hi)} s`, 'length', { length_s: b - a, min_s: lo, max_s: hi });
    }
    if (isContent(eid)) {
      if (!e.visual) {
        flag(`${tag}: no visual`, 'picture_no_visual');
      }
      for (const [x, y, what] of ctx.activity) {
        if (a < y + 0.01 && x - 0.01 < b) {
          flag(`${tag}: overlaps activity ${formatG(x)}-${formatG(y)} (${what})`, 'picture_on_activity', { activity_start: x, activity_end: y, activity: what });
        }
      }
      for (const [x, y, other] of shown) {
        if (a < y && x < b) {
          flag(`${tag}: overlaps #${other}`, 'picture_overlap', { other });
        }
      }
      for (const [x, y] of ctx.noPicture) {
        if (x <= a && a < y) {
          flag(`${tag}: starts in the no-picture time ${formatFixed(x, 1)}-${formatFixed(y, 1)}`, 'no_picture_time', { from_s: x, to_s: y });
        }
      }
      shown.push([a, b, n]);
    }
  });
  const starts = effects
    .filter((e) => isContent(e.effect_id) && isNum(e.start))
    .map((e) => e.start as number)
    .sort((x, y) => x - y);
  for (const a of starts) {
    if (starts.filter((x) => a <= x && x < a + PICTURES_WINDOW_S).length > PICTURES_MAX_PER_MIN) {
      problem(
        problems,
        `more than ${PICTURES_MAX_PER_MIN} pictures within ${formatG(PICTURES_WINDOW_S)} s from ${py(a)} s`,
        () => ({ effect_id: 'pictures', from_s: a }),
        `pictures from ${py(a)}`,
        'pictures_per_window',
        { max: PICTURES_MAX_PER_MIN, window_s: PICTURES_WINDOW_S, starts }
      );
      break;
    }
  }
  const ok = effects
    .filter((e): e is Timed => typeof e.effect_id === 'string' && allowed.has(e.effect_id) && timed(e))
    .sort((x, y) => x.start - y.start);
  for (const eid of new Set(ok.map((e) => e.effect_id as string))) {
    const same = ok.filter((e) => e.effect_id === eid);
    const { maxPerVideo: cap, gapS: gap } = allowed.get(eid)!;
    if (same.length > cap) {
      problem(problems, `${eid}: used ${same.length} times, at most ${cap} per video`, () => ({ effect_id: eid }), eid, 'over_cap', { used: same.length, cap });
    }
    same.slice(1).forEach((y, k) => {
      const x = same[k];
      if (y.start - x.end < gap - 0.01) {
        problem(problems, `${eid}: ${py(x.end)} -> ${py(y.start)} is closer than ${formatG(gap)} s apart`, () => ({ effect_id: eid, start: y.start }), effectTag(y), 'cooldown', {
          previous_end: x.end,
          gap_s: gap,
        });
      }
    });
  }
  ok.slice(1).forEach((y, k) => {
    const x = ok[k];
    if (y.start - x.start < TOGETHER_S && !pairOk(x.effect_id, y.effect_id)) {
      problem(
        problems,
        `two marks at one moment: ${py(x.effect_id)} ${py(x.start)} + ${py(y.effect_id)} ${py(y.start)}`,
        () => ({ effect_id: y.effect_id, start: y.start }),
        effectTag(y),
        'two_at_one_moment',
        { other: x.effect_id, other_start: x.start, together_s: TOGETHER_S }
      );
    }
  });
  return problems;
};

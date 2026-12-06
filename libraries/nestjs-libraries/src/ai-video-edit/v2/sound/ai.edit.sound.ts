// AI edit flow v2 (TS2-16, guide Step 30, D6.11): the sound effects of the edit. The planned visuals as the moments call lists them, the
// snap of each model moment onto its word or visual with the caps, and the pick of one library file per moment. Pure: the model answers, the
// time map, the plan and the render's length come in as data; the calls and the rows are in `AiVideoEditFlowService`.
// sim: sound.py (visuals, speech_spans, overlap, drawing_windows, place_moments, lead_in, play_full, pick_effects, main's effect rows).
import { ActivityRow } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.abridge';
import { CONTRACT_MIRROR } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/contract.mirror';
import { ClefTags, SfxItem, SoundLibrary, fitsMoment } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import { SfxLists, SoundVisual } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.prompts';
import { AnswerError, answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { formatFixed, formatG, pyFloorDiv, pyInt, pyRound, pySum, reprFloat, reprStr } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { PyRandom } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/random';
import { PY_SPACE, SubtitleWord, findAnchor, modelText } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.transcript';
import { Candidate, CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';

// ---- variables (viewer-facing numbers agreed with the owner's side, 2026-12-01; sim: sound.py) ----
export const SECONDS_PER_EFFECT = 10; // density ceiling: on average at most one effect per this many seconds
export const MIN_GAP_S = 3.0; // never two effects closer than this
export const NO_SOUND_BEFORE_S = 0.5; // none in the first half second
export const MAX_SFX_S = 4.0; // a short effect plays at most 4 s
export const CUT_FADE_S = 0.3; // fade when an effect is cut short (4 s limit or the next effect)
export const SFX_UNDER_VOICE_DB: { [level: string]: number } = { subtle: 8, clear: 5, big: 3 }; // an effect's loudness this far under the voice
export const SFX_SPEECH_DUCK_DB = 3; // and this much lower again when it plays over speech
export const MAX_ON_SPEECH_S = 1.5; // an effect that lands on speech plays at most this long (full length only in a pause)
export const BIG_MAX = 1; // "big" is rare in a talk video
export const BIG_SPEECH_SHARE = 0.2; // and needs a pause: at most this share of it over speech
export const LONG_LEAD_S = 0.4; // a build longer than this (or a riser) must sit mostly in a pause
export const PAUSE_SHARE = 0.6; // "mostly": at least this share of the build is outside words
// sim: cuts.py:SFX_CUT_GUARD_S. No sound effect plays this close to a cut.
export const SFX_CUT_GUARD_S = 0.3;
// sim: sound.py:CLEF_PRO_PCT. Effects: drop the library's bottom 25 % by `professional` (relative; no absolute cut).
const CLEF_PRO_PCT = 25;

const SPACE = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, 'g');
const pyStrip = (text: string): string => text.replace(SPACE, '');
const has = (list: object, key: unknown): boolean => typeof key === 'string' && Object.prototype.hasOwnProperty.call(list, key);

// Python `repr(x)` of a JSON value in a note that only goes to the trace.
const repr = (value: unknown): string =>
  value === null || value === undefined ? 'None' : typeof value === 'string' ? reprStr(value) : typeof value === 'boolean' ? (value ? 'True' : 'False') : typeof value === 'number' ? (Number.isInteger(value) ? String(value) : reprFloat(value)) : JSON.stringify(value);

// Python `float(x)` of a JSON value, or null where it raises (None, a list, a text that is no number).
const floatOf = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string') {
    const text = pyStrip(value).replace(/(\d)_(?=\d)/g, '$1');
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) {
      return Number(text);
    }
    if (/^[+-]?(inf|infinity)$/i.test(text)) {
      return text.startsWith('-') ? -Infinity : Infinity;
    }
    if (/^[+-]?nan$/i.test(text)) {
      return NaN;
    }
  }
  return null;
};

// ---- the planned visuals ----

// A plan item as the moments call reads it (sim: plan.json items).
export interface SoundPlanItem {
  id: string;
  effect: string;
  start_ms: number;
  end_ms: number;
  component?: { [name: string]: unknown } | null;
  params?: { [name: string]: unknown } | null;
  reason?: string;
}

// Python truthiness of a JSON value, for the `or` chains of the sim.
const truthy = (value: unknown): boolean =>
  !(value === null || value === undefined || value === false || value === 0 || value === '' || (Array.isArray(value) && !value.length));

// sim: sound.py:contract_describe. {effect id: what it does, in plain words} from the registry mirror (the pace sentence removed).
const describe = (): Map<string, string> =>
  new Map(CONTRACT_MIRROR.effects.map((effect) => [effect.id, modelText(effect.describe === undefined ? effect.id : effect.describe)]));

// sim: sound.py:visuals. The planned visuals as {id, at (entrance, s), what (plain words)}.
export const soundVisuals = (items: SoundPlanItem[]): SoundVisual[] => {
  const desc = describe();
  return items.map((item) => {
    const comp = item.component ?? {};
    const prm = item.params ?? {};
    let what: string;
    if (comp.type === 'styled_text') {
      what = `text "${comp.text === undefined ? '' : String(comp.text)}"`;
    } else if (comp.type === 'icon_image' || comp.type === 'icon_video') {
      const kind = comp.type === 'icon_video' ? 'animation' : 'icon';
      what = `${kind}: ` + (item.reason ?? '').replace(new RegExp(`^(animated_clip|icon):[${PY_SPACE}]*`), '');
    } else {
      what = (desc.get(item.effect) ?? item.effect).replace(/\.+$/, '');
    }
    const span = item.end_ms - item.start_ms;
    const band = prm.band && typeof prm.band === 'object' && !Array.isArray(prm.band) ? (prm.band as { [name: string]: unknown }) : null;
    const candidates = [band?.enter_ms, prm.entry_ms, prm.in_ms];
    const entry = Number(candidates.find(truthy) ?? (item.effect.startsWith('tr_') ? span : 0));
    const at = (item.start_ms + Math.min(entry, 300) / 2) / 1000;
    return { id: item.id, at: pyRound(at, 2), start: item.start_ms / 1000, what, effect: item.effect };
  });
};

// The visuals as the prompt lists them: "- id at s: what" (sim: moments_prompt's `vis_lines`).
export const visualLines = (vis: SoundVisual[]): string => vis.map((v) => `- ${v.id} ${formatG(v.at)} s: ${v.what}`).join('\n') || '- none';

// ---- the facts of the render the moments are placed on ----

// sim: sound.py:speech_spans. [from s, to s] of each spoken word.
export const speechSpans = (words: SubtitleWord[]): [number, number][] => words.map((w): [number, number] => [w.startMs / 1000, w.endMs / 1000]);

// sim: sound.py:overlap. How much of [a, b] lies over speech.
export const overlap = (a: number, b: number, spans: [number, number][]): number =>
  pySum(spans.map(([x, y]) => Math.max(0.0, Math.min(b, y) - Math.max(a, x))));

// sim: sound.py:drawing_windows. [from s, to s] where the speaker draws (the abridged activity).
export const drawingWindows = (activity: ActivityRow[]): [number, number][] =>
  activity.filter(([, , what]) => what.includes('drawing')).map(([a, b]): [number, number] => [a, b]);

// sim: sound.py:main. The most effects this long a video may carry.
export const effectCap = (durationS: number): number => Math.max(1, pyInt(pyFloorDiv(durationS, SECONDS_PER_EFFECT)));

// The moments of an answer: a list of objects (the sim iterates and copies each as a dict; a different shape stops its run, here the call is made
// again, Q14). The answer's words are never put in the error.
export const parseMoments = (answer: string): RawMoment[] => {
  const rows = answerJson(answer, 'moments');
  if (!Array.isArray(rows) || rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new AnswerError('TypeError');
  }
  return rows as RawMoment[];
};

// What a model moment holds (sim: moments_prompt's OUTPUT); the fields are as the model wrote them.
export type RawMoment = { [field: string]: unknown };

// A moment kept after the snap and the caps (sim: place_moments' kept dict).
export interface Moment extends RawMoment {
  rank: number;
  moment: string;
  mood: string | null;
  intensity: string;
  hit: number;
  on: 'visual' | 'word';
  word: string | null;
  word_s: number | null;
  visual_id: string | null;
  visual_what: string | null;
  visual_effect?: string;
}

export type DroppedMoment = RawMoment & { reason_left_out: string };

// The facts of the render a moment is placed on.
export interface PlaceContext {
  words: SubtitleWord[];
  vis: SoundVisual[];
  // [from s, to s] of the speaker's drawing; the jump-cut points (s, output time, sorted)
  drawing: [number, number][];
  cutPointsS: number[];
  durationS: number;
}

// A model field as the candidates log shows it: a JSON value as written (never an object the log could share).
const asWritten = (value: unknown): unknown => (value === undefined ? null : typeof value === 'object' && value !== null ? JSON.stringify(value) : value);

// sim: sound.py:place_moments. Model moments -> [{hit, word, visual, ...}] in time order, within the caps. Every moment left out is logged. With a
// `log` (diagnosis trace, TSD-03), one `sound_moment` row per model moment: kept or the reason code it was left out, and the word / visual / time it
// was anchored to. The log changes nothing here.
export const placeMoments = (
  raw: RawMoment[],
  lists: SfxLists,
  ctx: PlaceContext,
  notes: string[],
  log?: CandidatesLog
): { kept: Moment[]; dropped: DroppedMoment[]; cap: number } => {
  const { words, vis, drawing, cutPointsS, durationS } = ctx;
  const byVis = new Map(vis.map((v) => [v.id, v]));
  const cap = effectCap(durationS);
  const kept: Moment[] = [];
  const dropped: DroppedMoment[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const rank = index + 1;
    const m: RawMoment = { ...raw[index], rank };
    // what the log knows of the anchor so far (filled in as the snap goes)
    const anchored: { [field: string]: unknown } = {};
    const row = (candidate: Candidate, note?: string) =>
      log?.add(() => ({
        point: 'sound_moment',
        subject: {
          rank,
          moment: asWritten(raw[index].moment),
          time: asWritten(raw[index].time),
          anchor: asWritten(raw[index].anchor),
          visual: asWritten(raw[index].visual),
          mood: asWritten(raw[index].mood),
          intensity: asWritten(raw[index].intensity),
        },
        picked: candidate.ok ? candidate.id : null,
        candidates: [candidate],
        ...(note === undefined ? {} : { note }),
      }));
    const why = (reason: string, code: string, detail: { [field: string]: unknown } = {}) => {
      dropped.push({ ...m, reason_left_out: reason });
      row({ id: `rank_${rank}`, ok: false, reason: code, detail: { ...anchored, ...detail } }, reason);
    };
    if (!has(lists.moment, m.moment)) {
      why(`moment ${repr(m.moment)} is not in the list`, 'moment_not_in_list');
      continue;
    }
    if (!has(lists.intensity, m.intensity)) {
      m.intensity = 'clear';
    }
    if (!has(lists.mood, m.mood)) {
      m.mood = null;
    }
    const t = floatOf(m.time);
    const k = findAnchor(typeof m.anchor === 'string' ? m.anchor : null, t !== null ? t : 0, words);
    let word: SubtitleWord | null = k !== null ? words[k] : null;
    const visualId = pyStrip(truthy(m.visual) ? (typeof m.visual === 'string' ? m.visual : String(m.visual)) : '');
    let v = byVis.get(visualId) ?? null;
    if (word === null && t !== null) {
      // anchor not found: nearest word start to the time
      let near: SubtitleWord | null = null;
      for (const w of words) {
        if (near === null || Math.abs(w.startMs / 1000 - t) < Math.abs(near.startMs / 1000 - t)) {
          near = w;
        }
      }
      if (near && Math.abs(near.startMs / 1000 - t) <= 1.0) {
        word = near;
        notes.push(`rank ${rank}: anchor ${repr(m.anchor)} not found, snapped to ${reprStr(near.text)}`);
        anchored.anchor_not_found = true;
      }
    }
    anchored.word = word ? word.text : null;
    anchored.word_s = word ? word.startMs / 1000 : null;
    anchored.visual_id = v ? v.id : null;
    anchored.visual_at = v ? v.at : null;
    let hit: number;
    let on: 'visual' | 'word';
    if (v && (word === null || Math.abs(v.at - word.startMs / 1000) <= 1.0)) {
      hit = v.at;
      on = 'visual';
    } else if (word !== null) {
      hit = word.startMs / 1000;
      on = 'word';
      if (v) {
        notes.push(`rank ${rank}: visual ${v.id} is over 1 s from the word, the sound stays on the word`);
        anchored.visual_over_1s_from_word = v.id;
        v = null;
      }
      // K3 (the stressed word a moment tied to no visual snaps to) is not ported: guide Step 2
    } else {
      why('its time lands on no word and no visual', 'no_word_or_visual');
      continue;
    }
    anchored.hit = hit;
    anchored.on = on;
    if (hit < NO_SOUND_BEFORE_S) {
      why(`in the first ${formatG(NO_SOUND_BEFORE_S)} s`, 'too_early');
      continue;
    }
    if (drawing.some(([a, b]) => a - 0.2 <= hit && hit <= b + 0.2)) {
      why("over the speaker's own drawing", 'over_drawing');
      continue;
    }
    if (cutPointsS.some((p) => Math.abs(p - hit) < SFX_CUT_GUARD_S)) {
      why(`within ${formatG(SFX_CUT_GUARD_S)} s of a cut`, 'near_cut');
      continue;
    }
    const near = kept.filter((x) => Math.abs(x.hit - hit) < MIN_GAP_S);
    if (near.length) {
      why(`within ${formatG(MIN_GAP_S)} s of a more important sound at ${formatFixed(near[0].hit, 2)} s`, 'near_other_sound', { other_rank: near[0].rank, other_hit: near[0].hit });
      continue;
    }
    if (kept.length >= cap) {
      why(`over the density cap (${cap} for ${formatFixed(durationS, 0)} s)`, 'over_cap', { cap, kept: kept.length });
      continue;
    }
    kept.push({
      ...(m as Moment),
      hit: pyRound(hit, 3),
      on,
      word: word ? word.text : null,
      word_s: word ? word.startMs / 1000 : null,
      visual_id: v ? v.id : null,
      visual_what: v ? v.what : null,
    });
    row({ id: `rank_${rank}`, ok: true, detail: { ...anchored, hit: pyRound(hit, 3), mood: m.mood as string | null, intensity: m.intensity as string } });
  }
  return { kept: kept.sort((a, b) => a.hit - b.hit), dropped, cap };
};

// ---- P4 code: pick a file per moment ----

// sim: sound.py:lead_in, play_full.
export const leadIn = (f: SfxItem): number => (f.hit_ms - f.lead_silence_ms) / 1000;
export const playFull = (f: SfxItem): number => Math.min((f.audible_end_ms - f.lead_silence_ms) / 1000, MAX_SFX_S);

const SOFTER: { [level: string]: string[] } = { big: ['big', 'clear', 'subtle'], clear: ['clear', 'subtle'], subtle: ['subtle'] };

// A file placed on a moment (sim: pick_effects' placed dict).
export interface PlacedEffect {
  m: Moment;
  f: SfxItem;
  start: number;
  play: number;
  cut: boolean;
  level: string;
  over_speech: boolean;
}

// What K1 (Clef) kept out of the effects (sim: CLEF_LOG["sfx"]).
export interface ClefLogRow {
  id: string;
  why: string;
}

// sim: sound.py:_clef_pro_min. The effects cut-off for `professional`: the library's own 25th percentile. The question's absolute values run low for
// almost every effect (median 0.10), so only a relative cut-off works; it removes the effects Clef ranks least fitting a talk video (cartoon
// creatures, yawns, laughs, crowds, party horns). null when the family is off.
export const clefProMin = (tags: ClefTags): number | null => {
  if (tags.off.has('professional')) {
    return null;
  }
  const v = Object.values(tags.tags)
    .filter((a) => 'professional' in a && 'character' in a)
    .map((a) => a.professional!.noul)
    .sort((x, y) => x - y);
  return v.length ? v[Math.floor((v.length * CLEF_PRO_PCT) / 100)] : null;
};

export interface PickInput {
  lib: SoundLibrary;
  tags: ClefTags;
  spans: [number, number][];
  durationS: number;
  drawing: [number, number][];
  cutPointsS: number[];
}

// What `fitOf` answers: the fit (start, play, cut) and the seconds over speech, or the first reason the file cannot sound here (diagnosis trace).
type FitAnswer = { fit: [number, number, boolean]; onSpeech: number } | { reason: string; detail: { [field: string]: unknown } };

// A file that can sound on the moment, with its score (sim: pick_effects' cands).
type Cand = { score: number; f: SfxItem; fit: [number, number, boolean] };

// sim: sound.py:pick_effects. One file per moment, or none: silence beats a wrong sound. The file must carry the moment and fit the mood; intensity may
// only step down; "big" needs a pause and is rare; human voices only in a pause; on speech an effect plays at most MAX_ON_SPEECH_S. Moments left out
// go on the `dropped` list, the changes on `notes`; the K1 exclusions on `clefLog`. With a `log` (diagnosis trace, TSD-03), one `sound_effect` row
// per moment with EVERY file of `lib.sfx` and the first reason it was not picked; the log reads the same checks and draws nothing from `rng`, so
// the picks are the same with and without it.
export const pickEffects = (
  moments: Moment[],
  input: PickInput,
  rng: PyRandom,
  dropped: DroppedMoment[],
  notes: string[],
  clefLog: ClefLogRow[],
  log?: CandidatesLog
): PlacedEffect[] => {
  const { lib, tags, spans, durationS, drawing, cutPointsS } = input;
  const used = new Set<string>();
  const placed: PlacedEffect[] = [];
  let prevEnd = 0.0;
  let bigs = 0;
  const proMin = clefProMin(tags);
  const proSeen = new Set<string>();
  moments.forEach((m, k) => {
    const nxt = k + 1 < moments.length ? moments[k + 1].hit : durationS;
    const limit = Math.min(nxt - 0.3, durationS - 0.05, ...cutPointsS.filter((p) => p > m.hit).map((p) => p - SFX_CUT_GUARD_S));
    const afterCut = Math.max(0.0, ...cutPointsS.filter((p) => p < m.hit).map((p) => p + SFX_CUT_GUARD_S));

    // the fit (start, play, cut) when the file can sound here at this level, else the first reason it cannot
    const fitOf = (f: SfxItem, level: string): FitAnswer => {
      if (used.has(f.id)) {
        return { reason: 'used', detail: {} };
      }
      const li = leadIn(f);
      const start = m.hit - li;
      if (start < Math.max(0.0, prevEnd + 0.05, afterCut)) {
        // overlaps the last one, or starts near a cut
        return { reason: start < afterCut && afterCut >= prevEnd + 0.05 ? 'near_cut' : 'overlaps_last', detail: { start, lead_in: li, prev_end: prevEnd, after_cut: afterCut } };
      }
      if ((f.shape === 'rise' || li > LONG_LEAD_S) && li > 0) {
        const pauseShare = 1 - overlap(start, m.hit, spans) / li;
        if (pauseShare < PAUSE_SHARE) {
          return { reason: 'build_over_words', detail: { start, lead_in: li, pause_share: pauseShare } }; // a build over words: use a short hit instead
        }
      }
      let play = playFull(f);
      let cut = (f.audible_end_ms - f.lead_silence_ms) / 1000 > MAX_SFX_S;
      if (overlap(start, start + play, spans) > 0.05 && play > MAX_ON_SPEECH_S) {
        play = MAX_ON_SPEECH_S;
        cut = true; // on speech: short, with a fade
      }
      if (start + play > limit) {
        play = limit - start;
        cut = true;
      }
      if (play < li + 0.25) {
        return { reason: 'too_short', detail: { start, play, lead_in: li, limit } };
      }
      const onSpeech = overlap(start, start + play, spans);
      if (f.human_voice && onSpeech > 0.05) {
        return { reason: 'voice_over_speech', detail: { start, play, on_speech_s: onSpeech } }; // voices compete with the words
      }
      if (level === 'big' && onSpeech > BIG_SPEECH_SHARE * play) {
        return { reason: 'big_needs_pause', detail: { start, play, on_speech_s: onSpeech } }; // a big hit needs a pause
      }
      if (drawing.some(([a, b]) => start < b && a < start + play)) {
        return { reason: 'over_drawing', detail: { start, play } };
      }
      return { fit: [start, play, cut], onSpeech };
    };
    // (start, play, cut) when the file can sound here at this level, else null
    const fits = (f: SfxItem, level: string): [number, number, boolean] | null => {
      const answer = fitOf(f, level);
      return 'fit' in answer ? answer.fit : null;
    };
    // the file's mood must fit
    const moodOut = (f: SfxItem): boolean => Boolean(m.mood) && !(f.moods.includes(m.mood as string) || f.clap_moods.includes(m.mood as string));
    // K1: the file's `professional` answer when it is under the library's cut-off, else null
    const notPro = (f: SfxItem): number | null => {
      const tag = tags.tags[f.id];
      return tag && Object.keys(tag).length && proMin !== null && 'professional' in tag && tag.professional!.noul < proMin ? tag.professional!.noul : null;
    };
    const scoreOf = (f: SfxItem): number => {
      let score = Number(m.mood !== null && f.clap_moods.includes(m.mood)) + Number((f.audible_end_ms - f.lead_silence_ms) <= 4000);
      if (m.visual_id && f.slot === 'whoosh' && /^(tr|f|v)_/.test(m.visual_effect ?? '')) {
        score += 2;
      }
      const tag = tags.tags[f.id];
      if (tag && (tag.character?.choice === 'soft' || tag.character?.choice === 'neutral')) {
        score += 1;
      }
      return score;
    };

    const levels = SOFTER[m.intensity].filter((x) => x !== 'big' || bigs < BIG_MAX);
    let choice: { f: SfxItem; fit: [number, number, boolean]; level: string } | null = null;
    // the round (level, heard) that found files, and those files (diagnosis trace only)
    let won: { level: string; heard: boolean; cands: Cand[] } | null = null;
    for (const level of levels) {
      for (const heard of [true, false]) {
        const cands: Cand[] = [];
        for (const f of lib.sfx) {
          if (!fitsMoment(f, m.moment) || f.intensity !== level || Boolean(f.review.heard) !== heard) {
            continue;
          }
          if (moodOut(f)) {
            continue;
          }
          const p = notPro(f);
          if (p !== null) {
            if (!proSeen.has(f.id)) {
              proSeen.add(f.id);
              notes.push(`clef: ${f.id} not professional (${formatFixed(p, 2)})`);
              clefLog.push({ id: f.id, why: `not professional (${formatFixed(p, 2)} < ${formatFixed(proMin as number, 2)})` });
            }
            continue;
          }
          const fit = fits(f, level);
          if (fit === null) {
            continue;
          }
          cands.push({ score: scoreOf(f), f, fit });
        }
        if (cands.length) {
          const best = Math.max(...cands.map((c) => c.score));
          const top = cands.filter((c) => c.score === best).sort((a, b) => (a.f.id < b.f.id ? -1 : a.f.id > b.f.id ? 1 : 0));
          choice = { ...rng.choice(top), level };
          won = { level, heard, cands };
          break;
        }
      }
      if (choice) {
        break;
      }
    }
    // the log reads the state of this moment before the pick is booked (used, prevEnd, bigs)
    if (log) {
      const picked = choice as { f: SfxItem } | null;
      const round = won as { level: string; heard: boolean; cands: Cand[] } | null;
      log.add(() => {
        const roundOf = (level: string, heard: boolean) => levels.indexOf(level) * 2 + (heard ? 0 : 1);
        const wonAt = round ? roundOf(round.level, round.heard) : Infinity;
        const best = round ? Math.max(...round.cands.map((c) => c.score)) : null;
        const candidates = lib.sfx.map((f): Candidate => {
          const out = (reason: string, detail?: { [field: string]: unknown }): Candidate => ({ id: f.id, ok: false, reason, ...(detail ? { detail } : {}) });
          if (used.has(f.id)) {
            return out('used');
          }
          if (!fitsMoment(f, m.moment)) {
            return out('moment_mismatch');
          }
          if (!levels.includes(f.intensity)) {
            return out(`intensity_${f.intensity}`, { intensity: f.intensity, levels });
          }
          const heard = Boolean(f.review.heard);
          if (roundOf(f.intensity, heard) > wonAt) {
            // a stronger level, or the owner-heard files of the same level, already gave files: this round was never looked at
            return out(f.intensity === round!.level ? 'heard_round' : `intensity_${f.intensity}`, { intensity: f.intensity, heard, round_not_reached: true });
          }
          if (moodOut(f)) {
            return out('mood_mismatch', { moods: f.moods, clap_moods: f.clap_moods });
          }
          const p = notPro(f);
          if (p !== null) {
            return out('not_professional', { professional: p, pro_min: proMin });
          }
          const answer = fitOf(f, f.intensity);
          if (!('fit' in answer)) {
            return out(answer.reason, { ...answer.detail, human_voice: f.human_voice });
          }
          const [start, play, cut] = answer.fit;
          const score = scoreOf(f);
          const detail = { start, play, cut, on_speech_s: answer.onSpeech, human_voice: f.human_voice };
          if (picked && picked.f.id === f.id) {
            return { id: f.id, ok: true, score, detail };
          }
          return { id: f.id, ok: true, reason: score === best ? 'random_tie' : 'lower_score', score, detail };
        });
        return {
          point: 'sound_effect',
          subject: {
            index: k,
            rank: m.rank,
            hit: m.hit,
            word: m.word,
            moment: m.moment,
            mood: m.mood,
            intensity: m.intensity,
            visual_id: m.visual_id,
            visual_effect: m.visual_effect ?? null,
            levels,
            round: round ? `${round.level}/${round.heard ? 'heard' : 'not_heard'}` : null,
            prev_end: prevEnd,
            after_cut: afterCut,
            limit,
            pro_min: proMin,
          },
          picked: picked ? picked.f.id : null,
          candidates,
          ...(picked ? {} : { note: 'no kept file fits this moment and mood here: silence instead of a wrong sound' }),
        };
      });
    }
    if (choice === null) {
      dropped.push({
        ...m,
        reason_left_out: `no kept file fits this moment and mood (${m.moment}, ${m.mood === null ? 'None' : m.mood}, ${m.intensity} or softer) here: silence instead of a wrong sound`,
      });
      return;
    }
    const { f, fit, level } = choice;
    const [start, play, cut] = fit;
    if (level !== m.intensity) {
      notes.push(`${formatFixed(m.hit, 2)} s: asked ${m.intensity}, plays ${level}` + (m.intensity === 'big' ? ' (big needs a pause and is rare)' : ''));
    }
    bigs += Number(level === 'big');
    used.add(f.id);
    prevEnd = start + play;
    placed.push({ m, f, start: pyRound(start, 3), play: pyRound(play, 3), cut, level, over_speech: overlap(start, start + play, spans) > 0.05 });
  });
  return placed;
};

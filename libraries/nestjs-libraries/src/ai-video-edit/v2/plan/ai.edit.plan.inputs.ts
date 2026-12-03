// AI edit flow v2 (TS2-07, guide Step 8, round trip D, Q6 b): the planner's inputs from the phone's cuts.json. The phone sends the whole
// cuts.json (source ms) with `plan-request`; the server builds the time map and the trimmed words and event log on the OUTPUT timeline
// exactly as the sim (cuts.py:trimmed_inputs): a word inside a cut (a false start, a warm-up, a phantom in removed silence) leaves the
// subtitles, nothing else does; every other time of the words, segments, activity, chapters and facecam track moves to output time.
// The server's source words are the transcript of this edit; the event log's parts are the request's (`activity_map`, `chapters`,
// `facecam_track`). The sim's old fixture `extra.json` (chapters of a recording whose log had none) is not ported: a log without chapters
// has none, as a phone's does.
import { ClefProfile, clefProfileOf, mapToOutput } from '@gitroom/nestjs-libraries/ai-video-edit/v2/clef/ai.edit.clef.profile';
import { SubtitleWord } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.transcript';
import { TimeMap, TimeMapCut } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.timemap';

// The parts of cuts.json the planner reads (the rest of the file is the phone's own record).
export interface CutsFile {
  source_ms: number;
  output_ms?: number;
  cuts: TimeMapCut[];
  // the kept part of each inhale, [from, to] in source ms (the sound turns it down, guide Step 32)
  inhales_kept_src?: [number, number][];
}

// A plan request the server cannot use (a different cuts.json shape): retrying cannot change it.
export class PlanInputsError extends Error {}

const whole = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PlanInputsError(`${what} is not a number`);
  }
  return value;
};

// Reads the cuts out of the stored request body (`cuts`, the phone's cuts.json): the source length and every cut's two times.
export const parseCuts = (raw: unknown): CutsFile => {
  const file = raw as { source_ms?: unknown; output_ms?: unknown; cuts?: unknown } | null;
  if (!file || typeof file !== 'object' || !Array.isArray(file.cuts)) {
    throw new PlanInputsError('cuts.json has no cuts list');
  }
  const sourceMs = whole(file.source_ms, 'source_ms');
  if (sourceMs <= 0) {
    throw new PlanInputsError('source_ms is not positive');
  }
  const cuts = file.cuts.map((cut: { src_start_ms?: unknown; src_end_ms?: unknown; jump_cut?: unknown; reason?: unknown; xfade_ms?: unknown }, n: number) => ({
    src_start_ms: whole(cut?.src_start_ms, `cut ${n} src_start_ms`),
    src_end_ms: whole(cut?.src_end_ms, `cut ${n} src_end_ms`),
    ...(typeof cut?.jump_cut === 'boolean' ? { jump_cut: cut.jump_cut } : {}),
    ...(typeof cut?.reason === 'string' ? { reason: cut.reason } : {}),
    ...(typeof cut?.xfade_ms === 'number' ? { xfade_ms: cut.xfade_ms } : {}),
  }));
  // only a pair of numbers counts: the inhale duck is a refinement, a different shape is left out rather than failing the edit
  const inhales = Array.isArray((file as { inhales_kept_src?: unknown }).inhales_kept_src)
    ? ((file as { inhales_kept_src: unknown[] }).inhales_kept_src.filter(
        (pair) => Array.isArray(pair) && pair.length === 2 && pair.every((v) => typeof v === 'number' && Number.isFinite(v))
      ) as [number, number][])
    : null;
  return {
    source_ms: sourceMs,
    ...(typeof file.output_ms === 'number' ? { output_ms: file.output_ms } : {}),
    cuts,
    ...(inhales ? { inhales_kept_src: inhales } : {}),
  };
};

// The subtitle file of the edit (sim: sub.json): the words with their times and the segments of the transcript.
export interface SubtitleFile {
  language?: string | null;
  words: SubtitleWord[];
  segments?: { text?: string; startMs: number; endMs: number; words?: SubtitleWord[] }[];
  [key: string]: unknown;
}

// The event log of the edit (sim: eventlog.json): the request's activity map, chapters (when the phone sent any) and facecam track.
export interface EventLogFile {
  video: { duration_ms: number; source_duration_ms?: number; [key: string]: unknown };
  activity_map: { type: string; start_ms: number; end_ms: number; [key: string]: unknown }[];
  chapters?: { t_ms?: number; start_ms?: number; [key: string]: unknown }[] | null;
  facecam_track: { t_ms: number; [key: string]: unknown }[];
  [key: string]: unknown;
}

export interface TrimmedInputs {
  tm: TimeMap;
  sub: SubtitleFile;
  eventlog: EventLogFile;
}

// sim: cuts.py:trimmed_inputs. Neither input is changed (the sim reads fresh files); the answer carries copies.
export const trimmedInputs = (cuts: CutsFile, source: { sub: SubtitleFile; eventlog: EventLogFile }): TrimmedInputs => {
  const tm = new TimeMap(cuts.source_ms, cuts.cuts);
  const gone = (w: SubtitleWord) => !tm.isKept(w.startMs) && !tm.isKept(Math.max(w.startMs, w.endMs - 1));
  const mapw = <T extends SubtitleWord>(w: T): T => ({ ...w, startMs: tm.s2o(w.startMs), endMs: tm.s2o(w.endMs) });

  const sub: SubtitleFile = JSON.parse(JSON.stringify(source.sub));
  sub.words = sub.words.filter((w) => !gone(w)).map(mapw);
  for (const seg of sub.segments ?? []) {
    const all = seg.words ?? [];
    const kept = all.filter((w) => !gone(w));
    if (kept.length !== all.length) {
      seg.text = kept.map((w) => w.text).join(' ');
    }
    seg.words = kept.map(mapw);
    seg.startMs = tm.s2o(seg.startMs);
    seg.endMs = tm.s2o(seg.endMs);
  }

  const eventlog: EventLogFile = JSON.parse(JSON.stringify(source.eventlog));
  for (const a of eventlog.activity_map ?? []) {
    a.start_ms = tm.s2o(a.start_ms);
    a.end_ms = tm.s2o(a.end_ms);
  }
  // the sim's own log names a chapter's time `t_ms`; the phone's request names it `start_ms` (guide S6)
  for (const c of eventlog.chapters ?? []) {
    if (typeof c.t_ms === 'number') c.t_ms = tm.s2o(c.t_ms);
    if (typeof c.start_ms === 'number') c.start_ms = tm.s2o(c.start_ms);
  }
  for (const f of eventlog.facecam_track ?? []) {
    f.t_ms = tm.s2o(f.t_ms);
  }
  eventlog.video.duration_ms = tm.outputMs;
  eventlog.video.source_duration_ms = cuts.source_ms;
  return { tm, sub, eventlog };
};

// What the plan steps keep with the job (the `plan_inputs` row): the cuts, the trimmed words and event log (output time) and the Clef
// profile mapped to output time (guide Step 9; null without Clef). The time map is rebuilt from the cuts (`planInputsOf`).
export interface StoredPlanInputs {
  source_ms: number;
  output_ms: number;
  cuts: TimeMapCut[];
  inhales_kept_src?: [number, number][];
  sub: SubtitleFile;
  eventlog: EventLogFile;
  clef: ClefProfile | null;
}

// `profile`: the Clef profile in source seconds (null = no Clef); sim: clef_profile.py:cmd_map.
export const storedPlanInputs = (cuts: CutsFile, trimmed: TrimmedInputs, profile: ClefProfile | null): StoredPlanInputs => ({
  source_ms: cuts.source_ms,
  output_ms: trimmed.tm.outputMs,
  cuts: cuts.cuts,
  ...(cuts.inhales_kept_src ? { inhales_kept_src: cuts.inhales_kept_src } : {}),
  sub: trimmed.sub,
  eventlog: trimmed.eventlog,
  clef: profile ? mapToOutput(profile, trimmed.tm) : null,
});

// The inputs of the plan steps from the stored row's answer; null when the row is not there yet.
export const planInputsOf = (stored: unknown): (Omit<StoredPlanInputs, 'clef'> & { tm: TimeMap; clef: ClefProfile | null }) | null => {
  const d = stored as StoredPlanInputs | null | undefined;
  if (!d || typeof d !== 'object' || !d.sub || !d.eventlog || !Array.isArray(d.cuts)) {
    return null;
  }
  return { ...d, clef: clefProfileOf(d.clef), tm: new TimeMap(d.source_ms, d.cuts) };
};

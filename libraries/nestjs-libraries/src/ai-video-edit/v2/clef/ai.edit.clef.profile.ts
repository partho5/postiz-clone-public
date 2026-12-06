// AI edit flow v2 (TS2-05, guide Steps 1 and 9, S12): the Clef K2 video profile, ported from the sim (`clef_profile.py`: value, floor_of,
// merge_spans, analyze, build_profile, map_to_output, families, on_moods_of, load, on, usable, peaks, music_line, mood_peak_lines,
// known_mood_lines, known_mood_section). The profile says how the speaker comes across, from the answers to the window questions
// (SOURCE seconds; `mapToOutput` adds the output seconds after the cuts). Clef never sets a time: all times are the windows'. Every
// consumer reads hints only; with no profile it runs exactly as without Clef.
// Every step after the cuts runs on the trimmed timeline in the sim (TRIM_INPUTS is always set), so the consumers below read the
// output times (`peaks_out_s`, `out_s`) and the profile they get has been through `mapToOutput`.
import { ClefClipAnswers } from '../../clef.omni.client';
import { CLEF_BANK, ClefBankQuestion } from '../data/clef.bank';
import { CLEF_CONTROLS, ClefControls } from '../data/clef.controls';
import { formatFixed, formatG, pyInt, pyRound, pySum } from '../py/format';
import { ClefWindow } from './ai.edit.clef.windows';
import { CandidatesLog } from '../trace/ai.edit.candidates';

// sim: clef_profile.py constants.
const MOOD_PRESENT = 0.15;
const CALM_PRESENT = 0.7;
const MOOD_VIDEO_SHARE = 0.3;
const PEAK_Z = 1.0;
const MAD_FLOOR = 0.05;
const FLOOR_NOUL = 0.5;
const FLOOR_ENERGY = 1.5;
// the mood peaks that feed sound and effects
export const PEAK_MOODS = ['excited', 'sarcastic', 'mocking', 'playful'];
// K7: a moment is listed as a KNOWN MOOD only at this value or more; a sudden calm moment (calm is normal) needs the second one
const KNOWN_MOOD_MIN = 0.3;
const KNOWN_CALM_MIN = 0.5;
const CALM_LINE = 'calmer than the rest of the video';

export interface ClefSignal {
  family: string;
  type: string;
  values: (number | null)[];
  mean: number;
  median: number;
  mad: number;
  per_window_z: (number | null)[];
  peaks_src_s: number[][];
  peaks_out_s: number[][] | null;
  per_second_z: (number | null)[];
  per_second_v: (number | null)[];
  per_second_z_out: (number | null)[] | null;
  per_second_v_out: (number | null)[] | null;
}

export interface ClefProfileWindow {
  src_s: [number, number];
  out_s: [number, number] | null;
  answers: { [question: string]: number | null };
}

// The profile as the sim writes `clef_profile.json` (so the golden spec can compare it); the server keeps it with the job.
export interface ClefProfile {
  version: number;
  bank_version: number;
  source_ms: number;
  windows: ClefProfileWindow[];
  signals: { [question: string]: ClefSignal };
  video_mood: {
    label: string;
    moods: { name: string; share: number }[];
    share_per_mood: { [mood: string]: number };
  };
  voice_energy: string | null;
  families_on: string[];
  families_off: string[];
  families_off_why: { [family: string]: string };
  // set by `mapToOutput`
  output_ms?: number;
}

// The time map `mapToOutput` needs (sim: timemap.TimeMap): `hasCuts` is the sim's `bool(tm)`: a map without cuts is no map, out = source.
export interface ClefTimeMap {
  hasCuts: boolean;
  outputMs: number;
  s2o(srcMs: number): number;
  o2s(outMs: number): number;
}

const WINDOW_QUESTIONS: ClefBankQuestion[] = CLEF_BANK.questions;

// sim: clef_profile.py:moods: the ids of the mood questions, in bank order.
const MOODS = WINDOW_QUESTIONS.filter((q) => q.family.startsWith('mood:')).map((q) => q.id);

// Python's `statistics.median` (the mean of the two middle values when the count is even).
const median = (xs: number[]): number => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// sim: clef_profile.py:value: the number of one answer (noul, or score); null when it is missing.
const valueOf = (answers: ClefClipAnswers | null, q: ClefBankQuestion): number | null => {
  const a = answers?.[q.id];
  if (!a) {
    return null;
  }
  return Number(q.type === 'noul' ? a.noul : a.score);
};

// sim: clef_profile.py:floor_of: the absolute floor of a peak (a flat video has a MAD at its floor, so a tiny wiggle must not read as a peak).
const floorOf = (q: ClefBankQuestion) => (q.family.startsWith('mood:') ? MOOD_PRESENT : q.id === 'energy' ? FLOOR_ENERGY : FLOOR_NOUL);

// sim: clef_profile.py:merge_spans: overlapping spans are one; touching ones stay two.
const mergeSpans = (spans: number[][]): number[][] => {
  const out: number[][] = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    if (out.length && a < out[out.length - 1][1]) {
      out[out.length - 1][1] = Math.max(out[out.length - 1][1], b);
    } else {
      out.push([a, b]);
    }
  }
  return out.map(([a, b]) => [pyRound(a, 3), pyRound(b, 3)]);
};

// sim: clef_profile.py:analyze: the profile body (source seconds): per question its values, median, MAD, z per window, peaks and per-second
// arrays; the video's mood and voice energy. `onMoods` limits which moods may name the video's mood (those whose control passed). `candidates`
// (diagnosis trace, TSD-05): a `clef_peak` row per question with every window, a peak or why not, from the same numbers (`familiesOn` says
// whether the question may feed a hint); it changes nothing.
const analyze = (
  ws: ClefWindow[],
  answers: (ClefClipAnswers | null)[],
  dur: number,
  onMoods: Set<string> | null,
  candidates?: CandidatesLog,
  familiesOn: readonly string[] = []
) => {
  const nSec = Math.ceil(dur - 1e-9);
  const signals: { [question: string]: ClefSignal } = {};
  for (const q of WINDOW_QUESTIONS) {
    const v = answers.map((a) => valueOf(a, q));
    const valid = v.filter((x): x is number => x !== null);
    if (!valid.length) {
      candidates?.add(() => ({
        point: 'clef_peak',
        subject: { qid: q.id, family: q.family, usable: false },
        picked: null,
        candidates: [],
        note: 'no_window_answered',
      }));
      continue;
    }
    const med = median(valid);
    const mad = median(valid.map((x) => Math.abs(x - med)));
    const z = v.map((x) => (x === null ? null : (x - med) / Math.max(mad, MAD_FLOOR)));
    const peaks = mergeSpans(ws.filter((_, k) => v[k] !== null && (z[k] as number) >= PEAK_Z && (v[k] as number) >= floorOf(q)));
    candidates?.add(() => clefPeakRow(q, ws, v, z, med, mad, peaks, familiesOn));
    const psZ: (number | null)[] = [];
    const psV: (number | null)[] = [];
    for (let s = 0; s < nSec; s++) {
      const cov = ws.map((_, k) => k).filter((k) => ws[k][0] <= s + 0.5 && s + 0.5 < ws[k][1] && v[k] !== null);
      psZ.push(cov.length ? pyRound(pySum(cov.map((k) => z[k] as number)) / cov.length, 3) : null);
      psV.push(cov.length ? pyRound(pySum(cov.map((k) => v[k] as number)) / cov.length, 3) : null);
    }
    signals[q.id] = {
      family: q.family,
      type: q.type,
      values: v.map((x) => (x === null ? null : pyRound(x, 3))),
      mean: pyRound(pySum(valid) / valid.length, 4),
      median: pyRound(med, 4),
      mad: pyRound(mad, 4),
      per_window_z: z.map((x) => (x === null ? null : pyRound(x, 3))),
      peaks_src_s: peaks,
      peaks_out_s: null,
      per_second_z: psZ,
      per_second_v: psV,
      per_second_z_out: null,
      per_second_v_out: null,
    };
  }
  // the video's mood: the moods present in >= 30 % of its windows; calm only when nothing else is
  const shares: { [mood: string]: number } = {};
  for (const m of MOODS) {
    const s = signals[m];
    if (!s) {
      continue;
    }
    const vals = s.values.filter((x): x is number => x !== null);
    shares[m] = vals.filter((x) => x >= (m === 'calm' ? CALM_PRESENT : MOOD_PRESENT)).length / vals.length;
  }
  const usable = Object.entries(shares).filter(([m]) => onMoods === null || onMoods.has(m));
  const others = usable
    .filter(([m, s]) => m !== 'calm' && s >= MOOD_VIDEO_SHARE)
    .sort((a, b) => (a[1] !== b[1] ? b[1] - a[1] : a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  const calm = usable.find(([m]) => m === 'calm')?.[1] ?? 0;
  let label: string;
  let named: { name: string; share: number }[];
  if (others.length) {
    label = others.map(([m]) => m).join(', ');
    named = others.map(([m, s]) => ({ name: m, share: pyRound(s, 2) }));
  } else if (calm >= MOOD_VIDEO_SHARE) {
    label = 'calm';
    named = [{ name: 'calm', share: pyRound(calm, 2) }];
  } else {
    label = 'mixed';
    named = [];
  }
  let energy: string | null = null;
  if (signals.energy) {
    const crit = WINDOW_QUESTIONS.find((q) => q.id === 'energy')!.criteria!;
    energy = crit[Math.min(crit.length - 1, Math.max(0, pyRound(signals.energy.median)))];
  }
  return {
    signals,
    video_mood: { label, moods: named, share_per_mood: Object.fromEntries(Object.entries(shares).map(([m, s]) => [m, pyRound(s, 2)])) },
    voice_energy: energy,
  };
};

// The `clef_peak` row of one question (TSD-05): every window with its value and z; a peak when z >= PEAK_Z and the value >= the question's floor
// (the peaks rule above), else `no_answer` or `under_threshold` (`failed` names the number that missed). A mood's window also says whether it meets
// the KNOWN MOOD minimum (K7: KNOWN_MOOD_MIN, calm KNOWN_CALM_MIN; calm is further left out where a listed mood overlaps, on the output timeline).
// Numbers only.
const clefPeakRow = (
  q: ClefBankQuestion,
  ws: ClefWindow[],
  v: (number | null)[],
  z: (number | null)[],
  med: number,
  mad: number,
  peaks: number[][],
  familiesOn: readonly string[]
) => {
  const floor = floorOf(q);
  const mood = q.family.startsWith('mood:');
  const knownMin = mood ? (q.id === 'calm' ? KNOWN_CALM_MIN : KNOWN_MOOD_MIN) : null;
  const rows = ws.map(([a, b], k) => {
    const value = v[k];
    const zk = z[k];
    const id = `w${k}`;
    const at = { src_s: [pyRound(a, 3), pyRound(b, 3)] };
    if (value === null || zk === null) {
      return { id, ok: false, reason: 'no_answer', detail: at };
    }
    const failed = [...(zk >= PEAK_Z ? [] : ['z']), ...(value >= floor ? [] : ['value'])];
    const detail = {
      ...at,
      value: pyRound(value, 4),
      z: pyRound(zk, 4),
      z_threshold: PEAK_Z,
      value_threshold: floor,
      ...(knownMin !== null ? { known_threshold: knownMin, known_met: !failed.length && value >= knownMin } : {}),
    };
    return failed.length ? { id, ok: false, reason: 'under_threshold', detail: { ...detail, failed } } : { id, ok: true, detail };
  });
  const won = rows.filter((r) => r.ok).map((r) => r.id);
  return {
    point: 'clef_peak',
    subject: { qid: q.id, family: q.family, usable: familiesOn.includes(q.family), median: pyRound(med, 4), mad: pyRound(mad, 4), mad_floor: MAD_FLOOR, peaks_src_s: peaks },
    picked: won.length ? won.join(',') : null,
    candidates: rows,
  };
};

// sim: clef_profile.py:on_moods_of: the moods that may name the video's mood or feed a hint: each mood whose own control passed.
const onMoodsOf = (on: string[]) => new Set(MOODS.filter((m) => on.includes(`mood:${m}`)));

// sim: clef_profile.py:build_profile: the profile of the windows and their answers (null = a window Clef did not answer). `dur` is the
// SOURCE's duration in seconds. The controls are the stored ones (Q4 a): a family is used only after its control passed. `candidates` (diagnosis
// trace, TSD-05): the `clef_peak` rows; the profile is the same with or without it.
export const buildClefProfile = (
  ws: ClefWindow[],
  answers: (ClefClipAnswers | null)[],
  dur: number,
  controls: ClefControls = CLEF_CONTROLS,
  candidates?: CandidatesLog
): ClefProfile => {
  const body = analyze(ws, answers, dur, onMoodsOf(controls.on), candidates, controls.on);
  return {
    version: 1,
    bank_version: CLEF_BANK.version,
    source_ms: pyRound(dur * 1000),
    windows: ws.map(([a, c], k) => ({
      src_s: [pyRound(a, 3), pyRound(c, 3)],
      out_s: null,
      answers: Object.fromEntries(
        WINDOW_QUESTIONS.map((q) => {
          const x = valueOf(answers[k], q);
          return [q.id, x === null ? null : pyRound(x, 3)];
        })
      ),
    })),
    ...body,
    families_on: [...controls.on],
    families_off: [...controls.off],
    families_off_why: { ...controls.why },
  };
};

// sim: clef_profile.py:map_to_output (Step 9): a copy of the profile with the output times added: window `out_s`, `peaks_out_s`, the
// per-second arrays on the output seconds and `output_ms`. A time map without cuts (or none) means out = source.
export const mapToOutput = (profile: ClefProfile, tm: ClefTimeMap | null): ClefProfile => {
  const prof: ClefProfile = JSON.parse(JSON.stringify(profile));
  const map = tm && tm.hasCuts ? tm : null;
  const s2o = (s: number) => (map ? map.s2o(pyRound(s * 1000)) / 1000 : s);
  for (const w of prof.windows) {
    w.out_s = [pyRound(s2o(w.src_s[0]), 3), pyRound(s2o(w.src_s[1]), 3)];
  }
  const outDur = map ? map.outputMs / 1000 : prof.source_ms / 1000;
  const nOut = Math.ceil(outDur - 1e-9);
  for (const s of Object.values(prof.signals)) {
    s.peaks_out_s = s.peaks_src_s.map(([a, c]) => [pyRound(s2o(a), 3), pyRound(s2o(c), 3)]);
    for (const key of ['z', 'v'] as const) {
      const src = key === 'z' ? s.per_second_z : s.per_second_v;
      const arr: (number | null)[] = [];
      for (let k = 0; k < nOut; k++) {
        const t = map ? map.o2s(pyRound((k + 0.5) * 1000)) / 1000 : k + 0.5;
        const i = Math.min(src.length - 1, pyInt(t));
        arr.push(i >= 0 && i < src.length ? src[i] : null);
      }
      if (key === 'z') {
        s.per_second_z_out = arr;
      } else {
        s.per_second_v_out = arr;
      }
    }
  }
  prof.output_ms = pyRound(outDur * 1000);
  return prof;
};

// sim: clef_profile.py:load: the profile for a consumer, or null (nothing stored, or not a profile): then the consumer runs as before.
export const clefProfileOf = (stored: unknown): ClefProfile | null => {
  const d = stored as ClefProfile | null | undefined;
  return d && typeof d === 'object' && d.signals && Object.keys(d.signals).length ? d : null;
};

// sim: clef_profile.py:on: the family passed its control.
export const clefOn = (prof: ClefProfile | null, family: string): boolean => !!prof && prof.families_on.includes(family);

// sim: clef_profile.py:usable: whether a question's signal may feed a hint: its family (a mood: its own) passed its control.
export const clefUsable = (prof: ClefProfile | null, qid: string): boolean => {
  const s = prof?.signals[qid];
  return !!s && clefOn(prof, s.family);
};

// sim: clef_profile.py:peaks: the peak spans of a usable signal as [a, b] in seconds rounded to 0.1, on the output timeline; [] when
// unusable or without output times.
export const clefPeaks = (prof: ClefProfile | null, qid: string): [number, number][] => {
  if (!prof || !clefUsable(prof, qid)) {
    return [];
  }
  return (prof.signals[qid].peaks_out_s ?? []).filter(([a, b]) => b - a >= 0.05).map(([a, b]) => [pyRound(a, 1), pyRound(b, 1)]);
};

// sim: clef_profile.py:music_line: the fact line of the music prompt, or null.
export const clefMusicLine = (prof: ClefProfile | null): string | null => {
  if (!prof || !clefOn(prof, 'mood')) {
    return null;
  }
  const vm = prof.video_mood;
  let mood: string;
  if (vm.moods.length) {
    mood = vm.moods.map((m) => `${m.name} (${formatFixed(m.share * 100, 0)} % of the video)`).join(', ');
  } else if (vm.label === 'mixed') {
    mood = 'mixed (no single mood holds for 30 % of the video)';
  } else {
    mood = vm.label;
  }
  const energy = clefOn(prof, 'energy') && prof.voice_energy ? `; voice energy: ${prof.voice_energy}` : '';
  return `${mood}${energy}.`;
};

// Python's tuple order for (a, b, name) rows.
const byRow = (x: [number, number, string], y: [number, number, string]) =>
  x[0] - y[0] || x[1] - y[1] || (x[2] < y[2] ? -1 : x[2] > y[2] ? 1 : 0);

// sim: clef_profile.py:mood_peak_lines: ["- a-b s: excited", ...] for the peaks of the usable peak moods, in time order.
export const clefMoodPeakLines = (prof: ClefProfile | null): string[] => {
  const rows: [number, number, string][] = [];
  for (const m of PEAK_MOODS) {
    for (const [a, b] of clefPeaks(prof, m)) {
      rows.push([a, b, m]);
    }
  }
  return rows.sort(byRow).map(([a, b, m]) => `- ${formatG(a)}-${formatG(b)} s: ${m}`);
};

// sim: clef_profile.py:known_mood_lines (K7): the clear mood moments, in time order, or [] (then no section at all). Moods: every usable mood.
// A window counts when it is a peak by the peaks rule (per_window_z >= PEAK_Z and value >= MOOD_PRESENT) and its value is >= KNOWN_MOOD_MIN.
// Calm is normal, not an expression: it is listed only as a sudden calm moment (the same peak rule, value >= KNOWN_CALM_MIN, and not in a
// window that overlaps a listed mood's span); its line reads "<a>-<b> s: calmer than the rest of the video". Times are the window spans
// on the output timeline, overlapping windows of the same mood merged, edges in whole seconds. No scores.
export const knownMoodLines = (prof: ClefProfile | null): string[] => {
  if (!prof) {
    return [];
  }
  const peakWindows = (m: string, floor: number) => {
    const s = prof.signals[m];
    return prof.windows
      .map((w, k) => ({ w: w.out_s, v: s.values[k], z: s.per_window_z[k] }))
      .filter(({ w, v, z }) => v !== null && z !== null && w && z >= PEAK_Z && v >= MOOD_PRESENT && v >= floor)
      .map(({ w }) => [...(w as number[])]);
  };
  const spans = MOODS.filter((m) => m !== 'calm' && clefUsable(prof, m)).map((m): [string, number[][]] => [m, mergeSpans(peakWindows(m, KNOWN_MOOD_MIN))]);
  const taken = spans.flatMap(([, sp]) => sp);
  if (MOODS.includes('calm') && clefUsable(prof, 'calm')) {
    spans.push(['calm', mergeSpans(peakWindows('calm', KNOWN_CALM_MIN).filter((w) => !taken.some(([a, b]) => w[0] < b && a < w[1])))]);
  }
  const rows: [number, number, string][] = [];
  for (const [m, sp] of spans) {
    for (const span of sp) {
      const a = pyInt(span[0] + 0.5);
      const b = pyInt(span[1] + 0.5);
      if (b > a) {
        rows.push([a, b, m === 'calm' ? CALM_LINE : m]);
      }
    }
  }
  return rows.sort(byRow).map(([a, b, m]) => `${a}–${b} s: ${m}`);
};

// sim: clef_profile.py:known_mood_section (K7): the KNOWN MOOD section of a prompt (`what` = "text" or "icon or animated clip"), without a
// trailing newline, or "" (the switch `clef_mood_to_text` is off, no profile, or no clear moment: the prompt stays as it was).
export const knownMoodSection = (what: string, prof: ClefProfile | null, moodToText = true): string => {
  if (!moodToText) {
    return '';
  }
  const lines = knownMoodLines(prof);
  if (!lines.length) {
    return '';
  }
  return (
    'KNOWN MOOD (heard in the voice, not spoken words; only the clear ones are listed, other moods may be present but are unknown):\n' +
    lines.join('\n') +
    `\nEach ${what} still needs its reason in the TRANSCRIPT; a mood alone is never a reason. ` +
    'Never copy a line of this section into script_reference.'
  );
};

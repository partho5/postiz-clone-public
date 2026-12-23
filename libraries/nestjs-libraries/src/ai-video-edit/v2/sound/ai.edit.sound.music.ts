// AI edit flow v2 (TS2-16, guide Steps 30-31, Q19, Q20): the music bed of the edit. One tiny model answer names the mood, energy and setting; code
// shortlists the tracks and puts the best five in a seeded order (server: Step 30). The phone then measures how each candidate opens, in that order
// (Step 31, `measure_openings`); the first whose opening is within 3 dB of its body wins, else the closest (Q19: the server applies the rule).
// Pure: the model answer, the seed's generator and the phone's openings come in as data.
// sim: sound.py (start_point, steadiness, STEADY, pick_music, music_segments, ENERGY_MAX, VOCALS, CLEF_MOOD).
import { AnswerError, answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { formatFixed, formatG, pyInt, pyRound, pySum, reprFloat } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { PyRandom } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/random';
import { ClefTags, MusicItem, SoundLibrary } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import { ClefLogRow } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound';
import { Candidate, CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';

export const MUSIC_DB = -16; // music under speech, relative to the voice (P11: -22 was inaudible on a phone)
export const DUCK_DB = 6; // music comes up this much before the first word and in real pauses (-10 there)
export const PAUSE_S = 1.5; // a pause this long lets the music rise; shorter gaps stay ducked (no "breathing")
export const FULL_RATIO = 0.7; // a track's opening counts as "in" when its first 2 s reach this share of its body
// the bed's first 0.5 s (after the de-click) may sit this far under its body (C1): a pulsing track started between two beats is heard as missing at
// the first frame; the start slides to a beat
export const OPENING_MAX_DEFICIT_DB = 3.0;
export const ENERGY_MAX: { [energy: string]: number } = { low: 0.5, medium: 0.62 }; // calm to light energy only
const VOCALS = /\b(vocals?|voices?|choir|choral|sing|singing|singer|sung|songs? with|lyrics?|chant\w*|humming|a ?cappella|vox|rap)\b/i;
// (range, jump) dB limits, widened only when too few tracks pass
const STEADY: [number, number][] = [
  [8, 6],
  [10, 8],
  [14, 10],
  [999, 999],
];
// K1 (Clef library tags): the sim's limits and the music mood list (Haiku) -> Clef's mood options
const CLEF_VOCALS_MAX = 0.5;
const CLEF_BED_MIN = 0.5;
const CLEF_MOOD: { [mood: string]: string } = {
  funny: 'playful',
  exciting: 'energetic',
  inspiring: 'uplifting',
  warm: 'calm',
  sad: 'sad',
  tense: 'tense',
  scary: 'tense',
  serious: 'calm',
  wonder: 'uplifting',
  calm: 'calm',
  sacred: 'calm',
};

// What the music call answered (sim: music_prompt's OUTPUT).
export interface MusicAnswer {
  mood: unknown;
  energy: unknown;
  setting: unknown;
  why?: unknown;
}

// sim: sound.py:main (`answer_json(answers["music"], "music")`, then `.get(...)`): the answer must be an object; a different shape stops the sim's
// run, here the call is made again (Q14).
export const parseMusic = (answer: string): MusicAnswer => {
  const ans = answerJson(answer, 'music');
  if (!ans || typeof ans !== 'object' || Array.isArray(ans)) {
    throw new AnswerError('TypeError');
  }
  return ans as MusicAnswer;
};

const sorted = (xs: number[]): number[] => [...xs].sort((a, b) => a - b);

// sim: sound.py:start_point. Where in the track to start (s): 0 when it is already "in" in its first 2 s; else where it is (at least the end of its
// intro), on a beat. Never later than leaves a usable stretch before the loop end.
export const startPoint = (f: MusicItem, seconds: number): number => {
  const e = f.energy_per_sec ?? [];
  if (e.length < 6) {
    return 0.0;
  }
  const slice = e.slice(2, 2 + pyInt(seconds));
  const body = (sorted(slice)[Math.floor(slice.length / 2)] ?? 0) || 1e-3;
  if (pySum(e.slice(0, 2)) / 2 >= FULL_RATIO * body) {
    return 0.0;
  }
  let t = 0;
  for (let k = 0; k < e.length - 2; k += 1) {
    if (pySum(e.slice(k, k + 2)) / 2 >= FULL_RATIO * body) {
      t = k;
      break;
    }
  }
  t = Math.max(t, (f.intro_end_ms || 0) / 1000);
  const beat = (f.beat_ms || 0) / 1000;
  const first = (f.first_beat_ms || 0) / 1000;
  if (beat > 0) {
    t = first + Math.ceil(Math.max(0.0, t - first) / beat) * beat;
  }
  const le = (f.loop_end_ms || f.duration_ms) / 1000;
  if (t > le - 8) {
    t = (f.loop_start_ms || 0) / 1000;
  }
  return pyRound(t, 3);
};

// sim: sound.py:steadiness. (range dB, jump dB) of the track's energy over the part that plays, in 3 s averages: how deep its quietest stretch is
// under its loudest, and the biggest change within about 3 s. Big drops or builds under a calm talk sound like a mistake. The ends are left out.
export const steadiness = (f: MusicItem, seconds: number, start = 0.0): [number, number] => {
  const e = f.energy_per_sec ?? [];
  const a = pyInt(start) + 1;
  const seg = e.slice(a, Math.max(a + 1, Math.min(e.length, pyInt(start + seconds)) - 3));
  if (seg.length < 6) {
    return [0.0, 0.0];
  }
  const avg: number[] = [];
  for (let i = 0; i < seg.length - 2; i += 1) {
    avg.push(Math.max(1e-3, pySum(seg.slice(i, i + 3)) / 3));
  }
  const range = 20 * Math.log10(Math.max(...avg) / Math.min(...avg));
  let jump = -Infinity;
  for (let i = 0; i < avg.length - 3; i += 1) {
    jump = Math.max(jump, Math.abs(20 * Math.log10(avg[i + 3] / avg[i])));
  }
  return [pyRound(range, 1), pyRound(jump, 1)];
};

// One candidate of the shortlist: the track, where its start point is and how steady it is.
export interface MusicCandidate {
  id: string;
  start_s: number;
  steady: [number, number];
}

// What the pick keeps between the model's answer and the phone's openings (a stage row): the candidates in the order the phone checks them, and
// what the rule needs to explain its choice.
export interface MusicShortlist {
  mood: string | null;
  energy: string | null;
  setting: string | null;
  why: string;
  emax: number;
  vocals_note: string;
  candidates: MusicCandidate[];
  // how many tracks passed the steadiness limits, and how many of them are among the best (the five)
  steady: number;
  best: number;
  clef_music: ClefLogRow[];
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

// sim: sound.py:pick_music, up to the order of the candidates (`forced` and `keep` are the sim's remix options: not ported). The `rng` is
// `Random(seed + 1)`; its only use is the `sample` that orders the best five. No track at all (an empty library) gives no candidates. With a `log`
// (diagnosis trace, TSD-03), one `music_shortlist` row: every track of the pool, why it is out (`vocals`, `clef_vocals` / `clef_not_bed`, `energy`,
// `not_steady`, `lower_score`) or its place in the order, with its score parts. The log draws nothing from `rng`.
export const musicShortlist = (
  ans: MusicAnswer,
  lib: SoundLibrary,
  tags: ClefTags,
  duration: number,
  rng: PyRandom,
  notes: string[],
  log?: CandidatesLog
): MusicShortlist => {
  const pool = lib.music;
  const vocal = pool.filter((f) => VOCALS.test([f.title, f.description, ...(f.source_tags ?? [])].join(' ')));
  const vocalIds = new Set(vocal.map((f) => f.id));
  const vocalsNote = `The manifest has no vocals tag; tracks were checked by title, tags and description only (${vocal.length} left out for vocals/voice/choir/singing).`;
  const mood = str(ans.mood);
  const energy = str(ans.energy);
  const setting = str(ans.setting);
  const emax = energy !== null && Object.prototype.hasOwnProperty.call(ENERGY_MAX, energy) ? ENERGY_MAX[energy] : ENERGY_MAX.medium;
  // Clef tags (K1): drop tracks it hears with vocals or that do not work as a quiet bed; each is logged
  let clefOut = new Map<string, string[]>();
  if (Object.keys(tags.tags).length) {
    for (const f of pool) {
      const a = tags.tags[f.id];
      if (!a || vocalIds.has(f.id)) {
        continue;
      }
      const why: string[] = [];
      if (!tags.off.has('vocals') && a.vocals && a.vocals.noul >= CLEF_VOCALS_MAX) {
        why.push(`vocals ${formatFixed(a.vocals.noul, 2)}`);
      }
      if (!tags.off.has('bed') && a.bed && a.bed.noul < CLEF_BED_MIN) {
        why.push(`not a bed ${formatFixed(a.bed.noul, 2)}`);
      }
      if (why.length) {
        clefOut.set(f.id, why);
      }
    }
  }
  const shortlist = (skip: Map<string, string[]>): MusicItem[] => {
    let out: MusicItem[] = [];
    for (const widen of [0, 0.04, 0.08, 1]) {
      out = pool.filter((f) => !vocalIds.has(f.id) && !skip.has(f.id) && f.energy !== null && f.energy !== undefined && f.energy <= emax + widen);
      if (out.length >= 5) {
        if (widen) {
          notes.push(`music: energy limit widened by ${String(widen)} to find enough tracks`);
        }
        break;
      }
    }
    return out;
  };
  let calm = shortlist(clefOut);
  if (clefOut.size && calm.length < 5) {
    const vocOnly = new Set([...clefOut].filter(([, w]) => w.some((x) => x.startsWith('vocals'))).map(([id]) => id));
    notes.push("music: fewer than 5 tracks after Clef's bed exclusions; they are put back (vocals stay out)");
    clefOut = new Map([...clefOut].filter(([id]) => vocOnly.has(id)).map(([id, w]): [string, string[]] => [id, w.filter((x) => x.startsWith('vocals'))]));
    calm = shortlist(clefOut);
  }
  const clefMusic = [...clefOut].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([id, w]): ClefLogRow => ({ id, why: w.join(', ') }));
  const sp = new Map(calm.map((f) => [f.id, startPoint(f, duration)]));
  const st = new Map(calm.map((f) => [f.id, steadiness(f, duration, sp.get(f.id)!)]));
  const fit = (f: MusicItem): number =>
    3 * Number(mood !== null && f.moods.includes(mood)) +
    2 * Number(mood !== null && f.clap_moods.includes(mood)) +
    2 * Number(setting !== null && f.settings.includes(setting)) +
    Number(f.intensity !== 'big') +
    Number(sp.get(f.id) === 0); // full from its first second
  // steady first; widen only until enough tracks also fit the talk
  let limits = STEADY[0];
  let cands: MusicItem[] = [];
  for (const lim of STEADY) {
    limits = lim;
    cands = calm.filter((f) => st.get(f.id)![0] <= lim[0] && st.get(f.id)![1] <= lim[1]);
    if (cands.length >= 5 && cands.filter((f) => fit(f) >= 2).length >= 3) {
      break;
    }
  }
  if (limits[0] !== STEADY[0][0] || limits[1] !== STEADY[0][1]) {
    notes.push(`music: steadiness limits widened to range ${limits[0]} dB / jump ${limits[1]} dB to find tracks that fit the mood or setting`);
  }
  // 3 * P(mood) + 2 * bed from Clef's tags; an untagged track keeps today's score
  const clefBonus = (f: MusicItem): number => {
    const a = tags.tags[f.id];
    if (!a) {
      return 0.0;
    }
    const pm = (a.mood?.probabilities ?? {})[mood !== null && Object.prototype.hasOwnProperty.call(CLEF_MOOD, mood) ? CLEF_MOOD[mood] : ''] ?? 0.0;
    return 3 * pm + (a.bed && !tags.off.has('bed') ? 2 * a.bed.noul : 0.0);
  };
  const scored = cands
    .map((f) => ({ score: fit(f) - 0.15 * st.get(f.id)![0] - 0.2 * st.get(f.id)![1] + clefBonus(f), f }))
    .sort((a, b) => b.score - a.score || (a.f.id < b.f.id ? -1 : a.f.id > b.f.id ? 1 : 0));
  const top = scored.slice(0, 5);
  const order = rng.sample(top, top.length);
  log?.add(() => {
    const calmIds = new Set(calm.map((f) => f.id));
    const candIds = new Set(cands.map((f) => f.id));
    const scoreOf = new Map(scored.map((c, rank) => [c.f.id, { score: c.score, rank }]));
    const orderOf = new Map(order.map((c, at) => [c.f.id, at]));
    const candidates = pool.map((f): Candidate => {
      const base = { energy: f.energy ?? null };
      if (vocalIds.has(f.id)) {
        return { id: f.id, ok: false, reason: 'vocals', detail: base };
      }
      const clef = clefOut.get(f.id);
      if (clef) {
        return { id: f.id, ok: false, reason: clef.some((x) => x.startsWith('vocals')) ? 'clef_vocals' : 'clef_not_bed', detail: { ...base, clef: clef.join(', ') } };
      }
      if (!calmIds.has(f.id)) {
        return { id: f.id, ok: false, reason: 'energy', detail: { ...base, emax } };
      }
      const [range, jump] = st.get(f.id)!;
      const steady = { start_s: sp.get(f.id)!, range_db: range, jump_db: jump };
      if (!candIds.has(f.id)) {
        return { id: f.id, ok: false, reason: 'not_steady', detail: { ...base, ...steady, limits } };
      }
      const parts = { ...base, ...steady, fit: fit(f), clef_bonus: clefBonus(f), rank: scoreOf.get(f.id)!.rank };
      const score = scoreOf.get(f.id)!.score;
      const at = orderOf.get(f.id);
      if (at === undefined) {
        return { id: f.id, ok: false, reason: 'lower_score', score, detail: parts };
      }
      return { id: f.id, ok: true, score, detail: { ...parts, order: at } };
    });
    return {
      point: 'music_shortlist',
      subject: { mood, energy, setting, emax, limits, pool: pool.length, calm: calm.length, steady: cands.length, best: top.length },
      picked: null,
      candidates,
      note: 'the best five (ok) go to the phone in `order`; the opening rule picks among them (music_opening row)',
    };
  });
  return {
    mood,
    energy,
    setting,
    why: typeof ans.why === 'string' ? ans.why : '',
    emax,
    vocals_note: vocalsNote,
    candidates: order.map(({ f }): MusicCandidate => ({ id: f.id, start_s: sp.get(f.id)!, steady: st.get(f.id)! })),
    steady: cands.length,
    best: top.length,
    clef_music: clefMusic,
  };
};

// What the phone measured for one candidate (`music-openings`, sim: opening_start): the nudged start and the deficit of the opening in dB.
export interface MusicOpening {
  file_id: string;
  start_s: number;
  deficit_db: number;
}

// What the phone reported for a music candidate it skipped (download/hash failure, URL-free).
export interface SkippedMusicCandidate {
  file_id: string;
  reason: string;
  status?: number;
}

// The candidate the rule chose, with the start the phone measured for it.
export interface MusicChoice {
  f: MusicItem;
  candidate: MusicCandidate;
  start_in_track_s: number;
  deficit_db: number;
  note: string | null;
}

// sim: sound.py:pick_music, the loop over `order`. The first candidate (in the order given) whose opening deficit is within OPENING_MAX_DEFICIT_DB
// wins; none: the closest. A candidate listed in `skipped` is unavailable and never picked (returns null if none remain).
// Otherwise a candidate the phone did not report is one it could not decode: (its start point, 0.0), as the sim's `opening_start`
// answers when ffmpeg fails. A nudged start the phone reports outside what a nudge can reach (up to 7 quarter beats from the start point) is
// not trusted: the start point stays (production guard; the sim measures the nudge itself). With a `log` (diagnosis trace, TSD-03), one
// `music_opening` row: every candidate in order with the phone's numbers, the one chosen, and why the others lost (`unavailable`,
// `opening_too_quiet`, or `not_checked` after the winner).
export const chooseOpening = (
  shortlist: MusicShortlist,
  lib: SoundLibrary,
  openings: MusicOpening[],
  log?: CandidatesLog,
  skipped?: SkippedMusicCandidate[]
): MusicChoice | null => {
  const byId = new Map(lib.music.map((f) => [f.id, f]));
  const skippedById = new Map((skipped ?? []).map((s) => [s.file_id, s]));
  // what the rule reads of one candidate: the file, the phone's report, whether its nudged start is trusted, the start and the deficit
  const openingOf = (candidate: MusicCandidate) => {
    const f = byId.get(candidate.id)!;
    const skip = skippedById.get(candidate.id) ?? null;
    const reported = openings.find((o) => o.file_id === candidate.id);
    const beat = (f.beat_ms || 0) / 1000 || 1.0;
    const sane = reported !== undefined && reported.start_s >= candidate.start_s && reported.start_s <= candidate.start_s + (7 * beat) / 4 + 0.01;
    const start = reported && sane ? reported.start_s : candidate.start_s;
    const deficit = reported ? reported.deficit_db : 0.0;
    return { f, skip, reported, sane, start, deficit };
  };
  const logged = (choice: MusicChoice | null): MusicChoice | null => {
    log?.add(() => {
      const winner = choice ? shortlist.candidates.indexOf(choice.candidate) : -1;
      const candidates = shortlist.candidates.map((candidate, at): Candidate => {
        const o = openingOf(candidate);
        const detail = {
          order: at,
          start_point_s: candidate.start_s,
          reported: o.reported !== undefined,
          reported_start_s: o.reported ? o.reported.start_s : null,
          start_trusted: o.sane,
          start_s: o.start,
          deficit_db: o.deficit,
          ...(o.skip ? { skip_reason: o.skip.reason, ...(o.skip.status !== undefined ? { http_status: o.skip.status } : {}) } : {}),
        };
        if (at === winner) {
          return { id: candidate.id, ok: true, detail };
        }
        if (o.skip) {
          return { id: candidate.id, ok: false, reason: 'unavailable', detail };
        }
        // the first within the limit wins at once: the candidates after it are never looked at by the rule
        const reason = choice && choice.note === null && at > winner ? 'not_checked' : 'opening_too_quiet';
        return { id: candidate.id, ok: false, reason, detail };
      });
      return {
        point: 'music_opening',
        subject: {
          max_deficit_db: OPENING_MAX_DEFICIT_DB,
          candidates: shortlist.candidates.length,
          openings_reported: openings.length,
          ...(skippedById.size ? { skipped: skippedById.size } : {}),
        },
        picked: choice ? choice.candidate.id : null,
        candidates,
        ...(choice?.note ? { note: choice.note } : !choice ? { note: 'no candidate to choose from' } : {}),
      };
    });
    return choice;
  };
  let worst: { candidate: MusicCandidate; deficit: number; start: number } | null = null;
  for (const candidate of shortlist.candidates) {
    const { f, skip, start, deficit } = openingOf(candidate);
    if (skip) continue;
    if (deficit <= OPENING_MAX_DEFICIT_DB) {
      return logged({ f, candidate, start_in_track_s: start, deficit_db: deficit, note: null });
    }
    if (worst === null || deficit < worst.deficit) {
      worst = { candidate, deficit, start };
    }
  }
  if (worst === null) {
    return logged(null);
  }
  const f = byId.get(worst.candidate.id)!;
  return logged({
    f,
    candidate: worst.candidate,
    start_in_track_s: worst.start,
    deficit_db: worst.deficit,
    note: `music: no top track opens within ${formatG(OPENING_MAX_DEFICIT_DB)} dB of its body; the closest, ${f.id}, is used (${formatG(worst.deficit)} dB under)`,
  });
};

// sim: sound.py:pick_music's `reason`. Why this track, in plain words (trace only).
export const musicReason = (shortlist: MusicShortlist, choice: MusicChoice, tags: ClefTags): string => {
  const { f, candidate } = choice;
  const { mood, setting } = shortlist;
  const [r, j] = candidate.steady;
  const tag = tags.tags[f.id];
  const tagged = (value: string | null, list: string[]) => (value !== null && list.includes(value) ? ' (tagged)' : ' (not tagged)');
  const clef =
    tag && tag.mood && tag.bed && tag.mood.choice !== undefined && tag.mood.probabilities
      ? `; Clef hears it as ${tag.mood.choice} (${formatFixed(tag.mood.probabilities[tag.mood.choice], 2)}), bed ${formatFixed(tag.bed.noul, 2)}`
      : '';
  return (
    `mood ${mood === null ? 'None' : mood}${tagged(mood, [...f.moods, ...f.clap_moods])}, setting ${setting === null ? 'None' : setting}${tagged(setting, f.settings)}, ` +
    `energy ${f.energy === null ? 'None' : reprFloat(f.energy)} (limit ${reprFloat(shortlist.emax)}); ` +
    (candidate.start_s === 0 ? 'full from its first second' : `starts at ${formatG(candidate.start_s)} s, where it is in`) +
    `; steady: its loudness moves ${reprFloat(r)} dB at most, ${reprFloat(j)} dB within 3 s; ` +
    `one of the ${shortlist.best} best of ${shortlist.steady} steady, calm-to-light tracks without vocals` +
    clef
  );
};

// A segment of the track and the crossfade that joins them (sim: music_segments).
export interface MusicSegments {
  segments: [number, number][];
  crossfade_s: number;
}

// sim: sound.py:music_segments. [(from s, to s)] of the track, joined with a crossfade of xf s, covering the video from `start` in the track.
export const musicSegments = (f: MusicItem, duration: number, start = 0.0): MusicSegments => {
  const total = f.duration_ms / 1000;
  if (duration <= total - start - 0.05) {
    return { segments: [[start, start + duration]], crossfade_s: 0.0 };
  }
  let ls = (f.loop_start_ms || 0) / 1000;
  let le = (f.loop_end_ms || 0) / 1000;
  let xf = (f.loop_crossfade_ms || 0) / 1000;
  if (!le || le - ls < 4) {
    ls = start;
    le = total;
    xf = 0.5;
  }
  xf = Math.max(xf, 0.05);
  const segments: [number, number][] = [[start, le]];
  let length = le - start;
  while (length < duration) {
    // production guard: a piece no longer than its crossfade would never cover the video (the sim's data never does this)
    if (le - ls - xf <= 0) {
      break;
    }
    segments.push([ls, le]);
    length += le - ls - xf;
  }
  return { segments, crossfade_s: xf };
};

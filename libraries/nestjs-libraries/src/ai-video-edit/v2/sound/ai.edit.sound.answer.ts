// AI edit flow v2 (TS2-16, guide Steps 30-32, S6 item 9, Q20-Q22): what the server answers as `sound`: the effects and the music bed with their
// numbers, the files' URLs and hashes, the inhales to turn down. Pure. The sim's whole `sounds.json` record (what played, when, why) is built too;
// it goes to the trace only (Q30), the phone gets the numbers the mix needs.
// sim: sound.py:main (the effect and music rows, the `sounds.json` record, the inhale windows).
import { PhoneTaskKind } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { TimeMap } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.timemap';
import { crc32 } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/crc32';
import { formatFixed, formatG, pyRound } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';
import { ClefTags, MusicItem, SfxItem } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.library';
import {
  CUT_FADE_S,
  ClefLogRow,
  DroppedMoment,
  PlacedEffect,
  SFX_SPEECH_DUCK_DB,
  SFX_UNDER_VOICE_DB,
  SECONDS_PER_EFFECT,
  MIN_GAP_S,
  clefProMin,
  leadIn,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound';
import {
  DUCK_DB,
  MUSIC_DB,
  MusicChoice,
  MusicShortlist,
  PAUSE_S,
  musicReason,
  musicSegments,
  steadiness,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.music';

// sim: sound.py:LIMIT_DBFS and the music lift numbers (the record's `mix`); the phone mixes, the server only reports them.
const LIMIT_DBFS = -2.0;

// sim: sound.py:main. Q20: the seed of the picks, from the edit's id (the sim's is from its run folder's name).
export const soundSeedOf = (editId: string): number => crc32(editId) % 100000;

// The base URL the sound library is served from (AI_EDIT_SOUNDS_BASE_URL, guide V5), without a trailing slash; null when it is not set.
export const soundBaseUrlOf = (value: string | undefined | null): string | null => (value ?? '').trim().replace(/\/+$/, '') || null;

// Where a library file is served from: the base URL + "/" + the manifest item's `r2_key` (Q21).
export const soundUrlOf = (base: string, item: { r2_key: string }): string => `${base}/${item.r2_key}`;

// sim: sound.py:main (`inhales`). The kept part of each inhale in OUTPUT seconds (the phone turns it down in the mix). cuts.json names them in source ms.
export const inhalesDucked = (inhalesKeptSrc: [number, number][] | undefined, tm: TimeMap | null): [number, number][] =>
  tm && inhalesKeptSrc ? inhalesKeptSrc.map(([a, b]): [number, number] => [pyRound(tm.s2o(a) / 1000, 3), pyRound(tm.s2o(b) / 1000, 3)]) : [];

// One effect as the sim records it (`sounds.json` effects[]).
export interface SoundEffectRow {
  time_s: number;
  word: string | null;
  on: string;
  visual: string | null;
  visual_id: string | null;
  what: string;
  file_id: string;
  heard_by_owner: boolean;
  moment: string;
  mood: string | null;
  intensity: string;
  why: unknown;
  file_moods: string[];
  human_voice: boolean;
  plays_s: number;
  file: string;
  slot: string;
  hit_s: number;
  start_s: number;
  trim_from_s: number;
  play_s: number;
  lead_in_s: number;
  fade_in_s: number;
  fade_out_s: number;
  cut: boolean;
  over_speech: boolean;
  volume_db: number;
  level_vs_voice_db: number;
}

const sortedSet = (xs: string[]): string[] => [...new Set(xs)].sort();

// sim: sound.py:main (the `effects` rows). Levels from the measured voice and each file's measured loudness (lufs); the manifest's gain_db is also
// capped to keep the file's own peak under -1 dBFS, which is not a loudness, and the final limiter catches peaks (P12).
export const effectRow = (p: PlacedEffect, voiceLufs: number): SoundEffectRow => {
  const { f, m } = p;
  const target = voiceLufs - SFX_UNDER_VOICE_DB[p.level] - (p.over_speech ? SFX_SPEECH_DUCK_DB : 0);
  const fo = p.cut ? CUT_FADE_S : Math.max(0.03, f.fade_out_ms / 1000);
  return {
    time_s: pyRound(m.hit, 2),
    word: m.word,
    on: m.on,
    visual: m.visual_what,
    visual_id: m.visual_id,
    what: f.title,
    file_id: f.id,
    heard_by_owner: Boolean(f.review.heard),
    moment: m.moment,
    mood: m.mood,
    intensity: p.level,
    why: m.why === undefined ? '' : m.why,
    file_moods: sortedSet([...f.moods, ...f.clap_moods]),
    human_voice: f.human_voice,
    plays_s: pyRound(p.play, 2),
    file: f.file,
    slot: f.slot,
    hit_s: pyRound(m.hit, 3),
    start_s: p.start,
    trim_from_s: f.lead_silence_ms / 1000,
    play_s: p.play,
    lead_in_s: pyRound(leadIn(f), 3),
    fade_in_s: Math.max(0.005, f.fade_in_ms / 1000),
    fade_out_s: Math.min(fo, p.play / 2),
    cut: p.cut,
    over_speech: p.over_speech,
    volume_db: pyRound(target - f.lufs, 2),
    level_vs_voice_db: pyRound(target - voiceLufs, 1),
  };
};

// The music as the sim records it (`sounds.json` music).
export interface SoundMusicRow {
  what: string;
  file_id: string;
  heard_by_owner: boolean;
  why: unknown;
  picked_because: string;
  vocals_check: string;
  mood: string | null;
  energy: string | null;
  setting: string | null;
  level: string;
  starts_in_track_s: number;
  file: string;
  segments: [number, number][];
  crossfade_s: number;
  music_db: number;
  volume_db: number;
  track_energy: number | null;
  steadiness_db: [number, number];
}

// sim: sound.py:main (the `music` row). `startInTrack` is the start the phone measured (`opening_start`).
export const musicRow = (shortlist: MusicShortlist, choice: MusicChoice, durationS: number, voiceLufs: number, tags: ClefTags): SoundMusicRow => {
  const { f } = choice;
  const { segments, crossfade_s } = musicSegments(f, durationS, choice.start_in_track_s);
  return {
    what: f.title,
    file_id: f.id,
    heard_by_owner: Boolean(f.review.heard),
    why: shortlist.why,
    picked_because: musicReason(shortlist, choice, tags),
    vocals_check: shortlist.vocals_note,
    mood: shortlist.mood,
    energy: shortlist.energy,
    setting: shortlist.setting,
    level:
      `from the first frame at ${formatG(MUSIC_DB + DUCK_DB)} dB under the voice, dipping to ${formatG(MUSIC_DB)} ` +
      `dB as the first word starts; ${formatG(MUSIC_DB)} dB while the speaker talks, ${formatG(MUSIC_DB + DUCK_DB)} ` +
      `dB in pauses of ${formatG(PAUSE_S)} s or more`,
    starts_in_track_s: choice.start_in_track_s,
    file: f.file,
    segments,
    crossfade_s,
    music_db: MUSIC_DB,
    volume_db: pyRound(voiceLufs + MUSIC_DB + DUCK_DB - f.lufs, 2),
    track_energy: f.energy ?? null,
    steadiness_db: steadiness(f, durationS, choice.start_in_track_s),
  };
};

// What the phone gets for each effect (S6 item 9): the numbers of the mix, the file's URL and its hash (the phone caches by hash).
export interface SoundEffectAnswer {
  file_id: string;
  url: string;
  sha256: string;
  start_s: number;
  trim_from_s: number;
  play_s: number;
  fade_in_s: number;
  fade_out_s: number;
  volume_db: number;
  hit_s: number;
  cut: boolean;
  over_speech: boolean;
}

export interface SoundMusicAnswer {
  file_id: string;
  url: string;
  sha256: string;
  starts_in_track_s: number;
  segments: [number, number][];
  crossfade_s: number;
  volume_db: number;
  music_db: number;
  duck_db: number;
}

// The `sound` answer of the poll (S6 item 9). No `envelope`: the phone computes it (Q22 a).
export interface SoundAnswer {
  seed: number;
  effects: SoundEffectAnswer[];
  music: SoundMusicAnswer | null;
  inhales_ducked_s: [number, number][];
}

export const effectAnswer = (row: SoundEffectRow, item: SfxItem, url: string): SoundEffectAnswer => ({
  file_id: row.file_id,
  url,
  sha256: item.sha256,
  start_s: row.start_s,
  trim_from_s: row.trim_from_s,
  play_s: row.play_s,
  fade_in_s: row.fade_in_s,
  fade_out_s: row.fade_out_s,
  volume_db: row.volume_db,
  hit_s: row.hit_s,
  cut: row.cut,
  over_speech: row.over_speech,
});

export const musicAnswer = (row: SoundMusicRow, item: MusicItem, url: string): SoundMusicAnswer => ({
  file_id: row.file_id,
  url,
  sha256: item.sha256,
  starts_in_track_s: row.starts_in_track_s,
  segments: row.segments,
  crossfade_s: row.crossfade_s,
  volume_db: row.volume_db,
  music_db: row.music_db,
  duck_db: DUCK_DB,
});

// What the trace keeps of the sound (sim: the `sounds.json` record, without what the phone alone knows: the speech blocks, the paths, the time).
export interface SoundReportInput {
  seed: number;
  cap: number;
  durationS: number;
  voiceLufs: number;
  effects: SoundEffectRow[];
  music: SoundMusicRow | null;
  dropped: DroppedMoment[];
  notes: string[];
  cutPointsS: number[];
  inhales: [number, number][];
  tags: ClefTags | null;
  clefSfx: ClefLogRow[];
  clefMusic: ClefLogRow[];
}

export const soundReport = (input: SoundReportInput) => ({
  summary:
    `${input.effects.length} sound effect${input.effects.length !== 1 ? 's' : ''} in ${formatFixed(input.durationS, 0)} s ` +
    `(ceiling ${input.cap}); music: ` +
    (input.music ? `"${input.music.what}"` : 'off'),
  seed: input.seed,
  effects: input.effects,
  music: input.music,
  not_used: input.dropped.map((d) => ({
    time: d.time === undefined ? null : d.time,
    anchor: d.anchor === undefined ? null : d.anchor,
    moment: d.moment === undefined ? null : d.moment,
    why_suggested: d.why === undefined ? null : d.why,
    reason_left_out: d.reason_left_out,
  })),
  notes: input.notes,
  mix: {
    voice_lufs: input.voiceLufs,
    duration_s: input.durationS,
    sfx_under_voice_db: SFX_UNDER_VOICE_DB,
    sfx_speech_duck_db: SFX_SPEECH_DUCK_DB,
    music_db: MUSIC_DB,
    duck_db: DUCK_DB,
    pause_s: PAUSE_S,
    limit_dbfs: LIMIT_DBFS,
    density_cap: input.cap,
    seconds_per_effect: SECONDS_PER_EFFECT,
    min_gap_s: MIN_GAP_S,
    cut_points_s: input.cutPointsS.map((p) => pyRound(p, 3)),
    inhales_ducked_s: input.inhales,
  },
  ...(input.tags
    ? {
        clef_tags: {
          used: true,
          families_off: [...input.tags.off].sort(),
          sfx_professional_min: clefProMin(input.tags) === null ? null : pyRound(clefProMin(input.tags)!, 3),
          excluded_music: input.clefMusic,
          excluded_sfx: input.clefSfx,
        },
      }
    : {}),
});

// What `soundCalls` keeps for `soundAnswer` (the `sound_picks` row): the effects picked, what was left out and why, the music candidates in the order
// the phone checks them, and the task that asks the phone (null: no music to check).
export interface SoundPicks {
  seed: number;
  duration_s: number;
  voice_lufs: number;
  cap: number;
  effects: SoundEffectRow[];
  dropped: DroppedMoment[];
  notes: string[];
  clef_sfx: ClefLogRow[];
  shortlist: MusicShortlist | null;
  ask: { kind: PhoneTaskKind; items: unknown[] } | null;
}

// The picks of the stored row's answer; null when the row is not there yet.
export const soundPicksOf = (stored: unknown): SoundPicks | null => {
  const d = stored as SoundPicks | null | undefined;
  return d && typeof d === 'object' && Array.isArray(d.effects) && Array.isArray(d.notes) ? d : null;
};

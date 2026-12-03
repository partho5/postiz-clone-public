// AI edit flow v2 (TS2-16, guide Step 30, Q21 a, D6.11): the sound library as the sim reads it: both manifests minus what the owner discarded,
// as file pools for code and as plain closed lists for the model (the model never sees a file id or a file name), and the K1 Clef tags of the
// files. The data is the sim's own files, unchanged (`data/sound-library/v1/`, generated into `sound.library.data.ts`).
// sim: sound_library.py (load, talk_fit, fits_moment, counts, closed_lists), sound.py:_load_clef_tags, _clef_pro_min.
import { CLEF_TAGS_JSON, MUSIC_MANIFEST_JSON, SFX_MANIFEST_JSON } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/sound-library/sound.library.data';
import { MusicLists, SOUND_HINTS, SfxLists } from '@gitroom/nestjs-libraries/ai-video-edit/v2/sound/ai.edit.sound.prompts';

// Left out of automatic picks: the owner discarded 22 of the 24 glitch sounds they heard (2026-11-30).
const NO_AUTO_PICK = 'glitch';
// Object sounds (a doorbell, a camera, coins, a clock, an explosion...) only fit when the speaker names or acts out that sound (moment
// sound_word). For any other moment they would follow a keyword, not the meaning (core_objectives 2).
const LITERAL_SLOTS = ['camera', 'writing', 'clock', 'money', 'phone', 'destruction', 'tech', 'spiritual', 'sad', 'intro'];
// A talk video needs clean punctuation (P10, 2026-12-01): no horror, monster, war, alarm or siren files and no trailer or cinematic swells (a
// cinematic whoosh is still just a whoosh). Matched on title, description and tags.
const CHARACTER_OUT = new RegExp(
  '\\b(horror|scary|spooky|creepy|haunted|ghost|zombie|monster|beast|dinosaur|demon|evil|' +
    'roar|war|warfare|battle|bomb|explosions?|gun\\w*|weapon|knife|knives|sword|dagger|blade|axe|alarm|siren|alert alarm|trailer)\\b',
  'i'
);
const CINEMATIC = /\bcinematic\b/i;
// Human-voice effects compete with the words: allowed only in a pause, never over speech.
const HUMAN_VOICE = new RegExp(
  '\\b(gasp\\w*|laugh\\w*|giggl\\w*|choir|choral|crowd|applau\\w*|clap\\w*|cheer\\w*|ovation|' +
    'chant\\w*|audience|voice|vocal|yell\\w*|shout\\w*|scream\\w*|yawn\\w*|sigh\\w*|saying|' +
    'humming|whisper\\w*|kids?|girl|boy|man|woman|male|female)\\b',
  'i'
);
// an axis value goes into a model list only when at least this many kept files carry it
const MIN_FILES = 3;

// The fields of a manifest item the picks read (the manifest has more: source, license, ...).
export interface SoundItem {
  id: string;
  file: string;
  kind: string;
  title: string;
  description: string;
  moods: string[];
  clap_moods: string[];
  intensity: string;
  source_tags?: string[];
  duration_ms: number;
  lufs: number;
  lead_silence_ms: number;
  fade_in_ms: number;
  fade_out_ms: number;
  review: { status?: string; heard?: boolean; [name: string]: unknown };
  bytes: number;
  sha256: string;
  r2_key: string;
  [name: string]: unknown;
}

export interface SfxItem extends SoundItem {
  slot: string;
  slots?: string[];
  moments: string[];
  hit_ms: number;
  audible_end_ms: number;
  shape: string;
  // set by `load`: a voice, a laugh, a crowd... (sim: i["human_voice"])
  human_voice: boolean;
}

export interface MusicItem extends SoundItem {
  type: string;
  settings: string[];
  energy: number | null;
  energy_per_sec?: number[];
  intro_end_ms?: number | null;
  beat_ms?: number | null;
  first_beat_ms?: number | null;
  loop_start_ms?: number | null;
  loop_end_ms?: number | null;
  loop_crossfade_ms?: number | null;
}

interface Manifest<T> {
  items: T[];
  axes: { [axis: string]: string[] };
  playback: unknown;
}

export interface SoundLibrary {
  sfx: SfxItem[];
  music: MusicItem[];
  ambience: MusicItem[];
  dropped: Set<string>;
  axes: { sfx: { [axis: string]: string[] }; music: { [axis: string]: string[] } };
}

// What K1 (Clef) answered for one file: the answers by question (`professional`, `character`, `vocals`, `bed`, `mood`, ...).
export interface ClefTag {
  mood?: { choice?: string; probabilities?: { [mood: string]: number } };
  bed?: { noul: number };
  vocals?: { noul: number };
  professional?: { noul: number };
  character?: { choice?: string };
  [question: string]: unknown;
}

export interface ClefTags {
  tags: { [fileId: string]: ClefTag };
  // the families the stored controls turned off (sim: families_off)
  off: Set<string>;
}

const kept = <T extends { review?: { status?: string } }>(items: T[]): T[] => items.filter((item) => item.review?.status !== 'drop');

// sim: sound_library.py:_text. Title + description (+ Mixkit page tags: strong for horror/war/alarm, too loose for voice or cinematic).
const text = (item: SoundItem, tags = true): string => [item.title, item.description ?? '', ...(tags ? item.source_tags ?? [] : [])].join(' ');

// sim: sound_library.py:talk_fit. null when the file suits a talk video, else the reason it doesn't.
export const talkFit = (item: SfxItem): string | null => {
  const found = CHARACTER_OUT.exec(text(item));
  if (found) {
    return `character: ${found[0].toLowerCase()}`;
  }
  if (CINEMATIC.test(text(item, false)) && item.slot !== 'whoosh') {
    return 'character: cinematic';
  }
  return null;
};

const autoOk = (item: SfxItem): boolean =>
  !(item.slots ?? [item.slot]).includes(NO_AUTO_PICK) && !item.title.toLowerCase().includes(NO_AUTO_PICK) && talkFit(item) === null;

let library: SoundLibrary | null = null;

// sim: sound_library.py:load. sfx: kept short effects that code may pick automatically; music / ambience: kept background items. Read once.
export const soundLibrary = (): SoundLibrary => {
  if (!library) {
    const sfxManifest = JSON.parse(SFX_MANIFEST_JSON) as Manifest<SfxItem>;
    const musicManifest = JSON.parse(MUSIC_MANIFEST_JSON) as Manifest<MusicItem>;
    const sfx = kept(sfxManifest.items);
    const music = kept(musicManifest.items);
    const dropped = new Set<string>(
      [...sfxManifest.items, ...musicManifest.items].filter((item) => item.review?.status === 'drop').map((item) => item.id)
    );
    for (const item of sfx) {
      // descriptions carry the slot label ("win / applause sound"), so the title decides
      item.human_voice = item.slot === 'reaction' || HUMAN_VOICE.test(item.title);
    }
    library = {
      sfx: sfx.filter(autoOk),
      music: music.filter((item) => item.type === 'track'),
      ambience: music.filter((item) => item.type === 'ambience'),
      dropped,
      axes: { sfx: sfxManifest.axes, music: musicManifest.axes },
    };
  }
  return library;
};

// sim: sound_library.py:fits_moment. The file may carry this moment: tagged with it, and not an object sound unless the moment is sound_word.
export const fitsMoment = (item: SfxItem, moment: string): boolean =>
  item.moments.includes(moment) && (moment === 'sound_word' || !LITERAL_SLOTS.includes(item.slot));

// sim: sound_library.py:counts. How many files of the pool carry each value of a field (a list field counts each of its values).
const counts = (pool: { [field: string]: unknown }[], field: string): Map<string, number> => {
  const out = new Map<string, number>();
  for (const item of pool) {
    const value = item[field];
    for (const v of Array.isArray(value) ? value : [value]) {
      if (v) {
        out.set(v as string, (out.get(v as string) ?? 0) + 1);
      }
    }
  }
  return out;
};

// sim: sound_library.py:closed_lists. The plain lists a model may choose from, each value with its one-line hint. Values with fewer than MIN_FILES
// kept files are left out, so whatever the model picks, code can map it to a file.
export const closedLists = (lib: SoundLibrary = soundLibrary()): { sfx: SfxLists; music: MusicLists } => {
  const axis = (name: string, order: string[], pool: { [field: string]: unknown }[], field: string) => {
    const n = counts(pool, field);
    const list: { [value: string]: string } = {};
    for (const v of order) {
      if ((n.get(v) ?? 0) >= MIN_FILES) {
        list[v] = SOUND_HINTS[name][v];
      }
    }
    return list;
  };
  const momentList: { [value: string]: string } = {};
  for (const v of lib.axes.sfx.moment) {
    if (lib.sfx.filter((item) => fitsMoment(item, v)).length >= MIN_FILES) {
      momentList[v] = SOUND_HINTS.moment[v];
    }
  }
  return {
    sfx: {
      moment: momentList,
      mood: axis('mood', lib.axes.sfx.mood, lib.sfx, 'moods'),
      intensity: axis('intensity', lib.axes.sfx.intensity, lib.sfx, 'intensity'),
    },
    music: {
      mood: axis('mood', lib.axes.music.mood, lib.music, 'moods'),
      intensity: axis('intensity', lib.axes.music.intensity, lib.music, 'intensity'),
      setting: axis('setting', lib.axes.music.setting, lib.music, 'settings'),
    },
  };
};

let tags: ClefTags | null = null;

// sim: sound.py:_load_clef_tags. The K1 tags of the files and the families the stored controls turned off. The sim's `CLEF=0` (no tags, today's code
// path) is the caller's choice: it passes `none()` instead.
export const clefTags = (): ClefTags => {
  if (!tags) {
    const data = JSON.parse(CLEF_TAGS_JSON) as { items: { [id: string]: { answers?: unknown } }; families_off?: string[] };
    const found: { [fileId: string]: ClefTag } = {};
    for (const [id, item] of Object.entries(data.items)) {
      if (item.answers && typeof item.answers === 'object' && !Array.isArray(item.answers)) {
        found[id] = item.answers as ClefTag;
      }
    }
    tags = { tags: found, off: new Set(data.families_off ?? []) };
  }
  return tags;
};

// The sim with CLEF=0: no tags and nothing off.
export const noClefTags = (): ClefTags => ({ tags: {}, off: new Set() });

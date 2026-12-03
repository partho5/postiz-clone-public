// TS2-16: the sound library against the sim. The data files are the sim's own, unchanged; the pools, the closed lists of the model and the
// talk-video rules read the same as `sound_library.py` (`to-build/golden/print_sound.py library`).
import { readFileSync } from 'fs';
import { join } from 'path';
import { CLEF_TAGS_JSON, MUSIC_MANIFEST_JSON, SFX_MANIFEST_JSON } from '../data/sound-library/sound.library.data';
import { SfxItem, SoundLibrary, clefTags, closedLists, fitsMoment, noClefTags, soundLibrary, talkFit } from './ai.edit.sound.library';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const v1 = (name: string) => read(`../data/sound-library/v1/${name}.json`);

describe('sound library: the data', () => {
  it.each([
    ['manifest_sfx', SFX_MANIFEST_JSON],
    ['manifest_music', MUSIC_MANIFEST_JSON],
    ['clef_tags', CLEF_TAGS_JSON],
  ])('holds the sim\'s %s unchanged', (name, generated) => {
    expect(JSON.parse(generated)).toEqual(v1(name));
  });

  it('has an r2_key, a sha256 and a byte count on every kept item (the phone downloads by URL and caches by hash)', () => {
    for (const name of ['manifest_sfx', 'manifest_music']) {
      const kept = v1(name).items.filter((item: SfxItem) => item.review?.status !== 'drop');
      expect(kept.length).toBeGreaterThan(0);
      for (const item of kept) {
        expect(item.r2_key).toEqual(expect.any(String));
        expect(item.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(item.bytes).toBeGreaterThan(0);
      }
    }
  });

  it('keeps the review decisions of the owner beside the manifests', () => {
    expect(v1('review-decisions')).toBeTruthy();
  });
});

describe('sound library: the pools and lists equal the sim\'s (golden)', () => {
  const f = read('__fixtures__/sound-library.json');
  const lib = soundLibrary();

  it('has the same pool sizes and the same discarded ids', () => {
    expect({ sfx: lib.sfx.length, music: lib.music.length, ambience: lib.ambience.length, dropped: [...lib.dropped].sort() }).toEqual(f.pool);
  });

  it('gives the model the same closed lists, key for key and in the same order', () => {
    expect(JSON.stringify(closedLists(lib))).toBe(JSON.stringify(f.closed_lists));
  });

  it('says for every kept effect what the sim says about a talk video (talk_fit) and about human voices', () => {
    const items = (JSON.parse(SFX_MANIFEST_JSON).items as SfxItem[]).filter((item) => item.review?.status !== 'drop');
    expect(Object.fromEntries(items.map((item) => [item.id, talkFit(item)]))).toEqual(f.talk_fit);
    expect(Object.fromEntries(lib.sfx.map((item) => [item.id, item.human_voice]))).toEqual(f.human_voice);
  });

  it('leaves out no discarded file and no glitch file', () => {
    const pool = new Set([...lib.sfx, ...lib.music, ...lib.ambience].map((item) => item.id));
    expect([...lib.dropped].filter((id) => pool.has(id))).toEqual([]);
    expect(lib.sfx.filter((item) => (item.slots ?? [item.slot]).includes('glitch') || item.title.toLowerCase().includes('glitch'))).toEqual([]);
  });

  it('reads the library once', () => {
    expect(soundLibrary()).toBe(lib);
  });
});

describe('sound library: the K1 Clef tags', () => {
  it('reads the tags of the files and the families the stored controls turned off', () => {
    const tags = clefTags();
    const data = v1('clef_tags');
    expect(Object.keys(tags.tags)).toHaveLength(Object.values(data.items).filter((item: any) => item.answers && typeof item.answers === 'object').length);
    expect([...tags.off]).toEqual(data.families_off);
  });

  it('has none for the sim\'s CLEF=0', () => {
    expect(noClefTags()).toEqual({ tags: {}, off: new Set() });
  });
});

describe('sound library: the rules of a talk video', () => {
  const item = (title: string, extra: Partial<SfxItem> = {}) => ({ id: title, title, description: '', slot: 'hit', ...extra }) as unknown as SfxItem;

  it.each([
    ['Haunted house door', 'character: haunted'],
    ['Big explosion', 'character: explosion'],
    ['Gunshot', 'character: gunshot'],
    ['Fire alarm', 'character: alarm'],
  ])('keeps %s out of a talk video (%s)', (title, why) => {
    expect(talkFit(item(title))).toBe(why);
  });

  it('matches the tags of the Mixkit page too, but whole words only', () => {
    expect(talkFit(item('Soft hit', { source_tags: ['Horror'] }))).toBe('character: horror');
    expect(talkFit(item('Warm hit', { source_tags: ['Warmth', 'Swarm'] }))).toBeNull();
  });

  it('lets a cinematic whoosh stay (it is just a whoosh) and keeps another cinematic effect out; the tags do not count for cinematic', () => {
    expect(talkFit(item('Cinematic whoosh', { slot: 'whoosh' }))).toBeNull();
    expect(talkFit(item('Cinematic hit'))).toBe('character: cinematic');
    expect(talkFit(item('Soft hit', { slot: 'hit', source_tags: ['Cinematic'] }))).toBeNull();
  });

  it('carries a moment when the file is tagged with it, and an object sound only for sound_word', () => {
    expect(fitsMoment(item('a', { moments: ['hook'], slot: 'whoosh' } as any), 'hook')).toBe(true);
    expect(fitsMoment(item('a', { moments: ['hook'], slot: 'whoosh' } as any), 'win')).toBe(false);
    expect(fitsMoment(item('a', { moments: ['hook'], slot: 'money' } as any), 'hook')).toBe(false);
    expect(fitsMoment(item('a', { moments: ['sound_word'], slot: 'money' } as any), 'sound_word')).toBe(true);
  });

  it('puts a value into a closed list only when at least 3 kept files carry it', () => {
    const files = (moods: string[][], moments: string[]) =>
      moods.map((m, k) => ({ id: `f${k}`, slot: 'whoosh', moments, moods: m, intensity: 'clear', settings: [], energy: 0.3 }) as any);
    const lib: SoundLibrary = {
      sfx: files([['funny'], ['funny'], ['funny'], ['sad'], ['sad']], ['hook']),
      music: files([['calm'], ['calm'], ['calm']], []),
      ambience: [],
      dropped: new Set(),
      axes: {
        sfx: { moment: ['hook', 'win'], mood: ['funny', 'sad'], intensity: ['clear', 'big'] },
        music: { mood: ['calm', 'tense'], intensity: ['clear'], setting: ['tech'] },
      },
    };

    const lists = closedLists(lib);

    expect(Object.keys(lists.sfx.moment)).toEqual(['hook']); // win: no file
    expect(Object.keys(lists.sfx.mood)).toEqual(['funny']); // sad: 2 files
    expect(Object.keys(lists.sfx.intensity)).toEqual(['clear']);
    expect(Object.keys(lists.music.mood)).toEqual(['calm']);
    expect(Object.keys(lists.music.setting)).toEqual([]);
    expect(lists.sfx.mood.funny).toBe('light and playful'); // the one-line hint
  });
});

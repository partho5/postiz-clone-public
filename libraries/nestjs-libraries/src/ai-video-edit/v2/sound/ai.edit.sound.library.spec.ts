// TS2-16: the sound library against the sim. The data files are the sim's own, unchanged; the pools, the closed lists of the model and the
// talk-video rules read the same as `sound_library.py` (`to-build/golden/print_sound.py library`).
import { readFileSync } from 'fs';
import { join } from 'path';
import { CLEF_TAGS_JSON, MUSIC_MANIFEST_JSON, SFX_MANIFEST_JSON } from '../data/sound-library/sound.library.data';
import { CandidatesLog } from '../trace/ai.edit.candidates';
import {
  MusicItem,
  SfxItem,
  SoundLibrary,
  SoundManifests,
  clefTags,
  closedLists,
  fitsMoment,
  humanVoice,
  libraryPoolLog,
  loadSoundLibrary,
  noClefTags,
  soundLibrary,
  soundManifests,
  talkFit,
} from './ai.edit.sound.library';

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

describe('sound library: the candidates log of the pools (TSD-03, diagnosis trace only)', () => {
  const CARTOON = 'mixkit-sfx-383-old-cartoon-says-thank-you';
  const lib = soundLibrary();
  const manifests = soundManifests();
  const poolRow = () => {
    const log = new CandidatesLog();
    libraryPoolLog(log);
    return log.rows;
  };

  it('loads the same library from the manifests, and the log leaves it as it was', () => {
    const fresh = loadSoundLibrary(soundManifests());
    const before = JSON.stringify({ ...lib, dropped: [...lib.dropped] });

    poolRow();

    expect(soundLibrary()).toBe(lib);
    expect(JSON.stringify({ ...lib, dropped: [...lib.dropped] })).toBe(before);
    expect(JSON.stringify({ ...fresh, dropped: [...fresh.dropped] })).toBe(before);
  });

  it('writes ONE sound_library row that lists every owner drop (71 today, the cartoon "thank you" among them) as owner_dropped', () => {
    const rows = poolRow();
    const drops = [...manifests.sfx.items, ...manifests.music.items].filter((item) => item.review?.status === 'drop').map((item) => item.id);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ point: 'sound_library', picked: null });
    expect(drops).toHaveLength(71);
    expect(rows[0].candidates.filter((c) => c.reason === 'owner_dropped').map((c) => c.id)).toEqual(drops);
    expect(rows[0].candidates.find((c) => c.id === CARTOON)).toMatchObject({ ok: false, reason: 'owner_dropped' });
    expect([...lib.dropped].sort()).toEqual([...drops].sort());
  });

  it('lists every kept effect of the pool as ok with its human_voice, and every other sfx and music item with the filter that left it out', () => {
    const [row] = poolRow();
    const ok = row.candidates.filter((c) => c.ok);
    const out = row.candidates.filter((c) => !c.ok);

    expect(ok.map((c) => c.id)).toEqual(lib.sfx.map((f) => f.id));
    ok.forEach((c, k) => {
      expect(c.detail).toMatchObject({ kind: 'sfx', human_voice: lib.sfx[k].human_voice, slot: lib.sfx[k].slot, intensity: lib.sfx[k].intensity });
    });
    // every manifest item is listed once: kept music only in the music_shortlist row
    expect(row.candidates).toHaveLength(manifests.sfx.items.length + manifests.music.items.length - lib.music.length);
    const sfxOut = new Set(out.filter((c) => c.detail?.kind === 'sfx').map((c) => c.id));
    const sfxIn = new Set(lib.sfx.map((f) => f.id));
    expect(manifests.sfx.items.every((f) => sfxOut.has(f.id) !== sfxIn.has(f.id))).toBe(true);
    // the reasons are the library's own filters
    for (const c of out.filter((x) => x.detail?.kind === 'sfx' && x.reason !== 'owner_dropped')) {
      const f = manifests.sfx.items.find((x) => x.id === c.id)!;
      const why = talkFit(f);
      if (c.reason === 'no_auto_pick_glitch') {
        expect((f.slots ?? [f.slot]).includes('glitch') || f.title.toLowerCase().includes('glitch')).toBe(true);
      } else {
        expect(c.reason).toBe(why === 'character: cinematic' ? 'cinematic' : `character:${why!.slice('character: '.length)}`);
      }
    }
    const notTrack = out.filter((c) => c.detail?.kind === 'music' && c.reason !== 'owner_dropped');
    expect(notTrack.every((c) => c.reason === 'not_track')).toBe(true);
    expect(notTrack.map((c) => c.id)).toEqual(lib.ambience.map((f) => f.id));
  });

  it('names each reason of a crafted library: drop, glitch, a character word, cinematic, voice, not a track', () => {
    const sfx = (id: string, title: string, over: object = {}) =>
      ({ id, title, description: '', slot: 'hit', moments: ['hook'], moods: ['funny'], intensity: 'clear', review: { status: 'keep' }, ...over }) as unknown as SfxItem;
    const music = (id: string, type: string, over: object = {}) => ({ id, title: id, description: '', type, review: { status: 'keep' }, ...over }) as unknown as MusicItem;
    const crafted: SoundManifests = {
      sfx: {
        items: [
          sfx('s-drop', 'Soft hit', { review: { status: 'drop' } }),
          sfx('s-glitch', 'Small glitch'),
          sfx('s-haunted', 'Haunted door'),
          sfx('s-cinema', 'Cinematic hit'),
          sfx('s-says', 'Old cartoon says thank you', { slot: 'comedy', slots: ['comedy', 'reaction'] }),
          sfx('s-laugh', 'Kid laughing'),
        ],
        axes: {},
        playback: null,
      },
      music: { items: [music('m-drop', 'track', { review: { status: 'drop' } }), music('m-amb', 'ambience'), music('m-track', 'track')], axes: {}, playback: null },
    };
    const log = new CandidatesLog();

    libraryPoolLog(log, crafted);

    const reasons = Object.fromEntries(log.rows[0].candidates.map((c) => [c.id, c.ok ? `ok human_voice=${c.detail!.human_voice}` : c.reason]));
    expect(reasons).toEqual({
      's-drop': 'owner_dropped',
      's-glitch': 'no_auto_pick_glitch',
      's-haunted': 'character:haunted',
      's-cinema': 'cinematic',
      // the title rule checks the title only and has "saying", not "says"; the slot rule checks `slot`, not `slots` (written down, not fixed here)
      's-says': 'ok human_voice=false',
      's-laugh': 'ok human_voice=true',
      'm-drop': 'owner_dropped',
      'm-amb': 'not_track',
    });
    expect(humanVoice(crafted.sfx.items[4])).toBe(false);
  });

  it('never throws: manifests it cannot read leave the log empty', () => {
    const log = new CandidatesLog();

    expect(() => libraryPoolLog(log, { sfx: null, music: null } as unknown as SoundManifests)).not.toThrow();
    expect(log.rows).toEqual([]);
  });
});

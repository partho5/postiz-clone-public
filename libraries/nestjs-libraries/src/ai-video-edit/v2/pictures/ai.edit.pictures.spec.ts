// TS2-13: the picture search against the sim. Golden: the sim's own `queries`, `pick` (both prompts) and `asset_for` (with scripted search results and
// answers, the calls in order) printed by `to-build/golden/print_pictures.py vectors`. No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { readItems } from '../../assets/iconscout.client';
import { FindIo, SearchHit, assetFor, cacheKeyOf, find, keptHits, parsePick, pickCall, pickMeaning, pictureJobs, queries } from './ai.edit.pictures';

const vectors = JSON.parse(readFileSync(join(__dirname, '__fixtures__/pictures-vectors.json'), 'utf8'));

describe('picture search against the sim (golden)', () => {
  it.each(vectors.queries as Array<{ visual: string; tries: string[] }>)('the tries of "$visual" are the sim\'s', ({ visual, tries }) => {
    expect(queries(visual)).toEqual(tries);
  });

  describe('pick', () => {
    it.each(vectors.pick as any[])('the prompt, the images and the number of "$answer" (lottie: $lottie) are the sim\'s', (c) => {
      const call = pickCall(c.meaning, c.hits as SearchHit[], c.lottie);

      expect(call.prompt).toBe(c.call.prompt);
      expect(call.images.map((i) => [i.label, i.url])).toEqual(c.call.images);
      expect(parsePick(c.answer)).toBe(c.result);
    });
  });

  describe('find and asset_for', () => {
    it.each(vectors.find as any[])('$name: the same searches, picks and result as the sim', async (sc) => {
      const calls: unknown[][] = [];
      const picks: number[] = [...sc.picks];
      const io: FindIo = {
        hits: async (query, lottie) => {
          calls.push(['search', query, lottie]);
          return sc.search[`${lottie ? 'lottie' : 'icon'}|${query}`] ?? [];
        },
        pick: async (meaning, hits, lottie) => {
          calls.push(['pick', meaning, hits.map((h) => h.name), lottie]);
          return picks.shift() as number;
        },
      };

      const got = await assetFor(io, sc.effect_id, sc.visual, sc.reason);

      expect(got).toEqual(sc.result);
      expect(calls).toEqual(sc.calls);
      expect(picks).toEqual([]);
    });

    it('a pick outside the hits (7 of 2) is no pick: the next try goes on', async () => {
      const hits = [{ id: 'a', name: 'A', url: 'u' }];
      const io: FindIo = { hits: async () => hits, pick: jest.fn(async () => 7) };

      await expect(find(io, 'rocket launch', '', false)).resolves.toBeNull();
      expect(io.pick).toHaveBeenCalledTimes(queries('rocket launch').length);
    });
  });
});

describe('picture helpers', () => {
  it('the cache key is icon:<visual>, or lottie:<visual> for an animated clip', () => {
    expect(cacheKeyOf('icon', 'bullseye target')).toBe('icon:bullseye target');
    expect(cacheKeyOf('animated_clip', 'heart beat')).toBe('lottie:heart beat');
  });

  it('the meaning has the model\'s reason in brackets when there is one', () => {
    expect(pickMeaning('rocket', 'speed')).toBe('rocket (speed)');
    expect(pickMeaning('rocket', '')).toBe('rocket');
  });

  it('one job per cache key, ids by the place in the effects answer, pictures with a text visual and times only', () => {
    const effects = [
      { effect_id: 'v_punch_in', start: 1, end: 2 },
      { effect_id: 'icon', start: 3, end: 4, visual: 'rocket', reason: 'speed' },
      { effect_id: 'animated_clip', start: 5, end: 7, visual: 'rocket', reason: 'x' },
      { effect_id: 'icon', start: 9, end: 10, visual: 'rocket', reason: 'again' },
      { effect_id: 'icon', start: 11, end: 12 },
      { effect_id: 'icon', start: 'x', end: 12, visual: 'heart' },
      { effect_id: 'icon', start: 13, end: 14, visual: 'heart' },
    ];

    expect(pictureJobs(effects)).toEqual([
      { key: 'icon:rocket', effect_id: 'icon', visual: 'rocket', reason: 'speed', picture_id: 'e2' },
      { key: 'lottie:rocket', effect_id: 'animated_clip', visual: 'rocket', reason: 'x', picture_id: 'e3' },
      { key: 'icon:heart', effect_id: 'icon', visual: 'heart', reason: '', picture_id: 'e7' },
    ]);
  });

  it('keeps the first 8 hits (static: the ones the phone saw on a dark background)', () => {
    const hits = Array.from({ length: 12 }, (_, k) => ({ id: `u${k}`, name: `n${k}`, url: `x${k}` }));

    expect(keptHits(hits, null).map((h) => h.id)).toEqual(['u0', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7']);
    expect(keptHits(hits, new Set(['u1', 'u3', 'u9', 'u11'])).map((h) => h.id)).toEqual(['u1', 'u3', 'u9', 'u11']);
    expect(keptHits(hits, new Set())).toEqual([]);
  });
});

describe('IconScout items as the sim reads them', () => {
  const answer = (items: unknown) => ({ response: { items } });
  const item = (over: object) => ({ uuid: 'u', name: 'n', urls: {}, ...over });

  it('a static item takes png_256, else png_128, and needs a uuid and a name', () => {
    const json = answer({
      data: [
        item({ uuid: 'a', urls: { png_256: 'https://x/a256.png', png_128: 'https://x/a128.png' } }),
        item({ uuid: 'b', urls: { png_128: 'https://x/b128.png' } }),
        item({ uuid: 'c', urls: {} }),
        item({ uuid: '', urls: { png_256: 'https://x/d.png' } }),
        item({ name: '', urls: { png_256: 'https://x/e.png' } }),
      ],
    });

    expect(readItems(json, false)).toEqual([
      { id: 'a', name: 'n', url: 'https://x/a256.png' },
      { id: 'b', name: 'n', url: 'https://x/b128.png' },
    ]);
  });

  it('a clip takes urls.thumb and needs an mp4 (a query after the path is fine)', () => {
    const json = answer([
      item({ uuid: 'a', urls: { thumb: 'https://x/a.MP4?x=1' } }),
      item({ uuid: 'b', urls: { thumb: 'https://x/b.png' } }),
      item({ uuid: 'c', urls: { png_256: 'https://x/c.png' } }),
    ]);

    expect(readItems(json, true)).toEqual([{ id: 'a', name: 'n', url: 'https://x/a.MP4?x=1' }]);
  });

  it('an answer that is not a list has no items', () => {
    expect(readItems({}, false)).toEqual([]);
    expect(readItems(null, true)).toEqual([]);
    expect(readItems(answer('nope'), false)).toEqual([]);
  });
});

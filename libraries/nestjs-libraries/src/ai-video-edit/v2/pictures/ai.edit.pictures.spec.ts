// TS2-13: the picture search against the sim. Golden: the sim's own `queries`, `pick` (both prompts) and `asset_for` (with scripted search results and
// answers, the calls in order) printed by `to-build/golden/print_pictures.py vectors`. No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { readItems } from '../../assets/iconscout.client';
import { FindIo, SearchHit, assetFor, cacheKeyOf, find, keptHits, parsePick, pickCall, pickMeaning, pictureJobs, queries } from './ai.edit.pictures';
import { CandidatesLog } from '../trace/ai.edit.candidates';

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

// TSD-05: the candidates log of the picture search. It only writes down: the same calls, picks and results with or without it.
describe('picture search: the candidates log (diagnosis trace, TSD-05)', () => {
  const ioOf = (sc: any, calls: unknown[][]) => {
    const picks: number[] = [...sc.picks];
    return {
      io: {
        hits: async (query: string, lottie: boolean) => {
          calls.push(['search', query, lottie]);
          return sc.search[`${lottie ? 'lottie' : 'icon'}|${query}`] ?? [];
        },
        pick: async (meaning: string, hits: SearchHit[], lottie: boolean) => {
          calls.push(['pick', meaning, hits.map((h) => h.name), lottie]);
          return picks.shift() as number;
        },
      } as FindIo,
      picks,
    };
  };

  it.each(vectors.find as any[])('$name: the same searches, picks and result with a log; a picture_pick row per try', async (sc) => {
    const calls: unknown[][] = [];
    const { io, picks } = ioOf(sc, calls);
    const log = new CandidatesLog();

    expect(await assetFor(io, sc.effect_id, sc.visual, sc.reason, log)).toEqual(sc.result);
    expect(calls).toEqual(sc.calls);
    expect(picks).toEqual([]);
    expect(log.rows.filter((r) => r.point === 'picture_pick')).toHaveLength(calls.filter((c) => c[0] === 'search').length);
    const picked = log.rows.filter((r) => r.point === 'picture_pick' && r.picked !== null).map((r) => r.picked);
    expect(picked).toEqual(sc.result ? [sc.result.id] : []);
  });

  it('writes the hit picked, the others not_picked, a try with no hits, a number outside the hits and the animation fallback', async () => {
    const hits = [
      { id: 'a', name: 'A', url: 'u' },
      { id: 'b', name: 'B', url: 'u' },
    ];
    const answers = [7, -1, 1];
    const io: FindIo = { hits: async (q, lottie) => (lottie ? hits : q === 'rocket launch' ? hits : []), pick: async () => answers.shift() as number };
    const log = new CandidatesLog();

    const got = await assetFor(io, 'icon', 'rocket launch', '', log);

    expect(got).toEqual({ id: 'b', name: 'B', url: 'u', lottie: true });
    const rows = log.rows.map((r) => [r.point, r.subject.query ?? null, r.subject.lottie ?? null, r.picked, r.note ?? null]);
    expect(rows[0]).toEqual(['picture_pick', 'rocket launch', false, null, 'model_index_out_of_range']);
    expect(rows.filter((r) => r[4] === 'no_hits').length).toBe(queries('rocket launch').length - 1);
    expect(rows.find((r) => r[2] === true && r[0] === 'picture_pick' && r[4] === 'model_gave_no_number')).toBeTruthy();
    expect(rows[rows.length - 1]).toEqual(['picture_fallback', null, null, 'b', 'no_static_icon_fits: animation used']);
    const won = log.rows.find((r) => r.point === 'picture_pick' && r.picked === 'b')!;
    expect(won.candidates.map((c) => [c.id, c.ok, c.reason])).toEqual([
      ['a', false, 'not_picked'],
      ['b', true, undefined],
    ]);
  });

  it('keeps the same hits with a log and says why each other hit was not kept: not_visible, over_limit', () => {
    const hits = Array.from({ length: 12 }, (_, k) => ({ id: `u${k}`, name: `n${k}`, url: `x${k}` }));
    const log = new CandidatesLog();

    expect(keptHits(hits, null, 8, log, { query: 'q' })).toEqual(keptHits(hits, null));
    expect(keptHits(hits, new Set(['u1', 'u3', 'u9', 'u11']), 8, log)).toEqual(keptHits(hits, new Set(['u1', 'u3', 'u9', 'u11'])));
    const visible = new Set(['u0', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7', 'u8', 'u9', 'u10']);
    expect(keptHits(hits, visible, 8, log)).toEqual(keptHits(hits, visible));

    const [all, few, cut] = log.rows;
    expect(all).toMatchObject({ point: 'picture_hits', subject: { query: 'q', hits: 12, limit: 8, checked: false } });
    expect(all.candidates.filter((c) => c.reason === 'over_limit').map((c) => c.id)).toEqual(['u8', 'u9', 'u10', 'u11']);
    expect(few.candidates.filter((c) => c.ok).map((c) => c.id)).toEqual(['u1', 'u3', 'u9', 'u11']);
    expect(few.candidates.find((c) => c.id === 'u0')).toMatchObject({ ok: false, reason: 'not_visible' });
    // u1 is not visible, u8 filled the limit: u9 to u11 were never looked at
    expect(cut.candidates.map((c) => c.reason ?? 'kept')).toEqual(['kept', 'not_visible', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'kept', 'over_limit', 'over_limit', 'over_limit']);
  });
});

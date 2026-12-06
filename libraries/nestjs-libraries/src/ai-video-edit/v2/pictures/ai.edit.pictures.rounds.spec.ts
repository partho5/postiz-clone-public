// TS2-13: the pure parts of the picture rounds (what the phone is asked, how its answers are read, what the plan build reads back). Made-up input.
import { Decision } from '../plan/build/ai.edit.build.types';
import { PictureAsset, PictureJob } from './ai.edit.pictures';
import {
  MAX_CHECKS,
  PicturesState,
  artIsKept,
  assetForOf,
  checkItemsOf,
  measureItemsOf,
  measuredAsset,
  measuredPictureOf,
  picturesStateOf,
  settleMeasures,
  visibleKey,
  visibleOf,
} from './ai.edit.pictures.rounds';
import { CandidatesLog } from '../trace/ai.edit.candidates';

const asset = (id: string, over: Partial<PictureAsset> = {}): PictureAsset => ({ id, name: `Name ${id}`, url: `https://cdn.example/${id}.png`, lottie: false, ...over });
const art = { bbox: [0.1, 0.1, 0.9, 0.9], aspect: 1, card: false, card_why: '' };
const decision = (id: string, visual: string, eid = 'icon'): Decision => ({ id, kind: eid, effect_id: eid, start: 1, end: 2, visual });
const state = (over: Partial<PicturesState> = {}): PicturesState => ({
  phase: 'picked',
  jobs: [],
  assets: {},
  failed: {},
  searches: [],
  check_items: [],
  measure_items: [],
  measures: {},
  log: [],
  ...over,
});
const job = (key: string, picture_id: string): PictureJob => ({ key, effect_id: 'icon', visual: key.slice(5), reason: '', picture_id });

describe('the state row', () => {
  it('reads a stored state and nothing else', () => {
    expect(picturesStateOf(state())).not.toBeNull();
    expect(picturesStateOf(null)).toBeNull();
    expect(picturesStateOf({ phase: 'searched' })).toBeNull();
  });
});

describe('check_icons (round trip F)', () => {
  it('one item per search that found hits, with the picture\'s id and the first tries of every picture first', () => {
    const jobs = [job('icon:a', 'e1'), job('icon:b', 'e2')];
    const searches = [
      { key: 'icon:a', query: 'a one', hits: [{ id: 'u1', name: 'n', url: 'x1' }] },
      { key: 'icon:a', query: 'one', hits: [{ id: 'u2', name: 'n', url: 'x2' }] },
      { key: 'icon:b', query: 'b', hits: [{ id: 'u3', name: 'n', url: 'x3' }] },
      { key: 'icon:b', query: 'none', hits: [] },
    ];

    expect(checkItemsOf(searches, jobs)).toEqual([
      { picture_id: 'e1', query: 'a one', hits: [{ uuid: 'u1', url: 'x1' }] },
      { picture_id: 'e2', query: 'b', hits: [{ uuid: 'u3', url: 'x3' }] },
      { picture_id: 'e1', query: 'one', hits: [{ uuid: 'u2', url: 'x2' }] },
    ]);
  });

  it('at most the route\'s limit, the later tries cut first', () => {
    const jobs = Array.from({ length: 60 }, (_, k) => job(`icon:v${k}`, `e${k}`));
    const searches = jobs.flatMap((j) => [
      { key: j.key, query: 'first', hits: [{ id: 'u', name: 'n', url: 'x' }] },
      { key: j.key, query: 'second', hits: [{ id: 'u', name: 'n', url: 'x' }] },
    ]);

    const items = checkItemsOf(searches, jobs);

    expect(items).toHaveLength(MAX_CHECKS);
    expect(items.slice(0, 60).every((i) => i.query === 'first')).toBe(true);
    expect(items.slice(60).every((i) => i.query === 'second')).toBe(true);
  });

  it('reads the hits the phone saw on a dark background by picture and query; a missing check has none', () => {
    const visible = visibleOf({ checks: [{ picture_id: 'e1', query: 'q', hits: [{ uuid: 'a', visible: true }, { uuid: 'b', visible: false }, { uuid: 'c', visible: true }] }, { query: 'bad' }] });

    expect([...(visible.get(visibleKey('e1', 'q')) ?? [])]).toEqual(['a', 'c']);
    expect(visible.get(visibleKey('e1', 'other'))).toBeUndefined();
    expect(visibleOf(undefined).size).toBe(0);
  });
});

describe('measure_pictures (round trip G)', () => {
  it('one item per asset of the kept pictures, with the length and art the cache has', () => {
    const assets: PicturesState['assets'] = { 'icon:a': asset('A', { art }), 'lottie:b': asset('B', { lottie: true, ms: 2100 }), 'icon:c': null, 'icon:d': asset('A', { art }) };
    const ds = [decision('e1', 'a'), decision('e2', 'b', 'animated_clip'), decision('e3', 'c'), decision('e4', 'd'), decision('e5', 'unknown')];

    expect(measureItemsOf(ds, assets)).toEqual([
      { asset_uuid: 'A', url: 'https://cdn.example/A.png', lottie: false, art },
      { asset_uuid: 'B', url: 'https://cdn.example/B.png', lottie: true, ms: 2100 },
    ]);
  });

  const asked = (over: object = {}) => state({ measure_items: [{ asset_uuid: 'A', url: 'u', lottie: false }, { asset_uuid: 'B', url: 'v', lottie: true, ms: 2100 }], ...over });
  const trimmed = { asset_id: 'A-trim', aspect: 1.2, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true };

  it('keeps the phone\'s art and trim of an asset that was asked, and a clip\'s length', () => {
    const s = asked();

    settleMeasures(s, {
      assets: [
        { asset_uuid: 'A', lottie: false, art, trimmed },
        { asset_uuid: 'B', lottie: true, ms: 2650, art, trimmed: { ...trimmed, asset_id: 'B-trim' } },
        { asset_uuid: 'Z', lottie: false, art, trimmed },
      ],
    });

    expect(Object.keys(s.measures)).toEqual(['A', 'B']);
    expect(s.measures.A).toEqual({ art, trim: trimmed });
    expect(s.measures.B.ms).toBe(2650);
  });

  it('a clip with no length from the phone keeps the cache\'s, else 2 s', () => {
    const s = asked({ measure_items: [{ asset_uuid: 'B', url: 'v', lottie: true, ms: 2100 }, { asset_uuid: 'C', url: 'w', lottie: true }] });

    settleMeasures(s, { assets: [{ asset_uuid: 'B', lottie: true, art, trimmed }, { asset_uuid: 'C', lottie: true, art, trimmed }] });

    expect([s.measures.B.ms, s.measures.C.ms]).toEqual([2100, 2000]);
  });

  it('an asset with no usable art or trim is left out, logged', () => {
    const s = asked({ measure_items: [{ asset_uuid: 'A', url: 'u', lottie: false }, { asset_uuid: 'B', url: 'v', lottie: false }, { asset_uuid: 'C', url: 'w', lottie: false, art }] });

    settleMeasures(s, {
      assets: [
        { asset_uuid: 'A', lottie: false, trimmed }, // no art, none cached
        { asset_uuid: 'B', lottie: false, art: { ...art, bbox: [0.5, 0.5, 0.5, 0.9] }, trimmed }, // empty box
        { asset_uuid: 'C', lottie: false, trimmed: { ...trimmed, aspect: 0 } },
      ],
    });

    expect(s.measures).toEqual({});
    expect(s.log).toHaveLength(3);
  });

  it('the art the sim would not cache (unreadable, nothing drawn) is used for this plan only', () => {
    expect(artIsKept({ ...art, card: true, card_why: 'could not read the asset (URLError)' })).toBe(false);
    expect(artIsKept({ ...art, card: true, card_why: 'nothing drawn after keying' })).toBe(false);
    expect(artIsKept({ ...art, card: true, card_why: 'the white key leaves an opaque background' })).toBe(true);
    expect(measuredAsset(asset('A'), { art: { ...art, card_why: 'nothing drawn after keying' }, trim: trimmed })).toEqual(asset('A'));
    expect(measuredAsset(asset('A'), { art, ms: 2500, trim: trimmed })).toEqual({ ...asset('A'), art, ms: 2500 });
  });
});

describe('what the plan build reads back', () => {
  const s = state({
    assets: { 'icon:a': asset('A', { art }), 'lottie:b': asset('B', { lottie: true }), 'icon:none': null, 'icon:left': asset('L') },
    failed: { 'icon:left': 'call' },
    measures: {
      A: { art, trim: { asset_id: 'A-trim', aspect: 1.2, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true } },
      B: { art: { ...art, card: true, card_why: 'dark' }, ms: 2400, trim: { asset_id: 'B', aspect: 1, bbox: [0, 0, 1, 1], trimmed: false } },
    },
  });

  it('asset_for: the asset of a decision or none, logging what the sim logs', () => {
    const log: string[] = [];
    const has = assetForOf(s);

    expect([has(decision('e1', 'a'), log), has(decision('e2', 'b', 'animated_clip'), log), has(decision('e3', 'none'), log), has(decision('e4', 'unknown'), log)]).toEqual([true, true, false, false]);

    expect(log).toEqual([
      'icon:a -> Name A',
      'lottie:b -> Name B (animation)',
      'icon:none -> DROPPED (no result fits)',
      'icon:unknown -> DROPPED (no result fits)',
    ]);
  });

  it('a search that failed is logged as such', () => {
    const log: string[] = [];
    assetForOf(state({ failed: { 'icon:x': 'search' } }))(decision('e1', 'x'), log);
    expect(log).toEqual(['icon:x -> DROPPED (the search failed)']);
  });

  it('a trimmed picture takes the trimmed id and box and keeps the card of the art; one that was not trimmed is the asset\'s own', () => {
    const of = measuredPictureOf(s);

    expect(of(decision('e1', 'a'))).toEqual({
      asset: asset('A', { art }),
      assetId: 'A-trim',
      art: { ...art, aspect: 1.2, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true },
    });
    expect(of(decision('e2', 'b', 'animated_clip'))).toEqual({
      asset: asset('B', { lottie: true, ms: 2400 }),
      assetId: 'B',
      art: { ...art, card: true, card_why: 'dark' },
    });
  });

  it('a picture with no asset or no measure has no measured picture', () => {
    const of = measuredPictureOf(s);

    expect(of(decision('e3', 'none'))).toBeNull();
    expect(of(decision('e4', 'left'))).toBeNull();
    expect(of(decision('e5', 'unknown'))).toBeNull();
  });
});

// TSD-05: the candidates log of the measures and of the art kept in the cache. It only writes down: the same state and assets with or without it.
describe('measures: the candidates log (diagnosis trace, TSD-05)', () => {
  const trimmed = { asset_id: 'A-trim', aspect: 1.2, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true };
  const items = [
    { asset_uuid: 'A', url: 'u', lottie: false },
    { asset_uuid: 'B', url: 'v', lottie: true, ms: 2100 },
    { asset_uuid: 'C', url: 'w', lottie: false, art },
    { asset_uuid: 'D', url: 'x', lottie: false },
    { asset_uuid: 'E', url: 'y', lottie: false },
    { asset_uuid: 'F', url: 'z', lottie: false },
    { asset_uuid: 'G', url: 'g', lottie: false },
    { asset_uuid: 'H', url: 'h', lottie: false },
  ];
  const request = {
    assets: [
      { asset_uuid: 'A', lottie: false, art, trimmed }, // kept, the phone's art
      { asset_uuid: 'B', lottie: true, art, trimmed }, // kept, the cache's length
      { asset_uuid: 'C', lottie: false }, // the cache's art, no trim
      { asset_uuid: 'D', lottie: false, trimmed }, // no art at all
      { asset_uuid: 'E', lottie: false, art, trimmed: { ...trimmed, asset_id: 7 } },
      { asset_uuid: 'F', lottie: false, art, trimmed: { ...trimmed, bbox: [0, 0, 1] } },
      { asset_uuid: 'G', lottie: false, art, trimmed: { ...trimmed, aspect: 0 } },
      { asset_uuid: 'Z', lottie: false, art, trimmed }, // never asked
    ],
  };

  it('settles the same measures and log lines with a log, and names every measure sent or missing', () => {
    const plain = state({ measure_items: items });
    const logged = state({ measure_items: items });
    const log = new CandidatesLog();

    settleMeasures(plain, request);
    settleMeasures(logged, request, log);

    expect(logged).toEqual(plain);
    expect(log.rows).toHaveLength(1);
    expect(log.rows[0]).toMatchObject({ point: 'picture_measure', subject: { asked: 8, sent: 8 } });
    expect(log.rows[0].candidates.map((c) => [c.id, c.ok, c.reason])).toEqual([
      ['A', true, undefined],
      ['B', true, undefined],
      ['C', false, 'no_trim'],
      ['D', false, 'no_art'],
      ['E', false, 'trim_no_asset_id'],
      ['F', false, 'trim_bad_bbox'],
      ['G', false, 'trim_bad_aspect'],
      ['Z', false, 'not_asked'],
      ['H', false, 'not_sent'],
    ]);
    expect(log.rows[0].candidates[1].detail).toMatchObject({ art_from: 'phone', ms: 2100, ms_from: 'cache' });
  });

  it('a trim without its flag is named too', () => {
    const log = new CandidatesLog();
    settleMeasures(state({ measure_items: [items[0]] }), { assets: [{ asset_uuid: 'A', art, trimmed: { ...trimmed, trimmed: 'yes' } }] }, log);
    expect(log.rows[0].candidates[0]).toMatchObject({ id: 'A', ok: false, reason: 'trim_no_trimmed_flag' });
  });

  it('gives the same cached asset with a log and says why an art is not cached (the unreadable prefix)', () => {
    const log = new CandidatesLog();
    const bad = { art: { ...art, card: true, card_why: 'nothing drawn after keying' }, trim: trimmed };
    const unread = { art: { ...art, card: true, card_why: 'could not read the asset (URLError)' }, trim: trimmed };

    expect(measuredAsset(asset('A'), bad, log)).toEqual(measuredAsset(asset('A'), bad));
    expect(measuredAsset(asset('B'), unread, log)).toEqual(measuredAsset(asset('B'), unread));
    expect(measuredAsset(asset('C'), { art, ms: 2500, trim: trimmed }, log)).toEqual(measuredAsset(asset('C'), { art, ms: 2500, trim: trimmed }));
    expect(measuredAsset(asset('D'), { trim: trimmed }, log)).toEqual(asset('D'));

    expect(log.rows.map((r) => [r.point, r.picked, r.candidates[0].reason])).toEqual([
      ['picture_art_kept', null, 'unreadable:nothing_drawn_after_keying'],
      ['picture_art_kept', null, 'unreadable:could_not_read_the_asset'],
      ['picture_art_kept', 'C', undefined],
    ]);
  });
});

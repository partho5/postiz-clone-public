// TS2-13: the pictures on the top band against the sim. Golden: the sim's `band_times`, `band_size`, `band_plan`, `place_pictures`, `cap_pictures`,
// `layout.band_spacing` and `pictures_over_limit` on made-up pictures in the reference run's layout (`to-build/golden/print_pictures.py vectors`), and `main`
// of the sim with the picture each proof run placed (`... run reference|newest`): the plan items, assets, placement, log and fate after the band, the texts and
// the late guards. No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Layout, picturesOverLimit } from '../layout/ai.edit.layout';
import { EC_DEFAULT_ON } from '../registry/ai.edit.registry.constants';
import { PlanBuild, buildOptionsOf } from '../plan/build/ai.edit.build';
import { Decision, FateTable } from '../plan/build/ai.edit.build.types';
import { capPictures, bandSize, bandTimes, pictureGeometry, placePictures, sectionOf, wordGaps } from './ai.edit.pictures.band';
import { PicturesState, assetForOf, measuredPictureOf } from './ai.edit.pictures.rounds';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`, the parsed JSON cannot tell it from `41`: only a note in the log differs by it
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

const v = read('__fixtures__/pictures-vectors.json');
const layoutOf = (items: any[]) => {
  const lay = new Layout({ eventlog: v.eventlog, words: v.words, planItems: items, captions: false });
  lay.cutPoints = v.cut_points;
  return lay;
};

describe('the top band against the sim (golden vectors)', () => {
  it('Layout.band_spacing and pictures_over_limit', () => {
    for (const c of v.band_spacing) {
      expect(Layout.bandSpacing(c.t0, c.t1, c.bands)).toEqual(c.why);
    }
    for (const c of v.pictures_over_limit) {
      expect(picturesOverLimit(c.starts)).toEqual(c.over);
    }
  });

  it('word gaps, slide sections and band times', () => {
    const lay = layoutOf(v.items0);
    const gaps = wordGaps(v.words, lay.dur);

    expect(gaps).toEqual(v.word_gaps.gaps);
    expect(lay.dur).toBe(v.word_gaps.dur);
    expect(lay.slideTs).toEqual(v.slide_ts);
    for (const c of v.section_of) {
      expect(sectionOf(lay, c.t)).toBe(c.section);
    }
    for (const c of v.band_times) {
      expect(bandTimes(c.anchor, c.want, gaps, c.limit, 300, 220)).toEqual(c.times);
    }
  });

  it('the geometry and the size of a picture on a band', () => {
    const lay = layoutOf(v.items0);
    for (const [name, geo] of Object.entries<any>(v.geometry)) {
      expect(floats(pictureGeometry(v.arts[name], v.arts[name].card))).toEqual(floats(geo));
    }
    for (const c of v.band_size) {
      const art = v.arts[c.art];
      expect(bandSize(art, pictureGeometry(art, art.card), c.bottom, lay)).toEqual(c.size);
    }
  });

  it.each(v.place_pictures as any[])('place_pictures "$name": the same bands, moves, fates and log', (sc) => {
    const items = plain(sc.items);
    const lay = layoutOf(items);
    const decisions: Decision[] = plain(sc.decisions);
    const fate: FateTable = {};
    const log: string[] = [];
    const measureOf = (d: Decision) => {
      const asset = sc.assets[d.visual as string];
      const t = sc.trims[asset.id];
      return { asset, assetId: t ? `${asset.id}-trim` : asset.id, art: t ? { ...asset.art, aspect: t.aspect, bbox: t.bbox, trimmed: true } : asset.art };
    };

    const placed = placePictures(decisions, lay, items, v.words, measureOf, log, fate, sc.overlay_starts);

    expect(floats(plain(placed.map((p) => [p.d.id, p.g])))).toEqual(floats(sc.placed));
    expect(floats(plain(decisions))).toEqual(floats(sc.after));
    expect(floats(log)).toEqual(floats(sc.log));
    expect(plain(fate)).toEqual(sc.fate);
  });

  it('a picture the phone did not measure is left out, logged', () => {
    const sc = v.place_pictures[1];
    const items = plain(sc.items);
    const fate: FateTable = {};
    const log: string[] = [];

    const placed = placePictures(plain(sc.decisions), layoutOf(items), items, v.words, () => null, log, fate, []);

    expect(placed).toEqual([]);
    expect(Object.values(fate).every((f) => f.status === 'left out' && f.why === 'the picture could not be measured')).toBe(true);
    expect(log).toHaveLength(sc.decisions.length);
  });

  it.each(v.cap_pictures as any[])('cap_pictures "$name": the same pictures kept, the same log and fate', (c) => {
    const fate: FateTable = {};
    const log: string[] = [];

    const kept = capPictures(plain(c.in), log, fate);

    expect(kept.map((d) => d.id)).toEqual(c.kept);
    expect(floats(log)).toEqual(floats(c.log));
    expect(plain(fate)).toEqual(c.fate);
  });
});

describe.each(['reference', 'newest'] as const)('the %s proof run: its picture on the band equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/pictures-${run}.json`);
  // the phone's facts as the state of the pictures keeps them: the asset the pick chose (with the art the cache had) and its trim
  const state: PicturesState = {
    phase: 'measured',
    jobs: [],
    assets: Object.fromEntries(Object.entries<any>(f.facts).map(([key, x]) => [key, x.asset])),
    failed: {},
    searches: [],
    check_items: [],
    measure_items: [],
    measures: Object.fromEntries(Object.values<any>(f.facts).map((x) => [x.asset.id, { art: x.asset.art, trim: x.trim }])),
    log: [],
  };

  it.each(['default', 'smooth_off'])('the %s build gives the sim\'s plan items, assets, placement, log and fate', (variant) => {
    const want = f.variants[variant];
    const b = new PlanBuild({
      decisions: f.decisions,
      eventlog: f.eventlog,
      words: f.words,
      cutPoints: f.cut_points,
      jumpCutPoints: f.jump_cut_points,
      options: buildOptionsOf(variant === 'smooth_off' ? { smooth_zoom: false } : {}, [...EC_DEFAULT_ON]),
    });
    b.start();
    b.settlePictures(assetForOf(state));
    b.effects();
    b.makeLayout();
    b.placePictures(measuredPictureOf(state));
    b.placeAllTexts();
    b.lateGuards();

    expect(floats(plain(b.items))).toEqual(floats(want.items));
    expect(floats(plain(b.assets))).toEqual(floats(want.assets));
    expect(floats(plain(b.placement))).toEqual(floats(want.placement));
    expect(floats(b.log)).toEqual(floats(want.log));
    expect(plain(b.fate)).toEqual(want.fate);
  });
});

// TS2-14: build-plan part 2 against the sim: the B-roll placement, the finish (sort, ids, cut structure, plan.json) and the picture-priority passes. Golden:
// both proof runs' own answers (decisions, cuts.json, broll.json, the phone's picture facts) built into plan.json equal to the run's saved plan.json (except
// `session_id`), its placement, pictures table and smooth-zoom report (`to-build/golden/print_plan.py run <name>`); and made-up input through the sim's
// `broll_blockers`, `place_broll`, `cut_structure` and `build_with_picture_priority` (`... vectors`). No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { BrollState } from '../../broll/ai.edit.broll';
import { Layout } from '../../layout/ai.edit.layout';
import { PicturesState, assetForOf, measuredPictureOf } from '../../pictures/ai.edit.pictures.rounds';
import { EC_DEFAULT_ON } from '../../registry/ai.edit.registry.constants';
import { contractEffects } from '../../registry/ai.edit.registry';
import { TimeMap } from '../ai.edit.timemap';
import { buildOptionsOf } from './ai.edit.build';
import { placeBroll } from './ai.edit.build.broll';
import { BuildCuts, cutStructure } from './ai.edit.build.finish';
import { BuiltPass, PlanSources, buildWithPicturePriority } from './ai.edit.build.priority';
import { PlanItem } from './ai.edit.build.types';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`, the parsed JSON cannot tell it from `41`: only a note in the log differs by it
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

describe.each(['reference', 'newest'] as const)('the %s proof run: its plan.json equals the sim\'s (golden)', (run) => {
  const f = read(`__fixtures__/plan-${run}.json`);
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
  const sourcesOf = (switches: { [name: string]: boolean } = {}): PlanSources => ({
    input: {
      decisions: f.decisions,
      eventlog: f.eventlog,
      words: f.words,
      cutPoints: f.cut_points,
      jumpCutPoints: f.jump_cut_points,
      options: buildOptionsOf(switches, [...EC_DEFAULT_ON]),
    },
    assetFor: assetForOf(state),
    measureOf: measuredPictureOf(state),
    broll: f.broll as BrollState,
    meta: { sessionId: f.saved.plan.session_id, level: 'heavy', contractVersion: 2 },
    cuts: { source_ms: f.cuts.source_ms, output_ms: f.cuts.output_ms, cuts: f.cuts.cuts, tm: new TimeMap(f.cuts.source_ms, f.cuts.cuts) },
  });

  it('gives the run\'s plan.json (items, assets, structure, palette, facecam track), placement, pictures table and smooth-zoom report', () => {
    const got = buildWithPicturePriority(sourcesOf());

    expect(plain(got.plan)).toEqual(f.saved.plan);
    expect(plain(got.placement)).toEqual(f.saved.placement);
    expect(plain(got.pictures)).toEqual(f.saved.pictures);
    expect(plain(got.smooth_zoom)).toEqual(f.saved.smooth_zoom);
    // the fixture's log is the sim's build-log.txt split at line ends; a title in a line holds one too, so the text is compared
    expect(floats(got.log.join('\n'))).toEqual(floats(f.saved.log.join('\n')));
  });

  it('writes the plan keys in the sim\'s order', () => {
    const got = buildWithPicturePriority(sourcesOf());

    expect(Object.keys(got.plan)).toEqual(Object.keys(f.saved.plan));
    expect(Object.keys(got.plan.structure)).toEqual(Object.keys(f.saved.plan.structure));
    expect(got.plan.items.map((i: PlanItem) => i.id)).toEqual(f.saved.plan.items.map((i: PlanItem) => i.id));
    expect(got.plan.items.map((i: PlanItem) => Object.keys(i))).toEqual(f.saved.plan.items.map((i: PlanItem) => Object.keys(i)));
  });

  it('builds once, with no smooth-zoom report, when the smooth zoom is off', () => {
    const got = buildWithPicturePriority(sourcesOf({ smooth_zoom: false }));

    expect(got.smooth_zoom).toBeNull();
    expect(got.plan.items.every((i: PlanItem) => i.params.curve !== 'smooth')).toBe(true);
    expect(got.plan.items.map((i: PlanItem, k: number) => i.id === `e${k + 1}`)).not.toContain(false);
  });

  it('puts no clip in the plan when the job has none', () => {
    const got = buildWithPicturePriority({ ...sourcesOf(), broll: null });

    expect(got.plan.items.some((i: PlanItem) => i.effect === 'b_roll')).toBe(false);
    expect(got.plan.assets.every((a) => a.kind !== 'video' || !String(a.id).startsWith('broll_'))).toBe(true);
  });

  it('does not change what it was given', () => {
    const sources = sourcesOf();
    const before = plain({ d: sources.input.decisions, b: sources.broll, c: sources.cuts.cuts });

    buildWithPicturePriority(sources);

    expect(plain({ d: sources.input.decisions, b: sources.broll, c: sources.cuts.cuts })).toEqual(before);
  });
});

describe('build-plan part 2: the rules on made-up input equal the sim (golden vectors)', () => {
  const v = read('__fixtures__/plan-vectors.json');
  const reg = contractEffects();
  const layoutOf = (items: PlanItem[]) => {
    const lay = new Layout({ eventlog: v.eventlog, words: v.words, planItems: items, captions: false });
    lay.cutPoints = v.cut_points;
    return lay;
  };

  it('the layout of the vectors is the one the sim was run on', () => {
    const lay = layoutOf(plain([{ id: '', layer: 'facecam', effect: 'f_hero', target: 'facecam', start_ms: 31500, end_ms: 34500, params: {} }]));

    expect(lay.slideTs).toEqual(v.layout.slide_ts);
    expect(lay.drawings).toEqual(v.layout.drawings);
    expect(lay.boards.map(([a, b]) => [a, b])).toEqual(v.layout.boards);
    expect(lay.dur).toBe(v.layout.dur);
  });

  it('broll_blockers: the hook, the payoff, a drawing, the board, a slide change, a face move and the gap between clips', () => {
    const base: PlanItem[] = [{ id: '', layer: 'facecam', effect: 'f_hero', target: 'facecam', start_ms: 31500, end_ms: 34500, params: {} }];
    const lay = layoutOf(base);
    const seen = new Set<string>();
    for (const c of v.broll_blockers) {
      const got = lay.brollBlockers(c.t0, c.t1, c.items ?? base, c.others);
      expect(got).toEqual(c.why);
      got.forEach((w) => seen.add(w.replace(/\d+(\.\d+)?/g, '#')));
    }
    for (const c of v.broll_blockers_default_items) {
      expect(lay.brollBlockers(c.t0, c.t1)).toEqual(c.why);
    }
    // every kind of reason is in the vectors
    for (const kind of ['a drawing is in progress', 'the board shows', 'after the slide change', 'overlaps the face move', '(the hook)', '(the payoff)', 'less than # s from the b-roll']) {
      expect([...seen].some((w) => w.includes(kind))).toBe(true);
    }
  });

  it.each(v.place_broll as any[])('place_broll "$name": the same clips, drops, fates and log', (sc) => {
    const items: PlanItem[] = plain(sc.items);
    const lay = layoutOf(items);
    const owner = new Map<PlanItem, string>();
    items.forEach((it, k) => {
      if (sc.owner[k] !== null) owner.set(it, sc.owner[k]);
    });
    const placement = plain(sc.placement);
    const fate = plain(sc.fate);
    const smoothTable = plain(sc.smooth);
    const assets: { [id: string]: unknown } = {};
    const log: string[] = [];

    placeBroll(
      { items, setAsset: (id, a) => (assets[id] = a), lay, reg, placement, owner, fate, smoothTable, words: v.words, log },
      sc.data as BrollState
    );

    expect(floats(plain(items))).toEqual(floats(sc.out_items));
    expect(plain(assets)).toEqual(sc.out_assets);
    expect(plain(placement)).toEqual(sc.out_placement);
    expect(plain(fate)).toEqual(sc.out_fate);
    expect(plain(smoothTable)).toEqual(sc.out_smooth);
    expect(floats(log)).toEqual(floats(sc.log));
  });

  it('place_broll does nothing when the job has no B-roll', () => {
    const items: PlanItem[] = [];
    const log: string[] = [];

    placeBroll({ items, setAsset: () => undefined, lay: layoutOf(items), reg, placement: {}, owner: new Map(), fate: {}, smoothTable: [], words: v.words, log }, null);

    expect(items).toEqual([]);
    expect(log).toEqual([]);
  });

  it.each(v.cut_structure as any[])('cut_structure "$label": the punch alternates and a face move resets it', (c) => {
    const cuts: BuildCuts = { source_ms: c.source_ms, output_ms: c.output_ms, cuts: c.cuts, tm: new TimeMap(c.source_ms, c.cuts) };
    const log: string[] = [];

    const got = cutStructure(cuts, plain(c.items), log);

    expect(plain(got)).toEqual(c.out);
    expect(log).toEqual(c.log);
  });

  // The scripted pass of the vectors (the sim's `fake` build_pass): a picture is placed by the reference when listed; by a smooth build when every zoom listed in
  // `needs` has at least that shrink level (a zoom is at its minimum at level 1, gone at level 2).
  it.each(v.priority as any[])('picture priority "$name": the same builds, shrinks, notes and report', (sc) => {
    const calls: Array<{ smooth: boolean; shrink: unknown }> = [];
    const pass = (_sources: PlanSources, smooth: boolean, shrink: { [id: string]: { level: number } }): BuiltPass => {
      calls.push({ smooth, shrink: plain(shrink) });
      const pictures = Object.keys(sc.pictures).map((id) => {
        const ok = smooth
          ? sc.reference_placed.includes(id) && (sc.needs[id] ?? []).every(([z, lv]: [string, number]) => (shrink[z]?.level ?? 0) >= lv)
          : sc.reference_placed.includes(id);
        return { id, picture: id, anchor_s: 0, status: ok ? 'placed' : 'left out', ...(ok ? {} : { why: 'no room' }) };
      });
      const smoothTable = sc.table.map((z: any) => {
        const level = shrink[z.id]?.level ?? 0;
        return { ...z, ms: level === 2 ? null : level === 1 ? z.min_ms : z.ms };
      });
      return { plan: {} as any, placement: {}, pictures, smoothTable, log: ['a build log line'] };
    };
    const sources = {
      input: {
        decisions: {
          palette: [],
          color_names: {},
          items: Object.entries<any>(sc.pictures).map(([id, p]) => ({ id, kind: 'icon', effect_id: 'icon', start: p.start, end: p.end, visual: p.visual })),
        },
        options: buildOptionsOf({}, [...EC_DEFAULT_ON]),
      },
    } as unknown as PlanSources;

    const got = buildWithPicturePriority(sources, pass);

    expect(calls).toEqual(sc.calls);
    expect(plain(got.smooth_zoom)).toEqual(sc.final_smooth_zoom);
    expect(got.log).toEqual(sc.log);
  });
});

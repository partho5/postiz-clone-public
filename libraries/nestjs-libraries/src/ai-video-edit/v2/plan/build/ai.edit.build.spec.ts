// TS2-12: build-plan part 1 against the sim. Golden: the two proof runs' own decisions (variation answer) run through the sim's `build-plan.py:main` up to the
// B-roll placement, with no picture reaching the screen (pictures are TS2-13) and no B-roll (TS2-14); the printed state (plan items, placement, owners, log,
// fate, smooth-zoom table, first-second notes) is what `PlanBuild` gives at the same point (`scripts/golden/print_build.py run <name>` / `vectors`). No
// network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Layout } from '../../layout/ai.edit.layout';
import { EC_DEFAULT_ON } from '../../registry/ai.edit.registry.constants';
import { contractEffects } from '../../registry/ai.edit.registry';
import { PlanBuild, buildOptionsOf } from './ai.edit.build';
import { clearEntrances, enforce, entranceOnCut, firstSecondGuard } from './ai.edit.build.guards';
import { placeTexts } from './ai.edit.build.texts';
import { varyAlternating, varyPace, varyZoomBlurs } from './ai.edit.build.variations';
import { PlanItem } from './ai.edit.build.types';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
// the sim prints a float with no fraction as `41.0`, the parsed JSON cannot tell it from `41`: only a note in the log differs by it
const floats = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(\d)\.0\b/g, '$1'));

const switchesOf = (variant: string) =>
  variant === 'smooth_off'
    ? { smooth_zoom: false }
    : variant === 'plain'
      ? { effect_variations: false, nonlinear_pace: false, first_second_guard: false }
      : {};

describe.each(['reference', 'newest'] as const)('build-plan part 1: the %s proof run equals the sim (golden)', (run) => {
  const f = read(`__fixtures__/build-${run}.json`);

  it.each(['default', 'smooth_off', 'shrunk', 'plain'])('the %s build gives the sim\'s plan items, placement and log', (variant) => {
    const want = f.variants[variant];
    const options = buildOptionsOf(switchesOf(variant), [...EC_DEFAULT_ON], variant === 'shrunk' ? f.shrink : {});
    const b = new PlanBuild({
      decisions: f.decisions,
      eventlog: f.eventlog,
      words: f.words,
      cutPoints: f.cut_points,
      jumpCutPoints: f.jump_cut_points,
      options,
    });
    b.start();
    b.settlePictures(() => false); // no picture has an asset (TS2-13)
    b.effects();
    b.makeLayout();
    b.placed = [];
    b.placeAllTexts();
    b.lateGuards();
    expect(floats(plain(b.items))).toEqual(floats(want.items));
    expect(floats(plain(b.placement))).toEqual(floats(want.placement));
    expect(b.items.map((it) => b.owner.get(it) ?? null)).toEqual(want.owner);
    expect(floats(b.log)).toEqual(floats(want.log));
    expect(plain(b.fate)).toEqual(want.fate);
    expect(plain(b.smoothTable)).toEqual(want.smooth_table);
    expect(b.firstNotes.map(([it, text]) => [it ? b.items.indexOf(it) : null, text])).toEqual(want.first_notes);
    expect(plain(b.assets)).toEqual(want.assets);
  });

  it('does not change the decisions it was given (a build works on a copy)', () => {
    const before = plain(f.decisions);
    const b = new PlanBuild({
      decisions: f.decisions,
      eventlog: f.eventlog,
      words: f.words,
      cutPoints: f.cut_points,
      jumpCutPoints: f.jump_cut_points,
      options: buildOptionsOf({}, [...EC_DEFAULT_ON]),
    });
    b.start();
    b.settlePictures(() => false);
    b.effects();
    expect(f.decisions).toEqual(before);
  });
});

describe('build-plan part 1: the rules on made-up input equal the sim (golden vectors)', () => {
  const v = read('__fixtures__/build-vectors.json');
  const run = read('__fixtures__/build-reference.json');
  const reg = contractEffects();
  const durS = run.eventlog.video.duration_ms / 1000;
  const first = new PlanBuild({
    decisions: run.decisions,
    eventlog: run.eventlog,
    words: run.words,
    cutPoints: run.cut_points,
    jumpCutPoints: run.jump_cut_points,
    options: buildOptionsOf({}, [...EC_DEFAULT_ON]),
  });
  const acts = first.acts;
  const layoutOf = (items: PlanItem[]) => () => new Layout({ eventlog: run.eventlog, words: run.words, planItems: items, captions: false });

  it.each([0, 1])('enforce case %s', (n) => {
    const c = v.enforce[n];
    const items = plain(c.in);
    const log: string[] = [];
    const fate = {};
    const kept = enforce(items, reg, log, durS, acts, c.ec_on, v.jump_cut_points, fate);
    expect(floats(plain(items))).toEqual(floats(c.out_items));
    expect(kept.map((k) => k.id)).toEqual(c.kept);
    expect(floats(log)).toEqual(floats(c.log));
    expect(fate).toEqual(c.fate);
  });

  it('clear_entrances moves an entrance off a cut or leaves it out', () => {
    const c = v.clear_entrances;
    const items = plain(c.in);
    const log: string[] = [];
    const fate = {};
    clearEntrances(items, run.words, v.jump_cut_points, log, fate);
    expect(floats(plain(items))).toEqual(floats(c.out));
    expect(floats(log)).toEqual(floats(c.log));
    expect(fate).toEqual(c.fate);
  });

  it.each([0, 1])('place_texts case %s (rule A)', (n) => {
    const c = v.place_texts[n];
    const texts = plain(c.in);
    const log: string[] = [];
    const out = placeTexts(texts, plain(c.pictures), c.text_max, log, durS, acts);
    expect(floats(plain(out))).toEqual(floats(c.out));
    expect(floats(plain(texts))).toEqual(floats(c.all));
    expect(floats(log)).toEqual(floats(c.log));
  });

  it.each([0, 1])('smooth_length case %s', (n) => {
    const c = v.smooth_length[n];
    const b = new PlanBuild({
      decisions: run.decisions,
      eventlog: run.eventlog,
      words: run.words,
      cutPoints: [],
      jumpCutPoints: [],
      options: buildOptionsOf({}, [...EC_DEFAULT_ON], c.shrink),
    });
    b.effectsOnly = plain(c.in);
    const res = b.effectsOnly.map((e) => {
      const span = reg.get(e.effect_id)?.smooth_duration_ms;
      return span ? b.smoothLength(e, span) : 'no span';
    });
    expect(res).toEqual(c.out);
    expect(floats(b.log)).toEqual(floats(c.log));
    expect(plain(b.smoothTable)).toEqual(c.table);
  });

  it.each([0, 1, 2])('first_second_guard case %s', (n) => {
    const c = v.first_second_guard[n];
    const items = plain(c.in);
    const notes: Array<[PlanItem | null, string]> = [];
    firstSecondGuard(items, reg, notes, c.cut_points ?? v.jump_cut_points, c.switch);
    expect(plain(items)).toEqual(c.out);
    expect(notes.map(([it, text]) => [it ? items.indexOf(it) : null, text])).toEqual(c.notes);
  });

  it('entrance_on_cut drops a text or picture that still enters on a cut and its placement entry', () => {
    const c = v.entrance_on_cut;
    const items = plain(c.in);
    const placement = plain(c.placement);
    const log: string[] = [];
    expect(items.map((i: PlanItem) => entranceOnCut(i, placement, log, v.jump_cut_points))).toEqual(c.flags);
    expect(placement).toEqual(c.placement_after);
    expect(floats(log)).toEqual(floats(c.log));
  });

  it.each([0, 1])('code variations case %s (section 13a: zoom blur, light leak, pace)', (n) => {
    const c = v.variations[n];
    const items = plain(c.in);
    const log: string[] = [];
    varyZoomBlurs(items, log, c.switch);
    varyAlternating(items, log, c.switch, layoutOf(items));
    varyPace(items, reg, log, c.duration_ms, c.switch);
    expect(plain(items)).toEqual(c.out);
    expect(floats(log)).toEqual(floats(c.log));
  });

  it('reframe_cutoffs and reframe_side on the real layout (the face and the titles must stay in the crop)', () => {
    const cases = v.reframe_cutoffs;
    expect(cases.some((c: { cutoffs: unknown[] }) => c.cutoffs.length > 0)).toBe(true);
    for (const c of cases) {
      const lay = layoutOf([c.item])();
      expect(plain(lay.reframeCutoffs(c.item))).toEqual(c.cutoffs);
      expect(plain(lay.reframeSide(c.item, [0.4, 0.6], 0.4))).toEqual(c.side);
      expect(plain(lay.reframeSide(c.item, [0.4, 0.6], 0.6))).toEqual(c.side_rev);
    }
  });

  it('v_reframe alternates its side through a real layout', () => {
    const c = v.reframe;
    const items = plain(c.in);
    const log: string[] = [];
    varyAlternating(items, log, true, layoutOf(items));
    expect(plain(items)).toEqual(c.out);
    expect(floats(log)).toEqual(floats(c.log));
  });

  // sim: build-plan.py:selftest_reframe_side: item a takes its side (0.40), b prefers 0.60 and it fails so 0.40 is forced (logged), c cuts on both sides and
  // is dropped (logged, no advance), d then prefers the other side of the last used one (0.60).
  it('v_reframe forces a side that cuts nothing and drops an item that cuts on both sides', () => {
    const fail: { [id: string]: number[] } = { b: [0.6], c: [0.4, 0.6] };
    const stub = {
      reframeSide: (item: PlanItem, values: number[], preferred: number) => {
        for (const x of [preferred, ...values.filter((y) => y !== preferred)]) {
          if (!(fail[item.id] ?? []).includes(x)) return [x, null];
        }
        return [null, [['title', 'left', 0.1, item.start_ms]]];
      },
    };
    const items = ['a', 'b', 'c', 'd'].map((id, k) => ({ id, effect: 'v_reframe', layer: 'video', target: 'full_frame', start_ms: 1000 * k, end_ms: 1000 * k + 500, params: {} as { [name: string]: unknown } }));
    const log: string[] = [];
    varyAlternating(items, log, true, () => stub as unknown as Layout);
    expect(items.map((i) => [i.id, i.params.center_x])).toEqual([
      ['a', 0.4],
      ['b', 0.4],
      ['d', 0.6],
    ]);
    expect(log.some((x) => x.includes('0.6 would cut the title or face, took 0.4'))).toBe(true);
    expect(log.some((x) => x.includes('v_reframe: title or face would be cut'))).toBe(true);
  });

  it('never repeats a variation twice in a row (the same effect, one video); the zoom blur has none (FZ1)', () => {
    const items = plain(v.variations[0].out).filter((i: PlanItem) => i.effect === 'tr_zoom_blur' || i.effect === 'l_light_leak');
    const sides = items
      .filter((i: PlanItem) => i.effect === 'l_light_leak')
      .sort((a: PlanItem, b: PlanItem) => a.start_ms - b.start_ms)
      .map((i: PlanItem) => i.params.edge);
    sides.slice(1).forEach((s: unknown, k: number) => expect(s).not.toBe(sides[k]));
    for (const zb of items.filter((i: PlanItem) => i.effect === 'tr_zoom_blur')) expect(zb.params.arrive_from).toBeUndefined();
  });

  it('clamps calm f_step_aside (no drawing in progress) to 3 s in enforce', () => {
    const reg = contractEffects();
    const log: string[] = [];
    const items: any[] = [
      { id: 'f1', kind: 'effect', effect_id: 'f_step_aside', start: 5.0, end: 10.0, reason: 'calm step' },
    ];
    const kept = enforce(items, reg, log, 60.0, [], ['f_step_aside'], [], {});
    expect(kept).toHaveLength(1);
    expect(kept[0].end - kept[0].start).toBeCloseTo(3.0, 3);
    expect(log.some((l) => l.includes('shortened to 8'))).toBe(true);
  });

  it('drops v_reframe when effect_variations is off and default crop cuts face or title', () => {
    const stub = { reframeCutoffs: () => [['face', 'left', 0.1, 1000]] };
    const items: any[] = [
      { id: 'r1', effect: 'v_reframe', layer: 'video', target: 'full_frame', start_ms: 1000, end_ms: 3000, params: { center_x: 0.6 } },
    ];
    const log: string[] = [];
    varyAlternating(items, log, false, () => stub as unknown as Layout);
    expect(items).toHaveLength(0);
    expect(log.some((l) => l.includes('default crop would cut title or face'))).toBe(true);
  });

  it('lateGuards drops a rule_a_after text whose picture was removed by entranceOnCut', () => {
    const build = new PlanBuild({
      decisions: { palette: ['#FF3B30'], color_names: { '#FF3B30': 'red' }, items: [] },
      eventlog: { video: { width: 1080, height: 2400, duration_ms: 20000 }, activity_map: [], facecam_track: [], chapters: [] },
      words: [],
      cutPoints: [],
      jumpCutPoints: [1000],
      options: buildOptionsOf(undefined, ['i_scale_pop', 'x_pop']),
    });
    build.items.push(
      { id: '', layer: 'icon', effect: 'i_scale_pop', target: 'overlay', start_ms: 1050, end_ms: 2500, params: {}, reason: 'pic' },
      { id: '', layer: 'text', effect: 'x_pop', target: 'overlay', start_ms: 2700, end_ms: 4000, params: {}, reason: 'txt' }
    );
    build.placement.p1 = { kind: 'icon', start: 1.05, end: 2.5 };
    build.placement.t1 = { kind: 'text', start: 2.7, end: 4.0, rule_a_after: 'p1' };
    build.lateGuards();
    expect(build.items.filter((i) => i.effect === 'i_scale_pop')).toHaveLength(0);
    expect(build.items.filter((i) => i.effect === 'x_pop')).toHaveLength(0);
    expect(build.placement.p1).toBeUndefined();
    expect(build.placement.t1).toBeUndefined();
  });
});

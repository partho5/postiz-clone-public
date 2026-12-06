// TSD-04: the candidates log of the plan build (guards, texts, layout, code variations, B-roll, picture priority). It only writes down: both proof runs
// build the same plan.json, placement, pictures table, smooth-zoom report and log with and without a log, and the sim's vectors give the same results; every
// point gives its rows with their reason codes (on the runs, the vectors or a made-up case). No network, no model call.
import { readFileSync } from 'fs';
import { join } from 'path';
import { BrollState } from '../../broll/ai.edit.broll';
import { Layout } from '../../layout/ai.edit.layout';
import { PicturesState, assetForOf, measuredPictureOf } from '../../pictures/ai.edit.pictures.rounds';
import { EC_DEFAULT_ON } from '../../registry/ai.edit.registry.constants';
import { contractEffects } from '../../registry/ai.edit.registry';
import { CandidatesLog, CandidatesRow } from '../../trace/ai.edit.candidates';
import { TimeMap } from '../ai.edit.timemap';
import { PlanBuild, buildOptionsOf } from './ai.edit.build';
import { placeBroll } from './ai.edit.build.broll';
import { clearEntrances, enforce, entranceOnCut, firstSecondGuard } from './ai.edit.build.guards';
import { BuiltPass, PlanSources, buildWithPicturePriority } from './ai.edit.build.priority';
import { placeTexts } from './ai.edit.build.texts';
import { PlanItem } from './ai.edit.build.types';
import { varyAlternating, varyPace, varyZoomBlurs } from './ai.edit.build.variations';

const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const points = (rows: CandidatesRow[]) => [...new Set(rows.map((r) => r.point))];
const of = (rows: CandidatesRow[], point: string) => rows.filter((r) => r.point === point);

// every point the build writes (TSD-04)
const BUILD_POINTS = [
  'build_options',
  'guard_entrance',
  'guard_enforce',
  'guard_length',
  'guard_no_asset',
  'build_effect',
  'build_smooth_zoom',
  'layout_face_move',
  'layout_pictures_over_limit',
  'text_anchor',
  'text_place',
  'text_zone',
  'layout_text_place',
  'guard_entrance_on_cut',
  'guard_first_second',
  'vary_zoom_blur',
  'vary_alternating',
  'vary_pace',
  'broll_place',
  'priority_pass',
];

describe.each(['reference', 'newest'] as const)('build candidates: the %s proof run builds the same plan with and without a log (TSD-04)', (run) => {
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
  const sourcesOf = (switches: { [name: string]: boolean } = {}, log?: CandidatesLog): PlanSources => ({
    input: {
      decisions: f.decisions,
      eventlog: f.eventlog,
      words: f.words,
      cutPoints: f.cut_points,
      jumpCutPoints: f.jump_cut_points,
      options: buildOptionsOf(switches, [...EC_DEFAULT_ON], {}, log),
    },
    assetFor: assetForOf(state),
    measureOf: measuredPictureOf(state),
    broll: f.broll as BrollState,
    meta: { sessionId: f.saved.plan.session_id, level: 'heavy', contractVersion: 2 },
    cuts: { source_ms: f.cuts.source_ms, output_ms: f.cuts.output_ms, cuts: f.cuts.cuts, tm: new TimeMap(f.cuts.source_ms, f.cuts.cuts) },
  });

  it.each<{ [name: string]: boolean }>([{}, { smooth_zoom: false }, { effect_variations: false, nonlinear_pace: false, first_second_guard: false }])('switches %j: the same plan, placement, pictures, report and log', (switches) => {
    const log = new CandidatesLog();
    const withLog = plain(buildWithPicturePriority(sourcesOf(switches, log), undefined, log));
    const bare = plain(buildWithPicturePriority(sourcesOf(switches)));

    expect(withLog).toEqual(bare);
    expect(log.rows.length).toBeGreaterThan(0);
    for (const p of points(log.rows)) {
      expect(BUILD_POINTS).toContain(p);
    }
  });

  it('gives the saved plan.json with a log, and the rows of the kept build: one per text, one zone per placed text, the switches once', () => {
    const log = new CandidatesLog();
    const got = buildWithPicturePriority(sourcesOf({}, log), undefined, log);

    expect(plain(got.plan)).toEqual(f.saved.plan);
    expect(plain(got.placement)).toEqual(f.saved.placement);
    expect(of(log.rows, 'build_options')).toHaveLength(1);
    const texts = f.decisions.items.filter((d: { kind: string }) => d.kind === 'text');
    // the guards may leave a text out before the texts are placed (guard_entrance with no clear word)
    const leftOut = of(log.rows, 'guard_entrance').filter((r) => r.subject.kind === 'text' && r.picked === null).length;
    expect(of(log.rows, 'text_place')).toHaveLength(texts.length - leftOut);
    const kept = of(log.rows, 'text_place').filter((r) => r.picked !== null);
    expect(of(log.rows, 'text_zone')).toHaveLength(kept.length);
    expect(of(log.rows, 'text_zone').map((r) => r.subject.id)).toEqual(kept.map((r) => r.subject.id));
    // the smooth zoom is on: one priority_pass row per smooth build, the last one keeps the plan
    expect(of(log.rows, 'priority_pass').length).toBeGreaterThan(0);
    expect(of(log.rows, 'priority_pass').slice(-1)[0].picked).toBeNull();
  });

  it('writes the rows of one build only (the reference and the passes thrown away write none)', () => {
    const log = new CandidatesLog();
    buildWithPicturePriority(sourcesOf({}, log), undefined, log);
    const once = new CandidatesLog();
    buildWithPicturePriority(sourcesOf({ smooth_zoom: false }, once), undefined, once);

    expect(of(log.rows, 'text_place').length).toBe(of(once.rows, 'text_place').length);
  });
});

describe('build candidates: the sim\'s vectors give the same results with a log, and every point its rows (TSD-04)', () => {
  const v = read('__fixtures__/build-vectors.json');
  const run = read('__fixtures__/build-reference.json');
  const reg = contractEffects();
  const durS = run.eventlog.video.duration_ms / 1000;
  const newBuild = (log?: CandidatesLog, shrink = {}, switches = {}) =>
    new PlanBuild(
      {
        decisions: run.decisions,
        eventlog: run.eventlog,
        words: run.words,
        cutPoints: run.cut_points,
        jumpCutPoints: run.jump_cut_points,
        options: buildOptionsOf(switches, [...EC_DEFAULT_ON], shrink),
      },
      log
    );
  const acts = newBuild().acts;
  const layoutOf = (items: PlanItem[]) => () => new Layout({ eventlog: run.eventlog, words: run.words, planItems: items, captions: false });

  it.each([0, 1])('guard_enforce: enforce case %s, one row per log line, the same result', (n) => {
    const c = v.enforce[n];
    const run1 = (log?: CandidatesLog) => {
      const items = plain(c.in);
      const lines: string[] = [];
      const fate = {};
      const kept = enforce(items, reg, lines, durS, acts, c.ec_on, v.jump_cut_points, fate, log);
      return plain({ items, kept, lines, fate });
    };
    const log = new CandidatesLog();

    expect(run1(log)).toEqual(run1());
    expect(of(log.rows, 'guard_enforce').map((r) => r.note)).toEqual(run1().lines);
    expect(log.rows.every((r) => typeof r.candidates[0].reason === 'string')).toBe(true);
  });

  it('guard_enforce: every reason code on made-up decisions', () => {
    const d = (id: string, effect_id: string, start: number, end: number, extra: object = {}) => ({ id, kind: effect_id === 'icon' ? 'icon' : 'effect', effect_id, start, end, ...extra });
    const items = [
      d('e1', 'nope', 2, 3),
      d('e2', 'tr_whip', 2, 2.2),
      d('e3', 'f_step_aside', 4, 5),
      d('e4', 'f_hero', 9.9, 12, { model_start: 20, model_end: 22 }),
      d('e5', 'f_roll', 30.1, 31),
      d('e6', 'icon', 40, 41.4, { visual: 'v' }),
      d('e7', 'icon', 42, 43.4, { visual: 'v' }),
      d('e8', 'icon', 70, 71.4, { visual: 'v' }),
      d('e9', 'v_push_in', -1, 1),
      d('e10', 'v_push_in', 99, 101),
      d('e11', 'v_spotlight', 50, 51),
      d('e12', 'icon', 80, 81.4, { visual: 'v' }),
      d('e13', 'icon', 86, 87.4, { visual: 'v' }),
      d('e14', 'icon', 92, 93.4, { visual: 'v' }),
      d('e15', 'icon', 97, 98.4, { visual: 'v' }),
    ];
    const ecOn = ['tr_whip', 'f_step_aside', 'f_hero', 'f_roll', 'v_push_in', 'v_spotlight'].filter((x) => x !== 'tr_whip');
    const myActs: Array<[number, number, string]> = [
      [4.5, 6, 'drawing'],
      [42.5, 43, 'drawing'],
      [50, 53, 'drawing'],
    ];
    const go = (log?: CandidatesLog) => {
      const copy = plain(items);
      const fate = {};
      const lines: string[] = [];
      return plain({ kept: enforce(copy, reg, lines, 100, myActs, ecOn, [10000, 30000], fate, log), copy, lines, fate });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(new Set(log.rows.map((r) => r.candidates[0].reason))).toEqual(
      new Set([
        'not_in_registry',
        'switch_off',
        'stretched_to_activity',
        'model_time_kept',
        'face_move_near_cut',
        'picture_on_activity',
        'picture_cooldown',
        'picture_over_count',
        'starts_before_video',
        'past_video_end',
        'spotlight_extended',
      ])
    );
  });

  it('guard_entrance: clear_entrances, one row per decision moved or left out, the same result', () => {
    const c = v.clear_entrances;
    const go = (log?: CandidatesLog) => {
      const items = plain(c.in);
      const lines: string[] = [];
      const fate = {};
      clearEntrances(items, run.words, v.jump_cut_points, lines, fate, log);
      return plain({ items, lines, fate });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'guard_entrance')).toHaveLength(go().lines.length);
    for (const r of log.rows) {
      const taken = r.candidates.filter((x) => x.ok);
      expect(taken.length).toBe(r.picked === null ? 0 : 1);
      if (r.picked !== null) {
        // the nearest clear word: no clear word is nearer
        expect(r.candidates.filter((x) => x.reason === 'farther').every((x) => (x.score as number) >= (taken[0].score as number))).toBe(true);
      }
    }
  });

  it.each([0, 1])('text_place: place_texts case %s, one row per text, the dropped ones with their reason', (n) => {
    const c = v.place_texts[n];
    const go = (log?: CandidatesLog) => {
      const texts = plain(c.in);
      const lines: string[] = [];
      const out = placeTexts(texts, plain(c.pictures), c.text_max, lines, durS, acts, log);
      return plain({ out, texts, lines });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'text_place')).toHaveLength(c.in.length);
    expect(log.rows.filter((r) => r.picked === null)).toHaveLength(c.in.length - c.out.length);
    for (const r of log.rows.filter((x) => x.picked === null)) {
      expect(r.candidates.slice(-1)[0].ok).toBe(false);
    }
  });

  it('text_place: every reason code on made-up texts', () => {
    const t = (id: string, start: number, end: number) => ({ id, kind: 'text', effect_id: 'x_pop', start, end, text: id });
    const pic = (id: string, start: number, end: number) => ({ id, kind: 'icon', effect_id: 'icon', start, end });
    const myActs: Array<[number, number, string]> = [
      [10, 12, 'drawing'],
      [24, 26, 'drawing'],
    ];
    const texts = [
      t('t1', 6, 10.5), // ends before the drawing at 10
      t('t2', 10.5, 12), // on the drawing
      t('t3', 16, 19), // ends before p1
      t('t6', 21, 23), // after p2 it would meet the drawing at 24
      t('t4', 30, 32),
      t('t5', 30.5, 32), // overlaps t4
      t('t10', 35, 36.5), // moved after p6
      t('t7', 41, 43), // after p3 it would meet p4
      t('t8', 48, 49.6), // after p5 it would run past the end
      t('t9', 59, 61), // runs past the end
    ];
    const pictures = [pic('p1', 18, 19), pic('p2', 22, 23.5), pic('p6', 34.5, 36), pic('p3', 40.5, 44), pic('p4', 44.5, 46), pic('p5', 49, 59)];
    const log = new CandidatesLog();
    const kept = placeTexts(plain(texts), pictures, 4, [], 60, myActs, log);
    const reasons = log.rows.flatMap((r) => r.candidates.map((x) => x.reason)).filter((x) => x);

    expect(plain(kept)).toEqual(plain(placeTexts(plain(texts), pictures, 4, [], 60, myActs)));
    expect(kept.map((x) => x.id)).toEqual(['t1', 't3', 't4', 't10']);
    for (const code of [
      'ends_before_activity',
      'on_activity',
      'ends_before_picture',
      'moved_after_picture',
      'after_picture_hits_activity',
      'after_picture_hits_picture',
      'after_picture_hits_end',
      'overlaps_text',
      'past_video_end',
    ]) {
      expect(reasons).toContain(code);
    }
  });

  it.each([0, 1])('build_smooth_zoom: smooth_length case %s, one row per log line, the same lengths', (n) => {
    const c = v.smooth_length[n];
    const go = (log?: CandidatesLog) => {
      const b = new PlanBuild(
        { decisions: run.decisions, eventlog: run.eventlog, words: run.words, cutPoints: [], jumpCutPoints: [], options: buildOptionsOf({}, [...EC_DEFAULT_ON], c.shrink) },
        log
      );
      b.effectsOnly = plain(c.in);
      const res = b.effectsOnly.map((e) => {
        const span = reg.get(e.effect_id)?.smooth_duration_ms;
        return span ? b.smoothLength(e, span) : 'no span';
      });
      return plain({ res, log: b.log, table: b.smoothTable });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'build_smooth_zoom')).toHaveLength(go().log.length);
  });

  it.each([0, 1, 2])('guard_first_second: case %s, one row per note', (n) => {
    const c = v.first_second_guard[n];
    const go = (log?: CandidatesLog) => {
      const items = plain(c.in);
      const notes: Array<[PlanItem | null, string]> = [];
      firstSecondGuard(items, reg, notes, c.cut_points ?? v.jump_cut_points, c.switch, log);
      return plain({ items, notes: notes.map(([it, text]) => [it ? items.indexOf(it) : null, text]) });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'guard_first_second')).toHaveLength(go().notes.length);
  });

  it('guard_first_second: moved, shorter_than_min and face_move_near_cut on made-up items', () => {
    const it0 = (effect: string, layer: string, start_ms: number, end_ms: number): PlanItem => ({ id: '', layer, effect, target: 'full_frame', start_ms, end_ms, params: {} });
    const items = [it0('v_push_in', 'video', 200, 3000), it0('tr_whip', 'transition', 900, 1100), it0('f_hero', 'facecam', 500, 3000)];
    const log = new CandidatesLog();
    firstSecondGuard(items, reg, [], [1100], true, log);

    expect(log.rows.map((r) => r.candidates[0].reason)).toEqual(['moved_to_first_free', 'shorter_than_min', 'face_move_near_cut']);
  });

  it('guard_entrance_on_cut: one row per item left out', () => {
    const c = v.entrance_on_cut;
    const items = plain(c.in);
    const placement = plain(c.placement);
    const log = new CandidatesLog();

    expect(items.map((i: PlanItem) => entranceOnCut(i, placement, [], v.jump_cut_points, log))).toEqual(c.flags);
    expect(placement).toEqual(c.placement_after);
    expect(of(log.rows, 'guard_entrance_on_cut')).toHaveLength(c.flags.filter((x: boolean) => x).length);
    expect(log.rows.every((r) => r.candidates[0].reason === 'entrance_near_cut')).toBe(true);
  });

  it.each([0, 1])('vary_*: code variations case %s, the same items and log, a row per item changed', (n) => {
    const c = v.variations[n];
    const go = (log?: CandidatesLog) => {
      const items = plain(c.in);
      const lines: string[] = [];
      varyZoomBlurs(items, lines, c.switch, log);
      varyAlternating(items, lines, c.switch, layoutOf(items), log);
      varyPace(items, reg, lines, c.duration_ms, c.switch, log);
      return plain({ items, lines });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    const inItems = c.in as PlanItem[];
    expect(of(log.rows, 'vary_zoom_blur')).toHaveLength(inItems.filter((i) => i.effect === 'tr_zoom_blur').length);
    expect(of(log.rows, 'vary_alternating')).toHaveLength(inItems.filter((i) => i.effect === 'v_reframe' || i.effect === 'l_light_leak').length);
    expect(of(log.rows, 'vary_pace')).toHaveLength(go().lines.filter((x: string) => x.startsWith('pace variation:')).length);
  });

  it('vary_alternating: a side refused and an item cut on both sides', () => {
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
    const log = new CandidatesLog();
    varyAlternating(items, [], true, () => stub as unknown as Layout, log);

    expect(log.rows.map((r) => [r.subject.start_ms, r.picked])).toEqual([
      [0, '0.4'],
      [1000, '0.4'],
      [2000, null],
      [3000, '0.6'],
    ]);
    expect(log.rows[1].candidates).toContainEqual(expect.objectContaining({ id: '0.6', ok: false, reason: 'cuts_title_or_face' }));
    expect(log.rows[2].candidates.every((x) => x.reason === 'cuts_title_or_face')).toBe(true);
  });

  it('build_options, guard_length, guard_no_asset and build_effect on a made-up build', () => {
    const log = new CandidatesLog();
    buildOptionsOf({ smooth_zoom: false }, [...EC_DEFAULT_ON], {}, log);
    expect(log.rows[0].point).toBe('build_options');
    expect(log.rows[0].candidates.find((x) => x.id === 'smooth_zoom')).toMatchObject({ ok: false, reason: 'switched_off' });
    expect(log.rows[0].candidates.find((x) => x.id === 'nonlinear_pace')).toMatchObject({ ok: true });

    const b = newBuild(log);
    b.start();
    b.others = [...b.others, { id: 'p9', kind: 'icon', effect_id: 'icon', start: 5, end: 6.4, visual: 'v' }];
    b.settlePictures(() => false);
    expect(of(log.rows, 'guard_no_asset').map((r) => r.subject.id)).toContain('p9');

    b.effectsOnly = [
      { id: 'x1', kind: 'effect', effect_id: 'nope', start: 1, end: 2 },
      { id: 'x2', kind: 'effect', effect_id: 'v_spotlight', start: 100000, end: 100001 },
    ];
    b.effects();
    expect(of(log.rows, 'build_effect').map((r) => [r.subject.id, r.candidates[0].reason])).toEqual([
      ['x1', 'not_in_registry'],
      ['x2', 'spotlight_no_stroke'],
    ]);

    b.add('tr_whip', 5, 6, null, null, null);
    expect(of(log.rows, 'guard_length').slice(-1)[0]).toMatchObject({ point: 'guard_length', subject: { effect_id: 'tr_whip', on: 'plan item' } });
    expect(of(log.rows, 'guard_length').slice(-1)[0].candidates[0].reason).toBe('longer_than_max');
  });

  it('the part-1 build of the reference run gives the same state with and without a log', () => {
    const go = (log?: CandidatesLog) => {
      const b = newBuild(log);
      b.start();
      b.settlePictures(() => false);
      b.effects();
      b.makeLayout();
      b.placed = [];
      b.placeAllTexts();
      b.lateGuards();
      return plain({ items: b.items, placement: b.placement, log: b.log, fate: b.fate, smooth: b.smoothTable, first: b.firstNotes.map(([, t]) => t), texts: b.texts });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'text_zone')).toHaveLength(go().texts.length);
  });
});

describe('build candidates: B-roll and picture priority (TSD-04)', () => {
  const v = read('__fixtures__/plan-vectors.json');
  const reg = contractEffects();
  const layoutOf = (items: PlanItem[]) => {
    const lay = new Layout({ eventlog: v.eventlog, words: v.words, planItems: items, captions: false });
    lay.cutPoints = v.cut_points;
    return lay;
  };

  it.each(v.place_broll as any[])('broll_place "$name": the same clips, drops and log with a log, one row per choice', (sc) => {
    const go = (log?: CandidatesLog) => {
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
      const lines: string[] = [];
      placeBroll({ items, setAsset: (id, a) => (assets[id] = a), lay, reg, placement, owner, fate, smoothTable, words: v.words, log: lines }, sc.data as BrollState, log);
      return plain({ items, assets, placement, fate, smoothTable, lines });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(of(log.rows, 'broll_place')).toHaveLength(sc.data.choices.length);
    const dropped = log.rows.flatMap((r) => r.candidates.filter((x) => x.reason === 'dropped_for_broll' || x.reason === 'followed_dropped_picture'));
    expect(dropped).toHaveLength(go().lines.filter((x: string) => / s: dropped /.test(x)).length);
    for (const r of log.rows.filter((x) => x.picked === null)) {
      expect(['no_clip', 'anchor_not_found', 'clip_too_short', 'blocked']).toContain(r.candidates[0].reason);
    }
  });

  it.each(v.priority as any[])('priority_pass "$name": the same builds and report with a log, one row per smooth build', (sc) => {
    const go = (log?: CandidatesLog) => {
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
      const got = buildWithPicturePriority(sources, pass, log);
      return plain({ calls, smooth_zoom: got.smooth_zoom, log: got.log });
    };
    const log = new CandidatesLog();

    expect(go(log)).toEqual(go());
    expect(go().calls).toEqual(sc.calls);
    const smoothCalls = sc.calls.filter((c: { smooth: boolean }) => c.smooth).length;
    expect(of(log.rows, 'priority_pass')).toHaveLength(smoothCalls);
    for (const r of of(log.rows, 'priority_pass').filter((x) => x.picked !== null)) {
      expect(r.candidates.filter((x) => x.ok)).toHaveLength(1);
      expect(r.candidates.some((x) => x.reason === 'lost_to_zoom')).toBe(true);
    }
  });
});

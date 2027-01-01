import { contractEffects } from '../../registry/ai.edit.registry';
import { EC_DEFAULT_ON } from '../../registry/ai.edit.registry.constants';
import { TimeMap } from '../ai.edit.timemap';
import { BuildInput, PlanBuild, buildOptionsOf } from './ai.edit.build';
import {
  HTML_ANIM_DROP_WHY,
  HtmlAnimationContext,
  PlacedHtmlAnimation,
  placeFallbackForMissingHtmlAnimations,
  placeHtmlAnimations,
} from './ai.edit.build.html';
import { BuildCuts } from './ai.edit.build.finish';
import { buildWithPicturePriority } from './ai.edit.build.priority';
import { FateTable, Placement, PlanItem, SmoothRow } from './ai.edit.build.types';
import { CandidatesLog } from '../../trace/ai.edit.candidates';

const reg = contractEffects();

const makeAnim = (overrides: Partial<PlacedHtmlAnimation> = {}): PlacedHtmlAnimation => ({
  assetId: 'ha_0123456789abcdef0123456789abcdef',
  url: 'https://cdn.example.com/ai-edit/assets/canvas-anim/0123456789abcdef0123456789abcdef.html',
  start_ms: 4000,
  end_ms: 8000,
  native_duration_ms: 4000,
  width: 1280,
  height: 720,
  ...overrides,
});

const makeCtx = (items: PlanItem[] = []) => {
  const assets: { [id: string]: { [name: string]: unknown } } = {};
  const assetOrder: string[] = [];
  const placement: Placement = {};
  const owner = new Map<PlanItem, string>();
  const fate: FateTable = {};
  const smoothTable: SmoothRow[] = [];
  const log: string[] = [];
  const ctx: HtmlAnimationContext = {
    items,
    setAsset: (id, asset) => {
      if (!Object.prototype.hasOwnProperty.call(assets, id)) {
        assetOrder.push(id);
      }
      assets[id] = asset;
    },
    reg,
    placement,
    owner,
    fate,
    smoothTable,
    log,
  };
  return {
    ctx,
    assets,
    assetList: () => assetOrder.map((id) => assets[id]),
  };
};

const makeBuildInput = (htmlAnimations?: PlacedHtmlAnimation[]): BuildInput => ({
  decisions: { palette: ['#FF3B30'], color_names: { '#FF3B30': 'red' }, items: [] },
  eventlog: {
    video: { width: 1080, height: 1920, duration_ms: 20000 },
    activity_map: [],
    facecam_track: [{ t_ms: 0, cx: 0.5, cy: 0.8, radius: 0.12 }],
    chapters: [],
  },
  words: [],
  cutPoints: [],
  jumpCutPoints: [],
  options: buildOptionsOf(undefined, [...EC_DEFAULT_ON]),
  ...(htmlAnimations !== undefined ? { htmlAnimations } : {}),
});

const emptyCuts: BuildCuts = {
  source_ms: 20000,
  output_ms: 20000,
  cuts: [],
  tm: new TimeMap(20000, []),
};

const meta = { sessionId: 'sess-html-test', level: 'heavy', contractVersion: 2 };

describe('placeHtmlAnimations & PlanBuild integration', () => {
  it('leaves PlanBuild output 100% untouched when htmlAnimations is undefined or empty', () => {
    const runBuild = (htmlAnimations?: PlacedHtmlAnimation[]) => {
      const b = new PlanBuild(makeBuildInput(htmlAnimations));
      b.items.push(
        {
          id: '',
          layer: 'facecam',
          effect: 'f_hero',
          target: 'facecam',
          start_ms: 1000,
          end_ms: 3000,
          params: {},
          reason: 'face moment',
        },
        {
          id: '',
          layer: 'text',
          effect: 'x_pop',
          target: 'overlay',
          start_ms: 4500,
          end_ms: 6000,
          params: {},
          component: { type: 'styled_text', text: 'Keep me' },
        }
      );
      const plan = b.finish(meta, emptyCuts);
      return { plan: JSON.stringify(plan), log: [...b.log], placement: { ...b.placement }, fate: { ...b.fate } };
    };

    const withoutField = runBuild(undefined);
    const withEmpty = runBuild([]);
    expect(withEmpty).toEqual(withoutField);

    const parsed = JSON.parse(withoutField.plan);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.assets).toEqual([]);
    expect(parsed.items.some((i: PlanItem) => i.effect === 'html_animation')).toBe(false);
  });

  it('adds valid html_animation item with exact §3B shape and deduplicated plan.assets entry', () => {
    const { ctx, assetList } = makeCtx([
      {
        id: 'e1',
        layer: 'facecam',
        effect: 'f_hero',
        target: 'facecam',
        start_ms: 500,
        end_ms: 2500,
        params: {},
      },
    ]);

    const anim = makeAnim({ reason: 'bedtime clock routine' });
    placeHtmlAnimations(ctx, [anim]);

    expect(ctx.items).toHaveLength(2);
    const placed = ctx.items[1];
    expect(placed).toEqual({
      id: 'e2',
      layer: 'video',
      effect: 'html_animation',
      target: 'full_frame',
      start_ms: 4000,
      end_ms: 8000,
      params: { asset: anim.assetId, clip_in_ms: 0, fade_ms: 150 },
      reason: 'bedtime clock routine',
    });
    expect(Object.keys(placed)).toEqual(['id', 'layer', 'effect', 'target', 'start_ms', 'end_ms', 'params', 'reason']);
    expect(Object.keys(placed.params)).toEqual(['asset', 'clip_in_ms', 'fade_ms']);

    const assets = assetList();
    expect(assets).toEqual([
      {
        id: anim.assetId,
        url: anim.url,
        kind: 'html_animation',
        native_duration_ms: 4000,
        width: 1280,
        height: 720,
      },
    ]);
    expect(Object.keys(assets[0])).toEqual(['id', 'url', 'kind', 'native_duration_ms', 'width', 'height']);
  });

  it('clamps custom fade_ms to contract limits and uses a non-PII fallback reason when omitted', () => {
    const { ctx } = makeCtx();
    placeHtmlAnimations(ctx, [
      makeAnim({ assetId: 'ha_a', start_ms: 1000, end_ms: 3000, native_duration_ms: 2000, fade_ms: 500 }),
      makeAnim({ assetId: 'ha_b', start_ms: 5000, end_ms: 7000, native_duration_ms: 2000, fade_ms: -20 }),
      makeAnim({ assetId: 'ha_c', start_ms: 9000, end_ms: 11000, native_duration_ms: 2000, fade_ms: 200 }),
    ]);

    expect(ctx.items.map((i) => i.params.fade_ms)).toEqual([300, 0, 200]);
    expect(ctx.items[0].reason).toBe('html animation: ha_a');
  });

  it('drops overlapping x_pop (and other text overlays) while keeping non-overlapping and back-to-back touching x_pop', () => {
    const beforeTouch: PlanItem = {
      id: 'e1',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 2000,
      end_ms: 4000, // touches [4000, 8000)
      params: {},
      component: { type: 'styled_text', text: 'Before touching' },
    };
    const overlapsStart: PlanItem = {
      id: 'e2',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 3500,
      end_ms: 4001, // overlaps by 1 ms
      params: {},
      component: { type: 'styled_text', text: 'SECRET_SCRIPT_TEXT' },
    };
    const overlapsEnd: PlanItem = {
      id: 'e3',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 7999,
      end_ms: 9500, // overlaps by 1 ms
      params: {},
      component: { type: 'styled_text', text: 'Overlaps end' },
    };
    const otherText: PlanItem = {
      id: 'e4',
      layer: 'text',
      effect: 'x_stamp',
      target: 'overlay',
      start_ms: 5000,
      end_ms: 6500,
      params: {},
    };
    const afterTouch: PlanItem = {
      id: 'e5',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 8000,
      end_ms: 9500, // touches [4000, 8000)
      params: {},
      component: { type: 'styled_text', text: 'After touching' },
    };
    const distant: PlanItem = {
      id: 'e6',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 12000,
      end_ms: 13500,
      params: {},
    };

    const { ctx } = makeCtx([beforeTouch, overlapsStart, overlapsEnd, otherText, afterTouch, distant]);
    ctx.placement.t_in = { kind: 'text', start: 3.5, end: 4.001 };
    ctx.placement.t_keep = { kind: 'text', start: 8.0, end: 9.5 };

    placeHtmlAnimations(ctx, [makeAnim({ start_ms: 4000, end_ms: 8000, reason: 'clean label' })]);

    expect(ctx.items.map((i) => i.id)).toEqual(['e1', 'e5', 'e6', 'e7']);
    expect(ctx.placement.t_in).toBeUndefined();
    expect(ctx.placement.t_keep).toBeDefined();
    // Never log on-screen customer text or creative direction text.
    expect(ctx.log.join('\n')).not.toContain('SECRET_SCRIPT_TEXT');
  });

  it('drops overlapping video/transition/icon items (plus rule-A follow text) while keeping facecam, captions, sound and b_roll untouched', () => {
    const videoItem: PlanItem = {
      id: 'e1',
      layer: 'video',
      effect: 'v_punch_in',
      target: 'full_frame',
      start_ms: 4500,
      end_ms: 6000,
      params: {},
    };
    const transitionItem: PlanItem = {
      id: 'e2',
      layer: 'transition',
      effect: 'tr_whip',
      target: 'full_frame',
      start_ms: 3900,
      end_ms: 4200,
      params: {},
    };
    const iconItem: PlanItem = {
      id: 'e3',
      layer: 'icon',
      effect: 'i_scale_pop',
      target: 'overlay',
      start_ms: 5000,
      end_ms: 7000,
      params: {},
    };
    const ruleAFollowText: PlanItem = {
      id: 'e4',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 8200, // outside [4000, 8000), but followed dropped icon p1
      end_ms: 9500,
      params: {},
    };
    const facecamItem: PlanItem = {
      id: 'e5',
      layer: 'facecam',
      effect: 'f_hero',
      target: 'facecam',
      start_ms: 4200,
      end_ms: 7500,
      params: {},
    };
    const captionItem: PlanItem = {
      id: 'e6',
      layer: 'caption',
      effect: 'c_word_highlight',
      target: 'caption_area',
      start_ms: 4000,
      end_ms: 8000,
      params: {},
    };
    const soundItem: PlanItem = {
      id: 'e7',
      layer: 'audio',
      effect: 's_whoosh',
      target: 'audio',
      start_ms: 4100,
      end_ms: 4600,
      params: {},
    };
    const unexpectedBroll: PlanItem = {
      id: 'e8',
      layer: 'video',
      effect: 'b_roll',
      target: 'full_frame',
      start_ms: 5500,
      end_ms: 7500,
      params: { asset: 'broll_1' },
    };

    const { ctx } = makeCtx([
      videoItem,
      transitionItem,
      iconItem,
      ruleAFollowText,
      facecamItem,
      captionItem,
      soundItem,
      unexpectedBroll,
    ]);
    ctx.owner.set(videoItem, 'd_vid');
    ctx.placement.d_vid = { start: 4.5, end: 6.0 };
    ctx.smoothTable.push({ id: 'd_vid', effect: 'v_punch_in', start_ms: 4500, model_ms: 1500, min_ms: 1600, max_ms: 2500, ms: 1500 });
    ctx.placement.p1 = { kind: 'icon', start: 5.0, end: 7.0 };
    ctx.placement.t_follow = { kind: 'text', start: 8.2, end: 9.5, rule_a_after: 'p1' };

    placeHtmlAnimations(ctx, [makeAnim({ start_ms: 4000, end_ms: 8000 })]);

    expect(ctx.items.map((i) => i.effect)).toEqual([
      'f_hero',
      'c_word_highlight',
      's_whoosh',
      'b_roll',
      'html_animation',
    ]);
    expect(ctx.placement.d_vid).toBeUndefined();
    expect(ctx.placement.p1).toBeUndefined();
    expect(ctx.placement.t_follow).toBeUndefined();
    expect(ctx.fate.p1).toEqual({ status: 'left out', why: HTML_ANIM_DROP_WHY });
    expect(ctx.smoothTable[0].ms).toBeNull();
    expect(ctx.smoothTable[0].why).toBe('dropped for html_animation');
  });

  it('drops invalid, out-of-range, and overlapping html_animation entries while sorting and keeping back-to-back valid ones', () => {
    const { ctx, assetList } = makeCtx();
    placeHtmlAnimations(ctx, [
      makeAnim({ assetId: 'ha_second', start_ms: 5000, end_ms: 8000, native_duration_ms: 3000 }),
      makeAnim({ assetId: 'ha_missing_url', url: '   ', start_ms: 0, end_ms: 2500, native_duration_ms: 2500 }),
      makeAnim({ assetId: '', start_ms: 0, end_ms: 2500, native_duration_ms: 2500 }),
      makeAnim({ assetId: 'ha_inverted', start_ms: 3000, end_ms: 3000, native_duration_ms: 2000 }),
      makeAnim({ assetId: 'ha_negative', start_ms: -100, end_ms: 2000, native_duration_ms: 2100 }),
      makeAnim({ assetId: 'ha_too_short', start_ms: 9000, end_ms: 10999, native_duration_ms: 1999 }),
      makeAnim({ assetId: 'ha_too_long', start_ms: 9000, end_ms: 15001, native_duration_ms: 6001 }),
      makeAnim({ assetId: 'ha_bad_width', start_ms: 9000, end_ms: 12000, native_duration_ms: 3000, width: 0 }),
      makeAnim({ assetId: 'ha_non_finite', start_ms: Number.NaN, end_ms: 4000, native_duration_ms: 4000 }),
      makeAnim({ assetId: 'ha_first', start_ms: 2000, end_ms: 5000, native_duration_ms: 3000 }),
      makeAnim({ assetId: 'ha_overlap', start_ms: 4999, end_ms: 7500, native_duration_ms: 2501 }),
      makeAnim({ assetId: 'ha_max_ok', start_ms: 10000, end_ms: 16000, native_duration_ms: 6000 }),
    ]);

    expect(ctx.items.map((i) => [i.id, i.params.asset, i.start_ms, i.end_ms])).toEqual([
      ['e1', 'ha_first', 2000, 5000],
      ['e2', 'ha_second', 5000, 8000],
      ['e3', 'ha_max_ok', 10000, 16000],
    ]);
    expect(assetList().map((a) => a.id)).toEqual(['ha_first', 'ha_second', 'ha_max_ok']);
  });

  it('deduplicates plan.assets when two non-overlapping items share the same assetId', () => {
    const sharedId = 'ha_shared000000000000000000000000';
    const b = new PlanBuild(
      makeBuildInput([
        makeAnim({ assetId: sharedId, start_ms: 2000, end_ms: 4500, native_duration_ms: 2500 }),
        makeAnim({ assetId: sharedId, start_ms: 9000, end_ms: 11500, native_duration_ms: 2500 }),
      ])
    );

    const plan = b.finish(meta, emptyCuts);

    expect(plan.items.map((i) => [i.id, i.effect, i.params.asset, i.start_ms, i.end_ms])).toEqual([
      ['e1', 'html_animation', sharedId, 2000, 4500],
      ['e2', 'html_animation', sharedId, 9000, 11500],
    ]);
    expect(plan.assets).toHaveLength(1);
    expect(plan.assets[0].id).toBe(sharedId);
    expect(plan.assets[0].kind).toBe('html_animation');
  });

  it('runs via BuildInput.htmlAnimations in finish() and buildWithPicturePriority without double-applying explicit calls', () => {
    const anim = makeAnim({ assetId: 'ha_plan0000000000000000000000000', start_ms: 3000, end_ms: 6000, native_duration_ms: 3000 });
    const built = buildWithPicturePriority({
      input: makeBuildInput([anim]),
      assetFor: () => false,
      measureOf: () => null,
      broll: null,
      meta,
      cuts: emptyCuts,
    });
    expect(built.plan.items).toHaveLength(1);
    expect(built.plan.items[0].id).toBe('e1');
    expect(built.plan.items[0].effect).toBe('html_animation');
    expect(built.plan.assets).toHaveLength(1);

    const explicit = new PlanBuild(makeBuildInput([anim]));
    explicit.items.push({
      id: '',
      layer: 'text',
      effect: 'x_pop',
      target: 'overlay',
      start_ms: 3500,
      end_ms: 5000,
      params: {},
    });
    explicit.placeHtmlAnimations([anim]);
    const plan = explicit.finish(meta, emptyCuts);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].id).toBe('e1');
    expect(explicit.log.filter((line) => line.includes('overlaps an existing html_animation'))).toHaveLength(0);
  });

  it('skips html_animation decisions in PlanBuild.effects() even when switches.ec_effects lists html_animation, so real ha_<hash32> animations are never blocked', () => {
    const anim = makeAnim({ assetId: 'ha_real00000000000000000000000000', start_ms: 4000, end_ms: 8000, native_duration_ms: 4000 });
    const input: BuildInput = {
      ...makeBuildInput([anim]),
      decisions: {
        palette: ['#FF3B30'],
        color_names: { '#FF3B30': 'red' },
        items: [
          {
            id: 'd_html',
            kind: 'effect',
            effect_id: 'html_animation',
            start: 4,
            end: 8,
            reason: 'stale decision',
            variation: { asset: '', clip_in_ms: 0, fade_ms: 150 },
          },
        ],
      },
      options: buildOptionsOf({ ec_effects: ['html_animation'] }, ['html_animation']),
    };

    const candidates = new CandidatesLog();
    const b = new PlanBuild(input, candidates);
    b.start();
    b.settlePictures(() => false);
    b.effects();
    expect(b.items).toEqual([]);
    expect(b.owner.size).toBe(0);
    expect(b.placement.d_html).toBeUndefined();
    expect(b.log).toContain('html_animation: placed from plan_html_animations, skipped');
    expect(candidates.rows.some((r) => r.point === 'build_effect' && r.subject.id === 'd_html' && r.candidates[0].reason === 'html_animation_separate')).toBe(true);

    const plan = b.finish(meta, emptyCuts);
    expect(plan.items).toEqual([
      {
        id: 'e1',
        layer: 'video',
        effect: 'html_animation',
        target: 'full_frame',
        start_ms: 4000,
        end_ms: 8000,
        params: { asset: anim.assetId, clip_in_ms: 0, fade_ms: 150 },
        reason: `html animation: ${anim.assetId}`,
      },
    ]);
    expect(plan.assets).toEqual([
      {
        id: anim.assetId,
        url: anim.url,
        kind: 'html_animation',
        native_duration_ms: 4000,
        width: 1280,
        height: 720,
      },
    ]);
    expect(b.log.filter((line) => line.includes('overlaps an existing html_animation'))).toHaveLength(0);

    const built = buildWithPicturePriority({
      input,
      assetFor: () => false,
      measureOf: () => null,
      broll: null,
      meta,
      cuts: emptyCuts,
    });
    expect(built.plan.items).toHaveLength(1);
    expect(built.plan.items[0].params.asset).toBe(anim.assetId);
    expect(built.plan.assets).toHaveLength(1);
  });

  describe('placeFallbackForMissingHtmlAnimations', () => {
    const baseItem = (overrides: Partial<PlanItem>): PlanItem => ({
      id: 'e1',
      layer: 'video',
      effect: 'v_punch_in',
      target: 'full_frame',
      start_ms: 2000,
      end_ms: 3000,
      params: {},
      ...overrides,
    });

    it('inserts clamped v_push_in fallback, sorts items, re-numbers e1..eN, and logs', () => {
      const plan = {
        items: [
          baseItem({ id: 'e1', layer: 'text', effect: 'x_pop', target: 'overlay', start_ms: 1500, end_ms: 2500 }),
          baseItem({ id: 'e2', layer: 'video', effect: 'v_reframe', start_ms: 15000, end_ms: 18000 }),
        ],
      };
      const log: string[] = [];
      const inserted = placeFallbackForMissingHtmlAnimations(
        plan,
        [{ start_ms: 4000, end_ms: 9500 }],
        20000,
        log
      );
      expect(inserted).toBe(1);
      expect(plan.items.map((it) => [it.id, it.effect, it.start_ms, it.end_ms])).toEqual([
        ['e1', 'x_pop', 1500, 2500],
        ['e2', 'v_push_in', 4000, 8000],
        ['e3', 'v_reframe', 15000, 18000],
      ]);
      expect(plan.items[1]).toMatchObject({
        layer: 'video',
        effect: 'v_push_in',
        target: 'full_frame',
        params: { scale_to: 1.08, ease: 'out_cubic', curve: 'smooth' },
        reason: 'html_animation_fallback',
      });
      expect(log.some((l) => l.includes('placed v_push_in fallback'))).toBe(true);
    });

    it('falls back to l_film_grain when v_push_in is at cap or within cooldown, and skips when both are exhausted', () => {
      const plan = {
        items: [
          baseItem({ id: 'e1', effect: 'v_push_in', start_ms: 2000, end_ms: 4500 }),
          baseItem({ id: 'e2', effect: 'v_push_in', start_ms: 13000, end_ms: 15500 }),
          baseItem({ id: 'e3', effect: 'v_push_in', start_ms: 24000, end_ms: 26500 }),
        ],
      };
      const log: string[] = [];
      const inserted = placeFallbackForMissingHtmlAnimations(
        plan,
        [
          { start_ms: 6000, end_ms: 9000 },
          { start_ms: 18000, end_ms: 21000 },
          { start_ms: 30000, end_ms: 33000 },
        ],
        40000,
        log
      );
      expect(inserted).toBe(2);
      const grains = plan.items.filter((it) => it.effect === 'l_film_grain');
      expect(grains).toHaveLength(2);
      expect(grains.map((g) => [g.start_ms, g.end_ms])).toEqual([
        [6000, 8000],
        [18000, 20000],
      ]);
      expect(grains[0]).toMatchObject({
        layer: 'video',
        target: 'full_frame',
        params: { intensity: 0.12 },
        reason: 'html_animation_fallback',
      });
      expect(log.some((l) => l.includes('fallback skipped'))).toBe(true);
    });

    it('clamps start_ms >= 1000, falls back to l_film_grain if shortened below 2000 ms, and skips overlapping video/transition items', () => {
      const plan = {
        items: [
          baseItem({ id: 'e1', layer: 'video', effect: 'b_roll', start_ms: 8000, end_ms: 11000 }),
          baseItem({ id: 'e2', layer: 'transition', effect: 'tr_whip', start_ms: 14500, end_ms: 14700 }),
        ],
      };
      const log: string[] = [];
      const inserted = placeFallbackForMissingHtmlAnimations(
        plan,
        [
          { start_ms: 0, end_ms: 2500 }, // clamped to 1000..2500 (1500 ms -> l_film_grain)
          { start_ms: 9000, end_ms: 12000 }, // overlaps b_roll
          { start_ms: 14000, end_ms: 16500 }, // overlaps tr_whip
        ],
        20000,
        log
      );
      expect(inserted).toBe(1);
      expect(plan.items.map((it) => [it.id, it.effect, it.start_ms, it.end_ms])).toEqual([
        ['e1', 'l_film_grain', 1000, 2500],
        ['e2', 'b_roll', 8000, 11000],
        ['e3', 'tr_whip', 14500, 14700],
      ]);
    });
  });
});

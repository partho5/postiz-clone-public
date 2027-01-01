// AI edit flow v2 (Phase 3.3): HTML canvas animations laid onto the finished plan items, mirroring `placeBroll` conventions.
// Overlaps use half-open `[start_ms, end_ms)` intervals. Overlapping video (except `b_roll` and `html_animation`), transition,
// text (including `x_pop`) and icon items are dropped; facecam, captions (`c_*`), sound/audio and any unexpected upstream
// `b_roll` items are left untouched (so the layout gate catches any unexpected `b_roll` collision without a tie-breaker).
// Never logs customer scripts or `creative_direction` text.
import { CONTRACT_MIRROR, ContractEffect } from '../../data/contract.mirror';
import {
  HTML_ANIM_DEFAULT_FADE_MS,
  HTML_ANIM_MAX_DURATION_S,
  HTML_ANIM_MIN_DURATION_S,
} from '../../html-animation/ai.edit.html.animation';
import { EFFECT_FIRST_FREE_S } from '../../layout/ai.edit.layout.constants';
import { formatFixed, pyRound } from '../../py/format';
import { head } from './ai.edit.build.guards';
import { FateTable, Placement, PlanItem, SmoothRow } from './ai.edit.build.types';

export const HTML_ANIM_DROP_WHY = 'an html animation covers it';
export const HTML_ANIM_DROPS: readonly string[] = ['video', 'transition', 'text', 'icon'];

const HTML_ANIM_MIN_MS = HTML_ANIM_MIN_DURATION_S * 1000;
const HTML_ANIM_MAX_MS = HTML_ANIM_MAX_DURATION_S * 1000;

export interface PlacedHtmlAnimation {
  assetId: string;           // e.g. "ha_<hash32>"
  url: string;               // R2 public URL to <hash32>.html
  start_ms: number;
  end_ms: number;
  native_duration_ms: number;
  width: number;             // e.g. 1280
  height: number;            // e.g. 720
  fade_ms?: number;          // default 150
  reason?: string;           // short non-PII reason/label (never creative_direction!)
}

export interface HtmlAnimationContext {
  items: PlanItem[];
  setAsset: (id: string, asset: { [name: string]: unknown }) => void;
  reg: Map<string, ContractEffect>;
  placement: Placement;
  owner: Map<PlanItem, string>;
  fate: FateTable;
  smoothTable: SmoothRow[];
  log: string[];
}

const sec2 = (ms: number): string => formatFixed(ms / 1000, 2);
const isPositiveFinite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const numOrInf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number.POSITIVE_INFINITY);

export const placeHtmlAnimations = (
  ctx: HtmlAnimationContext,
  animations: readonly PlacedHtmlAnimation[] | null | undefined
): void => {
  if (!animations || !animations.length) {
    return;
  }
  const { items, reg, placement, owner, fate, smoothTable, log } = ctx;
  const entry = reg.get('html_animation');
  const layer = entry?.layer ?? 'video';
  const target = (entry?.target as string | undefined) ?? 'full_frame';
  const minMs = entry?.min_duration_ms ?? HTML_ANIM_MIN_MS;
  const maxMs = entry?.max_duration_ms ?? HTML_ANIM_MAX_MS;
  const defaultParams = entry?.default_params ?? {};
  const defaultFadeMs =
    typeof defaultParams.fade_ms === 'number' && Number.isFinite(defaultParams.fade_ms)
      ? defaultParams.fade_ms
      : HTML_ANIM_DEFAULT_FADE_MS;
  const fadeLimits = entry?.param_limits?.fade_ms ?? [0, 300];

  const windows: Array<[number, number]> = items
    .filter((it) => it.effect === 'html_animation' && Number.isFinite(it.start_ms) && Number.isFinite(it.end_ms) && it.start_ms < it.end_ms)
    .map((it) => [it.start_ms, it.end_ms]);

  let nextId = 0;
  for (const it of items) {
    const match = /^e(\d+)$/.exec(it.id);
    if (match) {
      nextId = Math.max(nextId, Number(match[1]));
    }
  }

  const seenAssets = new Set<string>();
  const sorted = [...animations].sort(
    (x, y) => numOrInf(x?.start_ms) - numOrInf(y?.start_ms) || numOrInf(x?.end_ms) - numOrInf(y?.end_ms)
  );

  for (const anim of sorted) {
    if (!anim) {
      log.push('html_animation: missing entry, skipped');
      continue;
    }
    const assetId = typeof anim.assetId === 'string' ? anim.assetId.trim() : '';
    const url = typeof anim.url === 'string' ? anim.url.trim() : '';
    if (!assetId || !url) {
      log.push(`html_animation ${assetId || '(missing)'}: missing assetId or url, skipped`);
      continue;
    }
    if (!Number.isFinite(anim.start_ms) || !Number.isFinite(anim.end_ms)) {
      log.push(`html_animation ${assetId}: non-finite timing, skipped`);
      continue;
    }
    const a = pyRound(anim.start_ms);
    const b = pyRound(anim.end_ms);
    if (a < 0 || b <= a) {
      log.push(`html_animation ${assetId} ${sec2(a)}-${sec2(b)} s: invalid window, skipped`);
      continue;
    }
    const durationMs = b - a;
    if (durationMs < minMs || durationMs > maxMs) {
      log.push(
        `html_animation ${assetId} ${sec2(a)}-${sec2(b)} s: duration ${durationMs} ms outside ${minMs}-${maxMs} ms, skipped`
      );
      continue;
    }
    if (!isPositiveFinite(anim.native_duration_ms) || !isPositiveFinite(anim.width) || !isPositiveFinite(anim.height)) {
      log.push(`html_animation ${assetId} ${sec2(a)}-${sec2(b)} s: invalid asset metadata, skipped`);
      continue;
    }
    if (windows.some(([w0, w1]) => w0 < b && a < w1)) {
      log.push(`html_animation ${assetId} ${sec2(a)}-${sec2(b)} s: overlaps an existing html_animation, skipped`);
      continue;
    }

    const drop = (it: PlanItem, whatFor: string): void => {
      const idx = items.indexOf(it);
      if (idx < 0) {
        return;
      }
      items.splice(idx, 1);
      let did: string | null | undefined = owner.get(it);
      owner.delete(it);
      if (did === undefined) {
        did =
          Object.entries(placement).find(
            ([, v]) => v.kind && pyRound((v.start as number) * 1000) === it.start_ms && (it.effect === 'x_pop') === (v.kind === 'text')
          )?.[0] ?? null;
      }
      if (did !== null) {
        delete placement[did];
      }
      if (it.effect === 'i_scale_pop' && did) {
        fate[did] = { status: 'left out', why: HTML_ANIM_DROP_WHY };
      }
      for (const row of smoothTable) {
        if (row.id === did) {
          row.ms = null;
          row.why = 'dropped for html_animation';
        }
      }
      log.push(`html_animation ${sec2(a)}-${sec2(b)} s: dropped ${it.effect} ${sec2(it.start_ms)}-${sec2(it.end_ms)} (${whatFor})`);
      if (it.effect === 'i_scale_pop' && did) {
        for (const v of Object.values(placement)) {
          const follow =
            v.rule_a_after === did
              ? items.find((i) => i.effect === 'x_pop' && i.start_ms === pyRound((v.start as number) * 1000))
              : undefined;
          if (follow !== undefined) {
            drop(follow, 'it followed the dropped picture (rule A)');
          }
        }
      }
    };

    const overlapping = items.filter(
      (it) =>
        HTML_ANIM_DROPS.includes(it.layer) &&
        it.effect !== 'b_roll' &&
        it.effect !== 'html_animation' &&
        it.start_ms < b &&
        a < it.end_ms
    );
    for (const it of overlapping) {
      if (items.includes(it)) {
        drop(it, HTML_ANIM_DROP_WHY);
      }
    }

    const fadeMs =
      typeof anim.fade_ms === 'number' && Number.isFinite(anim.fade_ms)
        ? Math.max(fadeLimits[0], Math.min(fadeLimits[1], pyRound(anim.fade_ms)))
        : defaultFadeMs;
    const rawReason = typeof anim.reason === 'string' ? anim.reason.trim() : '';
    const reason = head(rawReason || `html animation: ${assetId}`, 120);

    nextId += 1;
    items.push({
      id: `e${nextId}`,
      layer,
      effect: 'html_animation',
      target,
      start_ms: a,
      end_ms: b,
      params: { ...defaultParams, asset: assetId, clip_in_ms: 0, fade_ms: fadeMs },
      reason,
    });
    if (!seenAssets.has(assetId)) {
      seenAssets.add(assetId);
      ctx.setAsset(assetId, {
        id: assetId,
        url,
        kind: 'html_animation',
        native_duration_ms: pyRound(anim.native_duration_ms),
        width: pyRound(anim.width),
        height: pyRound(anim.height),
      });
    }
    windows.push([a, b]);
    log.push(`html_animation ${sec2(a)}-${sec2(b)} s: placed asset ${assetId}`);
  }
};

export interface HtmlAnimationSlotWindow {
  start_ms: number;
  end_ms: number;
}

interface FallbackEffectSpec {
  id: 'v_push_in' | 'l_film_grain';
  minMs: number;
  maxMs: number;
  maxPerVideo: number;
  cooldownMs: number;
  params: { [name: string]: unknown };
}

const FALLBACK_CONFLICTS_WITH: ReadonlySet<string> = new Set(['video', 'transition']);
const FALLBACK_REASON = 'html_animation_fallback';

const contractEntry = (id: string): ContractEffect | undefined => CONTRACT_MIRROR.effects.find((e) => e.id === id);

const FALLBACK_SPECS: readonly FallbackEffectSpec[] = [
  (() => {
    const entry = contractEntry('v_push_in');
    return {
      id: 'v_push_in',
      minMs: entry?.smooth_duration_ms?.[0] ?? 2000,
      maxMs: entry?.smooth_duration_ms?.[1] ?? 4000,
      maxPerVideo: entry?.max_per_video ?? 3,
      cooldownMs: entry?.cooldown_ms ?? 8000,
      params: { ...(entry?.default_params ?? { scale_to: 1.08, ease: 'out_cubic' }), curve: 'smooth' },
    };
  })(),
  (() => {
    const entry = contractEntry('l_film_grain');
    return {
      id: 'l_film_grain',
      minMs: entry?.min_duration_ms ?? 400,
      maxMs: entry?.max_duration_ms ?? 2000,
      maxPerVideo: entry?.max_per_video ?? 2,
      cooldownMs: entry?.cooldown_ms ?? 10000,
      params: { ...(entry?.default_params ?? { intensity: 0.12 }) },
    };
  })(),
];

/**
 * Inserts non-overlapping fallback motion/look items (`v_push_in`, or `l_film_grain` when `v_push_in` is at cap/cooldown)
 * into decided HTML-animation windows that had no animation placed, preventing dead stretches.
 */
export const placeFallbackForMissingHtmlAnimations = (
  plan: { items: PlanItem[] },
  missingSlots: readonly HtmlAnimationSlotWindow[] | null | undefined,
  outputMs: number,
  log: string[]
): number => {
  if (!missingSlots?.length || !Number.isFinite(outputMs) || outputMs <= 0) {
    return 0;
  }
  const firstFreeMs = pyRound(EFFECT_FIRST_FREE_S * 1000);
  const boundOutMs = pyRound(outputMs);
  const sorted = [...missingSlots].sort(
    (x, y) => numOrInf(x?.start_ms) - numOrInf(y?.start_ms) || numOrInf(x?.end_ms) - numOrInf(y?.end_ms)
  );
  let inserted = 0;

  for (const slot of sorted) {
    if (!slot || !Number.isFinite(slot.start_ms) || !Number.isFinite(slot.end_ms)) {
      log.push('html_animation fallback: invalid slot timing, skipped');
      continue;
    }
    const startMs = Math.max(firstFreeMs, pyRound(slot.start_ms));
    const slotEnd = Math.min(boundOutMs, pyRound(slot.end_ms));
    if (slotEnd <= startMs) {
      log.push(`html_animation ${sec2(slot.start_ms)}-${sec2(slot.end_ms)} s: missing asset, fallback skipped (outside valid bounds)`);
      continue;
    }

    let placed = false;
    let skipReason = 'no_candidate';
    for (const spec of FALLBACK_SPECS) {
      const endMs = Math.min(slotEnd, startMs + spec.maxMs);
      if (endMs - startMs < spec.minMs) {
        skipReason = `${spec.id} duration ${endMs - startMs} ms below ${spec.minMs} ms`;
        continue;
      }
      const same = plan.items.filter((it) => it.effect === spec.id);
      if (same.length >= spec.maxPerVideo) {
        skipReason = `${spec.id} at cap (${spec.maxPerVideo})`;
        continue;
      }
      if (same.some((it) => startMs - it.end_ms < spec.cooldownMs && it.start_ms - endMs < spec.cooldownMs)) {
        skipReason = `${spec.id} within ${spec.cooldownMs} ms cooldown`;
        continue;
      }
      if (plan.items.some((it) => FALLBACK_CONFLICTS_WITH.has(it.layer) && it.start_ms < endMs && startMs < it.end_ms)) {
        skipReason = `${spec.id} overlaps video/transition item`;
        continue;
      }
      plan.items.push({
        id: '',
        layer: 'video',
        effect: spec.id,
        target: 'full_frame',
        start_ms: startMs,
        end_ms: endMs,
        params: { ...spec.params },
        reason: FALLBACK_REASON,
      });
      log.push(`html_animation ${sec2(startMs)}-${sec2(slotEnd)} s: missing asset, placed ${spec.id} fallback (${sec2(startMs)}-${sec2(endMs)} s)`);
      inserted += 1;
      placed = true;
      break;
    }
    if (!placed) {
      log.push(`html_animation ${sec2(startMs)}-${sec2(slotEnd)} s: missing asset, fallback skipped (${skipReason})`);
    }
  }

  if (inserted > 0) {
    plan.items.sort((x, y) => x.start_ms - y.start_ms);
    plan.items.forEach((it, k) => {
      it.id = `e${k + 1}`;
    });
  }
  return inserted;
};

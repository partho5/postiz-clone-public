// AI edit flow v2 (TS2-13, guide Steps 17, 19, S6 items 5-6): the pure parts of the picture rounds. The state of the pictures of one edit (kept in the
// `plan_pictures` stage row), what the phone is asked (`check_icons`: every static picture's tries at once, Q7 c; `measure_pictures`, Q8 a), how its answers
// are read, and what the plan build reads back (the asset of a decision and the phone's measure of it).
import { Decision } from '../plan/build/ai.edit.build.types';
import { AssetFor } from '../plan/build/ai.edit.build';
import { MeasuredPicture } from './ai.edit.pictures.band';
import { PictureArt, PictureAsset, PictureJob, SearchHit, cacheKeyOf } from './ai.edit.pictures';
import { CandidatesLog } from '../trace/ai.edit.candidates';

// The most checks one `check_icons` task carries (the route's limit, `AI_EDIT_MAX_PICTURES`). The first tries of every picture come first, so a cut costs
// the later tries of the last pictures: a try the phone did not check has no kept hit.
export const MAX_CHECKS = 100;

// What the phone measured of one asset (round trip G): the clip's length (clips), the art unless the server had it, and the trim.
export interface PictureMeasure {
  ms?: number;
  art?: PictureArt;
  trim: { asset_id: string; aspect: number; bbox: number[]; trimmed: boolean };
}

// One static search's results, kept until the phone's checks come (sim: the hits `search` fetched before `visible_on_dark`).
export interface StaticSearch {
  key: string;
  query: string;
  hits: SearchHit[];
}

// The state of the pictures of one edit. `phase`: 'searched' (round 0: the static searches are made, the phone's checks asked), 'picked' (every picture has
// its asset or none; the measures asked), 'measured' (the measures are in). `assets`: the asset of every key that was found (cache or pick), null when no
// result fits (the sim caches that); `failed`: the keys left out because a call failed (Q10 b), never cached; `measures`: by asset uuid.
export interface PicturesState {
  phase: 'searched' | 'picked' | 'measured';
  jobs: PictureJob[];
  assets: { [key: string]: PictureAsset | null };
  failed: { [key: string]: string };
  searches: StaticSearch[];
  check_items: CheckItem[];
  measure_items: MeasureItem[];
  measures: { [uuid: string]: PictureMeasure };
  log: string[];
}

export const picturesStateOf = (answer: unknown): PicturesState | null => {
  const a = answer as Partial<PicturesState> | null | undefined;
  return a && typeof a.phase === 'string' && Array.isArray(a.jobs) && a.assets && typeof a.assets === 'object' ? (a as PicturesState) : null;
};

// ---- round trip F ----

// One `check_icons` item (guide S6): a picture's query and its hits in IconScout order; the phone stops a list after 8 visible hits.
export interface CheckItem {
  picture_id: string;
  query: string;
  hits: Array<{ uuid: string; url: string }>;
}

// The checks to ask for: every static search that found something, the first tries of every picture first (the order of the sim's tries), at most
// MAX_CHECKS of them.
export const checkItemsOf = (searches: readonly StaticSearch[], jobs: readonly PictureJob[]): CheckItem[] => {
  const tryOf = new Map<string, number>();
  const rows = searches.map((s) => {
    const n = (tryOf.get(s.key) ?? 0) + 1;
    tryOf.set(s.key, n);
    return { s, n };
  });
  const idOf = new Map(jobs.map((j) => [j.key, j.picture_id]));
  return rows
    .filter(({ s }) => s.hits.length && idOf.has(s.key))
    .sort((a, b) => a.n - b.n)
    .slice(0, MAX_CHECKS)
    .map(({ s }) => ({ picture_id: idOf.get(s.key) as string, query: s.query, hits: s.hits.map((h) => ({ uuid: h.id, url: h.url })) }));
};

// The hits the phone saw on a dark background, per (picture id, query): `visible[picture_id][query]` = the uuids. A check the phone did not send has none.
export const visibleOf = (request: unknown): Map<string, Set<string>> => {
  const out = new Map<string, Set<string>>();
  const checks = (request as { checks?: Array<{ picture_id?: unknown; query?: unknown; hits?: Array<{ uuid?: unknown; visible?: unknown }> }> } | null)?.checks;
  for (const c of Array.isArray(checks) ? checks : []) {
    if (typeof c?.picture_id !== 'string' || typeof c?.query !== 'string') continue;
    out.set(
      `${c.picture_id}\u0000${c.query}`,
      new Set((Array.isArray(c.hits) ? c.hits : []).filter((h) => h?.visible === true && typeof h.uuid === 'string').map((h) => h.uuid as string))
    );
  }
  return out;
};
export const visibleKey = (pictureId: string, query: string): string => `${pictureId}\u0000${query}`;

// ---- round trip G ----

// One `measure_pictures` item (guide S6): the asset's file, whether it is a clip, its length when the cache has it and its art when the cache has it (then
// only the trim is made).
export interface MeasureItem {
  asset_uuid: string;
  url: string;
  lottie: boolean;
  ms?: number;
  art?: PictureArt;
}

// The assets to measure: one per asset of the kept pictures (`decisions`: capped, in time order), in the order they appear.
export const measureItemsOf = (decisions: readonly Decision[], assets: PicturesState['assets']): MeasureItem[] => {
  const seen = new Set<string>();
  const out: MeasureItem[] = [];
  for (const d of decisions) {
    const asset = assets[cacheKeyOf(d.effect_id, d.visual as string)];
    if (!asset || seen.has(asset.id)) continue;
    seen.add(asset.id);
    out.push({ asset_uuid: asset.id, url: asset.url, lottie: asset.lottie, ...(asset.ms !== undefined ? { ms: asset.ms } : {}), ...(asset.art ? { art: asset.art } : {}) });
  }
  return out;
};

const isBox = (box: unknown): box is number[] => Array.isArray(box) && box.length === 4 && box.every((x) => typeof x === 'number' && Number.isFinite(x));
const validArt = (art: PictureArt | undefined): art is PictureArt =>
  !!art && isBox(art.bbox) && art.bbox[2] > art.bbox[0] && art.bbox[3] > art.bbox[1] && typeof art.aspect === 'number' && art.aspect > 0 && typeof art.card === 'boolean';

// sim: build-plan.py:art_of: an art the phone could not read (a failed read, nothing drawn after keying) is used for this plan but never kept: the sim returns it
// before it writes the cache.
const UNREADABLE = ['could not read the asset', 'nothing drawn after keying'];
export const artIsKept = (art: PictureArt): boolean => !UNREADABLE.some((why) => (art.card_why ?? '').startsWith(why));

// The default length of a clip whose length the phone could not read (sim: asset_for, `or 2` seconds).
export const CLIP_DEFAULT_MS = 2000;

// Reads the phone's answer of a `measure_pictures` task: the measures of the assets that were asked (an asset not asked for, or with no usable art or trim,
// is left out: its picture is then left out of the plan). A clip's length is the phone's `ms`, else the cache's, else the default. `candidates`
// (diagnosis trace, TSD-05): one `picture_measure` row: every measure the phone sent, kept or why not, and every asked asset it did not send.
export const settleMeasures = (state: PicturesState, request: unknown, candidates?: CandidatesLog): void => {
  const sent = (request as { assets?: Array<{ asset_uuid?: unknown; ms?: unknown; art?: PictureArt; trimmed?: PictureMeasure['trim'] }> } | null)?.assets;
  const seen: Array<{ id: unknown; ok: boolean; reason?: string; detail: Record<string, unknown> }> = [];
  for (const a of Array.isArray(sent) ? sent : []) {
    const asked = state.measure_items.find((m) => m.asset_uuid === a?.asset_uuid);
    if (!asked) {
      seen.push({ id: a?.asset_uuid, ok: false, reason: 'not_asked', detail: {} });
      continue;
    }
    const art = validArt(a.art) ? a.art : asked.art;
    const t = a.trimmed;
    if (!art || !t || typeof t.asset_id !== 'string' || !isBox(t.bbox) || typeof t.aspect !== 'number' || !(t.aspect > 0) || typeof t.trimmed !== 'boolean') {
      state.log.push(`the phone's measure of ${asked.asset_uuid} is not usable, its picture is left out`);
      seen.push({ id: asked.asset_uuid, ok: false, reason: measureFault(art, t), detail: { phone_art: a.art !== undefined, phone_art_valid: validArt(a.art), cache_art: !!asked.art } });
      continue;
    }
    const ms = asked.lottie ? (typeof a.ms === 'number' && a.ms >= 0 ? Math.trunc(a.ms) : (asked.ms ?? CLIP_DEFAULT_MS)) : undefined;
    state.measures[asked.asset_uuid] = { ...(ms !== undefined ? { ms } : {}), art, trim: { asset_id: t.asset_id, aspect: t.aspect, bbox: t.bbox, trimmed: t.trimmed } };
    seen.push({ id: asked.asset_uuid, ok: true, detail: { art_from: validArt(a.art) ? 'phone' : 'cache', ...(ms !== undefined ? { ms, ms_from: typeof a.ms === 'number' && a.ms >= 0 ? 'phone' : asked.ms !== undefined ? 'cache' : 'default' } : {}), trimmed: t.trimmed } });
  }
  candidates?.add(() => {
    const sentIds = new Set(seen.map((x) => x.id));
    const missing = state.measure_items.filter((m) => !sentIds.has(m.asset_uuid)).map((m) => ({ id: m.asset_uuid, ok: false, reason: 'not_sent', detail: {} }));
    return {
      point: 'picture_measure',
      subject: { asked: state.measure_items.length, sent: Array.isArray(sent) ? sent.length : 0 },
      picked: null,
      candidates: [...seen.map((x) => ({ ...x, id: String(x.id) })), ...missing],
    };
  });
};

// Why a measure is not usable (TSD-05), in the order settleMeasures checks it.
const measureFault = (art: PictureArt | undefined, t: PictureMeasure['trim'] | undefined): string => {
  if (!art) return 'no_art';
  if (!t) return 'no_trim';
  if (typeof t.asset_id !== 'string') return 'trim_no_asset_id';
  if (!isBox(t.bbox)) return 'trim_bad_bbox';
  if (typeof t.aspect !== 'number' || !(t.aspect > 0)) return 'trim_bad_aspect';
  return 'trim_no_trimmed_flag';
};

// What the cache should hold of an asset once measured: the clip's length and the art (only an art the sim would cache). `candidates` (diagnosis
// trace, TSD-05): a `picture_art_kept` row: the art cached, or not (`unreadable:<the phone's reason prefix>`).
export const measuredAsset = (asset: PictureAsset, measure: PictureMeasure, candidates?: CandidatesLog): PictureAsset => {
  candidates?.add(() => {
    if (!measure.art) return null;
    const kept = artIsKept(measure.art);
    const why = UNREADABLE.find((prefix) => (measure.art!.card_why ?? '').startsWith(prefix));
    return {
      point: 'picture_art_kept',
      subject: { asset_id: asset.id },
      picked: kept ? asset.id : null,
      candidates: [{ id: asset.id, ok: kept, ...(kept ? {} : { reason: `unreadable:${(why ?? '').replace(/ /g, '_')}` }), detail: { card: measure.art!.card, card_why: measure.art!.card_why } }],
    };
  });
  return {
    ...asset,
    ...(measure.ms !== undefined ? { ms: measure.ms } : {}),
    ...(measure.art && artIsKept(measure.art) ? { art: measure.art } : {}),
  };
};

// ---- what the plan build reads ----

// sim: build-plan.py:asset_for, as the build asks it: the asset of a picture decision (true) or none (false); logs what the sim logs.
export const assetForOf =
  (state: PicturesState): AssetFor =>
  (d, log) => {
    const key = cacheKeyOf(d.effect_id, d.visual as string);
    const a = state.assets[key] ?? null;
    log.push(`${key} -> ${a ? a.name + (a.lottie ? ' (animation)' : '') : key in state.failed ? 'DROPPED (the search failed)' : 'DROPPED (no result fits)'}`);
    return a !== null;
  };

// sim: build-plan.py:place_pictures (`art_of`, `trim_asset`): the asset of a decision with its id in the plan and its art as the phone measured and trimmed it.
// A trimmed file keeps the card and its reason of the untrimmed art (`dict(art, aspect=, bbox=, trimmed=True)`); one that was not trimmed is the asset's own.
// null when the phone did not measure it.
export const measuredPictureOf =
  (state: PicturesState) =>
  (d: Decision): MeasuredPicture | null => {
    const asset = state.assets[cacheKeyOf(d.effect_id, d.visual as string)];
    const m = asset ? state.measures[asset.id] : undefined;
    if (!asset || !m || !m.art) return null;
    const { trim } = m;
    return {
      asset: { ...asset, ...(m.ms !== undefined ? { ms: m.ms } : {}) },
      assetId: trim.trimmed ? trim.asset_id : asset.id,
      art: trim.trimmed ? { ...m.art, aspect: trim.aspect, bbox: trim.bbox, trimmed: true } : m.art,
    };
  };

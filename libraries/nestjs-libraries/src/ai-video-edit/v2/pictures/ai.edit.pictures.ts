// AI edit flow v2 (TS2-13, guide Steps 17, 19): the picture search ported from the sim (`build-plan.py`: queries, the IconScout part of search, pick, find, the
// cache part of asset_for). The sim's `visible_on_dark`, `art_of`, `trim_asset` and the Lottie length are the phone's (it measures every pixel, S0); the server
// keeps what it asks and answers. One picture's find is the sim's own loop with the two calls it makes (`hits`, `pick`) passed in, so the rounds of the
// workflow (the phone's icon checks between the searches and the picks, Q7 c) walk the same tries in the same order and give the same picks.
import { PY_SPACE } from '../plan/ai.edit.transcript';
import { pickLabel, lottiePickPrompt, staticPickPrompt } from './ai.edit.pictures.prompts';
import { Candidate, CandidatesLog } from '../trace/ai.edit.candidates';

// What the plan needs of a picture's art (sim: `art_of`, `trim_asset`): the visible box as fractions of the picture, its aspect, whether it needs a card.
export interface PictureArt {
  bbox: number[];
  aspect: number;
  card: boolean;
  card_why: string;
  trimmed?: boolean;
}

// A picked asset (sim: the cache entry): the provider's id, name and file url, whether it is a Lottie clip, its length (clips) and its art (once measured).
export interface PictureAsset {
  id: string;
  name: string;
  url: string;
  lottie: boolean;
  ms?: number;
  art?: PictureArt;
}

// One search result worth showing the model (sim: `{"id", "name", "url"}`).
export interface SearchHit {
  id: string;
  name: string;
  url: string;
}

// sim: build-plan.py, asset_for: the cache key of a picture: `icon:<visual>`, or `lottie:<visual>` for an animated clip.
export const cacheKeyOf = (effectId: string, visual: string): string => `${effectId === 'animated_clip' ? 'lottie' : 'icon'}:${visual}`;

// sim: build-plan.py:queries: the search words, then shorter tries (IconScout often finds nothing for 3-4 words): all words, the last 2, the first 2, the
// last word, the first word, without repeats and without empty ones.
export const queries = (visual: string): string[] => {
  const words = visual
    .toLowerCase()
    .split(new RegExp(`[${PY_SPACE}]+`))
    .filter((w) => w !== '' && !['icon', 'animation', 'symbol'].includes(w));
  const tries = [words.join(' '), words.slice(-2).join(' '), words.slice(0, 2).join(' '), words.length ? words[words.length - 1] : '', words.length ? words[0] : ''];
  return tries.filter((q, k) => q && !tries.slice(0, k).includes(q));
};

// sim: build-plan.py:pick: what the model is asked about (the meaning of the picture) and the first number of its answer (-1 when it has none).
export const pickMeaning = (visual: string, reason: string): string => (reason ? `${visual} (${reason})` : visual);
export const parsePick = (text: string): number => {
  const m = /-?\d+/.exec(text);
  return m ? parseInt(m[0], 10) : -1;
};

// The pick call: static icons go as images after their number and name, clips by name. `images` is what the model service sends before the prompt.
export interface PickCall {
  prompt: string;
  images: Array<{ label: string; url: string }>;
}
export const pickCall = (meaning: string, hits: readonly SearchHit[], lottie: boolean): PickCall =>
  lottie
    ? { prompt: lottiePickPrompt(meaning, hits.map((h) => h.name)), images: [] }
    : { prompt: staticPickPrompt(meaning), images: hits.map((h, k) => ({ label: pickLabel(k, h.name), url: h.url })) };

// The two calls of the sim's find: the kept hits of a query (static: the first 8 the phone saw on a dark background; Lottie: the first 8 with an mp4 preview)
// and the model's pick of one of them.
export interface FindIo {
  hits: (query: string, lottie: boolean) => Promise<SearchHit[]>;
  pick: (meaning: string, hits: SearchHit[], lottie: boolean) => Promise<number>;
}

// sim: build-plan.py:find: search (shorter word tries as needed) and pick; the picked hit or null. `candidates` (diagnosis trace, TSD-05): a
// `picture_pick` row per query tried: every hit the model was shown and the one it picked (`not_picked` for the others), or why the try gave none.
export const find = async (io: FindIo, visual: string, reason: string, lottie: boolean, candidates?: CandidatesLog): Promise<PictureAsset | null> => {
  let n = 0;
  for (const q of queries(visual)) {
    n += 1;
    const hits = await io.hits(q, lottie);
    if (!hits.length) {
      candidates?.add(() => ({ point: 'picture_pick', subject: { visual, query: q, lottie, try: n }, picked: null, candidates: [], note: 'no_hits' }));
      continue;
    }
    const k = await io.pick(pickMeaning(visual, reason), hits, lottie);
    const hit = 0 <= k && k < hits.length;
    candidates?.add(() => ({
      point: 'picture_pick',
      subject: { visual, query: q, lottie, try: n, model_index: k },
      picked: hit ? hits[k].id : null,
      candidates: hits.map((h, i): Candidate => (i === k ? { id: h.id, ok: true, detail: { index: i } } : { id: h.id, ok: false, reason: 'not_picked', detail: { index: i } })),
      ...(hit ? {} : { note: k === -1 ? 'model_gave_no_number' : 'model_index_out_of_range' }),
    }));
    if (hit) {
      return { ...hits[k], lottie };
    }
  }
  return null;
};

// sim: build-plan.py:asset_for (the part before the cache write): a static icon falls back to a (coloured) animation when no free icon reads on black; a clip
// has no fallback. The clip's length (ffprobe in the sim) is the phone's, in the measures (round trip G). `candidates` (diagnosis trace, TSD-05): the
// `picture_pick` rows of both finds and a `picture_fallback` row when a static icon fell back to an animation.
export const assetFor = async (io: FindIo, effectId: string, visual: string, reason: string, candidates?: CandidatesLog): Promise<PictureAsset | null> => {
  const lottie = effectId === 'animated_clip';
  const found = await find(io, visual, reason, lottie, candidates);
  if (found === null && !lottie) {
    const animated = await find(io, visual, reason, true, candidates);
    candidates?.add(() => ({
      point: 'picture_fallback',
      subject: { effect_id: effectId, visual },
      picked: animated ? animated.id : null,
      candidates: [],
      note: animated ? 'no_static_icon_fits: animation used' : 'no_static_icon_fits: no animation fits either',
    }));
    return animated;
  }
  return found;
};

// One picture to find (sim: one `asset_for` key): the cache key, the effect id (icon or animated_clip), the visual and the model's reason, and the id of the
// first decision that asked for it (the id the phone's icon checks carry).
export interface PictureJob {
  key: string;
  effect_id: string;
  visual: string;
  reason: string;
  picture_id: string;
}

const isPictureEffect = (eid: unknown): eid is string => eid === 'icon' || eid === 'animated_clip';

// The pictures the effects call asked for, one job per cache key, in the order of the answer. The ids are the variation's (`e<n>`: the place in the answer,
// from 1). An effect with no text visual, no effect id or no times is not a picture of the plan (the variation leaves it out).
export const pictureJobs = (effects: ReadonlyArray<{ [name: string]: unknown }>): PictureJob[] => {
  const jobs = new Map<string, PictureJob>();
  effects.forEach((e, n) => {
    if (!isPictureEffect(e.effect_id) || typeof e.visual !== 'string' || typeof e.start !== 'number' || typeof e.end !== 'number') {
      return;
    }
    const key = cacheKeyOf(e.effect_id, e.visual);
    if (!jobs.has(key)) {
      jobs.set(key, { key, effect_id: e.effect_id, visual: e.visual, reason: typeof e.reason === 'string' ? e.reason : '', picture_id: `e${n + 1}` });
    }
  });
  return [...jobs.values()];
};

// A search answer's hits, as the sim keeps them (`search`: `uuid`, `name` and a url that is a png (static: png_256, else png_128) or an mp4 preview (clips),
// `urls.thumb`); at most `limit` of them. `visible` (static) is the phone's check: only hits it saw on a dark background are kept. `candidates`
// (diagnosis trace, TSD-05): a `picture_hits` row with every hit and why it was not kept (`not_visible`, `over_limit`: after the limit was reached);
// `subject` names the picture and the query.
export const keptHits = (
  hits: readonly SearchHit[],
  visible: ReadonlySet<string> | null,
  limit = 8,
  candidates?: CandidatesLog,
  subject: Record<string, unknown> = {}
): SearchHit[] => {
  const kept: SearchHit[] = [];
  for (const h of hits) {
    if (visible === null || visible.has(h.id)) {
      kept.push(h);
    }
    if (kept.length === limit) {
      break;
    }
  }
  candidates?.add(() => {
    const keptSet = new Set(kept);
    // the loop stops at the hit that filled the limit: the hits after it were never looked at
    const last = kept.length === limit ? hits.indexOf(kept[kept.length - 1]) : hits.length - 1;
    return {
      point: 'picture_hits',
      subject: { ...subject, hits: hits.length, limit, checked: visible !== null },
      picked: null,
      candidates: hits.map((h, i): Candidate =>
        keptSet.has(h) ? { id: h.id, ok: true, detail: { index: i } } : { id: h.id, ok: false, reason: i > last ? 'over_limit' : 'not_visible', detail: { index: i } }
      ),
      note: `${kept.length} kept`,
    };
  });
  return kept;
};

// AI edit flow v2 (TS2-14, guide Step 23): the B-roll clips laid onto the finished plan items, ported from the sim (`build-plan.py:place_broll`). The clips are the
// phone's (it cut them, round trips per choice, Step 14); the server only decides where one goes. A clip the phone could not cut has no entry in the state's
// `clips` (the sim's "no clip was made for it"); the sim's "its clip file is missing" has no server counterpart.
import { ContractEffect } from '../../data/contract.mirror';
import { BrollState, CUT_PAD_MS, sentenceSpans, windowFor } from '../../broll/ai.edit.broll';
import { Layout } from '../../layout/ai.edit.layout';
import { formatFixed, formatG, pyRound, reprStr } from '../../py/format';
import { SubtitleWord, findAnchor } from '../ai.edit.transcript';
import { head } from './ai.edit.build.guards';
import { FateTable, Placement, PlanItem, SmoothRow } from './ai.edit.build.types';
import { Candidate, CandidatesLog } from '../../trace/ai.edit.candidates';

// sim: build-plan.py:BROLL_DROP_WHY, BROLL_DROPS: the fate text of a picture a clip took the screen from (the picture priority ignores it), and the layers of the
// items a clip replaces (a face move never overlaps a clip: it wins).
export const BROLL_DROP_WHY = 'a b-roll clip covers it';
export const BROLL_DROPS: readonly string[] = ['video', 'transition', 'text', 'icon'];

// What the placement works on: the build's own state.
export interface BrollContext {
  items: PlanItem[];
  setAsset: (id: string, asset: { [name: string]: unknown }) => void;
  lay: Layout;
  reg: Map<string, ContractEffect>;
  placement: Placement;
  owner: Map<PlanItem, string>;
  fate: FateTable;
  smoothTable: SmoothRow[];
  words: readonly SubtitleWord[];
  log: string[];
}

const sec2 = (ms: number) => formatFixed(ms / 1000, 2);

// sim: build-plan.py:place_broll. For each choice (the lowest chunk score first, then the earliest): snap its anchor to its word, take the window of broll.window_for,
// and skip it when it has no clip, no anchor, or the window plus the handles is longer than the cut; reject it when `broll_blockers` says so (the next-best chunk has
// no clip of its own, so nothing else is tried). A placed clip removes every video, transition, text and picture item that overlaps it (each drop logged), a rule-A
// text that followed a dropped picture too, and takes the screen. With `candidates` (diagnosis trace, TSD-04), one `broll_place` row per choice: placed
// (with every plan item it removed, `dropped_for_broll` / `followed_dropped_picture`) or why not (`no_clip`, `anchor_not_found`, `clip_too_short`,
// `blocked` with the blockers and the next-best chunk). The log changes nothing.
export const placeBroll = (ctx: BrollContext, state: BrollState | null, candidates?: CandidatesLog): void => {
  if (!state) {
    return;
  }
  const { items, lay, reg, placement, owner, fate, smoothTable, log } = ctx;
  const words = ctx.words as SubtitleWord[];
  const spans = sentenceSpans(words);
  const chosen = new Set(state.choices.map((c) => c.chunk));
  const windows: Array<[number, number]> = [];
  const sorted = [...state.choices].sort((x, y) => x.score - y.score || x.start_ms - y.start_ms);
  for (const ch of sorted) {
    const name = `b-roll ${ch.chunk} (${reprStr(ch.show)})`;
    const clip = state.clips[ch.chunk];
    // the row of this choice (diagnosis only); `removed`: the plan items the clip took the screen from
    const removed: Candidate[] = [];
    const row = (ok: boolean, reason: string | null, detail: { [key: string]: unknown }, note?: string) =>
      candidates?.add(() => ({
        point: 'broll_place',
        subject: { chunk: ch.chunk, show: ch.show, anchor: ch.anchor, score: ch.score, start_ms: ch.start_ms, signal: ch.signal },
        picked: ok ? String(ch.chunk) : null,
        candidates: [{ id: String(ch.chunk), ok, ...(reason === null ? {} : { reason }), detail }, ...removed],
        ...(note === undefined ? {} : { note }),
      }));
    if (clip === undefined) {
      log.push(`${name}: no clip was made for it (see broll.json), skipped`);
      row(false, 'no_clip', {});
      continue;
    }
    const k = findAnchor(ch.anchor, ch.start_ms / 1000, words);
    if (k === null) {
      log.push(`${name}: anchor ${reprStr(ch.anchor)} not found in the subtitles, skipped`);
      row(false, 'anchor_not_found', {});
      continue;
    }
    const [a, b] = windowFor(k, words, spans);
    if (b - a + CUT_PAD_MS > clip.cut_ms + 1) {
      log.push(`${name}: the clip is cut for ${formatG(clip.cut_ms / 1000)} s but the window needs ${formatG((b - a + CUT_PAD_MS) / 1000)} s, skipped`);
      row(false, 'clip_too_short', { start_ms: a, end_ms: b, cut_ms: clip.cut_ms, needs_ms: b - a + CUT_PAD_MS });
      continue;
    }
    const why = lay.brollBlockers(a, b, items, windows);
    if (why.length) {
      const nxt = state.chunks.filter((c) => c.needs_broll && !chosen.has(c.id)).sort((x, y) => (x.score as number) - (y.score as number))[0];
      log.push(
        `${name} ${sec2(a)}-${sec2(b)} s: rejected, ${why.join('; ')}` +
          (nxt ? `; the next-best chunk ${nxt.id} (score ${formatG(nxt.score as number)}) has no clip of its own, skipped` : '; no other chunk needs a clip, skipped')
      );
      row(false, 'blocked', { start_ms: a, end_ms: b, blockers: why, next_best: nxt ? { chunk: nxt.id, score: nxt.score } : null });
      continue;
    }

    // sim: the closure `drop`: removes the item and its placement, marks a dropped picture's fate and smooth-zoom row, and follows a rule-A text.
    const drop = (it: PlanItem, whatFor: string): void => {
      items.splice(items.indexOf(it), 1);
      let did: string | null | undefined = owner.get(it);
      owner.delete(it);
      if (did === undefined) {
        // a text or a picture: its placement entry is the one that starts with it
        did =
          Object.entries(placement).find(
            ([, v]) => v.kind && pyRound((v.start as number) * 1000) === it.start_ms && (it.effect === 'x_pop') === (v.kind === 'text')
          )?.[0] ?? null;
      }
      if (did !== null) {
        delete placement[did];
      }
      if (it.effect === 'i_scale_pop' && did) {
        fate[did] = { status: 'left out', why: BROLL_DROP_WHY };
      }
      for (const row of smoothTable) {
        if (row.id === did) {
          row.ms = null;
          row.why = 'dropped for b-roll';
        }
      }
      const what = ((it.component ?? {}).text as string | undefined) || head(it.reason ?? '', 40);
      log.push(`b-roll ${sec2(a)}-${sec2(b)} s: dropped ${it.effect} ${sec2(it.start_ms)}-${sec2(it.end_ms)} (${what}) (${whatFor})`);
      removed.push({
        id: `${it.effect} ${it.start_ms}`,
        ok: false,
        reason: whatFor === 'the clip is the change' ? 'dropped_for_broll' : 'followed_dropped_picture',
        detail: { decision: did, start_ms: it.start_ms, end_ms: it.end_ms, what },
      });
      if (it.effect === 'i_scale_pop' && did) {
        // a text that follows this picture (rule A) exists only because of it
        for (const v of Object.values(placement)) {
          const t = v.rule_a_after === did ? items.find((i) => i.effect === 'x_pop' && i.start_ms === pyRound((v.start as number) * 1000)) : undefined;
          if (t !== undefined) {
            drop(t, 'it followed the dropped picture (rule A)');
          }
        }
      }
    };

    for (const it of items.filter((i) => BROLL_DROPS.includes(i.layer) && i.start_ms < b && a < i.end_ms)) {
      if (items.includes(it)) {
        drop(it, 'the clip is the change');
      }
    }
    const aid = clip.asset_id;
    const e = reg.get('b_roll') as ContractEffect;
    items.push({
      id: '',
      layer: e.layer,
      effect: 'b_roll',
      target: e.target as string,
      start_ms: a,
      end_ms: b,
      params: { ...(e.default_params ?? {}), asset: aid, clip_in_ms: 0, fade_ms: 150 },
      reason: head(`b-roll: ${ch.show} (${ch.signal}): ${ch.why}`, 120),
    });
    ctx.setAsset(aid, { id: aid, url: clip.pexels.link, kind: 'video', native_duration_ms: clip.cut_ms });
    windows.push([a, b]);
    log.push(
      `${name} ${sec2(a)}-${sec2(b)} s on ${reprStr(ch.anchor_word)} (${ch.signal}): Pexels ${clip.pexels.id} (${clip.pexels.which} search ${reprStr(clip.pexels.query)}), asset ${aid}`
    );
    row(true, null, { start_ms: a, end_ms: b, anchor_word: ch.anchor_word, asset: aid, pexels: clip.pexels.id, query: clip.pexels.query });
  }
};

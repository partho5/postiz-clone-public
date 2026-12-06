// TS2-13 (ai.video-editing, flow v2): the rounds of the pictures. In-memory stage rows, a fake cache, a fake IconScout and a fake model call; no database,
// no Nest, no network, no model. The reference proof run's plan inputs and variation are the plan the measures are asked for.
import { readFileSync } from 'fs';
import { join } from 'path';
import { AiVideoEditPicturesService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.pictures.service';
import { ASSET_CACHE_SEED } from '@gitroom/nestjs-libraries/ai-video-edit/v2/data/asset.cache.seed';
import { parseCuts, storedPlanInputs, trimmedInputs } from '@gitroom/nestjs-libraries/ai-video-edit/v2/plan/ai.edit.plan.inputs';
import { loadReplayRun } from '@gitroom/nestjs-libraries/ai-video-edit/v2/replay/ai.edit.replay';
import { answerJson } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/answer';
import { picturesStateOf } from '@gitroom/nestjs-libraries/ai-video-edit/v2/pictures/ai.edit.pictures.rounds';

jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository', () => ({ AiVideoEditStageRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository', () => ({ AiVideoEditsRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.edit.picture.cache.repository', () => ({ AiEditPictureCacheRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service', () => ({ AiVideoEditModelService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service', () => ({ TraceService: class {} }));

const EDIT = 'edit-1';
const fixtureAt = (path: string) => JSON.parse(readFileSync(join(__dirname, `../../../ai-video-edit/v2/${path}`), 'utf8'));

interface Row {
  editId: string;
  stage: string;
  taskId: string;
  request: any;
  answer?: any;
}

type Effect = { [name: string]: unknown };

// The rows the pictures have when the round after the variation runs: the reference run's plan inputs, its variation answer and its effects (the picture's
// visual replaced by `visual`, so the seeded cache does not know it, when given).
const build = (over: { visual?: string; effectId?: string; search?: { [query: string]: any[] | 'error' }; picks?: Array<string | Error>; cache?: { [key: string]: any } } = {}) => {
  const rows: Row[] = [];
  const same = (r: Row, e: string, s: string, t: string) => r.editId === e && r.stage === s && r.taskId === t;
  const stages = {
    put: jest.fn(async (d: Row) => {
      const at = rows.findIndex((r) => same(r, d.editId, d.stage, d.taskId));
      // a stored row is JSON: what is read back is a copy
      const copy = { ...d, request: JSON.parse(JSON.stringify(d.request)), ...(d.answer === undefined ? {} : { answer: JSON.parse(JSON.stringify(d.answer)) }) };
      if (at >= 0) rows[at] = { ...rows[at], ...copy };
      else rows.push(copy);
    }),
    find: jest.fn(async (e: string, s: string, t: string) => rows.find((r) => same(r, e, s, t)) ?? null),
  };
  const capabilities = fixtureAt('variation/__fixtures__/variation-reference.json').capabilities;
  const edit = { id: EDIT, sessionId: 'session-1', level: 'heavy', request: { capabilities } };
  const edits = { getEditById: jest.fn(async (id: string) => (id === EDIT ? edit : null)) };
  const store: { [key: string]: any } = { ...over.cache };
  const cache = {
    store,
    find: jest.fn(async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]]))),
    addMissing: jest.fn(async (entries: { [key: string]: any }) => {
      for (const [k, v] of Object.entries(entries)) if (!(k in store)) store[k] = v;
    }),
    setAsset: jest.fn(async (key: string, asset: any) => {
      store[key] = asset;
    }),
  };
  const iconscout = {
    searchItems: jest.fn(async (query: string, lottie: boolean) => {
      const found = over.search?.[`${lottie ? 'lottie' : 'icon'}|${query}`];
      if (found === 'error') throw new Error('IconScout answered 500');
      return found ?? [];
    }),
  };
  const picks = [...(over.picks ?? [])];
  const model = {
    ask: jest.fn(async (_edit: unknown, _call: { call: string; prompt: string; images?: unknown[] }) => {
      const next = picks.shift();
      if (next instanceof Error) throw next;
      return next ?? '-1';
    }),
  };
  const trace = { record: jest.fn(async () => undefined) };
  const service = new AiVideoEditPicturesService(stages as any, edits as any, cache as any, iconscout as any, model as any, trace as any);
  service.retryDelayMs = 0;

  const f = fixtureAt('plan/__fixtures__/trimmed-reference.json');
  const fx = fixtureAt('variation/__fixtures__/variation-reference.json');
  const cuts = parseCuts({ ...f.cuts, cuts: fx.cuts });
  const made = trimmedInputs(cuts, f.source);
  if (fx.chapters && !made.eventlog.chapters) made.eventlog.chapters = fx.chapters;
  rows.push({ editId: EDIT, stage: 'plan_inputs', taskId: '', request: {}, answer: JSON.parse(JSON.stringify(storedPlanInputs(cuts, made, null))) });
  const variation = fixtureAt('plan/build/__fixtures__/build-reference.json').decisions;
  if (over.visual) {
    for (const d of variation.items.filter((x: Effect) => x.kind === 'icon')) {
      d.visual = over.visual;
      if (over.effectId) Object.assign(d, { kind: over.effectId, effect_id: over.effectId });
    }
  }
  rows.push({ editId: EDIT, stage: 'plan_variation', taskId: '', request: {}, answer: variation });
  const effects = answerJson(loadReplayRun('reference').replayAnswer('effects'), 'effects') as Effect[];
  if (over.visual) {
    for (const e of effects) {
      if (e.effect_id === 'icon') {
        e.visual = over.visual;
        if (over.effectId) e.effect_id = over.effectId;
      }
    }
  }
  rows.push({ editId: EDIT, stage: 'plan_effects', taskId: '', request: {}, answer: { effects } });
  const traced = () => trace.record.mock.calls.map((c: any[]) => c[1]);
  const stateOf = () => picturesStateOf(rows.find((r) => r.stage === 'plan_pictures')?.answer);
  return { service, rows, stages, cache, iconscout, model, trace, traced, stateOf };
};

const hit = (id: string, name = id) => ({ id, name, url: `https://cdn.example/${id}.png` });
const measures = (uuid: string, extra: object = {}) => ({
  task_id: 'task-2',
  assets: [{ asset_uuid: uuid, lottie: false, art: { bbox: [0.05, 0.05, 0.95, 0.95], aspect: 1, card: false, card_why: '' }, trimmed: { asset_id: `${uuid}-trim`, aspect: 1.1, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true }, ...extra }],
});

describe('ai.video-editing flow v2: the rounds of the pictures', () => {
  describe('a picture the cache knows (the reference run: bullseye target, seeded from the sim)', () => {
    it('searches nothing, asks no checks, and asks the phone to measure the cached asset with its art (only the trim is made)', async () => {
      const h = build();

      await expect(h.service.round(EDIT, 0)).resolves.toEqual({ ask: null });
      const second = await h.service.round(EDIT, 1);

      expect(h.cache.addMissing).toHaveBeenCalledWith(ASSET_CACHE_SEED);
      expect(h.iconscout.searchItems).not.toHaveBeenCalled();
      expect(h.model.ask).not.toHaveBeenCalled();
      const bullseye = ASSET_CACHE_SEED['icon:bullseye target'];
      expect(second).toEqual({ ask: { kind: 'measure_pictures', items: [{ asset_uuid: bullseye.id, url: bullseye.url, lottie: false, art: bullseye.art }] } });
      expect(h.stateOf()).toMatchObject({ phase: 'picked', jobs: [{ key: 'icon:bullseye target', picture_id: 'e17' }] });
    });

    it('keeps the measures the phone sent and ends: no ask, the cache keeps its art (nothing new)', async () => {
      const h = build();
      const bullseye = ASSET_CACHE_SEED['icon:bullseye target'];
      await h.service.round(EDIT, 0);
      await h.service.round(EDIT, 1);
      h.rows.push({ editId: EDIT, stage: 'picture-measures', taskId: 'task-1', request: measures(bullseye.id, { art: undefined }) });

      await expect(h.service.round(EDIT, 2, 'task-1')).resolves.toEqual({ ask: null });

      expect(h.stateOf()).toMatchObject({
        phase: 'measured',
        measures: { [bullseye.id]: { art: bullseye.art, trim: { asset_id: `${bullseye.id}-trim`, aspect: 1.1, bbox: [0.04, 0.04, 0.96, 0.96], trimmed: true } } },
      });
      expect(h.cache.setAsset).not.toHaveBeenCalled();
    });
  });

  describe('a static picture the cache does not know', () => {
    const search = { 'icon|zzz rocket': [hit('a', 'Rocket'), hit('b', 'Rocket two'), hit('c', 'Rocket three')], 'icon|rocket': [hit('d', 'Other')] };

    it('round 0 searches every try at once and asks the phone to check them, in IconScout order', async () => {
      const h = build({ visual: 'zzz rocket', search });

      const first = await h.service.round(EDIT, 0);

      expect(h.iconscout.searchItems.mock.calls).toEqual([['zzz rocket', false], ['rocket', false], ['zzz', false]]);
      expect(first).toEqual({
        ask: {
          kind: 'check_icons',
          items: [
            { picture_id: 'e17', query: 'zzz rocket', hits: ['a', 'b', 'c'].map((id) => ({ uuid: id, url: `https://cdn.example/${id}.png` })) },
            { picture_id: 'e17', query: 'rocket', hits: [{ uuid: 'd', url: 'https://cdn.example/d.png' }] },
          ],
        },
      });
      expect(h.stateOf()).toMatchObject({ phase: 'searched' });
    });

    it('a repeat of round 0 asks the same checks and does not search again', async () => {
      const h = build({ visual: 'zzz rocket', search });
      const first = await h.service.round(EDIT, 0);

      await expect(h.service.round(EDIT, 0)).resolves.toEqual(first);

      expect(h.iconscout.searchItems).toHaveBeenCalledTimes(3);
    });

    it('round 1 picks among the hits the phone saw on a dark background (the sim\'s prompt, images after their labels), caches the pick and asks the measure', async () => {
      const h = build({ visual: 'zzz rocket', search, picks: ['1'] });
      await h.service.round(EDIT, 0);
      h.rows.push({
        editId: EDIT,
        stage: 'icon-checks',
        taskId: 'task-1',
        request: { task_id: 'task-1', checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: false }, { uuid: 'b', visible: true }, { uuid: 'c', visible: true }] }] },
      });

      const second = await h.service.round(EDIT, 1, 'task-1');

      const call = h.model.ask.mock.calls[0][1] as any;
      expect(call.prompt).toContain('Above are icon search results, each after its number.');
      expect(call.prompt).toContain('Meaning: zzz rocket (');
      expect(call.images).toEqual([
        { label: '0: Rocket two', url: 'https://cdn.example/b.png' },
        { label: '1: Rocket three', url: 'https://cdn.example/c.png' },
      ]);
      expect(h.cache.store['icon:zzz rocket']).toEqual({ id: 'c', name: 'Rocket three', url: 'https://cdn.example/c.png', lottie: false });
      expect(second).toEqual({ ask: { kind: 'measure_pictures', items: [{ asset_uuid: 'c', url: 'https://cdn.example/c.png', lottie: false }] } });
    });

    it('then keeps the measures and writes the art into the server-wide cache', async () => {
      const h = build({ visual: 'zzz rocket', search, picks: ['0'] });
      await h.service.round(EDIT, 0);
      h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: true }] }] } });
      await h.service.round(EDIT, 1, 'task-1');
      h.rows.push({ editId: EDIT, stage: 'picture-measures', taskId: 'task-2', request: measures('a') });

      await expect(h.service.round(EDIT, 2, 'task-2')).resolves.toEqual({ ask: null });

      expect(h.cache.store['icon:zzz rocket']).toMatchObject({ id: 'a', art: { bbox: [0.05, 0.05, 0.95, 0.95], aspect: 1, card: false } });
      expect(h.stateOf()?.phase).toBe('measured');
    });

    it('writes the candidates on the picked and measured decision rows (TSD-05): every hit, the pick, the measure, the art; the state row carries none', async () => {
      const h = build({ visual: 'zzz rocket', search, picks: ['1'] });
      await h.service.round(EDIT, 0);
      h.rows.push({
        editId: EDIT,
        stage: 'icon-checks',
        taskId: 'task-1',
        request: { task_id: 'task-1', checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: false }, { uuid: 'b', visible: true }, { uuid: 'c', visible: true }] }] },
      });
      await h.service.round(EDIT, 1, 'task-1');
      h.rows.push({ editId: EDIT, stage: 'picture-measures', taskId: 'task-2', request: measures('c') });
      await h.service.round(EDIT, 2, 'task-2');

      // the decisions of the step are as before; the rows ride on two of them
      expect(h.traced().map((t: any) => t.payload.decision)).toEqual(['pictures_search', 'pictures_picked', 'pictures_measured']);
      const picked = h.traced()[1].payload.rows;
      const hits = picked.find((r: any) => r.point === 'picture_hits' && r.subject.query === 'zzz rocket');
      expect(hits.candidates.map((c: any) => [c.id, c.reason ?? 'kept'])).toEqual([
        ['a', 'not_visible'],
        ['b', 'kept'],
        ['c', 'kept'],
      ]);
      const pick = picked.find((r: any) => r.point === 'picture_pick');
      expect(pick).toMatchObject({ subject: { visual: 'zzz rocket', query: 'zzz rocket', lottie: false, model_index: 1 }, picked: 'c' });
      expect(pick.candidates.map((c: any) => [c.id, c.ok, c.reason])).toEqual([
        ['b', false, 'not_picked'],
        ['c', true, undefined],
      ]);
      const measured = h.traced()[2].payload.rows;
      expect(measured.map((r: any) => r.point)).toEqual(['picture_measure', 'picture_art_kept']);
      expect(measured[0].candidates).toEqual([expect.objectContaining({ id: 'c', ok: true })]);
      expect(measured[1]).toMatchObject({ picked: 'c' });
      expect(JSON.stringify(h.rows.find((r) => r.stage === 'plan_pictures')!.answer)).not.toContain('"point":');
      expect(JSON.stringify(h.traced())).not.toContain('Above are icon search results');
    });

    it('a repeat of the picking round gives the same measure task and asks no model again', async () => {
      const h = build({ visual: 'zzz rocket', search, picks: ['0'] });
      await h.service.round(EDIT, 0);
      h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: true }] }] } });
      const second = await h.service.round(EDIT, 1, 'task-1');

      await expect(h.service.round(EDIT, 1, 'task-1')).resolves.toEqual(second);

      expect(h.model.ask).toHaveBeenCalledTimes(1);
    });

    it('fails without a retry when the phone\'s checks are missing', async () => {
      const h = build({ visual: 'zzz rocket', search });
      await h.service.round(EDIT, 0);

      await expect(h.service.round(EDIT, 1, 'task-1')).rejects.toMatchObject({ type: 'ai_edit_phone_answer_missing', nonRetryable: true });
    });

    it('no hit the phone saw on a dark background: the Lottie fallback is searched and picked by name', async () => {
      const h = build({ visual: 'zzz rocket', search: { ...search, 'lottie|zzz rocket': [{ id: 'm1', name: 'Rocket anim', url: 'https://cdn.example/m1.mp4' }] }, picks: ['0'] });
      await h.service.round(EDIT, 0);
      h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: false }] }] } });

      const second = await h.service.round(EDIT, 1, 'task-1');

      expect((h.model.ask.mock.calls[0][1] as any).prompt).toContain('These are animation search results, by name.');
      expect(h.cache.store['icon:zzz rocket']).toMatchObject({ id: 'm1', lottie: true });
      expect(second).toEqual({ ask: { kind: 'measure_pictures', items: [{ asset_uuid: 'm1', url: 'https://cdn.example/m1.mp4', lottie: true }] } });
    });

    it('a clip\'s length comes from the phone (else the 2 s default) and goes into the cache with the art', async () => {
      const h = build({ visual: 'zzz clip', effectId: 'animated_clip', search: { 'lottie|zzz clip': [{ id: 'm1', name: 'Clip', url: 'https://cdn.example/m1.mp4' }] }, picks: ['0'] });
      await h.service.round(EDIT, 0);
      await h.service.round(EDIT, 1);
      h.rows.push({ editId: EDIT, stage: 'picture-measures', taskId: 'task-1', request: measures('m1', { lottie: true, ms: 2550 }) });
      await h.service.round(EDIT, 2, 'task-1');
      expect(h.cache.store['lottie:zzz clip']).toMatchObject({ id: 'm1', lottie: true, ms: 2550 });

      const none = build({ visual: 'zzz clip', effectId: 'animated_clip', search: { 'lottie|zzz clip': [{ id: 'm1', name: 'Clip', url: 'https://cdn.example/m1.mp4' }] }, picks: ['0'] });
      await none.service.round(EDIT, 0);
      await none.service.round(EDIT, 1);
      none.rows.push({ editId: EDIT, stage: 'picture-measures', taskId: 'task-1', request: measures('m1', { lottie: true }) });
      await none.service.round(EDIT, 2, 'task-1');
      expect(none.stateOf()?.measures.m1.ms).toBe(2000);
    });
  });

  describe('failures leave the picture out (Q10 b), never cached', () => {
    it('an IconScout search that fails three times leaves the picture out and asks no checks', async () => {
      const h = build({ visual: 'zzz rocket', search: { 'icon|zzz rocket': 'error' } });

      await expect(h.service.round(EDIT, 0)).resolves.toEqual({ ask: null });

      expect(h.iconscout.searchItems).toHaveBeenCalledTimes(3);
      expect(h.stateOf()?.failed).toEqual({ 'icon:zzz rocket': 'search' });
      await expect(h.service.round(EDIT, 1)).resolves.toEqual({ ask: null });
      expect(h.cache.store['icon:zzz rocket']).toBeUndefined();
    });

    it('a pick call that fails three times leaves the picture out; nothing is measured, nothing cached', async () => {
      const h = build({ visual: 'zzz rocket', search: { 'icon|zzz rocket': [hit('a')] }, picks: [new Error('down'), new Error('down'), new Error('down')] });
      await h.service.round(EDIT, 0);
      h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: true }] }] } });

      await expect(h.service.round(EDIT, 1, 'task-1')).resolves.toEqual({ ask: null });

      expect(h.model.ask).toHaveBeenCalledTimes(3);
      expect(h.stateOf()).toMatchObject({ phase: 'measured', failed: { 'icon:zzz rocket': 'call' } });
      expect(h.cache.store['icon:zzz rocket']).toBeUndefined();
    });

    it('a pick that works on the second try is used', async () => {
      const h = build({ visual: 'zzz rocket', search: { 'icon|zzz rocket': [hit('a')] }, picks: [new Error('down'), '0'] });
      await h.service.round(EDIT, 0);
      h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: true }] }] } });

      await h.service.round(EDIT, 1, 'task-1');

      expect(h.cache.store['icon:zzz rocket']).toMatchObject({ id: 'a' });
    });

    it('a visual no result fits is cached as none (the sim caches that too) and is not measured', async () => {
      const h = build({ visual: 'zzz rocket', search: {} });
      await h.service.round(EDIT, 0);

      await expect(h.service.round(EDIT, 1)).resolves.toEqual({ ask: null });

      expect(h.cache.store['icon:zzz rocket']).toBeNull();
      expect(h.stateOf()).toMatchObject({ phase: 'measured', assets: { 'icon:zzz rocket': null } });
    });
  });

  it('keeps no prompt or answer in the trace rows of the step (codes and counts only)', async () => {
    const h = build({ visual: 'zzz rocket', search: { 'icon|zzz rocket': [hit('a')] }, picks: ['0'] });
    await h.service.round(EDIT, 0);
    h.rows.push({ editId: EDIT, stage: 'icon-checks', taskId: 'task-1', request: { checks: [{ picture_id: 'e17', query: 'zzz rocket', hits: [{ uuid: 'a', visible: true }] }] } });
    await h.service.round(EDIT, 1, 'task-1');

    expect(h.traced().map((t: any) => t.payload.decision)).toEqual(['pictures_search', 'pictures_picked']);
    expect(JSON.stringify(h.traced())).not.toContain('Above are icon search results');
  });
});

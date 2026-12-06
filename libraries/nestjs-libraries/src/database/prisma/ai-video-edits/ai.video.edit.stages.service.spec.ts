// TS2-01 (ai.video-editing, flow v2): the hand-over routes' service and the poll answer. In-memory stage rows, a fake workflow
// engine and a fake edit repository; needs no database and no Nest.
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { AiVideoEditStagesService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stages.service';
import { AI_EDIT_STAGE_SIGNAL } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';

const ORG = 'org-1';
const EDIT = 'edit-1';

interface Row {
  editId: string;
  stage: string;
  taskId: string;
  request: unknown;
  answer: unknown;
  createdAt: Date;
}

const build = (
  over: { request?: unknown; status?: string; signalFails?: boolean; base?: Record<string, unknown>; words?: unknown; answers?: { labels?: string | Error; warmup?: string | Error } } = {}
) => {
  const rows: Row[] = [];
  let tick = 0;
  const same = (r: Row, e: string, s: string, t: string) => r.editId === e && r.stage === s && r.taskId === t;
  const stages = {
    rows,
    find: jest.fn(async (e: string, s: string, t: string) => rows.find((r) => same(r, e, s, t)) ?? null),
    list: jest.fn(async (e: string) => rows.filter((r) => r.editId === e)),
    create: jest.fn(async (d: any) => {
      if (rows.some((r) => same(r, d.editId, d.stage, d.taskId))) {
        return null;
      }
      const row = { ...d, answer: d.answer ?? null, createdAt: new Date(1000 * ++tick) };
      rows.push(row);
      return row;
    }),
    put: jest.fn(async (d: Omit<Row, 'createdAt'>) => {
      const at = rows.findIndex((r) => same(r, d.editId, d.stage, d.taskId));
      if (at >= 0) {
        rows[at] = { ...rows[at], ...d };
      } else {
        rows.push({ ...d, createdAt: new Date(1000 * ++tick) });
      }
    }),
    setAnswer: jest.fn(async (e: string, s: string, t: string, answer: unknown) => {
      rows.find((r) => same(r, e, s, t))!.answer = answer;
    }),
    remove: jest.fn(async (e: string, s: string, t: string) => {
      const i = rows.findIndex((r) => same(r, e, s, t));
      if (i >= 0) {
        rows.splice(i, 1);
      }
    }),
  };
  const edit = {
    id: EDIT,
    organizationId: ORG,
    status: over.status ?? 'PLANNING',
    sessionId: 'session-1',
    words: over.words ?? null,
    request: over.request ?? { flow: 'v2' },
  };
  const edits = { getEdit: jest.fn(async (org: string, id: string) => (org === ORG && id === EDIT ? edit : null)) };
  const base = { id: EDIT, status: edit.status, cost: 10, ...(over.base ?? {}) };
  const svc = { get: jest.fn(async () => base) };
  const signal = jest.fn(async () => {
    if (over.signalFails) {
      throw new Error('no workflow');
    }
  });
  const getHandle = jest.fn(() => ({ signal }));
  const temporal = { client: { getRawClient: () => ({ workflow: { getHandle } }) } };
  // the model: the answer (or error) of the label call and of the warm-up call, told apart by their prompts
  const anthropic = {
    askText: jest.fn(async (request: { prompt: string }) => {
      const next = request.prompt.includes('OPENING WORDS') ? over.answers?.warmup : over.answers?.labels;
      if (next === undefined || next instanceof Error) {
        throw next ?? new Error('no answer left');
      }
      return next;
    }),
  };
  const trace = { record: jest.fn(async () => undefined) };
  const model = new AiVideoEditModelService(stages as any, anthropic as any, trace as any);
  const service = new AiVideoEditStagesService(stages as any, edits as any, svc as any, temporal as any, model, trace as any);
  return { service, stages, rows, signal, getHandle, svc, anthropic, trace, edit };
};

const clef = { task_id: 'clef-1', source_duration_s: 30, windows: [{ t0_s: 0, t1_s: 10, upload_id: 'u1' }] };

describe('ai.video-editing flow v2: hand-over routes', () => {
  it('stores the request, signals the workflow once and answers accepted', async () => {
    const h = build();
    await expect(h.service.accept(ORG, EDIT, 'clef-windows', clef)).resolves.toEqual({ accepted: true });
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ stage: 'clef-windows', taskId: 'clef-1', request: clef });
    expect(h.getHandle).toHaveBeenCalledWith(`ai_video_edit_${EDIT}`);
    expect(h.signal).toHaveBeenCalledTimes(1);
    expect(h.signal).toHaveBeenCalledWith(AI_EDIT_STAGE_SIGNAL, { stage: 'clef-windows', taskId: 'clef-1' });
  });

  it('answers a repeat from the stored row and does not signal or store again', async () => {
    const h = build();
    await h.service.accept(ORG, EDIT, 'clef-windows', clef);
    await expect(h.service.accept(ORG, EDIT, 'clef-windows', { ...clef, source_duration_s: 99 })).resolves.toEqual({ accepted: true });
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].request).toEqual(clef);
    expect(h.signal).toHaveBeenCalledTimes(1);
  });

  it('keeps a hand-over per task id: another task id is a new one', async () => {
    const h = build();
    await h.service.accept(ORG, EDIT, 'icon-checks', { task_id: 'i1', checks: [] });
    await h.service.accept(ORG, EDIT, 'icon-checks', { task_id: 'i2', checks: [] });
    expect(h.rows).toHaveLength(2);
    expect(h.signal).toHaveBeenCalledTimes(2);
  });

  it('uses an empty task id for a stage without one', async () => {
    const h = build();
    await h.service.accept(ORG, EDIT, 'sound-request', { duration_s: 50, voice_lufs: -20 });
    expect(h.rows[0].taskId).toBe('');
    expect(h.signal).toHaveBeenCalledWith(AI_EDIT_STAGE_SIGNAL, { stage: 'sound-request', taskId: '' });
  });

  it('refuses another workspace edit with 404 EDIT_NOT_FOUND', async () => {
    const h = build();
    await expect(h.service.accept('other-org', EDIT, 'clef-windows', clef)).rejects.toMatchObject({ status: 404 });
    expect(h.rows).toHaveLength(0);
  });

  it('refuses an edit of today flow with 400 EDIT_NOT_FLOW_V2, for every route', async () => {
    for (const request of [{}, { flow: undefined }, { flow: null }]) {
      const h = build({ request });
      await expect(h.service.accept(ORG, EDIT, 'plan-request', { cuts: {} } as any)).rejects.toMatchObject({ status: 400 });
      await expect(h.service.gate(ORG, EDIT, { gate: 'check_cuts', ok: true, fails: [] })).rejects.toMatchObject({ status: 400 });
      await expect(h.service.labelPauses(ORG, EDIT, { phantom_word_idx: [], pauses: [] })).rejects.toMatchObject({ status: 400 });
      expect(h.rows).toHaveLength(0);
      expect(h.signal).not.toHaveBeenCalled();
    }
  });

  it('refuses an edit that has ended with 409 EDIT_ENDED', async () => {
    const h = build({ status: 'FAILED' });
    await expect(h.service.accept(ORG, EDIT, 'clef-windows', clef)).rejects.toMatchObject({ status: 409 });
  });

  it('removes the row when the signal cannot be sent, so the phone can send it again', async () => {
    const h = build({ signalFails: true });
    await expect(h.service.accept(ORG, EDIT, 'clef-windows', clef)).rejects.toMatchObject({ status: 503 });
    expect(h.rows).toHaveLength(0);
  });

  it('answers go render for a passed gate and stop for a failed one, once each', async () => {
    const h = build();
    await expect(h.service.gate(ORG, EDIT, { gate: 'check_cuts', ok: true, fails: [] })).resolves.toEqual({ go: 'render' });
    await expect(h.service.gate(ORG, EDIT, { gate: 'check_cuts', ok: false, fails: ['x'] })).resolves.toEqual({ go: 'render' });
    expect(h.signal).toHaveBeenCalledTimes(1);

    const failed = build();
    await expect(failed.service.gate(ORG, EDIT, { gate: 'check_cuts', ok: false, fails: ['x'] })).resolves.toEqual({ go: 'stop' });
  });

  it('makes the pause labels at once, keeps the answer and answers a repeat from it', async () => {
    const h = build();
    const made = { labels: { '1': 'breath' }, label_notes: [], warmup_words: 0, warmup_note: '' };
    const spy = jest.spyOn(h.service, 'pauseLabels').mockResolvedValue(made);
    const body = { phantom_word_idx: [], pauses: [] };
    await expect(h.service.labelPauses(ORG, EDIT, body)).resolves.toEqual(made);
    await expect(h.service.labelPauses(ORG, EDIT, body)).resolves.toEqual(made);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(h.rows[0]).toMatchObject({ stage: 'pause-labels', answer: made });
    expect(h.signal).not.toHaveBeenCalled();
  });

  it('keeps nothing when the pause labels cannot be made', async () => {
    const h = build();
    // no words yet: 409, and the row that held the request is released so the phone may send it again
    await expect(h.service.labelPauses(ORG, EDIT, { phantom_word_idx: [], pauses: [] })).rejects.toMatchObject({ status: 409 });
    expect(h.rows).toHaveLength(0);
  });

  it('answers 409 STAGE_IN_PROGRESS to a repeat while the first is still being made', async () => {
    const h = build();
    h.rows.push({ editId: EDIT, stage: 'pause-labels', taskId: '', request: {}, answer: null, createdAt: new Date(1) });
    await expect(h.service.labelPauses(ORG, EDIT, { phantom_word_idx: [], pauses: [] })).rejects.toMatchObject({ status: 409 });
  });

  it('answers the stored row of a request that raced the first', async () => {
    const h = build();
    h.stages.find.mockResolvedValueOnce(null);
    h.rows.push({ editId: EDIT, stage: 'clef-windows', taskId: 'clef-1', request: clef, answer: { accepted: true }, createdAt: new Date(1) });
    await expect(h.service.accept(ORG, EDIT, 'clef-windows', clef)).resolves.toEqual({ accepted: true });
    expect(h.signal).not.toHaveBeenCalled();
  });
});

describe('ai.video-editing flow v2: poll answer', () => {
  const row = (stage: string, taskId: string, request: unknown, answer: unknown = null, at = 1): Row => ({
    editId: EDIT,
    stage,
    taskId,
    request,
    answer,
    createdAt: new Date(at),
  });

  it('is the old answer, unchanged, for an edit with no stage rows', async () => {
    const h = build();
    await expect(h.service.poll(ORG, EDIT)).resolves.toEqual({ id: EDIT, status: 'PLANNING', cost: 10 });
  });

  it('leaves a kept render receipt (TSD-07) out of the answer: an edit with only that row answers the old answer', async () => {
    const h = build({ status: 'READY' });
    h.rows.push(row('render_report', 'attempt-1', { attemptId: 'attempt-1', applied: { ratios: {} } }, { ok: true }));
    await expect(h.service.poll(ORG, EDIT)).resolves.toEqual({ id: EDIT, status: 'READY', cost: 10 });

    const working = build();
    working.rows.push(row('progress', '', {}, { stage: 'render' }));
    working.rows.push(row('render_report', 'attempt-1', {}, { ok: true }, 2));
    await expect(working.service.poll(ORG, EDIT)).resolves.toEqual({ id: EDIT, status: 'PLANNING', cost: 10, stage: 'render', phone_task: null });
  });

  it('adds stage and an empty phone_task while the server works', async () => {
    const h = build();
    h.rows.push(row('progress', '', {}, { stage: 'plan_text' }));
    await expect(h.service.poll(ORG, EDIT)).resolves.toEqual({ id: EDIT, status: 'PLANNING', cost: 10, stage: 'plan_text', phone_task: null });
  });

  it('serves the words the server transcribed', async () => {
    const h = build();
    const words = { words: [{ text: 'hi', startMs: 0, endMs: 300, type: 'word' }], segments: [], language: 'eng' };
    h.rows.push(row('words', '', {}, words));
    expect((await h.service.poll(ORG, EDIT)).words).toEqual(words);
  });

  it('serves the open phone task, then none once the phone answered it', async () => {
    const h = build();
    h.rows.push(row('phone_task', 'b1', { kind: 'cut_broll', items: [{ chunk: 'c1' }] }));
    await expect(h.service.poll(ORG, EDIT)).resolves.toMatchObject({
      phone_task: { task_id: 'b1', kind: 'cut_broll', items: [{ chunk: 'c1' }] },
    });
    await h.service.accept(ORG, EDIT, 'broll-results', { task_id: 'b1', clips: [] } as any);
    expect((await h.service.poll(ORG, EDIT)).phone_task).toBeNull();
    h.rows.push(row('phone_task', 'i1', { kind: 'check_icons', items: [] }, null, 99));
    expect((await h.service.poll(ORG, EDIT)).phone_task).toMatchObject({ task_id: 'i1', kind: 'check_icons' });
  });

  it('serves the newest phone task, and none for an unknown kind or an ended edit', async () => {
    const h = build();
    h.rows.push(row('phone_task', 'a', { kind: 'measure_pictures', items: [] }, null, 1));
    h.rows.push(row('phone_task', 'b', { kind: 'measure_openings', items: [{ file_id: 'm1' }] }, null, 2));
    expect((await h.service.poll(ORG, EDIT)).phone_task).toMatchObject({ task_id: 'b', kind: 'measure_openings' });

    const odd = build();
    odd.rows.push(row('phone_task', 'x', { kind: 'mix_check', items: [] }));
    expect((await odd.service.poll(ORG, EDIT)).phone_task).toBeNull();

    const ended = build({ status: 'FAILED' });
    ended.rows.push(row('phone_task', 'x', { kind: 'cut_broll', items: [] }));
    expect((await ended.service.poll(ORG, EDIT)).phone_task).toBeNull();
  });

  it('serves the plan before the render, the sound and the error code', async () => {
    const h = build();
    h.rows.push(row('plan', '', {}, { level: 'basic', items: [] }));
    h.rows.push(row('sound', '', {}, { seed: 7, effects: [], music: null, inhales_ducked_s: [] }));
    h.rows.push(row('error', '', {}, { code: 'gate_failed' }));
    const view = await h.service.poll(ORG, EDIT);
    expect(view.plan).toEqual({ level: 'basic', items: [] });
    expect(view.sound).toMatchObject({ seed: 7 });
    expect(view.error).toBe('gate_failed');
  });

  it('serves the stored text for the customer as the error when the failing step wrote one', async () => {
    const text = 'This edit did not pass its quality check, so it was stopped before rendering. Credits are given back.';
    const h = build({ status: 'FAILED' });
    h.rows.push(row('error', '', {}, { code: 'gate_stopped', message: text }));
    const view = await h.service.poll(ORG, EDIT);
    expect(view.error).toBe(text);
  });

  it('keeps the READY plan of the old answer when there is one', async () => {
    const h = build({ status: 'READY', base: { plan: { ready: true } } });
    h.rows.push(row('plan', '', {}, { early: true }));
    expect((await h.service.poll(ORG, EDIT)).plan).toEqual({ ready: true });
  });
});

describe('ai.video-editing flow v2: pause labels (TS2-06)', () => {
  const word = (i: number, w: string, start_ms: number, end_ms: number) => ({ i, w, start_ms, end_ms });
  const words = [word(0, 'okay', 0, 300), word(1, 'so', 340, 600), word(2, 'hello', 1100, 1500), word(3, 'there.', 1520, 2000), word(4, 'Next', 3000, 3300)];
  // the opening has a 0.5 s gap after "so" (a warm-up question) and one inner pause (n 2, after "there.")
  const body = {
    phantom_word_idx: [],
    pauses: [
      { n: 1, kind: 'start' as const, before: null, after: 0, edge0_ms: 0, edge1_ms: 0, length_ms: 0 },
      { n: 2, kind: 'pause' as const, before: 3, after: 4, edge0_ms: 2000, edge1_ms: 3000, length_ms: 1000 },
    ],
  };
  const slides = { activity_map: [{ type: 'slide_change', start_ms: 2900 }], chapters: [{ start_ms: 0 }] };

  it('asks the label call and the warm-up call, and answers what the model said', async () => {
    const h = build({
      words,
      request: { flow: 'v2', ...slides },
      answers: { labels: '{"pauses": [{"n": 2, "label": "topic_change"}]}', warmup: '{"warmup": "yes"}' },
    });
    const made = await h.service.labelPauses(ORG, EDIT, body);
    expect(made).toEqual({
      labels: { '2': 'topic_change' },
      label_notes: [],
      warmup_words: 2,
      warmup_note: 'opening "okay so": a warm-up, cut with its pause',
    });
    expect(h.anthropic.askText).toHaveBeenCalledTimes(2);
    const calls = h.anthropic.askText.mock.calls as unknown as [{ model: string; effort: string; prompt: string }][];
    const prompts = calls.map(([request]) => request.prompt);
    expect(calls.map(([request]) => request)).toEqual([
      expect.objectContaining({ model: 'claude-haiku-5-5', effort: 'high' }),
      expect.objectContaining({ model: 'claude-haiku-5-5', effort: 'high' }),
    ]);
    expect(prompts.find((p) => p.includes('PAUSES (number'))).toContain('2 (1.0 s): "okay so hello there. ‖ Next" [question before: no; sentence ends before: yes; slide change here: yes]');
    expect(prompts.find((p) => p.includes('OPENING WORDS'))).toContain('OPENING WORDS (then a pause): "okay so"');
  });

  it('keeps each answer per prompt and traces the prompt and the answer, not the log', async () => {
    const h = build({ words, answers: { labels: '{"pauses": [{"n": 2, "label": "emphasis"}]}', warmup: '{"warmup": "no"}' } });
    await h.service.labelPauses(ORG, EDIT, body);
    expect(h.rows.filter((r) => r.stage === 'model_answer')).toHaveLength(2);
    expect(h.trace.record.mock.calls.some(([, entry]: any[]) => entry.step === 'pause_labels' && entry.kind === 'input' && typeof entry.payload.prompt === 'string')).toBe(true);
    // the phone sends it again after a restart: the stored answers are used, no second model call
    h.rows.splice(h.rows.findIndex((r) => r.stage === 'pause-labels'), 1);
    await expect(h.service.labelPauses(ORG, EDIT, body)).resolves.toMatchObject({ labels: { '2': 'emphasis' }, warmup_words: 0 });
    expect(h.anthropic.askText).toHaveBeenCalledTimes(2);
  });

  it('answers no labels and no warm-up when the model fails, naming the error class only', async () => {
    const boom = new Error('secret words in the message');
    boom.name = 'APIConnectionError';
    const h = build({ words, answers: { labels: boom, warmup: boom } });
    const made = (await h.service.labelPauses(ORG, EDIT, body)) as any;
    expect(made.labels).toBeNull();
    expect(made.warmup_words).toBe(0);
    expect(made.label_notes).toEqual(['pause labels: no model answer (APIConnectionError); the punctuation rules are used']);
    expect(made.warmup_note).toBe('opening "okay so": no valid answer (no model answer (APIConnectionError)), kept');
    expect(JSON.stringify(made)).not.toContain('secret');
  });

  it('traces the candidates of each pause and of the warm-up (TSD-05): numbers and codes, no words; the answer carries none', async () => {
    const h = build({ words, answers: { labels: '{"pauses": [{"n": 2, "label": "drama"}]}', warmup: '{"warmup": "yes"}' } });
    const made = await h.service.labelPauses(ORG, EDIT, body);

    expect(made).toEqual({
      labels: { '2': 'sentence_end' },
      label_notes: ["pause 2: label 'drama' is not in the list, sentence_end used"],
      warmup_words: 2,
      warmup_note: 'opening "okay so": a warm-up, cut with its pause',
    });
    const candidates = h.trace.record.mock.calls
      .map(([, entry]: any[]) => entry)
      .filter((entry: any) => entry.step === 'pause_labels' && entry.kind === 'decision' && entry.payload?.decision === 'candidates');
    expect(candidates).toHaveLength(1);
    expect(candidates[0].payload).toMatchObject({ editId: EDIT });
    const rows = candidates[0].payload.rows;
    expect(rows.map((r: any) => [r.point, r.subject.n ?? null, r.picked])).toEqual([
      ['pause_label', 1, null],
      ['pause_label', 2, 'sentence_end'],
      ['pause_warmup', null, '2'],
    ]);
    expect(rows[1].candidates).toEqual([{ id: 'sentence_end', ok: true, reason: 'not_a_label', detail: { given: 'drama' } }]);
    expect(rows[1].subject.end_punct).toBe('.');
    expect(JSON.stringify(rows)).not.toContain('okay');
    expect(JSON.stringify(rows)).not.toContain('hello');
    expect(JSON.stringify(h.rows.find((r) => r.stage === 'pause-labels')!.answer)).not.toContain('"point":');
  });

  it('answers 400 for a pause that points outside the words, and keeps nothing', async () => {
    const h = build({ words });
    const bad = { phantom_word_idx: [], pauses: [{ ...body.pauses[1], before: 40 }] };
    await expect(h.service.labelPauses(ORG, EDIT, bad)).rejects.toMatchObject({ status: 400 });
    expect(h.rows).toHaveLength(0);
    expect(h.anthropic.askText).not.toHaveBeenCalled();
  });
});

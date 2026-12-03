// TS2-08 (ai.video-editing, flow v2): the model call shared by the pause-label route and the workflow's steps. In-memory stage rows, a fake
// model and a recording trace; needs no database, no Nest and no network.
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { AI_EDIT_V2_LLM } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';

const EDIT = { id: 'edit-1', sessionId: 'session-1' };

const build = (answers: (string | Error)[]) => {
  const rows: { editId: string; stage: string; taskId: string; request: unknown; answer: unknown }[] = [];
  const stages = {
    find: jest.fn(async (e: string, s: string, t: string) => rows.find((r) => r.editId === e && r.stage === s && r.taskId === t) ?? null),
    put: jest.fn(async (d: (typeof rows)[number]) => {
      rows.push(d);
    }),
  };
  const anthropic = {
    askText: jest.fn(async () => {
      const next = answers.shift() ?? new Error('no answer left');
      if (next instanceof Error) {
        throw next;
      }
      return next;
    }),
  };
  const trace = { record: jest.fn(async () => undefined) };
  const service = new AiVideoEditModelService(stages as any, anthropic as any, trace as any);
  const traced = () => trace.record.mock.calls.map((c: any[]) => c[1]);
  return { service, rows, anthropic, traced };
};

const call = { step: 'text' as const, call: 'text', prompt: 'the prompt', timeoutMs: 1234 };

describe('the model call', () => {
  it('asks Haiku with the v2 settings and the step\'s time limit, keeps the answer per prompt and traces the prompt and the answer', async () => {
    const h = build(['an answer']);

    await expect(h.service.ask(EDIT, call)).resolves.toBe('an answer');

    expect(h.anthropic.askText).toHaveBeenCalledWith({ ...AI_EDIT_V2_LLM, prompt: 'the prompt', timeoutMs: 1234 }, expect.any(Array));
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ editId: 'edit-1', stage: 'model_answer', request: { call: 'text' }, answer: { text: 'an answer' } });
    expect(h.rows[0].taskId).toMatch(/^[0-9a-f]{16}$/);
    expect(h.traced()).toEqual([
      expect.objectContaining({ step: 'text', kind: 'input', payload: expect.objectContaining({ prompt: 'the prompt', call: 'text', editId: 'edit-1' }) }),
      expect.objectContaining({ step: 'text', kind: 'output', ok: true, payload: expect.objectContaining({ answer: 'an answer' }) }),
    ]);
  });

  it('answers the same prompt from the kept answer, with no second call', async () => {
    const h = build(['an answer']);
    await h.service.ask(EDIT, call);

    await expect(h.service.ask(EDIT, call)).resolves.toBe('an answer');
    await expect(h.service.ask(EDIT, { ...call, prompt: 'another prompt' })).rejects.toThrow('no answer left');

    expect(h.anthropic.askText).toHaveBeenCalledTimes(2);
    expect(h.traced().filter((e) => e.payload.cached)).toHaveLength(1);
  });

  it('throws a failed call as it came and traces its error class, never its message', async () => {
    const boom = new Error('secret words in the message');
    boom.name = 'APIConnectionError';
    const h = build([boom]);

    await expect(h.service.ask(EDIT, call)).rejects.toBe(boom);

    expect(h.rows).toHaveLength(0);
    expect(h.traced()[h.traced().length - 1]).toMatchObject({ kind: 'error', ok: false, payload: { error_class: 'APIConnectionError' } });
    expect(JSON.stringify(h.traced())).not.toContain('secret');
  });

  it('keeps no answer the step refuses, so the next try asks again with the same request', async () => {
    const h = build(['bad', 'good']);
    const accept = (text: string) => {
      if (text !== 'good') {
        throw new SyntaxError('no');
      }
    };

    await expect(h.service.ask(EDIT, { ...call, accept })).rejects.toBeInstanceOf(SyntaxError);
    expect(h.rows).toHaveLength(0);
    await expect(h.service.ask(EDIT, { ...call, accept })).resolves.toBe('good');

    expect(h.anthropic.askText).toHaveBeenCalledTimes(2);
    expect(h.rows).toHaveLength(1);
  });
});

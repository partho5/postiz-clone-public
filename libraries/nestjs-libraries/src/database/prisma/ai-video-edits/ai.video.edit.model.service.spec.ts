// TS2-08 (ai.video-editing, flow v2): the model call shared by the pause-label route and the workflow's steps. In-memory stage rows, a fake
// model and a recording trace; needs no database, no Nest and no network.
import { createHash } from 'crypto';
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { AI_EDIT_V2_LLM } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { AiCostService } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';
import { LlmUsage, llmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';

const EDIT = { id: 'edit-1', sessionId: 'session-1', organizationId: 'org-1', userId: 'user-1', aiCaptionId: 'cap-1' };

const sha16 = (input: unknown) =>
  createHash('sha256')
    .update(typeof input === 'string' ? input : JSON.stringify(input), 'utf8')
    .digest('hex')
    .slice(0, 16);

const build = (
  answers: (string | Error)[],
  opts: {
    withAiCost?: boolean;
    withMuse?: boolean;
    museAnswers?: (string | Error)[];
    museModel?: string;
  } = {}
) => {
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
  const costRows: any[] = [];
  const aiCost = opts.withAiCost
    ? new AiCostService({
        createMany: jest.fn(async (batch: any[]) => {
          costRows.push(...batch);
        }),
      } as any)
    : undefined;
  const museAnswers = opts.museAnswers ?? [];
  const muse = opts.withMuse
    ? {
        askText: jest.fn(async (request: { model?: string; prompt: string }, usage?: LlmUsage[]) => {
          const next = museAnswers.shift() ?? new Error('no muse answer left');
          const model = opts.museModel ?? request.model ?? 'muse-ember-1.1';
          usage?.push(
            llmUsage({
              model,
              reported: next instanceof Error ? undefined : { prompt_tokens: 1000, completion_tokens: 200, prompt_tokens_details: { cached_tokens: 200 } },
              inputChars: request.prompt.length,
              startedAt: Date.now(),
              ok: !(next instanceof Error),
            })
          );
          if (next instanceof Error) {
            throw next;
          }
          return next;
        }),
      }
    : undefined;
  const service = opts.withMuse
    ? new AiVideoEditModelService(stages as any, anthropic as any, trace as any, aiCost, muse as any)
    : opts.withAiCost
      ? new AiVideoEditModelService(stages as any, anthropic as any, trace as any, aiCost)
      : new AiVideoEditModelService(stages as any, anthropic as any, trace as any);
  const traced = () => trace.record.mock.calls.map((c: any[]) => c[1]);
  return { service, rows, anthropic, muse, costRows, traced };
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

  it('works with the 4-arg constructor and keeps Anthropic SHA cache keys byte-identical', async () => {
    const h = build(['a1', 'a2', 'a3'], { withAiCost: true });
    const images = [{ label: 'img-1', url: 'https://example.com/1.png' }];

    await h.service.ask(EDIT, call);
    await h.service.ask(EDIT, { ...call, provider: 'anthropic', model: AI_EDIT_V2_LLM.model, effort: AI_EDIT_V2_LLM.effort, system: '   ' });
    await h.service.ask(EDIT, { ...call, images });
    await h.service.ask(EDIT, { ...call, disableThinking: true });

    expect(h.anthropic.askText).toHaveBeenCalledTimes(3);
    expect(h.rows.map((r) => r.taskId)).toEqual([
      sha16('the prompt'),
      sha16(['the prompt', images]),
      sha16(['the prompt', 'no_think']),
    ]);
  });

  it('produces distinct SHA cache keys when provider, model, effort, or system differ', async () => {
    const h = build(['a1', 'a2', 'a3', 'a4', 'a5'], { withMuse: true, museAnswers: ['m1', 'm2', 'm3', 'm4', 'm5'] });

    await h.service.ask(EDIT, call);
    await h.service.ask(EDIT, { ...call, model: 'claude-sonnet-5-5' });
    await h.service.ask(EDIT, { ...call, effort: 'low' });
    await h.service.ask(EDIT, { ...call, system: 'sys-a' });
    await h.service.ask(EDIT, { ...call, system: 'sys-b' });

    await h.service.ask(EDIT, { ...call, provider: 'meta' });
    await h.service.ask(EDIT, { ...call, provider: 'meta', model: 'muse-spark-1.3' });
    await h.service.ask(EDIT, { ...call, provider: 'meta', effort: 'high' });
    await h.service.ask(EDIT, { ...call, provider: 'meta', system: 'sys-a' });
    await h.service.ask(EDIT, { ...call, provider: 'meta', system: 'sys-b' });

    const taskIds = h.rows.map((r) => r.taskId);
    expect(taskIds).toHaveLength(10);
    expect(new Set(taskIds).size).toBe(10);
    expect(taskIds[0]).toBe(sha16('the prompt'));
    expect(h.anthropic.askText).toHaveBeenCalledTimes(5);
    expect(h.muse!.askText).toHaveBeenCalledTimes(5);
  });

  it('routes provider meta to MuseChatService, records priced AiCost rows, and keeps text out of traces', async () => {
    const h = build([], { withAiCost: true, withMuse: true, museAnswers: ['secret-meta-output'] });
    const metaCall = {
      step: 'html_animation' as const,
      call: 'html_animation',
      provider: 'meta' as const,
      model: 'muse-ember-1.1',
      system: 'secret-system-text',
      prompt: 'secret-prompt-text',
      effort: 'high' as const,
      timeoutMs: 5000,
    };

    await expect(h.service.ask(EDIT, metaCall)).resolves.toBe('secret-meta-output');
    await expect(h.service.ask(EDIT, metaCall)).resolves.toBe('secret-meta-output');

    expect(h.anthropic.askText).not.toHaveBeenCalled();
    expect(h.muse!.askText).toHaveBeenCalledTimes(1);
    expect(h.muse!.askText).toHaveBeenCalledWith(
      { model: 'muse-ember-1.1', system: 'secret-system-text', prompt: 'secret-prompt-text', effort: 'high' },
      expect.any(Array)
    );
    expect(h.costRows).toHaveLength(1);
    expect(h.costRows[0]).toMatchObject({
      area: 'video_edit',
      step: 'html_animation',
      call: 'html_animation',
      model: 'muse-ember-1.1',
      provider: 'meta',
      priced: true,
      editId: 'edit-1',
      captionId: 'cap-1',
      organizationId: 'org-1',
      userId: 'user-1',
      inputTokens: 1000,
      outputTokens: 200,
      cachedTokens: 200,
      ok: true,
    });
    const serialized = JSON.stringify(h.traced());
    expect(serialized).not.toContain('secret-system-text');
    expect(serialized).not.toContain('secret-prompt-text');
    expect(serialized).not.toContain('secret-meta-output');
    expect(h.traced()).toEqual([
      expect.objectContaining({
        step: 'html_animation',
        kind: 'input',
        payload: expect.objectContaining({ provider: 'meta', model: 'muse-ember-1.1', effort: 'high', prompt_chars: 18, system_chars: 18 }),
      }),
      expect.objectContaining({
        step: 'html_animation',
        kind: 'output',
        ok: true,
        payload: expect.objectContaining({ provider: 'meta', model: 'muse-ember-1.1', answer_chars: 18 }),
      }),
      expect.objectContaining({
        step: 'html_animation',
        kind: 'output',
        ok: true,
        payload: expect.objectContaining({ provider: 'meta', model: 'muse-ember-1.1', answer_chars: 18, cached: true }),
      }),
    ]);
  });

  it('throws cleanly when provider meta is requested without MuseChatService', async () => {
    const h = build(['should-not-be-called'], { withAiCost: true });

    await expect(
      h.service.ask(EDIT, { ...call, provider: 'meta', system: 'secret-system', prompt: 'secret-prompt' })
    ).rejects.toThrow(/MuseChatService/);

    expect(h.anthropic.askText).not.toHaveBeenCalled();
    expect(h.rows).toHaveLength(0);
    expect(h.costRows).toHaveLength(0);
    expect(h.traced()).toHaveLength(0);
  });
});

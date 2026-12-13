// AI cost ledger (TCL-02): every AI call of video editing writes its cost row. The v2 model call (one row for a call, none
// for a kept answer, one with ok false for a failed call) and the Clef clip call (one usage entry per call made, the try
// again too). Fakes only; needs no database, no Nest and no network.
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { ClefOmniClient } from '@gitroom/nestjs-libraries/ai-video-edit/clef.omni.client';
import { llmUsage, LlmUsage } from '@gitroom/nestjs-libraries/ai-video-edit/llm.usage';

const EDIT = { id: 'edit-1', sessionId: 'session-1', organizationId: 'org-1', userId: 'user-1', aiCaptionId: 'cap-1' };

const buildModel = (answers: (string | Error)[]) => {
  const rows: any[] = [];
  const stages = {
    find: jest.fn(async (e: string, s: string, t: string) => rows.find((r) => r.editId === e && r.stage === s && r.taskId === t) ?? null),
    put: jest.fn(async (d: any) => {
      rows.push(d);
    }),
  };
  const anthropic = {
    askText: jest.fn(async (request: { model: string; prompt: string }, usage: LlmUsage[]) => {
      const next = answers.shift() ?? new Error('no answer left');
      usage.push(llmUsage({ model: request.model, reported: next instanceof Error ? undefined : { input_tokens: 100, output_tokens: 10 }, inputChars: request.prompt.length, startedAt: Date.now(), ok: !(next instanceof Error) }));
      if (next instanceof Error) {
        throw next;
      }
      return next;
    }),
  };
  const aiCost = { record: jest.fn(async () => undefined) };
  const service = new AiVideoEditModelService(stages as any, anthropic as any, { record: jest.fn(async () => undefined) } as any, aiCost as any);
  return { service, aiCost };
};

const call = { step: 'text' as const, call: 'text', prompt: 'the prompt', timeoutMs: 1234 };

describe('ai cost ledger: the v2 model call', () => {
  it('writes one row for a call, with the edit, caption, account and user', async () => {
    const h = buildModel(['an answer']);
    await h.service.ask(EDIT, call);
    expect(h.aiCost.record).toHaveBeenCalledTimes(1);
    expect(h.aiCost.record).toHaveBeenCalledWith(
      'video_edit',
      'text',
      [expect.objectContaining({ model: 'claude-haiku-5-5', input_tokens: 100, output_tokens: 10, ok: true })],
      { editId: 'edit-1', captionId: 'cap-1', organizationId: 'org-1', userId: 'user-1', call: 'text' }
    );
  });

  it('writes no row for an answer read from the kept answer', async () => {
    const h = buildModel(['an answer']);
    await h.service.ask(EDIT, call);
    await h.service.ask(EDIT, call);
    expect(h.aiCost.record).toHaveBeenCalledTimes(1);
  });

  it('writes a row with ok false for a failed call, and still throws', async () => {
    const h = buildModel([new Error('down')]);
    await expect(h.service.ask(EDIT, call)).rejects.toThrow('down');
    expect(h.aiCost.record).toHaveBeenCalledWith('video_edit', 'text', [expect.objectContaining({ ok: false })], expect.objectContaining({ editId: 'edit-1' }));
  });
});

describe('ai cost ledger: the Clef clip call', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acc';
    process.env.CLOUDFLARE_AI_TOKEN = 'tok';
  });
  afterEach(() => {
    process.env = { ...env };
  });

  const client = (responses: Array<{ ok: boolean; status: number; json?: unknown }>) => {
    const c = new ClefOmniClient() as any;
    c.fetchImpl = jest.fn(async () => {
      const r = responses.shift()!;
      return { ok: r.ok, status: r.status, json: async () => r.json };
    });
    c.sleepImpl = jest.fn(async () => undefined);
    c.isConfigured = () => true;
    return c as ClefOmniClient;
  };

  it('gives one usage entry for an answered call, with the tokens the answer reports', async () => {
    const usage: LlmUsage[] = [];
    const questions = { q1: { type: 'noul' } } as any;
    const c = client([{ ok: true, status: 200, json: { result: { answers: { q1: { noul: 0.5 } }, usage: { input_tokens: 5000 } } } }]);
    await c.askClip(Buffer.from('v'), 'state', questions, usage);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ model: 'clef-omni', input_tokens: 5000 });
  });

  it('gives an entry for each try when the first one fails', async () => {
    const usage: LlmUsage[] = [];
    const c = client([
      { ok: false, status: 503 },
      { ok: false, status: 503 },
    ]);
    await expect(c.askClip(Buffer.from('v'), 'state', { q1: { type: 'noul' } } as any, usage)).resolves.toBeNull();
    expect(usage).toHaveLength(2);
    expect(usage.every((u) => !u.ok && u.estimated)).toBe(true);
  });
});

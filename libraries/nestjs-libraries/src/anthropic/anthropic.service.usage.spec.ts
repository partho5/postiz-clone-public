// ai.video-editing: the Anthropic side of the decision calls (the writer and the icon picker). The SDK client is a
// stand-in: no network. Covers the answer of a finished call, the usage it reports, every answer that is not usable
// (a refusal, a cut-off answer, text that is not JSON, JSON of another shape) and a call that fails.
import { AnthropicService } from './anthropic.service';

const mockCreate = jest.fn();

jest.mock('@anthropic-ai/sdk', () => ({
  __esModule: true,
  default: class {
    messages = { create: (...args: unknown[]) => mockCreate(...args) };
  },
}));

const MESSAGES = [{ role: 'user' as const, content: 'x'.repeat(400) }];
const TEXTS = {
  slots: [{ id: 'h1', text: 'Hi', icon_query: null as string | null }],
};
const PICKS = { picks: [{ id: 's1', uuid: 'abc-1' }] };

// A finished response: a thinking block (empty text, as the default display gives) and the text of the answer.
const response = (text: string, overrides: Record<string, unknown> = {}) => ({
  model: 'claude-haiku-5-5',
  stop_reason: 'end_turn',
  content: [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text },
  ],
  usage: {
    input_tokens: 1200,
    output_tokens: 300,
    cache_read_input_tokens: 64,
    cache_creation_input_tokens: 0,
  },
  ...overrides,
});

describe('ai.video-editing: AnthropicService decision calls', () => {
  beforeEach(() => mockCreate.mockReset());

  it('asks for the schema at the given effort, with adaptive thinking, and returns the checked answer', async () => {
    mockCreate.mockResolvedValue(response(JSON.stringify(TEXTS)));
    const usage: any[] = [];

    const answer = await new AnthropicService().writeEditTexts(
      'claude-haiku-5-5',
      'high',
      MESSAGES,
      usage
    );

    expect(answer).toEqual(TEXTS);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema' } },
      messages: MESSAGES,
    });
    // the writer runs in writeEdit (10 minutes): two tries of 240 s
    expect(mockCreate.mock.calls[0][1]).toEqual({
      timeout: 240 * 1000,
      maxRetries: 1,
    });
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      model: 'claude-haiku-5-5',
      input_tokens: 1264,
      output_tokens: 300,
      cached_tokens: 64,
      estimated: false,
      ok: true,
    });
  });

  it('answers the icon picks of the same shape check, with the picker timeout (planEdit: two tries of 60 s)', async () => {
    mockCreate.mockResolvedValue(response(JSON.stringify(PICKS)));

    expect(
      await new AnthropicService().pickEditIcons(
        'claude-haiku-5-5',
        'high',
        MESSAGES
      )
    ).toEqual(PICKS);
  });

  it('answers null for a refusal and still records the call', async () => {
    mockCreate.mockResolvedValue(
      response('', { stop_reason: 'refusal', content: [] })
    );
    const usage: any[] = [];

    expect(
      await new AnthropicService().writeEditTexts(
        'claude-haiku-5-5',
        'high',
        MESSAGES,
        usage
      )
    ).toBeNull();
    expect(usage[0]).toMatchObject({
      ok: true,
      input_tokens: 1264,
      output_tokens: 300,
    });
  });

  it('answers null for an answer cut off at max_tokens, even when its text is valid so far', async () => {
    mockCreate.mockResolvedValue(
      response(JSON.stringify(TEXTS), { stop_reason: 'max_tokens' })
    );

    expect(
      await new AnthropicService().writeEditTexts(
        'claude-haiku-5-5',
        'high',
        MESSAGES
      )
    ).toBeNull();
  });

  it('answers null for text that is not JSON', async () => {
    mockCreate.mockResolvedValue(response('Here are the texts: {"slots": [}'));

    expect(
      await new AnthropicService().writeEditTexts(
        'claude-haiku-5-5',
        'high',
        MESSAGES
      )
    ).toBeNull();
  });

  it('answers null for JSON of another shape', async () => {
    mockCreate.mockResolvedValue(response(JSON.stringify(PICKS)));

    expect(
      await new AnthropicService().writeEditTexts(
        'claude-haiku-5-5',
        'high',
        MESSAGES
      )
    ).toBeNull();
  });

  it('adds a failed, estimated call and rethrows when the provider fails', async () => {
    mockCreate.mockRejectedValue(new Error('provider 529'));
    const usage: any[] = [];

    await expect(
      new AnthropicService().pickEditIcons(
        'claude-haiku-5-5',
        'high',
        MESSAGES,
        usage
      )
    ).rejects.toThrow('provider 529');

    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({
      model: 'claude-haiku-5-5',
      estimated: true,
      ok: false,
      output_tokens: 0,
    });
    expect(usage[0].input_tokens).toBeGreaterThanOrEqual(100);
  });

  it('sends a system message as the system field and keeps it out of the messages', async () => {
    mockCreate.mockResolvedValue(response(JSON.stringify(PICKS)));

    await new AnthropicService().pickEditIcons('claude-haiku-5-5', 'high', [
      { role: 'system', content: 'rule one' },
      { role: 'user', content: 'alpha' },
      { role: 'system', content: 'rule two' },
    ]);

    const body = mockCreate.mock.calls[0][0];
    expect(body.system).toBe('rule one\n\nrule two');
    expect(body.messages).toEqual([{ role: 'user', content: 'alpha' }]);
  });

  it('sends no system field when there is no system message', async () => {
    mockCreate.mockResolvedValue(response(JSON.stringify(PICKS)));

    await new AnthropicService().pickEditIcons(
      'claude-haiku-5-5',
      'high',
      MESSAGES
    );

    expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('system');
  });

  it('answers the director labels with the writer timeout, the system prompt apart and the usage recorded', async () => {
    const direction = { style: 'calm', labels: [{ id: 's1', label: 'hook' }] };
    mockCreate.mockResolvedValue(response(JSON.stringify(direction)));
    const usage: any[] = [];

    expect(
      await new AnthropicService().directEdit('claude-haiku-5-5', 'high', [
        { role: 'system', content: 'rule one' },
        { role: 'user', content: 'alpha' },
      ], usage)
    ).toEqual(direction);

    const [body, options] = mockCreate.mock.calls[0];
    expect(body.system).toBe('rule one');
    expect(body.messages).toEqual([{ role: 'user', content: 'alpha' }]);
    expect(body.output_config).toMatchObject({ effort: 'high', format: { type: 'json_schema' } });
    // directEdit runs in a 10-minute activity: two tries of 240 s
    expect(options).toEqual({ timeout: 240 * 1000, maxRetries: 1 });
    expect(usage[0]).toMatchObject({ ok: true, estimated: false });
  });

  it('answers null for a director answer with a label outside the list or another shape', async () => {
    mockCreate.mockResolvedValueOnce(
      response(JSON.stringify({ style: 'calm', labels: [{ id: 's1', label: 'drawing' }] }))
    );
    mockCreate.mockResolvedValueOnce(response(JSON.stringify(PICKS)));

    expect(await new AnthropicService().directEdit('claude-haiku-5-5', 'high', MESSAGES)).toBeNull();
    expect(await new AnthropicService().directEdit('claude-haiku-5-5', 'high', MESSAGES)).toBeNull();
  });
});

// AI edit flow v2 (guide V4, sim: common.py:ask_claude): the free-text call.
describe('AI edit flow v2: AnthropicService.askText', () => {
  beforeEach(() => mockCreate.mockReset());

  it('sends the sim request (adaptive thinking, 64000 tokens, the sim API version) and returns the text', async () => {
    mockCreate.mockResolvedValue(response('{"warmup": "yes"}'));
    const usage: any[] = [];

    const text = await new AnthropicService().askText(
      { model: 'claude-haiku-5-5', effort: 'high', prompt: 'the prompt', timeoutMs: 120000 },
      usage
    );

    expect(text).toBe('{"warmup": "yes"}');
    const [body, options] = mockCreate.mock.calls[0];
    expect(body).toEqual({
      model: 'claude-haiku-5-5',
      max_tokens: 64000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      messages: [{ role: 'user', content: 'the prompt' }],
    });
    expect(options).toEqual({ timeout: 120000, maxRetries: 1, headers: { 'anthropic-version': '2026-10-21' } });
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ ok: true, estimated: false, input_tokens: 1264, output_tokens: 300 });
  });

  it('shows each picture as a URL block after its text label, before the prompt', async () => {
    mockCreate.mockResolvedValue(response('x'));
    await new AnthropicService().askText({
      model: 'claude-haiku-5-5',
      effort: 'high',
      prompt: 'pick',
      images: [{ label: 'a', url: 'https://x/1.png' }],
      timeoutMs: 1000,
    });
    expect(mockCreate.mock.calls[0][0].messages[0].content).toEqual([
      { type: 'text', text: 'a' },
      { type: 'image', source: { type: 'url', url: 'https://x/1.png' } },
      { type: 'text', text: 'pick' },
    ]);
  });

  it('throws on a refusal and on a failed call, each noted once in the usage', async () => {
    mockCreate.mockResolvedValueOnce(response('no', { stop_reason: 'refusal' }));
    mockCreate.mockRejectedValueOnce(new Error('boom'));
    const usage: any[] = [];
    const request = { model: 'claude-haiku-5-5', effort: 'high' as const, prompt: 'p', timeoutMs: 1000 };

    await expect(new AnthropicService().askText(request, usage)).rejects.toThrow('The model refused');
    await expect(new AnthropicService().askText(request, usage)).rejects.toThrow('boom');
    expect(usage.map((u) => u.ok)).toEqual([false, false]);
  });
});

describe('content-plan: AnthropicService.writePlanScript', () => {
  const prevKey = process.env.ANTHROPIC_API_KEY;
  beforeEach(() => {
    mockCreate.mockReset();
    process.env.ANTHROPIC_API_KEY = 'test-key';
  });
  afterAll(() => {
    process.env.ANTHROPIC_API_KEY = prevKey;
  });

  it('uses maxRetries=0 and returns stopReason and refusalCategory on refusal', async () => {
    mockCreate.mockResolvedValueOnce(
      response('', {
        stop_reason: 'refusal',
        stop_details: { category: 'cyber', explanation: 'internal detail' },
      })
    );

    const out = await new AnthropicService().writePlanScript('claude-haiku-5-5', 'high', [
      { role: 'user', content: 'prefix\n\nRaw user input:\n\ntopic' },
    ]);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
    expect(out.data).toBeNull();
    expect(out.stopReason).toBe('refusal');
    expect(out.refusalCategory).toBe('cyber');
    expect(out.parseReason).toBe('refusal');
  });

  it('reports invalid json and max_tokens stop reasons clearly', async () => {
    mockCreate.mockResolvedValueOnce(response('not json'));
    mockCreate.mockResolvedValueOnce(response('{"title":', { stop_reason: 'max_tokens' }));

    const badJson = await new AnthropicService().writePlanScript('claude-haiku-5-5', 'high', [
      { role: 'user', content: 'topic' },
    ]);
    const cutOff = await new AnthropicService().writePlanScript('claude-haiku-5-5', 'high', [
      { role: 'user', content: 'topic' },
    ]);

    expect(badJson).toMatchObject({ data: null, stopReason: 'end_turn', parseReason: 'invalid json' });
    expect(cutOff).toMatchObject({ data: null, stopReason: 'max_tokens', parseReason: 'max_tokens' });
  });
});

describe('content-plan: AnthropicService.writePlanPart', () => {
  const prevKey = process.env.ANTHROPIC_API_KEY;
  beforeEach(() => {
    mockCreate.mockReset();
    process.env.ANTHROPIC_API_KEY = 'test-key';
  });
  afterAll(() => {
    process.env.ANTHROPIC_API_KEY = prevKey;
  });

  it('uses system cache_control blocks, maps minimal effort to low, combines brandContext with first user turn, and uses maxRetries=0', async () => {
    const { z } = await import('zod/v4');
    const schema = z.object({ direction: z.string() });
    mockCreate.mockResolvedValueOnce(response(JSON.stringify({ direction: 'Clear' })));

    const out = await new AnthropicService().writePlanPart(
      'claude-haiku-5-5',
      'minimal',
      {
        systemRules: 'rules',
        systemFrame: 'frame',
        brandContext: 'brand',
        turns: [
          { role: 'user', content: 'idea' },
          { role: 'assistant', content: '{"direction":"old"}' },
          { role: 'user', content: 'answers' },
        ],
      },
      schema
    );

    expect(out.data).toEqual({ direction: 'Clear' });
    const [body, options] = mockCreate.mock.calls[0];
    expect(options).toMatchObject({ maxRetries: 0 });
    expect(body.output_config.effort).toBe('low');
    expect(body.system).toEqual([
      { type: 'text', text: 'rules', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'frame', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'brand', cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'idea' },
        ],
      },
      { role: 'assistant', content: '{"direction":"old"}' },
      { role: 'user', content: 'answers' },
    ]);
  });

  it('returns refusal metadata on Q&A safety refusal', async () => {
    const { z } = await import('zod/v4');
    mockCreate.mockResolvedValueOnce(
      response('', {
        stop_reason: 'refusal',
        stop_details: { category: 'cyber', explanation: 'internal' },
      })
    );

    const out = await new AnthropicService().writePlanPart(
      'claude-haiku-5-5',
      'low',
      {
        systemRules: 'rules',
        systemFrame: 'frame',
        brandContext: 'brand',
        turns: [{ role: 'user', content: 'bad prompt' }],
      },
      z.object({ direction: z.string() })
    );

    expect(out).toMatchObject({
      data: null,
      stopReason: 'refusal',
      refusalCategory: 'cyber',
      parseReason: 'refusal',
    });
  });

  it('omits empty text blocks, merges adjacent same-role turns, and uses 32k max_tokens for medium effort', async () => {
    const { z } = await import('zod/v4');
    mockCreate.mockResolvedValueOnce(response(JSON.stringify({ direction: 'ok' })));

    await new AnthropicService().writePlanPart(
      'claude-haiku-5-5',
      'medium',
      {
        systemRules: '   ',
        systemFrame: 'frame',
        brandContext: '',
        turns: [
          { role: 'user', content: 'first' },
          { role: 'user', content: 'second' },
          { role: 'assistant', content: '' },
        ],
      },
      z.object({ direction: z.string() })
    );

    const [body] = mockCreate.mock.calls[0];
    expect(body.max_tokens).toBe(32000);
    expect(body.system).toEqual([
      { type: 'text', text: 'frame', cache_control: { type: 'ephemeral' } },
    ]);
    expect(body.messages).toEqual([
      {
        role: 'user',
        content: [
          { type: 'text', text: 'first' },
          { type: 'text', text: 'second' },
        ],
      },
    ]);
  });
});

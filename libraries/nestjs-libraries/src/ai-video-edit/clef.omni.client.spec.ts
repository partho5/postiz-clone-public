// AI video editing (ai.video-editing): the Clef-omni client with the network stubbed. Covers the request it sends,
// the answers it reads, a refusal, a timeout and the question limit.
import { ClefError, ClefOmniClient, is_advanced_video_emotion_analysis } from './clef.omni.client';
import { ClefQuestion, MAX_QUESTIONS } from './core/edit.perception';

const question = (id: string): ClefQuestion => ({ id, type: 'noul', instruction: 'x' });

const enabledClient = () => {
  const client = new ClefOmniClient();
  client.enabled = true;
  return client;
};

const respond = (body: unknown, status = 200) =>
  jest.fn().mockResolvedValue({
    ok: status < 400,
    status,
    json: async () => body,
  });

describe('ai.video-editing: ClefOmniClient', () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acct';
    process.env.CLOUDFLARE_AI_TOKEN = 'token';
  });

  afterAll(() => {
    process.env = saved;
  });

  it('disables live Clef-omni calls by default via is_advanced_video_emotion_analysis', async () => {
    expect(is_advanced_video_emotion_analysis).toBe(false);
    const client = new ClefOmniClient();
    const fetchMock = respond({ result: { answers: { mood: 'calm' } } });
    client.fetchImpl = fetchMock as any;

    expect(client.isConfigured()).toBe(false);
    await expect(client.ask(Buffer.from('v'), [question('a')])).rejects.toBeInstanceOf(ClefError);
    await expect(
      client.askClip(Buffer.from('clip'), 'state', { q: { type: 'noul', instructions: 'x' } })
    ).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the piece and the questions to the model with the bearer token and reads the answers', async () => {
    const client = enabledClient();
    const fetchMock = respond({
      result: { answers: { mood: 'calm', emph_1: 0.7 } },
      success: true,
    });
    client.fetchImpl = fetchMock as any;

    const answers = await client.ask(Buffer.from('video'), [
      question('mood'),
      question('emph_1'),
    ]);

    expect(answers).toEqual({ mood: 'calm', emph_1: 0.7 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/cloudflare/clef-omni'
    );
    expect(init.headers.Authorization).toBe('Bearer token');
    const body = JSON.parse(init.body);
    expect(body.model).toBe('clef-omni');
    expect(body.videos).toHaveLength(1);
    expect(body.questions.map((q: { id: string }) => q.id)).toEqual(['mood', 'emph_1']);
  });

  it('reads answers given as a list', async () => {
    const client = enabledClient();
    client.fetchImpl = respond({
      result: { answers: [{ id: 'a', answer: 1 }, { id: 'b', value: 'x' }] },
    }) as any;

    expect(await client.ask(Buffer.from('v'), [question('a')])).toEqual({ a: 1, b: 'x' });
  });

  it('fails with a ClefError on a refusal, a timeout and an answer without answers', async () => {
    const client = enabledClient();
    client.fetchImpl = respond({}, 503) as any;
    await expect(client.ask(Buffer.from('v'), [question('a')])).rejects.toBeInstanceOf(
      ClefError
    );

    client.fetchImpl = jest
      .fn()
      .mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' })) as any;
    await expect(client.ask(Buffer.from('v'), [question('a')])).rejects.toMatchObject({
      retryable: true,
    });

    client.fetchImpl = respond({ result: {} }) as any;
    await expect(client.ask(Buffer.from('v'), [question('a')])).rejects.toBeInstanceOf(
      ClefError
    );
  });

  it('refuses without a call when over 64 questions or unconfigured', async () => {
    const client = enabledClient();
    const fetchMock = respond({ result: { answers: {} } });
    client.fetchImpl = fetchMock as any;

    const many = Array.from({ length: MAX_QUESTIONS + 1 }, (_, k) => question(`q${k}`));
    await expect(client.ask(Buffer.from('v'), many)).rejects.toBeInstanceOf(ClefError);

    delete process.env.CLOUDFLARE_AI_TOKEN;
    expect(client.isConfigured()).toBe(false);
    await expect(client.ask(Buffer.from('v'), [question('a')])).rejects.toBeInstanceOf(
      ClefError
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
  describe('usage', () => {
    it('adds the tokens the response reports, under the provider model id, and answers the same', async () => {
      const client = enabledClient();
      client.fetchImpl = respond({
        result: { answers: { mood: 'calm' }, usage: { prompt_tokens: 5400, completion_tokens: 12, total_tokens: 5412 } },
      }) as any;
      const usage: any[] = [];

      expect(await client.ask(Buffer.from('video'), [question('mood')], usage)).toEqual({ mood: 'calm' });

      expect(usage).toHaveLength(1);
      expect(usage[0]).toMatchObject({ model: '@cf/cloudflare/clef-omni', input_tokens: 5400, output_tokens: 12, estimated: false, ok: true });
    });

    it('estimates from the questions and the answers when the response reports no usage', async () => {
      const client = enabledClient();
      client.fetchImpl = respond({ result: { answers: { mood: 'calm' } } }) as any;
      const usage: any[] = [];

      await client.ask(Buffer.from('video'), [question('mood')], usage);

      expect(usage[0]).toMatchObject({ estimated: true, ok: true });
      expect(usage[0].input_tokens).toBeGreaterThan(0);
      expect(usage[0].output_tokens).toBeGreaterThan(0);
    });

    it.each([
      ['a refusal', () => respond({}, 503)],
      ['a call that does not complete', () => jest.fn().mockRejectedValue(new Error('timed out'))],
      ['an answer without answers', () => respond({ result: {} })],
    ])('adds a failed, estimated call for %s and still throws', async (_name, make) => {
      const client = enabledClient();
      client.fetchImpl = make() as any;
      const usage: any[] = [];

      await expect(client.ask(Buffer.from('v'), [question('a')], usage)).rejects.toBeInstanceOf(ClefError);

      expect(usage).toHaveLength(1);
      expect(usage[0]).toMatchObject({ ok: false, estimated: true, output_tokens: 0 });
    });

    it('adds nothing for a call it refuses before making it', async () => {
      const client = enabledClient();
      client.fetchImpl = respond({ result: { answers: {} } }) as any;
      const usage: any[] = [];

      const many = Array.from({ length: MAX_QUESTIONS + 1 }, (_, k) => question(`q${k}`));
      await expect(client.ask(Buffer.from('v'), many, usage)).rejects.toBeInstanceOf(ClefError);

      expect(usage).toEqual([]);
    });
  });

  // Flow v2 (guide Step 1, V4): the sim's clef.py:ask on one window clip.
  describe('askClip (flow v2)', () => {
    const questions = {
      energy: { type: 'score', instructions: 'How lively.', criteria: ['flat', 'normal', 'lively'] },
      gesture: { type: 'noul', instructions: 'Hands.' },
      stress: { type: 'choice', instructions: 'Which word.', criteria: { w1: 'one', w2: 'two' } },
    } as const;
    const valid = {
      energy: { score: 1.2, probabilities: [0.1, 0.7, 0.2] },
      gesture: { noul: 0.4 },
      stress: { choice: 'w1', probabilities: { w1: 0.6, w2: 0.4 } },
    };
    const clip = (client: ClefOmniClient) => client.askClip(Buffer.from('clip'), { transcript_with_times_in_clip: ['0.0s Hi'] }, questions as any);
    const make = () => {
      const client = enabledClient();
      client.sleepImpl = jest.fn().mockResolvedValue(undefined);
      return client;
    };

    it('sends the model schema: the questions by id with `instructions`, the state and the clip as a data URL', async () => {
      const client = make();
      const fetchMock = respond({ result: { answers: valid, usage: { input_tokens: 2250 } } });
      client.fetchImpl = fetchMock as any;

      expect(await clip(client)).toEqual({ answers: valid, inputTokens: 2250 });

      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/cloudflare/clef-omni');
      expect(init.headers.Authorization).toBe('Bearer token');
      expect(JSON.parse(init.body)).toEqual({
        model: 'clef-omni',
        state: { transcript_with_times_in_clip: ['0.0s Hi'] },
        questions,
        videos: [`data:video/mp4;base64,${Buffer.from('clip').toString('base64')}`],
      });
    });

    it('drops an answer that is not valid for its question and keeps the others', async () => {
      const client = make();
      client.fetchImpl = respond({
        result: {
          answers: {
            energy: { score: 1.2 },
            gesture: { noul: 1.5 },
            stress: { choice: 'w9', probabilities: { w1: 0.6 } },
          },
        },
      }) as any;
      expect(await clip(client)).toBeNull();

      client.fetchImpl = respond({ result: { answers: { ...valid, gesture: { noul: 1.5 }, stress: { choice: 'w1', probabilities: { w3: 0.2 } } } } }) as any;
      expect(await clip(client)).toEqual({ answers: { energy: valid.energy }, inputTokens: 0 });
    });

    it.each([429, 500, 503])('tries once more after 2 s on %s and answers what the second call gave', async (status) => {
      const client = make();
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, status, json: async () => ({}) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ result: { answers: valid } }) });
      client.fetchImpl = fetchMock as any;

      expect(await clip(client)).toMatchObject({ answers: valid });

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(client.sleepImpl).toHaveBeenCalledWith(2000);
    });

    it('tries once more after a network error or a timeout, then gives up with null', async () => {
      const client = make();
      const fetchMock = jest.fn().mockRejectedValue(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
      client.fetchImpl = fetchMock as any;

      expect(await clip(client)).toBeNull();

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not try again on a 4xx other than 429, or on an answer that is not JSON', async () => {
      const client = make();
      client.fetchImpl = respond({}, 400) as any;
      expect(await clip(client)).toBeNull();
      expect(client.fetchImpl).toHaveBeenCalledTimes(1);

      const notJson = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      });
      client.fetchImpl = notJson as any;
      expect(await clip(client)).toBeNull();
      expect(notJson).toHaveBeenCalledTimes(1);
    });

    it('answers null without a call when Clef is not set up', async () => {
      const client = make();
      const fetchMock = respond({ result: { answers: valid } });
      client.fetchImpl = fetchMock as any;
      delete process.env.CLOUDFLARE_AI_TOKEN;

      expect(await clip(client)).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

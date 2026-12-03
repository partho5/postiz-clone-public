// The Pexels video search (guide V4): the request the sim makes, and what a failure says.
import { PexelsClient, PexelsError } from './pexels.client';

const answer = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as unknown as Response;

describe('PexelsClient', () => {
  const key = process.env.PEXELS_API_KEY;
  beforeEach(() => {
    process.env.PEXELS_API_KEY = 'secret-key';
  });
  afterAll(() => {
    if (key === undefined) {
      delete process.env.PEXELS_API_KEY;
    } else {
      process.env.PEXELS_API_KEY = key;
    }
  });

  it('is configured only with the key', () => {
    const client = new PexelsClient();
    expect(client.isConfigured()).toBe(true);
    delete process.env.PEXELS_API_KEY;
    expect(client.isConfigured()).toBe(false);
  });

  it('asks for portrait, large, 15 per page, with the key in the Authorization header, and answers the videos', async () => {
    const client = new PexelsClient();
    const fetchImpl = jest.fn(async () => answer({ videos: [{ id: 1 }, { id: 2 }] }));
    client.fetchImpl = fetchImpl as unknown as typeof fetch;

    await expect(client.search('a b & c')).resolves.toEqual([{ id: 1 }, { id: 2 }]);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.pexels.com/videos/search?query=a+b+%26+c&orientation=portrait&size=large&per_page=15');
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({ Authorization: 'secret-key' });
  });

  it('answers no videos when the answer has no list', async () => {
    const client = new PexelsClient();
    client.fetchImpl = (async () => answer({})) as unknown as typeof fetch;
    await expect(client.search('x')).resolves.toEqual([]);
  });

  it.each([
    ['a refusal', async () => answer({}, 429), 'Pexels HTTP 429'],
    [
      'a timeout',
      async () => {
        throw Object.assign(new Error('x'), { name: 'TimeoutError' });
      },
      'Pexels request failed (TimeoutError)',
    ],
    ['an answer that is not JSON', async () => ({ ok: true, status: 200, json: async () => Promise.reject(new SyntaxError('x')) }) as unknown as Response, 'Pexels request failed (JSONDecodeError)'],
  ])('throws PexelsError for %s, naming neither the key nor the query', async (_name, impl, message) => {
    const client = new PexelsClient();
    client.fetchImpl = impl as unknown as typeof fetch;

    const err = await client.search('secret words').catch((e) => e);

    expect(err).toBeInstanceOf(PexelsError);
    expect(err.message).toBe(message);
    expect(err.message).not.toContain('secret');
  });
});

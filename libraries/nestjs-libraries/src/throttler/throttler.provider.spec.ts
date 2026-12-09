// api.mobile-direct-upload (DU-B4): only POST /public/v1/upload/multipart joins the public API throttle
// under the workspace's own `upload` bucket (`upload_audio` for a caption audio, ai.video-captions). Runs on
// hand-made requests, so it needs no Redis or database.
import { ThrottlerGuard } from '@nestjs/throttler';
import {
  ThrottlerBehindProxyGuard,
  ThrottlerRealIpGuard,
} from '@gitroom/nestjs-libraries/throttler/throttler.provider';

describe('ThrottlerBehindProxyGuard: upload bucket', () => {
  const guard = Object.create(ThrottlerBehindProxyGuard.prototype) as any;
  let counted: jest.SpyInstance;

  // The execution context of a request to the url.
  const contextOf = (method: string, url: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ method, url }) }),
    } as any);

  beforeEach(() => {
    counted = jest
      .spyOn(ThrottlerGuard.prototype, 'canActivate')
      .mockResolvedValue(true);
  });

  afterEach(() => {
    counted.mockRestore();
  });

  it('counts the request that creates an upload', async () => {
    await guard.canActivate(contextOf('POST', '/public/v1/upload/multipart'));

    expect(counted).toHaveBeenCalledTimes(1);
  });

  it('does not count the upload of an edit proxy (the Clef window clips of an AI edit), but counts the audio and the media', async () => {
    const withBody = (body: unknown) =>
      ({
        switchToHttp: () => ({ getRequest: () => ({ method: 'POST', url: '/public/v1/upload/multipart', body }) }),
      } as any);

    await expect(guard.canActivate(withBody({ filename: 'c.mp4', size: 1, purpose: 'edit_proxy' }))).resolves.toBe(true);
    expect(counted).not.toHaveBeenCalled();

    await guard.canActivate(withBody({ filename: 'a.wav', size: 1, purpose: 'transcript_audio' }));
    await guard.canActivate(withBody({ filename: 'a.mp4', size: 1 }));
    expect(counted).toHaveBeenCalledTimes(2);
  });

  it('does not count parts, status, complete, abort or the plain upload', async () => {
    const requests: Array<[string, string]> = [
      ['POST', '/public/v1/upload'],
      ['POST', '/public/v1/upload/multipart/up-1/parts'],
      ['GET', '/public/v1/upload/multipart/up-1'],
      ['POST', '/public/v1/upload/multipart/up-1/complete'],
      ['DELETE', '/public/v1/upload/multipart/up-1'],
      ['GET', '/public/v1/upload/multipart'],
    ];

    for (const [method, url] of requests) {
      await expect(guard.canActivate(contextOf(method, url))).resolves.toBe(
        true
      );
    }
    expect(counted).not.toHaveBeenCalled();
  });

  it('keys the create request by workspace and bucket `upload`, apart from posts and other', async () => {
    const keyOf = (method: string, url: string) =>
      guard.getTracker({ org: { id: 'org-1' }, method, url, headers: {} });

    await expect(
      keyOf('POST', '/public/v1/upload/multipart')
    ).resolves.toBe('org-1_upload');
    await expect(
      keyOf('POST', '/public/v1/upload/multipart?x=1')
    ).resolves.toBe('org-1_upload');
    await expect(keyOf('POST', '/public/v1/upload')).resolves.toBe(
      'org-1_other'
    );
    await expect(
      keyOf('POST', '/public/v1/upload/multipart/up-1/parts')
    ).resolves.toBe('org-1_other');
    await expect(keyOf('POST', '/public/v1/posts')).resolves.toBe('org-1_posts');
  });

  it('keys the caption audio request by its own bucket `upload_audio`, so video uploads never use it up', async () => {
    const keyOf = (body?: unknown) =>
      guard.getTracker({
        org: { id: 'org-1' },
        method: 'POST',
        url: '/public/v1/upload/multipart',
        headers: {},
        body,
      });

    await expect(
      keyOf({ filename: 'a.wav', size: 1, purpose: 'transcript_audio' })
    ).resolves.toBe('org-1_upload_audio');
    // ai.video-editing: an edit proxy counts in the same bucket as the caption audio
    await expect(
      keyOf({ filename: 'p.mp4', size: 1, purpose: 'edit_proxy' })
    ).resolves.toBe('org-1_upload_audio');
    await expect(
      keyOf({ filename: 'a.mp4', size: 1, purpose: 'media' })
    ).resolves.toBe('org-1_upload');
    await expect(keyOf({ filename: 'a.mp4', size: 1 })).resolves.toBe(
      'org-1_upload'
    );
    await expect(keyOf(undefined)).resolves.toBe('org-1_upload');
  });
});

// Content plan: POST and PUT under /content-plan join the throttle under the workspace's own `content_plan` bucket;
// reads and every other route are not counted by it.
describe('ThrottlerBehindProxyGuard: content plan bucket', () => {
  const guard = Object.create(ThrottlerBehindProxyGuard.prototype) as any;
  let counted: jest.SpyInstance;

  const contextOf = (method: string, url: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ method, url }) }),
    } as any);

  beforeEach(() => {
    counted = jest
      .spyOn(ThrottlerGuard.prototype, 'canActivate')
      .mockResolvedValue(true);
  });

  afterEach(() => {
    counted.mockRestore();
  });

  it('counts a POST or PUT under /content-plan', async () => {
    await guard.canActivate(contextOf('POST', '/content-plan/setup/start'));
    await guard.canActivate(contextOf('PUT', '/content-plan/direction'));
    await guard.canActivate(contextOf('POST', '/content-plan?x=1'));

    expect(counted).toHaveBeenCalledTimes(3);
  });

  it('does not count a GET, or a path that only starts with the same letters', async () => {
    const requests: Array<[string, string]> = [
      ['GET', '/content-plan'],
      ['GET', '/content-plan/weeks/current'],
      ['POST', '/content-planner'],
      ['POST', '/public/v1/content-plan/days/d-1/recorded'],
    ];

    for (const [method, url] of requests) {
      await expect(guard.canActivate(contextOf(method, url))).resolves.toBe(
        true
      );
    }
    expect(counted).not.toHaveBeenCalled();
  });

  it('keys the writes by workspace and bucket `content_plan`', async () => {
    const keyOf = (method: string, url: string) =>
      guard.getTracker({ org: { id: 'org-1' }, method, url, headers: {} });

    await expect(keyOf('POST', '/content-plan/proposal')).resolves.toBe(
      'org-1_content_plan'
    );
    await expect(keyOf('PUT', '/content-plan/facts')).resolves.toBe(
      'org-1_content_plan'
    );
    await expect(keyOf('GET', '/content-plan')).resolves.toBe('org-1_other');
  });
});

// Limits per caller address: the address is read from the right of `X-Forwarded-For`, past our own proxies, so
// what a caller writes into the header never gives them a new bucket.
describe('rate limits keyed by the caller address', () => {
  const byAddress = Object.create(ThrottlerRealIpGuard.prototype) as any;
  const global = Object.create(ThrottlerBehindProxyGuard.prototype) as any;

  // A request as the backend gets it: the forwarded chain, and the socket of the container's nginx.
  const requestOf = (forwarded?: string, ip = '127.0.0.1') => ({
    method: 'POST',
    url: '/public/posts/p-1/comments',
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
    ip,
  });

  // The keys both guards give a request without a workspace.
  const keysOf = async (forwarded?: string, ip?: string) => [
    await byAddress.getTracker(requestOf(forwarded, ip)),
    await global.getTracker(requestOf(forwarded, ip)),
  ];

  it('keys by the address our proxy appended, not by what the caller wrote before it', async () => {
    for (const forged of ['198.51.100.1', '198.51.100.2', 'not-an-address', '10.0.0.5']) {
      await expect(keysOf(`${forged}, 203.0.113.7, 172.18.0.2`)).resolves.toEqual([
        '203.0.113.7',
        'ip_203.0.113.7',
      ]);
    }
  });

  it('gives two callers behind the same proxies two buckets', async () => {
    await expect(keysOf('203.0.113.7, 172.18.0.2')).resolves.toEqual(['203.0.113.7', 'ip_203.0.113.7']);
    await expect(keysOf('203.0.113.8, 172.18.0.2')).resolves.toEqual(['203.0.113.8', 'ip_203.0.113.8']);
  });

  it('skips a Cloudflare hop in front of our proxies', async () => {
    await expect(keysOf('203.0.113.7, 104.16.0.1, 172.18.0.2')).resolves.toEqual([
      '203.0.113.7',
      'ip_203.0.113.7',
    ]);
  });

  it('keeps callers on a private network apart (local runs and tests)', async () => {
    await expect(keysOf('10.1.2.3, 127.0.0.1')).resolves.toEqual(['10.1.2.3', 'ip_10.1.2.3']);
    await expect(keysOf('10.4.5.6')).resolves.toEqual(['10.4.5.6', 'ip_10.4.5.6']);
  });

  it('falls back to the socket address without the header', async () => {
    await expect(keysOf(undefined, '203.0.113.9')).resolves.toEqual(['203.0.113.9', 'ip_203.0.113.9']);
  });
});

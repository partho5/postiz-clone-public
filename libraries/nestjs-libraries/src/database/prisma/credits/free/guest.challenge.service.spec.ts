// Free video plans (set TSF): the one-time challenge of a guest plan, against an in-memory stand-in of Redis.
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => {
  const data = new Map<string, string>();
  return {
    ioRedis: {
      data,
      set: jest.fn(async (key: string, value: string) => {
        data.set(key, value);
        return 'OK';
      }),
      get: jest.fn(async (key: string) => data.get(key) ?? null),
      del: jest.fn(async (key: string) => (data.delete(key) ? 1 : 0)),
    },
  };
});

import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import {
  CHALLENGE_TTL_SECONDS,
  ChallengeInvalidException,
  GuestChallengeService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.challenge.service';

const DEVICE = '11111111-2222-4333-8444-555555555555';
const store = (ioRedis as any).data as Map<string, string>;

const codeOf = async (call: Promise<unknown>) => {
  try {
    await call;
  } catch (err) {
    return { status: (err as any).getStatus?.(), code: (err as any).getResponse?.().code };
  }
  return undefined;
};

describe('free video plans: GuestChallengeService', () => {
  const service = new GuestChallengeService();

  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
  });

  it('issues 32 random bytes as base64url, valid five minutes, kept in Redis under a hash with a TTL', async () => {
    const { challenge, expiresAt } = await service.issue(DEVICE);

    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan((CHALLENGE_TTL_SECONDS - 5) * 1000);
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(CHALLENGE_TTL_SECONDS * 1000);
    expect(CHALLENGE_TTL_SECONDS).toBe(300);
    expect((ioRedis.set as jest.Mock).mock.calls[0].slice(2)).toEqual(['EX', 300]);
    // the challenge itself is never a key
    expect([...store.keys()].some((key) => key.includes(challenge))).toBe(false);
    expect(await service.issue(DEVICE)).not.toEqual({ challenge, expiresAt });
  });

  it('accepts the challenge once for the phone it was made for', async () => {
    const { challenge } = await service.issue(DEVICE);

    await expect(service.consume(challenge, DEVICE)).resolves.toBeUndefined();
    expect(await codeOf(service.consume(challenge, DEVICE))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });
  });

  it('refuses another phone and still uses the challenge up (a guess costs the challenge)', async () => {
    const { challenge } = await service.issue(DEVICE);

    expect(await codeOf(service.consume(challenge, 'other-phone'))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });
    expect(await codeOf(service.consume(challenge, DEVICE))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });
  });

  it('refuses an unknown challenge with 410 and a malformed one with 400', async () => {
    expect(await codeOf(service.consume('B'.repeat(43), DEVICE))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });
    expect(await codeOf(service.consume('short', DEVICE))).toEqual({ status: 400, code: 'CHALLENGE_INVALID' });
    expect(await codeOf(service.consume(undefined, DEVICE))).toEqual({ status: 400, code: 'CHALLENGE_INVALID' });
    expect(await codeOf(service.consume(42, DEVICE))).toEqual({ status: 400, code: 'CHALLENGE_INVALID' });
  });

  it('refuses a challenge past its time even if Redis still holds it', async () => {
    const { challenge } = await service.issue(DEVICE);
    const key = [...store.keys()][0];
    store.set(key, JSON.stringify({ deviceId: DEVICE, expiresAtMs: Date.now() - 1 }));

    expect(await codeOf(service.consume(challenge, DEVICE))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });
  });

  it('lets only one of two requests with the same challenge go on (the one whose delete counted)', async () => {
    const { challenge } = await service.issue(DEVICE);
    // both read the value, then only the first delete removes the key
    const results = await Promise.all([
      codeOf(service.consume(challenge, DEVICE)),
      codeOf(service.consume(challenge, DEVICE)),
    ]);

    expect(results.filter((result) => result === undefined)).toHaveLength(1);
  });

  it('is an HttpException with the contract code', () => {
    expect(new ChallengeInvalidException().getResponse()).toEqual({ code: 'CHALLENGE_INVALID' });
  });
});

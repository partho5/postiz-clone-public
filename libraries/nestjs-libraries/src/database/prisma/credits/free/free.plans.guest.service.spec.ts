// Free video plans (set TSF): the guest start's order of checks and the guest routes' token rules, on hand-made parts: the
// settings are real, the challenge, the integrity check, the ledger and the session service are stand-ins that note when they
// are called. The order matters because every check must come before the next one can cost money.
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({ ioRedis: {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service', () => {
  class PlanNotFoundException extends Error {
    getStatus = () => 404;
    getResponse = () => ({ code: this.message });
    constructor(code = 'PLAN_NOT_FOUND') {
      super(code);
    }
  }
  class InvalidPlanException extends Error {
    getStatus = () => 400;
    getResponse = () => ({ code: 'INVALID_PLAN' });
  }
  return { ContentPlanService: class {}, PlanNotFoundException, InvalidPlanException };
});
jest.mock('@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service', () => ({ ContentPlanSessionService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/content-plan/guest.plan.organization.service', () => ({ GuestPlanOrganizationService: class {} }));

import { FreePlansGuestService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.guest.service';
import { ChallengeInvalidException } from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.challenge.service';
import { GuestPlanTokenService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.plan.token.service';
import { FreePlansException, FreePlansService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';
import { StartSessionSchema } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

const DEVICE = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const CHALLENGE = 'A'.repeat(43);
const KEY = JSON.stringify({ type: 'service_account' });
const OPEN = { PLAY_INTEGRITY_PROJECT_NUMBER: '123456', PLAY_INTEGRITY_SA_KEY: KEY };
const ORG = { id: 'free-guest-video-plans', users: [{ role: 'ADMIN' }] };

const viewOf = (over: Record<string, unknown> = {}) => ({
  id: 'session-1',
  kind: 'video_set_free',
  status: 'ASKING',
  proposalVersion: 0,
  ...over,
});

const codeOf = async (call: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof call === 'function' ? call() : call);
  } catch (err) {
    const response = (err as any).getResponse?.();
    return { status: (err as any).getStatus?.(), code: response?.code };
  }
  return undefined;
};

const build = (env: NodeJS.ProcessEnv = OPEN) => {
  process.env.JWT_SECRET = 'a-test-secret';
  const calls: string[] = [];
  const settings = new FreePlansSettings(env);
  const challenges = {
    issue: jest.fn(async () => ({ challenge: CHALLENGE, expiresAt: 'later' })),
    consume: jest.fn(async (_challenge: unknown, _deviceId: string) => {
      calls.push('challenge');
    }),
  };
  const integrity = {
    assertGenuine: jest.fn(async (_input: any) => {
      calls.push('integrity');
    }),
  };
  const freePlans = {
    reserve: jest.fn(async (_device: string, _account: string | null, _session: string) => {
      calls.push('reserve');
    }),
    refund: jest.fn(async (_session: string) => true),
    assertReviseAllowed: jest.fn(),
    assertProposeAllowed: jest.fn(),
  };
  const sessions = {
    start: jest.fn(async (_org: any, _input: any, options: any) => {
      await options.gate.before('session-1');
      calls.push('session');
      return viewOf();
    }),
    viewForDevice: jest.fn(async (_org: any, _id: string, _device: string) => viewOf()),
    answer: jest.fn().mockResolvedValue({ answered: true }),
    propose: jest.fn().mockResolvedValue({ proposing: true }),
    revise: jest.fn().mockResolvedValue({ revising: true }),
    confirm: jest.fn().mockResolvedValue({ id: 'session-1', status: 'DONE' }),
    discard: jest.fn().mockResolvedValue({ id: 'session-1', status: 'DISCARDED' }),
  };
  const org = { get: jest.fn(async () => ORG) };
  const plans = {
    parse: jest.fn((schema: typeof StartSessionSchema, input: unknown) => {
      calls.push('parse');
      const result = schema.safeParse(input);
      if (!result.success) {
        throw Object.assign(new Error('INVALID_PLAN'), { getStatus: () => 400, getResponse: () => ({ code: 'INVALID_PLAN' }) });
      }
      return result.data;
    }),
  };
  const tokens = new GuestPlanTokenService();
  const service = new FreePlansGuestService(
    settings,
    challenges as any,
    integrity as any,
    freePlans as unknown as FreePlansService,
    tokens,
    org as any,
    plans as any,
    sessions as any
  );
  return { service, calls, challenges, integrity, freePlans, sessions, org, tokens };
};

const body = (over: Record<string, unknown> = {}) => ({ challenge: CHALLENGE, sourceText: 'Our bakery opens', ...over });

describe('free video plans: FreePlansGuestService start', () => {
  it('checks in this order: parse, challenge, integrity, reserve, session; then answers the view with a guest token', async () => {
    const { service, calls, tokens } = build();

    const view = await service.start(DEVICE, 'token', body());

    expect(calls).toEqual(['parse', 'challenge', 'integrity', 'reserve', 'session']);
    expect(view).toMatchObject({ id: 'session-1', kind: 'video_set_free' });
    expect(tokens.verify(`Guest ${view.guestToken}`)).toEqual({ deviceId: DEVICE, sessionId: 'session-1' });
  });

  it('hands the session service the free kind, the phone, and a gate that reserves for a guest (no account) and refunds', async () => {
    const { service, sessions, freePlans } = build();

    await service.start(DEVICE, 'token', body({ options: { count: 2 } }));

    const [org, input, options] = sessions.start.mock.calls[0];
    expect(org).toBe(ORG);
    expect(input).toEqual({ kind: 'video_set_free', sourceText: 'Our bakery opens', options: { count: 2 } });
    expect(options.deviceId).toBe(DEVICE);
    expect(freePlans.reserve).toHaveBeenCalledWith(DEVICE, null, 'session-1');
    await options.gate.failed('session-1');
    expect(freePlans.refund).toHaveBeenCalledWith('session-1');
  });

  it('never lets the body choose the kind', async () => {
    const { service, sessions } = build();

    await service.start(DEVICE, 'token', body({ kind: 'video_set' }));

    expect(sessions.start.mock.calls[0][1].kind).toBe('video_set_free');
  });

  it('is 503 GUEST_UNAVAILABLE before anything else when Play Integrity is not configured', async () => {
    for (const env of [{}, { PLAY_INTEGRITY_PROJECT_NUMBER: '123456' }, { PLAY_INTEGRITY_SA_KEY: KEY }]) {
      const { service, calls, challenges, integrity, freePlans, sessions, org } = build(env);

      expect(await codeOf(service.start(DEVICE, 'token', body()))).toEqual({ status: 503, code: 'GUEST_UNAVAILABLE' });
      expect(await codeOf(service.start(undefined, undefined, undefined))).toEqual({ status: 503, code: 'GUEST_UNAVAILABLE' });
      expect(await codeOf(service.challenge(DEVICE))).toEqual({ status: 503, code: 'GUEST_UNAVAILABLE' });
      expect(calls).toEqual([]);
      expect(challenges.consume).not.toHaveBeenCalled();
      expect(challenges.issue).not.toHaveBeenCalled();
      expect(integrity.assertGenuine).not.toHaveBeenCalled();
      expect(freePlans.reserve).not.toHaveBeenCalled();
      expect(org.get).not.toHaveBeenCalled();
      expect(sessions.start).not.toHaveBeenCalled();
    }
  });

  it('refuses a missing or malformed phone id (400) before the challenge is used up', async () => {
    const { service, challenges } = build();

    for (const device of [undefined, '', 'not-a-uuid', 42 as unknown as string]) {
      expect(await codeOf(service.start(device, 'token', body()))).toEqual({ status: 400, code: 'DEVICE_ID_INVALID' });
    }
    expect(challenges.consume).not.toHaveBeenCalled();
  });

  it('refuses a bad text or options (400 INVALID_PLAN) before the challenge is used up', async () => {
    const { service, challenges, integrity } = build();

    expect(await codeOf(service.start(DEVICE, 'token', body({ sourceText: '' })))).toMatchObject({ status: 400 });
    expect(await codeOf(service.start(DEVICE, 'token', body({ sourceText: undefined })))).toMatchObject({ status: 400 });
    expect(await codeOf(service.start(DEVICE, 'token', undefined))).toMatchObject({ status: 400 });
    expect(challenges.consume).not.toHaveBeenCalled();
    expect(integrity.assertGenuine).not.toHaveBeenCalled();
  });

  it('stops at an invalid challenge: no integrity check, no plan taken, no session', async () => {
    const { service, challenges, integrity, freePlans, sessions } = build();
    challenges.consume.mockRejectedValueOnce(new ChallengeInvalidException());

    expect(await codeOf(service.start(DEVICE, 'token', body()))).toEqual({ status: 410, code: 'CHALLENGE_INVALID' });

    expect(integrity.assertGenuine).not.toHaveBeenCalled();
    expect(freePlans.reserve).not.toHaveBeenCalled();
    expect(sessions.start).not.toHaveBeenCalled();
  });

  it('uses the challenge with the phone of the header, and gives the integrity check the same challenge, phone and token', async () => {
    const { service, challenges, integrity } = build();

    await service.start(DEVICE, 'the-token', body());

    expect(challenges.consume).toHaveBeenCalledWith(CHALLENGE, DEVICE);
    expect(integrity.assertGenuine).toHaveBeenCalledWith({ deviceId: DEVICE, challenge: CHALLENGE, token: 'the-token' });
  });

  it('stops at a failed integrity check: 403 INTEGRITY_FAILED, no plan taken, no session', async () => {
    const { service, integrity, freePlans, sessions } = build();
    integrity.assertGenuine.mockRejectedValueOnce(new FreePlansException('INTEGRITY_FAILED'));

    expect(await codeOf(service.start(DEVICE, 'token', body()))).toEqual({ status: 403, code: 'INTEGRITY_FAILED' });

    expect(freePlans.reserve).not.toHaveBeenCalled();
    expect(sessions.start).not.toHaveBeenCalled();
  });

  it('passes the ledger refusals on: 403 FREE_PLANS_USED and 503 FREE_PLANS_PAUSED, with no session left', async () => {
    const used = build();
    used.freePlans.reserve.mockRejectedValueOnce(new FreePlansException('FREE_PLANS_USED'));
    expect(await codeOf(used.service.start(DEVICE, 'token', body()))).toEqual({ status: 403, code: 'FREE_PLANS_USED' });
    expect(used.calls).not.toContain('session');

    const paused = build();
    paused.freePlans.reserve.mockRejectedValueOnce(new FreePlansException('FREE_PLANS_PAUSED'));
    expect(await codeOf(paused.service.start(DEVICE, 'token', body()))).toEqual({ status: 503, code: 'FREE_PLANS_PAUSED' });
    expect(paused.calls).not.toContain('session');
  });

  it('answers the failure of the first AI round as the session service does, with the plan given back by the gate', async () => {
    const { service, sessions, freePlans } = build();
    sessions.start.mockImplementationOnce(async (_org: any, _input: any, options: any) => {
      await options.gate.before('session-1');
      await options.gate.failed('session-1');
      throw Object.assign(new Error('ai'), { getStatus: () => 502, getResponse: () => ({ code: 'PLAN_AI_FAILED' }) });
    });

    expect(await codeOf(service.start(DEVICE, 'token', body()))).toEqual({ status: 502, code: 'PLAN_AI_FAILED' });
    expect(freePlans.refund).toHaveBeenCalledWith('session-1');
  });
});

describe('free video plans: FreePlansGuestService challenge', () => {
  it('issues a challenge for a valid phone id and refuses any other with 400', async () => {
    const { service, challenges } = build();

    expect(await service.challenge(DEVICE)).toEqual({ challenge: CHALLENGE, expiresAt: 'later' });
    expect(challenges.issue).toHaveBeenCalledWith(DEVICE);
    expect(await codeOf(service.challenge('nope'))).toEqual({ status: 400, code: 'DEVICE_ID_INVALID' });
    expect(await codeOf(service.challenge(undefined))).toEqual({ status: 400, code: 'DEVICE_ID_INVALID' });
  });
});

describe('free video plans: FreePlansGuestService other routes', () => {
  const header = (t: ReturnType<typeof build>, deviceId = DEVICE, sessionId = 'session-1') =>
    `Guest ${t.tokens.sign(deviceId, sessionId)}`;

  it('refuses a missing, Bearer or bad token with 401 before touching the database', async () => {
    const t = build();

    for (const authorization of [undefined, 'Bearer abc', 'Guest nonsense']) {
      expect(await codeOf(t.service.session(authorization, 'session-1'))).toEqual({ status: 401, code: 'GUEST_TOKEN_INVALID' });
    }
    expect(t.org.get).not.toHaveBeenCalled();
    expect(t.sessions.viewForDevice).not.toHaveBeenCalled();
  });

  it('answers 404 SESSION_NOT_FOUND for a token of another session, and never reads the other session', async () => {
    const t = build();

    expect(await codeOf(t.service.session(header(t, DEVICE, 'session-2'), 'session-1'))).toMatchObject({ status: 404, code: 'SESSION_NOT_FOUND' });
    expect(t.sessions.viewForDevice).not.toHaveBeenCalled();
  });

  it('asks the session service for the session of the phone in the token (another phone gets the 404 from there)', async () => {
    const t = build();
    await t.service.session(header(t, OTHER), 'session-1');

    expect(t.sessions.viewForDevice).toHaveBeenCalledWith(ORG, 'session-1', OTHER);
  });

  it('answers 404 for a session that is not of the free kind', async () => {
    const t = build();
    t.sessions.viewForDevice.mockResolvedValueOnce(viewOf({ kind: 'video_set' }));

    expect(await codeOf(t.service.session(header(t), 'session-1'))).toMatchObject({ status: 404, code: 'SESSION_NOT_FOUND' });
  });

  it('runs the session service on the guest workspace for answer, confirm and discard', async () => {
    const t = build();

    await t.service.answer(header(t), 'session-1', { a: 1 });
    expect(t.sessions.answer).toHaveBeenCalledWith(ORG, 'session-1', { a: 1 });
    expect(await t.service.confirm(header(t), 'session-1', { proposalVersion: 1 })).toEqual({
      session: { id: 'session-1', status: 'DONE' },
      dayIds: [],
    });
    expect(t.sessions.confirm).toHaveBeenCalledWith(ORG, 'session-1', { proposalVersion: 1 });
    await t.service.discard(header(t), 'session-1');
    expect(t.sessions.discard).toHaveBeenCalledWith(ORG, 'session-1');
  });

  it('allows a propose only while the session has no proposal (asks the ledger rules first)', async () => {
    const t = build();
    await t.service.propose(header(t), 'session-1', { summary: 's' });
    expect(t.freePlans.assertProposeAllowed).toHaveBeenCalledWith(0);
    expect(t.sessions.propose).toHaveBeenCalledTimes(1);

    t.freePlans.assertProposeAllowed.mockImplementationOnce(() => {
      throw new FreePlansException('FREE_PLAN_REVISIONS_USED');
    });
    expect(await codeOf(t.service.propose(header(t), 'session-1', {}))).toMatchObject({ status: 403 });
    expect(t.sessions.propose).toHaveBeenCalledTimes(1);
  });

  it('caps the revise by the proposal version, before any AI call', async () => {
    const t = build();
    t.sessions.viewForDevice.mockResolvedValue(viewOf({ proposalVersion: 2, status: 'PROPOSED' }));
    await t.service.revise(header(t), 'session-1', { feedback: 'shorter', proposalVersion: 2 });
    expect(t.freePlans.assertReviseAllowed).toHaveBeenCalledWith(2);
    expect(t.sessions.revise).toHaveBeenCalledTimes(1);

    t.freePlans.assertReviseAllowed.mockImplementationOnce(() => {
      throw new FreePlansException('FREE_PLAN_REVISIONS_USED');
    });
    expect(await codeOf(t.service.revise(header(t), 'session-1', {}))).toEqual({ status: 403, code: 'FREE_PLAN_REVISIONS_USED' });
    expect(t.sessions.revise).toHaveBeenCalledTimes(1);
  });
});

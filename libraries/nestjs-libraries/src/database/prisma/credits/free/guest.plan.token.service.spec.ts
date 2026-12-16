// Free video plans (set TSF): the guest token. It names one phone and one session, lives six hours, and is not
// interchangeable with any other token the server signs (device access tokens carry `sub` and `sid`, no `kind`).
import { sign } from 'jsonwebtoken';
import {
  GUEST_PLAN_TOKEN_KIND,
  GUEST_PLAN_TOKEN_TTL_SECONDS,
  GuestPlanTokenService,
  GuestTokenInvalidException,
} from '@gitroom/nestjs-libraries/database/prisma/credits/free/guest.plan.token.service';

const SECRET = 'a-test-secret';

describe('free video plans: GuestPlanTokenService', () => {
  const service = new GuestPlanTokenService();
  const header = (token: string) => `Guest ${token}`;
  const now = Math.floor(Date.now() / 1000);

  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  it('signs a token that verifies back to the phone and the session', () => {
    const token = service.sign('phone-1', 'session-1');

    expect(service.verify(header(token))).toEqual({ deviceId: 'phone-1', sessionId: 'session-1' });
  });

  it('lives six hours', () => {
    const token = service.sign('phone-1', 'session-1', new Date(now * 1000));
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

    expect(payload.kind).toBe(GUEST_PLAN_TOKEN_KIND);
    expect(payload.exp - payload.iat).toBe(GUEST_PLAN_TOKEN_TTL_SECONDS);
    expect(GUEST_PLAN_TOKEN_TTL_SECONDS).toBe(6 * 3600);
  });

  it('refuses an expired token', () => {
    const old = service.sign('phone-1', 'session-1', new Date((now - 7 * 3600) * 1000));

    expect(() => service.verify(header(old))).toThrow(GuestTokenInvalidException);
  });

  it('refuses a missing header, a Bearer header and a bare token', () => {
    const token = service.sign('phone-1', 'session-1');

    expect(() => service.verify(undefined)).toThrow(GuestTokenInvalidException);
    expect(() => service.verify('')).toThrow(GuestTokenInvalidException);
    expect(() => service.verify(`Bearer ${token}`)).toThrow(GuestTokenInvalidException);
    expect(() => service.verify(token)).toThrow(GuestTokenInvalidException);
  });

  it('refuses a token with a bad signature', () => {
    const forged = sign(
      { kind: GUEST_PLAN_TOKEN_KIND, deviceId: 'phone-1', sessionId: 'session-1', exp: now + 600 },
      'another-secret'
    );

    expect(() => service.verify(header(forged))).toThrow(GuestTokenInvalidException);
  });

  it('refuses a device access token (sub and sid, no kind) as a guest token', () => {
    const access = sign({ sub: 'user-1', sid: 'session-1', iat: now, exp: now + 600 }, SECRET);

    expect(() => service.verify(header(access))).toThrow(GuestTokenInvalidException);
  });

  it('refuses a token of another kind, even with the same fields', () => {
    const other = sign({ kind: 'something_else', deviceId: 'phone-1', sessionId: 'session-1', exp: now + 600 }, SECRET);

    expect(() => service.verify(header(other))).toThrow(GuestTokenInvalidException);
  });

  it('refuses a guest-looking token that also has a sub, one without an expiry and one with missing fields', () => {
    const withSub = sign(
      { kind: GUEST_PLAN_TOKEN_KIND, sub: 'user-1', deviceId: 'phone-1', sessionId: 'session-1', exp: now + 600 },
      SECRET
    );
    const forever = sign({ kind: GUEST_PLAN_TOKEN_KIND, deviceId: 'phone-1', sessionId: 'session-1' }, SECRET);
    const noSession = sign({ kind: GUEST_PLAN_TOKEN_KIND, deviceId: 'phone-1', exp: now + 600 }, SECRET);

    for (const token of [withSub, forever, noSession]) {
      expect(() => service.verify(header(token))).toThrow(GuestTokenInvalidException);
    }
  });

  it('answers 401 GUEST_TOKEN_INVALID', () => {
    let err: any;
    try {
      service.verify(undefined);
    } catch (e) {
      err = e;
    }
    expect(err.getStatus()).toBe(401);
    expect(err.getResponse()).toMatchObject({ code: 'GUEST_TOKEN_INVALID' });
  });
});

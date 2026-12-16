// Free video plans (set TSF): the guest token. A phone that started a free guest plan holds one token for that one session:
// it names the phone and the session and is valid six hours. It is signed with the server's JWT secret like the device access
// tokens, but carries `kind: 'guest_plan'` and no `sub`: the guest routes accept nothing else, and the access-token check
// (which needs a `sub` and a device session) accepts nothing of this kind.
import { HttpException, Injectable } from '@nestjs/common';
import { AuthService } from '@gitroom/helpers/auth/auth.service';

// The kind of the token, and how long it lives.
export const GUEST_PLAN_TOKEN_KIND = 'guest_plan';
export const GUEST_PLAN_TOKEN_TTL_SECONDS = 6 * 60 * 60;

// What a valid guest token says.
export interface GuestPlanClaims {
  deviceId: string;
  sessionId: string;
}

// A missing, malformed, expired or foreign guest token: 401 GUEST_TOKEN_INVALID.
export class GuestTokenInvalidException extends HttpException {
  constructor() {
    super({ statusCode: 401, code: 'GUEST_TOKEN_INVALID' }, 401);
  }
}

@Injectable()
export class GuestPlanTokenService {
  // The token for the session of the phone.
  sign(deviceId: string, sessionId: string, now = new Date()): string {
    const iat = Math.floor(now.getTime() / 1000);
    return AuthService.signJWT({
      kind: GUEST_PLAN_TOKEN_KIND,
      deviceId,
      sessionId,
      iat,
      exp: iat + GUEST_PLAN_TOKEN_TTL_SECONDS,
    });
  }

  // The claims of the `Authorization: Guest <token>` header; 401 for anything else (a Bearer header, a token of another
  // kind, a token without an expiry, a bad signature, an old token).
  verify(authorization: string | undefined): GuestPlanClaims {
    const token = /^Guest\s+(\S+)$/.exec(authorization?.trim() ?? '')?.[1];
    if (!token) {
      throw new GuestTokenInvalidException();
    }
    let payload: Record<string, unknown>;
    try {
      payload = AuthService.verifyJWT(token) as Record<string, unknown>;
    } catch {
      throw new GuestTokenInvalidException();
    }
    if (
      !payload ||
      typeof payload !== 'object' ||
      payload.kind !== GUEST_PLAN_TOKEN_KIND ||
      payload.sub !== undefined ||
      typeof payload.exp !== 'number' ||
      typeof payload.deviceId !== 'string' ||
      typeof payload.sessionId !== 'string' ||
      !payload.deviceId ||
      !payload.sessionId
    ) {
      throw new GuestTokenInvalidException();
    }
    return { deviceId: payload.deviceId, sessionId: payload.sessionId };
  }
}

// Free video plans (set TSF): the one-time challenge of a guest plan. The app asks for one, binds a Play Integrity token to
// it (together with the phone's id) and sends it back with the start; a challenge works once, for the phone it was made for,
// for five minutes. Kept in Redis for its short life (like the web hand-off codes).
import { HttpException, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'crypto';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

// How long a challenge lives.
export const CHALLENGE_TTL_SECONDS = 5 * 60;
// A challenge as the app sends it back: 32 random bytes, base64url (43 characters).
export const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

// An unknown, used, expired or foreign challenge: 410 CHALLENGE_INVALID. A challenge that is not even shaped like one: 400.
export class ChallengeInvalidException extends HttpException {
  constructor(malformed = false) {
    super({ code: 'CHALLENGE_INVALID' }, malformed ? 400 : 410);
  }
}

// The key a challenge is kept under: its hash, so Redis never holds a usable challenge.
const keyOf = (challenge: string) =>
  `free-plans:guest-challenge:${createHash('sha256').update(challenge).digest('hex')}`;

@Injectable()
export class GuestChallengeService {
  // A new challenge for the phone, kept for five minutes.
  async issue(deviceId: string): Promise<{ challenge: string; expiresAt: string }> {
    const challenge = randomBytes(32).toString('base64url');
    const expiresAtMs = Date.now() + CHALLENGE_TTL_SECONDS * 1000;
    await ioRedis.set(
      keyOf(challenge),
      JSON.stringify({ deviceId, expiresAtMs }),
      'EX',
      CHALLENGE_TTL_SECONDS
    );
    return { challenge, expiresAt: new Date(expiresAtMs).toISOString() };
  }

  // Uses the challenge up. It is deleted first, so a challenge never works twice, even when the phone or the age is wrong
  // (a guess costs the challenge); of two requests with the same challenge only the one whose delete counted goes on.
  async consume(challenge: unknown, deviceId: string): Promise<void> {
    if (typeof challenge !== 'string' || !CHALLENGE_PATTERN.test(challenge)) {
      throw new ChallengeInvalidException(true);
    }
    const key = keyOf(challenge);
    const raw = await ioRedis.get(key);
    if (typeof raw !== 'string' || (await ioRedis.del(key)) !== 1) {
      throw new ChallengeInvalidException();
    }
    let stored: { deviceId?: unknown; expiresAtMs?: unknown };
    try {
      stored = JSON.parse(raw);
    } catch {
      throw new ChallengeInvalidException();
    }
    if (
      stored.deviceId !== deviceId ||
      typeof stored.expiresAtMs !== 'number' ||
      stored.expiresAtMs < Date.now()
    ) {
      throw new ChallengeInvalidException();
    }
  }
}

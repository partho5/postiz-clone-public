// Free video plans (set TSF): the Play Integrity checks of a guest plan start. Google is replaced by a stub decoder, so the
// spec needs no network: each verdict failing, a wrong hash, a stale token, a missing token and the test phones.
import {
  PLAY_INTEGRITY_PACKAGE,
  IntegrityPayload,
  PlayIntegrityService,
  requestHashOf,
} from '@gitroom/nestjs-libraries/database/prisma/credits/free/play.integrity.service';
import { FreePlansException } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';

const DEVICE = '11111111-2222-4333-8444-555555555555';
const CHALLENGE = 'A'.repeat(43);
const KEY = JSON.stringify({ type: 'service_account' });

// A service whose answer from Google is what the spec says.
class StubbedIntegrity extends PlayIntegrityService {
  answer: IntegrityPayload | Error = {};
  decoded: string[] = [];
  protected override async decode(token: string): Promise<IntegrityPayload> {
    this.decoded.push(token);
    if (this.answer instanceof Error) {
      throw this.answer;
    }
    return this.answer;
  }
}

// What Google answers for the genuine app on a genuine phone, for this challenge and phone, made now.
const genuine = (over: Partial<IntegrityPayload> = {}): IntegrityPayload => ({
  requestDetails: {
    requestPackageName: PLAY_INTEGRITY_PACKAGE,
    requestHash: requestHashOf(CHALLENGE, DEVICE),
    timestampMillis: String(Date.now()),
  },
  appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: PLAY_INTEGRITY_PACKAGE },
  deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY', 'MEETS_STRONG_INTEGRITY'] },
  accountDetails: { appLicensingVerdict: 'LICENSED' },
  ...over,
});

const build = (env: NodeJS.ProcessEnv = {}) =>
  new StubbedIntegrity(
    new FreePlansSettings({
      PLAY_INTEGRITY_PROJECT_NUMBER: '123456',
      PLAY_INTEGRITY_SA_KEY: KEY,
      ...env,
    })
  );

const check = (service: StubbedIntegrity, token: string | undefined = 'token', deviceId = DEVICE) =>
  service.check({ deviceId, challenge: CHALLENGE, token });

describe('free video plans: PlayIntegrityService', () => {
  it('computes the request hash as base64url(sha256(challenge|deviceId)), the vector the app also tests', () => {
    // sha256 of the 43 letters A, a pipe and the phone id, base64url without padding (computed outside the code)
    const hash = requestHashOf(CHALLENGE, DEVICE);
    expect(hash).toBe('0cgvTaoQyS1IX0WgPmSXVrlT7CQGSPVjMK69PYOSu7Y');
    expect(requestHashOf(CHALLENGE, '11111111-2222-4333-8444-555555555556')).not.toBe(hash);
    expect(requestHashOf('B'.repeat(43), DEVICE)).not.toBe(hash);
  });

  it('accepts the genuine app on a genuine phone', async () => {
    const service = build();
    service.answer = genuine();

    expect(await check(service)).toBeNull();
    expect(service.decoded).toEqual(['token']);
  });

  it('refuses a missing or empty token without asking Google', async () => {
    const service = build();

    expect(await check(service, undefined)).toBe('token_missing');
    expect(await check(service, '   ')).toBe('token_missing');
    expect(service.decoded).toEqual([]);
  });

  it('refuses a token that is too long without asking Google', async () => {
    const service = build();

    expect(await check(service, 'x'.repeat(20001))).toBe('token_too_long');
    expect(service.decoded).toEqual([]);
  });

  it('refuses a token Google cannot decode', async () => {
    const service = build();
    service.answer = new Error('400 invalid token');

    expect(await check(service)).toBe('token_not_decoded');
  });

  it('refuses a wrong request hash: another challenge, another phone, or none', async () => {
    const service = build();
    service.answer = genuine({
      requestDetails: { ...genuine().requestDetails, requestHash: requestHashOf('B'.repeat(43), DEVICE) },
    });
    expect(await check(service)).toBe('request_hash_mismatch');

    service.answer = genuine({
      requestDetails: { ...genuine().requestDetails, requestHash: requestHashOf(CHALLENGE, 'other-phone') },
    });
    expect(await check(service)).toBe('request_hash_mismatch');

    service.answer = genuine({ requestDetails: { ...genuine().requestDetails, requestHash: undefined } });
    expect(await check(service)).toBe('request_hash_mismatch');
  });

  it('refuses a token older than 2 minutes, one from the future, and one with no time', async () => {
    const service = build();
    const at = (timestampMillis: string | undefined) =>
      genuine({ requestDetails: { ...genuine().requestDetails, timestampMillis } });

    service.answer = at(String(Date.now() - 2 * 60 * 1000 - 5000));
    expect(await check(service)).toBe('token_stale');
    service.answer = at(String(Date.now() + 3 * 60 * 1000));
    expect(await check(service)).toBe('token_stale');
    service.answer = at(undefined);
    expect(await check(service)).toBe('token_stale');
    service.answer = at(String(Date.now() - 60 * 1000));
    expect(await check(service)).toBeNull();
  });

  it('refuses a token made for another package', async () => {
    const service = build();
    service.answer = genuine({
      requestDetails: { ...genuine().requestDetails, requestPackageName: 'com.example.copy' },
    });

    expect(await check(service)).toBe('package_mismatch');
  });

  it('refuses an app that Play does not recognize (modified, sideloaded, unknown)', async () => {
    const service = build();
    for (const verdict of ['UNRECOGNIZED_VERSION', 'UNEVALUATED', undefined]) {
      service.answer = genuine({ appIntegrity: { appRecognitionVerdict: verdict, packageName: PLAY_INTEGRITY_PACKAGE } });
      expect(await check(service)).toBe('app_not_recognized');
    }
    service.answer = genuine({ appIntegrity: undefined });
    expect(await check(service)).toBe('app_not_recognized');
  });

  it('refuses a device that does not meet device integrity (rooted, emulator, no verdict)', async () => {
    const service = build();
    for (const verdict of [[], ['MEETS_BASIC_INTEGRITY'], ['MEETS_VIRTUAL_INTEGRITY'], undefined]) {
      service.answer = genuine({ deviceIntegrity: { deviceRecognitionVerdict: verdict } });
      expect(await check(service)).toBe('device_not_genuine');
    }
    service.answer = genuine({ deviceIntegrity: undefined });
    expect(await check(service)).toBe('device_not_genuine');
  });

  it('refuses an app that is not licensed (not installed from Play)', async () => {
    const service = build();
    for (const verdict of ['UNLICENSED', 'UNEVALUATED', undefined]) {
      service.answer = genuine({ accountDetails: { appLicensingVerdict: verdict } });
      expect(await check(service)).toBe('app_not_licensed');
    }
    service.answer = genuine({ accountDetails: undefined });
    expect(await check(service)).toBe('app_not_licensed');
  });

  it('refuses a response made for a Play Console test (isTestingResponse)', async () => {
    const service = build();
    service.answer = genuine({ testingDetails: { isTestingResponse: true } });

    expect(await check(service)).toBe('testing_response');
  });

  describe('a phone of FREE_PLANS_TEST_DEVICE_IDS', () => {
    const testEnv = { FREE_PLANS_TEST_DEVICE_IDS: `other, ${DEVICE.toUpperCase()}` };

    it('needs no token (a debug build over adb)', async () => {
      const service = build(testEnv);

      expect(await check(service, undefined)).toBeNull();
      expect(service.decoded).toEqual([]);
    });

    it('skips the verdicts, the package and the testing flag', async () => {
      const service = build(testEnv);
      service.answer = genuine({
        requestDetails: { ...genuine().requestDetails, requestPackageName: 'com.jovoc.debug' },
        appIntegrity: { appRecognitionVerdict: 'UNRECOGNIZED_VERSION' },
        deviceIntegrity: { deviceRecognitionVerdict: [] },
        accountDetails: { appLicensingVerdict: 'UNLICENSED' },
        testingDetails: { isTestingResponse: true },
      });

      expect(await check(service)).toBeNull();
    });

    it('still checks the hash and the age of a token it does send', async () => {
      const service = build(testEnv);
      service.answer = genuine({
        requestDetails: { ...genuine().requestDetails, requestHash: requestHashOf('B'.repeat(43), DEVICE) },
      });
      expect(await check(service)).toBe('request_hash_mismatch');

      service.answer = genuine({
        requestDetails: { ...genuine().requestDetails, timestampMillis: String(Date.now() - 10 * 60 * 1000) },
      });
      expect(await check(service)).toBe('token_stale');
    });

    it('is not a pass for another phone', async () => {
      const service = build(testEnv);

      expect(await check(service, undefined, '99999999-2222-4333-8444-555555555555')).toBe('token_missing');
    });
  });

  describe('assertGenuine', () => {
    it('resolves for a genuine token', async () => {
      const service = build();
      service.answer = genuine();

      await expect(
        service.assertGenuine({ deviceId: DEVICE, challenge: CHALLENGE, token: 'token' })
      ).resolves.toBeUndefined();
    });

    it('throws 403 INTEGRITY_FAILED for any refusal, and never puts the reason or the token in the answer', async () => {
      const service = build();
      service.answer = genuine({ accountDetails: { appLicensingVerdict: 'UNLICENSED' } });

      let err: any;
      try {
        await service.assertGenuine({ deviceId: DEVICE, challenge: CHALLENGE, token: 'secret-token' });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(FreePlansException);
      expect(err.getStatus()).toBe(403);
      expect(err.getResponse()).toEqual({ code: 'INTEGRITY_FAILED' });
    });
  });
});

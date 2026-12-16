// Free video plans (set TSF): the Google Play Integrity check that lets only the genuine app start a free guest plan. The
// phone asks Play Integrity (standard request) for a token that carries `requestHash` = base64url(sha256(challenge + "|" +
// deviceId)); the server asks Google to decode that token and checks who the app is, how fresh the token is, that the hash
// is the one of this challenge and this phone, and Google's verdicts about the app, the device and the licence. Any failure
// is a refusal before any AI call. The reasons are logged (never the token).
import { Injectable, Logger } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import { google, playintegrity_v1 } from 'googleapis';
import { FreePlansException } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';

// The package of the app (the app's `applicationId`); a token made for any other app is refused.
export const PLAY_INTEGRITY_PACKAGE = 'com.jovoc.facecampresentationrecorder';
// How old (or how far in the future) the token's own timestamp may be.
export const INTEGRITY_TOKEN_MAX_AGE_MS = 2 * 60 * 1000;
// The longest token accepted (real tokens are a few kilobytes); anything longer is not sent to Google.
export const INTEGRITY_TOKEN_MAX_LENGTH = 20000;

const SCOPE = 'https://www.googleapis.com/auth/playintegrity';
const DECODE_TIMEOUT_MS = 8000;

// What the check reads of Google's decoded token.
export type IntegrityPayload = playintegrity_v1.Schema$TokenPayloadExternal;

// What the app sends, and what the server knows about it.
export interface IntegrityCheckInput {
  deviceId: string;
  challenge: string;
  // The token from the `X-Integrity-Token` header; undefined when the phone sent none
  token: string | undefined;
}

// `base64url(sha256(challenge + "|" + deviceId))`: what the app puts into the request hash and what the server expects back.
export const requestHashOf = (challenge: string, deviceId: string) =>
  createHash('sha256').update(`${challenge}|${deviceId}`).digest('base64url');

// Whether two strings are equal, in constant time.
const sameText = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

@Injectable()
export class PlayIntegrityService {
  private readonly _logger = new Logger(PlayIntegrityService.name);
  private _client: playintegrity_v1.Playintegrity | null = null;

  // Receives the settings (the service account key, the test device list).
  constructor(private _settings: FreePlansSettings) {}

  // Refuses with 403 INTEGRITY_FAILED unless the token proves the genuine app on a genuine phone for this challenge and
  // this phone.
  async assertGenuine(input: IntegrityCheckInput): Promise<void> {
    const reason = await this.check(input);
    if (reason) {
      this._logger.warn(
        `free plans: integrity refused reason=${reason} device=${input.deviceId.slice(0, 8)}`
      );
      throw new FreePlansException('INTEGRITY_FAILED');
    }
  }

  // The reason the token is refused, or null when it is accepted. A phone of the test list (a debug build over adb) needs
  // no token and skips Google's verdicts, but a token it does send is still checked for its hash and its age.
  async check(input: IntegrityCheckInput): Promise<string | null> {
    const test = this._settings.isTestDevice(input.deviceId);
    const token = input.token?.trim();
    if (!token) {
      return test ? null : 'token_missing';
    }
    if (token.length > INTEGRITY_TOKEN_MAX_LENGTH) {
      return 'token_too_long';
    }
    let payload: IntegrityPayload;
    try {
      payload = await this.decode(token);
    } catch (err) {
      this._logger.warn(`free plans: integrity token not decoded: ${(err as Error).message}`);
      return test ? null : 'token_not_decoded';
    }
    const request = payload.requestDetails;
    const hash = request?.requestHash;
    if (!hash || !sameText(hash, requestHashOf(input.challenge, input.deviceId))) {
      return 'request_hash_mismatch';
    }
    const issuedAt = Number(request?.timestampMillis);
    if (
      !Number.isFinite(issuedAt) ||
      Math.abs(Date.now() - issuedAt) > INTEGRITY_TOKEN_MAX_AGE_MS
    ) {
      return 'token_stale';
    }
    if (test) {
      return null;
    }
    if (request?.requestPackageName !== PLAY_INTEGRITY_PACKAGE) {
      return 'package_mismatch';
    }
    if (payload.testingDetails?.isTestingResponse) {
      return 'testing_response';
    }
    const app = payload.appIntegrity;
    if (app?.appRecognitionVerdict !== 'PLAY_RECOGNIZED') {
      return 'app_not_recognized';
    }
    if (app.packageName && app.packageName !== PLAY_INTEGRITY_PACKAGE) {
      return 'package_mismatch';
    }
    if (
      !payload.deviceIntegrity?.deviceRecognitionVerdict?.includes(
        'MEETS_DEVICE_INTEGRITY'
      )
    ) {
      return 'device_not_genuine';
    }
    if (payload.accountDetails?.appLicensingVerdict !== 'LICENSED') {
      return 'app_not_licensed';
    }
    return null;
  }

  // Asks Google to decode the token (the service account of PLAY_INTEGRITY_SA_KEY signs the request). Protected so a spec
  // can answer without the network.
  protected async decode(token: string): Promise<IntegrityPayload> {
    const response = await this.client().v1.decodeIntegrityToken(
      {
        packageName: PLAY_INTEGRITY_PACKAGE,
        requestBody: { integrityToken: token },
      },
      { timeout: DECODE_TIMEOUT_MS }
    );
    const payload = response.data.tokenPayloadExternal;
    if (!payload) {
      throw new Error('Google answered no token payload');
    }
    return payload;
  }

  // The Google client, made once; a missing key is an error here (the start route refuses first when guest plans are closed).
  private client() {
    if (!this._client) {
      const key = this._settings.integritySaKey;
      if (!key) {
        throw new Error('PLAY_INTEGRITY_SA_KEY is not set');
      }
      const auth = new google.auth.GoogleAuth({
        credentials: JSON.parse(key),
        scopes: [SCOPE],
      });
      this._client = google.playintegrity({ version: 'v1', auth });
    }
    return this._client;
  }
}

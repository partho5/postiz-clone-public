// Free video plans (set TSF): the server settings of the free AI video plans, read from the environment when the
// server starts. The app never knows these numbers; it shows what GET /free-plans answers.
import { Logger } from '@nestjs/common';

// The defaults, used for a missing or invalid setting.
export const FREE_PLANS_DEFAULTS = {
  signedOut: 3,
  total: 10,
  dailyCap: 300,
  revisions: 3,
} as const;

// A whole number of at least zero from the environment; a missing value is the default, an invalid one is the
// default plus a warning (never a crash).
export function readCount(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  warn: (message: string) => void
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }
  if (!/^\d{1,9}$/.test(raw)) {
    warn(`${name}="${raw}" is not a whole number, using ${fallback}`);
    return fallback;
  }
  return Number(raw);
}

// Provided in the database module through a factory (`new FreePlansSettings(process.env)`), so Nest has no
// constructor parameter to resolve.
export class FreePlansSettings {
  // Free plans of a phone that is not signed in (FREE_PLANS_SIGNED_OUT)
  readonly signedOut: number;
  // Free plans of a signed-in account or phone, the signed-out ones included (FREE_PLANS_TOTAL)
  readonly total: number;
  // Free plan starts of everyone together per UTC day (FREE_PLANS_DAILY_CAP)
  readonly dailyCap: number;
  // Revisions one free session allows (FREE_PLAN_REVISIONS)
  readonly revisions: number;
  // Device ids that pass the Play Integrity verdict checks (FREE_PLANS_TEST_DEVICE_IDS, comma list)
  readonly testDeviceIds: ReadonlySet<string>;
  // The Google Cloud project number linked to the app in Play Console (PLAY_INTEGRITY_PROJECT_NUMBER), digits only
  readonly integrityProjectNumber: string | null;
  // The service account key JSON of that project (PLAY_INTEGRITY_SA_KEY); only a valid JSON object is kept
  readonly integritySaKey: string | null;

  // Reads the settings; `env` is injectable for specs.
  constructor(env: NodeJS.ProcessEnv = process.env) {
    const logger = new Logger(FreePlansSettings.name);
    const warn = (message: string) => logger.warn(message);
    this.signedOut = readCount(env, 'FREE_PLANS_SIGNED_OUT', FREE_PLANS_DEFAULTS.signedOut, warn);
    this.total = readCount(env, 'FREE_PLANS_TOTAL', FREE_PLANS_DEFAULTS.total, warn);
    this.dailyCap = readCount(env, 'FREE_PLANS_DAILY_CAP', FREE_PLANS_DEFAULTS.dailyCap, warn);
    this.revisions = readCount(env, 'FREE_PLAN_REVISIONS', FREE_PLANS_DEFAULTS.revisions, warn);
    if (this.total < this.signedOut) {
      warn(
        `FREE_PLANS_TOTAL (${this.total}) is below FREE_PLANS_SIGNED_OUT (${this.signedOut}): signing in gives no more plans`
      );
    }
    this.testDeviceIds = new Set(
      (env.FREE_PLANS_TEST_DEVICE_IDS ?? '')
        .split(',')
        .map((id) => id.trim().toLowerCase())
        .filter(Boolean)
    );
    this.integrityProjectNumber = FreePlansSettings.projectNumber(env.PLAY_INTEGRITY_PROJECT_NUMBER, warn);
    this.integritySaKey = FreePlansSettings.serviceAccountKey(env.PLAY_INTEGRITY_SA_KEY, warn);
  }

  // Guest plans need both Play Integrity settings; without them they stay closed (fail-closed).
  get guestAvailable(): boolean {
    return this.integrityProjectNumber !== null && this.integritySaKey !== null;
  }

  // True for a device id of the test list (a debug build over adb).
  isTestDevice(deviceId: string): boolean {
    return this.testDeviceIds.has(deviceId.trim().toLowerCase());
  }

  private static projectNumber(raw: string | undefined, warn: (m: string) => void) {
    const value = raw?.trim();
    if (!value) {
      return null;
    }
    if (!/^\d+$/.test(value)) {
      warn('PLAY_INTEGRITY_PROJECT_NUMBER is not a project number (digits only), guest plans stay closed');
      return null;
    }
    return value;
  }

  private static serviceAccountKey(raw: string | undefined, warn: (m: string) => void) {
    const value = raw?.trim();
    if (!value) {
      return null;
    }
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return value;
      }
    } catch {
      // falls through to the warning
    }
    warn('PLAY_INTEGRITY_SA_KEY is not a JSON object, guest plans stay closed');
    return null;
  }
}

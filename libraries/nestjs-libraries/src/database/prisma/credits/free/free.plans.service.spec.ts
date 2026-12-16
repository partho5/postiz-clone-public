// Free video plans (set TSF): the state of GET /free-plans and the reserve rules on a hand-made repository. The
// counts across phones and accounts, the refunds, the daily cap and the race guard are in the repository spec
// (the database block), which runs on a real Postgres.
import {
  FreePlansException,
  FreePlansService,
  validDeviceId,
} from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';
import { FreePlansSettings } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.settings';

const KEY = JSON.stringify({ type: 'service_account' });

describe('free video plans: FreePlansService', () => {
  let repo: {
    used: jest.Mock;
    startedSince: jest.Mock;
    reserve: jest.Mock;
    refund: jest.Mock;
    attachDevice: jest.Mock;
  };
  let accounts: { getAccountByOwner: jest.Mock };
  let entitlements: { planFor: jest.Mock; featuresFor: jest.Mock };

  const build = (env: NodeJS.ProcessEnv = {}) =>
    new FreePlansService(
      repo as any,
      new FreePlansSettings(env),
      accounts as any,
      entitlements as any
    );

  beforeEach(() => {
    repo = {
      used: jest.fn().mockResolvedValue(0),
      startedSince: jest.fn().mockResolvedValue(0),
      reserve: jest.fn().mockResolvedValue({ reserved: true }),
      refund: jest.fn().mockResolvedValue(true),
      attachDevice: jest.fn().mockResolvedValue(undefined),
    };
    accounts = {
      getAccountByOwner: jest.fn(async (userId: string) => ({ id: `acc-${userId}` })),
    };
    entitlements = {
      planFor: jest.fn().mockResolvedValue('PLAN_0'),
      featuresFor: jest.fn().mockResolvedValue([]),
    };
  });

  describe('stateOf', () => {
    it('answers a guest with the signed-out limit and the count of the phone alone', async () => {
      repo.used.mockResolvedValue(1);

      const state = await build().stateOf('phone-1');

      expect(repo.used).toHaveBeenCalledWith('phone-1', null);
      expect(state).toEqual({
        limitSignedOut: 3,
        limitTotal: 10,
        used: 1,
        left: 2,
        signedIn: false,
        unlimited: false,
        guestAvailable: false,
        cloudProjectNumber: null,
        pausedToday: false,
      });
    });

    it('answers a signed-in user with the total limit and the count of the account and the phone', async () => {
      repo.used.mockResolvedValue(4);

      const state = await build().stateOf('phone-1', 'u1');

      expect(repo.used).toHaveBeenCalledWith('phone-1', 'acc-u1');
      expect(state.signedIn).toBe(true);
      expect(state.used).toBe(4);
      expect(state.left).toBe(6);
    });

    it('never answers a negative number left', async () => {
      repo.used.mockResolvedValue(15);

      expect((await build().stateOf('phone-1', 'u1')).left).toBe(0);
      expect((await build().stateOf('phone-1')).left).toBe(0);
    });

    it('marks an account with the weekly plan feature as unlimited', async () => {
      entitlements.featuresFor.mockResolvedValue(['content_plan']);

      expect((await build().stateOf('phone-1', 'u1')).unlimited).toBe(true);
    });

    it('treats a signed-in user without an account as a guest', async () => {
      accounts.getAccountByOwner.mockResolvedValue(null);

      const state = await build().stateOf('phone-1', 'u1');

      expect(state.signedIn).toBe(false);
      expect(repo.used).toHaveBeenCalledWith('phone-1', null);
    });

    it('shows the project number only when guest plans are available', async () => {
      const closed = await build({ PLAY_INTEGRITY_PROJECT_NUMBER: '42' }).stateOf('phone-1');
      const open = await build({
        PLAY_INTEGRITY_PROJECT_NUMBER: '42',
        PLAY_INTEGRITY_SA_KEY: KEY,
      }).stateOf('phone-1');

      expect(closed).toMatchObject({ guestAvailable: false, cloudProjectNumber: null });
      expect(open).toMatchObject({ guestAvailable: true, cloudProjectNumber: '42' });
    });

    it('pauses for the day when the starts of today reach the cap, counted from the start of the UTC day', async () => {
      repo.startedSince.mockResolvedValue(300);

      const state = await build().stateOf('phone-1');

      const since: Date = repo.startedSince.mock.calls[0][0];
      expect(state.pausedToday).toBe(true);
      expect(since.getUTCHours() + since.getUTCMinutes() + since.getUTCSeconds()).toBe(0);
      expect(Date.now() - since.getTime()).toBeLessThan(24 * 3600 * 1000);
    });

    it('is not paused one start below the cap', async () => {
      repo.startedSince.mockResolvedValue(299);

      expect((await build().stateOf('phone-1')).pausedToday).toBe(false);
    });

    it('follows the settings, not the code', async () => {
      const state = await build({
        FREE_PLANS_SIGNED_OUT: '1',
        FREE_PLANS_TOTAL: '4',
        FREE_PLANS_DAILY_CAP: '5',
      }).stateOf('phone-1');

      expect(state).toMatchObject({ limitSignedOut: 1, limitTotal: 4, left: 1 });
    });
  });

  describe('reserve', () => {
    it('asks the repository with the signed-out limit for a guest', async () => {
      await build().reserve('phone-1', null, 'session-1');

      expect(repo.reserve).toHaveBeenCalledWith(
        expect.objectContaining({
          deviceId: 'phone-1',
          accountId: null,
          sessionId: 'session-1',
          limit: 3,
          dailyCap: 300,
        })
      );
    });

    it('asks with the total limit for an account', async () => {
      await build().reserve('phone-1', 'acc-1', 'session-1');

      expect(repo.reserve).toHaveBeenCalledWith(
        expect.objectContaining({ accountId: 'acc-1', limit: 10 })
      );
    });

    it('throws 403 FREE_PLANS_USED when the caller has no plan left', async () => {
      repo.reserve.mockResolvedValue({ reserved: false, reason: 'USED' });

      const err = await build().reserve('phone-1', null, 's').catch((e) => e);

      expect(err).toBeInstanceOf(FreePlansException);
      expect(err.getStatus()).toBe(403);
      expect(err.getResponse()).toEqual({ code: 'FREE_PLANS_USED' });
    });

    it('throws 503 FREE_PLANS_PAUSED when the daily cap is reached', async () => {
      repo.reserve.mockResolvedValue({ reserved: false, reason: 'PAUSED' });

      const err = await build().reserve('phone-1', null, 's').catch((e) => e);

      expect(err.getStatus()).toBe(503);
      expect(err.getResponse()).toEqual({ code: 'FREE_PLANS_PAUSED' });
    });
  });

  it('refunds by session id', async () => {
    expect(await build().refund('session-1')).toBe(true);
    expect(repo.refund).toHaveBeenCalledWith('session-1');
  });

  it('ties the plans of a phone to the account that signed in on it', async () => {
    await build().attachDevice('phone-1', 'acc-1');

    expect(repo.attachDevice).toHaveBeenCalledWith('phone-1', 'acc-1');
  });

  it('exposes the revision limit of a free session from the settings', () => {
    expect(build().revisionLimit).toBe(3);
    expect(build({ FREE_PLAN_REVISIONS: '1' }).revisionLimit).toBe(1);
  });

  describe('the rules of a free session', () => {
    it('allows a revise while fewer than FREE_PLAN_REVISIONS revisions were made (version 1 = none yet)', () => {
      const service = build({ FREE_PLAN_REVISIONS: '3' });

      expect(() => service.assertReviseAllowed(1)).not.toThrow();
      expect(() => service.assertReviseAllowed(3)).not.toThrow();
    });

    it('refuses the revise after the last one with 403 FREE_PLAN_REVISIONS_USED', () => {
      const service = build({ FREE_PLAN_REVISIONS: '3' });

      let err: any;
      try {
        service.assertReviseAllowed(4);
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(FreePlansException);
      expect(err.getStatus()).toBe(403);
      expect(err.getResponse()).toEqual({ code: 'FREE_PLAN_REVISIONS_USED' });
    });

    it('allows no revise at all when the setting is 0', () => {
      expect(() => build({ FREE_PLAN_REVISIONS: '0' }).assertReviseAllowed(1)).toThrow(FreePlansException);
    });

    it('allows the first propose only: a second one is 409 PROPOSAL_STALE', () => {
      const service = build();

      expect(() => service.assertProposeAllowed(0)).not.toThrow();
      let err: any;
      try {
        service.assertProposeAllowed(1);
      } catch (e) {
        err = e;
      }
      expect(err.getStatus()).toBe(409);
      expect(err.getResponse()).toMatchObject({ code: 'PROPOSAL_STALE' });
    });

    it('answers the new codes with their statuses', () => {
      expect(new FreePlansException('INTEGRITY_FAILED').getStatus()).toBe(403);
      expect(new FreePlansException('GUEST_UNAVAILABLE').getStatus()).toBe(503);
      expect(new FreePlansException('FREE_PLANS_PAUSED').getStatus()).toBe(503);
      expect(new FreePlansException('FREE_PLANS_USED').getStatus()).toBe(403);
    });
  });

  describe('accountIdOf and validDeviceId (TSF-03)', () => {
    it('accountIdOf answers the account of the user the state counts under, or null', async () => {
      await expect(build().accountIdOf('u1')).resolves.toBe('acc-u1');
      accounts.getAccountByOwner.mockResolvedValue(null);
      await expect(build().accountIdOf('u1')).resolves.toBeNull();
    });

    it('validDeviceId trims a UUID and refuses anything else with 400 DEVICE_ID_INVALID', () => {
      const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
      expect(validDeviceId(` ${id}\n`)).toBe(id);
      for (const bad of [undefined, null, 42, '', 'abc', `${id}x`, 'z8fad5b-d9cb-469f-a165-70867728950e']) {
        let thrown: any;
        try {
          validDeviceId(bad);
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toMatchObject({ status: 400, response: { statusCode: 400, code: 'DEVICE_ID_INVALID' } });
      }
    });
  });
});

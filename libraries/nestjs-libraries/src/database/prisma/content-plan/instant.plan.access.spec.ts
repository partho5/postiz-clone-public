// Free video plans (set TSF, TSF-03): who may use the instant video plan routes. Needs no network, database or Temporal: the
// plan, the session service and the free plan ledger are stubs. Covers the feature path (as the feature guard decided it),
// the free path (a signed-in user, own free sessions only, never an API key), the refusal (the guard's own 403
// FEATURE_NOT_IN_PLAN, the same for an unknown and for a not-free session) and the free start (device id, reservation under the
// account, give-back). Lives with the other content-plan specs: the jest config reads specs from libraries/nestjs-libraries/src
// only.
import { InstantPlanAccess } from '@gitroom/backend/public-api/routes/v1/instant.plan.access';
import { FreePlansException } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service';

jest.mock('@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service', () => ({ EntitlementsService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service', () => ({ PricingService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service', () => ({
  ContentPlanSessionService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service', () => ({ AccountsService: class {} }));

const org = { id: 'org-1', users: [{ role: 'ADMIN' }] } as any;
const user = { id: 'user-1' } as any;
const DEVICE = '0f8fad5b-d9cb-469f-a165-70867728950e';

function build({ hasFeature = false, requiredPlan = 'PLAN_2', freeGrant = false } = {}) {
  const entitlements = { has: jest.fn(async () => hasFeature) };
  const pricing = {
    requiredPlan: jest.fn(() => requiredPlan),
    featureRefusal: jest.fn(() => ({ message: 'The weekly video plan needs a paid plan.' })),
  };
  const sessions = { isFreeGrant: jest.fn(async () => freeGrant) };
  const freePlans = {
    accountIdOf: jest.fn(async (userId: string) => `acc-${userId}`),
    reserve: jest.fn(async () => undefined),
    refund: jest.fn(async () => true),
  };
  const access = new InstantPlanAccess(entitlements as never, pricing as never, sessions as never, freePlans as never);
  return { access, entitlements, pricing, sessions, freePlans };
}

const refused = { status: 403, response: { code: 'FEATURE_NOT_IN_PLAN', feature: 'content_plan' } };

describe('InstantPlanAccess (TSF-03)', () => {
  describe('resolve', () => {
    it('an account with the feature is not free, and nothing about free sessions is read', async () => {
      const { access, entitlements, sessions } = build({ hasFeature: true });
      await expect(access.resolve(org, user, 's-1')).resolves.toEqual({ free: false });
      expect(entitlements.has).toHaveBeenCalledWith('user-1', 'org-1', 'content_plan');
      expect(sessions.isFreeGrant).not.toHaveBeenCalled();
    });

    it('a feature that belongs to the default plan lets everyone through as the feature guard does, with no plan read', async () => {
      const { access, entitlements } = build({ requiredPlan: 'PLAN_0' });
      await expect(access.resolve(org, undefined)).resolves.toEqual({ free: false });
      expect(entitlements.has).not.toHaveBeenCalled();
    });

    it('a signed-in user without the feature is free on a route that names no session (start, open)', async () => {
      const { access, sessions } = build();
      await expect(access.resolve(org, user)).resolves.toEqual({ free: true });
      expect(sessions.isFreeGrant).not.toHaveBeenCalled();
    });

    it('a signed-in user without the feature is free on a free session of the workspace', async () => {
      const { access, sessions } = build({ freeGrant: true });
      await expect(access.resolve(org, user, 's-1')).resolves.toEqual({ free: true });
      expect(sessions.isFreeGrant).toHaveBeenCalledWith(org, 's-1');
    });

    it('a signed-in user without the feature is refused on a session that is not free, or unknown, with the guard\'s 403', async () => {
      const { access } = build({ freeGrant: false });
      await expect(access.resolve(org, user, 's-1')).rejects.toMatchObject({
        ...refused,
        response: { code: 'FEATURE_NOT_IN_PLAN', feature: 'content_plan', requiredPlan: 'PLAN_2', message: 'The weekly video plan needs a paid plan.' },
      });
    });

    it('a request without a user (an API key, an OAuth-app token) never has the free path, even for a free session', async () => {
      const { access, sessions } = build({ freeGrant: true });
      await expect(access.resolve(org, undefined)).rejects.toMatchObject(refused);
      await expect(access.resolve(org, undefined, 's-1')).rejects.toMatchObject(refused);
      expect(sessions.isFreeGrant).not.toHaveBeenCalled();
    });

    it('the plan of the user and of the workspace both count (the same call as the feature guard)', async () => {
      const { access, entitlements } = build({ hasFeature: true });
      await access.resolve(org, undefined);
      expect(entitlements.has).toHaveBeenCalledWith(null, 'org-1', 'content_plan');
    });
  });

  describe('freeStart', () => {
    it('answers the free options: freeGrant, and a gate that reserves under the phone and the account', async () => {
      const { access, freePlans } = build();
      const options = await access.freeStart(user, DEVICE);
      expect(options.freeGrant).toBe(true);
      await options.gate!.before('s-9');
      expect(freePlans.accountIdOf).toHaveBeenCalledWith('user-1');
      expect(freePlans.reserve).toHaveBeenCalledWith(DEVICE, 'acc-user-1', 's-9');
    });

    it('trims the device id and refuses a missing or non-UUID one with 400 DEVICE_ID_INVALID, reserving nothing', async () => {
      const { access, freePlans } = build();
      await expect(access.freeStart(user, undefined)).rejects.toMatchObject({ status: 400, response: { code: 'DEVICE_ID_INVALID' } });
      await expect(access.freeStart(user, 'not-a-uuid')).rejects.toMatchObject({ status: 400, response: { code: 'DEVICE_ID_INVALID' } });
      expect(freePlans.reserve).not.toHaveBeenCalled();
      const options = await access.freeStart(user, `  ${DEVICE} `);
      await options.gate!.before('s-1');
      expect(freePlans.reserve).toHaveBeenCalledWith(DEVICE, 'acc-user-1', 's-1');
    });

    it('a user without an account reserves under the phone alone', async () => {
      const { access, freePlans } = build();
      freePlans.accountIdOf.mockResolvedValue(null as never);
      const options = await access.freeStart(user, DEVICE);
      await options.gate!.before('s-1');
      expect(freePlans.reserve).toHaveBeenCalledWith(DEVICE, null, 's-1');
    });

    it('lets the refusal of the ledger through (403 FREE_PLANS_USED, 503 FREE_PLANS_PAUSED)', async () => {
      const { access, freePlans } = build();
      const options = await access.freeStart(user, DEVICE);
      freePlans.reserve.mockRejectedValueOnce(new FreePlansException('FREE_PLANS_USED') as never);
      await expect(options.gate!.before('s-1')).rejects.toMatchObject({ status: 403, response: { code: 'FREE_PLANS_USED' } });
      freePlans.reserve.mockRejectedValueOnce(new FreePlansException('FREE_PLANS_PAUSED') as never);
      await expect(options.gate!.before('s-2')).rejects.toMatchObject({ status: 503, response: { code: 'FREE_PLANS_PAUSED' } });
    });

    it('gives the plan back by session id when the start failed', async () => {
      const { access, freePlans } = build();
      const options = await access.freeStart(user, DEVICE);
      await options.gate!.failed('s-9');
      expect(freePlans.refund).toHaveBeenCalledWith('s-9');
    });
  });
});

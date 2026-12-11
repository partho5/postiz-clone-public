// api.entitlements (E4): GET /billing/plans lists, for each tier, the app features that tier grants. Runs the
// real controller, subscriptions service and pricing service on hand-made repositories, with a copy of the
// pricing file each test may edit; needs no database.
import { PlansController } from '@gitroom/backend/api/routes/plans.controller';
import {
  FEATURE_KEYS,
  PRICING,
  PricingConfig,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PaypalSubscriptionsService } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.service';

// The file under test is a copy each test may edit; the checked-in values stay in FILE.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config',
  () => {
    const actual = jest.requireActual(
      '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
    );
    return { ...actual, PRICING: structuredClone(actual.PRICING) };
  }
);
const FILE: PricingConfig = jest.requireActual(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
).PRICING;

const ORG = 'org-1';
const ACCOUNT = 'account-1';

describe('api.entitlements: GET /billing/plans features', () => {
  let stored: any;
  let controller: PlansController;

  beforeEach(() => {
    stored = null;
    const service = new PaypalSubscriptionsService(
      {} as any,
      {} as any,
      { getByAccount: jest.fn(async () => stored) } as any,
      new PricingService({} as any),
      {} as any,
      { getAccountIdForOrganization: jest.fn(async () => ACCOUNT) } as any
    );
    controller = new PlansController(service);
  });

  afterEach(() => {
    Object.assign(PRICING, structuredClone(FILE));
  });

  it('lists every paid plan with the features it grants, the free ones included, in the order of the feature list', async () => {
    const { tiers } = await controller.plans({ id: ORG } as any);
    const grantedBy = (tier: number) =>
      FEATURE_KEYS.filter((feature) => FILE.features[feature] <= tier);

    expect(tiers.map((tier) => tier.key)).toEqual([
      'PLAN_1',
      'PLAN_2',
      'PLAN_3',
      'PLAN_4',
      'PLAN_5',
      'PLAN_6',
      'PLAN_7',
      'PLAN_8',
    ]);
    expect(Object.fromEntries(tiers.map((tier) => [tier.key, tier.features]))).toEqual({
      PLAN_1: grantedBy(1),
      PLAN_2: grantedBy(2),
      PLAN_3: [...FEATURE_KEYS],
      PLAN_4: [...FEATURE_KEYS],
      PLAN_5: [...FEATURE_KEYS],
      PLAN_6: [...FEATURE_KEYS],
      PLAN_7: [...FEATURE_KEYS],
      PLAN_8: [...FEATURE_KEYS],
    });
  });

  it('carries the fields of each plan of the file next to its features', async () => {
    const { tiers } = await controller.plans({ id: ORG } as any);

    expect(tiers.map(({ features, currency, ...rest }) => rest)).toEqual(
      FILE.plans.filter((plan) => plan.priceCents > 0)
    );
    expect(tiers.every((tier) => tier.currency === 'USD')).toBe(true);
  });

  it('answers the subscription as before', async () => {
    expect((await controller.plans({ id: ORG } as any)).current).toBeNull();

    stored = {
      accountId: ACCOUNT,
      externalId: 'I-1',
      planKey: 'PLAN_2',
      status: 'ACTIVE',
      currentPeriodEnd: new Date('2026-11-20T00:00:00.000Z'),
      cancelAtPeriodEnd: false,
    };

    expect((await controller.plans({ id: ORG } as any)).current).toEqual({
      accountId: ACCOUNT,
      provider: 'paypal',
      planKey: 'PLAN_2',
      status: 'ACTIVE',
      currentPeriodEnd: '2026-11-20T00:00:00.000Z',
      cancelAtPeriodEnd: false,
      pendingPlanKey: null,
    });
  });

  it('follows the file: a feature moved to another tier moves in the lists, with no other change', async () => {
    PRICING.features.bg_custom = 3;
    PRICING.features.api = 1;

    const { tiers } = await controller.plans({ id: ORG } as any);
    const featuresOf = (key: string) => tiers.find((tier) => tier.key === key)!.features;

    expect(featuresOf('PLAN_1')).toContain('api');
    expect(featuresOf('PLAN_2')).not.toContain('bg_custom');
    expect(featuresOf('PLAN_3')).toContain('bg_custom');
  });
});

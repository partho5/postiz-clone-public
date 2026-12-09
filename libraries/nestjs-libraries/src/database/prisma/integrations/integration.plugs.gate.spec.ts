// Plugs at run time (TSP-13 gap): a plug is saved and keeps its settings, but a run does nothing once the workspace's
// plan no longer has plugs, and runs again after an upgrade. The real IntegrationService and EntitlementsService on
// hand-made stores. Needs no database.
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

// Modules that pull ESM-only packages ts-jest cannot load, or a live Redis; the paths under test only name them.
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({ ioRedis: {} }));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => ({
  RefreshIntegrationService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    createStorage: () => ({ uploadSimple: async (picture: string) => picture }),
  },
}));
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));

const ORG = 'brand-a';

describe('plugs run only while the plan has plugs', () => {
  let plan: string;
  let globalPlug: jest.Mock;
  let internalPlug: jest.Mock;
  let repository: any;
  let service: IntegrationService;

  beforeEach(() => {
    plan = 'PLAN_3';
    globalPlug = jest.fn(async () => true);
    internalPlug = jest.fn(async () => true);
    const integration = { id: 'i1', organizationId: ORG, providerIdentifier: 'alpha' };
    repository = {
      getPlug: jest.fn(async () => ({
        integration,
        plugFunction: 'repost',
        data: '[]',
      })),
      getIntegrationById: jest.fn(async () => integration),
    };
    const manager = {
      getSocialIntegration: () => ({ repost: globalPlug, like: internalPlug }),
      getInternalPlugs: () => ({ internalPlugs: [{ identifier: 'like-plug', methodName: 'like' }] }),
    };
    const credentials = {
      runWithWorkspace: async (_org: string, run: () => Promise<unknown>) => run(),
    };
    const pricing = new PricingService({} as any);
    const entitlements = new EntitlementsService(
      {
        ownPlan: jest.fn(),
        workspacePlan: jest.fn(async () => plan),
        hasValidSingle: jest.fn().mockResolvedValue(false),
      } as any,
      pricing,
      {} as any
    );
    service = new IntegrationService(
      repository,
      {} as any,
      manager as any,
      {} as any,
      {} as any,
      {} as any,
      credentials as any,
      {} as any,
      pricing,
      entitlements
    );
  });

  const run = { plugId: 'p1', postId: 'post-1', delay: 1000, totalRuns: 3, currentRun: 1 };
  const internal = {
    post: 'post-1',
    originalIntegration: 'i1',
    integration: 'i1',
    plugName: 'like-plug',
    orgId: ORG,
    delay: 0,
    information: {},
  };

  it('runs a global plug on a plan with plugs', async () => {
    await service.processPlugs(run);

    expect(globalPlug).toHaveBeenCalledTimes(1);
  });

  it.each(['PLAN_0', 'PLAN_1', 'PLAN_2'])('skips a global plug on %s and ends its run without touching the plug', async (key) => {
    plan = key;

    const done = await service.processPlugs(run);

    expect(done).toBe(true);
    expect(globalPlug).not.toHaveBeenCalled();
  });

  it('runs the same plug again after an upgrade', async () => {
    plan = 'PLAN_1';
    await service.processPlugs(run);
    expect(globalPlug).not.toHaveBeenCalled();

    plan = 'PLAN_3';
    await service.processPlugs(run);
    expect(globalPlug).toHaveBeenCalledTimes(1);
  });

  it('runs an internal plug on a plan with plugs and skips it on one without', async () => {
    await service.processInternalPlug(internal);
    expect(internalPlug).toHaveBeenCalledTimes(1);

    plan = 'PLAN_2';
    await service.processInternalPlug(internal);
    expect(internalPlug).toHaveBeenCalledTimes(1);
  });
});

// Autopost at run time (TSP-13 gap): autopost routes need the AI assistant (`ai_agent`), so a run does nothing once the
// workspace's plan no longer has it, keeps the autopost saved, and runs again after an upgrade. The real AutopostService
// and EntitlementsService with the feed and the post writer stood in. Needs no database.
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { AutopostService } from '@gitroom/nestjs-libraries/database/prisma/autopost/autopost.service';

// Modules that pull ESM-only packages ts-jest cannot load, or the model clients; the run only reaches them past the gate.
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({ ioRedis: {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => ({ PostsService: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => ({
  IntegrationService: class {},
}));
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));
jest.mock('@langchain/openai', () => ({
  ChatOpenAI: class {},
  DallEAPIWrapper: class {},
}));
jest.mock('@langchain/langgraph', () => ({ END: 'end', START: 'start', StateGraph: class {} }));
jest.mock('@langchain/core/prompts', () => ({ ChatPromptTemplate: class {} }));
jest.mock('@langchain/core/messages', () => ({}));
jest.mock('rss-parser', () => ({ __esModule: true, default: class {} }));
jest.mock('jsdom', () => ({ JSDOM: class {} }));

const ORG = 'brand-a';

describe('autopost runs only while the plan has the AI assistant', () => {
  let plan: string;
  let service: AutopostService;
  let repository: any;
  let integrations: any;

  beforeEach(() => {
    plan = 'PLAN_2';
    repository = {
      getAutopost: jest.fn(async () => ({
        id: 'ap1',
        organizationId: ORG,
        active: true,
        url: 'https://example.test/feed',
        lastUrl: '',
        integrations: '[]',
      })),
    };
    integrations = { getIntegrationsList: jest.fn(async () => []) };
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
    service = new AutopostService(repository, {} as any, integrations, {} as any, pricing, entitlements);
    jest.spyOn(service, 'loadXML').mockResolvedValue({
      success: true,
      date: new Date(),
      url: 'https://example.test/item',
      description: 'text',
    } as any);
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reads the feed on a plan with the AI assistant', async () => {
    await service.startAutopost('ap1');

    expect(service.loadXML).toHaveBeenCalledTimes(1);
  });

  it.each(['PLAN_0', 'PLAN_1'])('does nothing on %s, which lost the AI assistant, and reads nothing', async (key) => {
    plan = key;

    await service.startAutopost('ap1');

    expect(service.loadXML).not.toHaveBeenCalled();
    expect(integrations.getIntegrationsList).not.toHaveBeenCalled();
  });

  it('runs again after an upgrade, the autopost never having been changed', async () => {
    plan = 'PLAN_1';
    await service.startAutopost('ap1');
    expect(service.loadXML).not.toHaveBeenCalled();

    plan = 'PLAN_2';
    await service.startAutopost('ap1');
    expect(service.loadXML).toHaveBeenCalledTimes(1);
  });
});

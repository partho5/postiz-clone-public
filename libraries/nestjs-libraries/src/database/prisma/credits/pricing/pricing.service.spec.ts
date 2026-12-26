// Pricing config: the pricing file reaches the database at start-up, and a change
// reaches new charges, grants and purchases only.
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';
import { CreditsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.repository';
import { CreditsService } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.service';
import { AccountsRepository } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.repository';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PricingRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';
import {
  PricingConfigError,
  PricingService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  DEFAULT_PLAN_KEY,
  PRICING,
  PricingConfig,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingController } from '@gitroom/backend/api/routes/pricing.controller';
import { HttpException, RequestMethod } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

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

// Runs against a real Postgres, migrated and given the API role by the jest global setup.
// Services run as the API role (the backend); direct database edits use the worker role.
const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describe('plan keys', () => {
  const service = () => new PricingService({} as any);

  it('uses a plan that is in the file as it is', () => {
    expect(service().currentKey('PLAN_3')).toBe('PLAN_3');
    expect(service().requirePlan('PLAN_3').key).toBe('PLAN_3');
  });

  it('never fails on a stored key that is no plan: it is the default plan', () => {
    expect(service().currentKey('AGENCY')).toBe(DEFAULT_PLAN_KEY);
    expect(service().requirePlan('AGENCY').key).toBe(DEFAULT_PLAN_KEY);
    expect(service().planRank('AGENCY')).toBe(service().planRank(DEFAULT_PLAN_KEY));
  });

  it('refuses a key that is no plan where one is chosen (plan() is undefined)', () => {
    expect(service().plan('AGENCY')).toBeUndefined();
  });

  it('starts on a plan of the file, and every key is a plain number', () => {
    expect(service().plan(DEFAULT_PLAN_KEY)).toBeDefined();
    for (const { key } of PRICING.plans) {
      expect(key).toMatch(/^PLAN_\d+$/);
    }
  });
});

describe('pricing file', () => {
  it('holds the starting values', () => {
    expect(FILE.currency).toBe('USD');
    expect(FILE.actions).toEqual([
      { key: 'ai.edit.basic', cost: 700, unit: 'ITEM', description: expect.any(String) },
      { key: 'ai.edit.standard', cost: 800, unit: 'ITEM', description: expect.any(String) },
      { key: 'ai.edit.heavy', cost: 1000, unit: 'ITEM', description: expect.any(String) },
      { key: 'brand.create', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'channel.connect', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.setup_round', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.proposal', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.instant', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.week', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.day', cost: 0, unit: 'CALL', description: expect.any(String) },
      { key: 'plan.roadmap', cost: 0, unit: 'CALL', description: expect.any(String) },
    ]);
    expect(
      FILE.plans.map((p) => [
        p.key,
        p.name,
        p.kind,
        p.priceCents,
        p.platforms,
        p.postsPerDay,
        p.postTier,
        p.videos,
        !!p.recommended,
      ])
    ).toEqual([
      ['PLAN_0', 'Free', 'free', 0, 0, 0, 0, 0, false],
      ['PLAN_1', 'Once a day', 'post', 500, 5, 1, 1, 0, false],
      ['PLAN_2', 'Twice a day', 'post', 1000, 10, 2, 2, 0, false],
      ['PLAN_3', '5 times a day', 'post', 1500, null, 5, 3, 0, false],
      ['PLAN_4', 'Once a week', 'edit', 3900, null, 5, 3, 4, false],
      ['PLAN_5', 'Twice a week', 'edit', 6900, null, 5, 3, 8, false],
      ['PLAN_6', '3 times a week', 'edit', 12000, null, 5, 3, 15, true],
      ['PLAN_7', 'Every day', 'edit', 21000, null, 5, 3, 30, false],
      ['PLAN_8', 'Teams', 'edit', 50000, null, 5, 3, 100, false],
    ]);
    expect(FILE.levels).toEqual({ basic: 700, standard: 800, heavy: 1000 });
    expect(FILE.video).toEqual({
      blockSeconds: 180,
      toleranceRatio: 0.15,
      singlePriceCents: 1000,
      singleValidDays: 90,
      extrasStep: 3,
      singleStep: 1,
      buyMax: 100,
      carryOverPeriods: 1,
      singleFeatures: ['pen', 'board', 'website_slide', 'youtube_slide', 'bg_replace', 'brand_canvas', 'bg_custom'],
    });
    expect(FILE.free).toEqual({
      aiEditVideos: 3,
      toolRecordings: 3,
      tools: ['pen', 'board', 'website_slide', 'youtube_slide', 'bg_replace', 'brand_canvas'],
    });
    expect(FILE.switches).toEqual({
      aiImage: false,
      aiVideo: false,
      clipping: false,
      missedSlot: true,
    });
    expect(FILE.posting).toEqual({ freePaidEditPlatforms: 5 });
    expect(FILE.teamsNote).toBe('Need more than 100? Write to us.');
    expect(FILE.catalogue).toEqual({
      editUnit: 'videos a month',
      postUnit: 'platforms',
      allPlatforms: 'All',
      freeBig: 'Unlimited',
      freeUnit: 'recording',
      priceText: '{price} a month',
      perVideoText: '{price} a video',
      singleVideoText: 'Just one video? {price}.',
    });
    expect(FILE.docs).toEqual({
      levelsText:
        'Advanced uses {advanced} video, Standard uses {standard} and Basic uses {basic}.',
      lengthText:
        'One video is up to {minutes} minutes of recording. A longer recording counts once for every started {minutes} minutes.',
      carryOverText: {
        one: 'Videos you do not use carry over for {count} month.',
        many: 'Videos you do not use carry over for {count} months.',
      },
      singleValidText: 'A video you buy on its own stays usable for {days} days.',
      freeToolsText:
        'The pen, the drawing board, website slides, YouTube slides and background replace are free for {count} recordings each.',
      freeEditsText:
        'You get {count} AI-edited videos free, once. They never expire.',
    });
    expect(FILE.billing).toEqual({
      cancelText:
        'Your plan runs until {date}. Every video you have stays usable until its date.',
      upText:
        'Pay {pay} now and get {videos} today. From {date}, {next} a month.',
      upNoVideosText: 'Pay {pay} now. From {date}, {next} a month.',
      downText:
        'From {date} you move to {plan}, {next} a month. Every video you have stays.',
      keepText: 'You stay on {plan}. From {date}, {next} a month.',
      moreVideos: { one: '{count} more video', many: '{count} more videos' },
      samePlanText: 'You are already on this plan.',
      toFreeText: 'To move to Free, cancel your plan.',
    });
    expect(FILE.buying).toEqual({
      extraText:
        'As per your active plan ({plan}), you get every extra video for {price}.',
      singleText: 'One video: {price}. Usable for {days} days. Includes posting.',
      orderText: { one: '{count} video', many: '{count} videos' },
      countText: 'Choose between 1 and {max} videos.',
    });
  });

  it('derives the edit action prices from the levels', () => {
    for (const level of ['basic', 'standard', 'heavy'] as const) {
      expect(FILE.actions.find((a) => a.key === `ai.edit.${level}`)!.cost).toBe(
        FILE.levels[level]
      );
    }
  });

  it('writes the number of posts into the first benefit of each post plan', () => {
    const line = (key: string) => FILE.plans.find((p) => p.key === key)!.benefits[0];
    expect(line('PLAN_1')).toBe('1 post a day');
    expect(line('PLAN_2')).toBe('2 posts a day');
    expect(line('PLAN_3')).toBe('5 posts a day');
  });
});

describeDb('PricingService (Postgres)', () => {
  let api: PrismaService;
  let worker: PrismaClient;
  let pricing: PricingService;
  let credits: CreditsService;
  let accounts: AccountsService;
  const clients: PrismaService[] = [];

  // A pricing service on its own client, wired as the database module wires it.
  const pricingOn = (prisma: PrismaService) => {
    const repo = new PrismaRepository<any>(prisma);
    const accountsService = new AccountsService(new AccountsRepository(repo, repo, repo));
    const scope = new MoneyScope(new PrismaTransaction(prisma), accountsService);
    const creditsService = new CreditsService(
      new CreditsRepository(scope, repo, repo, repo),
      accountsService,
      scope
    );
    return {
      pricing: new PricingService(new PricingRepository(repo)),
      credits: creditsService,
      accounts: accountsService,
    };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    api = new PrismaService();
    await api.$connect();
    worker = new PrismaClient({ datasourceUrl: url });
    ({ pricing, credits, accounts } = pricingOn(api));
    await pricing.sync();
  });

  // Each test starts from the checked-in file, synced
  afterEach(async () => {
    jest.useRealTimers();
    Object.assign(PRICING, structuredClone(FILE));
    await pricing.sync();
  });

  afterAll(async () => {
    await api.$disconnect();
    await worker.$disconnect();
    await Promise.all(clients.map((client) => client.$disconnect()));
  });

  // An action key no other test uses
  const actionKey = () => 'test.p' + randomUUID().replace(/-/g, '').slice(0, 16);

  // Adds an action to the file under test
  const addAction = (action: PricingConfig['actions'][number]) => {
    PRICING.actions.push(action);
    return action;
  };

  const fileAction = (key: string) => PRICING.actions.find((a) => a.key === key)!;

  const registry = (key: string) => worker.creditAction.findUnique({ where: { key } });

  // A user with a workspace, billed to the user's own account
  const workspace = async () => {
    const org = await api.organization.create({
      data: {
        name: 'ws-' + randomUUID(),
        users: {
          create: {
            role: 'SUPERADMIN',
            user: {
              create: {
                email: randomUUID() + '@test.local',
                providerName: 'LOCAL',
                timezone: 0,
              },
            },
          },
        },
      },
    });
    const accountId = await accounts.getAccountIdForOrganization(org.id);
    return { organizationId: org.id, accountId };
  };

  describe('sync of actions', () => {
    it('makes the registry hold exactly the actions of the file, at their prices', async () => {
      await worker.creditAction.create({
        data: { key: actionKey(), cost: 7, unit: 'CALL' },
      });
      await pricing.sync();

      const stored = await worker.creditAction.findMany();
      expect(stored.map((a) => a.key).sort()).toEqual(FILE.actions.map((a) => a.key).sort());
      for (const action of FILE.actions) {
        const row = stored.find((a) => a.key === action.key)!;
        expect(row).toMatchObject({
          cost: action.cost,
          unit: action.unit,
          description: action.description,
        });
        const quote = await credits.quote(action.key, 1, 'PLAN_0');
        expect(quote.unitCost).toBe(action.cost);
      }
    });

    it('creates an action that is new in the file at version 1', async () => {
      const { key } = addAction({
        key: actionKey(),
        cost: 3,
        unit: 'CALL',
        description: 'new',
      });

      const report = await pricing.sync();

      expect(report.created).toEqual([key]);
      expect(report.repriced).toEqual([]);
      expect(await registry(key)).toMatchObject({ cost: 3, unit: 'CALL', version: 1 });
      expect((await credits.quote(key, 1, 'PLAN_0')).unitCost).toBe(3);
      expect(await credits.quote(key, 1, 'PLAN_2')).toMatchObject({ unitCost: 3, actionVersion: 1 });
    });

    it('bumps the version by exactly 1 on a cost change, and quotes use the new price', async () => {
      const { key } = addAction({ key: actionKey(), cost: 3, unit: 'CALL', description: 'd' });
      await pricing.sync();

      fileAction(key).cost = 4;
      const report = await pricing.sync();

      expect(report.repriced).toEqual([{ key, version: 2 }]);
      expect(await credits.quote(key, 2, 'PLAN_0')).toMatchObject({
        actionVersion: 2,
        unitCost: 4,
        amount: 8,
      });
      const again = await pricing.sync();
      expect(again.repriced).toEqual([]);
      expect((await registry(key))!.version).toBe(2);
    });

    it('bumps the version by exactly 1 on a unit change', async () => {
      const { key } = addAction({ key: actionKey(), cost: 3, unit: 'CALL', description: 'd' });
      await pricing.sync();

      fileAction(key).unit = 'ITEM';
      const report = await pricing.sync();

      expect(report.repriced).toEqual([{ key, version: 2 }]);
      expect(await registry(key)).toMatchObject({ unit: 'ITEM', version: 2 });
    });

    it('updates a description-only change without bumping the version', async () => {
      const { key } = addAction({ key: actionKey(), cost: 3, unit: 'CALL', description: 'old' });
      await pricing.sync();

      fileAction(key).description = 'new';
      const report = await pricing.sync();

      expect(report.repriced).toEqual([]);
      expect(await registry(key)).toMatchObject({ description: 'new', version: 1 });
    });

    it('removes an action missing from the file, and quoting it fails closed', async () => {
      const { key } = addAction({
        key: actionKey(),
        cost: 3,
        unit: 'CALL',
        description: 'd',
      });
      await pricing.sync();

      PRICING.actions = PRICING.actions.filter((a) => a.key !== key);
      const report = await pricing.sync();

      expect(report.removed).toEqual([key]);
      expect(await registry(key)).toBeNull();
      const quote = credits.quote(key, 1, 'PLAN_0');
      await expect(quote).rejects.toBeInstanceOf(HttpException);
      await expect(quote).rejects.toMatchObject({ status: 500 });
    });

    it('overwrites a hand edit in the database at the next start', async () => {
      const { key } = addAction({
        key: actionKey(),
        cost: 3,
        unit: 'CALL',
        description: 'd',
      });
      await pricing.sync();
      await worker.creditAction.update({ where: { key }, data: { cost: 99 } });

      await pricing.sync();

      expect(await registry(key)).toMatchObject({ cost: 3, version: 2 });
      expect((await credits.quote(key, 1, 'PLAN_2')).unitCost).toBe(3);
    });

    it('commits a reservation made before a price change at its snapshot price', async () => {
      const { key } = addAction({ key: actionKey(), cost: 4, unit: 'CALL', description: 'd' });
      await pricing.sync();
      const { accountId, organizationId } = await workspace();
      await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 100 });
      const idempotencyKey = 'test:' + randomUUID();
      const reserved = await credits.reserve({ organizationId, actionKey: key, idempotencyKey });
      expect(reserved).toMatchObject({ unitCost: 4, actionVersion: 1 });

      fileAction(key).cost = 10;
      await pricing.sync();

      const committed = await credits.commit(idempotencyKey, undefined, organizationId);
      expect(committed).toMatchObject({ committed: 4, unitCost: 4, actionVersion: 1 });
      expect((await credits.balance(organizationId)).available).toBe(96);
      expect((await credits.quote(key, 1, 'PLAN_0')).unitCost).toBe(10);
    });

    it('converges when several processes sync at once, bumping each change once', async () => {
      for (let i = 0; i < 3; i++) {
        const client = new PrismaService();
        await client.$connect();
        clients.push(client);
      }
      const services = [api, ...clients].map((client) => pricingOn(client).pricing);
      const syncAll = () =>
        Promise.all([...services, ...services].map((service) => service.sync()));

      const created = addAction({ key: actionKey(), cost: 3, unit: 'CALL', description: 'd' });
      const first = await syncAll();
      expect(first.flatMap((report) => report.created)).toEqual([created.key]);
      expect((await registry(created.key))!.version).toBe(1);

      fileAction(created.key).cost = 5;
      const second = await syncAll();
      expect(second.flatMap((report) => report.repriced)).toEqual([
        { key: created.key, version: 2 },
      ]);
      expect(await registry(created.key)).toMatchObject({ cost: 5, version: 2 });
      expect(await credits.quote(created.key, 1, 'PLAN_1')).toMatchObject({
        unitCost: 5,
        actionVersion: 2,
      });
    });
  });

  describe('an invalid file', () => {
    const invalid: [string, (config: PricingConfig) => void][] = [
      ['a duplicate action key', (c) => c.actions.push({ ...c.actions[0] })],
      ['a malformed action key', (c) => (c.actions[0].key = 'Post Publish')],
      ['a non-integer cost', (c) => (c.actions[0].cost = 1.5)],
      ['a negative cost', (c) => (c.actions[0].cost = -1)],
      ['a duplicate plan', (c) => c.plans.push({ ...c.plans[0] })],
      ['an unknown plan key', (c) => (c.plans[0].key = 'GOLD' as any)],
      ['a missing plan', (c) => c.plans.splice(1, 1)],
      ['a non-integer plan price', (c) => (c.plans[1].priceCents = 4.99)],
      ['a free plan with a price', (c) => (c.plans[0].priceCents = 100)],
      ['a post plan with videos', (c) => (c.plans[1].videos = 2)],
      ['an edit plan with no videos', (c) => (c.plans[4].videos = 0)],
      ['a post tier of 4', (c) => (c.plans[1].postTier = 4 as any)],
      ['levels that fall', (c) => (c.levels.basic = 1200)],
      ['a tolerance of 1', (c) => (c.video.toleranceRatio = 1)],
      ['a block of 0 seconds', (c) => (c.video.blockSeconds = 0)],
      ['a negative free count', (c) => (c.free.aiEditVideos = -1)],
      ['an unknown feature', (c) => ((c.features as any).teleport = 1)],
      ['a feature with a tier of 5', (c) => ((c.features as any).pen = 5)],
      ['a missing feature', (c) => delete (c.features as any).pen],
      ['an empty Teams note', (c) => (c.teamsNote = '')],
      ['a single-video feature that does not exist', (c) => c.video.singleFeatures = ['teleport' as any]],
      ['a levels sentence with no {basic}', (c) => (c.docs.levelsText = 'Advanced {advanced}, Standard {standard}.')],
      ['a length sentence with no {minutes}', (c) => (c.docs.lengthText = 'One video is a few minutes.')],
      ['a carry-over word with no {count}', (c) => (c.docs.carryOverText.many = 'Videos carry over.')],
      ['a single-video validity sentence with no {days}', (c) => (c.docs.singleValidText = 'It stays usable.')],
      ['a free-tools sentence with no {count}', (c) => (c.docs.freeToolsText = 'The tools are free.')],
      ['a free-edits sentence with no {count}', (c) => (c.docs.freeEditsText = 'Some edits are free.')],
      ['a price sentence with no {price}', (c) => (c.catalogue.priceText = 'a month')],
      ['a cancel sentence with no {date}', (c) => (c.billing.cancelText = 'Your plan runs on.')],
      ['an upgrade sentence with no {pay}', (c) => (c.billing.upText = 'Get {videos} on {date}, then {next}.')],
      ['a downgrade sentence with no {plan}', (c) => (c.billing.downText = 'From {date}, {next} a month.')],
      ['a video word with no {count}', (c) => (c.billing.moreVideos.one = 'one more video')],
      ['an empty same-plan sentence', (c) => (c.billing.samePlanText = '')],
      ['an extra-video sentence with no {price}', (c) => (c.buying.extraText = 'Every extra video, {plan}.')],
      ['a single-video sentence with no {days}', (c) => (c.buying.singleText = 'One video: {price}.')],
      ['an order word with no {count}', (c) => (c.buying.orderText.many = 'videos')],
      ['a count sentence with no {max}', (c) => (c.buying.countText = 'Choose a number.')],
      ['a buying maximum of 0', (c) => (c.video.buyMax = 0)],
    ];

    it.each(invalid)('with %s fails with PricingConfigError and writes nothing', async (_, breakIt) => {
      const { key } = addAction({ key: actionKey(), cost: 3, unit: 'CALL', description: 'd' });
      breakIt(PRICING);

      await expect(pricing.sync()).rejects.toBeInstanceOf(PricingConfigError);
      expect(await registry(key)).toBeNull();
    });

    it('stops the process at start-up: the service cannot be built', () => {
      PRICING.levels.basic = 5000;
      expect(() => pricingOn(api)).toThrow(PricingConfigError);
    });
  });

  describe('GET /pricing', () => {
    it('is a public GET on /pricing', () => {
      expect(Reflect.getMetadata('path', PricingController)).toBe('/pricing');
      const handler = PricingController.prototype.getPricing;
      expect(Reflect.getMetadata('path', handler)).toBe('/');
      expect(Reflect.getMetadata('method', handler)).toBe(RequestMethod.GET);
    });

    it('returns the whole file for the website, with the per-video price of each plan and no action registry', () => {
      const view = new PricingController(pricing).getPricing();

      expect(view).toEqual({
        currency: 'USD',
        plans: FILE.plans.map((plan) => ({
          ...plan,
          perVideoCents: plan.videos ? Math.floor(plan.priceCents / plan.videos) : null,
          big: expect.any(String),
          unit: expect.any(String),
          priceText: expect.any(String),
        })),
        levels: FILE.levels,
        video: FILE.video,
        free: FILE.free,
        features: FILE.features,
        switches: FILE.switches,
        posting: FILE.posting,
        teamsNote: FILE.teamsNote,
        singleVideoText: 'Just one video? $10.',
        docs: expect.any(Object),
      });
      expect(view).not.toHaveProperty('actions');
    });

    it('gives each plan its card words: the big number, its unit and the price sentence', () => {
      const cards = new PricingController(pricing)
        .getPricing()
        .plans.map(({ key, big, unit, priceText }) => [key, big, unit, priceText]);

      expect(cards).toEqual([
        ['PLAN_0', 'Unlimited', 'recording', '$0 a month'],
        ['PLAN_1', '5', 'platforms', '$5 a month'],
        ['PLAN_2', '10', 'platforms', '$10 a month'],
        ['PLAN_3', 'All', 'platforms', '$15 a month'],
        ['PLAN_4', '4', 'videos a month', '$39 a month'],
        ['PLAN_5', '8', 'videos a month', '$69 a month'],
        ['PLAN_6', '15', 'videos a month', '$120 a month'],
        ['PLAN_7', '30', 'videos a month', '$210 a month'],
        ['PLAN_8', '100', 'videos a month', '$500 a month'],
      ]);
    });

    it('fills the documentation sentences from the file', () => {
      expect(new PricingController(pricing).getPricing().docs).toEqual({
        levelsText: 'Advanced uses 1 video, Standard uses 0.8 and Basic uses 0.7.',
        lengthText:
          'One video is up to 3 minutes of recording. A longer recording counts once for every started 3 minutes.',
        carryOverText: 'Videos you do not use carry over for 1 month.',
        singleValidText: 'A video you buy on its own stays usable for 90 days.',
        freeToolsText:
          'The pen, the drawing board, website slides, YouTube slides and background replace are free for 3 recordings each.',
        freeEditsText: 'You get 3 AI-edited videos free, once. They never expire.',
      });
    });

    it('follows the file: a price change shows at once', () => {
      PRICING.plans.find((plan) => plan.key === 'PLAN_5')!.priceCents = 7000;

      const eight = new PricingController(pricing)
        .getPricing()
        .plans.find((plan) => plan.key === 'PLAN_5')!;

      expect(eight).toMatchObject({ priceCents: 7000, perVideoCents: 875 });
    });
  });
});

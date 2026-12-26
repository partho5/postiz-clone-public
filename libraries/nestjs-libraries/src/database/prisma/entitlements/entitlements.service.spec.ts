// api.entitlements (E1): the plan of a request is the better of the user's own account and the account
// that owns the workspace, read fresh on every call. The first block runs on a hand-made repository and
// needs no database; the second reads real rows and runs only with TEST_DATABASE_URL.
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { DEFAULT_PLAN_KEY, FEATURE_KEYS } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsRepository } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.repository';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';

const pricing = () => new PricingService({} as any);
// These cases never sign a token (entitlements.token.spec.ts does)
const signer = () => ({} as any);

describe('api.entitlements: EntitlementsService', () => {
  let repo: any;
  let service: EntitlementsService;

  // The plan the user's own account has and the plan of the workspace's account (null: no such account)
  const plans = (own: string | null, workspace: string | null) => {
    repo.ownPlan.mockResolvedValue(own);
    repo.workspacePlan.mockResolvedValue(workspace);
  };

  beforeEach(() => {
    repo = {
      ownPlan: jest.fn(),
      workspacePlan: jest.fn(),
      hasValidSingle: jest.fn().mockResolvedValue(false),
    };
    plans(null, null);
    service = new EntitlementsService(repo, pricing(), signer());
  });

  describe('planFor', () => {
    it('takes the own plan when it is richer than the workspace one', async () => {
      plans('PLAN_2', 'PLAN_0');

      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_2');
      expect(repo.ownPlan).toHaveBeenCalledWith('user-1');
      expect(repo.workspacePlan).toHaveBeenCalledWith('org-1');
    });

    it('takes the workspace plan when it is richer than the own one', async () => {
      plans('PLAN_0', 'PLAN_3');

      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_3');
    });

    it('takes the workspace plan when the user has no account of their own', async () => {
      plans(null, 'PLAN_1');

      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_1');
    });

    it('takes the own plan when the workspace has no account yet', async () => {
      plans('PLAN_2', null);

      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_2');
    });

    it('answers the shared plan when both are the same, and PLAN_0 when neither account exists', async () => {
      plans('PLAN_1', 'PLAN_1');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_1');

      plans(null, null);
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_0');
    });

    it('treats a stored plan that is no plan as the default plan, never an error', async () => {
      plans('AGENCY', null);
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe(DEFAULT_PLAN_KEY);

      plans('AGENCY', 'PLAN_2');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_2');
    });

    it('ranks the plans by the order of the pricing file, not by name', async () => {
      plans('PLAN_1', 'PLAN_2');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_2');

      plans('PLAN_3', 'PLAN_2');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_3');
    });

    it('uses only the workspace plan for an API key (no user)', async () => {
      plans('PLAN_3', 'PLAN_2');

      await expect(service.planFor(null, 'org-1')).resolves.toBe('PLAN_2');
      expect(repo.ownPlan).not.toHaveBeenCalled();
    });

    it('uses only the own plan when there is no workspace', async () => {
      plans('PLAN_2', 'PLAN_3');

      await expect(service.planFor('user-1', null)).resolves.toBe('PLAN_2');
      expect(repo.workspacePlan).not.toHaveBeenCalled();
    });

    it('is PLAN_0 for an anonymous call and reads nothing', async () => {
      plans('PLAN_3', 'PLAN_3');

      await expect(service.planFor(null, null)).resolves.toBe('PLAN_0');
      expect(repo.ownPlan).not.toHaveBeenCalled();
      expect(repo.workspacePlan).not.toHaveBeenCalled();
    });

    it('reads the plans again on every call, so a plan just confirmed shows at once', async () => {
      plans('PLAN_0', 'PLAN_0');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_0');

      plans('PLAN_2', 'PLAN_0');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_2');

      plans('PLAN_0', 'PLAN_0');
      await expect(service.planFor('user-1', 'org-1')).resolves.toBe('PLAN_0');
      expect(repo.ownPlan).toHaveBeenCalledTimes(3);
      expect(repo.workspacePlan).toHaveBeenCalledTimes(3);
    });

    it('fails on a stored plan the pricing file does not know, rather than guess', async () => {
      plans('ENTERPRISE', 'PLAN_0');

      await expect(service.planFor('user-1', 'org-1')).rejects.toMatchObject({ status: 500 });
    });
  });

  describe('featuresFor', () => {
    const TOOLS = ['pen', 'board', 'website_slide', 'youtube_slide', 'bg_replace', 'bg_custom', 'brand_canvas'];

    it('lists no feature on PLAN_0, tiers 1 and 2 on PLAN_2 and every feature on an edit plan', async () => {
      const own = (plan: any) => service.featuresFor('user-1', 'org-1', plan);

      const post2 = await own('PLAN_2');

      await expect(own('PLAN_0')).resolves.toEqual([]);
      expect(post2).toEqual(pricing().featuresFor('PLAN_2'));
      expect(post2).toContain('ai_agent');
      expect(post2).not.toContain('team_members');
      await expect(own('PLAN_4')).resolves.toEqual([...FEATURE_KEYS]);
    });

    it('adds the six tool keys to PLAN_0 while a single video is valid, once each', async () => {
      repo.hasValidSingle.mockResolvedValue(true);

      await expect(service.featuresFor('user-1', 'org-1', 'PLAN_0')).resolves.toEqual(TOOLS);
      expect(repo.hasValidSingle).toHaveBeenCalledWith('user-1', 'org-1');
    });

    it('adds the tools to a post plan without repeating the ones it has, in the order of the file', async () => {
      repo.hasValidSingle.mockResolvedValue(true);

      const features = await service.featuresFor('user-1', 'org-1', 'PLAN_1');

      expect(features).toEqual(pricing().featuresFor('PLAN_1'));
      expect(new Set(features).size).toBe(features.length);
    });

    it('adds nothing when no single video is valid', async () => {
      await expect(service.featuresFor('user-1', 'org-1', 'PLAN_0')).resolves.toEqual([]);
    });

    it('reads no account for an anonymous call', async () => {
      repo.hasValidSingle.mockResolvedValue(true);

      await expect(service.featuresFor(null, null, 'PLAN_0')).resolves.toEqual([]);
      expect(repo.hasValidSingle).not.toHaveBeenCalled();
    });

    it('lets has() use a tool while a single video is valid, and not otherwise', async () => {
      plans('PLAN_0', 'PLAN_0');
      await expect(service.has('user-1', 'org-1', 'pen')).resolves.toBe(false);

      repo.hasValidSingle.mockResolvedValue(true);
      await expect(service.has('user-1', 'org-1', 'pen')).resolves.toBe(true);
      await expect(service.has('user-1', 'org-1', 'calendar')).resolves.toBe(false);
    });
  });

  describe('has', () => {
    it('is false for every paid feature on PLAN_0', async () => {
      plans('PLAN_0', 'PLAN_0');

      await expect(service.has('user-1', 'org-1', 'auto_publish')).resolves.toBe(false);
      await expect(service.has('user-1', 'org-1', 'calendar')).resolves.toBe(false);
      await expect(service.has('user-1', 'org-1', 'team_members')).resolves.toBe(false);
    });

    it('grants a feature from its post tier up', async () => {
      plans('PLAN_1', 'PLAN_0');
      await expect(service.has('user-1', 'org-1', 'calendar')).resolves.toBe(true);
      await expect(service.has('user-1', 'org-1', 'ai_agent')).resolves.toBe(false);

      plans('PLAN_2', 'PLAN_0');
      await expect(service.has('user-1', 'org-1', 'ai_agent')).resolves.toBe(true);
      await expect(service.has('user-1', 'org-1', 'team_members')).resolves.toBe(false);

      plans('PLAN_4', 'PLAN_0');
      await expect(service.has('user-1', 'org-1', 'team_members')).resolves.toBe(true);
    });

    it('counts the workspace plan, and the own plan in another workspace', async () => {
      plans('PLAN_0', 'PLAN_3');
      await expect(service.has('user-1', 'org-1', 'team_members')).resolves.toBe(true);

      plans('PLAN_2', 'PLAN_0');
      await expect(service.has('user-1', 'org-2', 'ai_agent')).resolves.toBe(true);
    });

    it('uses the workspace plan for an API key', async () => {
      plans('PLAN_3', 'PLAN_0');

      await expect(service.has(null, 'org-1', 'calendar')).resolves.toBe(false);
    });

    it('is false for a feature the pricing file does not have', async () => {
      plans('PLAN_3', 'PLAN_3');

      await expect(service.has('user-1', 'org-1', 'teleport' as any)).resolves.toBe(false);
    });
  });
});

// Runs against a real Postgres, migrated and given the API role by the jest global setup.
// The service runs as the API role (the backend); rows are made with the worker role.
const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('api.entitlements: EntitlementsRepository (Postgres)', () => {
  let api: PrismaService;
  let worker: PrismaClient;
  let service: EntitlementsService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    api = new PrismaService();
    await api.$connect();
    worker = new PrismaClient({ datasourceUrl: url });
    const repo = new PrismaRepository<any>(api);
    service = new EntitlementsService(
      new EntitlementsRepository(repo, repo, repo),
      pricing(),
      signer()
    );
  });

  afterAll(async () => {
    await api.$disconnect();
    await worker.$disconnect();
  });

  // A user, with an account of their own on `plan` when one is given
  const user = async (plan?: string) => {
    const { id } = await worker.user.create({
      data: { email: randomUUID() + '@test.local', providerName: 'LOCAL', timezone: 0 },
    });
    if (plan) {
      await worker.account.create({ data: { ownerId: id, planKey: plan } });
    }
    return id;
  };

  // A workspace billed to the account of `ownerId`, which gets `plan`
  const workspace = async (ownerId: string, plan: string) => {
    const account = await worker.account.upsert({
      where: { ownerId },
      create: { ownerId, planKey: plan },
      update: { planKey: plan },
    });
    const org = await worker.organization.create({
      data: { name: 'ws-' + randomUUID(), accountId: account.id },
    });
    return org.id;
  };

  it('gives a member with a PLAN_2 account of their own PLAN_2 in a FREE workspace', async () => {
    const member = await user('PLAN_2');
    const org = await workspace(await user(), 'PLAN_0');

    await expect(service.planFor(member, org)).resolves.toBe('PLAN_2');
  });

  it('gives a free member the plan of an PLAN_3 workspace', async () => {
    const member = await user('PLAN_0');
    const org = await workspace(await user(), 'PLAN_3');

    await expect(service.planFor(member, org)).resolves.toBe('PLAN_3');
  });

  it('gives a user with no account the plan of the workspace, and an API key the same', async () => {
    const member = await user();
    const org = await workspace(await user(), 'PLAN_1');

    await expect(service.planFor(member, org)).resolves.toBe('PLAN_1');
    await expect(service.planFor(null, org)).resolves.toBe('PLAN_1');
  });

  it('is PLAN_0 for a user with no account in a workspace with none, and for an unknown workspace', async () => {
    const member = await user();
    const org = await worker.organization.create({ data: { name: 'ws-' + randomUUID() } });

    await expect(service.planFor(member, org.id)).resolves.toBe('PLAN_0');
    await expect(service.planFor(member, randomUUID())).resolves.toBe('PLAN_0');
    await expect(service.planFor(null, null)).resolves.toBe('PLAN_0');
  });

  it('reads Account.planKey fresh on every call', async () => {
    const owner = await user();
    const org = await workspace(owner, 'PLAN_0');
    await expect(service.planFor(owner, org)).resolves.toBe('PLAN_0');

    await worker.account.update({ where: { ownerId: owner }, data: { planKey: 'PLAN_2' } });
    await expect(service.planFor(owner, org)).resolves.toBe('PLAN_2');
    await expect(service.planFor(null, org)).resolves.toBe('PLAN_2');

    await worker.account.update({ where: { ownerId: owner }, data: { planKey: 'PLAN_0' } });
    await expect(service.planFor(owner, org)).resolves.toBe('PLAN_0');
  });

  // A bucket of `type` on the account of `ownerId`
  const bucket = async (
    ownerId: string,
    type: 'SINGLE' | 'PLAN',
    remaining: number,
    expiresAt: Date | null
  ) => {
    const account = await worker.account.upsert({
      where: { ownerId },
      create: { ownerId },
      update: {},
    });
    await worker.creditBucket.create({
      data: {
        accountId: account.id,
        type,
        source: type === 'PLAN' ? 'PLAN_PAYMENT' : 'PURCHASE',
        initial: 1000,
        remaining,
        expiresAt,
      },
    });
  };

  const DAY = 24 * 60 * 60 * 1000;

  describe('a valid single video (R22)', () => {
    it('adds the tools for a free user who has a SINGLE bucket with videos left and a future date', async () => {
      const owner = await user('PLAN_0');
      await bucket(owner, 'SINGLE', 1000, new Date(Date.now() + DAY));

      await expect(service.featuresFor(owner, null, 'PLAN_0')).resolves.toContain('pen');
    });

    it('adds nothing for an expired bucket, an empty one, another type or no bucket', async () => {
      const expired = await user('PLAN_0');
      await bucket(expired, 'SINGLE', 1000, new Date(Date.now() - DAY));
      const empty = await user('PLAN_0');
      await bucket(empty, 'SINGLE', 0, new Date(Date.now() + DAY));
      const plan = await user('PLAN_0');
      await bucket(plan, 'PLAN', 1000, new Date(Date.now() + DAY));
      const none = await user('PLAN_0');

      for (const id of [expired, empty, plan, none]) {
        await expect(service.featuresFor(id, null, 'PLAN_0')).resolves.toEqual([]);
      }
    });

    it('counts the bucket of the workspace owner for a member, and for an API key', async () => {
      const owner = await user('PLAN_0');
      await bucket(owner, 'SINGLE', 1000, new Date(Date.now() + DAY));
      const org = await workspace(owner, 'PLAN_0');
      const member = await user('PLAN_0');

      await expect(service.featuresFor(member, org, 'PLAN_0')).resolves.toContain('board');
      await expect(service.featuresFor(null, org, 'PLAN_0')).resolves.toContain('board');
      await expect(service.featuresFor(member, null, 'PLAN_0')).resolves.toEqual([]);
    });
  });
});

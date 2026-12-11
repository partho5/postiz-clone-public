import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';
import { CreditsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.repository';
import {
  CreditsService,
  InsufficientCreditsException,
} from '@gitroom/nestjs-libraries/database/prisma/credits/credits.service';
import { AccountsRepository } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.repository';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';

// Runs against a real, disposable Postgres, migrated by the jest global setup.
// The service runs as the API role (row-level security on the money tables);
// fixtures that write credit rows directly use the worker role.
const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

// A priced action that still exists: one Basic AI edit. Amounts below are multiples of its real cost.
const ACTION = 'ai.edit.basic';
const COST = PRICING.actions.find((a) => a.key === ACTION)!.cost;

describeDb('CreditsService (Postgres)', () => {
  let prisma: PrismaService;
  let worker: PrismaClient;
  let credits: CreditsService;
  let accounts: AccountsService;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    prisma = new PrismaService();
    await prisma.$connect();
    worker = new PrismaClient({ datasourceUrl: url });
    const repo = new PrismaRepository<any>(prisma);
    accounts = new AccountsService(new AccountsRepository(repo, repo, repo));
    const scope = new MoneyScope(new PrismaTransaction(prisma), accounts);
    credits = new CreditsService(
      new CreditsRepository(scope, repo, repo, repo),
      accounts,
      scope
    );
    await new PricingService(new PricingRepository(repo)).sync();
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await worker.$disconnect();
  });

  // A user with a workspace, billed to the user's own account
  const workspace = async () => {
    const org = await prisma.organization.create({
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

  const key = () => 'test:' + randomUUID();

  const expectConsistent = async (accountId: string) => {
    const drift = await credits.reconcile(accountId);
    expect(drift).toEqual({ buckets: [], ledgers: [] });
  };

  it('attaches a legacy workspace to exactly one account under concurrency', async () => {
    const org = await prisma.organization.create({
      data: {
        name: 'legacy',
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
    const ids = await Promise.all(
      Array.from({ length: 10 }, () =>
        accounts.getAccountIdForOrganization(org.id)
      )
    );
    expect(new Set(ids).size).toBe(1);
  });

  it('fails closed on unknown actions', async () => {
    const { organizationId } = await workspace();
    await expect(
      credits.reserve({
        organizationId,
        actionKey: 'does.not.exist',
        idempotencyKey: key(),
      })
    ).rejects.toThrow('Unknown billable action');
  });

  it('grants once per grant key', async () => {
    const { accountId, organizationId } = await workspace();
    const grantKey = 'starter:' + accountId;
    await credits.grant(accountId, { type: 'TRIAL', source: 'TRIAL', amount: 10, grantKey });
    await credits.grant(accountId, { type: 'TRIAL', source: 'TRIAL', amount: 10, grantKey });
    expect(await credits.balance(organizationId)).toEqual({
      available: 10,
      reserved: 0,
    });
    await expectConsistent(accountId);
  });

  it('reserves, commits and releases idempotently', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 10 * COST });

    const publish = key();
    const request = {
      organizationId,
      actionKey: ACTION,
      quantity: 3,
      idempotencyKey: publish,
    };
    await credits.reserve(request);
    await credits.reserve(request); // Temporal retry
    expect(await credits.balance(organizationId)).toEqual({
      available: 7 * COST,
      reserved: 3 * COST,
    });

    await credits.commit(publish, undefined, organizationId);
    await credits.commit(publish, undefined, organizationId);
    expect(await credits.balance(organizationId)).toEqual({
      available: 7 * COST,
      reserved: 0,
    });
    await expect(credits.release(publish, organizationId)).rejects.toThrow(
      'already committed'
    );

    const failed = key();
    await credits.reserve({ ...request, idempotencyKey: failed });
    await credits.release(failed, organizationId);
    await credits.release(failed, organizationId);
    await expect(
      credits.commit(failed, undefined, organizationId)
    ).rejects.toThrow('already released');
    expect(await credits.release(key(), organizationId)).toBeNull();

    expect(await credits.balance(organizationId)).toEqual({
      available: 7 * COST,
      reserved: 0,
    });
    await expectConsistent(accountId);
  });

  it('refuses a key reused for another action', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 10 * COST });
    const shared = key();
    await credits.reserve({
      organizationId,
      actionKey: ACTION,
      idempotencyKey: shared,
    });
    await expect(
      credits.reserve({
        organizationId,
        actionKey: 'ai.edit.standard',
        idempotencyKey: shared,
      })
    ).rejects.toThrow('different action');
  });

  it('returns 402 with the numbers when credits run out', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: COST - 1 });
    const err = await credits
      .reserve({ organizationId, actionKey: ACTION, idempotencyKey: key() })
      .catch((e) => e);
    expect(err).toBeInstanceOf(InsufficientCreditsException);
    expect(err.getStatus()).toBe(402);
    expect(err.getResponse()).toMatchObject({
      required: COST,
      available: COST - 1,
      message: 'You do not have enough videos for this.',
    });
    await expectConsistent(accountId);
  });

  it('never overspends under 50 parallel spends', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 30 * COST });

    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () =>
        credits.reserve({
          organizationId,
          actionKey: ACTION,
          idempotencyKey: key(),
        })
      )
    );

    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const refused = results.filter(
      (r) =>
        r.status === 'rejected' &&
        r.reason instanceof InsufficientCreditsException
    ).length;
    expect(ok).toBe(30);
    expect(refused).toBe(20);
    expect(await credits.balance(organizationId)).toEqual({
      available: 0,
      reserved: 30 * COST,
    });
    await expectConsistent(accountId);
  });

  it('charges once when the same key races', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 10 * COST });
    const same = key();
    const ledgers = await Promise.all(
      Array.from({ length: 20 }, () =>
        credits.reserve({
          organizationId,
          actionKey: ACTION,
          idempotencyKey: same,
        })
      )
    );
    expect(new Set(ledgers.map((l) => l.id)).size).toBe(1);
    expect((await credits.balance(organizationId)).available).toBe(9 * COST);
    await expectConsistent(accountId);
  });

  it('spends the earliest expiring bucket first', async () => {
    const { accountId, organizationId } = await workspace();
    const { bucket: never } = await credits.grant(accountId, {
      type: 'EXTRA',
      source: 'PURCHASE',
      amount: 10 * COST,
    });
    const { bucket: soon } = await credits.grant(accountId, {
      type: 'PLAN',
      source: 'PLAN_PAYMENT',
      amount: 2 * COST,
      expiresInDays: 1,
    });
    const { bucket: later } = await credits.grant(accountId, {
      type: 'PLAN',
      source: 'PLAN_PAYMENT',
      amount: 2 * COST,
      expiresInDays: 20,
    });
    await credits.reserve({
      organizationId,
      actionKey: ACTION,
      quantity: 5,
      idempotencyKey: key(),
    });
    const remaining = async (id: string) =>
      (await worker.creditBucket.findUniqueOrThrow({ where: { id } }))
        .remaining;
    expect(await remaining(soon.id)).toBe(0);
    expect(await remaining(later.id)).toBe(0);
    expect(await remaining(never.id)).toBe(9 * COST);
    await expectConsistent(accountId);
  });

  it('refunds into a new bucket when the source bucket expired', async () => {
    const { accountId, organizationId } = await workspace();
    const { bucket } = await credits.grant(accountId, {
      type: 'PLAN',
      source: 'PLAN_PAYMENT',
      amount: 3 * COST,
      expiresInDays: 1,
    });
    const scheduled = key();
    await credits.reserve({
      organizationId,
      actionKey: ACTION,
      quantity: 3,
      idempotencyKey: scheduled,
    });
    await worker.creditBucket.update({
      where: { id: bucket.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await credits.release(scheduled, organizationId);

    const refund = await worker.creditBucket.findFirstOrThrow({
      where: { accountId, type: 'REFUND' },
    });
    expect(refund.remaining).toBe(3 * COST);
    expect(refund.expiresAt!.getTime()).toBeGreaterThan(
      Date.now() + 29 * 24 * 3600 * 1000
    );
    expect((await credits.balance(organizationId)).available).toBe(3 * COST);
    await expectConsistent(accountId);
  });

  it('commits the actual cost of a variable action and returns the rest', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 10 * COST });
    const video = key();
    await credits.reserve({
      organizationId,
      actionKey: ACTION,
      quantity: 3, // estimate: 3 blocks
      idempotencyKey: video,
    });
    expect((await credits.balance(organizationId)).available).toBe(7 * COST);

    await credits.commit(video, 2 * COST, organizationId); // rendered 2 blocks
    expect(await credits.balance(organizationId)).toEqual({
      available: 8 * COST,
      reserved: 0,
    });
    await expect(credits.commit(key(), 1, organizationId)).rejects.toThrow(
      'No reservation'
    );
    await expectConsistent(accountId);
  });

  it('keeps the price snapshot when the action is repriced', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 100 });
    // An action of its own, so no other spec sees this price; made just before it is read,
    // because another spec's price sync removes actions that are not in the pricing file.
    const actionKey = 'test.snapshot_' + randomUUID().replace(/-/g, '');
    await prisma.creditAction.create({
      data: { key: actionKey, cost: 3, unit: 'ITEM' },
    });

    const image = key();
    const ledger = await credits.reserve({
      organizationId,
      actionKey,
      idempotencyKey: image,
    });
    expect(ledger.unitCost).toBe(3);

    await prisma.creditAction.update({
      where: { key: actionKey },
      data: { cost: 50 },
    });
    const committed = await credits.commit(image, undefined, organizationId);
    expect(committed.committed).toBe(3);
    await expectConsistent(accountId);
  });

  it('blocks new spends while the balance is negative', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 5 });
    // A reversed payment that was already partly spent
    await worker.creditBucket.create({
      data: { accountId, type: 'EXTRA', source: 'PURCHASE', initial: 0, remaining: -8 },
    });
    await expect(
      credits.reserve({
        organizationId,
        actionKey: ACTION,
        idempotencyKey: key(),
      })
    ).rejects.toBeInstanceOf(InsufficientCreditsException);
  });

  it('logs free actions without touching buckets', async () => {
    const { accountId, organizationId } = await workspace();
    const free = key();
    await credits.reserve({
      organizationId,
      actionKey: 'channel.connect',
      idempotencyKey: free,
    });
    const ledger = await credits.commit(free, undefined, organizationId);
    expect(ledger.committed).toBe(0);
    await expectConsistent(accountId);
  });

  it('spend() releases when the action throws', async () => {
    const { accountId, organizationId } = await workspace();
    await credits.grant(accountId, { type: 'PLAN', source: 'PLAN_PAYMENT', amount: 2 * COST });
    await expect(
      credits.spend(
        { organizationId, actionKey: ACTION, idempotencyKey: key() },
        async () => {
          throw new Error('model down');
        }
      )
    ).rejects.toThrow('model down');
    expect(await credits.balance(organizationId)).toEqual({
      available: 2 * COST,
      reserved: 0,
    });
    await credits.spend(
      { organizationId, actionKey: ACTION, idempotencyKey: key() },
      async () => 'ok'
    );
    expect((await credits.balance(organizationId)).available).toBe(COST);
    await expectConsistent(accountId);
  });
});

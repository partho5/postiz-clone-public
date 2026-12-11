// AI charging: every AI request reserves credits before it generates, commits what it used
// and gives the rest back; with too few credits nothing is generated or charged. The AI edit is the one
// charge left (TSP-04 reworks its blocks; TSP-13 removes the other kinds).
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
  selectWorkerDatabase,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';
import { CreditsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.repository';
import { CreditsService } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.service';
import { AccountsRepository } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.repository';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PricingRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  AiChargeRequest,
  AiChargingService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.charging.service';
import { AiQuoteDto } from '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.quote.dto';
import { AiQuoteController } from '@gitroom/backend/api/routes/ai.quote.controller';
import { HttpException, RequestMethod } from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { PrismaClient } from '@prisma/client';
import { validate } from 'class-validator';
import { randomUUID } from 'crypto';

// Runs against a real Postgres, migrated and given the API role by the jest global setup.
// Direct reads of the money tables use the worker role.
const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

interface Services {
  credits: CreditsService;
  ai: AiChargingService;
}

describeDb('AiChargingService (Postgres)', () => {
  let api: PrismaService;
  let workerService: PrismaService;
  let worker: PrismaClient;
  let accounts: AccountsService;
  let editBasic: number;
  let editStandard: number;
  let editHeavy: number;
  const roles: Record<'api' | 'worker', Services> = {} as any;
  const savedWorkerUrl = process.env.DATABASE_WORKER_URL;

  const key = () => `ai:${randomUUID()}`;
  const ledgerOf = (k: string) =>
    worker.creditLedger.findUnique({ where: { idempotencyKey: k } });
  const balance = (organizationId: string) =>
    roles.api.credits.balance(organizationId);

  // The credits and AI services on a given client, wired as the database module wires them.
  const servicesOn = (prisma: PrismaService): Services => {
    const repo = new PrismaRepository<any>(prisma);
    const accountsService = new AccountsService(
      new AccountsRepository(repo, repo, repo)
    );
    const moneyScope = new MoneyScope(
      new PrismaTransaction(prisma),
      accountsService
    );
    const creditsRepository = new CreditsRepository(
      moneyScope,
      repo,
      repo,
      repo
    );
    const credits = new CreditsService(
      creditsRepository,
      accountsService,
      moneyScope
    );
    return {
      credits,
      ai: new AiChargingService(
        credits,
        creditsRepository,
        accountsService
      ),
    };
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    api = new PrismaService();
    await api.$connect();
    process.env.DATABASE_WORKER_URL = url;
    selectWorkerDatabase();
    workerService = new PrismaService();
    expect(api.role).toBe('api');
    expect(workerService.role).toBe('worker');
    await workerService.$connect();
    worker = new PrismaClient({ datasourceUrl: url });

    const repo = new PrismaRepository<any>(api);
    accounts = new AccountsService(new AccountsRepository(repo, repo, repo));
    roles.api = servicesOn(api);
    roles.worker = servicesOn(workerService);
    await new PricingService(new PricingRepository(repo)).sync();
    const price = async (actionKey: string) =>
      (await roles.api.credits.quote(actionKey, 1, 'PLAN_0')).unitCost;
    editBasic = await price('ai.edit.basic');
    editStandard = await price('ai.edit.standard');
    editHeavy = await price('ai.edit.heavy');
    expect(editBasic).toBeGreaterThan(0);
  });

  afterAll(async () => {
    await api.$disconnect();
    await workerService.$disconnect();
    await worker.$disconnect();
    if (savedWorkerUrl === undefined) {
      delete process.env.DATABASE_WORKER_URL;
    } else {
      process.env.DATABASE_WORKER_URL = savedWorkerUrl;
    }
  });

  // A workspace billed to its owner's account, holding credits, on the given plan.
  const workspace = async (credits: number, planKey = 'PLAN_0') => {
    const org = await worker.organization.create({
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
    await worker.account.update({
      where: { id: accountId },
      data: { planKey },
    });
    if (credits > 0) {
      await roles.worker.credits.grant(accountId, {
        type: 'PLAN',
        source: 'PLAN_PAYMENT',
        amount: credits,
      });
    }
    return { organizationId: org.id, accountId };
  };

  const request = (
    ws: { organizationId: string },
    extra: Partial<AiChargeRequest> = {}
  ): AiChargeRequest => ({
    organizationId: ws.organizationId,
    kind: 'edit',
    editLevel: 'heavy',
    quantity: 60,
    idempotencyKey: key(),
    metadata: { route: 'test' },
    ...extra,
  });

  describe.each(['api', 'worker'] as const)('on the %s role', (role) => {
    const s = () => roles[role];

    it('charge: reserves before running, commits after, and records the kind and level', async () => {
      const ws = await workspace(10 * editHeavy);
      const req = request(ws, { quantity: 600 });
      let heldWhileRunning: { available: number; reserved: number } | undefined;

      const result = await s().ai.charge(req, async () => {
        heldWhileRunning = await balance(ws.organizationId);
        return 'edited';
      });

      expect(result).toBe('edited');
      expect(heldWhileRunning).toEqual({
        available: 6 * editHeavy,
        reserved: 4 * editHeavy,
      });
      expect(await ledgerOf(req.idempotencyKey)).toMatchObject({
        actionKey: 'ai.edit.heavy',
        quantity: 4,
        unitCost: editHeavy,
        reserved: 4 * editHeavy,
        committed: 4 * editHeavy,
        status: 'COMMITTED',
        organizationId: ws.organizationId,
        metadata: { kind: 'edit', editLevel: 'heavy', route: 'test' },
      });
      expect(await balance(ws.organizationId)).toEqual({
        available: 6 * editHeavy,
        reserved: 0,
      });
    });

    it('charge: too few credits is a 402 INSUFFICIENT_CREDITS, nothing runs and the ledger is unchanged', async () => {
      const ws = await workspace(editHeavy - 1);
      const req = request(ws);
      const run = jest.fn();

      const err = await s()
        .ai.charge(req, run)
        .catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(402);
      expect(err.getResponse()).toMatchObject({
        statusCode: 402,
        code: 'INSUFFICIENT_CREDITS',
        required: editHeavy,
        available: editHeavy - 1,
      });
      expect(run).not.toHaveBeenCalled();
      expect(await ledgerOf(req.idempotencyKey)).toBeNull();
      expect(await balance(ws.organizationId)).toEqual({
        available: editHeavy - 1,
        reserved: 0,
      });
    });

    it('charge: zero balance refuses an edit with 402 and leaves the ledger empty', async () => {
      const ws = await workspace(0);
      const run = jest.fn();

      const err = await s()
        .ai.charge(request(ws), run)
        .catch((e) => e);

      expect(err.getStatus()).toBe(402);
      expect(run).not.toHaveBeenCalled();
      expect(
        await worker.creditLedger.count({ where: { accountId: ws.accountId } })
      ).toBe(0);
    });

    it('charge: a run that throws releases everything and its own error comes back', async () => {
      const ws = await workspace(3 * editHeavy);
      const req = request(ws);
      const boom = new Error('provider down');

      await expect(
        s().ai.charge(req, async () => {
          throw boom;
        })
      ).rejects.toBe(boom);

      expect((await ledgerOf(req.idempotencyKey))!.status).toBe('RELEASED');
      expect(await balance(ws.organizationId)).toEqual({
        available: 3 * editHeavy,
        reserved: 0,
      });
    });

    it('charge: actualUnits commits less and gives the rest back; more than reserved is held to the reservation', async () => {
      const ws = await workspace(20 * editHeavy);
      const fewer = request(ws, { quantity: 900 });
      await s().ai.charge(
        fewer,
        async () => 'x',
        () => 2
      );
      expect(await ledgerOf(fewer.idempotencyKey)).toMatchObject({
        reserved: 5 * editHeavy,
        committed: 2 * editHeavy,
        status: 'COMMITTED',
      });

      const more = request(ws, { quantity: 360 });
      await s().ai.charge(
        more,
        async () => 'x',
        () => 9
      );
      expect((await ledgerOf(more.idempotencyKey))!.committed).toBe(
        2 * editHeavy
      );

      expect(await balance(ws.organizationId)).toEqual({
        available: 20 * editHeavy - 2 * editHeavy - 2 * editHeavy,
        reserved: 0,
      });
    });

    it('reserve holds the credits; finish commits them at the units used, or releases them, and repeating it changes nothing', async () => {
      const ws = await workspace(10 * editHeavy, 'PLAN_5');
      const kept = request(ws, { quantity: 600 });
      const dropped = request(ws, { quantity: 360 });
      await s().ai.reserve(kept);
      await s().ai.reserve(dropped);
      expect(await balance(ws.organizationId)).toEqual({
        available: 4 * editHeavy,
        reserved: 6 * editHeavy,
      });

      for (let i = 0; i < 2; i++) {
        await s().ai.finish(
          kept.idempotencyKey,
          { ok: true, actualUnits: 3 },
          ws.organizationId
        );
        await s().ai.finish(
          dropped.idempotencyKey,
          { ok: false },
          ws.organizationId
        );
      }

      expect(await ledgerOf(kept.idempotencyKey)).toMatchObject({
        status: 'COMMITTED',
        committed: 3 * editHeavy,
      });
      expect((await ledgerOf(dropped.idempotencyKey))!.status).toBe('RELEASED');
      expect(await balance(ws.organizationId)).toEqual({
        available: 7 * editHeavy,
        reserved: 0,
      });
    });

    it('finish without units commits the whole reservation; releasing a key never reserved is a no-op', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const req = request(ws, { quantity: 360 });
      await s().ai.reserve(req);

      await s().ai.finish(req.idempotencyKey, { ok: true }, ws.organizationId);
      await expect(
        s().ai.finish(key(), { ok: false }, ws.organizationId)
      ).resolves.toBeUndefined();

      expect((await ledgerOf(req.idempotencyKey))!.committed).toBe(
        2 * editHeavy
      );
    });

    it('finish rejects units that are not a number with 400 and changes nothing', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const req = request(ws);
      await s().ai.reserve(req);

      const err = await s()
        .ai.finish(
          req.idempotencyKey,
          { ok: true, actualUnits: NaN },
          ws.organizationId
        )
        .catch((e) => e);

      expect(err.getStatus()).toBe(400);
      expect((await ledgerOf(req.idempotencyKey))!.status).toBe('RESERVED');
    });

    it('one key charges once: a repeated charge reserves and commits nothing more', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const req = request(ws);

      await s().ai.charge(req, async () => 'a');
      await s().ai.charge(req, async () => 'b');

      expect(
        await worker.creditLedger.count({ where: { accountId: ws.accountId } })
      ).toBe(1);
      expect(await balance(ws.organizationId)).toEqual({
        available: 4 * editHeavy,
        reserved: 0,
      });
    });

    it('a retry of a request whose first attempt was released holds the credits again under the same key', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const req = request(ws);
      await s()
        .ai.charge(req, async () => {
          throw new Error('first attempt');
        })
        .catch(() => undefined);

      await s().ai.charge(req, async () => 'second attempt');

      expect(await ledgerOf(req.idempotencyKey)).toMatchObject({
        status: 'COMMITTED',
        committed: editHeavy,
      });
      expect(await balance(ws.organizationId)).toEqual({
        available: 4 * editHeavy,
        reserved: 0,
      });
    });

    it("another account's key is a 409 whatever this account can afford", async () => {
      const owner = await workspace(5 * editHeavy, 'PLAN_5');
      const other = await workspace(0);
      const req = request(owner);
      await s().ai.reserve(req);

      const err = await s()
        .ai.reserve({ ...req, organizationId: other.organizationId })
        .catch((e) => e);

      expect(err.getStatus()).toBe(409);
    });

    it.each([
      ['an unknown kind', { kind: 'audio' as any }],
      ['an edit with no length', { quantity: 0 }],
      ['an edit with a fractional length', { quantity: 1.5 }],
      ['an edit with no level', { editLevel: undefined }],
      ['an edit with an unknown level', { editLevel: 'extreme' as any }],
    ])('rejects %s with 400 and holds nothing', async (_name, extra) => {
      const ws = await workspace(50 * editHeavy);
      const req = request(ws, extra as Partial<AiChargeRequest>);

      const err = await s()
        .ai.reserve(req)
        .catch((e) => e);

      expect(err.getStatus()).toBe(400);
      expect(await ledgerOf(req.idempotencyKey)).toBeNull();
    });

    describe('estimate', () => {
      it('prices an edit by its level per started 3 minutes, at least one block, without holding anything', async () => {
        const ws = await workspace(100 * editHeavy, 'PLAN_5');
        const cases: [string, number, number, number][] = [
          ['basic', 1, 1, editBasic],
          ['basic', 180, 1, editBasic],
          ['standard', 600, 4, 4 * editStandard],
          ['heavy', 540, 3, 3 * editHeavy],
          // the silent tolerance (R6): up to 3:27 is one block, up to 6:27 two
          ['standard', 207, 1, editStandard],
          ['standard', 208, 2, 2 * editStandard],
          ['standard', 387, 2, 2 * editStandard],
          ['standard', 388, 3, 3 * editStandard],
        ];
        for (const [editLevel, quantity, units, amount] of cases) {
          expect(
            await s().ai.estimate(ws.organizationId, {
              kind: 'edit',
              editLevel: editLevel as any,
              quantity,
            })
          ).toEqual({
            actionKey: `ai.edit.${editLevel}`,
            unitCost: amount / units,
            units,
            amount,
          });
        }
        expect(await balance(ws.organizationId)).toEqual({
          available: 100 * editHeavy,
          reserved: 0,
        });
      });

      it('an edit with no level, an unknown level or a length that is not whole seconds is a 400', async () => {
        const ws = await workspace(100, 'PLAN_5');
        for (const extra of [
          { quantity: 60 },
          { editLevel: 'extreme' as any, quantity: 60 },
          { editLevel: 'basic' as const, quantity: 0 },
          { editLevel: 'basic' as const, quantity: 1.5 },
        ]) {
          const err = await s()
            .ai.estimate(ws.organizationId, { kind: 'edit', ...extra })
            .catch((e) => e);
          expect(err).toBeInstanceOf(HttpException);
          expect(err.getStatus()).toBe(400);
        }
      });

      it('an edit estimate equals what its reservation takes, under the level and blocks', async () => {
        const ws = await workspace(100 * editHeavy, 'PLAN_5');
        const req = request(ws, { quantity: 540 });
        const estimate = await s().ai.estimate(ws.organizationId, {
          kind: 'edit',
          editLevel: 'heavy',
          quantity: 540,
        });
        const ledger = await s().ai.reserve(req);
        expect(ledger).toMatchObject({
          actionKey: 'ai.edit.heavy',
          quantity: 3,
          reserved: estimate.amount,
          metadata: { kind: 'edit', editLevel: 'heavy' },
        });
      });
    });
  });

  describe('one charge per edit', () => {
    it('a Basic edit of one block reserves the Basic price and records the edit it belongs to', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const ledger = await roles.api.ai.reserve(
        request(ws, {
          editLevel: 'basic',
          quantity: 130,
          metadata: { route: 'ai-edits', editId: 'edit-1' },
        })
      );
      expect(ledger).toMatchObject({
        actionKey: 'ai.edit.basic',
        quantity: 1,
        reserved: editBasic,
        metadata: { editId: 'edit-1' },
      });
    });

    it('takes the free AI edits first, then the bucket that expires first (R21, R13)', async () => {
      const ws = await workspace(0, 'PLAN_5');
      await roles.worker.credits.grant(ws.accountId, {
        type: 'PLAN',
        source: 'PLAN_PAYMENT',
        amount: 5 * editHeavy,
        expiresInDays: 10,
      });
      await roles.worker.credits.grant(ws.accountId, {
        type: 'EXTRA',
        source: 'PURCHASE',
        amount: 5 * editHeavy,
        expiresInDays: 5,
      });
      await roles.worker.credits.grant(ws.accountId, {
        type: 'TRIAL',
        source: 'TRIAL',
        amount: 2 * editHeavy,
      });
      // three blocks: the two free videos, then the bucket that expires first
      await roles.api.ai.reserve(request(ws, { quantity: 540 }));
      const left = async (type: string) =>
        (
          await worker.creditBucket.findFirst({
            where: { accountId: ws.accountId, type: type as any },
          })
        )?.remaining;
      expect(await left('TRIAL')).toBe(0);
      expect(await left('EXTRA')).toBe(4 * editHeavy);
      expect(await left('PLAN')).toBe(5 * editHeavy);
    });

    it('quotes every level for the started blocks with the balance and the free edits left (C2)', async () => {
      const ws = await workspace(10 * editHeavy, 'PLAN_5');
      await roles.worker.credits.grant(ws.accountId, {
        type: 'TRIAL',
        source: 'TRIAL',
        amount: 2 * editHeavy + 1,
      });
      expect(await roles.api.ai.editQuote(ws.organizationId, 130)).toEqual({
        seconds: 130,
        blocks: 1,
        balance: { whole: 12, trialLeft: 2 },
        levels: {
          heavy: { credits: editHeavy, videos: 1, enough: true },
          standard: {
            credits: editStandard,
            videos: editStandard / editHeavy,
            enough: true,
          },
          basic: {
            credits: editBasic,
            videos: editBasic / editHeavy,
            enough: true,
          },
        },
      });
      const long = await roles.api.ai.editQuote(ws.organizationId, 388);
      expect(long.blocks).toBe(3);
      expect(long.levels.standard.credits).toBe(3 * editStandard);
    });

    it('says a level is not enough when the spendable credits are fewer than its price', async () => {
      const ws = await workspace(editStandard, 'PLAN_5');
      const quote = await roles.api.ai.editQuote(ws.organizationId, 60);
      expect(quote.balance).toEqual({ whole: 0, trialLeft: 0 });
      expect(quote.levels.heavy.enough).toBe(false);
      expect(quote.levels.standard.enough).toBe(true);
      expect(quote.levels.basic.enough).toBe(true);
    });

    it('knows a committed charge from a held, a released and a missing one', async () => {
      const ws = await workspace(5 * editHeavy, 'PLAN_5');
      const held = request(ws);
      const gone = request(ws);
      await roles.api.ai.reserve(held);
      await roles.api.ai.reserve(gone);
      expect(await roles.api.ai.isCommitted(ws.organizationId, held.idempotencyKey)).toBe(false);
      await roles.api.ai.finish(held.idempotencyKey, { ok: true }, ws.organizationId);
      await roles.api.ai.finish(gone.idempotencyKey, { ok: false }, ws.organizationId);
      expect(await roles.api.ai.isCommitted(ws.organizationId, held.idempotencyKey)).toBe(true);
      expect(await roles.api.ai.isCommitted(ws.organizationId, gone.idempotencyKey)).toBe(false);
      expect(await roles.api.ai.isCommitted(ws.organizationId, key())).toBe(false);
    });
  });

  describe('POST /ai/quote', () => {
    it('is a POST on /ai/quote answering 200 with the estimate', async () => {
      const handler = AiQuoteController.prototype.quote;
      expect(Reflect.getMetadata(PATH_METADATA, AiQuoteController)).toBe('/ai');
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('/quote');
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
        RequestMethod.POST
      );
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200);

      const ws = await workspace(100);
      const controller = new AiQuoteController(roles.api.ai);
      expect(
        await controller.quote({ id: ws.organizationId } as any, {
          kind: 'edit',
          editLevel: 'heavy',
          quantity: 360,
        })
      ).toEqual({
        actionKey: 'ai.edit.heavy',
        unitCost: editHeavy,
        units: 2,
        amount: 2 * editHeavy,
      });
    });

    it.each([
      ['a kind that does not exist', { kind: 'audio' }],
      ['text, which is free', { kind: 'text' }],
      ['an image, which is off', { kind: 'image', quantity: 3 }],
      ['a clip, which is off', { kind: 'clip', quantity: 12 }],
      ['a video, which is off', { kind: 'video' }],
      ['no kind', {}],
      ['a quantity of zero', { kind: 'edit', editLevel: 'basic', quantity: 0 }],
      ['a fractional quantity', { kind: 'edit', editLevel: 'basic', quantity: 1.5 }],
      ['an edit with no level', { kind: 'edit', quantity: 60 }],
      ['an edit level that does not exist', { kind: 'edit', editLevel: 'max' }],
    ])('the body is refused with %s', async (_name, body) => {
      const dto = Object.assign(new AiQuoteDto(), body);
      expect((await validate(dto)).length).toBeGreaterThan(0);
    });

    it('accepts an edit with its level and length', async () => {
      expect(
        await validate(
          Object.assign(new AiQuoteDto(), {
            kind: 'edit',
            editLevel: 'basic',
            quantity: 118,
          })
        )
      ).toEqual([]);
    });
  });
});

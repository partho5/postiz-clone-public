// The pricing models (TSP-01): video orders, free tool uses, device links and plan periods.
//
// Runs against a real Postgres, migrated and given the API role by the jest global setup. Direct
// database edits use the worker role.
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma, PrismaClient } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

const SCHEMA = readFileSync(join(__dirname, 'schema.prisma'), 'utf8');

// The names of the models and enums the schema declares.
const declared = (kind: 'model' | 'enum') =>
  [...SCHEMA.matchAll(new RegExp(`^${kind} (\\w+) \\{`, 'gm'))].map((m) => m[1]);

describe('schema.prisma: the pricing models', () => {
  it.each(['VideoOrder', 'FreeToolUse', 'DeviceAccount'])('has the model %s', (name) => {
    expect(declared('model')).toContain(name);
  });

  it('lets a credit bucket be a plan, extra, single, trial, refund or reversal grant only', () => {
    const body = SCHEMA.match(/^enum CreditBucketType \{([^}]*)\}/m)![1];
    expect(body.split(/\s+/).filter(Boolean)).toEqual([
      'PLAN',
      'EXTRA',
      'SINGLE',
      'TRIAL',
      'REFUND',
      'REVERSAL',
    ]);
  });
});

describeDb('pricing models (Postgres)', () => {
  let db: PrismaClient;

  beforeAll(() => {
    db = new PrismaClient({ datasourceUrl: url });
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  // The Prisma error code of a write that is refused, or null when it went through.
  const refusal = async (write: Promise<unknown>) => {
    try {
      await write;
      return null;
    } catch (err) {
      return err instanceof Prisma.PrismaClientKnownRequestError ? err.code : 'other';
    }
  };

  // An account of its own, with the user that owns it.
  const account = async () => {
    const user = await db.user.create({
      data: {
        email: randomUUID() + '@test.local',
        providerName: 'LOCAL',
        timezone: 0,
      },
    });
    return db.account.create({ data: { ownerId: user.id } });
  };

  describe('VideoOrder', () => {
    const order = (accountId: string, extra: Partial<Prisma.VideoOrderUncheckedCreateInput> = {}) => ({
      accountId,
      userId: randomUUID(),
      kind: 'extra',
      videos: 3,
      unitPriceCents: 862,
      priceCents: 2586,
      currency: 'USD',
      paypalOrderId: 'ORD-' + randomUUID(),
      status: 'CREATED',
      ...extra,
    });

    it('keeps the unit price and total it was created with, and no capture yet', async () => {
      const { id } = await account();

      const row = await db.videoOrder.create({ data: order(id, { planKey: 'PLAN_5' }) });

      expect(row).toMatchObject({
        kind: 'extra',
        videos: 3,
        unitPriceCents: 862,
        priceCents: 2586,
        planKey: 'PLAN_5',
        targetPlanKey: null,
        periodStart: null,
        captureId: null,
        grantedAt: null,
      });
    });

    it('takes a PayPal order id once, and a capture id once', async () => {
      const { id } = await account();
      const first = await db.videoOrder.create({
        data: order(id, { captureId: 'CAP-' + randomUUID() }),
      });

      expect(
        await refusal(
          db.videoOrder.create({
            data: order(id, { paypalOrderId: first.paypalOrderId }),
          })
        )
      ).toBe('P2002');
      expect(
        await refusal(
          db.videoOrder.create({ data: order(id, { captureId: first.captureId }) })
        )
      ).toBe('P2002');
    });
  });

  describe('FreeToolUse', () => {
    it('counts one tool of one recording on one device once', async () => {
      const deviceId = randomUUID();
      const use = { deviceId, tool: 'pen', recordingKey: '09-23-55-AM-2026-12-06-Face' };
      await db.freeToolUse.create({ data: use });

      expect(await refusal(db.freeToolUse.create({ data: use }))).toBe('P2002');
      expect(
        await refusal(db.freeToolUse.create({ data: { ...use, tool: 'board' } }))
      ).toBeNull();
      expect(
        await refusal(
          db.freeToolUse.create({ data: { ...use, recordingKey: 'another-recording' } })
        )
      ).toBeNull();
    });

    it('starts unreleased, and can be released', async () => {
      const row = await db.freeToolUse.create({
        data: { deviceId: randomUUID(), tool: 'pen', recordingKey: 'r1' },
      });
      expect(row.releasedAt).toBeNull();

      const released = await db.freeToolUse.update({
        where: { id: row.id },
        data: { releasedAt: new Date() },
      });
      expect(released.releasedAt).not.toBeNull();
    });
  });

  describe('DeviceAccount', () => {
    it('links a device to one account and starts without its trial granted', async () => {
      const { id: accountId } = await account();
      const deviceId = randomUUID();

      const row = await db.deviceAccount.create({ data: { deviceId, accountId } });

      expect(row.trialGranted).toBe(false);
      expect(row.linkedAt).toBeInstanceOf(Date);
      expect(
        await refusal(db.deviceAccount.create({ data: { deviceId, accountId } }))
      ).toBe('P2002');
    });
  });

  describe('PaypalPlan', () => {
    it('holds one plan per plan key, price and environment', async () => {
      const planKey = 'EDIT-' + randomUUID();
      const plan = (priceCents: number, environment: string) => ({
        planKey,
        environment,
        productId: 'PROD-' + randomUUID(),
        planId: 'P-' + randomUUID(),
        priceCents,
        chargedCents: priceCents,
        currency: 'USD',
      });
      await db.paypalPlan.create({ data: plan(3900, 'live') });

      expect(await refusal(db.paypalPlan.create({ data: plan(3900, 'live') }))).toBe('P2002');
      // an old-price plan and a new-price plan of one key live side by side
      expect(await refusal(db.paypalPlan.create({ data: plan(4900, 'live') }))).toBeNull();
      expect(await refusal(db.paypalPlan.create({ data: plan(3900, 'sandbox') }))).toBeNull();
    });
  });

  describe('BillingSubscription', () => {
    it('keeps the price and videos the subscriber was promised, and the period it paid for', async () => {
      const { id: accountId } = await account();
      const periodStart = new Date('2026-12-03T00:00:00Z');

      const row = await db.billingSubscription.create({
        data: {
          accountId,
          provider: 'paypal',
          externalId: 'I-' + randomUUID(),
          planKey: 'PLAN_5',
          status: 'ACTIVE',
          lockedPriceCents: 6900,
          lockedVideos: 8,
          periodStart,
          pricePaidCents: 6900,
        },
      });

      expect(row).toMatchObject({
        planKey: 'PLAN_5',
        lockedPriceCents: 6900,
        lockedVideos: 8,
        periodStart,
        pricePaidCents: 6900,
      });
    });
  });

  describe('CreditBucket', () => {
    it.each([
      ['PLAN', 'PLAN_PAYMENT'],
      ['EXTRA', 'PURCHASE'],
      ['SINGLE', 'PURCHASE'],
      ['TRIAL', 'TRIAL'],
      ['REFUND', 'REFUND'],
      ['REVERSAL', 'REVERSAL'],
    ] as const)(
      'takes a %s bucket with its source, period and unit price',
      async (type, source) => {
        const { id: accountId } = await account();
        const periodStart = new Date('2026-12-03T00:00:00Z');

        const bucket = await db.creditBucket.create({
          data: {
            accountId,
            type,
            source,
            note: 'a note',
            initial: 1000,
            remaining: 1000,
            periodStart,
            unitPriceCents: 862,
          },
        });

        expect(bucket).toMatchObject({ type, source, note: 'a note', periodStart, unitPriceCents: 862 });
      }
    );

    it('has no period or unit price unless given', async () => {
      const { id: accountId } = await account();

      const bucket = await db.creditBucket.create({
        data: { accountId, type: 'TRIAL', source: 'TRIAL', initial: 1, remaining: 1 },
      });

      expect(bucket).toMatchObject({ periodStart: null, unitPriceCents: null, note: null });
    });
  });
});

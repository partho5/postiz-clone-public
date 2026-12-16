// Free video plans (set TSF) on a real Postgres: the counts of a guest, a signed-in account, a second account on the
// same phone and the same account on a new phone; refunds; the daily cap; and the race guard on the last plan.
import { randomUUID } from 'crypto';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { FreePlansRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.repository';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('free video plans: FreePlansRepository (Postgres)', () => {
  let api: PrismaService;
  let repository: FreePlansRepository;
  const dayStart = () => new Date(Date.now() - 24 * 3600 * 1000);

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    api = new PrismaService();
    await api.$connect();
    repository = new FreePlansRepository(
      new PrismaRepository<any>(api),
      new PrismaTransaction(api)
    );
  });

  afterAll(async () => {
    await api?.$disconnect();
  });

  const ids = () => ({ phone: randomUUID(), phone2: randomUUID(), a: randomUUID(), b: randomUUID() });

  // One start with the usual limits unless given
  const start = (
    deviceId: string,
    accountId: string | null,
    over: { limit?: number; dailyCap?: number; dayStart?: Date; sessionId?: string } = {}
  ) =>
    repository.reserve({
      deviceId,
      accountId,
      sessionId: over.sessionId ?? randomUUID(),
      limit: over.limit ?? (accountId ? 10 : 3),
      dailyCap: over.dailyCap ?? 1_000_000,
      dayStart: over.dayStart ?? dayStart(),
    });

  it('gives a guest 3 plans on a phone and refuses the fourth', async () => {
    const { phone } = ids();
    for (let i = 0; i < 3; i++) {
      expect(await start(phone, null)).toEqual({ reserved: true });
    }

    expect(await start(phone, null)).toEqual({ reserved: false, reason: 'USED' });
    expect(await repository.used(phone, null)).toBe(3);
  });

  it('counts the 3 guest plans toward the 10 of the account that signs in on that phone', async () => {
    const { phone, a } = ids();
    for (let i = 0; i < 3; i++) {
      await start(phone, null);
    }
    await repository.attachDevice(phone, a);

    expect(await repository.used(phone, a)).toBe(3);
    for (let i = 0; i < 7; i++) {
      expect(await start(phone, a)).toEqual({ reserved: true });
    }
    expect(await start(phone, a)).toEqual({ reserved: false, reason: 'USED' });
  });

  it('counts the plans of the account on a new phone, and of the first phone on the second account', async () => {
    const { phone, phone2, a, b } = ids();
    for (let i = 0; i < 5; i++) {
      await start(phone, a);
    }

    // The same account on a new phone sees the account's plans
    expect(await repository.used(phone2, a)).toBe(5);
    // A second account on the same phone still counts the phone's plans: nothing resets
    expect(await repository.used(phone, b)).toBe(5);
    // A different account on a different phone starts from zero
    expect(await repository.used(phone2, b)).toBe(0);
  });

  it('attaches only the plans that have no account yet', async () => {
    const { phone, a, b } = ids();
    await start(phone, null);
    await start(phone, a);

    await repository.attachDevice(phone, b);

    expect(await repository.used(randomUUID(), b)).toBe(1);
    expect(await repository.used(randomUUID(), a)).toBe(1);
  });

  it('gives a refunded plan back, once, and a refunded plan does not count', async () => {
    const { phone } = ids();
    const sessionId = randomUUID();
    await start(phone, null, { sessionId });

    expect(await repository.refund(sessionId)).toBe(true);
    expect(await repository.refund(sessionId)).toBe(false);
    expect(await repository.used(phone, null)).toBe(0);
  });

  it('reserves a session once however often it is sent', async () => {
    const { phone } = ids();
    const sessionId = randomUUID();
    await start(phone, null, { sessionId });
    await start(phone, null, { sessionId });

    expect(await repository.used(phone, null)).toBe(1);
  });

  it('pauses when the starts since the start of the day reach the cap, and a refund opens a place again', async () => {
    const since = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const first = randomUUID();
    expect(await start(randomUUID(), null, { dailyCap: 2, dayStart: since, sessionId: first })).toEqual({
      reserved: true,
    });
    expect(await start(randomUUID(), null, { dailyCap: 2, dayStart: since })).toEqual({ reserved: true });

    expect(await start(randomUUID(), null, { dailyCap: 2, dayStart: since })).toEqual({
      reserved: false,
      reason: 'PAUSED',
    });
    expect(await repository.startedSince(since)).toBe(2);

    await repository.refund(first);
    expect(await start(randomUUID(), null, { dailyCap: 2, dayStart: since })).toEqual({ reserved: true });
  });

  it('lets exactly one of many parallel starts take the last plan', async () => {
    const { phone } = ids();
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => start(phone, null, { limit: 1 }))
    );

    expect(outcomes.filter((o) => o.reserved)).toHaveLength(1);
    expect(await repository.used(phone, null)).toBe(1);
  });

  it('lets the parallel starts pass the daily cap by the cap only', async () => {
    const since = new Date();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const outcomes = await Promise.all(
      Array.from({ length: 6 }, () => start(randomUUID(), null, { dailyCap: 3, dayStart: since }))
    );

    expect(outcomes.filter((o) => o.reserved)).toHaveLength(3);
  });
});

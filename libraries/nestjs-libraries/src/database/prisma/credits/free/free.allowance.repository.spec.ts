// Free allowances (R19, R20) on a real Postgres: the counts per tool across the phones of one account. The tables
// have no row-level security, so the API role reads and writes them as the app does.
import { randomUUID } from 'crypto';
import {
  PrismaRepository,
  PrismaService,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { FreeAllowanceRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.allowance.repository';

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('free allowances: FreeAllowanceRepository (Postgres)', () => {
  let api: PrismaService;
  let repository: FreeAllowanceRepository;

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    api = new PrismaService();
    await api.$connect();
    const repo = new PrismaRepository<any>(api);
    repository = new FreeAllowanceRepository(repo, repo);
  });

  afterAll(async () => {
    await api?.$disconnect();
  });

  // A fresh phone, account and recording name per test
  const ids = () => ({ phone: randomUUID(), other: randomUUID(), account: randomUUID() });

  it('counts a phone alone before sign-in, and a reinstall (same device id) sees the same counts', async () => {
    const { phone } = ids();
    await repository.record(phone, null, 'rec-1', ['pen', 'board']);
    await repository.record(phone, null, 'rec-2', ['pen']);

    const used = await repository.usedByTool(phone, null);

    expect(used.get('pen')).toBe(2);
    expect(used.get('board')).toBe(1);
    expect(used.get('bg_replace')).toBeUndefined();
  });

  it('records one use per tool and recording, however often it is sent', async () => {
    const { phone } = ids();
    await repository.record(phone, null, 'rec-1', ['pen']);
    await repository.record(phone, null, 'rec-1', ['pen', 'board']);

    const used = await repository.usedByTool(phone, null);

    expect(used.get('pen')).toBe(1);
    expect(used.get('board')).toBe(1);
  });

  it('gives a release back to the count of that recording only', async () => {
    const { phone } = ids();
    await repository.record(phone, null, 'rec-1', ['pen', 'board']);
    await repository.record(phone, null, 'rec-2', ['pen']);

    await repository.release(phone, 'rec-1');
    const used = await repository.usedByTool(phone, null);

    expect(used.get('pen')).toBe(1);
    expect(used.get('board') ?? 0).toBe(0);
  });

  it('adds the phones of one account together, and a second phone does not add a new allowance', async () => {
    const { phone, other, account } = ids();
    await repository.record(phone, null, 'rec-1', ['pen']);
    await repository.upsertDevice(phone, account);
    await repository.upsertDevice(other, account);
    await repository.record(other, account, 'rec-2', ['pen']);

    // from either phone, the account's total
    expect((await repository.usedByTool(phone, account)).get('pen')).toBe(2);
    expect((await repository.usedByTool(other, account)).get('pen')).toBe(2);
    // a phone alone (signed out) still counts only its own
    expect((await repository.usedByTool(other, null)).get('pen')).toBe(1);
  });

  it('does not count the phones of another account', async () => {
    const mine = ids();
    const theirs = ids();
    await repository.upsertDevice(mine.phone, mine.account);
    await repository.upsertDevice(theirs.phone, theirs.account);
    await repository.record(theirs.phone, theirs.account, 'rec-1', ['pen']);

    expect((await repository.usedByTool(mine.phone, mine.account)).get('pen')).toBeUndefined();
  });

  it('marks the trial once per phone: only the first claim wins, and a link keeps the mark', async () => {
    const { phone, account } = ids();
    await repository.upsertDevice(phone, account);

    expect(await repository.claimTrial(phone)).toBe(true);
    expect(await repository.claimTrial(phone)).toBe(false);

    // signing in as someone else moves the phone and keeps its mark
    await repository.upsertDevice(phone, randomUUID());
    expect(await repository.claimTrial(phone)).toBe(false);

    await repository.unclaimTrial(phone);
    expect(await repository.claimTrial(phone)).toBe(true);
  });
});

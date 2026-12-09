// Activity tracker (api.activity-tracker): what account deletion removes and keeps. The real repositories run on a
// small in-memory stand-in of the Prisma tables, so the filters themselves are checked. No database. Run from the root:
//   REDIS_URL= npx jest -c libraries/nestjs-libraries/jest.config.cjs tracker.forget
import { ActivityLogRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-log/activity.log.repository';
import { DeviceSessionsRepository } from '@gitroom/nestjs-libraries/database/prisma/device-sessions/device.sessions.repository';
import { TrackerRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.repository';
import { TrackerService } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.service';

type Row = Record<string, any>;

// Whether a row passes a Prisma filter, for the operators these queries use.
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([field, test]) => {
    if (field === 'OR') {
      return (test as Row[]).some((one) => matches(row, one));
    }
    if (field === 'NOT') {
      return !matches(row, test as Row);
    }
    const value = row[field];
    if (test === null || typeof test !== 'object' || test instanceof Date) {
      return value === test;
    }
    return Object.entries(test as Row).every(([op, arg]) => {
      if (op === 'in') return (arg as unknown[]).includes(value);
      if (op === 'not') return value !== arg;
      if (op === 'gte') return value >= (arg as Date);
      if (op === 'gt') return value > (arg as Date);
      if (op === 'lte') return value <= (arg as Date);
      throw new Error(`filter ${op} is not handled`);
    });
  });

// One table held in an array.
const table = (rows: Row[]) => {
  const found = (where?: Row) => rows.filter((row) => matches(row, where));
  return {
    rows,
    findMany: async ({ where }: Row = {}) => found(where),
    findUnique: async ({ where }: Row) => found(where)[0] ?? null,
    findFirst: async ({ where }: Row) =>
      [...found(where)].sort((a, b) => a.startedAt - b.startedAt)[0] ?? null,
    count: async ({ where }: Row = {}) => found(where).length,
    groupBy: async ({ by, where }: Row) =>
      [...new Set(found(where).map((row) => row[by[0]]))].map((value) => ({
        [by[0]]: value,
      })),
    updateMany: async ({ where, data }: Row) => {
      found(where).forEach((row) => Object.assign(row, data));
    },
    deleteMany: async ({ where }: Row) => {
      found(where).forEach((row) => rows.splice(rows.indexOf(row), 1));
    },
  };
};

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute));

// One activity of a device's session, at this minute, of this user (null: sent without a sign-in).
const act = (deviceId: string, minute: number, userId: string | null, session = 's') => ({
  id: `${deviceId}-${minute}`,
  deviceId,
  userId,
  sessionKey: `${deviceId}:${session}`,
  kind: 'activity',
  startedAt: at(minute),
});

const sessionRow = (deviceId: string, userId: string | null, session = 's') => ({
  key: `${deviceId}:${session}`,
  deviceId,
  userId,
  ip: '8.8.8.8',
});

const deviceRow = (deviceId: string, userId: string | null) => ({
  deviceId,
  userId,
  email: userId && `${userId}@example.com`,
  activityCount: 99,
  errorCount: 9,
});

// The service on real repositories over these rows.
const setup = (seed: { activities: Row[]; sessions?: Row[]; devices?: Row[]; logs?: Row[] }) => {
  const activity = table(seed.activities);
  const session = table(seed.sessions ?? []);
  const device = table(seed.devices ?? []);
  const log = table(seed.logs ?? []);
  const clearAudienceOfUser = jest.fn(async () => undefined);
  const service = new TrackerService(
    new TrackerRepository(
      { model: { trackerDevice: device } } as any,
      { model: { trackerSession: session } } as any,
      { model: { trackerActivity: activity } } as any,
      {} as any
    ),
    { clearAudienceOfUser } as unknown as DeviceSessionsRepository,
    new ActivityLogRepository({ model: { activityLog: log } } as any, {} as any)
  );
  return { service, activity, session, device, log, clearAudienceOfUser };
};

const ids = (rows: Row[]) => rows.map((row) => row.id ?? row.key ?? row.deviceId);

describe('api.activity-tracker: account deletion', () => {
  it("deletes the user's activities, sessions, device record and activity batches", async () => {
    const world = setup({
      activities: [act('phone', 1, 'a'), act('phone', 2, 'a'), act('other', 3, 'b')],
      sessions: [sessionRow('phone', 'a'), sessionRow('other', 'b')],
      devices: [deviceRow('phone', 'a'), deviceRow('other', 'b')],
      logs: [{ id: 'mine', userId: 'a' }, { id: 'theirs', userId: 'b' }],
    });
    await world.service.forgetUser('a');
    expect(ids(world.activity.rows)).toEqual(['other-3']);
    expect(ids(world.session.rows)).toEqual(['other:s']);
    expect(ids(world.device.rows)).toEqual(['other']);
    expect(ids(world.log.rows)).toEqual(['theirs']);
    expect(world.clearAudienceOfUser).toHaveBeenCalledWith('a');
  });

  it('deletes the anonymous rows the person rule gives the user, and no one else\'s on a shared phone', async () => {
    const world = setup({
      // anonymous before a's sign-in (a's), a, anonymous before b's sign-in (b's), b, anonymous after everyone (the phone's)
      activities: [
        act('phone', 1, null, 'one'),
        act('phone', 2, 'a', 'one'),
        act('phone', 3, null, 'two'),
        act('phone', 4, 'b', 'two'),
        act('phone', 5, null, 'three'),
      ],
      sessions: [sessionRow('phone', 'a', 'one'), sessionRow('phone', 'b', 'two'), sessionRow('phone', null, 'three')],
      devices: [deviceRow('phone', 'b')],
    });
    await world.service.forgetUser('a');
    expect(ids(world.activity.rows)).toEqual(['phone-3', 'phone-4', 'phone-5']);
    expect(ids(world.session.rows)).toEqual(['phone:two', 'phone:three']);
    expect(world.device.rows).toEqual([
      expect.objectContaining({ userId: 'b', email: 'b@example.com', activityCount: 3, errorCount: 0 }),
    ]);
  });

  it('takes the user off a device and a session that also hold rows of someone else', async () => {
    const world = setup({
      activities: [act('phone', 1, 'b'), act('phone', 2, 'a')],
      sessions: [sessionRow('phone', 'a')],
      devices: [deviceRow('phone', 'a')],
    });
    await world.service.forgetUser('a');
    expect(ids(world.activity.rows)).toEqual(['phone-1']);
    expect(world.session.rows).toEqual([
      expect.objectContaining({ userId: null, ip: null, country: null, userAgent: null }),
    ]);
    expect(world.device.rows).toEqual([
      expect.objectContaining({ userId: null, email: null, activityCount: 1, timeZone: null }),
    ]);
  });

  it('still finds an anonymous session when it runs again after failing on the sessions', async () => {
    const world = setup({
      activities: [act('phone', 1, null, 'one'), act('phone', 2, 'a', 'two')],
      sessions: [sessionRow('phone', null, 'one'), sessionRow('phone', 'a', 'two')],
    });
    jest.spyOn(world.session, 'deleteMany').mockRejectedValueOnce(new Error('database'));
    await expect(world.service.forgetUser('a')).rejects.toThrow('database');
    await world.service.forgetUser('a');
    expect(world.session.rows).toEqual([]);
    expect(world.activity.rows).toEqual([]);
  });

  it('can run again after it already finished', async () => {
    const world = setup({ activities: [act('phone', 1, 'a')], devices: [deviceRow('phone', 'a')] });
    await world.service.forgetUser('a');
    await expect(world.service.forgetUser('a')).resolves.toBeUndefined();
    expect(world.activity.rows).toEqual([]);
    expect(world.device.rows).toEqual([]);
  });

  it('clears, in the daily run, what deleted accounts still have, going on past one that fails', async () => {
    const forgot: string[] = [];
    const service = new TrackerService(
      {
        deletedUsersWithRecords: jest.fn(async () => ['x', 'y']),
        clearAudienceBefore: jest.fn(async () => undefined),
        devicesWithRowsBefore: jest.fn(async () => []),
      } as unknown as TrackerRepository,
      { clearAudienceBefore: jest.fn(async () => undefined) } as unknown as DeviceSessionsRepository,
      {} as ActivityLogRepository
    );
    jest.spyOn(service, 'forgetUser').mockImplementation(async (id: string) => {
      forgot.push(id);
      if (id === 'x') {
        throw new Error('database');
      }
    });
    await expect(service.deleteExpired()).resolves.toEqual({ devices: 0, deleted: 0 });
    expect(forgot).toEqual(['x', 'y']);
  });
});

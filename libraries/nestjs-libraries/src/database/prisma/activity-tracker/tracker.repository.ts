// Activity tracker (api.activity-tracker): reads and writes the device, session and activity rows.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import {
  CleanActivity,
  CleanEnvelope,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.clean';
import {
  ActivityGroup,
  PersonReads,
  PersonStats,
  RECORDING_ACTIVITY,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person';

// One activity row to store: the cleaned activity with its device, its user and its session key.
export type NewTrackerActivity = Omit<CleanActivity, 'session'> & {
  deviceId: string;
  userId: string | null;
  sessionKey: string;
};

// One session rollup row as it is stored.
export type TrackerSessionRow = {
  key: string;
  deviceId: string;
  userId: string | null;
  session: string;
  startedAt: Date;
  endedAt: Date;
  entrySource: string | null;
  firstScreen: string | null;
  lastScreen: string | null;
  activityCount: number;
  errorCount: number;
  appBuild: number | null;
  ip: string | null;
  country: string | null;
  userAgent: string | null;
};

// The features left out of the top features: the screens and the app going to the background or coming back.
const HIDDEN_FEATURES = ['screen', 'app_foreground', 'app_background'];

// The audience columns of a session and of a device, emptied.
const NO_SESSION_AUDIENCE = { ip: null, country: null, userAgent: null };
const NO_DEVICE_AUDIENCE = {
  deviceType: null,
  screenWidth: null,
  screenHeight: null,
  densityDpi: null,
  timeZone: null,
};

// The rows that are not this user's: another account's, or nobody's.
const notOf = (userId: string) => [{ userId: null }, { userId: { not: userId } }];

// The columns of an activity row as the log reads it. The error stack and causes are left out: the detail call loads them.
const ACTIVITY_ROW_SELECT = {
  id: true,
  deviceId: true,
  userId: true,
  sessionKey: true,
  seq: true,
  kind: true,
  name: true,
  description: true,
  startedAt: true,
  endedAt: true,
  durationMs: true,
  tz: true,
  appBuild: true,
  screen: true,
  source: true,
  meta: true,
  errorType: true,
  errorMessage: true,
  errorThread: true,
  fatal: true,
  lastActivity: true,
  receivedAt: true,
} satisfies Prisma.TrackerActivitySelect;

// Reads and writes the tracker tables. Also answers the reads of the person rule (tracker.person.ts).
@Injectable()
export class TrackerRepository implements PersonReads {
  // Receives the Prisma repositories for the device, session and activity tables and for the user.
  constructor(
    private _device: PrismaRepository<'trackerDevice'>,
    private _session: PrismaRepository<'trackerSession'>,
    private _activity: PrismaRepository<'trackerActivity'>,
    private _user: PrismaRepository<'user'>
  ) {}

  // Stores the activity rows in one insert. An id that is already stored is skipped; returns how many were new.
  async insertActivities(rows: NewTrackerActivity[]) {
    const { count } = await this._activity.model.trackerActivity.createMany({
      data: rows.map((row) => ({
        ...row,
        meta: row.meta ?? Prisma.DbNull,
        errorCauses: row.errorCauses ?? Prisma.DbNull,
      })),
      skipDuplicates: true,
    });
    return count;
  }

  // Creates the device with its first counts, or refreshes its last-seen time and details and adds to its counts.
  async upsertDevice(
    deviceId: string,
    envelope: CleanEnvelope,
    now: Date,
    addActivities: number,
    addErrors: number
  ) {
    // A detail the batch did not send is undefined, so Prisma keeps the stored value on update.
    const details = {
      appVersion: envelope.appVersion ?? undefined,
      appBuild: envelope.appBuild ?? undefined,
      os: envelope.os ?? undefined,
      sdk: envelope.sdk ?? undefined,
      manufacturer: envelope.manufacturer ?? undefined,
      model: envelope.model ?? undefined,
      locale: envelope.locale ?? undefined,
      deviceType: envelope.deviceType ?? undefined,
      screenWidth: envelope.screenWidth ?? undefined,
      screenHeight: envelope.screenHeight ?? undefined,
      densityDpi: envelope.densityDpi ?? undefined,
      timeZone: envelope.timeZone ?? undefined,
    };
    await this._device.model.trackerDevice.upsert({
      where: { deviceId },
      create: {
        ...details,
        deviceId,
        firstSeenAt: now,
        lastSeenAt: now,
        activityCount: addActivities,
        errorCount: addErrors,
      },
      update: {
        ...details,
        lastSeenAt: now,
        activityCount: { increment: addActivities },
        errorCount: { increment: addErrors },
      },
    });
  }

  // The stored rollup of one session, or null when the session is new.
  async findSession(key: string) {
    return this._session.model.trackerSession.findUnique({ where: { key } });
  }

  // Creates or replaces the rollup of one session.
  async upsertSession(row: TrackerSessionRow) {
    const { key, ...data } = row;
    await this._session.model.trackerSession.upsert({
      where: { key },
      create: row,
      update: data,
    });
  }

  // Sets the user of a device and the email copied from that user.
  async linkDevice(deviceId: string, userId: string, email: string | null) {
    await this._device.model.trackerDevice.update({
      where: { deviceId },
      data: { userId, email },
    });
  }

  // Gives the user the device's activities and sessions that have no user yet; rows that have one stay as they are.
  async claimDevice(deviceId: string, userId: string) {
    await this._activity.model.trackerActivity.updateMany({
      where: { deviceId, userId: null },
      data: { userId },
    });
    await this._session.model.trackerSession.updateMany({
      where: { deviceId, userId: null },
      data: { userId },
    });
  }

  // The user with this id, or whose email is this (any case), unless the account is deleted; null when none.
  findUser(by: { id: string } | { email: string }) {
    return this._user.model.user.findFirst({
      where: {
        deletedAt: null,
        ...('id' in by
          ? { id: by.id }
          : { email: { equals: by.email, mode: 'insensitive' as const } }),
      },
      select: { id: true, email: true },
    });
  }

  // The activities this filter keeps (a person's rows, tracker.person.ts `personWhere`), oldest first or newest first,
  // at most `take` of them: the video timeline and the log of one person.
  async activitiesOf(params: {
    where: Prisma.TrackerActivityWhereInput;
    take: number;
    newestFirst?: boolean;
  }) {
    const order = params.newestFirst ? ('desc' as const) : ('asc' as const);
    return this._activity.model.trackerActivity.findMany({
      where: params.where,
      orderBy: [{ startedAt: order }, { seq: order }, { id: order }],
      take: params.take,
      select: ACTIVITY_ROW_SELECT,
    });
  }

  // The time zone (minutes east of UTC) of the newest activity this filter keeps; null when it keeps none.
  async newestTz(where: Prisma.TrackerActivityWhereInput) {
    const row = await this._activity.model.trackerActivity.findFirst({
      where,
      orderBy: [{ startedAt: 'desc' }, { seq: 'desc' }],
      select: { tz: true },
    });
    return row?.tz ?? null;
  }

  // The devices on which the user has at least one activity (a GROUP BY on the user's rows, not every row loaded).
  async deviceIdsOfUser(userId: string) {
    return this.deviceIdsOfUsers([userId]);
  }

  // The devices on which any of these users has at least one activity.
  async deviceIdsOfUsers(userIds: string[]) {
    if (!userIds.length) {
      return [];
    }
    const rows = await this._activity.model.trackerActivity.groupBy({
      by: ['deviceId'],
      where: { userId: { in: userIds } },
      _count: { _all: true },
    });
    return rows.map((row) => row.deviceId);
  }

  // The users with at least one activity on any of these devices.
  async usersOfDevices(deviceIds: string[]) {
    if (!deviceIds.length) {
      return [];
    }
    const rows = await this._activity.model.trackerActivity.groupBy({
      by: ['userId'],
      where: { deviceId: { in: deviceIds }, userId: { not: null } },
      _count: { _all: true },
    });
    return rows.map((row) => row.userId).filter((id): id is string => !!id);
  }

  // The person rule: the device's earliest anonymous activity from `since` to `until`, after `after` when given.
  async firstAnonymousActivity(params: {
    deviceId: string;
    since: Date;
    after: Date | null;
    until: Date;
  }) {
    return this._activity.model.trackerActivity.findFirst({
      where: {
        deviceId: params.deviceId,
        userId: null,
        startedAt: {
          gte: params.since,
          lte: params.until,
          ...(params.after ? { gt: params.after } : {}),
        },
      },
      orderBy: [{ startedAt: 'asc' }, { seq: 'asc' }],
      select: { startedAt: true },
    });
  }

  // The person rule: the device's earliest activity with a user that starts at or after `from`.
  async firstSignedActivity(params: { deviceId: string; from: Date }) {
    const row = await this._activity.model.trackerActivity.findFirst({
      where: {
        deviceId: params.deviceId,
        userId: { not: null },
        startedAt: { gte: params.from },
      },
      orderBy: [{ startedAt: 'asc' }, { seq: 'asc' }],
      select: { userId: true, startedAt: true },
    });
    return row?.userId ? { userId: row.userId, startedAt: row.startedAt } : null;
  }

  // The counts of the activities this filter keeps: all, errors, recordings saved, the first and the last start.
  async activityStats(where: Prisma.TrackerActivityWhereInput): Promise<PersonStats> {
    const [byKind, recordings] = await Promise.all([
      this._activity.model.trackerActivity.groupBy({
        by: ['kind'],
        where,
        _count: { _all: true },
        _min: { startedAt: true },
        _max: { startedAt: true },
      }),
      this._activity.model.trackerActivity.count({
        where: { AND: [where, { name: RECORDING_ACTIVITY }] },
      }),
    ]);
    const firsts = byKind.map((g) => g._min.startedAt).filter((d): d is Date => !!d);
    const lasts = byKind.map((g) => g._max.startedAt).filter((d): d is Date => !!d);
    return {
      activities: byKind.reduce((sum, g) => sum + g._count._all, 0),
      errors: byKind.find((g) => g.kind === 'error')?._count._all ?? 0,
      recordings,
      firstAt: firsts.length ? new Date(Math.min(...firsts.map((d) => d.getTime()))) : null,
      lastAt: lasts.length ? new Date(Math.max(...lasts.map((d) => d.getTime()))) : null,
    };
  }

  // The people list's aggregates: one row per (user, device) pair, the device's anonymous rows as user null, with the
  // counts of activities, errors and recordings and the first and last start. Three GROUP BY queries over the rows
  // `where` keeps (every row when absent); no row is loaded.
  async activityGroups(where?: Prisma.TrackerActivityWhereInput): Promise<ActivityGroup[]> {
    const base = where ?? {};
    const [all, errors, recordings] = await Promise.all([
      this._activity.model.trackerActivity.groupBy({
        by: ['userId', 'deviceId'],
        where: base,
        _count: { _all: true },
        _min: { startedAt: true },
        _max: { startedAt: true },
      }),
      this._activity.model.trackerActivity.groupBy({
        by: ['userId', 'deviceId'],
        where: { AND: [base, { kind: 'error' }] },
        _count: { _all: true },
      }),
      this._activity.model.trackerActivity.groupBy({
        by: ['userId', 'deviceId'],
        where: { AND: [base, { name: RECORDING_ACTIVITY }] },
        _count: { _all: true },
      }),
    ]);
    const key = (g: { userId: string | null; deviceId: string }) => `${g.userId ?? ''}|${g.deviceId}`;
    const errorsOf = new Map(errors.map((g) => [key(g), g._count._all]));
    const recordingsOf = new Map(recordings.map((g) => [key(g), g._count._all]));
    return all.map((g) => ({
      userId: g.userId,
      deviceId: g.deviceId,
      activities: g._count._all,
      errors: errorsOf.get(key(g)) ?? 0,
      recordings: recordingsOf.get(key(g)) ?? 0,
      firstAt: g._min.startedAt as Date,
      lastAt: g._max.startedAt as Date,
    }));
  }

  // The user with this id (deleted ones too: the server rows of their videos are kept), for the log of one person;
  // null when none.
  userById(id: string) {
    return this._user.model.user.findUnique({
      where: { id },
      select: { id: true, email: true },
    });
  }

  // The users with these ids and their emails.
  usersByIds(ids: string[]) {
    if (!ids.length) {
      return Promise.resolve([]);
    }
    return this._user.model.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, email: true },
    });
  }

  // The ids of up to 200 users whose id starts with `q` or whose email holds it (any case): the people search.
  async matchingUsers(q: string) {
    const rows = await this._user.model.user.findMany({
      where: {
        OR: [
          { id: { startsWith: q } },
          { email: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: { id: true },
      take: 200,
    });
    return rows.map((row) => row.id);
  }

  // The ids of up to 200 devices whose id starts with `q` or whose linked email holds it (any case): the people search.
  async matchingDevices(q: string) {
    const rows = await this._device.model.trackerDevice.findMany({
      where: {
        OR: [
          { deviceId: { startsWith: q } },
          { email: { contains: q, mode: 'insensitive' } },
        ],
      },
      select: { deviceId: true },
      take: 200,
    });
    return rows.map((row) => row.deviceId);
  }

  // What the people list shows of each of these devices: model, maker, app version and last seen.
  deviceDetails(deviceIds: string[]) {
    if (!deviceIds.length) {
      return Promise.resolve([]);
    }
    return this._device.model.trackerDevice.findMany({
      where: { deviceId: { in: deviceIds } },
      select: {
        deviceId: true,
        model: true,
        manufacturer: true,
        appVersion: true,
        lastSeenAt: true,
      },
    });
  }

  // How many devices the tracker has stored in all.
  async countDevices() {
    return this._device.model.trackerDevice.count();
  }

  // How many devices were last seen from `since` on.
  async countActiveDevices(since: Date) {
    return this._device.model.trackerDevice.count({
      where: { lastSeenAt: { gte: since } },
    });
  }

  // How many sessions started from `since` on.
  async countSessions(since: Date) {
    return this._session.model.trackerSession.count({
      where: { startedAt: { gte: since } },
    });
  }

  // How many activities of one kind ('activity' or 'error') started from `since` on.
  async countActivities(kind: 'activity' | 'error', since: Date) {
    return this._activity.model.trackerActivity.count({
      where: { kind, startedAt: { gte: since } },
    });
  }

  // The most used features from `since` on (name and description): the 100 with the most activities.
  async featureCounts(since: Date) {
    return this._activity.model.trackerActivity.groupBy({
      by: ['name', 'description'],
      where: this.featureWhere(since),
      _count: { _all: true },
      orderBy: { _count: { id: 'desc' } },
      take: 100,
    });
  }

  // One row per feature and device from `since` on, so the rows of one feature are the devices that used it.
  // Capped at 5000 rows, the most used first (Prisma needs an orderBy with take): past that, the device counts are approximate.
  async featureDevices(since: Date) {
    return this._activity.model.trackerActivity.groupBy({
      by: ['name', 'description', 'deviceId'],
      where: this.featureWhere(since),
      _count: { _all: true },
      orderBy: { _count: { id: 'desc' } },
      take: 5000,
    });
  }

  // The activities that count as features from `since` on: every kind of activity but the screen and app background/foreground ones.
  private featureWhere(since: Date) {
    return {
      kind: 'activity',
      startedAt: { gte: since },
      name: { notIn: HIDDEN_FEATURES },
    };
  }

  // The sessions from `since` on, counted by the screen they ended on. Sessions with no screen are left out: they have no drop-off point.
  async dropOffCounts(since: Date) {
    return this._session.model.trackerSession.groupBy({
      by: ['lastScreen'],
      where: { startedAt: { gte: since }, lastScreen: { not: null } },
      _count: { _all: true },
    });
  }

  // The sessions from `since` on, counted by how they started.
  async entrySourceCounts(since: Date) {
    return this._session.model.trackerSession.groupBy({
      by: ['entrySource'],
      where: { startedAt: { gte: since } },
      _count: { _all: true },
    });
  }

  // The error groups (type and screen) from `since` on: the 20 with the most errors, with the newest time of each.
  async errorGroups(since: Date) {
    return this._activity.model.trackerActivity.groupBy({
      by: ['errorType', 'screen'],
      where: { kind: 'error', startedAt: { gte: since } },
      _count: { _all: true },
      _max: { startedAt: true },
      orderBy: { _count: { id: 'desc' } },
      take: 20,
    });
  }

  // One row per error group and device from `since` on. Capped at 5000 rows, the most frequent first, like featureDevices.
  async errorDevices(since: Date) {
    return this._activity.model.trackerActivity.groupBy({
      by: ['errorType', 'screen', 'deviceId'],
      where: { kind: 'error', startedAt: { gte: since } },
      _count: { _all: true },
      orderBy: { _count: { id: 'desc' } },
      take: 5000,
    });
  }

  // The id of the newest error of one group from `since` on, which the replay opens at; null when there is none.
  async newestErrorId(
    since: Date,
    errorType: string | null,
    screen: string | null
  ) {
    const row = await this._activity.model.trackerActivity.findFirst({
      where: { kind: 'error', startedAt: { gte: since }, errorType, screen },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  // The devices, newest first. `q` matches the email (contains) or the start of the device id, `hasErrors` keeps the
  // devices with errors, and `cursor` keeps the ones last seen before it.
  async listDevices(params: {
    q?: string;
    hasErrors: boolean;
    cursor?: Date;
    take: number;
  }) {
    const where: Prisma.TrackerDeviceWhereInput = {
      ...(params.q
        ? {
            OR: [
              { email: { contains: params.q, mode: 'insensitive' } },
              { deviceId: { startsWith: params.q } },
            ],
          }
        : {}),
      ...(params.hasErrors ? { errorCount: { gt: 0 } } : {}),
      ...(params.cursor ? { lastSeenAt: { lt: params.cursor } } : {}),
    };
    return this._device.model.trackerDevice.findMany({
      where,
      orderBy: { lastSeenAt: 'desc' },
      take: params.take,
      select: {
        deviceId: true,
        email: true,
        userId: true,
        model: true,
        os: true,
        appVersion: true,
        firstSeenAt: true,
        lastSeenAt: true,
        activityCount: true,
        errorCount: true,
      },
    });
  }

  // The device with this id, or null.
  async findDevice(deviceId: string) {
    return this._device.model.trackerDevice.findUnique({
      where: { deviceId },
    });
  }

  // The activities of every device, or of one, newest first. `cursor` is the id of the last row of the page before;
  // with `inclusive` the page starts at that row instead of after it (to open the log at one activity).
  async listFeed(params: {
    deviceId?: string;
    cursor?: string;
    inclusive: boolean;
    take: number;
  }) {
    return this._activity.model.trackerActivity.findMany({
      where: params.deviceId ? { deviceId: params.deviceId } : {},
      orderBy: [{ startedAt: 'desc' }, { seq: 'desc' }, { id: 'desc' }],
      ...(params.cursor
        ? { cursor: { id: params.cursor }, skip: params.inclusive ? 0 : 1 }
        : {}),
      take: params.take,
      select: ACTIVITY_ROW_SELECT,
    });
  }

  // The email, model and OS of each of these devices, for the user line of the log.
  async devicesByIds(deviceIds: string[]) {
    return this._device.model.trackerDevice.findMany({
      where: { deviceId: { in: deviceIds } },
      select: { deviceId: true, email: true, model: true, os: true },
    });
  }

  // One activity with every column, by its id; null when there is none.
  async findActivity(id: string) {
    return this._activity.model.trackerActivity.findUnique({ where: { id } });
  }

  // The ids of up to `take` devices that have an activity started before `cutoff`, in deviceId order; `after` starts the page after that id.
  async devicesWithRowsBefore(params: {
    cutoff: Date;
    after?: string;
    take: number;
  }) {
    const rows = await this._activity.model.trackerActivity.findMany({
      where: {
        startedAt: { lt: params.cutoff },
        ...(params.after ? { deviceId: { gt: params.after } } : {}),
      },
      distinct: ['deviceId'],
      orderBy: { deviceId: 'asc' },
      select: { deviceId: true },
      take: params.take,
    });
    return rows.map((row) => row.deviceId);
  }

  // The start time of the n-th newest activity of one device; null when the device has fewer than n activities.
  async nthNewestStartedAt(deviceId: string, n: number) {
    const row = await this._activity.model.trackerActivity.findFirst({
      where: { deviceId },
      orderBy: [{ startedAt: 'desc' }, { seq: 'desc' }],
      skip: n - 1,
      select: { startedAt: true },
    });
    return row?.startedAt ?? null;
  }

  // Deletes one device's activities that started before `before`; answers how many went.
  async deleteActivitiesBefore(deviceId: string, before: Date) {
    const { count } = await this._activity.model.trackerActivity.deleteMany({
      where: { deviceId, startedAt: { lt: before } },
    });
    return count;
  }

  // The keys of one device's sessions that ended before `before`.
  async sessionKeysEndedBefore(deviceId: string, before: Date) {
    const rows = await this._session.model.trackerSession.findMany({
      where: { deviceId, endedAt: { lt: before } },
      select: { key: true },
    });
    return rows.map((row) => row.key);
  }

  // The keys, out of `keys`, of the sessions that still have at least one activity.
  async sessionKeysWithActivities(keys: string[]) {
    const rows = await this._activity.model.trackerActivity.findMany({
      where: { sessionKey: { in: keys } },
      distinct: ['sessionKey'],
      select: { sessionKey: true },
    });
    return rows.map((row) => row.sessionKey);
  }

  // Deletes the sessions with these keys.
  async deleteSessions(keys: string[]) {
    await this._session.model.trackerSession.deleteMany({
      where: { key: { in: keys } },
    });
  }

  // Empties the audience info of the sessions started before `before` and of the devices that have not uploaded since.
  async clearAudienceBefore(before: Date) {
    await this._session.model.trackerSession.updateMany({
      where: {
        startedAt: { lt: before },
        OR: [{ ip: { not: null } }, { userAgent: { not: null } }],
      },
      data: NO_SESSION_AUDIENCE,
    });
    await this._device.model.trackerDevice.updateMany({
      where: {
        lastSeenAt: { lt: before },
        OR: [
          { deviceType: { not: null } },
          { screenWidth: { not: null } },
          { screenHeight: { not: null } },
          { densityDpi: { not: null } },
          { timeZone: { not: null } },
        ],
      },
      data: NO_DEVICE_AUDIENCE,
    });
  }

  // The devices whose record or one of whose sessions names the user.
  async deviceIdsNaming(userId: string) {
    const [devices, sessions] = await Promise.all([
      this._device.model.trackerDevice.findMany({
        where: { userId },
        select: { deviceId: true },
      }),
      this._session.model.trackerSession.findMany({
        where: { userId },
        distinct: ['deviceId'],
        select: { deviceId: true },
      }),
    ]);
    return [...devices, ...sessions].map((row) => row.deviceId);
  }

  // The keys of the user's sessions.
  async sessionKeysOfUser(userId: string) {
    const rows = await this._session.model.trackerSession.findMany({
      where: { userId },
      select: { key: true },
    });
    return rows.map((row) => row.key);
  }

  // The session keys of the activities this filter keeps.
  async sessionKeysOf(where: Prisma.TrackerActivityWhereInput) {
    const rows = await this._activity.model.trackerActivity.findMany({
      where,
      distinct: ['sessionKey'],
      select: { sessionKey: true },
    });
    return rows.map((row) => row.sessionKey);
  }

  // The keys, out of `keys`, of the sessions that hold an activity that is not this user's: not under their id and not
  // among the anonymous rows that are theirs.
  async sessionKeysSharedWith(
    keys: string[],
    userId: string,
    anonymous: Prisma.TrackerActivityWhereInput
  ) {
    const rows = await this._activity.model.trackerActivity.findMany({
      where: { sessionKey: { in: keys }, OR: notOf(userId), NOT: anonymous },
      distinct: ['sessionKey'],
      select: { sessionKey: true },
    });
    return rows.map((row) => row.sessionKey);
  }

  // Takes the user off these sessions and empties their audience info; sessions of another user stay as they are.
  async releaseSessions(keys: string[], userId: string) {
    await this._session.model.trackerSession.updateMany({
      where: { key: { in: keys }, userId },
      data: { userId: null, ...NO_SESSION_AUDIENCE },
    });
  }

  // Deletes the activities this filter keeps.
  async deleteActivities(where: Prisma.TrackerActivityWhereInput) {
    await this._activity.model.trackerActivity.deleteMany({ where });
  }

  // How many activities and errors of a device are not this user's.
  async countOthersOnDevice(deviceId: string, userId: string) {
    const where = { deviceId, OR: notOf(userId) };
    const [activities, errors] = await Promise.all([
      this._activity.model.trackerActivity.count({ where }),
      this._activity.model.trackerActivity.count({
        where: { ...where, kind: 'error' },
      }),
    ]);
    return { activities, errors };
  }

  // Deletes the record of one device.
  async deleteDevice(deviceId: string) {
    await this._device.model.trackerDevice.deleteMany({ where: { deviceId } });
  }

  // Replaces the stored counts of one device.
  async setDeviceCounts(
    deviceId: string,
    counts: { activities: number; errors: number }
  ) {
    await this._device.model.trackerDevice.updateMany({
      where: { deviceId },
      data: { activityCount: counts.activities, errorCount: counts.errors },
    });
  }

  // Takes the user, their email and the audience info off a device record that names them.
  async unlinkDevice(deviceId: string, userId: string) {
    await this._device.model.trackerDevice.updateMany({
      where: { deviceId, userId },
      data: { userId: null, email: null, ...NO_DEVICE_AUDIENCE },
    });
  }

  // The ids of up to `take` deleted accounts that still have activities, activity batches or a device record.
  async deletedUsersWithRecords(take: number) {
    const rows = await this._user.model.user.findMany({
      where: {
        deletedAt: { not: null },
        OR: [
          { trackerActivities: { some: {} } },
          { trackerDevices: { some: {} } },
          { activityLogs: { some: {} } },
        ],
      },
      select: { id: true },
      take,
    });
    return rows.map((row) => row.id);
  }
}

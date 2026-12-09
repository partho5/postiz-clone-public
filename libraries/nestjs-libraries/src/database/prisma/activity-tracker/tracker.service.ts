// Activity tracker (api.activity-tracker): checks an uploaded batch activity by activity, stores what is valid, deletes the rows and empties the audience info past retention, and deletes the rows of a deleted account.
import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TrackerBatchDto } from '@gitroom/nestjs-libraries/dtos/activity-tracker/tracker.batch.dto';
import {
  CleanActivity,
  cleanActivity,
  cleanEnvelope,
  cut,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.clean';
import {
  TRACKER_AUDIENCE_RETENTION_DAYS,
  TRACKER_KEEP_LAST_ROWS,
  TRACKER_LIMITS,
  TRACKER_RETENTION_DAYS,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.config';
import { TrackerRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.repository';
import { DeviceSessionsRepository } from '@gitroom/nestjs-libraries/database/prisma/device-sessions/device.sessions.repository';
import { ActivityLogRepository } from '@gitroom/nestjs-libraries/database/prisma/activity-log/activity.log.repository';
import {
  personFilter,
  personWhere,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person';
import { countryOfIp } from '@gitroom/nestjs-libraries/user/ip.country';

// Who sent an upload, as the request tells it.
export type TrackerCaller = { ip?: string; userAgent?: string };

// The key of a session in the database: its device and the session id the app made.
const sessionKeyOf = (deviceId: string, session: string) =>
  `${deviceId}:${session}`;

// Whether an activity was cleaned to a row, as opposed to dropped.
const isClean = (a: CleanActivity | null): a is CleanActivity => a !== null;

const DAY_MS = 24 * 60 * 60 * 1000;
// Devices per page of the retention run. A device with 300 rows or fewer keeps them all, so it matches every run;
// the page cap bounds one run's time and database load, and a run that reaches it starts over from the first device.
const DEVICE_PAGE = 500;
const MAX_DEVICE_PAGES = 20;
const MAX_DAYS = 90;
const DEFAULT_DAYS = 7;
const MAX_LIMIT = 100;
const DEFAULT_DEVICE_LIMIT = 50;
const DEFAULT_FEED_LIMIT = 100;
const TOP_FEATURES = 30;
const DROP_OFF = 15;
// The range that holds every stored activity, for account deletion.
const EVER_FROM = new Date(0);
const EVER_TO = new Date('9999-01-01T00:00:00Z');
// Deleted accounts with records left that one retention run clears.
const DELETED_ACCOUNTS_PAGE = 100;

// The whole number in a query string, or `fallback` when it is missing or not a number.
const wholeOr = (raw: string | undefined, fallback: number) => {
  const n =
    raw === undefined || raw.trim() === '' ? NaN : Math.trunc(Number(raw));
  return Number.isFinite(n) ? n : fallback;
};

// The period of the overview in days: 1 to 90, 7 when the query string is not a number.
const clampDays = (raw?: string) =>
  Math.min(MAX_DAYS, Math.max(1, wholeOr(raw, DEFAULT_DAYS)));

// A page size from a query string: 1 to 100, `fallback` when the query string is not a number.
const clampLimit = (raw: string | undefined, fallback: number) =>
  Math.min(MAX_LIMIT, Math.max(1, wholeOr(raw, fallback)));

// A cursor from a query string as a date, or undefined when it is missing or is not a date.
const cursorOf = (raw?: string) => {
  if (!raw) {
    return undefined;
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

// The key of a group made of these parts, so the groups of two queries can be matched.
const keyOf = (...parts: unknown[]) => JSON.stringify(parts);

// How many rows each key has. Each row of a groupBy by device is one device, so this counts the devices of each key.
const devicesPerKey = <T>(rows: T[], keyOfRow: (row: T) => string) => {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyOfRow(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
};

// Receives the repository that stores devices, sessions and activities, the one of the sign-in sessions and the one
// of the activity batches (api.activity-log).
@Injectable()
export class TrackerService {
  private readonly _logger = new Logger(TrackerService.name);

  constructor(
    private _tracker: TrackerRepository,
    private _deviceSessions: DeviceSessionsRepository,
    private _activityLog: ActivityLogRepository
  ) {}

  // Stores a batch: its valid activities, the device and session rollups, the caller's address, country and agent on
  // each session it touches, and the device's user when the token gave one. A token of a deleted account stores
  // nothing: the answer is a success, so the phone drops the batch instead of sending it again without a token.
  async store(
    body: TrackerBatchDto,
    userId?: string,
    caller: TrackerCaller = {}
  ) {
    const now = Date.now();
    const ok = body.activities
      .map((raw) => cleanActivity(raw, now))
      .filter(isClean);
    if (!ok.length) {
      throw new HttpException({ msg: 'No valid activities' }, 400);
    }
    const account = userId ? await this._tracker.findUser({ id: userId }) : null;
    if (userId && !account) {
      return { accepted: 0, duplicates: 0, dropped: body.activities.length };
    }
    const { deviceId } = body;
    const rows = ok.map(({ session, ...activity }) => ({
      ...activity,
      deviceId,
      userId: userId ?? null,
      sessionKey: sessionKeyOf(deviceId, session),
    }));
    const accepted = await this._tracker.insertActivities(rows);
    // createMany does not say which rows it skipped, and a retried batch is skipped in full. So the rollups add
    // the share of the valid rows that were new: nothing for a full retry, all of them for a first upload.
    const share = (n: number) => Math.round((n * accepted) / ok.length);
    const errors = ok.filter((a) => a.kind === 'error').length;
    await this._tracker.upsertDevice(
      deviceId,
      cleanEnvelope(body.app, body.device),
      new Date(now),
      share(ok.length),
      share(errors)
    );
    const bySession = new Map<string, CleanActivity[]>();
    for (const activity of ok) {
      const list = bySession.get(activity.session) ?? [];
      list.push(activity);
      bySession.set(activity.session, list);
    }
    const audience = {
      ip: caller.ip || null,
      country: countryOfIp(caller.ip),
      userAgent: cut(caller.userAgent, TRACKER_LIMITS.userAgent),
    };
    for (const [session, activities] of bySession) {
      await this.mergeSession(
        deviceId,
        session,
        activities,
        userId,
        share,
        audience
      );
    }
    if (userId) {
      await this._tracker.linkDevice(deviceId, userId, account?.email ?? null);
      await this._tracker.claimDevice(deviceId, userId);
    }
    return {
      accepted,
      duplicates: ok.length - accepted,
      dropped: body.activities.length - ok.length,
    };
  }

  // Adds one batch's activities of a session to the session's stored rollup: its time span, first and last screen, entry source and counts.
  // The address, country and agent stay those of the session's first upload.
  private async mergeSession(
    deviceId: string,
    session: string,
    activities: CleanActivity[],
    userId: string | undefined,
    share: (n: number) => number,
    audience: {
      ip: string | null;
      country: string | null;
      userAgent: string | null;
    }
  ) {
    const bySeq = [...activities].sort((a, b) => a.seq - b.seq);
    const withScreen = bySeq.filter((a) => a.screen !== null);
    const withBuild = bySeq.filter((a) => a.appBuild !== null);
    const entry = bySeq.find(
      (a) => a.name === 'app_open' || a.name === 'app_foreground'
    );
    const startedAt = new Date(
      Math.min(...activities.map((a) => a.startedAt.getTime()))
    );
    const endedAt = new Date(
      Math.max(...activities.map((a) => (a.endedAt ?? a.startedAt).getTime()))
    );
    const existing = await this._tracker.findSession(
      sessionKeyOf(deviceId, session)
    );
    // The schema keeps no last seq, so the last screen moves only when this batch ends at or after the stored end.
    const isLater =
      !existing || endedAt.getTime() >= existing.endedAt.getTime();
    await this._tracker.upsertSession({
      key: sessionKeyOf(deviceId, session),
      deviceId,
      userId: existing?.userId ?? userId ?? null,
      session,
      startedAt:
        existing && existing.startedAt.getTime() < startedAt.getTime()
          ? existing.startedAt
          : startedAt,
      endedAt:
        existing && existing.endedAt.getTime() > endedAt.getTime()
          ? existing.endedAt
          : endedAt,
      entrySource: existing?.entrySource ?? entry?.source ?? null,
      firstScreen: existing?.firstScreen ?? withScreen[0]?.screen ?? null,
      lastScreen:
        (isLater ? withScreen[withScreen.length - 1]?.screen : undefined) ??
        existing?.lastScreen ??
        null,
      activityCount:
        (existing?.activityCount ?? 0) + share(activities.length),
      errorCount:
        (existing?.errorCount ?? 0) +
        share(activities.filter((a) => a.kind === 'error').length),
      appBuild:
        withBuild[withBuild.length - 1]?.appBuild ?? existing?.appBuild ?? null,
      ip: existing?.ip ?? audience.ip,
      // the country goes with the address it was looked up from
      country: existing?.ip ? existing.country : audience.country,
      userAgent: existing?.userAgent ?? audience.userAgent,
    });
  }

  // The super admin's overview of the last `days` days: the totals, the top features, where sessions end, how they start and the top errors.
  async overview(days?: string) {
    const since = new Date(Date.now() - clampDays(days) * DAY_MS);
    const [
      devices,
      activeDevices,
      sessions,
      activities,
      errors,
      topFeatures,
      dropOff,
      entrySources,
      topErrors,
    ] = await Promise.all([
      this._tracker.countDevices(),
      this._tracker.countActiveDevices(since),
      this._tracker.countSessions(since),
      this._tracker.countActivities('activity', since),
      this._tracker.countActivities('error', since),
      this.topFeatures(since),
      this.dropOff(since),
      this.entrySources(since),
      this.topErrors(since),
    ]);
    return {
      since: since.toISOString(),
      devices,
      activeDevices,
      sessions,
      activities,
      errors,
      topFeatures,
      dropOff,
      entrySources,
      topErrors,
    };
  }

  // The features ranked by how many devices used them, then by how many times. The candidates are the 100 most used.
  private async topFeatures(since: Date) {
    const [counts, devices] = await Promise.all([
      this._tracker.featureCounts(since),
      this._tracker.featureDevices(since),
    ]);
    const devicesOf = devicesPerKey(devices, (row) =>
      keyOf(row.name, row.description)
    );
    return counts
      .map((row) => ({
        name: row.name,
        description: row.description,
        devices: devicesOf.get(keyOf(row.name, row.description)) ?? 0,
        count: row._count._all,
      }))
      .sort((a, b) => b.devices - a.devices || b.count - a.count)
      .slice(0, TOP_FEATURES);
  }

  // The screens where sessions ended, most sessions first.
  private async dropOff(since: Date) {
    const rows = await this._tracker.dropOffCounts(since);
    return rows
      .map((row) => ({ screen: row.lastScreen, sessions: row._count._all }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, DROP_OFF);
  }

  // How the sessions started (the source of their first app open or foreground), most sessions first.
  private async entrySources(since: Date) {
    const rows = await this._tracker.entrySourceCounts(since);
    return rows
      .map((row) => ({ source: row.entrySource, sessions: row._count._all }))
      .sort((a, b) => b.sessions - a.sessions);
  }

  // The error groups with how many devices hit each, when each last happened, and the id of its newest error to open the replay at.
  private async topErrors(since: Date) {
    const [groups, devices] = await Promise.all([
      this._tracker.errorGroups(since),
      this._tracker.errorDevices(since),
    ]);
    const devicesOf = devicesPerKey(devices, (row) =>
      keyOf(row.errorType, row.screen)
    );
    return Promise.all(
      groups.map(async (group) => ({
        errorType: group.errorType,
        screen: group.screen,
        count: group._count._all,
        devices: devicesOf.get(keyOf(group.errorType, group.screen)) ?? 0,
        lastAt: group._max.startedAt,
        sampleId: await this._tracker.newestErrorId(
          since,
          group.errorType,
          group.screen
        ),
      }))
    );
  }

  // One page of the devices, newest first, filtered by `q` (email or device id start) and `hasErrors`. `cursor` is the lastSeenAt to continue from.
  async devices(query: {
    q?: string;
    hasErrors?: string;
    cursor?: string;
    limit?: string;
  }) {
    const limit = clampLimit(query.limit, DEFAULT_DEVICE_LIMIT);
    const page = await this._tracker.listDevices({
      q: query.q?.trim() || undefined,
      hasErrors: query.hasErrors === 'true',
      cursor: cursorOf(query.cursor),
      take: limit + 1,
    });
    const items = page.slice(0, limit);
    return {
      items,
      nextCursor:
        page.length > limit
          ? items[items.length - 1].lastSeenAt.toISOString()
          : null,
    };
  }

  // One page of the activity log, newest first: every device's activities, or one device's when `deviceId` is given.
  // `cursor` is the id of the last row of the page before; `at` starts the page at that activity (unknown, or another
  // device's: 404). Each page carries the email, model and OS of its devices, and the device itself when `deviceId` is given (unknown device: 404).
  async feed(query: {
    deviceId?: string;
    cursor?: string;
    at?: string;
    limit?: string;
  }) {
    const device = query.deviceId
      ? await this._tracker.findDevice(query.deviceId)
      : null;
    if (query.deviceId && !device) {
      throw new HttpException({ msg: 'Device not found' }, 404);
    }
    // The log opens at `at` only when that activity exists (and is the device's, on a device's log).
    const opensAt = !query.cursor && !!query.at;
    if (opensAt) {
      const row = await this._tracker.findActivity(query.at as string);
      if (!row || (query.deviceId && row.deviceId !== query.deviceId)) {
        throw new HttpException({ msg: 'Activity not found' }, 404);
      }
    }
    const limit = clampLimit(query.limit, DEFAULT_FEED_LIMIT);
    const page = await this._tracker.listFeed({
      deviceId: query.deviceId,
      cursor: query.cursor || query.at || undefined,
      inclusive: opensAt,
      take: limit + 1,
    });
    const items = page.slice(0, limit);
    const devices = await this._tracker.devicesByIds([
      ...new Set(items.map((row) => row.deviceId)),
    ]);
    return {
      device,
      items,
      devices,
      nextCursor: page.length > limit ? items[items.length - 1].id : null,
    };
  }

  // One activity with every column, for the error detail panel. Unknown id: 404.
  async activity(id: string) {
    const row = await this._tracker.findActivity(id);
    if (!row) {
      throw new HttpException({ msg: 'Activity not found' }, 404);
    }
    return row;
  }

  // The daily retention run: first deletes what is left of deleted accounts, then empties the audience info older than
  // TRACKER_AUDIENCE_RETENTION_DAYS, then deletes the rows older than TRACKER_RETENTION_DAYS for every device with old
  // rows, keeping each device's newest rows.
  // Pages through the devices by deviceId, DEVICE_PAGE at a time, up to MAX_DEVICE_PAGES pages. Answers how many devices were handled and how many activity rows went.
  async deleteExpired(now: Date = new Date()) {
    await this.forgetDeletedAccounts();
    await this.clearExpiredAudience(now);
    const cutoff = new Date(now.getTime() - TRACKER_RETENTION_DAYS * DAY_MS);
    let devices = 0;
    let deleted = 0;
    let after: string | undefined;
    for (let page = 0; page < MAX_DEVICE_PAGES; page++) {
      const deviceIds = await this._tracker.devicesWithRowsBefore({
        cutoff,
        after,
        take: DEVICE_PAGE,
      });
      for (const deviceId of deviceIds) {
        deleted += await this.deleteDeviceExpired(deviceId, cutoff);
      }
      devices += deviceIds.length;
      if (deviceIds.length < DEVICE_PAGE) {
        break;
      }
      after = deviceIds[deviceIds.length - 1];
    }
    return { devices, deleted };
  }

  // Account deletion: deletes the user's activities (and the anonymous ones the person rule gives them,
  // tracker.person.ts), their sessions, device records and activity batches, and empties the audience info of their
  // sign-in sessions. Activities of another account on the same phone are kept. Safe to run again after a failure: each
  // activity is deleted only after what is found through it (the anonymous ones after their sessions, the user's own
  // last).
  async forgetUser(userId: string) {
    const filter = await personFilter(
      { kind: 'user', id: userId },
      EVER_FROM,
      EVER_TO,
      this._tracker,
      Number.MAX_SAFE_INTEGER
    );
    // the anonymous stretches only: without the user id the filter leaves the user's own rows out
    const anonymous = personWhere(
      { ...filter, userId: null },
      EVER_FROM,
      EVER_TO
    );
    const deviceIds = new Set([
      ...(await this._tracker.deviceIdsOfUser(userId)),
      ...(await this._tracker.deviceIdsNaming(userId)),
    ]);
    const sessionKeys = new Set([
      ...(await this._tracker.sessionKeysOfUser(userId)),
      ...(await this._tracker.sessionKeysOf(anonymous)),
    ]);
    await this.forgetSessions([...sessionKeys], userId, anonymous);
    await this._tracker.deleteActivities(anonymous);
    for (const deviceId of deviceIds) {
      await this.forgetDevice(deviceId, userId);
    }
    await this._activityLog.deleteOfUser(userId);
    await this._deviceSessions.clearAudienceOfUser(userId);
    await this._tracker.deleteActivities({ userId });
  }

  // Deletes these sessions of a deleted account. A session that also holds activities of someone else is kept, without
  // the user and the audience info.
  private async forgetSessions(
    keys: string[],
    userId: string,
    anonymous: Prisma.TrackerActivityWhereInput
  ) {
    if (!keys.length) {
      return;
    }
    const shared = await this._tracker.sessionKeysSharedWith(
      keys,
      userId,
      anonymous
    );
    const alone = keys.filter((key) => !shared.includes(key));
    if (alone.length) {
      await this._tracker.deleteSessions(alone);
    }
    if (shared.length) {
      await this._tracker.releaseSessions(shared, userId);
    }
  }

  // Deletes the record of a deleted account's device when nothing on it is anyone else's. Else the record stays, with
  // the counts of what is left and without the deleted user.
  private async forgetDevice(deviceId: string, userId: string) {
    const device = await this._tracker.findDevice(deviceId);
    if (!device) {
      return;
    }
    const others = await this._tracker.countOthersOnDevice(deviceId, userId);
    const anotherAccounts = !!device.userId && device.userId !== userId;
    if (!others.activities && !anotherAccounts) {
      await this._tracker.deleteDevice(deviceId);
      return;
    }
    await this._tracker.setDeviceCounts(deviceId, others);
    await this._tracker.unlinkDevice(deviceId, userId);
  }

  // Deletes what deleted accounts still have: a deletion that failed half way, an upload that was being stored while
  // the account was deleted, and accounts deleted before their records were. One account's failure does not stop the
  // others; it is tried again on the next run.
  private async forgetDeletedAccounts() {
    const userIds = await this._tracker.deletedUsersWithRecords(
      DELETED_ACCOUNTS_PAGE
    );
    for (const userId of userIds) {
      try {
        await this.forgetUser(userId);
      } catch (err) {
        this._logger.error(
          `Could not delete the activity records of deleted account ${userId}`,
          err
        );
      }
    }
  }

  // Empties the audience info past its retention, on the tracker's rows and on the sign-in sessions.
  private async clearExpiredAudience(now: Date) {
    const before = new Date(
      now.getTime() - TRACKER_AUDIENCE_RETENTION_DAYS * DAY_MS
    );
    await this._tracker.clearAudienceBefore(before);
    await this._deviceSessions.clearAudienceBefore(before);
  }

  // Deletes one device's old activities, but never its newest TRACKER_KEEP_LAST_ROWS, then its sessions left with no activities.
  // Answers how many activities went; a device with that many rows or fewer keeps all of them.
  private async deleteDeviceExpired(deviceId: string, cutoff: Date) {
    const keepFrom = await this._tracker.nthNewestStartedAt(
      deviceId,
      TRACKER_KEEP_LAST_ROWS
    );
    if (keepFrom === null) {
      return 0;
    }
    const before = new Date(Math.min(cutoff.getTime(), keepFrom.getTime()));
    const deleted = await this._tracker.deleteActivitiesBefore(
      deviceId,
      before
    );
    await this.deleteOrphanSessions(deviceId, cutoff);
    return deleted;
  }

  // Deletes the device's sessions that ended before the cutoff and have no activities left.
  private async deleteOrphanSessions(deviceId: string, cutoff: Date) {
    const keys = await this._tracker.sessionKeysEndedBefore(deviceId, cutoff);
    if (!keys.length) {
      return;
    }
    const used = new Set(await this._tracker.sessionKeysWithActivities(keys));
    const orphans = keys.filter((key) => !used.has(key));
    if (orphans.length) {
      await this._tracker.deleteSessions(orphans);
    }
  }
}

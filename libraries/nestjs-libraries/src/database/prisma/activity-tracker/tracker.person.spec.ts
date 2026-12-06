// Activity tracker (api.activity-tracker): the person rule of the log per person (TSD-09): who a phone activity belongs
// to (a signed-in user, or an anonymous phone), the anonymous stretches read stretch by stretch, the Prisma filter of a
// person's rows, the people list's drafts and its cursor. Pure functions and hand-made reads, no database.
import {
  ActivityGroup,
  PersonReads,
  PersonRow,
  anonymousRuns,
  decodePeopleCursor,
  encodePeopleCursor,
  peopleBefore,
  personDrafts,
  personFilter,
  personWhere,
  personsOfDeviceRows,
} from '@gitroom/nestjs-libraries/database/prisma/activity-tracker/tracker.person';

const T0 = new Date('2026-12-04T03:00:00Z').getTime();
const at = (seconds: number) => new Date(T0 + seconds * 1000);

// An activity row of one device: its user (null when anonymous) and its start.
const row = (seconds: number, userId: string | null): PersonRow => ({ userId, startedAt: at(seconds), seq: seconds });
const user = (id: string) => ({ kind: 'user' as const, id });
const device = (id: string) => ({ kind: 'device' as const, id });

// The reads of the rule answered from rows kept by device, as the repository's queries would answer them.
function fakeReads(byDevice: Record<string, PersonRow[]>, userDevices: Record<string, string[]> = {}): PersonReads & {
  firstAnonymousActivity: jest.Mock;
  firstSignedActivity: jest.Mock;
} {
  const sorted = (deviceId: string) =>
    [...(byDevice[deviceId] ?? [])].sort(
      (a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.seq - b.seq
    );
  return {
    deviceIdsOfUser: jest.fn(async (userId: string) => userDevices[userId] ?? []),
    firstAnonymousActivity: jest.fn(
      async (p: { deviceId: string; since: Date; after: Date | null; until: Date }) => {
        const found = sorted(p.deviceId).find(
          (r) =>
            r.userId === null &&
            r.startedAt >= p.since &&
            r.startedAt <= p.until &&
            (!p.after || r.startedAt > p.after)
        );
        return found ? { startedAt: found.startedAt } : null;
      }
    ),
    firstSignedActivity: jest.fn(async (p: { deviceId: string; from: Date }) => {
      const found = sorted(p.deviceId).find((r) => r.userId !== null && r.startedAt >= p.from);
      return found ? { userId: found.userId as string, startedAt: found.startedAt } : null;
    }),
  };
}

// A phone used by user A, then by user B: anonymous onboarding, A signs in, signs out, B signs in, signs out.
const TWO_ACCOUNTS = [
  row(0, null),
  row(10, 'user-a'),
  row(12, 'user-a'),
  row(15, null),
  row(30, 'user-b'),
  row(40, null),
  row(45, null),
];

describe('api.activity-tracker: the person rule (TSD-09)', () => {
  describe('personsOfDeviceRows', () => {
    it('gives a signed-in row to its user and joins the anonymous rows before a sign-in to that user', () => {
      expect(
        personsOfDeviceRows('device-1', [row(0, null), row(5, null), row(10, 'user-a'), row(20, 'user-a')])
      ).toEqual([user('user-a'), user('user-a'), user('user-a'), user('user-a')]);
    });

    it('joins an anonymous row at the very time of a sign-in to that user', () => {
      expect(personsOfDeviceRows('device-1', [row(10, null), row(10, 'user-a')])).toEqual([
        user('user-a'),
        user('user-a'),
      ]);
    });

    it('gives the rows of a phone nobody signed in on to the device, an anonymous person', () => {
      expect(personsOfDeviceRows('device-9', [row(0, null), row(3, null)])).toEqual([
        device('device-9'),
        device('device-9'),
      ]);
    });

    it('splits a phone used by two accounts by time: before A -> A, between A and B -> B, after B -> the device', () => {
      expect(personsOfDeviceRows('device-1', TWO_ACCOUNTS)).toEqual([
        user('user-a'),
        user('user-a'),
        user('user-a'),
        user('user-b'),
        user('user-b'),
        device('device-1'),
        device('device-1'),
      ]);
    });

    it('answers in the order the rows were given, whatever order that is', () => {
      const shuffled = [TWO_ACCOUNTS[6], TWO_ACCOUNTS[3], TWO_ACCOUNTS[0], TWO_ACCOUNTS[4], TWO_ACCOUNTS[1]];
      expect(personsOfDeviceRows('device-1', shuffled)).toEqual([
        device('device-1'),
        user('user-b'),
        user('user-a'),
        user('user-b'),
        user('user-a'),
      ]);
    });
  });

  describe('anonymousRuns', () => {
    const since = at(-100);
    const until = at(100);

    it('follows a two-account phone stretch by stretch, each stretch with its person', async () => {
      const reads = fakeReads({ 'device-1': TWO_ACCOUNTS });
      expect(await anonymousRuns('device-1', since, until, reads)).toEqual({
        runs: [
          { deviceId: 'device-1', from: at(0), to: at(10), person: user('user-a') },
          { deviceId: 'device-1', from: at(15), to: at(30), person: user('user-b') },
          { deviceId: 'device-1', from: at(40), to: until, person: device('device-1') },
        ],
        truncated: false,
      });
      // the second and third stretches are read after the sign-in that closed the one before
      expect(reads.firstAnonymousActivity.mock.calls.map(([p]) => p.after)).toEqual([null, at(10), at(30)]);
    });

    it('ends a stretch at the end of the range when its sign-in comes later', async () => {
      const reads = fakeReads({ 'device-1': TWO_ACCOUNTS });
      expect((await anonymousRuns('device-1', since, at(20), reads)).runs).toEqual([
        { deviceId: 'device-1', from: at(0), to: at(10), person: user('user-a') },
        { deviceId: 'device-1', from: at(15), to: at(20), person: user('user-b') },
      ]);
    });

    it('answers no stretch for a phone with no anonymous row', async () => {
      const reads = fakeReads({ 'device-1': [row(0, 'user-a')] });
      expect(await anonymousRuns('device-1', since, until, reads)).toEqual({ runs: [], truncated: false });
      expect(reads.firstSignedActivity).not.toHaveBeenCalled();
    });

    it('stops at maxRuns stretches and says it was cut', async () => {
      const reads = fakeReads({ 'device-1': TWO_ACCOUNTS });
      expect(await anonymousRuns('device-1', since, until, reads, 1)).toEqual({
        runs: [{ deviceId: 'device-1', from: at(0), to: at(10), person: user('user-a') }],
        truncated: true,
      });
      // exactly as many stretches as the limit, the last one ending the phone's story, is not cut
      expect((await anonymousRuns('device-1', since, until, reads, 3)).truncated).toBe(false);
    });
  });

  describe('personFilter and personWhere', () => {
    const since = at(-100);
    const until = at(100);

    it("keeps a user's own rows and only the anonymous stretches the rule gives them, on each of their phones", async () => {
      const reads = fakeReads(
        { 'device-1': TWO_ACCOUNTS, 'device-2': [row(50, null), row(60, 'user-a')] },
        { 'user-a': ['device-1', 'device-2'] }
      );
      expect(await personFilter(user('user-a'), since, until, reads)).toEqual({
        userId: 'user-a',
        anonymous: [
          { deviceId: 'device-1', from: at(0), to: at(10) },
          { deviceId: 'device-2', from: at(50), to: at(60) },
        ],
        truncated: false,
      });
      expect(await personFilter(user('user-b'), since, until, fakeReads({ 'device-1': TWO_ACCOUNTS }, { 'user-b': ['device-1'] }))).toEqual({
        userId: 'user-b',
        anonymous: [{ deviceId: 'device-1', from: at(15), to: at(30) }],
        truncated: false,
      });
    });

    it("keeps a device person's anonymous rows after its last sign-in only", async () => {
      const reads = fakeReads({ 'device-1': TWO_ACCOUNTS });
      expect(await personFilter(device('device-1'), since, until, reads)).toEqual({
        userId: null,
        anonymous: [{ deviceId: 'device-1', from: at(40), to: until }],
        truncated: false,
      });
      expect(reads.deviceIdsOfUser).not.toHaveBeenCalled();
    });

    it('says the filter is cut when a phone has more stretches than one read follows', async () => {
      const reads = fakeReads({ 'device-1': TWO_ACCOUNTS });
      expect((await personFilter(device('device-1'), since, until, reads, 1)).truncated).toBe(true);
    });

    it("gives Prisma the user's rows and each stretch clipped to the range, and drops a stretch outside it", () => {
      const where = personWhere(
        {
          userId: 'user-a',
          anonymous: [
            { deviceId: 'device-1', from: at(0), to: at(10) },
            { deviceId: 'device-2', from: at(-90), to: at(-80) },
          ],
          truncated: false,
        },
        at(5),
        at(100)
      );
      expect(where).toEqual({
        OR: [
          { userId: 'user-a', startedAt: { gte: at(5), lte: at(100) } },
          { deviceId: 'device-1', userId: null, startedAt: { gte: at(5), lte: at(10) } },
        ],
      });
    });

    it('matches nothing for a person with no rows', () => {
      expect(personWhere({ userId: null, anonymous: [], truncated: false }, since, until)).toEqual({
        id: { in: [] },
      });
    });
  });

  describe('personDrafts', () => {
    const group = (
      userId: string | null,
      deviceId: string,
      first: number,
      last: number,
      over: Partial<ActivityGroup> = {}
    ): ActivityGroup => ({
      userId,
      deviceId,
      activities: 10,
      errors: 1,
      recordings: 2,
      firstAt: at(first),
      lastAt: at(last),
      ...over,
    });

    it('makes one exact device person of a phone nobody signed in on', () => {
      expect(personDrafts([group(null, 'device-9', 0, 50)])).toEqual([
        {
          ref: device('device-9'),
          deviceIds: ['device-9'],
          activities: 10,
          errors: 1,
          recordings: 2,
          firstAt: at(0),
          lastAt: at(50),
          exact: true,
        },
      ]);
    });

    it("adds up a user's phones and keeps a user with signed-in rows only exact", () => {
      const [draft] = personDrafts([
        group('user-a', 'device-1', 10, 20),
        group('user-a', 'device-2', 5, 40, { activities: 3, errors: 0, recordings: 1 }),
      ]);
      expect(draft).toEqual({
        ref: user('user-a'),
        deviceIds: ['device-1', 'device-2'],
        activities: 13,
        errors: 1,
        recordings: 3,
        firstAt: at(5),
        lastAt: at(40),
        exact: true,
      });
    });

    it('marks the users inexact when anonymous rows come before a sign-in, with no device person', () => {
      const drafts = personDrafts([group(null, 'device-1', 0, 5), group('user-a', 'device-1', 10, 20)]);
      expect(drafts.map((d) => [d.ref, d.exact])).toEqual([[user('user-a'), false]]);
    });

    it('makes an inexact device person of the anonymous rows after the last sign-in', () => {
      const drafts = personDrafts([
        group(null, 'device-1', 0, 50),
        group('user-a', 'device-1', 10, 20),
        group('user-b', 'device-1', 25, 30),
      ]);
      expect(drafts.map((d) => [d.ref, d.exact])).toEqual([
        [user('user-a'), false],
        [user('user-b'), false],
        [device('device-1'), false],
      ]);
      // the last seen is exact: the device's own last row
      expect(drafts[2].lastAt).toEqual(at(50));
    });
  });

  describe('the people cursor', () => {
    it('orders by the number, then the newest last seen, then the smaller id', () => {
      expect(peopleBefore([2, 0, 'b'], [1, 9, 'a'])).toBe(true);
      expect(peopleBefore([1, 9, 'b'], [1, 5, 'a'])).toBe(true);
      expect(peopleBefore([1, 5, 'a'], [1, 5, 'b'])).toBe(true);
      expect(peopleBefore([1, 5, 'b'], [1, 5, 'a'])).toBe(false);
    });

    it('decodes what it encodes', () => {
      const key: [number, number, string] = [3, at(42).getTime(), 'user:user-a'];
      expect(decodePeopleCursor(encodePeopleCursor(key))).toEqual(key);
    });

    it('answers null for a missing cursor or anything that is not one', () => {
      expect(decodePeopleCursor(undefined)).toBeNull();
      expect(decodePeopleCursor('')).toBeNull();
      expect(decodePeopleCursor('%%% not base64 %%%')).toBeNull();
      expect(decodePeopleCursor(Buffer.from('{"a":1}').toString('base64url'))).toBeNull();
      expect(decodePeopleCursor(Buffer.from('[1,2,3]').toString('base64url'))).toBeNull();
      expect(decodePeopleCursor(Buffer.from('[1,2]').toString('base64url'))).toBeNull();
    });
  });
});

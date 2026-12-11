// Daily post limit (R26) and publishing a paid AI edit (R27): the real PostLimitService and PricingService on an
// in-memory post store. A post sent to several channels counts once, an edit of a saved post never counts again, a
// day is the workspace's local day, and an AI edit that was paid for posts to up to 5 accounts, once each. Needs no
// database.
import { HttpException } from '@nestjs/common';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PostLimitService } from '@gitroom/nestjs-libraries/database/prisma/posts/post.limit.service';

// The AI charging module pulls the video manager; the service only names it, and reads the charge key helper.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.charging.service',
  () => ({
    AiChargingService: class {},
    editChargeKey: (edit: { id: string; creditKey: string | null }) =>
      edit.creditKey ?? `ai:edit:${edit.id}`,
  })
);

const NOW = new Date('2026-12-08T09:00:00Z');
const ORG = 'brand-a';
const OTHER_ORG = 'brand-b';
const ACCOUNT = 'acc-1';

interface Row {
  org: string;
  group: string;
  batchId: string | null;
  aiEditId: string | null;
  source: string | null;
  state: 'QUEUE' | 'PUBLISHED' | 'ERROR' | 'DRAFT';
  publishDate: Date;
  integrationId: string;
  deleted?: boolean;
}

interface Edit {
  id: string;
  organizationId: string;
  creditKey: string | null;
  ready: boolean;
  committed: boolean;
}

const build = (planKey: string, timezone: string | null = null) => {
  const rows: Row[] = [];
  const edits: Edit[] = [];
  const orgs = [ORG, OTHER_ORG];
  const live = (row: Row) => !row.deleted && orgs.includes(row.org);

  const repository = {
    timezone: async () => timezone,
    rowsOfGroups: async (org: string, groups: string[]) =>
      rows.filter((r) => live(r) && r.org === org && groups.includes(r.group)),
    countedBetween: async (_account: string, from: Date, to: Date) =>
      rows.filter(
        (r) =>
          live(r) &&
          r.state !== 'DRAFT' &&
          r.aiEditId === null &&
          r.source !== 'missed_slot' &&
          r.publishDate >= from &&
          r.publishDate < to
      ),
    editOf: async (_account: string, id: string) =>
      edits.find((e) => e.id === id && e.ready) ?? null,
    channelsWithEdit: async (aiEditId: string, channels: string[], except: string[]) =>
      rows
        .filter(
          (r) =>
            live(r) &&
            r.aiEditId === aiEditId &&
            channels.includes(r.integrationId) &&
            !except.includes(r.group) &&
            !['DRAFT', 'ERROR'].includes(r.state)
        )
        .map((r) => r.integrationId),
  };
  const accounts = {
    getAccountIdForOrganization: async () => ACCOUNT,
    getAccountById: async () => ({ id: ACCOUNT, planKey }),
  };
  const charging = {
    isCommitted: async (_org: string, key: string) => {
      const edit = edits.find((e) => (e.creditKey ?? `ai:edit:${e.id}`) === key);
      return !!edit?.committed;
    },
  };
  const service = new PostLimitService(
    repository as any,
    accounts as any,
    new PricingService({} as any),
    charging as any
  );

  // What a create request writes after check() said yes, as the repository stamps it.
  const write = (
    stamp: { aiEditId: string | null; batchIds: string[] },
    entries: { group: string; integrationId: string }[],
    date: string,
    extra: Partial<Row> = {}
  ) =>
    entries.forEach((entry, index) =>
      rows.push({
        org: ORG,
        group: entry.group,
        batchId: stamp.batchIds[index],
        aiEditId: stamp.aiEditId,
        source: null,
        state: 'QUEUE',
        publishDate: new Date(date),
        integrationId: entry.integrationId,
        ...extra,
      })
    );

  // One post to these channels at `date`: checks it, writes it, and returns the stamp.
  const post = async (channels: string[], date: string, extra: Partial<Row> = {}) => {
    const entries = channels.map((integrationId, i) => ({
      group: `g-${rows.length}-${i}`,
      integrationId,
    }));
    const stamp = await service.check(ORG, { type: 'schedule', date, entries });
    write(stamp, entries, date, extra);
    return stamp;
  };
  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (err) {
      return err as HttpException;
    }
    return undefined;
  };
  return { service, rows, edits, post, write, failure };
};

const body = (err: HttpException | undefined) => err?.getResponse() as any;

describe('api.post-limit: PostLimitService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  describe('the daily limit (R26)', () => {
    it('refuses the second post of the same day on a once-a-day plan with the next free day', async () => {
      const { post, failure, service } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');

      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T15:00:00Z',
          entries: [{ group: 'new', integrationId: 'tt' }],
        })
      );

      expect(err?.getStatus()).toBe(402);
      expect(body(err)).toMatchObject({
        code: 'DAILY_POST_LIMIT',
        limit: 1,
        day: '2026-12-08',
        nextFreeDay: '2026-12-09',
        message: "Today's post is used. The next free day is 9 Dec.",
      });
    });

    it('skips full days when it names the next free day, and words another day without "today"', async () => {
      const { post, failure, service } = build('PLAN_1');
      await post(['yt'], '2026-12-10T10:00:00Z');
      await post(['yt'], '2026-12-11T10:00:00Z');

      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-10T18:00:00Z',
          entries: [{ group: 'new', integrationId: 'tt' }],
        })
      );

      expect(body(err)).toMatchObject({
        day: '2026-12-10',
        nextFreeDay: '2026-12-12',
        message: 'No posts are left on that day. The next free day is 12 Dec.',
      });
    });

    it('allows as many posts a day as the plan says: 2 and 5', async () => {
      const two = build('PLAN_2');
      await two.post(['a'], '2026-12-08T10:00:00Z');
      await two.post(['a'], '2026-12-08T11:00:00Z');
      expect(
        body(await two.failure(two.post(['a'], '2026-12-08T12:00:00Z'))).limit
      ).toBe(2);

      const five = build('PLAN_5');
      for (let n = 0; n < 5; n++) {
        await five.post(['a'], `2026-12-08T1${n}:00:00Z`);
      }
      expect(
        body(await five.failure(five.post(['a'], '2026-12-08T16:00:00Z'))).limit
      ).toBe(5);
    });

    it('counts a post sent to three channels once', async () => {
      const { post, failure, rows, service } = build('PLAN_1');

      const stamp = await post(['yt', 'tt', 'ig'], '2026-12-08T10:00:00Z');

      expect(new Set(stamp.batchIds).size).toBe(1);
      expect(rows).toHaveLength(3);
      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'new', integrationId: 'yt' }],
        })
      );
      expect(body(err).code).toBe('DAILY_POST_LIMIT');
    });

    it('counts the posts of every workspace of the account together', async () => {
      const { post, failure, rows, service } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');
      rows[0].org = OTHER_ORG;

      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'new', integrationId: 'yt' }],
        })
      );

      expect(body(err).code).toBe('DAILY_POST_LIMIT');
    });

    it('does not count an edit of a saved post again, and keeps its batch', async () => {
      const { post, service, rows } = build('PLAN_1');
      const first = await post(['yt'], '2026-12-08T10:00:00Z');

      const stamp = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-08T11:00:00Z',
        entries: [{ group: rows[0].group, integrationId: 'yt' }],
      });

      expect(stamp.batchIds).toEqual(first.batchIds);
    });

    it('edits one channel of a post sent to three without counting a second post', async () => {
      const { post, service, rows } = build('PLAN_1');
      const first = await post(['yt', 'tt', 'ig'], '2026-12-08T10:00:00Z');

      const stamp = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-08T10:00:00Z',
        entries: [{ group: rows[1].group, integrationId: 'tt' }],
      });

      expect(stamp.batchIds).toEqual([first.batchIds[0]]);
    });

    it('moves a saved post only to a day with room', async () => {
      const { post, service, failure, rows } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');
      await post(['yt'], '2026-12-09T10:00:00Z');

      const toFull = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-09T15:00:00Z',
          entries: [{ group: rows[0].group, integrationId: 'yt' }],
        })
      );
      const toFree = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-10T15:00:00Z',
        entries: [{ group: rows[0].group, integrationId: 'yt' }],
      });

      expect(body(toFull).code).toBe('DAILY_POST_LIMIT');
      expect(toFree.batchIds).toEqual([rows[0].batchId]);
    });

    it('never refuses a draft, even on a full day or on Free', async () => {
      const full = build('PLAN_1');
      await full.post(['yt'], '2026-12-08T10:00:00Z');
      const free = build('PLAN_0');

      const onFullDay = await full.service.check(ORG, {
        type: 'draft',
        date: '2026-12-08T12:00:00Z',
        entries: [{ group: 'd', integrationId: 'yt' }],
      });
      const onFree = await free.service.check(ORG, {
        type: 'draft',
        date: '2026-12-08T12:00:00Z',
        entries: [{ group: 'd', integrationId: 'yt' }],
      });

      expect(onFullDay.aiEditId).toBeNull();
      expect(onFullDay.batchIds).toHaveLength(1);
      expect(onFree.batchIds).toHaveLength(1);
    });

    it('counts a draft only once it is scheduled', async () => {
      const { write, service, failure, post } = build('PLAN_1');
      write(
        { aiEditId: null, batchIds: ['b-draft'] },
        [{ group: 'd', integrationId: 'yt' }],
        '2026-12-08T10:00:00Z',
        { state: 'DRAFT' }
      );
      await post(['yt'], '2026-12-08T11:00:00Z');

      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T10:00:00Z',
          entries: [{ group: 'd', integrationId: 'yt' }],
        })
      );

      expect(body(err).code).toBe('DAILY_POST_LIMIT');
    });

    it('does not count a deleted post', async () => {
      const { post, service, rows } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');
      rows[0].deleted = true;

      await expect(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'new', integrationId: 'yt' }],
        })
      ).resolves.toBeDefined();
    });

    it('saves an update of saved posts even when nothing else could be posted', async () => {
      const { write, service } = build('PLAN_0');
      write(
        { aiEditId: null, batchIds: ['old'] },
        [{ group: 'old-g', integrationId: 'yt' }],
        '2026-12-01T10:00:00Z'
      );

      const stamp = await service.check(ORG, {
        type: 'update',
        date: '2026-12-01T10:00:00Z',
        entries: [{ group: 'old-g', integrationId: 'yt' }],
      });

      expect(stamp.batchIds).toEqual(['old']);
    });
  });

  describe('missed-slot posts (R26)', () => {
    it('is never refused and never counted', async () => {
      const { post, service, rows } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');

      const stamp = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-08T12:00:00Z',
        source: 'missed_slot',
        entries: [{ group: 'm', integrationId: 'yt' }],
      });
      rows.push({
        org: ORG,
        group: 'm',
        batchId: stamp.batchIds[0],
        aiEditId: null,
        source: 'missed_slot',
        state: 'QUEUE',
        publishDate: new Date('2026-12-08T12:00:00Z'),
        integrationId: 'yt',
      });

      expect((await service.today(ORG, NOW)).used).toBe(1);
    });

    it('is also left alone when it is edited', async () => {
      const { service, rows, write } = build('PLAN_1');
      write(
        { aiEditId: null, batchIds: ['m-batch'] },
        [{ group: 'm', integrationId: 'yt' }],
        '2026-12-08T12:00:00Z',
        { source: 'missed_slot' }
      );
      rows.push({ ...rows[0], group: 'other', batchId: 'o', source: null });

      await expect(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'm', integrationId: 'yt' }],
        })
      ).resolves.toMatchObject({ batchIds: ['m-batch'] });
    });
  });

  describe('Free (R29)', () => {
    it('refuses a post without a paid edit with NO_POSTING and the cheapest plan from the file', async () => {
      const { service, failure } = build('PLAN_0');

      const err = await failure(
        service.check(ORG, {
          type: 'schedule',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'g', integrationId: 'yt' }],
        })
      );

      expect(err?.getStatus()).toBe(402);
      expect(body(err)).toMatchObject({
        code: 'NO_POSTING',
        message:
          'Posting starts with the $10 plan. An AI-edited video you have can always be posted.',
      });
    });

    it('never says credit in a refusal', async () => {
      const { service, failure } = build('PLAN_0');

      const err = await failure(
        service.check(ORG, {
          type: 'now',
          date: '2026-12-08T12:00:00Z',
          entries: [{ group: 'g', integrationId: 'yt' }],
        })
      );

      expect(body(err).message.toLowerCase()).not.toContain('credit');
    });
  });

  describe('a paid AI edit (R27)', () => {
    const entries = (channels: string[]) =>
      channels.map((integrationId, i) => ({ group: `e-${i}`, integrationId }));
    const request = (channels: string[], aiEditId = 'edit-1') => ({
      type: 'schedule' as const,
      date: '2026-12-08T12:00:00Z',
      aiEditId,
      entries: entries(channels),
    });

    it('posts on Free to five channels, stamps the edit and does not count', async () => {
      const { service, edits, write, post } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });

      const stamp = await service.check(ORG, request(['a', 'b', 'c', 'd', 'e']));
      write(stamp, entries(['a', 'b', 'c', 'd', 'e']), '2026-12-08T12:00:00Z');

      expect(stamp.aiEditId).toBe('edit-1');
      expect(new Set(stamp.batchIds).size).toBe(1);
      expect((await service.today(ORG, NOW)).used).toBe(0);
      await expect(post(['a'], '2026-12-08T13:00:00Z')).rejects.toBeInstanceOf(HttpException);
    });

    it('refuses the sixth channel on Free with PLATFORM_LIMIT', async () => {
      const { service, edits, failure } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });

      const err = await failure(service.check(ORG, request(['a', 'b', 'c', 'd', 'e', 'f'])));

      expect(err?.getStatus()).toBe(402);
      expect(body(err)).toMatchObject({
        code: 'PLATFORM_LIMIT',
        limit: 5,
        used: 6,
        message: 'An AI-edited video can be posted to up to 5 accounts.',
      });
    });

    it('refuses the same channel twice on Free', async () => {
      const { service, edits, write, failure } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });
      const first = await service.check(ORG, request(['a', 'b']));
      write(first, entries(['a', 'b']), '2026-12-08T12:00:00Z');

      const err = await failure(
        service.check(ORG, {
          ...request(['b', 'c']),
          entries: [
            { group: 'n-0', integrationId: 'b' },
            { group: 'n-1', integrationId: 'c' },
          ],
        })
      );

      expect(body(err)).toMatchObject({
        code: 'NO_POSTING',
        message: 'This video is already posted to one of these accounts.',
      });
    });

    it('allows a channel again after its post was deleted or failed', async () => {
      const { service, edits, write, rows } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });
      const first = await service.check(ORG, request(['a']));
      write(first, entries(['a']), '2026-12-08T12:00:00Z');
      rows[0].state = 'ERROR';

      await expect(service.check(ORG, request(['a']))).resolves.toMatchObject({ aiEditId: 'edit-1' });
    });

    it('saves the same post again without counting it as a second post to the channel', async () => {
      const { service, edits, write } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });
      const first = await service.check(ORG, request(['a']));
      write(first, entries(['a']), '2026-12-08T12:00:00Z');

      const again = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-08T13:00:00Z',
        entries: [{ group: 'e-0', integrationId: 'a' }],
      });

      expect(again.aiEditId).toBe('edit-1');
      expect(again.batchIds).toEqual(first.batchIds);
    });

    it.each([
      ['an edit that is not finished', { ready: false, committed: true }],
      ['an edit whose charge is not committed', { ready: true, committed: false }],
    ])('refuses %s on Free with NO_POSTING', async (_, state) => {
      const { service, edits, failure } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ...state });

      const err = await failure(service.check(ORG, request(['a'])));

      expect(body(err).code).toBe('NO_POSTING');
    });

    it('refuses an edit that is not the account\'s (not found) on Free', async () => {
      const { service, failure } = build('PLAN_0');

      const err = await failure(service.check(ORG, request(['a'], 'someone-elses')));

      expect(body(err).code).toBe('NO_POSTING');
    });

    it('reads a re-run edit through the committed charge it points at', async () => {
      const { service, edits } = build('PLAN_0');
      edits.push(
        { id: 'first', organizationId: ORG, creditKey: null, ready: true, committed: true },
        { id: 'rerun', organizationId: ORG, creditKey: 'ai:edit:first', ready: true, committed: false }
      );

      const stamp = await service.check(ORG, request(['a'], 'rerun'));

      expect(stamp.aiEditId).toBe('rerun');
    });

    it('does not use a daily post on a plan that has them', async () => {
      const { service, edits, post, write } = build('PLAN_1');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });
      await post(['yt'], '2026-12-08T10:00:00Z');

      const stamp = await service.check(ORG, request(['a', 'b']));
      write(stamp, entries(['a', 'b']), '2026-12-08T12:00:00Z');

      expect(stamp.aiEditId).toBe('edit-1');
      expect((await service.today(ORG, NOW)).used).toBe(1);
    });

    it('treats an edit that does not qualify as a post like any other on a plan that posts', async () => {
      const { service, post, failure } = build('PLAN_1');
      await post(['yt'], '2026-12-08T10:00:00Z');

      const err = await failure(service.check(ORG, request(['a'], 'unknown')));

      expect(body(err).code).toBe('DAILY_POST_LIMIT');
    });

    it('lets a plan that posts send an edit to a sixth channel as an ordinary post', async () => {
      const { service, edits } = build('PLAN_3');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });

      const stamp = await service.check(ORG, request(['a', 'b', 'c', 'd', 'e', 'f']));

      expect(stamp.aiEditId).toBeNull();
    });

    it('keeps the edit of a saved post when it is saved again without naming it', async () => {
      const { service, edits, write } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });
      write({ aiEditId: 'edit-1', batchIds: ['b1'] }, entries(['a']), '2026-12-08T12:00:00Z');

      const stamp = await service.check(ORG, {
        type: 'schedule',
        date: '2026-12-08T12:00:00Z',
        entries: [{ group: 'e-0', integrationId: 'a' }],
      });

      expect(stamp).toEqual({ aiEditId: 'edit-1', batchIds: ['b1'] });
    });

    it('keeps the edit on a draft only while it qualifies', async () => {
      const { service, edits } = build('PLAN_0');
      edits.push({ id: 'edit-1', organizationId: ORG, creditKey: null, ready: true, committed: true });

      const named = await service.check(ORG, { ...request(['a']), type: 'draft' });
      const unknown = await service.check(ORG, { ...request(['a'], 'nope'), type: 'draft' });

      expect(named.aiEditId).toBe('edit-1');
      expect(unknown.aiEditId).toBeNull();
    });
  });

  describe('the day is the workspace\'s local day', () => {
    it('counts 23:30 and 00:30 local on two days, where UTC would count one', async () => {
      const dhaka = build('PLAN_1', 'Asia/Dhaka');
      // 23:30 on 8 Dec and 00:30 on 9 Dec in Dhaka (UTC+6)
      await dhaka.post(['yt'], '2026-12-08T17:30:00Z');
      await expect(dhaka.post(['yt'], '2026-12-08T18:30:00Z')).resolves.toBeDefined();

      const utc = build('PLAN_1', null);
      await utc.post(['yt'], '2026-12-08T17:30:00Z');
      const err = await utc.failure(utc.post(['yt'], '2026-12-08T18:30:00Z'));
      expect(body(err).code).toBe('DAILY_POST_LIMIT');
    });

    it('refuses two posts inside one local day that UTC would split', async () => {
      const { post, failure } = build('PLAN_1', 'Asia/Dhaka');
      // 01:00 and 23:00 on 9 Dec in Dhaka, which are two UTC days
      await post(['yt'], '2026-12-08T19:00:00Z');

      const err = await failure(post(['yt'], '2026-12-09T17:00:00Z'));

      expect(body(err)).toMatchObject({ code: 'DAILY_POST_LIMIT', day: '2026-12-09' });
    });

    it('reads an unknown time zone as UTC', async () => {
      const { post, failure } = build('PLAN_1', 'Not/AZone');
      await post(['yt'], '2026-12-08T10:00:00Z');

      expect(body(await failure(post(['yt'], '2026-12-08T20:00:00Z'))).day).toBe('2026-12-08');
    });
  });

  describe('GET /posts/today (C9)', () => {
    it('answers used, limit and when the day ends, with the zone offset', async () => {
      const { post, service } = build('PLAN_2', 'Asia/Dhaka');
      await post(['yt'], '2026-12-08T10:00:00Z');

      expect(await service.today(ORG, NOW)).toEqual({
        used: 1,
        limit: 2,
        resetsAt: '2026-12-09T00:00:00+06:00',
      });
    });

    it('ends the day at UTC midnight with no time zone, and shows limit 0 on Free', async () => {
      const { service } = build('PLAN_0');

      expect(await service.today(ORG, NOW)).toEqual({
        used: 0,
        limit: 0,
        resetsAt: '2026-12-09T00:00:00+00:00',
      });
    });

    it('follows a time zone that is behind UTC', async () => {
      const { service } = build('PLAN_1', 'America/New_York');

      // 09:00 UTC on 8 Dec is 04:00 on 8 Dec in New York (UTC-5)
      expect((await service.today(ORG, NOW)).resetsAt).toBe('2026-12-09T00:00:00-05:00');
    });

    it('counts only the posts of the local day', async () => {
      const { post, service } = build('PLAN_3', 'Asia/Dhaka');
      await post(['yt'], '2026-12-08T17:30:00Z');
      await post(['yt'], '2026-12-08T18:30:00Z');

      // now (09:00 UTC) is 15:00 on 8 Dec in Dhaka: only the first post is on this day
      expect((await service.today(ORG, NOW)).used).toBe(1);
    });
  });
});

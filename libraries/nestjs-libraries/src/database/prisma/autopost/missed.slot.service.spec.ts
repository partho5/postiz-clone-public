// Missed-slot posting (TSP-14, R26, R29): the real MissedSlotService, PricingService and EntitlementsService on an
// in-memory store. A missed slot writes one post (and a second tick writes none), a filled slot writes none, tier 1 and
// Free never get one, the slots of a brand with no posting times start at 09:00 local, a brand with a Schedule Plan owes
// its posts at the plan's times. Needs no database.
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { MissedSlotService } from '@gitroom/nestjs-libraries/database/prisma/autopost/missed.slot.service';
import { SchedulePlanService } from '@gitroom/nestjs-libraries/database/prisma/schedule-plan/schedule.plan.service';

// The posts and AI services pull heavy packages; the service only names them and calls what the test gives it.
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => ({
  PostsService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/openai/openai.service', () => ({
  OpenaiService: class {},
}));
// The sanitizer loads an ES module jest cannot read; the writer only needs the text without its tags.
jest.mock('@gitroom/helpers/utils/sanitize.post.content', () => ({
  postContentPlainText: (value: string) => value.replace(/<[^>]+>/g, ''),
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/post.limit.service', () => ({
  PostLimitService: class {},
}));

const ORG = 'brand-a';
// 10:10 UTC: the slot that ended at 10:00 is ten minutes old
const NOW = new Date('2026-12-08T10:10:00Z');
const AT = (time: string) => new Date(`2026-12-08T${time}:00Z`);
const SWITCHES = { ...PRICING.switches };

describe('missed-slot posting (R26, R29)', () => {
  let plan: string;
  let times: number[];
  let claims: Set<string>;
  let published: { content: string; group: string; batchId: string | null }[];
  let postsInSlot: number;
  let written: string[][];
  let generated: { post: string }[][][];
  let valid: boolean;
  let repo: any;
  let posts: any;
  let openai: any;
  let schedulePlan: any;
  let service: MissedSlotService;

  beforeEach(() => {
    plan = 'PLAN_2';
    times = [540, 600];
    claims = new Set();
    published = [
      { content: '<p>Tip one</p>', group: 'g1', batchId: 'b1' },
      { content: '<p>Tip two</p>', group: 'g0', batchId: 'b0' },
    ];
    postsInSlot = 0;
    written = [];
    generated = [[[{ post: 'A new tip' }], [{ post: 'thread 1' }, { post: 'thread 2' }]]];
    valid = true;
    repo = {
      brandsAfter: jest.fn(async (after: string | null) =>
        after ? [] : [{ id: ORG, timezone: null }]
      ),
      channelsOf: jest.fn(async () => [
        { id: 'c1', providerIdentifier: 'alpha', postingTimes: JSON.stringify(times.map((time) => ({ time }))) },
        { id: 'c2', providerIdentifier: 'beta', postingTimes: '[]' },
      ]),
      postsInSlot: jest.fn(async () => postsInSlot),
      recentPublished: jest.fn(async () => published),
      channelIdsOfPost: jest.fn(async () => ['c1']),
      claim: jest.fn(async (_org: string, slotAt: Date) => {
        const key = slotAt.toISOString();
        if (claims.has(key)) {
          return false;
        }
        claims.add(key);
        return true;
      }),
      release: jest.fn(async (_org: string, slotAt: Date) => {
        claims.delete(slotAt.toISOString());
      }),
    };
    posts = {
      validatePosts: jest.fn(async (_org: string, list: any[]) =>
        list.map(() => ({ valid, errors: true, emptyContent: false, tooLong: false }))
      ),
      createPost: jest.fn(async (...args: any[]) => {
        written.push(args[1].posts.map((p: any) => p.integration.id));
        return [];
      }),
    };
    openai = { generatePosts: jest.fn(async () => generated.shift() ?? []) };
    const pricing = new PricingService({} as any);
    const entitlements = new EntitlementsService(
      {
        ownPlan: jest.fn(),
        workspacePlan: jest.fn(async () => plan),
        hasValidSingle: jest.fn().mockResolvedValue(false),
      } as any,
      pricing,
      {} as any
    );
    schedulePlan = {
      load: jest.fn(async () => ({ plan: null, timezone: 'UTC' })),
      slotsBetween: jest.fn(() => []),
    };
    service = new MissedSlotService(repo, entitlements, pricing, openai, posts, schedulePlan as any);
  });

  afterEach(() => {
    Object.assign(PRICING.switches, SWITCHES);
  });

  it('writes one post for a missed slot, on the channels of the last post, marked missed_slot', async () => {
    await service.tick(NOW);

    expect(posts.createPost).toHaveBeenCalledTimes(1);
    const [org, body, method, keepGroup, source] = posts.createPost.mock.calls[0];
    expect(org).toBe(ORG);
    expect(method).toBe('API');
    expect(keepGroup).toBe(false);
    expect(source).toBe('missed_slot');
    expect(body.type).toBe('now');
    expect(body.posts).toHaveLength(1);
    expect(body.posts[0].integration.id).toBe('c1');
    expect(body.posts[0].value[0].content).toBe('<p>A new tip</p>');
    expect(repo.claim).toHaveBeenCalledWith(ORG, AT('09:00'));
  });

  it('gives the writer the last posts as plain text, newest first', async () => {
    await service.tick(NOW);

    const request = openai.generatePosts.mock.calls[0][0] as string;
    expect(request).toContain('1. Tip one');
    expect(request).toContain('2. Tip two');
    expect(repo.recentPublished).toHaveBeenCalledWith(ORG, 20);
  });

  it('never writes a second post for the same slot', async () => {
    generated = [[[{ post: 'First' }]], [[{ post: 'Second' }]]];

    await service.tick(NOW);
    await service.tick(new Date(NOW.getTime() + 15 * 60 * 1000));

    expect(posts.createPost).toHaveBeenCalledTimes(1);
    expect(openai.generatePosts).toHaveBeenCalledTimes(1);
  });

  it('writes none for a slot that has its post', async () => {
    postsInSlot = 1;

    await service.tick(NOW);

    expect(posts.createPost).not.toHaveBeenCalled();
    expect(openai.generatePosts).not.toHaveBeenCalled();
    expect(repo.claim).not.toHaveBeenCalled();
  });

  it('writes none while no slot has just ended', async () => {
    await service.tick(new Date('2026-12-08T08:00:00Z'));
    await service.tick(new Date('2026-12-08T12:00:00Z'));

    expect(posts.createPost).not.toHaveBeenCalled();
  });

  it.each(['PLAN_1', 'PLAN_0'])('never writes one on %s, a plan without missed-slot posting', async (key) => {
    plan = key;

    await service.tick(NOW);

    expect(posts.createPost).not.toHaveBeenCalled();
    expect(openai.generatePosts).not.toHaveBeenCalled();
  });

  it.each(['PLAN_2', 'PLAN_3'])('writes one on %s', async (key) => {
    plan = key;

    await service.tick(NOW);

    expect(posts.createPost).toHaveBeenCalledTimes(1);
  });

  it('writes none while the server keeps the feature switched off', async () => {
    PRICING.switches.missedSlot = false;

    await service.tick(NOW);

    expect(repo.brandsAfter).not.toHaveBeenCalled();
    expect(posts.createPost).not.toHaveBeenCalled();
  });

  it('gives the slot back when the writer wrote nothing, and the next tick writes it', async () => {
    generated = [[], [[{ post: 'Second try' }]]];

    await service.tick(NOW);
    expect(posts.createPost).not.toHaveBeenCalled();
    expect(claims.size).toBe(0);

    await service.tick(new Date(NOW.getTime() + 15 * 60 * 1000));
    expect(posts.createPost).toHaveBeenCalledTimes(1);
  });

  it('skips a channel that cannot post the text', async () => {
    valid = false;

    await service.tick(NOW);

    expect(posts.createPost).not.toHaveBeenCalled();
  });

  it('takes the earliest posting times as the slots, each running to the next', () => {
    const windows = service.slotWindows([540, 600, 900], 2, 'UTC', NOW);

    expect(service.dueSlot(windows, NOW)).toEqual({ start: AT('09:00'), end: AT('10:00') });
  });

  describe('a brand with no posting times', () => {
    it('spreads its posts a day from 09:00 local, every 12 / N hours', () => {
      const windows = service.slotWindows([], 2, 'UTC', NOW);
      const today = windows.filter((window) => window.start.toISOString().startsWith('2026-12-08'));

      expect(today.map((window) => [window.start.toISOString(), window.end.toISOString()])).toEqual([
        ['2026-12-08T09:00:00.000Z', '2026-12-08T15:00:00.000Z'],
        ['2026-12-08T15:00:00.000Z', '2026-12-08T21:00:00.000Z'],
      ]);
    });

    it('reads 09:00 in the brand time zone', () => {
      const windows = service.slotWindows([], 1, 'Asia/Dhaka', NOW);

      expect(windows.map((window) => window.start.toISOString())).toContain('2026-12-08T03:00:00.000Z');
    });

    it('writes a post when its slot ended', async () => {
      times = [];
      repo.channelsOf.mockResolvedValue([{ id: 'c1', providerIdentifier: 'alpha', postingTimes: '[]' }]);

      await service.tick(new Date('2026-12-08T15:05:00Z'));

      expect(posts.createPost).toHaveBeenCalledTimes(1);
      expect(repo.claim).toHaveBeenCalledWith(ORG, AT('09:00'));
    });
  });

  describe('a brand with a Schedule Plan', () => {
    const real = new SchedulePlanService({} as any, {} as any);

    beforeEach(() => {
      schedulePlan.slotsBetween.mockImplementation(real.slotsBetween.bind(real));
    });

    it("owes its posts at the plan's times, not the channels' times", async () => {
      // Monday 20:00 and Tuesday 10:00 (2026-12-08 is a Tuesday): the slot from Monday 20:00 ended at 10:00
      schedulePlan.load.mockResolvedValue({
        plan: { days: [{ day: 1, times: [1200] }, { day: 2, times: [600] }] },
        timezone: 'UTC',
      });

      await service.tick(NOW);

      expect(posts.createPost).toHaveBeenCalledTimes(1);
      expect(repo.claim).toHaveBeenCalledWith(ORG, new Date('2026-12-07T20:00:00Z'));
    });

    it("keeps only the plan's earliest times a day that the tier allows", () => {
      const starts = real.slotsBetween({ days: [{ day: 2, times: [540, 600, 660] }] }, 'UTC', '2026-12-08', 1);

      expect(service.planWindows(starts, 2, 'UTC')).toEqual([{ start: AT('09:00'), end: AT('10:00') }]);
    });
  });
});

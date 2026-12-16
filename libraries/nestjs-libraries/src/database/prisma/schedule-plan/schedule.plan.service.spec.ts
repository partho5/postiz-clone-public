// Schedule Plan: the real SchedulePlanService on an in-memory store. The plan's times are read in the workspace's time
// zone, a time with a post is taken, a day already full for the tier is skipped, and a saved plan is cleaned. Needs no
// database.
import { SchedulePlanService } from '@gitroom/nestjs-libraries/database/prisma/schedule-plan/schedule.plan.service';
import { SchedulePlan } from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';

// The limit service pulls heavy packages; the service only calls what the test gives it.
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/post.limit.service', () => ({
  PostLimitService: class {},
}));

const ORG = 'brand-a';
// Tuesday 2026-12-08, 10:10 UTC
const NOW = new Date('2026-12-08T10:10:00Z');
// Sunday 10:00 and Thursday 21:00 (the "Twice a week" preset)
const TWICE: SchedulePlan = {
  days: [
    { day: 0, times: [600] },
    { day: 4, times: [1260] },
  ],
};

describe('Schedule Plan', () => {
  let stored: { schedulePlan: unknown; timezone: string | null } | null;
  let taken: Date[];
  let full: Set<string>;
  let saved: unknown[];
  let service: SchedulePlanService;

  beforeEach(() => {
    stored = { schedulePlan: TWICE, timezone: null };
    taken = [];
    full = new Set();
    saved = [];
    service = new SchedulePlanService(
      {
        planOf: jest.fn(async () => stored),
        takenAt: jest.fn(async (_org: string, dates: Date[]) =>
          dates
            .filter((date) => taken.some((time) => time.getTime() === date.getTime()))
            .map((publishDate) => ({ publishDate }))
        ),
        save: jest.fn(async (_org: string, plan: unknown) => {
          saved.push(plan);
          stored = { schedulePlan: plan, timezone: null };
        }),
      } as any,
      {
        fullDays: jest.fn(async () => full),
        today: jest.fn(async () => ({ used: 0, limit: 2 })),
      } as any
    );
  });

  it('gives the next time of the plan after now', async () => {
    expect(await service.nextFreeSlot(ORG, NOW)).toBe('2026-12-10T21:00:00');
  });

  it('reads the times in the workspace time zone', async () => {
    stored = { schedulePlan: TWICE, timezone: 'Asia/Dhaka' };

    // Thursday 21:00 in Dhaka (UTC+6) is 15:00 UTC
    expect(await service.nextFreeSlot(ORG, NOW)).toBe('2026-12-10T15:00:00');
  });

  it('skips a time that a post already takes', async () => {
    taken = [new Date('2026-12-10T21:00:00Z')];

    expect(await service.nextFreeSlot(ORG, NOW)).toBe('2026-12-13T10:00:00');
  });

  it('skips a day that already holds as many posts as the tier allows', async () => {
    full = new Set(['2026-12-10']);

    expect(await service.nextFreeSlot(ORG, NOW)).toBe('2026-12-13T10:00:00');
  });

  it('gives the first free time when every day within a year is full', async () => {
    stored = { schedulePlan: { days: [{ day: 4, times: [1260] }] }, timezone: null };
    const service2 = service as any;
    service2._postLimitService.fullDays = jest.fn(async (_org: string, from: Date, days: number) => {
      const all = new Set<string>();
      for (let n = 0; n <= days; n += 1) {
        all.add(new Date(from.getTime() + n * 86400000).toISOString().slice(0, 10));
      }
      return all;
    });

    expect(await service.nextFreeSlot(ORG, NOW)).toBe('2026-12-10T21:00:00');
  });

  it('moves a time the clock skips later, and takes the first of a time that happens twice', () => {
    const sunday = (time: number) => ({ days: [{ day: 0, times: [time] }] });
    // New York: 2027-03-14 02:30 does not exist (02:00 -> 03:00), so it is 03:30 EDT
    expect(service.slotsBetween(sunday(150), 'America/New_York', '2027-03-14', 1)).toEqual([
      new Date('2027-03-14T07:30:00Z'),
    ]);
    // Berlin: 2027-03-28 02:30 does not exist either; 03:30 CEST
    expect(service.slotsBetween(sunday(150), 'Europe/Berlin', '2027-03-28', 1)).toEqual([
      new Date('2027-03-28T01:30:00Z'),
    ]);
    // New York: 2027-11-07 01:30 happens twice; the first is EDT
    expect(service.slotsBetween(sunday(90), 'America/New_York', '2027-11-07', 1)).toEqual([
      new Date('2027-11-07T05:30:00Z'),
    ]);
  });

  it('gives null without a plan, so the channels\' own times are used', async () => {
    stored = { schedulePlan: null, timezone: null };

    expect(await service.nextFreeSlot(ORG, NOW)).toBeNull();
    expect(await service.hasSlots(ORG)).toBe(false);
  });

  it('saves each day once with its times once each and in order, dropping days without times', async () => {
    const view = await service.save({ id: ORG, users: [{ role: 'ADMIN' }] } as any, {
      days: [
        { day: 3, times: [1200, 540, 1200] },
        { day: 1, times: [] },
        { day: 3, times: [600] },
      ],
    });

    expect(saved[0]).toEqual({ days: [{ day: 3, times: [540, 600, 1200] }] });
    expect(view).toEqual({
      plan: { days: [{ day: 3, times: [540, 600, 1200] }] },
      timezone: 'UTC',
      postsPerDay: 2,
      canEdit: true,
    });
  });

  it('clears the plan when no day has a time', async () => {
    await service.save({ id: ORG } as any, { days: [] });

    expect(saved[0]).toBeNull();
  });
});

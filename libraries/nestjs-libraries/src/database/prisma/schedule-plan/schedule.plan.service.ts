import { Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { uniq } from 'lodash';
import { SchedulePlanRepository } from '@gitroom/nestjs-libraries/database/prisma/schedule-plan/schedule.plan.repository';
import { PostLimitService } from '@gitroom/nestjs-libraries/database/prisma/posts/post.limit.service';
import { canEditRole } from '@gitroom/nestjs-libraries/database/prisma/brands/brands.service';
import type { PlanOrganization } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import {
  addDays,
  localToday,
  zoneOffsetMinutes,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { BRAND_DEFAULT_TIMEZONE } from '@gitroom/nestjs-libraries/dtos/brands/brand.profile.schema';
import {
  SCHEDULE_PLAN_DAYS,
  SCHEDULE_PLAN_LAST_MINUTE,
  SCHEDULE_PLAN_MAX_TIMES,
  SchedulePlan,
  SchedulePlanDto,
  SchedulePlanView,
} from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';
dayjs.extend(utc);

const MINUTE_MS = 60 * 1000;
const HALF_DAY_MS = 12 * 60 * MINUTE_MS;
// The next free time is looked for in steps of this many days, at most this many steps (about a year).
const SEARCH_DAYS = 28;
const SEARCH_STEPS = 14;

// Schedule Plan: the workspace's weekly posting rhythm, and the next free time in it that a scheduled post takes.
@Injectable()
export class SchedulePlanService {
  constructor(
    private _schedulePlanRepository: SchedulePlanRepository,
    private _postLimitService: PostLimitService
  ) {}

  // The plan as the Schedule Plan tab shows it.
  async view(org: PlanOrganization): Promise<SchedulePlanView> {
    const { plan, timezone } = await this.load(org.id);
    return {
      plan,
      timezone,
      postsPerDay: (await this._postLimitService.today(org.id)).limit,
      canEdit: canEditRole(org.users?.[0]?.role),
    };
  }

  // Stores the days with their times (each day once, its times once each and in order); no time at all clears the plan.
  async save(org: PlanOrganization, body: SchedulePlanDto) {
    await this._schedulePlanRepository.save(org.id, this.clean(body));
    return this.view(org);
  }

  // The workspace's plan (null when none is set) and its time zone.
  async load(orgId: string) {
    const row = await this._schedulePlanRepository.planOf(orgId);
    return {
      plan: this.clean(row?.schedulePlan),
      timezone: row?.timezone ?? BRAND_DEFAULT_TIMEZONE,
    };
  }

  // Whether the workspace has a plan to take times from.
  async hasSlots(orgId: string) {
    return !!(await this.load(orgId)).plan;
  }

  // The next free time of the plan as `YYYY-MM-DDTHH:mm:00` (UTC), the format the slot finder answers in; null when the
  // workspace has no plan. A time is free when no post of the workspace publishes at it, and its day is skipped while
  // that day already holds as many posts as the account's plan allows. When every free time within a year is on a full
  // day, the first free time is given (saving there tells the owner which day has room).
  async nextFreeSlot(orgId: string, now = new Date()): Promise<string | null> {
    const { plan, timezone } = await this.load(orgId);
    if (!plan) {
      return null;
    }
    const today = localToday(now, timezone);
    let firstOpen: Date | null = null;
    for (let step = 0; step < SEARCH_STEPS; step += 1) {
      const slots = this.slotsBetween(plan, timezone, addDays(today, step * SEARCH_DAYS), SEARCH_DAYS).filter(
        (slot) => slot.getTime() > now.getTime()
      );
      if (!slots.length) {
        continue;
      }
      const taken = new Set(
        (await this._schedulePlanRepository.takenAt(orgId, slots)).map((post) => post.publishDate.getTime())
      );
      const open = slots.filter((slot) => !taken.has(slot.getTime()));
      if (!open.length) {
        continue;
      }
      firstOpen = firstOpen ?? open[0];
      const full = await this._postLimitService.fullDays(orgId, open[0], SEARCH_DAYS);
      const room = open.find((slot) => !full.has(localToday(slot, timezone)));
      if (room) {
        return this.format(room);
      }
    }
    return firstOpen ? this.format(firstOpen) : null;
  }

  // The plan's times on `days` local days from `firstDay` (YYYY-MM-DD) on, as instants, ascending.
  slotsBetween(plan: SchedulePlan, timeZone: string, firstDay: string, days: number): Date[] {
    const slots: Date[] = [];
    for (let index = 0; index < days; index += 1) {
      const date = addDays(firstDay, index);
      const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
      for (const minute of plan.days.find((entry) => entry.day === weekday)?.times ?? []) {
        slots.push(this.instantOf(date, minute, timeZone));
      }
    }
    return slots.sort((a, b) => a.getTime() - b.getTime());
  }

  // The instant a local wall time (a date and minutes after its midnight) is in a time zone. A time that happens twice
  // (the clock goes back) is its first one; a time the clock skips (it goes forward) moves later by the skipped length.
  private instantOf(date: string, minute: number, timeZone: string) {
    const [year, month, day] = date.split('-').map(Number);
    const wall = Date.UTC(year, month - 1, day) + minute * MINUTE_MS;
    const before = zoneOffsetMinutes(new Date(wall - HALF_DAY_MS), timeZone);
    const after = zoneOffsetMinutes(new Date(wall + HALF_DAY_MS), timeZone);
    const exact = uniq([before, after])
      .map((offset) => wall - offset * MINUTE_MS)
      .filter((instant) => instant + zoneOffsetMinutes(new Date(instant), timeZone) * MINUTE_MS === wall)
      .sort((a, b) => a - b);
    return new Date(exact[0] ?? wall - before * MINUTE_MS);
  }

  private format(instant: Date) {
    return dayjs.utc(instant).format('YYYY-MM-DDTHH:mm:00');
  }

  // A plan from a body or a stored value: known days only, each once, its whole-minute times once each, in order and at
  // most the day's limit; days without a time are dropped. Null when no time is left.
  private clean(value: unknown): SchedulePlan | null {
    const days = (value as Partial<SchedulePlan> | null)?.days;
    if (!Array.isArray(days)) {
      return null;
    }
    const cleaned = SCHEDULE_PLAN_DAYS.map((day) => {
      const times = days
        .filter((entry) => entry?.day === day && Array.isArray(entry.times))
        .flatMap((entry) => entry.times)
        .filter(
          (time): time is number =>
            Number.isInteger(time) && time >= 0 && time <= SCHEDULE_PLAN_LAST_MINUTE
        );
      return {
        day: day as number,
        times: uniq(times)
          .sort((a, b) => a - b)
          .slice(0, SCHEDULE_PLAN_MAX_TIMES),
      };
    }).filter((entry) => entry.times.length > 0);
    return cleaned.length ? { days: cleaned } : null;
  }
}

import { Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { postContentPlainText } from '@gitroom/helpers/utils/sanitize.post.content';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { MissedSlotRepository } from '@gitroom/nestjs-libraries/database/prisma/autopost/missed.slot.repository';
import {
  MISSED_SLOT_POST_LINE,
  MISSED_SLOT_REQUEST,
} from '@gitroom/nestjs-libraries/database/prisma/autopost/missed.slot.prompts';
import {
  addDays,
  localToday,
  zoneOffsetMinutes,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { BRAND_DEFAULT_TIMEZONE } from '@gitroom/nestjs-libraries/dtos/brands/brand.profile.schema';
import { SchedulePlanService } from '@gitroom/nestjs-libraries/database/prisma/schedule-plan/schedule.plan.service';
dayjs.extend(utc);

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
// How many brands one page of the tick reads, and how many it works on at once.
const TICK_PAGE = 50;
const TICK_PARALLEL = 4;
// A slot is written for while its end passed at most this long ago; an older one is let go (the tick runs every 15
// minutes, so a tick that failed is tried again a few times).
const SLOT_GRACE_MS = HOUR_MS;
// How many of the brand's last posts the writer reads.
const RECENT_POSTS = 20;
// The slots of a brand with no posting times set: its posts a day spread from 09:00 local, every 12 / N hours.
const FALLBACK_START_MINUTE = 9 * 60;
const FALLBACK_SPAN_HOURS = 12;
// How many local days back a Schedule Plan's times are read (a weekly plan's previous time is at most 7 days back).
const PLAN_DAYS_BACK = 8;

// One slot of a brand's day: the post owed for it is in [start, end).
export interface SlotWindow {
  start: Date;
  end: Date;
}

// Missed-slot posting (R26, R29): a slot of a brand whose end passed with no post in it gets one text post, written by
// the text generator from the brand's last posts, on the channels of its last post.
@Injectable()
export class MissedSlotService {
  private readonly _logger = new Logger(MissedSlotService.name);

  constructor(
    private _missedSlotRepository: MissedSlotRepository,
    private _entitlementsService: EntitlementsService,
    private _pricingService: PricingService,
    private _openaiService: OpenaiService,
    private _postsService: PostsService,
    private _schedulePlanService: SchedulePlanService
  ) {}

  // The brand's switch (the settings toggle).
  async getSwitch(orgId: string) {
    return this._missedSlotRepository.getSwitch(orgId);
  }

  setSwitch(orgId: string, missedSlotOn: boolean) {
    return this._missedSlotRepository.setSwitch(orgId, missedSlotOn);
  }

  // The 15-minute tick: every brand with the switch on, a page at a time. Does nothing while the server keeps the
  // feature switched off.
  async tick(now: Date) {
    if (!this._pricingService.switches().missedSlot) {
      return;
    }
    let after: string | null = null;
    while (true) {
      const page: { id: string; timezone: string | null }[] =
        await this._missedSlotRepository.brandsAfter(after, TICK_PAGE);
      for (let index = 0; index < page.length; index += TICK_PARALLEL) {
        await Promise.all(
          page.slice(index, index + TICK_PARALLEL).map((brand) =>
            this.runBrand(brand, now).catch((err) =>
              this._logger.warn(
                `missed slot: brand failed org=${brand.id} error=${(err as Error)?.name ?? 'unknown'}`
              )
            )
          )
        );
      }
      if (page.length < TICK_PAGE) {
        return;
      }
      after = page[page.length - 1].id;
    }
  }

  // One brand's turn: the latest slot whose end just passed, when nobody posted in it, gets one post. A brand whose
  // plan has no missed-slot posting (tier 1) or no AI post text never gets one.
  async runBrand(brand: { id: string; timezone: string | null }, now: Date) {
    const plan = await this._entitlementsService.planFor(null, brand.id);
    if (
      !(await this._entitlementsService.has(null, brand.id, 'missed_slot')) ||
      !(await this._entitlementsService.has(null, brand.id, 'ai_post_text'))
    ) {
      return;
    }
    const channels = await this._missedSlotRepository.channelsOf(brand.id);
    if (!channels.length) {
      return;
    }
    const timeZone = brand.timezone ?? BRAND_DEFAULT_TIMEZONE;
    const perDay = this._pricingService.postsPerDay(plan);
    // A brand with a Schedule Plan owes its posts at the plan's times; else at its channels' posting times
    const { plan: schedule } = await this._schedulePlanService.load(brand.id);
    const slot = this.dueSlot(
      schedule
        ? this.planWindows(
            this._schedulePlanService.slotsBetween(
              schedule,
              timeZone,
              addDays(localToday(now, timeZone), -PLAN_DAYS_BACK),
              PLAN_DAYS_BACK + 2
            ),
            perDay,
            timeZone
          )
        : this.slotWindows(this.postingTimes(channels), perDay, timeZone, now),
      now
    );
    if (!slot) {
      return;
    }
    if ((await this._missedSlotRepository.postsInSlot(brand.id, slot.start, slot.end)) > 0) {
      return;
    }
    // Claimed before anything is written: a second tick, or a second worker, skips the slot
    if (!(await this._missedSlotRepository.claim(brand.id, slot.start))) {
      return;
    }

    const recent = await this._missedSlotRepository.recentPublished(brand.id, RECENT_POSTS);
    const text = recent.length ? await this.write(recent.map((post) => post.content)) : null;
    if (!text) {
      // Nothing was written, so the slot goes back and the next tick may try again
      await this._missedSlotRepository.release(brand.id, slot.start);
      return;
    }
    // The channels of the last post, as long as they can post this text
    const wanted = await this._missedSlotRepository.channelIdsOfPost(brand.id, recent[0]);
    const targets = channels.filter((channel) => wanted.includes(channel.id));
    const content = `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`;
    const posts = targets.map((channel) => ({
      settings: { __type: channel.providerIdentifier as any },
      group: makeId(10),
      integration: { id: channel.id },
      value: [{ id: makeId(10), delay: 0, content, image: [] }],
    }));
    const checks = posts.length
      ? await this._postsService.validatePosts(brand.id, posts)
      : [];
    const valid = posts.filter((_, index) => {
      const check = checks[index];
      return check.valid && check.errors === true && !check.emptyContent && !check.tooLong;
    });
    if (!valid.length) {
      return;
    }
    // From here the slot stays claimed, so a failure never writes a second post
    try {
      await this._postsService.createPost(
        brand.id,
        {
          date: dayjs.utc().format('YYYY-MM-DDTHH:mm:00'),
          order: makeId(10),
          shortLink: false,
          type: 'now',
          tags: [],
          posts: valid,
        },
        'API',
        false,
        'missed_slot'
      );
    } catch (err) {
      this._logger.warn(
        `missed slot: post not written org=${brand.id} error=${(err as Error)?.name ?? 'unknown'}`
      );
    }
  }

  // The post text the text generator writes from the brand's last posts (newest first); null when it wrote none.
  private async write(contents: string[]) {
    const list = contents
      .map((content, index) =>
        MISSED_SLOT_POST_LINE.replace('{number}', String(index + 1)).replace(
          '{text}',
          postContentPlainText(content).trim()
        )
      )
      .join('\n');
    const options = await this._openaiService.generatePosts(
      MISSED_SLOT_REQUEST.replace('{posts}', list)
    );
    const single = (options as { post?: unknown }[][]).find(
      (option) => option.length === 1 && typeof option[0]?.post === 'string' && option[0].post.trim()
    );
    return single ? (single[0].post as string).trim() : null;
  }

  // The brand's posting times (minutes after midnight UTC), those its channels have set.
  private postingTimes(channels: { postingTimes: string }[]) {
    const times = new Set<number>();
    for (const channel of channels) {
      try {
        for (const entry of JSON.parse(channel.postingTimes) as { time: number }[]) {
          if (Number.isInteger(entry?.time) && entry.time >= 0 && entry.time < 1440) {
            times.add(entry.time);
          }
        }
      } catch {
        // a channel whose times cannot be read has none
      }
    }
    return [...times].sort((a, b) => a - b);
  }

  // The slots around `now`. A slot runs from one posting time to the next; the day's `perDay` earliest times are its
  // slots. A brand with no posting times has `perDay` slots from 09:00 local, one every 12 / perDay hours, each as long
  // as that step; local is the brand's time zone, else UTC.
  slotWindows(times: number[], perDay: number, timeZone: string, now: Date): SlotWindow[] {
    if (perDay < 1) {
      return [];
    }
    if (times.length) {
      const midnight = now.getTime() - (now.getTime() % DAY_MS);
      const starts: number[] = [];
      for (let day = -2; day <= 1; day += 1) {
        for (const time of times.slice(0, perDay)) {
          starts.push(midnight + day * DAY_MS + time * MINUTE_MS);
        }
      }
      return starts.slice(0, -1).map((start, index) => ({
        start: new Date(start),
        end: new Date(starts[index + 1]),
      }));
    }
    const step = (FALLBACK_SPAN_HOURS * HOUR_MS) / perDay;
    const today = localToday(now, timeZone);
    const windows: SlotWindow[] = [];
    for (const day of [addDays(today, -1), today]) {
      const [year, month, date] = day.split('-').map(Number);
      const wall = Date.UTC(year, month - 1, date) + FALLBACK_START_MINUTE * MINUTE_MS;
      const first = zoneOffsetMinutes(new Date(wall), timeZone);
      const start = wall - zoneOffsetMinutes(new Date(wall - first * MINUTE_MS), timeZone) * MINUTE_MS;
      for (let slot = 0; slot < perDay; slot += 1) {
        windows.push({
          start: new Date(start + slot * step),
          end: new Date(start + (slot + 1) * step),
        });
      }
    }
    return windows;
  }

  // The slots of a Schedule Plan: from each of its times (`starts`, ascending) to the next; a local day keeps only its
  // `perDay` earliest times.
  planWindows(starts: Date[], perDay: number, timeZone: string): SlotWindow[] {
    if (perDay < 1) {
      return [];
    }
    const used = new Map<string, number>();
    const kept = starts.filter((start) => {
      const day = localToday(start, timeZone);
      const count = used.get(day) ?? 0;
      used.set(day, count + 1);
      return count < perDay;
    });
    return kept.slice(0, -1).map((start, index) => ({ start, end: kept[index + 1] }));
  }

  // The latest slot whose end passed within the grace time, or null.
  dueSlot(windows: SlotWindow[], now: Date): SlotWindow | null {
    const due = windows
      .filter(
        (window) =>
          window.end.getTime() <= now.getTime() &&
          window.end.getTime() > now.getTime() - SLOT_GRACE_MS
      )
      .sort((a, b) => b.end.getTime() - a.end.getTime());
    return due[0] ?? null;
  }
}

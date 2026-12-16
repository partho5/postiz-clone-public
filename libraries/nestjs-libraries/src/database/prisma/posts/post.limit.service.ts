import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { uniq } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import dayjs from 'dayjs';
import { PostLimitRepository } from '@gitroom/nestjs-libraries/database/prisma/posts/post.limit.repository';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  AiChargingService,
  editChargeKey,
} from '@gitroom/nestjs-libraries/database/prisma/credits/ai/ai.charging.service';
import {
  addDays,
  localToday,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.rules';
import { BRAND_DEFAULT_TIMEZONE } from '@gitroom/nestjs-libraries/dtos/brands/brand.profile.schema';

const HOUR_MS = 60 * 60 * 1000;
// A local day is at most 24 hours from the instant it is read at; rows are fetched with a margin and then
// kept or dropped by their local day.
const DAY_MARGIN_MS = 36 * HOUR_MS;
// How many days after a full one are looked at for the next day with room.
const LOOKAHEAD_DAYS = 366;

// What one save of posts asks the limit about.
export interface PostLimitRequest {
  // A draft is not a post yet and an update only edits saved posts: neither is refused or counted, but both keep
  // the batch and the paid edit
  type: 'draft' | 'schedule' | 'now' | 'update';
  // When the posts publish (what the rows will store as their publish date)
  date: string | Date;
  // The AI edit the request publishes, when the client names one (R27)
  aiEditId?: string | null;
  // One entry per channel written: the channel and the group of the saved post it edits, if any
  entries: { group?: string; integrationId: string }[];
  // Where the posts come from when not the calendar; a missed-slot post never counts (R26)
  source?: string | null;
}

// What the rows of a request are stamped with.
export interface PostStamp {
  // The AI edit whose paid posting these rows are (they do not count toward the day), or null
  aiEditId: string | null;
  // The batch of each entry: the saved post's own when it edits one, else one shared by the new entries
  batchIds: string[];
}

@Injectable()
export class PostLimitService {
  constructor(
    private _postLimitRepository: PostLimitRepository,
    private _accountsService: AccountsService,
    private _pricingService: PricingService,
    private _aiChargingService: AiChargingService
  ) {}

  // Decides whether a save may go on (R26, R27) and says what to stamp on its rows. Refuses with
  // 402 NO_POSTING, DAILY_POST_LIMIT or PLATFORM_LIMIT.
  async check(orgId: string, request: PostLimitRequest): Promise<PostStamp> {
    const groups = uniq(
      request.entries.map((entry) => entry.group).filter((group): group is string => !!group)
    );
    const rows = groups.length
      ? await this._postLimitRepository.rowsOfGroups(orgId, groups)
      : [];
    const rowOf = new Map(rows.map((row) => [row.group, row]));
    const fresh = uuidv4();
    const batchIds = request.entries.map((entry) => {
      const row = entry.group ? rowOf.get(entry.group) : undefined;
      return row ? row.batchId ?? row.group : fresh;
    });
    const stamp: PostStamp = { aiEditId: null, batchIds };

    // A missed-slot post, new or edited, never counts
    const missedSlot =
      request.source === 'missed_slot' ||
      (rows.length > 0 && rows.every((row) => row.source === 'missed_slot'));
    if (missedSlot) {
      return stamp;
    }

    const accountId = await this._accountsService.getAccountIdForOrganization(orgId);
    const account = await this._accountsService.getAccountById(accountId);
    const planKey = account!.planKey;
    const limit = this._pricingService.postsPerDay(planKey);
    const channels = uniq(request.entries.map((entry) => entry.integrationId));

    // The edit a saved post already publishes stays its edit when it is saved again
    const aiEditId = request.aiEditId ?? rows.find((row) => row.aiEditId)?.aiEditId ?? null;
    // A draft is not a post yet, and an update of saved posts keeps their state: neither is refused
    const notPosting =
      request.type === 'draft' ||
      (request.type === 'update' &&
        request.entries.every((entry) => entry.group && rowOf.has(entry.group)));
    if (notPosting) {
      const paid = aiEditId && (await this.paidEdit(accountId, aiEditId, channels, groups)) === 'ok';
      return { ...stamp, aiEditId: paid ? aiEditId : null };
    }
    if (aiEditId) {
      const verdict = await this.paidEdit(accountId, aiEditId, channels, groups);
      if (verdict === 'ok') {
        return { ...stamp, aiEditId };
      }
      // A plan that posts treats it as a post like any other; Free has nothing else to post with
      if (limit === 0) {
        throw this.refusal(
          verdict === 'channels' ? 'PLATFORM_LIMIT' : 'NO_POSTING',
          verdict === 'channels'
            ? {
                limit: this._pricingService.platformLimit(planKey),
                used: channels.length,
                message: this._pricingService.editPostRefusal('channels'),
              }
            : {
                message:
                  verdict === 'posted'
                    ? this._pricingService.editPostRefusal('posted')
                    : this._pricingService.noPostingText(),
              }
        );
      }
    }

    if (limit === 0) {
      throw this.refusal('NO_POSTING', { message: this._pricingService.noPostingText() });
    }

    await this.checkDay(orgId, accountId, limit, request.date, batchIds);
    return stamp;
  }

  // The day counter (C9): posts used today, the limit and when the day ends, in the workspace's time zone.
  async today(orgId: string, now = new Date()) {
    const accountId = await this._accountsService.getAccountIdForOrganization(orgId);
    const account = await this._accountsService.getAccountById(accountId);
    const timezone = await this.timezone(orgId);
    const day = localToday(now, timezone);
    const units = await this.unitsByDay(accountId, now, timezone);
    return {
      used: (units.get(day) ?? new Set()).size,
      limit: this._pricingService.postsPerDay(account!.planKey),
      resetsAt: this.dayStart(addDays(day, 1), timezone),
    };
  }

  // The local days (YYYY-MM-DD, in the workspace's time zone) from the day of `from` and `daysAhead` days on that
  // already hold as many posts as the plan allows a day; none when the plan posts nothing (every day is refused then).
  async fullDays(orgId: string, from: Date, daysAhead: number) {
    const accountId = await this._accountsService.getAccountIdForOrganization(orgId);
    const account = await this._accountsService.getAccountById(accountId);
    const limit = this._pricingService.postsPerDay(account!.planKey);
    if (limit === 0) {
      return new Set<string>();
    }
    const days = await this.unitsByDay(accountId, from, await this.timezone(orgId), daysAhead);
    return new Set(
      [...days.entries()].filter(([, used]) => used.size >= limit).map(([day]) => day)
    );
  }

  // Whether an AI edit of the account was paid for and may be posted to these channels (R27): finished, its
  // charge committed, no more channels than a paid edit reaches, none of them already carrying it.
  private async paidEdit(
    accountId: string,
    aiEditId: string,
    channels: string[],
    groups: string[]
  ): Promise<'ok' | 'invalid' | 'channels' | 'posted'> {
    const edit = await this._postLimitRepository.editOf(accountId, aiEditId);
    if (
      !edit ||
      !(await this._aiChargingService.isCommitted(edit.organizationId, editChargeKey(edit)))
    ) {
      return 'invalid';
    }
    if (channels.length > this._pricingService.posting().freePaidEditPlatforms) {
      return 'channels';
    }
    const posted = await this._postLimitRepository.channelsWithEdit(aiEditId, channels, groups);
    return posted.length ? 'posted' : 'ok';
  }

  // Refuses with 402 DAILY_POST_LIMIT when the posts (counted once per batch) do not fit the day.
  private async checkDay(
    orgId: string,
    accountId: string,
    limit: number,
    date: string | Date,
    batchIds: string[]
  ) {
    const timezone = await this.timezone(orgId);
    const publishDate = dayjs(date).toDate();
    const day = localToday(publishDate, timezone);
    const days = await this.unitsByDay(accountId, publishDate, timezone, LOOKAHEAD_DAYS);
    const used = days.get(day) ?? new Set<string>();
    const needed = uniq(batchIds).filter((batchId) => !used.has(batchId)).length;
    if (needed === 0 || used.size + needed <= limit) {
      return;
    }

    let nextFreeDay = addDays(day, LOOKAHEAD_DAYS + 1);
    for (let n = 1; n <= LOOKAHEAD_DAYS; n++) {
      const candidate = addDays(day, n);
      if ((days.get(candidate)?.size ?? 0) + needed <= limit) {
        nextFreeDay = candidate;
        break;
      }
    }
    throw this.refusal('DAILY_POST_LIMIT', {
      limit,
      day,
      nextFreeDay,
      message: this._pricingService.dayLimitText(
        nextFreeDay,
        day === localToday(new Date(), timezone)
      ),
    });
  }

  // The posts that use up a day, as the set of batches per local day (YYYY-MM-DD), from the day of `from` and
  // `daysAhead` days on.
  private async unitsByDay(
    accountId: string,
    from: Date,
    timezone: string,
    daysAhead = 0
  ) {
    const rows = await this._postLimitRepository.countedBetween(
      accountId,
      new Date(from.getTime() - DAY_MARGIN_MS),
      new Date(from.getTime() + DAY_MARGIN_MS + daysAhead * 24 * HOUR_MS)
    );
    const days = new Map<string, Set<string>>();
    for (const row of rows) {
      const day = localToday(row.publishDate, timezone);
      days.set(day, (days.get(day) ?? new Set()).add(row.batchId ?? row.group));
    }
    return days;
  }

  // The time zone days are read in: the workspace's, else UTC (R26).
  private async timezone(orgId: string) {
    return (await this._postLimitRepository.timezone(orgId)) ?? BRAND_DEFAULT_TIMEZONE;
  }

  // The offset of a time zone at an instant, in minutes; a zone this runtime does not know reads as UTC.
  private offsetMinutes(instant: Date, timeZone: string): number {
    try {
      const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
        .formatToParts(instant)
        .find((part) => part.type === 'timeZoneName')?.value;
      const match = /([+-])(\d{2}):(\d{2})/.exec(name ?? '');
      return match ? (match[1] === '-' ? -1 : 1) * (+match[2] * 60 + +match[3]) : 0;
    } catch {
      return 0;
    }
  }

  // The first instant of a local day (YYYY-MM-DD) as an ISO time with its offset, e.g. 2026-12-09T00:00:00+06:00.
  private dayStart(day: string, timeZone: string): string {
    const [year, month, date] = day.split('-').map(Number);
    const wall = Date.UTC(year, month - 1, date);
    const first = this.offsetMinutes(new Date(wall), timeZone);
    const offset = this.offsetMinutes(new Date(wall - first * 60 * 1000), timeZone);
    const pad = (n: number) => String(Math.floor(n)).padStart(2, '0');
    const hours = pad(Math.abs(offset) / 60);
    const minutes = pad(Math.abs(offset) % 60);
    return `${day}T00:00:00${offset < 0 ? '-' : '+'}${hours}:${minutes}`;
  }

  private refusal(code: string, fields: Record<string, unknown>) {
    return new HttpException(
      { statusCode: HttpStatus.PAYMENT_REQUIRED, code, ...fields },
      HttpStatus.PAYMENT_REQUIRED
    );
  }
}

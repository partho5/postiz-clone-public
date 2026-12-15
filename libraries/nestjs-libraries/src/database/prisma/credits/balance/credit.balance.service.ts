// Videos balance and history (contracts C3 and C4): what an account can still spend, in videos, and what
// happened to it. Credits stay inside; every number a user reads is a count of Advanced videos.
import { HttpException, Injectable } from '@nestjs/common';
import { CreditBucketType, CreditEntryKind } from '@prisma/client';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { EDIT_LEVELS, EditLevel } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { CreditBalanceRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.repository';

export type BalanceGroupKind =
  | 'this_month'
  | 'carry_over'
  | 'extra'
  | 'single'
  | 'trial';

export interface BalanceGroup {
  whole: number;
  until: string | null;
  kind: BalanceGroupKind;
}

// GET /videos/balance (C3)
export interface BalanceView {
  whole: number;
  exact: number;
  plan: string;
  planName: string;
  postTier: number;
  groups: BalanceGroup[];
  trialLeft: number;
  extraUnitPriceCents: number;
  nextCharge: { cents: number; at: string } | null;
  cancelAtPeriodEnd: boolean;
}

export type HistoryKind =
  | 'used'
  | 'given_back'
  | 'plan'
  | 'bought'
  | 'trial'
  | 'expired';

// The level of an AI edit as the user reads it: the server's `heavy` is Advanced.
export type HistoryLevel = 'basic' | 'standard' | 'advanced';

export interface HistoryItem {
  at: string;
  kind: HistoryKind;
  // The exact decimal; kept for app versions that read it. Clients that show a number use `count`.
  videos: number;
  // The whole number of Advanced videos the row shows: never a fraction (see `countOf`).
  count: number;
  // The AI edit a used / given_back row belongs to.
  editId?: string;
  level?: HistoryLevel;
  title?: string;
  length?: string;
  pending?: boolean;
  priceCents?: number;
}

// GET /videos/history (C4)
export interface HistoryPage {
  items: HistoryItem[];
  nextCursor: string | null;
}

// Items on one page of the history.
export const HISTORY_PAGE_SIZE = 30;
// Entries read for one page. Several entries make one item (a charge that took from two buckets), so more
// than a page is read; the last item is left for the next page when the read may have cut it.
const HISTORY_READ = HISTORY_PAGE_SIZE * 2 + 1;

// The group a bucket of each type falls in; a PLAN bucket is `this_month` or `carry_over` (see `planGroup`).
// A refund bucket (credits given back after theirs ran out) is spendable like an extra video.
const GROUP_OF: Record<
  Exclude<CreditBucketType, 'PLAN'>,
  Exclude<BalanceGroupKind, 'this_month' | 'carry_over'>
> = {
  EXTRA: 'extra',
  SINGLE: 'single',
  TRIAL: 'trial',
  REFUND: 'extra',
  REVERSAL: 'extra',
};

// What a grant into a bucket of each type is called in the history; a bucket type that is not a gift or a
// purchase (refund, reversal) has no grant line.
const GRANT_KIND: Partial<Record<CreditBucketType, HistoryKind>> = {
  PLAN: 'plan',
  EXTRA: 'bought',
  SINGLE: 'bought',
  TRIAL: 'trial',
};

// A day as `2027-01-31`.
const day = (date: Date) => date.toISOString().slice(0, 10);

// Seconds as the user reads a length: `2:10`, or `1:02:03` from an hour.
const clock = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${minutes}:${rest}`;
};

// The AI edit a charge was made for (`metadata.editId`, set by the reserve), or null.
const editIdOf = (metadata: unknown) => {
  const id = (metadata as { editId?: unknown } | null)?.editId;
  return typeof id === 'string' && id ? id : null;
};

// The level of an AI edit when the pricing file knows it, else undefined.
const knownLevel = (level: string | undefined) =>
  (EDIT_LEVELS as readonly string[]).includes(level ?? '')
    ? (level as EditLevel)
    : undefined;

// A level as the user reads it: the server's `heavy` is Advanced.
const shownLevel = (level: EditLevel): HistoryLevel =>
  level === 'heavy' ? 'advanced' : level;

@Injectable()
export class CreditBalanceService {
  constructor(
    private _accountsService: AccountsService,
    private _pricingService: PricingService,
    private _creditBalanceRepository: CreditBalanceRepository
  ) {}

  // Credits in one Advanced video: the unit every count is shown in.
  private video() {
    return this._pricingService.levelCredits('heavy');
  }

  // The videos in an amount of credits, to one decimal and never rounded up, so the user never sees more than
  // they have.
  private exact(credits: number) {
    return Math.floor((credits * 10) / this.video()) / 10;
  }

  // The balance of the workspace's account: spendable videos, in groups by kind and end date, the plan, the free
  // edits left, what an extra video costs and the next charge.
  async view(organizationId: string): Promise<BalanceView> {
    const accountId = await this._accountsService.getAccountIdForOrganization(
      organizationId
    );
    const now = new Date();
    const [account, buckets, subscription] = await Promise.all([
      this._accountsService.getAccountById(accountId),
      this._creditBalanceRepository.buckets(accountId, now),
      this._creditBalanceRepository.subscription(accountId),
    ]);
    if (!account) {
      throw new HttpException('Account not found', 404);
    }
    const plan = this._pricingService.requirePlan(account.planKey);
    const video = this.video();

    // The PLAN buckets of the period being billed now are `this_month`, older ones `carry_over`. The period is
    // the subscription's own; without a live subscription every plan bucket left is a carry-over.
    const live =
      !!subscription && this._pricingService.subscriptionLive(subscription, now);
    const periodOf = (b: (typeof buckets)[number]) =>
      (b.periodStart ?? b.createdAt).getTime();
    const newestPlan = Math.max(
      0,
      ...buckets.filter((b) => b.type === 'PLAN').map(periodOf)
    );
    const currentFrom = subscription?.periodStart?.getTime() ?? newestPlan;
    const planGroup = (b: (typeof buckets)[number]): BalanceGroupKind =>
      live && periodOf(b) >= currentFrom ? 'this_month' : 'carry_over';

    const credits = new Map<string, { credits: number; group: BalanceGroup }>();
    let total = 0;
    let trial = 0;
    for (const bucket of buckets) {
      total += bucket.remaining;
      if (bucket.type === 'TRIAL') {
        trial += bucket.remaining;
      }
      const kind =
        bucket.type === 'PLAN' ? planGroup(bucket) : GROUP_OF[bucket.type];
      const until = bucket.expiresAt ? day(bucket.expiresAt) : null;
      const key = `${kind}|${until}`;
      const held = credits.get(key) ?? {
        credits: 0,
        group: { whole: 0, until, kind },
      };
      held.credits += bucket.remaining;
      credits.set(key, held);
    }
    // a group holding less than one whole video is not listed; the exact total still counts it
    const groups = [...credits.values()]
      .map(({ credits: held, group }) => ({
        ...group,
        whole: Math.floor(held / video),
      }))
      .filter((group) => group.whole > 0);

    // An extra video costs the rate of the plan this month (R7), or the price of one video bought alone.
    const extraUnitPriceCents = this._pricingService.videoRate(
      subscription,
      now
    ).unitPriceCents;

    // A plan that is ending charges nothing more; a move to a cheaper plan charges its price from the next period
    const movingTo =
      subscription?.pendingPlanKey &&
      subscription.pendingPlanKey !== subscription.planKey
        ? this._pricingService.plan(subscription.pendingPlanKey)
        : undefined;
    const nextCharge =
      subscription?.status === 'ACTIVE' &&
      !subscription.cancelAtPeriodEnd &&
      subscription.currentPeriodEnd
        ? {
            cents: movingTo?.priceCents ?? subscription.lockedPriceCents,
            at: day(subscription.currentPeriodEnd),
          }
        : null;

    return {
      whole: Math.floor(total / video),
      exact: this.exact(total),
      plan: plan.key,
      planName: plan.name,
      postTier: plan.postTier,
      groups,
      trialLeft: Math.floor(trial / video),
      extraUnitPriceCents,
      nextCharge,
      cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
    };
  }

  // One page of what happened to the workspace's videos, newest first. A charge that took from several buckets
  // is one item; a failed edit shows `used` and then `given_back`. Cursor = the id of the last entry shown.
  async history(organizationId: string, cursor?: string): Promise<HistoryPage> {
    const accountId = await this._accountsService.getAccountIdForOrganization(
      organizationId
    );
    const entries = await this._creditBalanceRepository.entries(
      accountId,
      organizationId,
      cursor || undefined,
      HISTORY_READ
    );

    // Entries that belong together (the same charge and kind, side by side) become one item.
    type Row = {
      kind: HistoryKind;
      at: Date;
      credits: number;
      lastEntryId: string;
      pending?: boolean;
      editId: string | null;
      priceCents: number | null;
      ledgerId: string | null;
    };
    const rows: Row[] = [];
    for (const entry of entries) {
      const kind = this.kindOf(entry);
      if (!kind) {
        // not shown, but read: the page ends after it all the same
        const last = rows[rows.length - 1];
        if (last) {
          last.lastEntryId = entry.id;
        }
        continue;
      }
      const credits = Math.abs(entry.delta);
      const last = rows[rows.length - 1];
      if (
        last &&
        entry.ledgerId &&
        last.ledgerId === entry.ledgerId &&
        last.kind === kind
      ) {
        last.credits += credits;
        last.lastEntryId = entry.id;
        continue;
      }
      rows.push({
        kind,
        at: entry.createdAt,
        credits,
        lastEntryId: entry.id,
        pending:
          kind === 'used' ? entry.ledger?.status === 'RESERVED' : undefined,
        editId: editIdOf(entry.ledger?.metadata),
        priceCents: entry.bucket.unitPriceCents,
        ledgerId: entry.ledgerId,
      });
    }

    // The read may have ended inside the last item; it is left for the next page.
    const more = entries.length === HISTORY_READ;
    if (more) {
      rows.pop();
    }
    const page = rows.slice(0, HISTORY_PAGE_SIZE);
    const hasNext = more || rows.length > page.length;

    const edits = await this.editsOf(organizationId, [
      ...new Set(page.flatMap((row) => (row.editId ? [row.editId] : []))),
    ]);
    const items = page.map((row): HistoryItem => {
      const edit = row.editId ? edits.get(row.editId) : undefined;
      const level = knownLevel(edit?.level);
      const ofEdit = row.kind === 'used' || row.kind === 'given_back';
      return {
        at: row.at.toISOString(),
        kind: row.kind,
        videos: row.credits / this.video(),
        count: this.countOf(row.kind, row.credits, level),
        ...(row.editId && ofEdit ? { editId: row.editId } : {}),
        ...(level && ofEdit ? { level: shownLevel(level) } : {}),
        ...(edit?.title ? { title: edit.title } : {}),
        ...(edit ? { length: clock(edit.seconds) } : {}),
        ...(row.pending !== undefined ? { pending: row.pending } : {}),
        ...(row.priceCents !== null &&
        (row.kind === 'plan' || row.kind === 'bought')
          ? {
              priceCents: Math.round(
                (row.priceCents * row.credits) / this.video()
              ),
            }
          : {}),
      };
    });
    return {
      items,
      nextCursor:
        hasNext && page.length ? page[page.length - 1].lastEntryId : null,
    };
  }

  // The whole number of videos a history row shows, always counted in Advanced videos.
  // - used / given_back of a known edit: its charge blocks. The charge is `editBlocks(seconds)` blocks at
  //   `levelCredits(level)` each (ai.charging.service `priced`, price = the level's credits), so
  //   credits / levelCredits(level) is the blocks of that level; at least 1 while credits are charged.
  // - used / given_back whose edit is gone or whose level is unknown: credits / video(), at least 1.
  // - plan / bought / trial: credits / video(), rounded; expired: rounded down (a row of 0 is still sent).
  private countOf(kind: HistoryKind, credits: number, level?: EditLevel) {
    if (kind === 'expired') {
      return Math.floor(credits / this.video());
    }
    if (kind === 'used' || kind === 'given_back') {
      const unit = level ? this._pricingService.levelCredits(level) : this.video();
      return credits > 0 ? Math.max(1, Math.round(credits / unit)) : 0;
    }
    return Math.round(credits / this.video());
  }

  // What a money movement is called in the history, or null for a movement the history does not show.
  private kindOf(entry: {
    kind: CreditEntryKind;
    delta: number;
    createdAt: Date;
    ledgerId: string | null;
    ledger: unknown;
    bucket: { type: CreditBucketType; expiresAt: Date | null };
  }): HistoryKind | null {
    if (entry.kind === 'GRANT') {
      return GRANT_KIND[entry.bucket.type] ?? null;
    }
    if (entry.kind === 'RESERVE' && entry.ledger) {
      return 'used';
    }
    if (entry.kind === 'RELEASE' && entry.ledger) {
      return 'given_back';
    }
    // The write-off of a bucket that ran out is an ADJUST stamped at or after its end date; the removal of a
    // reversed payment is stamped before it.
    if (
      entry.kind === 'ADJUST' &&
      !entry.ledgerId &&
      entry.delta < 0 &&
      entry.bucket.expiresAt &&
      entry.createdAt >= entry.bucket.expiresAt
    ) {
      return 'expired';
    }
    return null;
  }

  // Title (the caption's), length (seconds) and level of AI edits, by edit id; an edit that is gone is not in the map.
  private async editsOf(organizationId: string, ids: string[]) {
    const found = new Map<
      string,
      { title: string | null; seconds: number; level: string }
    >();
    if (!ids.length) {
      return found;
    }
    const edits = await this._creditBalanceRepository.edits(
      organizationId,
      ids
    );
    const captionIds = edits.flatMap((e) =>
      e.aiCaptionId ? [e.aiCaptionId] : []
    );
    const titles = new Map(
      (captionIds.length
        ? await this._creditBalanceRepository.captionTitles(
            organizationId,
            captionIds
          )
        : []
      ).map((c) => [c.id, c.title as string])
    );
    for (const edit of edits) {
      found.set(edit.id, {
        title: edit.aiCaptionId ? titles.get(edit.aiCaptionId) ?? null : null,
        seconds: edit.sourceSeconds,
        level: edit.level,
      });
    }
    return found;
  }
}

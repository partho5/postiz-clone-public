// Pricing config: syncs the pricing file into the database at start-up and
// serves every tunable value of the pricing file (plans, levels, video rules, free allowances, features).
import {
  HttpException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { CreditAction, CreditUnit } from '@prisma/client';
import dayjs from 'dayjs';
import { z } from 'zod';
import {
  EDIT_LEVELS,
  EditLevel,
  FEATURE_KEYS,
  FeatureKey,
  DEFAULT_PLAN_KEY,
  FREE_TOOL_KEYS,
  PLAN_KEYS,
  PlanKey,
  PostTier,
  PRICING,
  PricingConfig,
  PricingPlan,
  RENAMED_PLAN_KEYS,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import {
  PricingRepository,
  SyncedAction,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';

// The pricing file is invalid; the process must not start with it.
export class PricingConfigError extends Error {}

export interface PricingSyncReport {
  created: string[];
  repriced: { key: string; version: number }[];
  removed: string[];
}

// GET /pricing: the whole pricing file for the website, without the action registry (no PayPal ids are in the file).
export interface PricingView {
  currency: PricingConfig['currency'];
  plans: (PricingPlan & {
    perVideoCents: number | null;
    // The card's words: the big number, its unit and the price sentence
    big: string;
    unit: string;
    priceText: string;
  })[];
  levels: PricingConfig['levels'];
  video: PricingConfig['video'];
  free: PricingConfig['free'];
  features: PricingConfig['features'];
  switches: PricingConfig['switches'];
  posting: PricingConfig['posting'];
  teamsNote: string;
  // The single-video sentence of the footer and the documentation page's sentences that hold a number
  singleVideoText: string;
  docs: {
    levelsText: string;
    lengthText: string;
    carryOverText: string;
    singleValidText: string;
    freeToolsText: string;
    freeEditsText: string;
  };
}

// One card of the Plans sheet (C1): the plan's display values, all read from the pricing file.
export interface CataloguePlan {
  key: PlanKey;
  name: string;
  big: string;
  unit: string;
  priceCents: number;
  priceText: string;
  perVideoText?: string;
  recommended: boolean;
  benefits: string[];
}

// The Plans sheet (C1): the edit plans, the post plans, the single-video sentence and the account's own plan.
export interface PlansCatalogue {
  editPlans: (CataloguePlan & { perVideoText: string })[];
  postPlans: CataloguePlan[];
  singleVideoText: string;
  currentKey: PlanKey;
}

// How often one action's sync re-reads after another process changed it first.
const SYNC_ATTEMPTS = 5;

const keyFormat = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const amount = z.number().int().nonnegative();
const positive = z.number().int().positive();
const postTier = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
const planSchema = z
  .object({
    key: z.enum(PLAN_KEYS),
    name: z.string().min(1),
    kind: z.enum(['free', 'post', 'edit']),
    priceCents: amount,
    platforms: amount.nullable(),
    postsPerDay: amount,
    postTier,
    videos: amount,
    recommended: z.boolean().optional(),
    benefits: z.array(z.string().min(1)),
  })
  .strict();
const pricingSchema = z
  .object({
    currency: z.literal('USD'),
    actions: z.array(
      z
        .object({
          key: z.string().regex(keyFormat),
          cost: amount,
          unit: z.nativeEnum(CreditUnit),
          description: z.string(),
        })
        .strict()
    ),
    plans: z.array(planSchema),
    levels: z
      .object({ basic: positive, standard: positive, heavy: positive })
      .strict(),
    video: z
      .object({
        blockSeconds: positive,
        toleranceRatio: z.number().min(0).lt(1),
        singlePriceCents: positive,
        singleValidDays: positive,
        extrasStep: positive,
        singleStep: positive,
        buyMax: positive,
        carryOverPeriods: amount,
        singleFeatures: z.array(z.enum(FEATURE_KEYS)),
      })
      .strict(),
    free: z
      .object({
        aiEditVideos: amount,
        toolRecordings: amount,
        tools: z.array(z.enum(FREE_TOOL_KEYS)),
      })
      .strict(),
    features: z.record(z.string(), postTier),
    switches: z
      .object({
        aiImage: z.boolean(),
        aiVideo: z.boolean(),
        clipping: z.boolean(),
        missedSlot: z.boolean(),
      })
      .strict(),
    posting: z.object({ freePaidEditPlatforms: positive }).strict(),
    platformLimit: z
      .object({
        text: z.string().includes('{limit}'),
        nextText: z.string().includes('{plan}').includes('{count}'),
        nextAllText: z.string().includes('{plan}'),
      })
      .strict(),
    postLimit: z
      .object({
        noPostingText: z.string().includes('{price}'),
        todayText: z.string().includes('{day}'),
        dayText: z.string().includes('{day}'),
        editChannelsText: z.string().includes('{limit}'),
        editPostedText: z.string().min(1),
      })
      .strict(),
    teamsNote: z.string().min(1),
    permissions: z
      .object({
        refusals: z.record(z.string(), z.string().includes('{plan}')),
        switchedOff: z
          .object({
            aiImage: z.string().min(1),
            aiVideo: z.string().min(1),
            clipping: z.string().min(1),
          })
          .strict(),
      })
      .strict(),
    catalogue: z
      .object({
        editUnit: z.string().min(1),
        postUnit: z.string().min(1),
        allPlatforms: z.string().min(1),
        freeBig: z.string().min(1),
        freeUnit: z.string().min(1),
        priceText: z.string().includes('{price}'),
        perVideoText: z.string().includes('{price}'),
        singleVideoText: z.string().includes('{price}'),
      })
      .strict(),
    docs: z
      .object({
        levelsText: z
          .string()
          .includes('{advanced}')
          .includes('{standard}')
          .includes('{basic}'),
        lengthText: z.string().includes('{minutes}'),
        carryOverText: z
          .object({
            one: z.string().includes('{count}'),
            many: z.string().includes('{count}'),
          })
          .strict(),
        singleValidText: z.string().includes('{days}'),
        freeToolsText: z.string().includes('{count}'),
        freeEditsText: z.string().includes('{count}'),
      })
      .strict(),
    billing: z
      .object({
        cancelText: z.string().includes('{date}'),
        upText: z
          .string()
          .includes('{pay}')
          .includes('{videos}')
          .includes('{date}')
          .includes('{next}'),
        upNoVideosText: z
          .string()
          .includes('{pay}')
          .includes('{date}')
          .includes('{next}'),
        downText: z
          .string()
          .includes('{date}')
          .includes('{plan}')
          .includes('{next}'),
        keepText: z
          .string()
          .includes('{date}')
          .includes('{plan}')
          .includes('{next}'),
        moreVideos: z
          .object({
            one: z.string().includes('{count}'),
            many: z.string().includes('{count}'),
          })
          .strict(),
        samePlanText: z.string().min(1),
        toFreeText: z.string().min(1),
      })
      .strict(),
    buying: z
      .object({
        extraText: z.string().includes('{plan}').includes('{price}'),
        singleText: z.string().includes('{price}').includes('{days}'),
        orderText: z
          .object({
            one: z.string().includes('{count}'),
            many: z.string().includes('{count}'),
          })
          .strict(),
        countText: z.string().includes('{max}'),
      })
      .strict(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const problem = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

    const seenActions = new Set<string>();
    config.actions.forEach((action, index) => {
      if (seenActions.has(action.key)) {
        problem(['actions', index, 'key'], `Duplicate key ${action.key}`);
      }
      seenActions.add(action.key);
    });

    // Every plan key is listed once.
    const seenPlans = new Set<string>();
    config.plans.forEach((plan, index) => {
      if (seenPlans.has(plan.key)) {
        problem(['plans', index, 'key'], `Duplicate key ${plan.key}`);
      }
      seenPlans.add(plan.key);
      if (plan.kind === 'free' && (plan.priceCents !== 0 || plan.videos !== 0)) {
        problem(['plans', index], 'The free plan costs nothing and has no videos');
      }
      if (plan.kind === 'post' && plan.videos !== 0) {
        problem(['plans', index, 'videos'], 'A post plan has no videos');
      }
      if (plan.kind === 'edit' && (plan.videos <= 0 || plan.priceCents <= 0)) {
        problem(['plans', index], 'An edit plan has a price and videos');
      }
    });
    for (const key of PLAN_KEYS) {
      if (!seenPlans.has(key)) {
        problem(['plans', key], `Missing plan ${key}`);
      }
    }

    // A cheaper level never costs more than a richer one.
    if (!(config.levels.basic <= config.levels.standard && config.levels.standard <= config.levels.heavy)) {
      problem(['levels'], 'Levels must rise from basic to heavy');
    }

    // Every feature has a post tier, and every feature of the file is a known one.
    const known: readonly string[] = FEATURE_KEYS;
    for (const feature of Object.keys(config.features)) {
      if (!known.includes(feature)) {
        problem(['features', feature], `Unknown feature ${feature}`);
      }
    }
    for (const feature of FEATURE_KEYS) {
      if (!(feature in config.features)) {
        problem(['features', feature], `Missing feature ${feature}`);
      }
      if (!(feature in config.permissions.refusals)) {
        problem(['permissions', 'refusals', feature], `Missing refusal of ${feature}`);
      }
    }
  });

// Checks the pricing file; throws PricingConfigError naming every problem.
const validatePricing = (config: PricingConfig): PricingConfig => {
  const result = pricingSchema.safeParse(config);
  if (!result.success) {
    throw new PricingConfigError(
      'Invalid pricing config: ' +
        result.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; ')
    );
  }
  if (!config.plans.some((plan) => plan.key === DEFAULT_PLAN_KEY)) {
    throw new PricingConfigError(
      `Invalid pricing config: DEFAULT_PLAN_KEY ${DEFAULT_PLAN_KEY} is not a plan`
    );
  }
  return config;
};

@Injectable()
export class PricingService implements OnModuleInit {
  private readonly _logger = new Logger(PricingService.name);

  constructor(private _pricingRepository: PricingRepository) {
    // Checked while the module is built, so an invalid file stops every process.
    validatePricing(PRICING);
  }

  // Syncs the pricing file at start-up and logs what changed, if anything.
  async onModuleInit() {
    const report = await this.sync();
    const changes =
      report.created.length + report.repriced.length + report.removed.length;
    if (changes) {
      this._logger.log(`Pricing synced: ${JSON.stringify(report)}`);
    }
  }

  // Brings the database in line with the pricing file and reports what changed.
  async sync(): Promise<PricingSyncReport> {
    const config = validatePricing(PRICING);
    const report: PricingSyncReport = {
      created: [],
      repriced: [],
      removed: [],
    };

    const stored = await this._pricingRepository.listActions();
    for (const action of config.actions) {
      await this.syncAction(
        {
          key: action.key,
          cost: action.cost,
          unit: action.unit,
          description: action.description,
        },
        report
      );
    }

    const fileKeys = new Set(config.actions.map((action) => action.key));
    const removed = stored
      .map((action) => action.key)
      .filter((key) => !fileKeys.has(key));
    if (removed.length) {
      await this._pricingRepository.removeActions(removed);
      report.removed = removed;
    }
    return report;
  }

  // The currency every price is in.
  currency() {
    return PRICING.currency;
  }

  // Every plan, from the lowest rank to the highest.
  plans(): PricingPlan[] {
    return [...PRICING.plans].sort(
      (a, b) => a.postTier - b.postTier || a.priceCents - b.priceCents
    );
  }

  // The plans that cost money: the ones with a PayPal plan behind them.
  paidPlans(): PricingPlan[] {
    return this.plans().filter((plan) => plan.priceCents > 0);
  }

  // The plan a key names, following a rename; undefined for a key that is no plan.
  plan(key: string): PricingPlan | undefined {
    const current = RENAMED_PLAN_KEYS[key] ?? key;
    return PRICING.plans.find((plan) => plan.key === current);
  }

  // The plan key to use for a stored one. A plan that is gone counts as the default plan, so stored data never fails a request.
  currentKey(stored: string): PlanKey {
    const plan = this.plan(stored);
    if (!plan) {
      this._logger.error(
        `unknown plan "${stored}" is treated as ${DEFAULT_PLAN_KEY}; if it was renamed, add it to RENAMED_PLAN_KEYS`
      );
      return DEFAULT_PLAN_KEY;
    }
    return plan.key;
  }

  // The plan of a stored key or of a key from code; never fails (see `currentKey`).
  requirePlan(key: string): PricingPlan {
    return this.plan(this.currentKey(key))!;
  }

  // The cheapest plan of a post tier, or undefined when the tier has none.
  planByTier(tier: PostTier): PricingPlan | undefined {
    return this.plans().find((plan) => plan.postTier === tier);
  }

  // Position of a plan in `plans()`: 0 for FREE, higher for a richer plan (by post tier, then price).
  planRank(planKey: string): number {
    const current = this.currentKey(planKey);
    return this.plans().findIndex((plan) => plan.key === current);
  }

  // What one video of a plan costs, rounded down to the cent (R7); null for a plan without videos.
  perVideoCents(planKey: string): number | null {
    const plan = this.requirePlan(planKey);
    return plan.videos > 0 ? Math.floor(plan.priceCents / plan.videos) : null;
  }

  // Credits one video costs at a level (R3).
  levelCredits(level: EditLevel): number {
    return PRICING.levels[level];
  }

  // The AI edit levels in the order the pricing file rises.
  levels(): readonly EditLevel[] {
    return EDIT_LEVELS;
  }

  // The rules of a video: its block length, tolerance, single-video price and validity, picker steps, carry-over.
  video(): PricingConfig['video'] {
    return PRICING.video;
  }

  // The free allowances: AI edit videos once and recordings per tool.
  free(): PricingConfig['free'] {
    return PRICING.free;
  }

  // Each gateable feature with the lowest post tier that unlocks it, as the pricing file lists them.
  features(): Record<FeatureKey, PostTier> {
    return PRICING.features;
  }

  // The feature switches (AI image, AI video, clipping, missed-slot posting).
  switches(): PricingConfig['switches'] {
    return PRICING.switches;
  }

  // The posting rules outside a plan.
  posting(): PricingConfig['posting'] {
    return PRICING.posting;
  }

  // How many accounts a plan connects in total (R25); null is no limit. Free connects only the accounts that
  // publish a video it paid for or got free (R27).
  platformLimit(planKey: string): number | null {
    const plan = this.requirePlan(planKey);
    return plan.kind === 'free' ? PRICING.posting.freePaidEditPlatforms : plan.platforms;
  }

  // The refusal sentence of a plan over its platform limit (R25): the limit, then the next richer plan that
  // connects more, when there is one.
  platformRefusal(planKey: string): string {
    const words = PRICING.platformLimit;
    const limit = this.platformLimit(planKey);
    const plans = this.plans();
    const next = plans
      .slice(this.planRank(planKey) + 1)
      .find((plan) => {
        const connects = this.platformLimit(plan.key);
        return connects === null || (limit !== null && connects > limit);
      });
    const nextConnects = next ? this.platformLimit(next.key) : null;
    const nextText = !next
      ? ''
      : ' ' +
        (nextConnects === null ? words.nextAllText : words.nextText)
          .replace('{plan}', next.name)
          .replace('{count}', String(nextConnects));
    return words.text.replace('{limit}', String(limit)) + nextText;
  }

  // How many posts a day a plan allows (R26); 0 is no posting of its own (Free).
  postsPerDay(planKey: string): number {
    return this.requirePlan(planKey).postsPerDay;
  }

  // The refusal sentence of a plan that does not post (R29): posting starts with the cheapest plan that does.
  noPostingText(): string {
    const cheapest = Math.min(
      ...this.paidPlans()
        .filter((plan) => plan.postsPerDay > 0)
        .map((plan) => plan.priceCents)
    );
    return PRICING.postLimit.noPostingText.replace('{price}', this.money(cheapest));
  }

  // The refusal sentence of a day that is full (R26): `day` is the next day with room, as YYYY-MM-DD; `isToday`
  // picks the wording for the day the user is on.
  dayLimitText(day: string, isToday: boolean): string {
    const words = PRICING.postLimit;
    return (isToday ? words.todayText : words.dayText).replace(
      '{day}',
      this.dateText(new Date(`${day}T00:00:00Z`))
    );
  }

  // The refusal sentences of an AI-edited video that cannot be posted as asked (R27).
  editPostRefusal(reason: 'channels' | 'posted'): string {
    const words = PRICING.postLimit;
    return reason === 'channels'
      ? words.editChannelsText.replace('{limit}', String(PRICING.posting.freePaidEditPlatforms))
      : words.editPostedText;
  }

  // The note under the Teams plan.
  teamsNote() {
    return PRICING.teamsNote;
  }

  // Every feature a plan grants, the free ones included: those whose post tier is at or below the plan's.
  featuresFor(planKey: string): FeatureKey[] {
    const { postTier: tier } = this.requirePlan(planKey);
    return FEATURE_KEYS.filter((feature) => PRICING.features[feature] <= tier);
  }

  // The refusal of a feature the plan lacks (R29, R30): the lowest plan that has it, and one sentence naming it.
  featureRefusal(feature: FeatureKey) {
    const requiredPlan = this.requiredPlan(feature);
    return {
      code: 'FEATURE_NOT_IN_PLAN' as const,
      feature,
      requiredPlan,
      message: PRICING.permissions.refusals[feature].replace(
        '{plan}',
        this.requirePlan(requiredPlan).name
      ),
    };
  }

  // Refuses (403 FEATURE_UNAVAILABLE) a generator the server keeps switched off: AI pictures, AI videos, clipping.
  assertSwitch(name: 'aiImage' | 'aiVideo' | 'clipping') {
    if (!PRICING.switches[name]) {
      throw new HttpException(
        {
          statusCode: 403,
          code: 'FEATURE_UNAVAILABLE',
          switch: name,
          message: PRICING.permissions.switchedOff[name],
        },
        403
      );
    }
  }

  // The features a valid single video unlocks on any plan (R22).
  singleFeatures(): readonly FeatureKey[] {
    return PRICING.video.singleFeatures;
  }

  // An amount of the currency as the user reads it: whole dollars without cents, otherwise with them.
  money(cents: number): string {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: PRICING.currency,
      minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
  }

  // What a subscriber gets of a plan (R16, R17): the lower of the price they signed up at and today's, and
  // the higher of the video count they signed up for and today's. A plan no longer in the file keeps what
  // was locked.
  effectivePlan(subscription: {
    planKey: string;
    lockedPriceCents: number;
    lockedVideos: number;
  }): { priceCents: number; videos: number } {
    const plan = this.plan(subscription.planKey);
    return {
      priceCents: plan
        ? Math.min(subscription.lockedPriceCents, plan.priceCents)
        : subscription.lockedPriceCents,
      videos: plan
        ? Math.max(subscription.lockedVideos, plan.videos)
        : subscription.lockedVideos,
    };
  }

  // Whether a subscription still gives its plan: active, or cancelled with the paid period not over.
  subscriptionLive(
    subscription: { status: string; currentPeriodEnd: Date | null },
    now: Date = new Date()
  ): boolean {
    return (
      subscription.status === 'ACTIVE' ||
      (!!subscription.currentPeriodEnd && subscription.currentPeriodEnd > now)
    );
  }

  // What one extra video costs now (R7, R8): on a live plan with videos, the price paid for this period
  // (what the sale and any upgrade of the period cost, capped at the plan's price today) over the plan's
  // videos, rounded down to the cent; with no such plan, the price of one video bought alone. The balance
  // and the quote both ask here, so they never differ.
  videoRate(
    subscription: {
      planKey: string;
      status: string;
      currentPeriodEnd: Date | null;
      lockedPriceCents: number;
      lockedVideos: number;
      pricePaidCents: number | null;
    } | null,
    now: Date = new Date()
  ): { kind: 'extra' | 'single'; unitPriceCents: number } {
    const effective = subscription && this.effectivePlan(subscription);
    if (
      !subscription ||
      !effective ||
      effective.videos < 1 ||
      !this.subscriptionLive(subscription, now)
    ) {
      return { kind: 'single', unitPriceCents: PRICING.video.singlePriceCents };
    }
    const paid = Math.min(
      subscription.pricePaidCents ?? effective.priceCents,
      effective.priceCents
    );
    return {
      kind: 'extra',
      unitPriceCents: Math.floor(paid / effective.videos),
    };
  }

  // The day videos given in the period that ends on `periodEnd` are usable until (R11): the end of the next
  // period; without a period end, a period from now.
  carryOverEnd(periodEnd: Date | null): Date {
    return dayjs(periodEnd ?? undefined)
      .add(PRICING.video.carryOverPeriods, 'month')
      .toDate();
  }

  // The sentence under the picker for videos bought: a plan's own rate (R7) or the price of a single video (R8).
  buyText(kind: 'extra' | 'single', unitPriceCents: number, planName: string) {
    const words = PRICING.buying;
    return (kind === 'extra' ? words.extraText : words.singleText)
      .replace('{plan}', planName)
      .replace('{price}', this.money(unitPriceCents))
      .replace('{days}', String(PRICING.video.singleValidDays));
  }

  // What the PayPal order of bought videos is called, as "3 videos".
  orderText(count: number): string {
    return (
      count === 1 ? PRICING.buying.orderText.one : PRICING.buying.orderText.many
    ).replace('{count}', String(count));
  }

  // The refusal sentence for a number of videos outside what one purchase can hold.
  countRefusal(): string {
    return PRICING.buying.countText.replace('{max}', String(PRICING.video.buyMax));
  }

  // A day as the user reads it in a sentence, e.g. "3 Jan" (UTC, like every date the API sends).
  dateText(date: Date): string {
    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    }).format(date);
  }

  // The sentence after a cancel: the plan runs until `date`.
  cancelText(date: Date): string {
    return PRICING.billing.cancelText.replace('{date}', this.dateText(date));
  }

  // The sentence that tells what a change of plan costs and gives (C6): an upgrade is paid now (R9), a
  // downgrade moves on `date` (R10), and `keep` ends a scheduled move down. `nextCents` is charged from `date`.
  changeText(
    kind: 'up' | 'down' | 'keep',
    change: {
      payNowCents: number;
      videosNow: number;
      nextCents: number;
      planName: string;
      date: Date;
    }
  ): string {
    const words = PRICING.billing;
    const next = this.money(change.nextCents);
    const day = this.dateText(change.date);
    if (kind !== 'up') {
      return (kind === 'down' ? words.downText : words.keepText)
        .replace('{date}', day)
        .replace('{plan}', change.planName)
        .replace('{next}', next);
    }
    const videos = (
      change.videosNow === 1 ? words.moreVideos.one : words.moreVideos.many
    ).replace('{count}', String(change.videosNow));
    return (change.videosNow > 0 ? words.upText : words.upNoVideosText)
      .replace('{pay}', this.money(change.payNowCents))
      .replace('{videos}', videos)
      .replace('{date}', day)
      .replace('{next}', next);
  }

  // The refusal sentence for a change to the plan the account is already on, or to Free.
  changeRefusal(reason: 'same' | 'free'): string {
    return reason === 'same'
      ? PRICING.billing.samePlanText
      : PRICING.billing.toFreeText;
  }

  // The Plans sheet for an account on `currentKey` (C1), built from the pricing file alone. The free plan is
  // not a card: the sheet says "You're on Free" itself.
  catalogue(currentKey: PlanKey): PlansCatalogue {
    const words = PRICING.catalogue;
    const priceText = (cents: number) =>
      words.priceText.replace('{price}', this.money(cents));
    return {
      editPlans: this.plans()
        .filter((plan) => plan.kind === 'edit')
        .map((plan) => ({
          key: plan.key,
          name: plan.name,
          big: String(plan.videos),
          unit: words.editUnit,
          priceCents: plan.priceCents,
          priceText: priceText(plan.priceCents),
          perVideoText: words.perVideoText.replace(
            '{price}',
            this.money(this.perVideoCents(plan.key)!)
          ),
          recommended: !!plan.recommended,
          benefits: plan.benefits,
        })),
      postPlans: this.plans()
        .filter((plan) => plan.kind === 'post')
        .map((plan) => ({
          key: plan.key,
          name: plan.name,
          big: plan.platforms === null ? words.allPlatforms : String(plan.platforms),
          unit: words.postUnit,
          priceCents: plan.priceCents,
          priceText: priceText(plan.priceCents),
          recommended: !!plan.recommended,
          benefits: plan.benefits,
        })),
      singleVideoText: this.singleVideoText(),
      currentKey,
    };
  }

  // The cheapest plan that grants a feature: FREE for a free one.
  requiredPlan(feature: FeatureKey): PlanKey {
    return this.planByTier(PRICING.features[feature])!.key;
  }

  // The whole pricing file for the website (C11).
  view(): PricingView {
    return {
      currency: PRICING.currency,
      plans: this.plans().map((plan) => ({
        ...plan,
        perVideoCents: this.perVideoCents(plan.key),
        ...this.cardWords(plan),
      })),
      levels: PRICING.levels,
      video: PRICING.video,
      free: PRICING.free,
      features: PRICING.features,
      switches: PRICING.switches,
      posting: PRICING.posting,
      teamsNote: PRICING.teamsNote,
      singleVideoText: this.singleVideoText(),
      docs: this.docsText(),
    };
  }

  // The big number, its unit and the price sentence of a plan's card (the website).
  private cardWords(plan: PricingPlan) {
    const words = PRICING.catalogue;
    const free = plan.kind === 'free';
    return {
      big: free
        ? words.freeBig
        : plan.kind === 'edit'
          ? String(plan.videos)
          : plan.platforms === null
            ? words.allPlatforms
            : String(plan.platforms),
      unit: free
        ? words.freeUnit
        : plan.kind === 'edit'
          ? words.editUnit
          : words.postUnit,
      priceText: words.priceText.replace('{price}', this.money(plan.priceCents)),
    };
  }

  // The sentence about buying one video on its own.
  private singleVideoText(): string {
    return PRICING.catalogue.singleVideoText.replace(
      '{price}',
      this.money(PRICING.video.singlePriceCents)
    );
  }

  // The documentation page's sentences that hold a number, filled from the file (R2, R5, R11, R12, R19, R21).
  private docsText() {
    const words = PRICING.docs;
    const used = (level: EditLevel) =>
      String(Number((PRICING.levels[level] / PRICING.levels.heavy).toFixed(2)));
    const carry = PRICING.video.carryOverPeriods;
    return {
      levelsText: words.levelsText
        .replace('{advanced}', used('heavy'))
        .replace('{standard}', used('standard'))
        .replace('{basic}', used('basic')),
      lengthText: words.lengthText
        .split('{minutes}')
        .join(String(PRICING.video.blockSeconds / 60)),
      carryOverText: (carry === 1
        ? words.carryOverText.one
        : words.carryOverText.many
      ).replace('{count}', String(carry)),
      singleValidText: words.singleValidText.replace(
        '{days}',
        String(PRICING.video.singleValidDays)
      ),
      freeToolsText: words.freeToolsText.replace(
        '{count}',
        String(PRICING.free.toolRecordings)
      ),
      freeEditsText: words.freeEditsText.replace(
        '{count}',
        String(PRICING.free.aiEditVideos)
      ),
    };
  }

  // Creates or reprices one action to match the file; a concurrent sync that got
  // there first is re-read, so each change bumps the version once.
  private async syncAction(action: SyncedAction, report: PricingSyncReport) {
    for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt++) {
      const stored = await this._pricingRepository.getAction(action.key);
      if (!stored) {
        if (await this._pricingRepository.createAction(action)) {
          report.created.push(action.key);
          return;
        }
        continue;
      }
      if (this.samePrice(action, stored)) {
        if (stored.description !== action.description) {
          await this._pricingRepository.describeAction(
            action.key,
            action.description
          );
        }
        return;
      }
      const version = await this._pricingRepository.repriceAction(
        action,
        stored.version
      );
      if (version !== null) {
        report.repriced.push({ key: action.key, version });
        return;
      }
    }
    throw new Error(`Pricing sync could not settle action ${action.key}`);
  }

  // True when the registry already charges what the file says (description aside).
  private samePrice(file: SyncedAction, stored: CreditAction) {
    return file.cost === stored.cost && file.unit === stored.unit;
  }
}

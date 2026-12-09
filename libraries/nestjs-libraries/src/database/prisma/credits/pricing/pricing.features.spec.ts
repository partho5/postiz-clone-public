// api.entitlements (E1) and the pricing getters: the plans, their rank and per-video price, the feature map and the
// switches of the pricing file. Needs no database: the service is built with a stand-in repository and each test
// edits a copy of the file.
import { HttpException } from '@nestjs/common';
import {
  PricingConfigError,
  PricingService,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import {
  FEATURE_KEYS,
  PRICING,
  PricingConfig,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

// The file under test is a copy each test may edit; the checked-in values stay in FILE.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config',
  () => {
    const actual = jest.requireActual(
      '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
    );
    return { ...actual, PRICING: structuredClone(actual.PRICING) };
  }
);
const FILE: PricingConfig = jest.requireActual(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
).PRICING;

const build = () => new PricingService({} as any);

const PLAN_ORDER = [
  'FREE',
  'POST_1',
  'POST_2',
  'POST_5',
  'EDIT_1W',
  'EDIT_2W',
  'EDIT_4W',
  'EDIT_DAILY',
  'EDIT_TEAMS',
];

describe('api.entitlements: pricing features', () => {
  afterEach(() => {
    Object.assign(PRICING, structuredClone(FILE));
  });

  describe('feature map', () => {
    it('holds the starting map and serves it as it is', () => {
      expect(build().features()).toEqual({
        pen: 1,
        board: 1,
        website_slide: 1,
        youtube_slide: 1,
        bg_replace: 1,
        bg_custom: 1,
        ai_post_text: 1,
        calendar: 1,
        analytics: 1,
        content_plan: 1,
        auto_publish: 1,
        ai_agent: 2,
        missed_slot: 2,
        team_members: 3,
        api: 3,
        webhooks: 3,
        plugs: 3,
      });
    });

    it('reads a change of the file directly', () => {
      PRICING.features.api = 2;

      expect(build().features().api).toBe(2);
    });
  });

  describe('plans', () => {
    it('lists every plan from the lowest rank to the highest: post tier, then price', () => {
      expect(build().plans().map((plan) => plan.key)).toEqual(PLAN_ORDER);
    });

    it('ranks in that order, and ignores the order the file lists them in', () => {
      PRICING.plans.reverse();
      const pricing = build();

      expect(PLAN_ORDER.map((key) => pricing.planRank(key))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it('keeps FREE out of the paid plans and finds a plan by key', () => {
      const pricing = build();

      expect(pricing.paidPlans().map((plan) => plan.key)).toEqual(PLAN_ORDER.slice(1));
      expect(pricing.plan('EDIT_2W')).toEqual(FILE.plans.find((plan) => plan.key === 'EDIT_2W'));
      expect(pricing.plan('GOLD')).toBeUndefined();
      expect(pricing.currency()).toBe('USD');
    });

    it('finds the cheapest plan of a post tier', () => {
      const pricing = build();

      expect(pricing.planByTier(0)!.key).toBe('FREE');
      expect(pricing.planByTier(1)!.key).toBe('POST_1');
      expect(pricing.planByTier(2)!.key).toBe('POST_2');
      expect(pricing.planByTier(3)!.key).toBe('POST_5');
    });

    it('fails on a plan it does not know', () => {
      const pricing = build();

      expect(() => pricing.planRank('ENTERPRISE')).toThrow(HttpException);
      expect(() => pricing.planRank('')).toThrow(HttpException);
      expect(() => pricing.featuresFor('ENTERPRISE')).toThrow(HttpException);
      expect(() => pricing.perVideoCents('ENTERPRISE')).toThrow(HttpException);
    });
  });

  describe('price of one video', () => {
    it.each([
      ['EDIT_1W', 975],
      ['EDIT_2W', 862],
      ['EDIT_4W', 800],
      ['EDIT_DAILY', 700],
      ['EDIT_TEAMS', 500],
    ])('%s costs %d cents a video, rounded down to the cent', (key, cents) => {
      expect(build().perVideoCents(key)).toBe(cents);
    });

    it('is null for the free and post plans, which have no videos', () => {
      const pricing = build();

      expect(pricing.perVideoCents('FREE')).toBeNull();
      expect(pricing.perVideoCents('POST_5')).toBeNull();
    });

    it('follows a price change of the file', () => {
      PRICING.plans.find((plan) => plan.key === 'EDIT_2W')!.priceCents = 7000;

      expect(build().perVideoCents('EDIT_2W')).toBe(875);
    });
  });

  describe('levels, video rules, free allowances, switches', () => {
    it('serve the values of the file', () => {
      const pricing = build();

      expect(pricing.levelCredits('basic')).toBe(700);
      expect(pricing.levelCredits('standard')).toBe(800);
      expect(pricing.levelCredits('heavy')).toBe(1000);
      expect(pricing.video()).toEqual(FILE.video);
      expect(pricing.free()).toEqual(FILE.free);
      expect(pricing.switches()).toEqual(FILE.switches);
      expect(pricing.posting()).toEqual(FILE.posting);
      expect(pricing.teamsNote()).toBe(FILE.teamsNote);
    });

    it('read a change of the file directly', () => {
      PRICING.levels.basic = 600;
      PRICING.video.singlePriceCents = 1200;
      PRICING.switches.clipping = true;

      const pricing = build();

      expect(pricing.levelCredits('basic')).toBe(600);
      expect(pricing.video().singlePriceCents).toBe(1200);
      expect(pricing.switches().clipping).toBe(true);
    });
  });

  describe('featuresFor', () => {
    it('grants every feature whose post tier is at or below the plan', () => {
      const pricing = build();
      const tier1 = FEATURE_KEYS.filter((feature) => FILE.features[feature] <= 1);
      const tier2 = FEATURE_KEYS.filter((feature) => FILE.features[feature] <= 2);

      expect(pricing.featuresFor('FREE')).toEqual([]);
      expect(pricing.featuresFor('POST_1')).toEqual(tier1);
      expect(pricing.featuresFor('POST_2')).toEqual(tier2);
      expect(pricing.featuresFor('POST_5')).toEqual([...FEATURE_KEYS]);
      for (const key of PLAN_ORDER.slice(4)) {
        expect(pricing.featuresFor(key)).toEqual([...FEATURE_KEYS]);
      }
    });

    it('moves a feature to another plan with one edit of the file', () => {
      const pricing = build();
      PRICING.features.bg_custom = 3;
      PRICING.features.api = 0;

      expect(pricing.featuresFor('POST_2')).not.toContain('bg_custom');
      expect(pricing.featuresFor('POST_5')).toContain('bg_custom');
      expect(pricing.featuresFor('FREE')).toContain('api');
    });

    it('names the cheapest plan that grants a feature', () => {
      const pricing = build();

      expect(pricing.requiredPlan('calendar')).toBe('POST_1');
      expect(pricing.requiredPlan('ai_agent')).toBe('POST_2');
      expect(pricing.requiredPlan('team_members')).toBe('POST_5');
      PRICING.features.calendar = 0;
      expect(pricing.requiredPlan('calendar')).toBe('FREE');
    });
  });

  describe('single videos (R22)', () => {
    it('unlock the five tools and the custom background, as the file lists them', () => {
      expect(build().singleFeatures()).toEqual([
        'pen',
        'board',
        'website_slide',
        'youtube_slide',
        'bg_replace',
        'bg_custom',
      ]);
    });
  });

  describe('money', () => {
    it.each([
      [0, '$0'],
      [500, '$5'],
      [3900, '$39'],
      [975, '$9.75'],
      [862, '$8.62'],
      [21000, '$210'],
    ])('writes %d cents as %s', (cents, text) => {
      expect(build().money(cents)).toBe(text);
    });
  });

  describe('catalogue (the Plans sheet)', () => {
    it('lists the edit plans in rank order with big number, unit, price, per-video price and benefits', () => {
      const { editPlans } = build().catalogue('FREE');

      expect(editPlans.map((p) => p.key)).toEqual(PLAN_ORDER.slice(4));
      expect(editPlans.map((p) => [p.big, p.unit, p.priceCents, p.priceText, p.perVideoText])).toEqual([
        ['4', 'videos a month', 3900, '$39 a month', '$9.75 a video'],
        ['8', 'videos a month', 6900, '$69 a month', '$8.62 a video'],
        ['15', 'videos a month', 12000, '$120 a month', '$8 a video'],
        ['30', 'videos a month', 21000, '$210 a month', '$7 a video'],
        ['100', 'videos a month', 50000, '$500 a month', '$5 a video'],
      ]);
      expect(editPlans.map((p) => p.name)).toEqual([
        'Once a week',
        'Twice a week',
        '3–4 times a week',
        'Every day',
        'Teams',
      ]);
      expect(editPlans.map((p) => p.recommended)).toEqual([false, false, true, false, false]);
      for (const plan of editPlans) {
        expect(plan.benefits).toEqual(FILE.plans.find((f) => f.key === plan.key)!.benefits);
      }
    });

    it('lists the paid post plans with their platforms, "All" for no limit, and no per-video price', () => {
      const { postPlans } = build().catalogue('FREE');

      expect(postPlans.map((p) => [p.key, p.name, p.big, p.unit, p.priceCents, p.priceText, p.recommended])).toEqual([
        ['POST_1', 'Once a day', '5', 'platforms', 500, '$5 a month', false],
        ['POST_2', 'Twice a day', '10', 'platforms', 1000, '$10 a month', false],
        ['POST_5', '5 times a day', 'All', 'platforms', 1500, '$15 a month', false],
      ]);
      for (const plan of postPlans) {
        expect(plan).not.toHaveProperty('perVideoText');
      }
    });

    it('has no card for the free plan, and names the account plan and the single-video sentence', () => {
      const catalogue = build().catalogue('EDIT_2W');

      expect([...catalogue.editPlans, ...catalogue.postPlans].map((p) => p.key)).not.toContain('FREE');
      expect(catalogue.currentKey).toBe('EDIT_2W');
      expect(catalogue.singleVideoText).toBe('Just one video? $10.');
    });

    it('follows the file: a price, a count and a sentence change show at once', () => {
      PRICING.plans.find((p) => p.key === 'EDIT_2W')!.priceCents = 7000;
      PRICING.plans.find((p) => p.key === 'POST_1')!.platforms = 6;
      PRICING.video.singlePriceCents = 1250;
      PRICING.catalogue.singleVideoText = 'One video for {price}.';

      const catalogue = build().catalogue('FREE');

      const two = catalogue.editPlans.find((p) => p.key === 'EDIT_2W')!;
      expect([two.priceText, two.perVideoText]).toEqual(['$70 a month', '$8.75 a video']);
      expect(catalogue.postPlans[0].big).toBe('6');
      expect(catalogue.singleVideoText).toBe('One video for $12.50.');
    });
  });

  describe('effectivePlan (R16, R17)', () => {
    const edit = () => FILE.plans.find((plan) => plan.key === 'EDIT_2W')!;
    const locked = (priceCents: number, videos: number) => ({
      planKey: 'EDIT_2W',
      lockedPriceCents: priceCents,
      lockedVideos: videos,
    });

    it('is what was locked while the file still lists the same price and videos', () => {
      expect(build().effectivePlan(locked(edit().priceCents, edit().videos))).toEqual({
        priceCents: edit().priceCents,
        videos: edit().videos,
      });
    });

    it('takes the lower price: a lower price reaches the subscriber, a higher one does not', () => {
      const lowered = PRICING.plans.find((plan) => plan.key === 'EDIT_2W')!;
      lowered.priceCents = edit().priceCents - 500;
      expect(build().effectivePlan(locked(edit().priceCents, edit().videos)).priceCents).toBe(
        edit().priceCents - 500
      );

      lowered.priceCents = edit().priceCents + 500;
      expect(build().effectivePlan(locked(edit().priceCents, edit().videos)).priceCents).toBe(
        edit().priceCents
      );
    });

    it('takes the higher video count: more videos reach the subscriber, fewer do not', () => {
      const changed = PRICING.plans.find((plan) => plan.key === 'EDIT_2W')!;
      changed.videos = edit().videos + 2;
      expect(build().effectivePlan(locked(edit().priceCents, edit().videos)).videos).toBe(
        edit().videos + 2
      );

      changed.videos = edit().videos - 2;
      expect(build().effectivePlan(locked(edit().priceCents, edit().videos)).videos).toBe(
        edit().videos
      );
    });

    it('keeps what was locked for a plan that left the file', () => {
      PRICING.plans.splice(PRICING.plans.findIndex((plan) => plan.key === 'EDIT_2W'), 1);

      expect(build().effectivePlan(locked(5000, 6))).toEqual({ priceCents: 5000, videos: 6 });
    });
  });

  describe('extra video rate (R7, R8)', () => {
    const live = (over: Record<string, unknown> = {}) => ({
      planKey: 'EDIT_2W',
      status: 'ACTIVE',
      currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000),
      lockedPriceCents: 6900,
      lockedVideos: 8,
      pricePaidCents: 6900 as number | null,
      ...over,
    });

    it('is the price paid this period over the plan\'s videos, rounded down: 6900 / 8 = 862', () => {
      expect(build().videoRate(live())).toEqual({ kind: 'extra', unitPriceCents: 862 });
    });

    it('follows a discounted month: 5900 / 8 = 737', () => {
      expect(build().videoRate(live({ pricePaidCents: 5900 })).unitPriceCents).toBe(737);
    });

    it('uses the plan\'s price when no sale is recorded yet', () => {
      expect(build().videoRate(live({ pricePaidCents: null })).unitPriceCents).toBe(862);
    });

    it('never costs more than the plan\'s price now: a lower price the same month lowers the rate', () => {
      PRICING.plans.find((plan) => plan.key === 'EDIT_2W')!.priceCents = 4000;

      expect(build().videoRate(live()).unitPriceCents).toBe(500);
    });

    it('divides by the videos the subscriber gets (the higher count), so more videos lower the rate', () => {
      PRICING.plans.find((plan) => plan.key === 'EDIT_2W')!.videos = 10;

      expect(build().videoRate(live()).unitPriceCents).toBe(690);
    });

    it('is the price of a single video with no plan, a post plan, or a plan whose period is over', () => {
      const single = { kind: 'single', unitPriceCents: FILE.video.singlePriceCents };

      expect(build().videoRate(null)).toEqual(single);
      expect(build().videoRate(live({ planKey: 'POST_2', lockedVideos: 0 }))).toEqual(single);
      expect(
        build().videoRate(live({ status: 'CANCELLED', currentPeriodEnd: new Date(Date.now() - 1000) }))
      ).toEqual(single);
      expect(build().videoRate(live({ status: 'SUSPENDED', currentPeriodEnd: null }))).toEqual(single);
    });

    it('still gives a cancelled plan its rate while the paid period runs', () => {
      expect(build().videoRate(live({ status: 'CANCELLED' })).kind).toBe('extra');
    });
  });

  describe('buying sentences', () => {
    it('writes the plan and the rate, or the price and the days of a single video, from the file', () => {
      expect(build().buyText('extra', 862, 'Twice a week')).toBe(
        'As per your active plan (Twice a week), you get every extra video for $8.62.'
      );
      expect(build().buyText('single', 1000, '')).toBe(
        'One video: $10. Usable for 90 days. Includes posting.'
      );
    });

    it('names the order in one or many videos, and the most one purchase holds', () => {
      expect(build().orderText(1)).toBe('1 video');
      expect(build().orderText(3)).toBe('3 videos');
      expect(build().countRefusal()).toBe('Choose between 1 and 100 videos.');
    });

    it('ends carried-over videos the number of periods after the period ends', () => {
      expect(build().carryOverEnd(new Date('2027-01-03T00:00:00Z')).getTime()).toBeGreaterThan(
        new Date('2027-02-01T00:00:00Z').getTime()
      );
      PRICING.video.carryOverPeriods = 2;
      expect(build().carryOverEnd(new Date('2027-01-03T12:00:00Z')).getTime()).toBeGreaterThan(
        new Date('2027-03-01T00:00:00Z').getTime()
      );
    });
  });

  describe('cancel sentence', () => {
    it('names the day as "3 Jan" in the sentence of the file', () => {
      expect(build().dateText(new Date('2027-01-03T23:30:00Z'))).toBe('3 Jan');
      expect(build().cancelText(new Date('2027-01-03T23:30:00Z'))).toBe(
        'Your plan runs until 3 Jan. Every video you have stays usable until its date.'
      );
    });

    it('follows a change of the sentence in the file', () => {
      PRICING.billing.cancelText = 'Active to {date}.';

      expect(build().cancelText(new Date('2027-02-28T00:00:00Z'))).toBe('Active to 28 Feb.');
    });

    it('stops the process at start-up when the sentence has no place for the day', () => {
      PRICING.billing.cancelText = 'Your plan runs on.';

      expect(build).toThrow(PricingConfigError);
    });
  });

  describe('change sentences (C6)', () => {
    const day = new Date('2027-01-03T10:00:00Z');
    const change = (over: Partial<Parameters<PricingService['changeText']>[1]> = {}) => ({
      payNowCents: 0,
      videosNow: 0,
      nextCents: 3900,
      planName: 'Once a week',
      date: day,
      ...over,
    });

    it('says what an upgrade costs and gives, with "3 Jan" and whole dollars', () => {
      expect(
        build().changeText('up', change({ payNowCents: 14100, videosNow: 22, nextCents: 21000 }))
      ).toBe('Pay $141 now and get 22 more videos today. From 3 Jan, $210 a month.');
    });

    it('says "1 more video" for one video and leaves videos out for a post plan', () => {
      expect(build().changeText('up', change({ payNowCents: 500, videosNow: 1 }))).toContain(
        'get 1 more video today'
      );
      expect(build().changeText('up', change({ payNowCents: 500, nextCents: 1000 }))).toBe(
        'Pay $5 now. From 3 Jan, $10 a month.'
      );
    });

    it('says a downgrade moves on the date and keeps every video', () => {
      expect(build().changeText('down', change())).toBe(
        'From 3 Jan you move to Once a week, $39 a month. Every video you have stays.'
      );
    });

    it('says the plan stays when a scheduled move is ended', () => {
      expect(build().changeText('keep', change({ nextCents: 6900, planName: 'Twice a week' }))).toBe(
        'You stay on Twice a week. From 3 Jan, $69 a month.'
      );
    });

    it('stops the process at start-up when the upgrade sentence has no place for the videos', () => {
      PRICING.billing.upText = 'Pay {pay} now. From {date}, {next} a month.';

      expect(build).toThrow(PricingConfigError);
    });
  });

  describe('an invalid map', () => {
    const invalid: [string, (config: PricingConfig) => void][] = [
      ['an unknown feature', (c) => ((c.features as any).teleport = 0)],
      ['a missing feature', (c) => delete (c.features as any).plugs],
      ['a tier of 4', (c) => (c.features.api = 4 as any)],
      ['a tier as text', (c) => (c.features.api = 'FREE' as any)],
    ];

    it('is accepted when it is the checked-in one', () => {
      expect(build).not.toThrow();
    });

    it.each(invalid)('with %s stops the process at start-up: the service cannot be built', (_, breakIt) => {
      breakIt(PRICING);

      expect(build).toThrow(PricingConfigError);
    });

    it('names the feature in the error', () => {
      PRICING.features.api = 9 as any;

      expect(build).toThrow(/features\.api/);
    });
  });

  describe('platform limit (R25)', () => {
    it('is the plan\'s platforms; Free gets the paid-edit allowance; null is no limit', () => {
      const service = build();

      expect(PLAN_ORDER.map((key) => service.platformLimit(key))).toEqual([
        FILE.posting.freePaidEditPlatforms,
        5,
        10,
        null,
        null,
        null,
        null,
        null,
        null,
      ]);
    });

    it('follows the file: a changed free allowance changes Free\'s limit', () => {
      PRICING.posting.freePaidEditPlatforms = 2;

      expect(build().platformLimit('FREE')).toBe(2);
    });

    it('names the next plan that connects more, from the file', () => {
      const service = build();

      expect(service.platformRefusal('POST_1')).toBe(
        'Your plan connects up to 5 accounts. Twice a day connects 10.'
      );
      expect(service.platformRefusal('POST_2')).toBe(
        'Your plan connects up to 10 accounts. 5 times a day connects as many as you like.'
      );
      expect(service.platformRefusal('FREE')).toBe(
        'Your plan connects up to 5 accounts. Twice a day connects 10.'
      );
    });

    it('moves the next plan with the file', () => {
      PRICING.plans.find((plan) => plan.key === 'POST_2')!.platforms = 20;

      expect(build().platformRefusal('POST_1')).toBe(
        'Your plan connects up to 5 accounts. Twice a day connects 20.'
      );
    });

    it('says only the limit when no plan connects more', () => {
      PRICING.plans.find((plan) => plan.key === 'POST_5')!.platforms = 10;
      for (const plan of PRICING.plans.filter((p) => p.kind === 'edit')) {
        plan.platforms = 10;
      }

      expect(build().platformRefusal('POST_2')).toBe(
        'Your plan connects up to 10 accounts.'
      );
    });

    it('takes its words from the file', () => {
      PRICING.platformLimit.text = 'Up to {limit} accounts here.';
      PRICING.platformLimit.nextText = '{plan}: {count}.';

      expect(build().platformRefusal('POST_1')).toBe(
        'Up to 5 accounts here. Twice a day: 10.'
      );
    });

    it('never says credit', () => {
      const service = build();

      for (const key of PLAN_ORDER) {
        expect(service.platformRefusal(key).toLowerCase()).not.toContain('credit');
      }
    });

    it.each([
      ['a sentence without {limit}', (c: PricingConfig) => (c.platformLimit.text = 'No room.')],
      ['a next sentence without {count}', (c: PricingConfig) => (c.platformLimit.nextText = '{plan}.')],
      ['an unlimited sentence without {plan}', (c: PricingConfig) => (c.platformLimit.nextAllText = 'All.')],
    ])('with %s stops the process at start-up', (_, breakIt) => {
      breakIt(PRICING);

      expect(build).toThrow(PricingConfigError);
    });
  });

  describe('posting limits (R26, R29)', () => {
    it('is the plan\'s posts a day; Free posts nothing of its own', () => {
      const service = build();

      expect(PLAN_ORDER.map((key) => service.postsPerDay(key))).toEqual([
        0, 1, 2, 5, 5, 5, 5, 5, 5,
      ]);
    });

    it('says posting starts with the cheapest plan that posts, priced from the file', () => {
      const service = build();

      expect(service.noPostingText()).toBe(
        'Posting starts with the $5 plan. An AI-edited video you have can always be posted.'
      );
      PRICING.plans.find((plan) => plan.key === 'POST_1')!.priceCents = 700;

      expect(build().noPostingText()).toBe(
        'Posting starts with the $7 plan. An AI-edited video you have can always be posted.'
      );
    });

    it('names the next free day, in the wording for today or for another day', () => {
      const service = build();

      expect(service.dayLimitText('2026-12-09', true)).toBe(
        "Today's post is used. The next free day is 9 Dec."
      );
      expect(service.dayLimitText('2026-12-09', false)).toBe(
        'No posts are left on that day. The next free day is 9 Dec.'
      );
    });

    it('says how many accounts an edited video reaches, from the file', () => {
      expect(build().editPostRefusal('channels')).toBe(
        'An AI-edited video can be posted to up to 5 accounts.'
      );
      PRICING.posting.freePaidEditPlatforms = 3;

      expect(build().editPostRefusal('channels')).toBe(
        'An AI-edited video can be posted to up to 3 accounts.'
      );
      expect(build().editPostRefusal('posted')).toBe(
        'This video is already posted to one of these accounts.'
      );
    });

    it('never says credit', () => {
      const service = build();

      for (const text of [
        service.noPostingText(),
        service.dayLimitText('2026-12-09', true),
        service.dayLimitText('2026-12-09', false),
        service.editPostRefusal('channels'),
        service.editPostRefusal('posted'),
      ]) {
        expect(text.toLowerCase()).not.toContain('credit');
      }
    });

    it.each([
      ['a no-posting sentence without {price}', (c: PricingConfig) => (c.postLimit.noPostingText = 'No.')],
      ['a today sentence without {day}', (c: PricingConfig) => (c.postLimit.todayText = 'Full.')],
      ['a day sentence without {day}', (c: PricingConfig) => (c.postLimit.dayText = 'Full.')],
      ['an edit sentence without {limit}', (c: PricingConfig) => (c.postLimit.editChannelsText = 'Too many.')],
    ])('with %s stops the process at start-up', (_, breakIt) => {
      breakIt(PRICING);

      expect(build).toThrow(PricingConfigError);
    });
  });
});

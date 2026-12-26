// Pricing config: the one place every tunable money value is edited.
// Start-up syncs it into the database; nothing else is a source of these values.
import { CreditUnit } from '@prisma/client';

// A key is only an id: it says nothing about the plan, so a plan can change its name, price or features without
// changing it. A new plan takes the next number; the order of plans comes from `postTier` and price.
export const PLAN_KEYS = [
  'PLAN_0',
  'PLAN_1',
  'PLAN_2',
  'PLAN_3',
  'PLAN_4',
  'PLAN_5',
  'PLAN_6',
  'PLAN_7',
  'PLAN_8',
] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];

// The plan an account starts on, and the one a stored key that is no plan falls back to. Code never names a plan;
// this is the one place that does. It must be one of the plans below (checked at start-up).
export const DEFAULT_PLAN_KEY: PlanKey = 'PLAN_0';

// Plan keys are stored on accounts, subscriptions and orders. Renaming one means adding `OLD: 'NEW'` here, so what is
// stored keeps working. A stored key that is neither a plan nor listed here counts as FREE.
export const RENAMED_PLAN_KEYS: Record<string, PlanKey> = {};

// Every feature of the FaceCam app and the web a plan can unlock (api.entitlements). A new gateable feature is
// a key here and a line in PRICING.features.
export const FEATURE_KEYS = [
  'pen',
  'board',
  'website_slide',
  'youtube_slide',
  'bg_replace',
  'bg_custom',
  'brand_canvas',
  'ai_post_text',
  'calendar',
  'analytics',
  'content_plan',
  'auto_publish',
  'ai_agent',
  'missed_slot',
  'team_members',
  'api',
  'webhooks',
  'plugs',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

// The tools with a free count per recording (R19); each is also a feature key.
export const FREE_TOOL_KEYS = [
  'pen',
  'board',
  'website_slide',
  'youtube_slide',
  'bg_replace',
  'brand_canvas',
] as const satisfies readonly FeatureKey[];
export type FreeToolKey = (typeof FREE_TOOL_KEYS)[number];

// Free tools whose usage resets on the 1st of each UTC month instead of counting lifetime.
export const MONTHLY_FREE_TOOL_KEYS: readonly FreeToolKey[] = ['brand_canvas'];

// The level of an AI edit; "heavy" is shown to the user as Advanced.
export const EDIT_LEVELS = ['basic', 'standard', 'heavy'] as const;
export type EditLevel = (typeof EDIT_LEVELS)[number];

// The lowest post tier that grants a feature: 0 is free, 1 the $5 plan, 2 the $10 plan, 3 the $15 plan and every edit plan.
export type PostTier = 0 | 1 | 2 | 3;

export interface Plan {
  key: PlanKey;
  name: string;
  kind: 'free' | 'post' | 'edit';
  priceCents: number;
  // Connected accounts in total (R25); null is all of them
  platforms: number | null;
  postsPerDay: number;
  postTier: PostTier;
  // The Advanced count a month (R2); 0 for the free and post plans
  videos: number;
  recommended?: boolean;
  // The lines of the plan's card in display order; a feature the plan lacks is simply absent
  benefits: string[];
}

export interface PricingConfig {
  currency: 'USD';
  actions: {
    key: string;
    cost: number;
    unit: CreditUnit;
    description: string;
  }[];
  plans: Plan[];
  // Credits per video at each level (R3)
  levels: Record<EditLevel, number>;
  video: {
    blockSeconds: number;
    toleranceRatio: number;
    singlePriceCents: number;
    singleValidDays: number;
    extrasStep: number;
    singleStep: number;
    // The most videos one purchase can hold (R7, R8)
    buyMax: number;
    carryOverPeriods: number;
    // The features a valid single video unlocks without a count (R22): the five tools and the custom background
    singleFeatures: readonly FeatureKey[];
  };
  free: {
    aiEditVideos: number;
    toolRecordings: number;
    tools: readonly FreeToolKey[];
  };
  // The lowest post tier that unlocks each feature; a plan grants every feature at or below its own tier
  features: Record<FeatureKey, PostTier>;
  switches: {
    aiImage: boolean;
    aiVideo: boolean;
    clipping: boolean;
    missedSlot: boolean;
  };
  posting: { freePaidEditPlatforms: number };
  // The refusal when a new connected account is over the plan's limit (R25): `{limit}` is replaced by the limit,
  // `{plan}` by the next plan that connects more, `{count}` by what that plan connects; `nextAllText` is used
  // when that plan has no limit
  platformLimit: {
    text: string;
    nextText: string;
    nextAllText: string;
  };
  // The refusals of the daily post limit (R26) and of publishing an AI-edited video (R27): `{price}` is the
  // cheapest plan that posts, `{day}` the next day with room, `{limit}` the accounts one edited video reaches
  postLimit: {
    noPostingText: string;
    todayText: string;
    dayText: string;
    editChannelsText: string;
    editPostedText: string;
  };
  teamsNote: string;
  // The refusals of the permissions (R29, R30): what a request is told when its plan lacks a feature (`{plan}` is
  // replaced by the name of the lowest plan that has it; one sentence for every feature), and when a generator
  // the server keeps switched off is asked for
  permissions: {
    refusals: Record<FeatureKey, string>;
    switchedOff: Record<'aiImage' | 'aiVideo' | 'clipping', string>;
  };
  // The words of the Plans sheet (GET /entitlements); `{price}` is replaced by the amount
  catalogue: {
    editUnit: string;
    postUnit: string;
    allPlatforms: string;
    // The big number and its unit on the free plan's card (the website)
    freeBig: string;
    freeUnit: string;
    priceText: string;
    perVideoText: string;
    singleVideoText: string;
  };
  // The sentences of the documentation page (website) that hold a number; the page's other words are its own.
  // `{advanced}`, `{standard}` and `{basic}` are replaced by the videos one edit at that level uses,
  // `{minutes}` by the minutes one video holds, `{count}` by a number, `{days}` by the days a single video lasts
  docs: {
    levelsText: string;
    lengthText: string;
    carryOverText: { one: string; many: string };
    singleValidText: string;
    freeToolsText: string;
    freeEditsText: string;
  };
  // The sentences of the billing routes: `{date}` is replaced by the day (as "3 Jan"), `{pay}` and `{next}` by
  // an amount (as "$141"), `{videos}` by `moreVideos`, `{count}` by a number, `{plan}` by the plan's name
  billing: {
    cancelText: string;
    // Changing plan: up (R9) with and without videos to get today, down (R10), and keeping the plan
    // after a scheduled move down
    upText: string;
    upNoVideosText: string;
    downText: string;
    keepText: string;
    moreVideos: { one: string; many: string };
    // Refused changes
    samePlanText: string;
    toFreeText: string;
  };
  // The words of buying videos (C5): `{plan}` is replaced by the plan's name, `{price}` by an amount (as
  // "$8.62"), `{days}` by the days a single video lasts, `{count}` by a number, `{max}` by the most videos
  // one purchase can hold
  buying: {
    extraText: string;
    singleText: string;
    orderText: { one: string; many: string };
    countText: string;
  };
}

export type PricingPlan = PricingConfig['plans'][number];

const LEVELS: PricingConfig['levels'] = {
  basic: 700,
  standard: 800,
  heavy: 1000,
};

const FREE: PricingConfig['free'] = {
  aiEditVideos: 3,
  toolRecordings: 3,
  tools: FREE_TOOL_KEYS,
};

// The lines of a plan's card, from the tier it belongs to (the preview's one row order for every card).
const postsADay = (count: number) =>
  count === 1 ? '1 post a day' : `${count} posts a day`;

const postBenefits = (postsPerDay: number, tier: PostTier) => [
  ...(tier >= 1
    ? [
        postsADay(postsPerDay),
        'Post text written for you',
        'A weekly plan of what to say',
        'Calendar and results in one place',
        'Draw on slides, change your background',
      ]
    : [
        `Draw on slides, change your background (${FREE.toolRecordings} recordings each)`,
      ]),
  'Recording, video editor, all sizes',
  ...(tier >= 2 ? ['Miss a day? We post for you', 'AI assistant for your posts'] : []),
  ...(tier >= 3 ? ['Your team and your other tools'] : []),
  ...(tier === 0 ? [`${FREE.aiEditVideos} edited videos, once`] : []),
];

const FREE_PLAN: Plan = {
  key: 'PLAN_0',
  name: 'Free',
  kind: 'free',
  priceCents: 0,
  platforms: 0,
  postsPerDay: 0,
  postTier: 0,
  videos: 0,
  benefits: postBenefits(0, 0),
};

const postPlan = (
  key: PlanKey,
  name: string,
  priceCents: number,
  platforms: number | null,
  postsPerDay: number,
  postTier: PostTier
): Plan => ({
  key,
  name,
  kind: 'post',
  priceCents,
  platforms,
  postsPerDay,
  postTier,
  videos: 0,
  benefits: postBenefits(postsPerDay, postTier),
});

const TOP_POST_PLAN = postPlan('PLAN_3', '5 times a day', 1500, null, 5, 3);

const editPlan = (
  key: PlanKey,
  name: string,
  priceCents: number,
  videos: number,
  recommended = false
): Plan => ({
  key,
  name,
  kind: 'edit',
  priceCents,
  platforms: null,
  postsPerDay: TOP_POST_PLAN.postsPerDay,
  postTier: 3,
  videos,
  ...(recommended ? { recommended } : {}),
  benefits: [
    'All of AI editing',
    'Subtitles in every edited video',
    'Posting included',
    ...TOP_POST_PLAN.benefits,
  ],
});

export const PRICING: PricingConfig = {
  currency: 'USD',
  actions: [
    { key: 'ai.edit.basic', cost: LEVELS.basic, unit: 'ITEM', description: 'AI edit a video at Basic, per video' },
    { key: 'ai.edit.standard', cost: LEVELS.standard, unit: 'ITEM', description: 'AI edit a video at Standard, per video' },
    { key: 'ai.edit.heavy', cost: LEVELS.heavy, unit: 'ITEM', description: 'AI edit a video at Advanced, per video' },
    { key: 'brand.create', cost: 0, unit: 'CALL', description: 'Create a workspace' },
    { key: 'channel.connect', cost: 0, unit: 'CALL', description: 'Connect a channel' },
    { key: 'plan.setup_round', cost: 0, unit: 'CALL', description: 'Plan a business: one question round' },
    { key: 'plan.proposal', cost: 0, unit: 'CALL', description: 'Plan a business: write the plan structure' },
    { key: 'plan.instant', cost: 0, unit: 'CALL', description: "Plan a business: refine the owner's own idea" },
    { key: 'plan.week', cost: 0, unit: 'CALL', description: 'Plan a business: write a week of videos' },
    { key: 'plan.day', cost: 0, unit: 'CALL', description: 'Plan a business: rewrite one video' },
    { key: 'plan.roadmap', cost: 0, unit: 'CALL', description: 'Plan a business: extend the roadmap' },
  ],
  plans: [
    FREE_PLAN,
    postPlan('PLAN_1', 'Once a day', 500, 5, 1, 1),
    postPlan('PLAN_2', 'Twice a day', 1000, 10, 2, 2),
    TOP_POST_PLAN,
    editPlan('PLAN_4', 'Once a week', 3900, 4),
    editPlan('PLAN_5', 'Twice a week', 6900, 8),
    editPlan('PLAN_6', '3 times a week', 12000, 15, true),
    editPlan('PLAN_7', 'Every day', 21000, 30),
    editPlan('PLAN_8', 'Teams', 50000, 100),
  ],
  levels: LEVELS,
  video: {
    blockSeconds: 180,
    toleranceRatio: 0.15,
    singlePriceCents: 1000,
    singleValidDays: 90,
    extrasStep: 3,
    singleStep: 1,
    buyMax: 100,
    carryOverPeriods: 1,
    singleFeatures: [...FREE_TOOL_KEYS, 'bg_custom'],
  },
  free: FREE,
  features: {
    pen: 1,
    board: 1,
    website_slide: 1,
    youtube_slide: 1,
    bg_replace: 1,
    bg_custom: 1,
    brand_canvas: 1,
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
  },
  switches: { aiImage: false, aiVideo: false, clipping: false, missedSlot: true },
  posting: { freePaidEditPlatforms: 5 },
  platformLimit: {
    text: 'Your plan connects up to {limit} accounts.',
    nextText: '{plan} connects {count}.',
    nextAllText: '{plan} connects as many as you like.',
  },
  postLimit: {
    noPostingText:
      'Posting starts with the {price} plan. An AI-edited video you have can always be posted.',
    todayText: "Today's post is used. The next free day is {day}.",
    dayText: 'No posts are left on that day. The next free day is {day}.',
    editChannelsText: 'An AI-edited video can be posted to up to {limit} accounts.',
    editPostedText: 'This video is already posted to one of these accounts.',
  },
  teamsNote: 'Need more than 100? Write to us.',
  permissions: {
    refusals: {
      pen: 'Drawing on slides comes with the {plan} plan and every plan above it.',
      board: 'The whiteboard comes with the {plan} plan and every plan above it.',
      website_slide: 'Website slides come with the {plan} plan and every plan above it.',
      youtube_slide: 'YouTube slides come with the {plan} plan and every plan above it.',
      bg_replace: 'Changing your background comes with the {plan} plan and every plan above it.',
      bg_custom: 'Your own background comes with the {plan} plan and every plan above it.',
      brand_canvas: 'Unlimited Brand Canvas comes with the {plan} plan and every plan above it.',
      ai_post_text: 'Post text written for you comes with the {plan} plan and every plan above it.',
      calendar: 'The calendar comes with the {plan} plan and every plan above it.',
      analytics: 'Results come with the {plan} plan and every plan above it.',
      content_plan: 'The weekly plan comes with the {plan} plan and every plan above it.',
      auto_publish: 'Posting from the app comes with the {plan} plan and every plan above it.',
      ai_agent: 'The AI assistant comes with the {plan} plan and every plan above it.',
      missed_slot: 'Posting for a day you miss comes with the {plan} plan and every plan above it.',
      team_members: 'Team members come with the {plan} plan and every video plan.',
      api: 'The API comes with the {plan} plan and every video plan.',
      webhooks: 'Webhooks come with the {plan} plan and every video plan.',
      plugs: 'Plugs come with the {plan} plan and every video plan.',
    },
    switchedOff: {
      aiImage: 'Making pictures is not available right now.',
      aiVideo: 'Making videos is not available right now.',
      clipping: 'Clipping is not available right now.',
    },
  },
  catalogue: {
    editUnit: 'videos a month',
    postUnit: 'platforms',
    allPlatforms: 'All',
    freeBig: 'Unlimited',
    freeUnit: 'recording',
    priceText: '{price} a month',
    perVideoText: '{price} a video',
    singleVideoText: 'Just one video? {price}.',
  },
  docs: {
    levelsText:
      'Advanced uses {advanced} video, Standard uses {standard} and Basic uses {basic}.',
    lengthText:
      'One video is up to {minutes} minutes of recording. A longer recording counts once for every started {minutes} minutes.',
    carryOverText: {
      one: 'Videos you do not use carry over for {count} month.',
      many: 'Videos you do not use carry over for {count} months.',
    },
    singleValidText: 'A video you buy on its own stays usable for {days} days.',
    freeToolsText:
      'The pen, the drawing board, website slides, YouTube slides and background replace are free for {count} recordings each.',
    freeEditsText:
      'You get {count} AI-edited videos free, once. They never expire.',
  },
  billing: {
    cancelText:
      'Your plan runs until {date}. Every video you have stays usable until its date.',
    upText:
      'Pay {pay} now and get {videos} today. From {date}, {next} a month.',
    upNoVideosText: 'Pay {pay} now. From {date}, {next} a month.',
    downText:
      'From {date} you move to {plan}, {next} a month. Every video you have stays.',
    keepText: 'You stay on {plan}. From {date}, {next} a month.',
    moreVideos: { one: '{count} more video', many: '{count} more videos' },
    samePlanText: 'You are already on this plan.',
    toFreeText: 'To move to Free, cancel your plan.',
  },
  buying: {
    extraText:
      'As per your active plan ({plan}), you get every extra video for {price}.',
    singleText: 'One video: {price}. Usable for {days} days. Includes posting.',
    orderText: { one: '{count} video', many: '{count} videos' },
    countText: 'Choose between 1 and {max} videos.',
  },
};

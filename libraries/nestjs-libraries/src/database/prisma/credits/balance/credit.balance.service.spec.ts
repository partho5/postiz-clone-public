// Videos balance and history (contracts C3 and C4), read through a fake repository: the buckets, the
// subscription and the money movements are given, so what is checked is how they become videos.
import { CreditBalanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { VideosController } from '@gitroom/backend/api/routes/videos.controller';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

const VIDEO = PRICING.levels.heavy;
const DAY = 24 * 60 * 60 * 1000;
const at = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY);

interface BucketRow {
  type: 'PLAN' | 'EXTRA' | 'SINGLE' | 'TRIAL' | 'REFUND' | 'REVERSAL';
  remaining: number;
  expiresAt: Date | null;
  periodStart: Date | null;
  createdAt: Date;
}
const bucket = (
  b: Partial<BucketRow> & Pick<BucketRow, 'type' | 'remaining'>
): BucketRow => ({
  expiresAt: null,
  periodStart: null,
  createdAt: at(-1),
  ...b,
});

interface EntryRow {
  id: string;
  kind: 'GRANT' | 'RESERVE' | 'RELEASE' | 'ADJUST';
  delta: number;
  createdAt: Date;
  ledgerId: string | null;
  ledger: { status: string; metadata: unknown } | null;
  bucket: {
    type: BucketRow['type'];
    expiresAt: Date | null;
    unitPriceCents: number | null;
  };
}
let counter = 0;
const entry = (
  e: Partial<EntryRow> & Pick<EntryRow, 'kind' | 'delta'>
): EntryRow => ({
  id: `entry-${String(++counter).padStart(4, '0')}`,
  createdAt: at(-1),
  ledgerId: null,
  ledger: null,
  bucket: { type: 'PLAN', expiresAt: null, unitPriceCents: null },
  ...e,
});

const subscription = (s: Record<string, unknown> = {}) => ({
  planKey: 'PLAN_5',
  pricePaidCents: null as number | null,
  status: 'ACTIVE',
  currentPeriodEnd: at(20),
  cancelAtPeriodEnd: false,
  lockedPriceCents: 6900,
  lockedVideos: 8,
  periodStart: at(-10),
  ...s,
});

// A service over a fake repository; `entries` answers the page the cursor asks for, newest first.
const build = (data: {
  planKey?: string;
  buckets?: BucketRow[];
  subscription?: ReturnType<typeof subscription> | null;
  entries?: EntryRow[];
  edits?: {
    id: string;
    sourceSeconds: number;
    level: string;
    aiCaptionId: string | null;
  }[];
  titles?: { id: string; title: string }[];
}) => {
  const calls: { entries: unknown[][] } = { entries: [] };
  const repository = {
    buckets: jest.fn(async () => data.buckets ?? []),
    subscription: jest.fn(async () => data.subscription ?? null),
    entries: jest.fn(async (...args: unknown[]) => {
      calls.entries.push(args);
      const [, , cursor, take] = args as [
        string,
        string,
        string | undefined,
        number
      ];
      const all = data.entries ?? [];
      const from = cursor ? all.findIndex((e) => e.id === cursor) + 1 : 0;
      return all.slice(from, from + take);
    }),
    edits: jest.fn(async () => data.edits ?? []),
    captionTitles: jest.fn(async () => data.titles ?? []),
  };
  const accounts = {
    getAccountIdForOrganization: jest.fn(async () => 'account-1'),
    getAccountById: jest.fn(async () => ({
      id: 'account-1',
      planKey: data.planKey ?? 'PLAN_0',
    })),
  };
  const service = new CreditBalanceService(
    accounts as any,
    new PricingService({} as any),
    repository as any
  );
  return { service, repository, calls };
};

describe('CreditBalanceService.view (C3)', () => {
  it('shows an account with 11,300 credits as 11 whole videos and 11.3 exact', async () => {
    const { service } = build({
      planKey: 'PLAN_5',
      buckets: [bucket({ type: 'EXTRA', remaining: 11300, expiresAt: at(40) })],
    });

    const view = await service.view('org-1');

    expect(view.whole).toBe(11);
    expect(view.exact).toBe(11.3);
  });

  it('never rounds up: 11,990 credits are 11.9 videos', async () => {
    const { service } = build({
      buckets: [bucket({ type: 'EXTRA', remaining: 11 * VIDEO + 990 })],
    });

    expect((await service.view('org-1')).exact).toBe(11.9);
  });

  it('counts only what the repository calls spendable and answers zero for nothing', async () => {
    const { service, repository } = build({});

    const view = await service.view('org-1');

    expect(view).toMatchObject({
      whole: 0,
      exact: 0,
      groups: [],
      trialLeft: 0,
      nextCharge: null,
    });
    expect(repository.buckets).toHaveBeenCalledWith(
      'account-1',
      expect.any(Date)
    );
  });

  it('names the plan from the pricing file', async () => {
    const { service } = build({ planKey: 'PLAN_5' });

    expect(await service.view('org-1')).toMatchObject({
      plan: 'PLAN_5',
      planName: 'Twice a week',
      postTier: 3,
    });
  });

  it('groups the plan bucket of this period as this_month and the one before as carry_over, earliest end first', async () => {
    const start = at(-10);
    const sub = subscription({ periodStart: start });
    const { service } = build({
      planKey: 'PLAN_5',
      subscription: sub,
      buckets: [
        bucket({
          type: 'PLAN',
          remaining: 4 * VIDEO,
          expiresAt: at(20),
          periodStart: at(-40),
        }),
        bucket({
          type: 'PLAN',
          remaining: 7 * VIDEO,
          expiresAt: at(50),
          periodStart: start,
        }),
      ],
    });

    const view = await service.view('org-1');

    expect(view.groups).toEqual([
      {
        whole: 4,
        until: at(20).toISOString().slice(0, 10),
        kind: 'carry_over',
      },
      {
        whole: 7,
        until: at(50).toISOString().slice(0, 10),
        kind: 'this_month',
      },
    ]);
  });

  it('calls every plan bucket a carry-over once the subscription has ended', async () => {
    const { service } = build({
      subscription: subscription({
        status: 'CANCELLED',
        currentPeriodEnd: at(-2),
      }),
      buckets: [
        bucket({
          type: 'PLAN',
          remaining: 3 * VIDEO,
          expiresAt: at(20),
          periodStart: at(-5),
        }),
      ],
    });

    expect((await service.view('org-1')).groups.map((g) => g.kind)).toEqual([
      'carry_over',
    ]);
  });

  it('groups extras, single videos, free edits and refunds, and adds buckets of the same kind and date', async () => {
    const until = at(30);
    const { service } = build({
      buckets: [
        bucket({ type: 'EXTRA', remaining: 2 * VIDEO, expiresAt: until }),
        bucket({ type: 'REFUND', remaining: 1 * VIDEO, expiresAt: until }),
        bucket({ type: 'SINGLE', remaining: 1 * VIDEO, expiresAt: at(80) }),
        bucket({ type: 'TRIAL', remaining: 2 * VIDEO }),
      ],
    });

    const view = await service.view('org-1');

    expect(view.groups).toEqual([
      { whole: 3, until: until.toISOString().slice(0, 10), kind: 'extra' },
      { whole: 1, until: at(80).toISOString().slice(0, 10), kind: 'single' },
      { whole: 2, until: null, kind: 'trial' },
    ]);
    expect(view.trialLeft).toBe(2);
    expect(view.whole).toBe(6);
  });

  it('does not list a group of less than one whole video, but the exact total counts it', async () => {
    const { service } = build({
      buckets: [
        bucket({ type: 'TRIAL', remaining: 700 }),
        bucket({ type: 'EXTRA', remaining: 2 * VIDEO, expiresAt: at(9) }),
      ],
    });

    const view = await service.view('org-1');

    expect(view.groups.map((g) => g.kind)).toEqual(['extra']);
    expect(view.exact).toBe(2.7);
    expect(view.trialLeft).toBe(0);
  });

  it('gives a subscriber the price they signed up at for an extra video, floored (69 / 8 = 8.62)', async () => {
    const { service } = build({
      planKey: 'PLAN_5',
      subscription: subscription(),
    });

    expect((await service.view('org-1')).extraUnitPriceCents).toBe(862);
  });

  it('prices an extra video at what this month cost: a discounted month 5900 over 8 videos is 737', async () => {
    const { service } = build({
      planKey: 'PLAN_5',
      subscription: subscription({ pricePaidCents: 5900 }),
    });

    expect((await service.view('org-1')).extraUnitPriceCents).toBe(737);
  });

  it('never prices an extra video above the plan\'s price today, so a lower price reaches the same month', async () => {
    const { service } = build({
      planKey: 'PLAN_5',
      subscription: subscription({ pricePaidCents: 6900, lockedPriceCents: 4000 }),
    });

    // effective price = min(4000, 6900) = 4000; 4000 / 8 = 500
    expect((await service.view('org-1')).extraUnitPriceCents).toBe(500);
  });

  it('prices an extra video by the new plan after an upgrade: sale and upgrade paid 3900 + 3000 over 8 videos', async () => {
    const { service } = build({
      planKey: 'PLAN_5',
      subscription: subscription({
        lockedPriceCents: 6900,
        lockedVideos: 8,
        pricePaidCents: 6900,
      }),
    });

    expect((await service.view('org-1')).extraUnitPriceCents).toBe(862);
  });

  it('prices an extra video at the single price for a post plan, and for a plan whose period is over', async () => {
    const post = await build({
      planKey: 'PLAN_2',
      subscription: subscription({ planKey: 'PLAN_2', lockedVideos: 0 }),
    }).service.view('org-1');
    const over = await build({
      planKey: 'PLAN_0',
      subscription: subscription({ status: 'CANCELLED', currentPeriodEnd: at(-1) }),
    }).service.view('org-1');

    expect(post.extraUnitPriceCents).toBe(PRICING.video.singlePriceCents);
    expect(over.extraUnitPriceCents).toBe(PRICING.video.singlePriceCents);
  });

  it('prices an extra video for an account without a subscription by its plan, or at the single price', async () => {
    const free = await build({ planKey: 'PLAN_0' }).service.view('org-1');
    const post = await build({ planKey: 'PLAN_2' }).service.view('org-1');

    expect(free.extraUnitPriceCents).toBe(PRICING.video.singlePriceCents);
    expect(post.extraUnitPriceCents).toBe(PRICING.video.singlePriceCents);
  });

  it('states the next charge and its day, and none once the plan is ending or there is no plan', async () => {
    const renewing = await build({
      planKey: 'PLAN_5',
      subscription: subscription(),
    }).service.view('org-1');
    const ending = await build({
      planKey: 'PLAN_5',
      subscription: subscription({ cancelAtPeriodEnd: true }),
    }).service.view('org-1');
    const none = await build({}).service.view('org-1');

    expect(renewing.nextCharge).toEqual({
      cents: 6900,
      at: at(20).toISOString().slice(0, 10),
    });
    expect(renewing.cancelAtPeriodEnd).toBe(false);
    expect(ending.nextCharge).toBeNull();
    expect(ending.cancelAtPeriodEnd).toBe(true);
    expect(none.nextCharge).toBeNull();
    expect(none.cancelAtPeriodEnd).toBe(false);
  });

  it('charges the price of the plan a scheduled downgrade moves to, and the locked price after an upgrade', async () => {
    const down = await build({
      planKey: 'PLAN_5',
      subscription: subscription({ planKey: 'PLAN_5', pendingPlanKey: 'PLAN_4' }),
    }).service.view('org-1');
    const up = await build({
      planKey: 'PLAN_7',
      subscription: subscription({
        planKey: 'PLAN_7',
        pendingPlanKey: 'PLAN_7',
        lockedPriceCents: 21000,
        lockedVideos: 30,
      }),
    }).service.view('org-1');

    expect(down.nextCharge?.cents).toBe(3900);
    expect(up.nextCharge?.cents).toBe(21000);
  });

  it('carries no field the contract does not list, and no credits', async () => {
    const view = await build({
      planKey: 'PLAN_5',
      subscription: subscription(),
    }).service.view('org-1');

    expect(Object.keys(view).sort()).toEqual(
      [
        'cancelAtPeriodEnd',
        'exact',
        'extraUnitPriceCents',
        'groups',
        'nextCharge',
        'plan',
        'planName',
        'postTier',
        'trialLeft',
        'whole',
      ].sort()
    );
  });
});

describe('CreditBalanceService.history (C4)', () => {
  const edit = {
    id: 'edit-1',
    sourceSeconds: 130,
    level: 'basic',
    aiCaptionId: 'caption-1',
  };
  const title = { id: 'caption-1', title: '3 mistakes new coaches make' };

  it('shows a failed edit as used and then given back, newest first, with its title and length', async () => {
    const ledger = {
      status: 'RELEASED',
      metadata: { route: 'ai-edits', editId: 'edit-1' },
    };
    const { service, repository } = build({
      edits: [edit],
      titles: [title],
      entries: [
        entry({
          kind: 'RELEASE',
          delta: 700,
          createdAt: at(-0.5),
          ledgerId: 'l1',
          ledger,
        }),
        entry({
          kind: 'RESERVE',
          delta: -700,
          createdAt: at(-1),
          ledgerId: 'l1',
          ledger,
        }),
      ],
    });

    const page = await service.history('org-1');

    expect(page.items.map((i) => i.kind)).toEqual(['given_back', 'used']);
    expect(page.items[1]).toMatchObject({
      kind: 'used',
      videos: 0.7,
      title: '3 mistakes new coaches make',
      length: '2:10',
      pending: false,
    });
    expect(page.items[0]).toMatchObject({
      kind: 'given_back',
      videos: 0.7,
      title: title.title,
    });
    expect(page.nextCursor).toBeNull();
    expect(repository.edits).toHaveBeenCalledWith('org-1', ['edit-1']);
  });

  it('marks a charge that is still held as used and pending', async () => {
    const { service } = build({
      edits: [edit],
      entries: [
        entry({
          kind: 'RESERVE',
          delta: -VIDEO,
          ledgerId: 'l1',
          ledger: { status: 'RESERVED', metadata: { editId: 'edit-1' } },
        }),
      ],
    });

    const [item] = (await service.history('org-1')).items;

    expect(item).toMatchObject({
      kind: 'used',
      videos: 1,
      pending: true,
      length: '2:10',
    });
    expect(item.title).toBeUndefined();
  });

  it('makes one item of a charge that took from two buckets', async () => {
    const ledger = { status: 'COMMITTED', metadata: { editId: 'edit-1' } };
    const { service } = build({
      entries: [
        entry({ kind: 'RESERVE', delta: -300, ledgerId: 'l1', ledger }),
        entry({ kind: 'RESERVE', delta: -400, ledgerId: 'l1', ledger }),
      ],
    });

    const { items } = await service.history('org-1');

    expect(items).toHaveLength(1);
    expect(items[0].videos).toBe(0.7);
  });

  it('names grants plan, bought and trial, with the price paid on plan and bought', async () => {
    const { service } = build({
      entries: [
        entry({
          kind: 'GRANT',
          delta: 3 * VIDEO,
          bucket: { type: 'EXTRA', expiresAt: at(30), unitPriceCents: 862 },
        }),
        entry({
          kind: 'GRANT',
          delta: 8 * VIDEO,
          bucket: { type: 'PLAN', expiresAt: at(30), unitPriceCents: 862 },
        }),
        entry({
          kind: 'GRANT',
          delta: 3 * VIDEO,
          bucket: { type: 'TRIAL', expiresAt: null, unitPriceCents: null },
        }),
        entry({
          kind: 'GRANT',
          delta: VIDEO,
          bucket: { type: 'SINGLE', expiresAt: at(90), unitPriceCents: 1000 },
        }),
      ],
    });

    const { items } = await service.history('org-1');

    expect(items.map((i) => [i.kind, i.videos, i.priceCents])).toEqual([
      ['bought', 3, 2586],
      ['plan', 8, 6896],
      ['trial', 3, undefined],
      ['bought', 1, 1000],
    ]);
  });

  it('shows the write-off of a bucket that ran out as expired, and hides a removal made before its date', async () => {
    const end = at(-3);
    const { service } = build({
      entries: [
        entry({
          kind: 'ADJUST',
          delta: -2 * VIDEO,
          createdAt: at(-2),
          bucket: { type: 'EXTRA', expiresAt: end, unitPriceCents: null },
        }),
        entry({
          kind: 'ADJUST',
          delta: -VIDEO,
          createdAt: at(-20),
          bucket: { type: 'PLAN', expiresAt: end, unitPriceCents: null },
        }),
      ],
    });

    const { items } = await service.history('org-1');

    expect(items.map((i) => [i.kind, i.videos])).toEqual([['expired', 2]]);
  });

  it('writes no credits and no field the contract does not list', async () => {
    const { service } = build({
      edits: [edit],
      titles: [title],
      entries: [
        entry({
          kind: 'RESERVE',
          delta: -VIDEO,
          ledgerId: 'l1',
          ledger: { status: 'COMMITTED', metadata: { editId: 'edit-1' } },
        }),
      ],
    });

    const [item] = (await service.history('org-1')).items;

    expect(Object.keys(item).sort()).toEqual([
      'at',
      'count',
      'editId',
      'kind',
      'length',
      'level',
      'pending',
      'title',
      'videos',
    ]);
  });

  describe('whole counts, edit id and level (TSU-01)', () => {
    const held = (editId: string, kind: 'RESERVE' | 'RELEASE', delta: number) =>
      entry({
        kind,
        delta,
        ledgerId: `l-${editId}`,
        ledger: {
          status: kind === 'RELEASE' ? 'RELEASED' : 'COMMITTED',
          metadata: { route: 'ai-edits', editId },
        },
      });

    it('counts a Basic edit of one block as 1 video with level basic, and keeps videos as it was', async () => {
      const { service } = build({
        edits: [edit],
        entries: [held('edit-1', 'RESERVE', -PRICING.levels.basic)],
      });

      const [item] = (await service.history('org-1')).items;

      expect(item).toMatchObject({
        kind: 'used',
        count: 1,
        editId: 'edit-1',
        level: 'basic',
        videos: PRICING.levels.basic / VIDEO,
      });
    });

    it('counts an Advanced edit of 2 blocks as 2 and shows heavy as advanced', async () => {
      const { service } = build({
        edits: [{ ...edit, sourceSeconds: 300, level: 'heavy' }],
        entries: [held('edit-1', 'RESERVE', -2 * PRICING.levels.heavy)],
      });

      const [item] = (await service.history('org-1')).items;

      expect(item).toMatchObject({
        count: 2,
        level: 'advanced',
        videos: 2,
      });
    });

    it('counts the blocks of a Standard edit, not its credits in Advanced videos', async () => {
      const { service } = build({
        edits: [{ ...edit, sourceSeconds: 400, level: 'standard' }],
        entries: [held('edit-1', 'RESERVE', -3 * PRICING.levels.standard)],
      });

      const [item] = (await service.history('org-1')).items;

      expect(item).toMatchObject({ count: 3, level: 'standard' });
      expect(Number.isInteger(item.count)).toBe(true);
    });

    it('shows a given-back Standard edit as 1 with its edit id and level', async () => {
      const { service } = build({
        edits: [{ ...edit, level: 'standard' }],
        entries: [held('edit-1', 'RELEASE', PRICING.levels.standard)],
      });

      const [item] = (await service.history('org-1')).items;

      expect(item).toMatchObject({
        kind: 'given_back',
        count: 1,
        editId: 'edit-1',
        level: 'standard',
      });
    });

    it('sends the edit id alone, and counts in Advanced videos, when the edit is gone', async () => {
      const { service } = build({
        entries: [held('edit-gone', 'RESERVE', -2 * VIDEO), held('edit-2', 'RESERVE', -300)],
      });

      const { items } = await service.history('org-1');

      expect(items[0]).toMatchObject({ editId: 'edit-gone', count: 2 });
      expect(items[0].level).toBeUndefined();
      // 300 credits are 0.3 of a video: still at least one
      expect(items[1]).toMatchObject({ editId: 'edit-2', count: 1 });
    });

    it('sends no level for a level the pricing file does not know, and counts it in Advanced videos', async () => {
      const { service } = build({
        edits: [{ ...edit, level: 'ultra' }],
        entries: [held('edit-1', 'RESERVE', -VIDEO)],
      });

      const [item] = (await service.history('org-1')).items;

      expect(item.editId).toBe('edit-1');
      expect(item.level).toBeUndefined();
      expect(item.count).toBe(1);
    });

    it('rounds plan, bought and trial grants and rounds an expiry down, sending an expiry of 0', async () => {
      const { service } = build({
        entries: [
          entry({
            kind: 'ADJUST',
            delta: -300,
            createdAt: at(-1),
            bucket: { type: 'EXTRA', expiresAt: at(-2), unitPriceCents: null },
          }),
          entry({
            kind: 'GRANT',
            delta: 8 * VIDEO,
            bucket: { type: 'PLAN', expiresAt: at(30), unitPriceCents: 862 },
          }),
          entry({
            kind: 'GRANT',
            delta: 3 * VIDEO,
            bucket: { type: 'EXTRA', expiresAt: at(30), unitPriceCents: null },
          }),
          entry({
            kind: 'GRANT',
            delta: 3 * VIDEO,
            bucket: { type: 'TRIAL', expiresAt: null, unitPriceCents: null },
          }),
        ],
      });

      const { items } = await service.history('org-1');

      expect(items.map((i) => [i.kind, i.count, i.videos])).toEqual([
        ['expired', 0, 0.3],
        ['plan', 8, 8],
        ['bought', 3, 3],
        ['trial', 3, 3],
      ]);
      for (const item of items) {
        expect(item.editId).toBeUndefined();
        expect(item.level).toBeUndefined();
      }
    });
  });

  it('gives 30 items a page and a cursor, and the next page continues after it', async () => {
    const entries = Array.from({ length: 45 }, (_, i) =>
      entry({
        kind: 'GRANT',
        delta: VIDEO,
        createdAt: new Date(Date.now() - i * 1000),
        bucket: { type: 'EXTRA', expiresAt: at(30), unitPriceCents: null },
      })
    );
    const { service } = build({ entries });

    const first = await service.history('org-1');
    const second = await service.history('org-1', first.nextCursor!);

    expect(first.items).toHaveLength(30);
    expect(first.nextCursor).toBe(entries[29].id);
    expect(second.items).toHaveLength(15);
    expect(second.nextCursor).toBeNull();
  });

  it('reads the history of the workspace of the account asked for', async () => {
    const { service, calls } = build({});

    await service.history('org-1');

    expect(calls.entries[0].slice(0, 2)).toEqual(['account-1', 'org-1']);
  });
});

describe('VideosController', () => {
  // The route path and HTTP method Nest registers for a controller method.
  const routeOf = (
    name: 'balance' | 'history' | 'quote' | 'buy' | 'confirm'
  ) => ({
    path: Reflect.getMetadata(PATH_METADATA, VideosController.prototype[name]),
    method: Reflect.getMetadata(
      METHOD_METADATA,
      VideosController.prototype[name]
    ),
  });

  it('serves POST /videos/quote, /videos/buy and /videos/confirm', () => {
    for (const name of ['quote', 'buy', 'confirm'] as const) {
      expect(routeOf(name)).toEqual({
        path: `/${name}`,
        method: RequestMethod.POST,
      });
    }
  });

  it('prices, buys and confirms for the request\'s workspace and the signed-in user', async () => {
    const purchases = {
      quote: jest.fn(async () => ({ kind: 'extra' })),
      buy: jest.fn(async () => ({ orderId: 'O-1', approveUrl: 'https://p' })),
      confirm: jest.fn(async () => ({ granted: 3 })),
    };
    const controller = new VideosController({} as any, purchases as any);
    const org = { id: 'org-1' } as any;
    const user = { id: 'user-1' } as any;

    await controller.quote(org, { count: 3 });
    await controller.buy(org, user, { count: 3 });
    await controller.confirm(org, user, { orderId: 'O-1' });

    expect(purchases.quote).toHaveBeenCalledWith('org-1', 3);
    expect(purchases.buy).toHaveBeenCalledWith('org-1', 'user-1', 3);
    expect(purchases.confirm).toHaveBeenCalledWith('org-1', 'user-1', 'O-1');
  });

  it('serves GET /videos/balance and GET /videos/history', () => {
    expect(Reflect.getMetadata(PATH_METADATA, VideosController)).toBe(
      '/videos'
    );
    expect(routeOf('balance')).toEqual({
      path: '/balance',
      method: RequestMethod.GET,
    });
    expect(routeOf('history')).toEqual({
      path: '/history',
      method: RequestMethod.GET,
    });
  });

  it("answers the balance and one page of history of the request's workspace", async () => {
    const service = {
      view: jest.fn(async () => ({ whole: 11 })),
      history: jest.fn(async () => ({ items: [], nextCursor: null })),
    };
    const controller = new VideosController(service as any, {} as any);

    expect(await controller.balance({ id: 'org-1' } as any)).toEqual({
      whole: 11,
    });
    expect(
      await controller.history({ id: 'org-1' } as any, { cursor: 'c1' })
    ).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(service.view).toHaveBeenCalledWith('org-1');
    expect(service.history).toHaveBeenCalledWith('org-1', 'c1');
  });
});

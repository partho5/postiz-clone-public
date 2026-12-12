// PayPal subscriptions: the plan catalogue follows the pricing file, an account's subscription
// is owned by its owner, and each PAYMENT.SALE.COMPLETED event id grants the tier's credits once.
//
// Runs against a real Postgres (migrated and given the API role by the jest global setup), on both
// database roles, with the real PayPal client, webhook intake, credit services and plans controller.
// Only PayPal is a stand-in: a local HTTP server that keeps products, plans and subscriptions.
import { HttpException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { validate } from 'class-validator';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
import dayjs from 'dayjs';
import {
  PrismaRepository,
  PrismaService,
  PrismaTransaction,
  selectWorkerDatabase,
} from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { MoneyScope } from '@gitroom/nestjs-libraries/database/prisma/credits/scope/money.scope';
import { CreditsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.repository';
import { CreditsService } from '@gitroom/nestjs-libraries/database/prisma/credits/credits.service';
import { AccountsRepository } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.repository';
import { AccountsService } from '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service';
import { PricingRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { CreditGrantsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.repository';
import { CreditGrantsService } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.service';
import { PaypalClient } from '@gitroom/nestjs-libraries/services/paypal/paypal.client';
import { PaypalEventsRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.events.repository';
import {
  PaypalEvent,
  PaypalWebhookIntake,
} from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.webhook.intake';
import { PaypalSubscriptionsRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.repository';
import {
  PaypalSubscriptionsService,
  planGrantKey,
} from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.service';
import { CreditBalanceRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.repository';
import { CreditBalanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.service';
import { VideosPurchaseRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.repository';
import { VideosPurchaseService } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.service';
import { PaypalProvider } from '@gitroom/nestjs-libraries/services/payment/providers/paypal.provider';
import { PlansController } from '@gitroom/backend/api/routes/plans.controller';
import {
  PlanChangeConfirmDto,
  PlanConfirmDto,
  PlanKeyDto,
} from '@gitroom/nestjs-libraries/dtos/billing/paypal.plan.dto';

// Modules that pull ESM-only packages ts-jest cannot load; nothing here calls them
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
  socialIntegrationList: [],
}));

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

type Seen = { method: string; url: string; body: any; requestId?: string };
interface FakeSubscription {
  id: string;
  plan_id: string;
  custom_id: string;
  status: string;
  billing_info: { next_billing_time?: string };
}

// What the stand-in PayPal holds, replaced before every test.
let fake: {
  seen: Seen[];
  products: number;
  plans: Map<string, { product_id: string; price: string; body: any }>;
  subscriptions: Map<string, FakeSubscription>;
  orders: Map<string, { id: string; custom_id: string; amount: any; captureId?: string }>;
  transactions: Map<string, { id: string; status: string; time: string }[]>;
  cached: Map<string, { status: number; body: unknown }>;
  failing: Set<string>;
  verification: 'SUCCESS' | 'FAILURE';
  approveOnRevise: boolean;
  counter: number;
};
let server: Server;
let baseUrl: string;

// Answers with JSON, or an empty body for 204.
const reply = (res: ServerResponse, status: number, body?: unknown) => {
  if (status === 204) {
    res.writeHead(204);
    return res.end();
  }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body ?? {}));
};

// The next PayPal-style id with this prefix.
const nextId = (prefix: string) => `${prefix}-${++fake.counter}-${randomUUID()}`;

// One PayPal call: the answer a real PayPal would give for the endpoints the service uses.
const paypal = (
  method: string,
  path: string,
  query: URLSearchParams,
  body: any,
  requestId: string | undefined,
  res: ServerResponse
) => {
  const seen = { method, url: path + (query.size ? `?${query}` : ''), body, requestId };
  fake.seen.push(seen);
  if (fake.failing.has(path) || [...fake.failing].some((f) => path.startsWith(f))) {
    return reply(res, 500, { name: 'INTERNAL_SERVICE_ERROR' });
  }
  const cacheKey = method === 'POST' && requestId ? `${path}|${requestId}` : null;
  if (cacheKey && fake.cached.has(cacheKey)) {
    const first = fake.cached.get(cacheKey)!;
    return reply(res, first.status, first.body);
  }
  const answer = (status: number, answerBody?: unknown) => {
    if (cacheKey) {
      fake.cached.set(cacheKey, { status, body: answerBody });
    }
    return reply(res, status, answerBody);
  };
  if (path === '/v1/notifications/verify-webhook-signature') {
    return reply(res, 200, { verification_status: fake.verification });
  }
  if (method === 'POST' && path === '/v1/catalogs/products') {
    fake.products++;
    return answer(201, { id: nextId('PROD') });
  }
  if (method === 'POST' && path === '/v1/billing/plans') {
    const id = nextId('P');
    fake.plans.set(id, {
      product_id: body.product_id,
      price: body.billing_cycles[0].pricing_scheme.fixed_price.value,
      body,
    });
    return answer(201, { id, status: 'ACTIVE' });
  }
  let match = path.match(/^\/v1\/billing\/plans\/([^/]+)\/update-pricing-schemes$/);
  if (method === 'POST' && match) {
    fake.plans.get(match[1])!.price =
      body.pricing_schemes[0].pricing_scheme.fixed_price.value;
    return answer(204);
  }
  if (method === 'POST' && path === '/v1/billing/subscriptions') {
    const id = nextId('I');
    fake.subscriptions.set(id, {
      id,
      plan_id: body.plan_id,
      custom_id: body.custom_id,
      status: 'APPROVAL_PENDING',
      billing_info: {},
    });
    return answer(201, {
      id,
      status: 'APPROVAL_PENDING',
      links: [{ rel: 'approve', href: `https://paypal.test/approve/${id}` }],
    });
  }
  if (method === 'POST' && path === '/v2/checkout/orders') {
    const id = nextId('ORD');
    const unit = body.purchase_units[0];
    fake.orders.set(id, { id, custom_id: unit.custom_id, amount: unit.amount });
    return answer(201, {
      id,
      status: 'PAYER_ACTION_REQUIRED',
      links: [{ rel: 'payer-action', href: `https://paypal.test/pay/${id}` }],
    });
  }
  match = path.match(/^\/v2\/checkout\/orders\/([^/]+)(\/capture)?$/);
  if (match && fake.orders.has(match[1])) {
    const order = fake.orders.get(match[1])!;
    if (method === 'POST' && match[2]) {
      order.captureId = order.captureId ?? nextId('CAP');
      return answer(201, { id: order.id, status: 'COMPLETED' });
    }
    return reply(res, 200, {
      id: order.id,
      purchase_units: [
        {
          payments: {
            captures: order.captureId
              ? [{ id: order.captureId, status: 'COMPLETED', amount: order.amount }]
              : [],
          },
        },
      ],
    });
  }
  match = path.match(/^\/v1\/billing\/subscriptions\/([^/]+)(\/[a-z]+)?$/);
  if (match) {
    const subscription = fake.subscriptions.get(match[1]);
    if (!subscription) {
      return reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
    }
    if (method === 'GET' && !match[2]) {
      return reply(res, 200, subscription);
    }
    if (method === 'GET' && match[2] === '/transactions') {
      return reply(res, 200, {
        transactions: fake.transactions.get(subscription.id) || [],
      });
    }
    if (method === 'POST' && match[2] === '/cancel') {
      subscription.status = 'CANCELLED';
      delete subscription.billing_info.next_billing_time;
      return answer(204);
    }
    if (method === 'POST' && match[2] === '/revise') {
      return answer(200, {
        plan_id: body.plan_id,
        links: fake.approveOnRevise
          ? [{ rel: 'approve', href: `https://paypal.test/revise/${subscription.id}` }]
          : [],
      });
    }
  }
  return reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
};

// Empties the stand-in PayPal's products, plans, subscriptions and recorded calls.
const resetFake = () => {
  fake = {
    seen: [],
    products: 0,
    plans: new Map(),
    subscriptions: new Map(),
    orders: new Map(),
    transactions: new Map(),
    cached: new Map(),
    failing: new Set(),
    verification: 'SUCCESS',
    approveOnRevise: true,
    counter: 0,
  };
};

beforeAll(async () => {
  resetFake();
  server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const parsed = new URL(req.url!, 'http://paypal.test');
      if (parsed.pathname === '/v1/oauth2/token') {
        return reply(res, 200, { access_token: 'token', expires_in: 32400 });
      }
      const text = Buffer.concat(chunks).toString('utf8');
      paypal(
        req.method!,
        parsed.pathname,
        parsed.searchParams,
        text ? JSON.parse(text) : undefined,
        req.headers['paypal-request-id'] as string | undefined,
        res
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

// The signature headers PayPal sends with a webhook.
const signed = {
  'paypal-auth-algo': 'SHA256withRSA',
  'paypal-cert-url': 'https://api.paypal.com/cert.pem',
  'paypal-transmission-id': 'tx-1',
  'paypal-transmission-sig': 'sig',
  'paypal-transmission-time': '2026-10-01T10:00:00Z',
};

const DAY = 24 * 60 * 60 * 1000;
// The moment this many days from now.
const inDays = (days: number) => new Date(Date.now() + days * DAY);

// A PAYMENT.SALE.COMPLETED event for a subscription, with fresh ids unless given.
const saleEvent = (
  subscriptionId: string | undefined,
  saleId = 'SALE-' + randomUUID(),
  id = 'WH-' + randomUUID(),
  createTime = new Date().toISOString(),
  totalCents?: number
): PaypalEvent => ({
  id,
  event_type: 'PAYMENT.SALE.COMPLETED',
  resource_type: 'sale',
  resource: {
    id: saleId,
    state: 'completed',
    create_time: createTime,
    ...(totalCents === undefined
      ? {}
      : { amount: { total: (totalCents / 100).toFixed(2), currency: 'USD' } }),
    ...(subscriptionId ? { billing_agreement_id: subscriptionId } : {}),
  },
  create_time: createTime,
});

// A BILLING.SUBSCRIPTION.* event about a subscription.
const subscriptionEvent = (type: string, subscriptionId: string): PaypalEvent => ({
  id: 'WH-' + randomUUID(),
  event_type: type,
  resource_type: 'subscription',
  resource: { id: subscriptionId },
  create_time: new Date().toISOString(),
});

describeDb('PaypalSubscriptionsService (Postgres)', () => {
  let apiService: PrismaService;
  let workerService: PrismaService;
  let worker: PrismaClient;
  const savedWorkerUrl = process.env.DATABASE_WORKER_URL;
  const savedEnv: Record<string, string | undefined> = {};
  const envNames = [
    'PAYPAL_API_BASE',
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PAYPAL_WEBHOOK_ID',
    'FRONTEND_URL',
  ];
  // The pricing file's plans as they are before any test edits them: the objects, and a copy of their values.
  const originalPlans = [...PRICING.plans];
  const savedPlans = JSON.stringify(PRICING.plans);
  // The plans that cost money, as the file has them now: the ones with a PayPal plan.
  const paid = () => PRICING.plans.filter((plan) => plan.priceCents > 0);
  // The credits one month of a plan grants: its videos at the Advanced rate.
  const creditsOf = (plan: { videos: number }) => plan.videos * PRICING.levels.heavy;

  interface Wired {
    service: PaypalSubscriptionsService;
    intake: PaypalWebhookIntake;
    controller: PlansController;
    provider: PaypalProvider;
    accounts: AccountsService;
  }

  // The services on a given client, wired as the database module wires them.
  const wire = (prisma: PrismaService): Wired => {
    const repo = new PrismaRepository<any>(prisma);
    const accounts = new AccountsService(new AccountsRepository(repo, repo, repo));
    const moneyScope = new MoneyScope(new PrismaTransaction(prisma), accounts);
    const creditsRepository = new CreditsRepository(moneyScope, repo, repo, repo);
    const credits = new CreditsService(creditsRepository, accounts, moneyScope);
    const client = new PaypalClient();
    const intake = new PaypalWebhookIntake(
      client,
      new PaypalEventsRepository(new PrismaTransaction(prisma), repo)
    );
    const pricing = new PricingService(new PricingRepository(repo));
    const grants = new CreditGrantsService(
      creditsRepository,
      new CreditGrantsRepository(moneyScope)
    );
    const service = new PaypalSubscriptionsService(
      client,
      intake,
      new PaypalSubscriptionsRepository(repo, repo, repo),
      pricing,
      grants,
      accounts,
      new VideosPurchaseService(
        new VideosPurchaseRepository(repo, moneyScope),
        client,
        grants,
        pricing,
        intake,
        accounts,
        new CreditBalanceService(
          accounts,
          pricing,
          new CreditBalanceRepository(moneyScope, repo, repo)
        )
      ),
      { lowerToPlatformLimit: async () => undefined } as any
    );
    return {
      service,
      intake,
      accounts,
      controller: new PlansController(service),
      provider: new PaypalProvider(intake, service),
    };
  };
  const roles: Record<'api' | 'worker', Wired> = {} as any;

  beforeAll(async () => {
    for (const name of envNames) {
      savedEnv[name] = process.env[name];
    }
    process.env.DATABASE_URL = process.env.TEST_DATABASE_API_URL;
    apiService = new PrismaService();
    await apiService.$connect();
    process.env.DATABASE_WORKER_URL = url;
    selectWorkerDatabase();
    workerService = new PrismaService();
    expect(apiService.role).toBe('api');
    expect(workerService.role).toBe('worker');
    await workerService.$connect();
    worker = new PrismaClient({ datasourceUrl: url });
    const repo = new PrismaRepository<any>(apiService);
    const accounts = new AccountsService(new AccountsRepository(repo, repo, repo));
    const moneyScope = new MoneyScope(new PrismaTransaction(apiService), accounts);
    await new PricingService(new PricingRepository(repo)).sync();
  });

  afterAll(async () => {
    await apiService.$disconnect();
    await workerService.$disconnect();
    await worker.$disconnect();
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    if (savedWorkerUrl === undefined) {
      delete process.env.DATABASE_WORKER_URL;
    } else {
      process.env.DATABASE_WORKER_URL = savedWorkerUrl;
    }
  });

  beforeEach(async () => {
    resetFake();
    PRICING.plans.splice(0, PRICING.plans.length, ...originalPlans);
    originalPlans.forEach((t, i) => Object.assign(t, JSON.parse(savedPlans)[i]));
    process.env.PAYPAL_API_BASE = baseUrl;
    process.env.PAYPAL_CLIENT_ID = 'client-id';
    process.env.PAYPAL_CLIENT_SECRET = 'client-secret';
    process.env.PAYPAL_WEBHOOK_ID = 'WH-CONFIG';
    process.env.FRONTEND_URL = 'https://app.test';
    await worker.paypalPlan.deleteMany();
    roles.api = wire(apiService);
    roles.worker = wire(workerService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // A workspace whose creator owns the account billed for it.
  const workspace = async () => {
    const owner = await worker.user.create({
      data: {
        email: randomUUID() + '@test.local',
        providerName: 'LOCAL',
        timezone: 0,
      },
    });
    const org = await worker.organization.create({
      data: {
        name: 'ws-' + randomUUID(),
        users: { create: { role: 'SUPERADMIN', userId: owner.id } },
      },
    });
    const accountId = await roles.worker.accounts.getAccountIdForOrganization(org.id);
    return { organizationId: org.id, accountId, ownerId: owner.id };
  };

  // Another user in the workspace, who is not the account's owner.
  const member = async (organizationId: string) => {
    const user = await worker.user.create({
      data: {
        email: randomUUID() + '@test.local',
        providerName: 'LOCAL',
        timezone: 0,
      },
    });
    await worker.userOrganization.create({
      data: { organizationId, userId: user.id, role: 'ADMIN' },
    });
    return user.id;
  };

  const tier = PRICING.plans.find((plan) => plan.key === 'PLAN_4')!;
  const otherTier = PRICING.plans.find((plan) => plan.key === 'PLAN_5')!;
  const buckets = (accountId: string) =>
    worker.creditBucket.findMany({ where: { accountId } });
  const planKeyOf = async (accountId: string) =>
    (await worker.account.findUnique({ where: { id: accountId } }))!.planKey;
  const calls = (method: string, startsWith: string) =>
    fake.seen.filter((s) => s.method === method && s.url.startsWith(startsWith));

  // Subscribes the owner and has PayPal activate the subscription, billing again at `next`.
  const subscribed = async (
    w: Wired,
    ws: Awaited<ReturnType<typeof workspace>>,
    planKey = tier.key,
    next = inDays(30)
  ) => {
    const { subscriptionId } = await w.service.subscribe(
      ws.organizationId,
      ws.ownerId,
      planKey
    );
    const stored = fake.subscriptions.get(subscriptionId)!;
    stored.status = 'ACTIVE';
    stored.billing_info.next_billing_time = next.toISOString();
    await w.service.confirm(ws.organizationId, ws.ownerId, subscriptionId);
    return subscriptionId;
  };

  const failure = async (promise: Promise<unknown>) => {
    try {
      await promise;
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      return err as HttpException;
    }
    throw new Error('expected the call to fail');
  };
  const bodyOf = (err: HttpException) => err.getResponse() as any;

  describe.each(['api', 'worker'] as const)('on the %s role', (role) => {
    const w = () => roles[role];

    describe('syncPlans', () => {
      it('creates one PayPal product and one monthly plan per tier of the pricing file, with its price, and stores their ids', async () => {
        await w().service.syncPlans();

        expect(fake.products).toBe(paid().length);
        expect(fake.plans.size).toBe(paid().length);
        const rows = await worker.paypalPlan.findMany();
        expect(rows.map((r) => r.planKey).sort()).toEqual(
          paid().map((t) => t.key).sort()
        );
        for (const t of paid()) {
          const row = rows.find((r) => r.planKey === t.key)!;
          expect(row.priceCents).toBe(t.priceCents);
          expect(row.chargedCents).toBe(t.priceCents);
          expect(row.currency).toBe('USD');
          const created = fake.plans.get(row.planId)!;
          expect(created.price).toBe((t.priceCents / 100).toFixed(2));
          const cycle = created.body.billing_cycles[0];
          expect(cycle.frequency).toEqual({ interval_unit: 'MONTH', interval_count: 1 });
          expect(cycle.pricing_scheme.fixed_price.currency_code).toBe('USD');
        }
      });

      it('creates nothing again when the plans already match the pricing file', async () => {
        await w().service.syncPlans();
        const before = fake.seen.length;

        await w().service.syncPlans();

        expect(fake.seen.length).toBe(before);
        expect(await worker.paypalPlan.count()).toBe(paid().length);
      });

      it('lowers the older, dearer plan of a tier to its new lower price (R16), creating no new plan for it', async () => {
        await w().service.syncPlans();
        const before = await worker.paypalPlan.findFirst({ where: { planKey: tier.key } });
        tier.priceCents -= 100;

        await w().service.syncPlans();

        const rows = await worker.paypalPlan.findMany({ where: { planKey: tier.key } });
        const older = rows.find((r) => r.planId === before!.planId)!;
        const current = rows.find((r) => r.priceCents === tier.priceCents)!;
        expect(rows).toHaveLength(2);
        // the older plan keeps its name (created price) and now charges the new price at PayPal
        expect(older.priceCents).toBe(tier.priceCents + 100);
        expect(older.chargedCents).toBe(tier.priceCents);
        expect(fake.plans.get(older.planId)!.price).toBe((tier.priceCents / 100).toFixed(2));
        expect(fake.plans.get(current.planId)!.price).toBe((tier.priceCents / 100).toFixed(2));
        const updates = calls('POST', '/v1/billing/plans/');
        expect(updates).toHaveLength(1);
        expect(updates[0].url).toBe(`/v1/billing/plans/${older.planId}/update-pricing-schemes`);
      });

      it('touches no other plan when a price is lowered, and does not repeat the update on the next sync', async () => {
        await w().service.syncPlans();
        const others = (await worker.paypalPlan.findMany()).filter((r) => r.planKey !== tier.key);
        tier.priceCents -= 100;
        await w().service.syncPlans();
        const seen = fake.seen.length;

        await w().service.syncPlans();

        expect(fake.seen.length).toBe(seen);
        for (const other of others) {
          expect(fake.plans.get(other.planId)!.price).toBe((other.priceCents / 100).toFixed(2));
        }
        expect(calls('POST', '/v1/billing/plans/')).toHaveLength(1);
      });

      it('creates a new plan for a higher price and touches the older plan not at all (R16)', async () => {
        await w().service.syncPlans();
        const before = await worker.paypalPlan.findFirst({ where: { planKey: tier.key } });
        const older = tier.priceCents;
        tier.priceCents += 100;

        await w().service.syncPlans();

        const rows = await worker.paypalPlan.findMany({ where: { planKey: tier.key } });
        expect(rows.map((r) => r.priceCents).sort()).toEqual([older, tier.priceCents]);
        expect(fake.plans.get(before!.planId)!.price).toBe((older / 100).toFixed(2));
        expect(calls('POST', '/v1/billing/plans/')).toHaveLength(0);
        expect(fake.plans.size).toBe(paid().length + 1);
      });

      it('leaves an older, cheaper plan alone when the price falls but stays above it', async () => {
        await w().service.syncPlans();
        const cheapest = tier.priceCents;
        tier.priceCents += 200;
        await w().service.syncPlans();
        tier.priceCents -= 100;
        fake.seen.length = 0;

        await w().service.syncPlans();

        const rows = await worker.paypalPlan.findMany({ where: { planKey: tier.key } });
        const dearest = rows.find((r) => r.priceCents === cheapest + 200)!;
        const cheap = rows.find((r) => r.priceCents === cheapest)!;
        expect(dearest.chargedCents).toBe(cheapest + 100);
        expect(cheap.chargedCents).toBe(cheapest);
        expect(fake.plans.get(cheap.planId)!.price).toBe((cheapest / 100).toFixed(2));
        expect(calls('POST', '/v1/billing/plans/')).toHaveLength(1);
      });

      it('refuses to sell a plan again at a price its own subscribers were lowered below, until a new price is set', async () => {
        await w().service.syncPlans();
        const first = tier.priceCents;
        tier.priceCents -= 100;
        await w().service.syncPlans();
        tier.priceCents = first;

        await expect(w().service.syncPlans()).rejects.toThrow(/does not charge/);
      });

      it('leaves one plan per tier when two processes sync at once', async () => {
        const other = wire(role === 'api' ? workerService : apiService);

        await Promise.all([w().service.syncPlans(), other.service.syncPlans()]);

        expect(await worker.paypalPlan.count()).toBe(paid().length);
        expect(fake.plans.size).toBe(paid().length);
      });

      it('is refused with BILLING_NOT_CONFIGURED (503) while PayPal is not configured', async () => {
        delete process.env.PAYPAL_CLIENT_SECRET;

        const err = await failure(w().service.syncPlans());

        expect(err.getStatus()).toBe(503);
        expect(bodyOf(err).code).toBe('BILLING_NOT_CONFIGURED');
        expect(fake.seen).toEqual([]);
      });
    });

    describe('onModuleInit', () => {
      it('creates the plans at start-up when PayPal is configured', async () => {
        await w().service.onModuleInit();

        expect(await worker.paypalPlan.count()).toBe(paid().length);
      });

      it('does not call PayPal at start-up when it is not configured', async () => {
        delete process.env.PAYPAL_WEBHOOK_ID;

        await w().service.onModuleInit();

        expect(fake.seen).toEqual([]);
      });

      it('lets the process start when PayPal is down, and a plan is created when first needed', async () => {
        fake.failing.add('/v1/catalogs/products');
        await w().service.onModuleInit();
        expect(await worker.paypalPlan.count()).toBe(0);

        fake.failing.clear();
        const ws = await workspace();
        const result = await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);

        expect(result.subscriptionId).toBeTruthy();
        expect(await worker.paypalPlan.count()).toBe(1);
      });
    });

    describe('subscribe', () => {
      it("creates the tier's subscription for the account and returns PayPal's approve link, leaving the plan key alone", async () => {
        const ws = await workspace();

        const result = await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);

        const plan = await worker.paypalPlan.findFirst({ where: { planKey: tier.key } });
        const [call] = calls('POST', '/v1/billing/subscriptions');
        expect(call.body.plan_id).toBe(plan!.planId);
        expect(call.body.custom_id).toBe(ws.accountId);
        expect(call.body.application_context.return_url).toBe(
          `https://app.test/w/${ws.organizationId}/billing`
        );
        expect(result.approveUrl).toBe(`https://paypal.test/approve/${result.subscriptionId}`);
        const row = await worker.billingSubscription.findUnique({
          where: { accountId: ws.accountId },
        });
        expect(row).toMatchObject({
          externalId: result.subscriptionId,
          provider: 'paypal',
          planKey: tier.key,
          status: 'APPROVAL_PENDING',
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          // the price and videos of today's plan are locked for this subscriber (R16, R17)
          lockedPriceCents: tier.priceCents,
          lockedVideos: tier.videos,
        });
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });

      it('refuses a user who is not the owner of the workspace account with NOT_ACCOUNT_OWNER (403), before PayPal is called', async () => {
        const ws = await workspace();
        const other = await member(ws.organizationId);

        const err = await failure(w().service.subscribe(ws.organizationId, other, tier.key));

        expect(err.getStatus()).toBe(403);
        expect(bodyOf(err).code).toBe('NOT_ACCOUNT_OWNER');
        expect(calls('POST', '/v1/billing/subscriptions')).toEqual([]);
        expect(await worker.billingSubscription.count({ where: { accountId: ws.accountId } })).toBe(0);
      });

      it.each(['GOLD', 'PLAN_0', ''])('refuses the tier "%s" with UNKNOWN_TIER (400)', async (key) => {
        const ws = await workspace();

        const err = await failure(w().service.subscribe(ws.organizationId, ws.ownerId, key));

        expect(err.getStatus()).toBe(400);
        expect(bodyOf(err).code).toBe('UNKNOWN_TIER');
        expect(calls('POST', '/v1/billing/subscriptions')).toEqual([]);
      });

      it('refuses a second subscription while one is ACTIVE with ALREADY_SUBSCRIBED (409)', async () => {
        const ws = await workspace();
        await subscribed(w(), ws);
        const created = calls('POST', '/v1/billing/subscriptions').length;

        const err = await failure(w().service.subscribe(ws.organizationId, ws.ownerId, otherTier.key));

        expect(err.getStatus()).toBe(409);
        expect(bodyOf(err).code).toBe('ALREADY_SUBSCRIBED');
        expect(calls('POST', '/v1/billing/subscriptions')).toHaveLength(created);
      });

      it('lets an account whose subscription was never approved start a new one, which replaces it', async () => {
        const ws = await workspace();
        const first = await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);

        const second = await w().service.subscribe(ws.organizationId, ws.ownerId, otherTier.key);

        expect(second.subscriptionId).not.toBe(first.subscriptionId);
        const row = await worker.billingSubscription.findMany({ where: { accountId: ws.accountId } });
        expect(row).toHaveLength(1);
        expect(row[0]).toMatchObject({ externalId: second.subscriptionId, planKey: otherTier.key });
      });

      it('is refused with BILLING_NOT_CONFIGURED (503) while PayPal is not configured', async () => {
        const ws = await workspace();
        delete process.env.PAYPAL_CLIENT_ID;

        const err = await failure(w().service.subscribe(ws.organizationId, ws.ownerId, tier.key));

        expect(err.getStatus()).toBe(503);
        expect(bodyOf(err).code).toBe('BILLING_NOT_CONFIGURED');
      });

      it('is seen by every workspace of the account', async () => {
        const ws = await workspace();
        const second = await worker.organization.create({
          data: { name: 'ws-' + randomUUID(), accountId: ws.accountId },
        });
        await subscribed(w(), ws);

        const view = await w().controller.plans(second as any);

        expect(view.current).toMatchObject({ accountId: ws.accountId, planKey: tier.key, status: 'ACTIVE' });
        // each tier of the file, plus the app features it grants (api.entitlements, E4)
        expect(view.tiers).toEqual(
          paid().map((t) => ({ ...t, currency: 'USD', features: expect.any(Array) }))
        );
      });
    });

    describe('confirm', () => {
      it("stores the subscription state PayPal reports and puts the account on the tier while it is ACTIVE", async () => {
        const ws = await workspace();
        const next = inDays(30);

        const id = await subscribed(w(), ws, tier.key, next);

        const view = await w().service.getForAccount(ws.accountId);
        expect(view).toEqual({
          accountId: ws.accountId,
          provider: 'paypal',
          planKey: tier.key,
          status: 'ACTIVE',
          currentPeriodEnd: next.toISOString(),
          cancelAtPeriodEnd: false,
          pendingPlanKey: null,
        });
        expect((await worker.billingSubscription.findUnique({ where: { externalId: id } }))!.status).toBe('ACTIVE');
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      it('shows APPROVAL_PENDING and keeps the plan key while PayPal has not activated it', async () => {
        const ws = await workspace();
        const { subscriptionId } = await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);

        const view = await w().service.confirm(ws.organizationId, ws.ownerId, subscriptionId);

        expect(view.status).toBe('APPROVAL_PENDING');
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });

      it('answers NO_SUBSCRIPTION (404) for an account with none, an unknown id and another account\'s subscription', async () => {
        const ws = await workspace();
        const foreign = await workspace();
        const foreignId = await subscribed(w(), foreign);

        const none = await failure(w().service.confirm(ws.organizationId, ws.ownerId, foreignId));
        expect(none.getStatus()).toBe(404);
        expect(bodyOf(none).code).toBe('NO_SUBSCRIPTION');

        await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);
        for (const id of [foreignId, 'I-UNKNOWN']) {
          const err = await failure(w().service.confirm(ws.organizationId, ws.ownerId, id));
          expect(err.getStatus()).toBe(404);
          expect(bodyOf(err).code).toBe('NO_SUBSCRIPTION');
        }
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
        expect((await w().service.getForAccount(foreign.accountId))!.status).toBe('ACTIVE');
      });

      it('is for the owner only (NOT_ACCOUNT_OWNER, 403)', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const other = await member(ws.organizationId);

        const err = await failure(w().service.confirm(ws.organizationId, other, id));

        expect(err.getStatus()).toBe(403);
        expect(bodyOf(err).code).toBe('NOT_ACCOUNT_OWNER');
      });
    });

    describe('changing plan', () => {
      const pending = (accountId: string) =>
        worker.billingSubscription.findUnique({ where: { accountId } });
      const reported = async (planKey: string) =>
        (await worker.paypalPlan.findFirst({ where: { planKey } }))!.planId;

      it('going down asks PayPal to bill the new plan from the next period and changes nothing else until the sale of that period (R10)', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws, otherTier.key);
        await w().service.onModuleInit();
        fake.approveOnRevise = false;

        const answer = await w().service.change(ws.organizationId, ws.ownerId, tier.key);

        const [call] = calls('POST', `/v1/billing/subscriptions/${id}/revise`);
        expect(call.body.plan_id).toBe(await reported(tier.key));
        expect(answer).toMatchObject({
          approveUrl: null,
          preview: { direction: 'down', payNowCents: 0, videosNow: 0 },
        });
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
        expect(await pending(ws.accountId)).toMatchObject({
          planKey: otherTier.key,
          pendingPlanKey: tier.key,
          lockedPriceCents: otherTier.priceCents,
        });
        expect(calls('POST', '/v2/checkout/orders')).toEqual([]);

        // PayPal still reports the old plan, then bills the new one
        await w().service.syncFromPaypal(id);
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
        fake.subscriptions.get(id)!.plan_id = await reported(tier.key);
        await w().service.syncFromPaypal(id);
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);

        await w().intake.process(saleEvent(id, undefined, undefined, undefined, tier.priceCents));

        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
        expect(await pending(ws.accountId)).toMatchObject({
          planKey: tier.key,
          pendingPlanKey: null,
          lockedPriceCents: tier.priceCents,
          lockedVideos: tier.videos,
        });
        const [bucket, ...rest] = await buckets(ws.accountId);
        expect(rest).toEqual([]);
        expect(bucket.initial).toBe(creditsOf(tier));
      });

      it('going up charges the price difference in one PayPal order and grants the extra videos once, when it is captured (R9)', async () => {
        const ws = await workspace();
        const next = inDays(20);
        const id = await subscribed(w(), ws, tier.key, next);
        await w().service.onModuleInit();
        await w().intake.process(saleEvent(id, undefined, undefined, undefined, tier.priceCents));
        const planBucket = (await buckets(ws.accountId))[0];
        const payNow = otherTier.priceCents - tier.priceCents;
        const videosNow = otherTier.videos - tier.videos;

        const answer = await w().service.change(ws.organizationId, ws.ownerId, otherTier.key);

        const [orderCall] = calls('POST', '/v2/checkout/orders');
        expect(orderCall.body.purchase_units[0].amount).toEqual({
          currency_code: 'USD',
          value: (payNow / 100).toFixed(2),
        });
        expect(answer.preview).toMatchObject({ direction: 'up', payNowCents: payNow, videosNow });
        expect(answer.approveUrl).toContain('https://paypal.test/pay/');
        // nothing moves until the payment is captured
        expect(await buckets(ws.accountId)).toHaveLength(1);
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
        expect(calls('POST', `/v1/billing/subscriptions/${id}/revise`)).toEqual([]);

        const orderId = [...fake.orders.keys()][0];
        const confirmed = await w().service.confirmChange(ws.organizationId, ws.ownerId, orderId);
        // the notice of the same capture and a second return change nothing
        const captureId = fake.orders.get(orderId)!.captureId!;
        await w().intake.process({
          id: 'WH-' + randomUUID(),
          event_type: 'PAYMENT.CAPTURE.COMPLETED',
          resource_type: 'capture',
          resource: { id: captureId, custom_id: orderCall.body.purchase_units[0].custom_id },
          create_time: new Date().toISOString(),
        });
        await w().service.confirmChange(ws.organizationId, ws.ownerId, orderId);

        // PayPal wants the owner to approve the dearer plan: the link is passed on
        expect(confirmed).toEqual({ granted: videosNow, approveUrl: `https://paypal.test/revise/${id}` });
        const extra = (await buckets(ws.accountId)).filter((bucket) => bucket.type === 'EXTRA');
        expect(extra).toHaveLength(1);
        expect(extra[0]).toMatchObject({
          initial: videosNow * PRICING.levels.heavy,
          unitPriceCents: Math.floor(payNow / videosNow),
          grantKey: expect.stringMatching(/^order:/),
        });
        expect(extra[0].expiresAt).toEqual(planBucket.expiresAt);
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
        expect(await pending(ws.accountId)).toMatchObject({
          planKey: otherTier.key,
          pendingPlanKey: otherTier.key,
          lockedPriceCents: otherTier.priceCents,
          lockedVideos: otherTier.videos,
        });
        expect(calls('POST', `/v1/billing/subscriptions/${id}/revise`)).toHaveLength(1);
        expect(
          (await worker.videoOrder.findFirst({ where: { paypalOrderId: orderId } }))!
        ).toMatchObject({ kind: 'upgrade', status: 'CAPTURED', captureId, targetPlanKey: otherTier.key });

        // PayPal bills the old plan until the next period: it must not put the account back
        await w().service.syncFromPaypal(id);
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
      });

      it('the next sale, billed on the new plan, grants the new plan\'s videos and ends the wait', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws, tier.key, inDays(20));
        await w().service.onModuleInit();
        await w().service.change(ws.organizationId, ws.ownerId, otherTier.key);
        await w().service.confirmChange(ws.organizationId, ws.ownerId, [...fake.orders.keys()][0]);
        fake.subscriptions.get(id)!.plan_id = await reported(otherTier.key);
        fake.subscriptions.get(id)!.billing_info.next_billing_time = inDays(50).toISOString();

        await w().intake.process(saleEvent(id, undefined, undefined, undefined, otherTier.priceCents));

        expect(await pending(ws.accountId)).toMatchObject({ planKey: otherTier.key, pendingPlanKey: null });
        const plan = (await buckets(ws.accountId)).filter((bucket) => bucket.type === 'PLAN');
        expect(plan.map((bucket) => bucket.initial)).toEqual([creditsOf(otherTier)]);
      });

      it('from Free is the normal subscribe flow with the preview next to the approve link', async () => {
        const ws = await workspace();

        const answer = await w().service.change(ws.organizationId, ws.ownerId, tier.key);

        expect(answer.approveUrl).toContain('https://paypal.test/approve/');
        expect(answer.preview).toMatchObject({
          direction: 'up',
          payNowCents: tier.priceCents,
          videosNow: tier.videos,
        });
        expect(calls('POST', '/v1/billing/subscriptions')).toHaveLength(1);
        expect(calls('POST', '/v2/checkout/orders')).toEqual([]);
      });

      it('answers UNKNOWN_TIER (400), FREE_PLAN (400), SAME_PLAN (409) and NOT_ACCOUNT_OWNER (403) as declared', async () => {
        const ws = await workspace();
        await subscribed(w(), ws);

        const unknown = await failure(w().service.change(ws.organizationId, ws.ownerId, 'GOLD'));
        expect([unknown.getStatus(), bodyOf(unknown).code]).toEqual([400, 'UNKNOWN_TIER']);
        const free = await failure(w().service.change(ws.organizationId, ws.ownerId, 'PLAN_0'));
        expect([free.getStatus(), bodyOf(free).code]).toEqual([400, 'FREE_PLAN']);
        const same = await failure(w().service.change(ws.organizationId, ws.ownerId, tier.key));
        expect([same.getStatus(), bodyOf(same).code]).toEqual([409, 'SAME_PLAN']);
        const other = await member(ws.organizationId);
        const notOwner = await failure(w().service.change(ws.organizationId, other, otherTier.key));
        expect([notOwner.getStatus(), bodyOf(notOwner).code]).toEqual([403, 'NOT_ACCOUNT_OWNER']);
      });

      it('answers the preview of a move without changing anything', async () => {
        const ws = await workspace();
        await subscribed(w(), ws);

        const answer = await w().service.preview(ws.organizationId, ws.ownerId, otherTier.key);

        expect(answer).toMatchObject({
          direction: 'up',
          payNowCents: otherTier.priceCents - tier.priceCents,
          videosNow: otherTier.videos - tier.videos,
        });
        expect(calls('POST', '/v2/checkout/orders')).toEqual([]);
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });
    });

    describe('cancel', () => {
      it('cancels at PayPal and answers the day the plan runs until, keeping the plan and every bucket (R14)', async () => {
        const ws = await workspace();
        const next = inDays(20);
        const id = await subscribed(w(), ws, tier.key, next);
        await w().service.onModuleInit();
        await w().intake.process(saleEvent(id));
        const bucketsBefore = await buckets(ws.accountId);

        const answer = await w().service.cancel(ws.organizationId, ws.ownerId);

        expect(calls('POST', `/v1/billing/subscriptions/${id}/cancel`)).toHaveLength(1);
        expect(answer).toEqual({
          runsUntil: next.toISOString().slice(0, 10),
          sentence: expect.stringContaining(PRICING.billing.cancelText.split('{date}')[0]),
        });
        expect(await w().service.getForAccount(ws.accountId)).toMatchObject({
          status: 'CANCELLED',
          cancelAtPeriodEnd: true,
          currentPeriodEnd: next.toISOString(),
          planKey: tier.key,
        });
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
        expect(await buckets(ws.accountId)).toEqual(bucketsBefore);
      });

      it('answers a repeated cancel with the same day and no second call to PayPal', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const first = await w().service.cancel(ws.organizationId, ws.ownerId);

        const again = await w().service.cancel(ws.organizationId, ws.ownerId);

        expect(again).toEqual(first);
        expect(calls('POST', `/v1/billing/subscriptions/${id}/cancel`)).toHaveLength(1);
      });

      it('answers NOT_ACTIVE (409) for a subscription that was never approved', async () => {
        const ws = await workspace();
        await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);

        const err = await failure(w().service.cancel(ws.organizationId, ws.ownerId));

        expect([err.getStatus(), bodyOf(err).code, typeof bodyOf(err).message]).toEqual([409, 'NOT_ACTIVE', 'string']);
        expect(calls('POST', '/cancel')).toHaveLength(0);
      });

      it('answers NO_SUBSCRIPTION (404) without one and NOT_ACCOUNT_OWNER (403) for a member', async () => {
        const ws = await workspace();
        const none = await failure(w().service.cancel(ws.organizationId, ws.ownerId));
        expect([none.getStatus(), bodyOf(none).code]).toEqual([404, 'NO_SUBSCRIPTION']);

        await subscribed(w(), ws);
        const other = await member(ws.organizationId);
        const notOwner = await failure(w().service.cancel(ws.organizationId, other));
        expect([notOwner.getStatus(), bodyOf(notOwner).code]).toEqual([403, 'NOT_ACCOUNT_OWNER']);
        expect((await w().service.getForAccount(ws.accountId))!.status).toBe('ACTIVE');
      });
    });

    describe('setPlanKey', () => {
      it('puts an account on PLAN_0 or a tier of the pricing file, and refuses any other key', async () => {
        const ws = await workspace();

        await w().service.setPlanKey(ws.accountId, otherTier.key);
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
        await w().service.setPlanKey(ws.accountId, 'PLAN_0');
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');

        await expect(w().service.setPlanKey(ws.accountId, 'GOLD')).rejects.toThrow();
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });
    });

    describe('PAYMENT.SALE.COMPLETED', () => {
      beforeEach(async () => {
        await w().service.onModuleInit();
      });

      it('grants the plan\'s videos once, as a PLAN bucket for the paid month that lasts one more month (R11), under plan:{subscription}:{period start}', async () => {
        const ws = await workspace();
        const next = inDays(30);
        const id = await subscribed(w(), ws, tier.key, next);
        const saleTime = new Date().toISOString();
        const event = saleEvent(id, undefined, undefined, saleTime, tier.priceCents);

        expect(await w().intake.process(event)).toBe('processed');

        const [bucket, ...rest] = await buckets(ws.accountId);
        expect(rest).toEqual([]);
        expect(bucket).toMatchObject({
          type: 'PLAN',
          initial: creditsOf(tier),
          remaining: creditsOf(tier),
          grantKey: `plan:${id}:${saleTime}`,
          unitPriceCents: Math.floor(tier.priceCents / tier.videos),
        });
        expect(bucket.periodStart!.toISOString()).toBe(saleTime);
        expect(bucket.expiresAt!.toISOString()).toBe(
          dayjs(next).add(PRICING.video.carryOverPeriods, 'month').toDate().toISOString()
        );
        expect(planGrantKey(event)).toBe(bucket.grantKey);
      });

      it('stores the period start and the price paid on the subscription, the period start equal to the bucket\'s', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const saleTime = new Date().toISOString();

        await w().intake.process(saleEvent(id, undefined, undefined, saleTime, 3650));

        const row = await worker.billingSubscription.findUnique({ where: { accountId: ws.accountId } });
        const [bucket] = await buckets(ws.accountId);
        expect(row!.pricePaidCents).toBe(3650);
        expect(row!.periodStart!.toISOString()).toBe(saleTime);
        expect(row!.periodStart).toEqual(bucket.periodStart);
        expect(bucket.unitPriceCents).toBe(Math.floor(3650 / tier.videos));
      });

      it('never moves the stored period back when an older sale is replayed', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const newer = new Date().toISOString();
        const older = new Date(Date.now() - DAY).toISOString();
        await w().intake.process(saleEvent(id, undefined, undefined, newer));

        await w().intake.process(saleEvent(id, undefined, undefined, older));

        const row = await worker.billingSubscription.findUnique({ where: { accountId: ws.accountId } });
        expect(row!.periodStart!.toISOString()).toBe(newer);
        expect(await buckets(ws.accountId)).toHaveLength(2);
      });

      it('grants once when the same paid period arrives under two event ids', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const saleTime = new Date().toISOString();

        await w().intake.process(saleEvent(id, 'SALE-1', undefined, saleTime));
        await w().intake.process(saleEvent(id, 'SALE-1', undefined, saleTime));

        expect(await buckets(ws.accountId)).toHaveLength(1);
      });

      it('grants nothing for a post plan, which has no videos, but still records the period', async () => {
        const ws = await workspace();
        const post = PRICING.plans.find((plan) => plan.kind === 'post')!;
        const id = await subscribed(w(), ws, post.key);

        await w().intake.process(saleEvent(id, undefined, undefined, undefined, post.priceCents));

        expect(await buckets(ws.accountId)).toEqual([]);
        const row = await worker.billingSubscription.findUnique({ where: { accountId: ws.accountId } });
        expect(row!.pricePaidCents).toBe(post.priceCents);
        expect(row!.periodStart).not.toBeNull();
        expect(await planKeyOf(ws.accountId)).toBe(post.key);
      });

      it('sets the account on the plan it paid for', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);

        await w().intake.process(saleEvent(id));

        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      it('grants nothing more for a duplicate delivery of the event id', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id);
        await w().intake.process(event);

        expect(await w().intake.process(event)).toBe('duplicate');

        expect(await buckets(ws.accountId)).toHaveLength(1);
      });

      it('grants once when the same event id is delivered concurrently', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id);

        await Promise.all([1, 2, 3, 4].map(() => w().intake.process(event)));

        expect(await buckets(ws.accountId)).toHaveLength(1);
      });

      it('grants again for the next renewal, which is another event id', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        await w().intake.process(saleEvent(id, undefined, undefined, new Date(Date.now() - 2000).toISOString()));
        await w().intake.process(saleEvent(id, undefined, undefined, new Date(Date.now() - 1000).toISOString()));

        const all = await buckets(ws.accountId);
        expect(all).toHaveLength(2);
        expect(new Set(all.map((b) => b.grantKey)).size).toBe(2);
      });

      it('grants nothing when PayPal lists the sale as REFUNDED, and the event counts as processed', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id, 'SALE-REFUNDED');
        fake.transactions.set(id, [
          { id: 'SALE-REFUNDED', status: 'REFUNDED', time: event.create_time },
        ]);

        expect(await w().intake.process(event)).toBe('processed');

        expect(await buckets(ws.accountId)).toEqual([]);
        expect((await worker.paymentEvent.findUnique({ where: { id: event.id } }))!.processedAt).not.toBeNull();
      });

      it.each(['COMPLETED', 'PARTIALLY_REFUNDED'])('grants in full when PayPal lists the sale as %s', async (status) => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id, 'SALE-1');
        fake.transactions.set(id, [{ id: 'SALE-1', status, time: event.create_time }]);

        await w().intake.process(event);

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.initial).toBe(creditsOf(tier));
      });

      it('looks for the sale in the subscription\'s transactions around its time', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id, 'SALE-1', undefined, '2026-10-01T10:00:00.000Z');
        await w().intake.process(event).catch(() => undefined);

        const [call] = calls('GET', `/v1/billing/subscriptions/${id}/transactions`);
        const query = new URLSearchParams(call.url.split('?')[1]);
        expect(Date.parse(query.get('start_time')!)).toBeLessThanOrEqual(Date.parse('2026-10-01T10:00:00.000Z'));
        expect(Date.parse(query.get('end_time')!)).toBeGreaterThanOrEqual(Date.parse('2026-10-01T10:00:00.000Z'));
      });

      it('grants in full when the sale is not in the transactions PayPal lists', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        fake.transactions.set(id, [{ id: 'SOMETHING-ELSE', status: 'REFUNDED', time: new Date().toISOString() }]);

        await w().intake.process(saleEvent(id));

        expect(await buckets(ws.accountId)).toHaveLength(1);
      });

      it('gives the higher of the videos signed up for and today\'s (R17), and never alters a grant already made', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const first = saleEvent(id, undefined, undefined, new Date(Date.now() - 2000).toISOString());
        await w().intake.process(first);
        tier.videos += 1;

        await w().intake.process(saleEvent(id, undefined, undefined, new Date(Date.now() - 1000).toISOString()));

        const all = await buckets(ws.accountId);
        expect(all.find((b) => b.grantKey === planGrantKey(first))!.initial).toBe(savedTierCredits());
        expect(all.filter((b) => b.initial === savedTierCredits() + PRICING.levels.heavy)).toHaveLength(1);
      });

      it('keeps the videos signed up for when the file lists fewer today (R17)', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        tier.videos -= 1;

        await w().intake.process(saleEvent(id));

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.initial).toBe(savedTierCredits());
      });

      it('stamps the unit price from what the subscriber paid, so a lowered price shows on the next bucket (R16)', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const signedAt = tier.priceCents;
        tier.priceCents -= 400;
        const paid = tier.priceCents;

        await w().intake.process(saleEvent(id, undefined, undefined, undefined, paid));

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.unitPriceCents).toBe(Math.floor(paid / tier.videos));
        expect((await worker.billingSubscription.findUnique({ where: { accountId: ws.accountId } }))!.lockedPriceCents).toBe(signedAt);
      });

      it('falls back to the effective price when the sale carries no amount', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);

        await w().intake.process(saleEvent(id));

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.unitPriceCents).toBe(Math.floor(tier.priceCents / tier.videos));
      });

      it('grants the credits of the tier PayPal reports for the subscription now', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const plan = await worker.paypalPlan.findFirst({ where: { planKey: otherTier.key } });
        fake.subscriptions.get(id)!.plan_id = plan!.planId;

        await w().intake.process(saleEvent(id));

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.initial).toBe(creditsOf(otherTier));
        expect(await planKeyOf(ws.accountId)).toBe(otherTier.key);
      });

      it('still grants when the cancellation was processed first, expiring two months after the sale', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        await w().service.cancel(ws.organizationId, ws.ownerId);
        const saleTime = new Date();
        const event = saleEvent(id, undefined, undefined, saleTime.toISOString());

        await w().intake.process(event);

        const [bucket] = await buckets(ws.accountId);
        expect(bucket.initial).toBe(creditsOf(tier));
        const expected = new Date(saleTime);
        expected.setUTCMonth(expected.getUTCMonth() + 1 + PRICING.video.carryOverPeriods);
        expect(Math.abs(bucket.expiresAt!.getTime() - expected.getTime())).toBeLessThan(2 * DAY);
      });

      it('ignores a sale that is not for a subscription, without error', async () => {
        const ws = await workspace();
        await subscribed(w(), ws);

        expect(await w().intake.process(saleEvent(undefined))).toBe('processed');

        expect(await buckets(ws.accountId)).toEqual([]);
      });

      it('ignores a sale for a subscription that is not ours (unknown to PayPal, no account, or another plan)', async () => {
        const ws = await workspace();
        await subscribed(w(), ws);
        const strangerNoAccount = nextId('I');
        fake.subscriptions.set(strangerNoAccount, {
          id: strangerNoAccount,
          plan_id: (await worker.paypalPlan.findFirst())!.planId,
          custom_id: 'no-such-account',
          status: 'ACTIVE',
          billing_info: { next_billing_time: inDays(30).toISOString() },
        });
        const strangerPlan = nextId('I');
        fake.subscriptions.set(strangerPlan, {
          id: strangerPlan,
          plan_id: 'P-NOT-OURS',
          custom_id: ws.accountId,
          status: 'ACTIVE',
          billing_info: { next_billing_time: inDays(30).toISOString() },
        });

        for (const id of ['I-UNKNOWN', strangerNoAccount, strangerPlan]) {
          expect(await w().intake.process(saleEvent(id))).toBe('processed');
        }

        expect(await buckets(ws.accountId)).toEqual([]);
        expect((await w().service.getForAccount(ws.accountId))!.status).toBe('ACTIVE');
      });

      it('leaves the event unprocessed while PayPal is down, and a redelivery grants exactly once', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id);
        fake.failing.add(`/v1/billing/subscriptions/${id}`);

        await expect(w().intake.process(event)).rejects.toThrow();
        expect(await buckets(ws.accountId)).toEqual([]);
        expect((await worker.paymentEvent.findUnique({ where: { id: event.id } }))!.processedAt).toBeNull();

        fake.failing.clear();
        expect(await w().intake.process(event)).toBe('processed');
        expect(await w().intake.process(event)).toBe('duplicate');
        expect(await buckets(ws.accountId)).toHaveLength(1);
      }, 30000);

      it('fails the event, keeping it for a redelivery, when the plan left the pricing file', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id);
        PRICING.plans.splice(PRICING.plans.indexOf(tier), 1);

        await expect(w().intake.process(event)).rejects.toThrow();

        expect(await buckets(ws.accountId)).toEqual([]);
        expect((await worker.paymentEvent.findUnique({ where: { id: event.id } }))!.processedAt).toBeNull();
      });
    });

    describe('BILLING.SUBSCRIPTION.* events', () => {
      beforeEach(async () => {
        await w().service.onModuleInit();
      });

      it('stores the state PayPal reports now, not what the event says, and puts the account on the tier', async () => {
        const ws = await workspace();
        const { subscriptionId } = await w().service.subscribe(ws.organizationId, ws.ownerId, tier.key);
        const stored = fake.subscriptions.get(subscriptionId)!;
        stored.status = 'ACTIVE';
        const next = inDays(30);
        stored.billing_info.next_billing_time = next.toISOString();

        await w().intake.process({
          ...subscriptionEvent('BILLING.SUBSCRIPTION.CREATED', subscriptionId),
          resource: { id: subscriptionId, status: 'APPROVAL_PENDING' },
        });

        expect(await w().service.getForAccount(ws.accountId)).toMatchObject({
          status: 'ACTIVE',
          currentPeriodEnd: next.toISOString(),
        });
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      it('a late ACTIVATED event does not undo a cancellation PayPal already reports', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        await w().service.cancel(ws.organizationId, ws.ownerId);

        await w().intake.process(subscriptionEvent('BILLING.SUBSCRIPTION.ACTIVATED', id));

        expect((await w().service.getForAccount(ws.accountId))!.status).toBe('CANCELLED');
      });

      it('stores SUSPENDED and EXPIRED without changing the plan key (the lapse belongs to billing.reversals-lapse)', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);

        for (const [type, status] of [
          ['BILLING.SUBSCRIPTION.SUSPENDED', 'SUSPENDED'],
          ['BILLING.SUBSCRIPTION.EXPIRED', 'EXPIRED'],
        ]) {
          fake.subscriptions.get(id)!.status = status;
          await w().intake.process(subscriptionEvent(type, id));
          expect((await w().service.getForAccount(ws.accountId))!.status).toBe(status);
        }
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      // A subscription PayPal reports CANCELLED that this account never saw ACTIVE, so only the
      // CANCELLED rule can put the account on the tier.
      const cancelledNeverActive = async (next: Date | null) => {
        const ws = await workspace();
        const { subscriptionId } = await w().service.subscribe(
          ws.organizationId,
          ws.ownerId,
          tier.key
        );
        const stored = fake.subscriptions.get(subscriptionId)!;
        stored.status = 'CANCELLED';
        if (next) {
          stored.billing_info.next_billing_time = next.toISOString();
        }
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
        return { ws, subscriptionId };
      };

      it('puts an account on the tier for a CANCELLED subscription whose period has not ended', async () => {
        const next = inDays(10);
        const { ws, subscriptionId } = await cancelledNeverActive(next);

        await w().intake.process(
          subscriptionEvent('BILLING.SUBSCRIPTION.CANCELLED', subscriptionId)
        );

        expect(await w().service.getForAccount(ws.accountId)).toMatchObject({
          status: 'CANCELLED',
          currentPeriodEnd: next.toISOString(),
        });
        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      it('puts an account on the tier when confirm stores a CANCELLED subscription whose period has not ended', async () => {
        const { ws, subscriptionId } = await cancelledNeverActive(inDays(10));

        await w().service.confirm(ws.organizationId, ws.ownerId, subscriptionId);

        expect(await planKeyOf(ws.accountId)).toBe(tier.key);
      });

      it('leaves an account on PLAN_0 for a CANCELLED subscription whose period has ended', async () => {
        const { ws, subscriptionId } = await cancelledNeverActive(inDays(-1));

        await w().intake.process(
          subscriptionEvent('BILLING.SUBSCRIPTION.CANCELLED', subscriptionId)
        );

        expect((await w().service.getForAccount(ws.accountId))!.status).toBe('CANCELLED');
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });

      it('leaves an account on PLAN_0 for a CANCELLED subscription with no period end at all', async () => {
        const { ws, subscriptionId } = await cancelledNeverActive(null);

        await w().intake.process(
          subscriptionEvent('BILLING.SUBSCRIPTION.CANCELLED', subscriptionId)
        );

        expect(await w().service.getForAccount(ws.accountId)).toMatchObject({
          status: 'CANCELLED',
          currentPeriodEnd: null,
        });
        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });

      it('does not let a CANCELLED subscription whose period has ended confirm to a paid tier', async () => {
        const { ws, subscriptionId } = await cancelledNeverActive(inDays(-1));

        await w().service.confirm(ws.organizationId, ws.ownerId, subscriptionId);

        expect(await planKeyOf(ws.accountId)).toBe('PLAN_0');
      });

      it('does not let a notice about another, not active subscription replace the active one', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const plan = await worker.paypalPlan.findFirst();
        const old = nextId('I');
        fake.subscriptions.set(old, {
          id: old,
          plan_id: plan!.planId,
          custom_id: ws.accountId,
          status: 'CANCELLED',
          billing_info: {},
        });

        await w().intake.process(subscriptionEvent('BILLING.SUBSCRIPTION.CANCELLED', old));

        expect(await worker.billingSubscription.findUnique({ where: { accountId: ws.accountId } })).toMatchObject({
          externalId: id,
          status: 'ACTIVE',
        });
      });

      it('ignores a subscription that is not ours', async () => {
        expect(
          await w().intake.process(subscriptionEvent('BILLING.SUBSCRIPTION.CANCELLED', 'I-UNKNOWN'))
        ).toBe('processed');
        expect(await worker.billingSubscription.count({ where: { externalId: 'I-UNKNOWN' } })).toBe(0);
      });
    });

    describe('PaypalProvider', () => {
      it('hands PayPal-signed requests to the intake: the verified event, then the handlers once', async () => {
        await w().service.onModuleInit();
        const ws = await workspace();
        const id = await subscribed(w(), ws);
        const event = saleEvent(id);
        const rawBody = Buffer.from(JSON.stringify(event));

        const verified = await w().provider.validateWebhook(rawBody, signed);
        expect(verified).toEqual(event);
        expect(await w().provider.processWebhook(verified)).toBe('processed');
        expect(await w().provider.processWebhook(verified)).toBe('duplicate');
        expect(await buckets(ws.accountId)).toHaveLength(1);
      });

      it('answers a request PayPal does not vouch for with a 400 and stores nothing', async () => {
        fake.verification = 'FAILURE';
        const event = saleEvent('I-1');

        const err = await failure(
          Promise.resolve(w().provider.validateWebhook(Buffer.from(JSON.stringify(event)), signed))
        );

        expect(err.getStatus()).toBe(400);
        expect(await worker.paymentEvent.findUnique({ where: { id: event.id } })).toBeNull();
      });

      it('is a web provider', () => {
        expect(w().provider.platform).toBe('web');
      });

      it('lets account deletion go on when the account has no subscription, without calling PayPal', async () => {
        const ws = await workspace();

        await w().provider.cancelAllSubscriptions(ws.organizationId);

        expect(fake.seen).toEqual([]);
      });

      it('cancels the account\'s active subscription when its account is deleted, and a second call changes nothing', async () => {
        const ws = await workspace();
        const id = await subscribed(w(), ws);

        await w().provider.cancelAllSubscriptions(ws.organizationId);
        await w().provider.cancelAllSubscriptions(ws.organizationId);

        expect(calls('POST', `/v1/billing/subscriptions/${id}/cancel`)).toHaveLength(1);
        expect((await w().service.getForAccount(ws.accountId))!.status).toBe('CANCELLED');
      });
    });

    describe('plans controller', () => {
      it('answers GET /billing/plans with the pricing file\'s tiers and the account\'s subscription, null before one exists', async () => {
        const ws = await workspace();

        const before = await w().controller.plans({ id: ws.organizationId } as any);
        // each tier of the file, plus the app features it grants (api.entitlements, E4)
        expect(before).toEqual({
          tiers: paid().map((t) => ({ ...t, currency: 'USD', features: expect.any(Array) })),
          current: null,
        });

        await subscribed(w(), ws);
        const after = await w().controller.plans({ id: ws.organizationId } as any);
        expect(after.current).toMatchObject({ planKey: tier.key, status: 'ACTIVE' });
      });

      it('runs subscribe, confirm, change and cancel for the signed-in owner', async () => {
        const ws = await workspace();
        const org = { id: ws.organizationId } as any;
        const user = { id: ws.ownerId } as any;

        const { subscriptionId, approveUrl } = await w().controller.subscribe(org, user, { planKey: tier.key });
        expect(approveUrl).toContain(subscriptionId);
        fake.subscriptions.get(subscriptionId)!.status = 'ACTIVE';
        fake.subscriptions.get(subscriptionId)!.billing_info.next_billing_time = inDays(30).toISOString();

        expect((await w().controller.confirm(org, user, { subscriptionId })).status).toBe('ACTIVE');
        const preview = await w().controller.preview(org, user, { planKey: otherTier.key });
        expect(preview).toMatchObject({ direction: 'up', sentence: expect.any(String) });
        const changed = await w().controller.change(org, user, { planKey: otherTier.key });
        expect(changed).toEqual({ approveUrl: expect.stringContaining('https://paypal.test/pay/'), preview });
        expect(
          await w().controller.confirmChange(org, user, { orderId: [...fake.orders.keys()][0] })
        ).toEqual({
          granted: otherTier.videos - tier.videos,
          approveUrl: `https://paypal.test/revise/${subscriptionId}`,
        });
        expect(await w().controller.cancel(org, user)).toEqual({
          runsUntil: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
          sentence: expect.any(String),
        });
      });

      it('refuses a member who is not the owner on every mutation with NOT_ACCOUNT_OWNER (403)', async () => {
        const ws = await workspace();
        const org = { id: ws.organizationId } as any;
        const user = { id: await member(ws.organizationId) } as any;

        for (const call of [
          () => w().controller.subscribe(org, user, { planKey: tier.key }),
          () => w().controller.confirm(org, user, { subscriptionId: 'I-1' }),
          () => w().controller.preview(org, user, { planKey: tier.key }),
          () => w().controller.change(org, user, { planKey: tier.key }),
          () => w().controller.confirmChange(org, user, { orderId: 'ORD-1' }),
          () => w().controller.cancel(org, user),
        ]) {
          const err = await failure(call());
          expect([err.getStatus(), bodyOf(err).code]).toEqual([403, 'NOT_ACCOUNT_OWNER']);
        }
      });
    });
  });

  describe('request bodies', () => {
    const invalid = async (dto: object) => (await validate(dto)).length > 0;

    it('needs a non-empty planKey on subscribe, change and its preview', async () => {
      expect(await invalid(Object.assign(new PlanKeyDto(), { planKey: 'PLAN_1' }))).toBe(false);
      expect(await invalid(Object.assign(new PlanKeyDto(), { planKey: '' }))).toBe(true);
      expect(await invalid(Object.assign(new PlanKeyDto(), { planKey: 7 }))).toBe(true);
      expect(await invalid(new PlanKeyDto())).toBe(true);
    });

    it('needs a non-empty orderId to confirm a change', async () => {
      expect(await invalid(Object.assign(new PlanChangeConfirmDto(), { orderId: 'ORD-1' }))).toBe(false);
      expect(await invalid(Object.assign(new PlanChangeConfirmDto(), { orderId: '' }))).toBe(true);
      expect(await invalid(new PlanChangeConfirmDto())).toBe(true);
    });

    it('needs a non-empty subscriptionId on confirm', async () => {
      expect(await invalid(Object.assign(new PlanConfirmDto(), { subscriptionId: 'I-1' }))).toBe(false);
      expect(await invalid(Object.assign(new PlanConfirmDto(), { subscriptionId: '' }))).toBe(true);
      expect(await invalid(new PlanConfirmDto())).toBe(true);
    });
  });

  // The credits of the first plan under test as the pricing file has them, before any test edits them.
  function savedTierCredits() {
    return (
      (JSON.parse(savedPlans) as { key: string; videos: number }[]).find(
        (plan) => plan.key === 'PLAN_4'
      )!.videos * PRICING.levels.heavy
    );
  }
});

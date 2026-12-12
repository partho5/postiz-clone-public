// PayPal reversals and lapse: a refund or reversal takes back the credits it paid for, in
// proportion and even into a negative balance; a sale refund waits for its renewal; a plan that is no
// longer paid for falls back to PLAN_0; the daily poll catches what webhooks missed.
//
// Runs against a real Postgres (migrated and given the API role by the jest global setup), on both
// database roles, with the real PayPal client, webhook intake, subscriptions, pricing and
// credit services; a local HTTP server stands in for PayPal.
import { HttpException, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import * as Sentry from '@sentry/nestjs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'http';
import { AddressInfo } from 'net';
import { randomUUID } from 'crypto';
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
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.repository';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { CreditGrantsRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.repository';
import { CreditGrantsService } from '@gitroom/nestjs-libraries/database/prisma/credits/grants/credit.grants.service';
import { PaypalClient } from '@gitroom/nestjs-libraries/services/paypal/paypal.client';
import { PaypalEventsRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.events.repository';
import {
  PaypalEvent,
  PaypalWebhookIntake,
} from '@gitroom/nestjs-libraries/database/prisma/billing/paypal-events/paypal.webhook.intake';
import { PaypalSubscriptionsRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.repository';
import { PaypalSubscriptionsService } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.service';
import { VideosPurchaseRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.repository';
import { VideosPurchaseService } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.service';
import { CreditBalanceRepository } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.repository';
import { CreditBalanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/balance/credit.balance.service';
import { ReversalsRepository } from '@gitroom/nestjs-libraries/database/prisma/billing/reversals/reversals.repository';
import { ReversalsService } from '@gitroom/nestjs-libraries/database/prisma/billing/reversals/reversals.service';

jest.mock('@sentry/nestjs', () => ({
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
// Modules that pull ESM-only packages ts-jest cannot load; nothing here calls them
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
  socialIntegrationList: [],
}));

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

// The video plan the subscriptions here are on, read from the pricing file (plan keys are numbers, TSP-19), and
// what one renewal of it grants. Its price splits into an exact third, so a one-third refund takes back a third.
const tier = PRICING.plans.find((plan) => plan.key === 'PLAN_6')!;
const renewalCredits = tier.videos * PRICING.levels.heavy;
const afterThirdRefunded = renewalCredits - renewalCredits / 3;
const salePrice = (tier.priceCents / 100).toFixed(2);
const thirdOfSale = (tier.priceCents / 300).toFixed(2);

type Seen = { method: string; url: string };
interface FakeSubscription {
  id: string;
  plan_id: string;
  custom_id: string;
  status: string;
  billing_info: { next_billing_time?: string };
}

// An order as PayPal lists it: its capture and the refunds made on it so far.
interface FakeOrder {
  purchase_units: {
    payments: {
      captures: { id: string; status: string }[];
      refunds: {
        id: string;
        status: string;
        create_time: string;
        amount: { currency_code: string; value: string };
      }[];
    };
  }[];
}

// What the stand-in PayPal holds, replaced before every test.
let fake: {
  seen: Seen[];
  subscriptions: Map<string, FakeSubscription>;
  captures: Map<
    string,
    {
      id: string;
      custom_id?: string;
      amount: { currency_code: string; value: string };
    }
  >;
  sales: Map<
    string,
    { id: string; amount: { currency: string; total: string } }
  >;
  orders: Map<string, FakeOrder>;
  events: PaypalEvent[];
  failing: Set<string>;
};
let server: Server;
let baseUrl: string;

// Answers with JSON.
const reply = (res: ServerResponse, status: number, body?: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body ?? {}));
};

// One PayPal call: the answer a real PayPal gives for the reads the service makes.
const paypal = (
  method: string,
  path: string,
  query: string,
  res: ServerResponse
) => {
  fake.seen.push({ method, url: path + query });
  if ([...fake.failing].some((prefix) => path.startsWith(prefix))) {
    return reply(res, 500, { name: 'INTERNAL_SERVICE_ERROR' });
  }
  if (path === '/v1/notifications/webhooks-events') {
    return reply(res, 200, { events: fake.events });
  }
  let match = path.match(
    /^\/v1\/billing\/subscriptions\/([^/]+)(\/transactions)?$/
  );
  if (match) {
    const subscription = fake.subscriptions.get(match[1]);
    if (!subscription) {
      return reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
    }
    return reply(res, 200, match[2] ? { transactions: [] } : subscription);
  }
  match = path.match(/^\/v2\/payments\/captures\/([^/]+)$/);
  if (match) {
    const capture = fake.captures.get(match[1]);
    return capture
      ? reply(res, 200, capture)
      : reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
  }
  match = path.match(/^\/v2\/checkout\/orders\/([^/]+)$/);
  if (match) {
    const order = fake.orders.get(match[1]);
    return order
      ? reply(res, 200, order)
      : reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
  }
  match = path.match(/^\/v1\/payments\/sale\/([^/]+)$/);
  if (match) {
    const sale = fake.sales.get(match[1]);
    return sale
      ? reply(res, 200, sale)
      : reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
  }
  return reply(res, 404, { name: 'RESOURCE_NOT_FOUND' });
};

// Empties the stand-in PayPal.
const resetFake = () => {
  fake = {
    seen: [],
    subscriptions: new Map(),
    captures: new Map(),
    sales: new Map(),
    orders: new Map(),
    events: [],
    failing: new Set(),
  };
};

beforeAll(async () => {
  resetFake();
  server = createServer((req: IncomingMessage, res) => {
    req.resume();
    req.on('end', () => {
      const parsed = new URL(req.url!, 'http://paypal.test');
      if (parsed.pathname === '/v1/oauth2/token') {
        return reply(res, 200, { access_token: 'token', expires_in: 32400 });
      }
      paypal(req.method!, parsed.pathname, parsed.search, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const DAY = 24 * 60 * 60 * 1000;
// PayPal's ids are unique across accounts; the tests make theirs unique across tests, since a
// refund id held by another account is an idempotency conflict.
let run = randomUUID();
const id = (name: string) => `${name}-${run}`;
// The moment this many days from now.
const inDays = (days: number) => new Date(Date.now() + days * DAY);

// A PAYMENT.SALE.COMPLETED event for a subscription.
const saleCompleted = (
  subscriptionId: string,
  saleId: string
): PaypalEvent => ({
  id: 'WH-' + randomUUID(),
  event_type: 'PAYMENT.SALE.COMPLETED',
  resource_type: 'sale',
  resource: {
    id: saleId,
    state: 'completed',
    billing_agreement_id: subscriptionId,
    create_time: new Date().toISOString(),
  },
  create_time: new Date().toISOString(),
});

// PayPal's webhook for a refunded or reversed plan payment: the resource is the refund, naming its sale.
const saleReturned = (
  type: 'PAYMENT.SALE.REFUNDED' | 'PAYMENT.SALE.REVERSED',
  saleId: string,
  refundId: string,
  total: string,
  id = 'WH-' + randomUUID(),
  createTime = new Date().toISOString()
): PaypalEvent => ({
  id,
  event_type: type,
  resource_type: 'refund',
  resource: {
    id: refundId,
    sale_id: saleId,
    state: 'completed',
    amount: { currency: 'USD', total },
  },
  create_time: createTime,
});

// A webhook about a subscription (BILLING.SUBSCRIPTION.*) or a dispute.
const simpleEvent = (type: string, resourceId: string): PaypalEvent => ({
  id: 'WH-' + randomUUID(),
  event_type: type,
  resource_type: 'resource',
  resource: { id: resourceId },
  create_time: new Date().toISOString(),
});

describeDb('ReversalsService (Postgres)', () => {
  let apiService: PrismaService;
  let workerService: PrismaService;
  let db: PrismaClient;
  const savedWorkerUrl = process.env.DATABASE_WORKER_URL;
  const savedEnv: Record<string, string | undefined> = {};
  const envNames = [
    'PAYPAL_API_BASE',
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PAYPAL_WEBHOOK_ID',
    'FRONTEND_URL',
  ];

  // The services on a given database client, wired as the database module wires them; the
  // subscriptions service registers its handlers while PayPal is unconfigured, so it creates no plans.
  const wire = async (prisma: PrismaService) => {
    const repo = new PrismaRepository<any>(prisma);
    const accounts = new AccountsService(
      new AccountsRepository(repo, repo, repo)
    );
    const scope = new MoneyScope(new PrismaTransaction(prisma), accounts);
    const creditsRepository = new CreditsRepository(scope, repo, repo, repo);
    const credits = new CreditsService(creditsRepository, accounts, scope);
    const pricing = new PricingService(new PricingRepository(repo));
    const grants = new CreditGrantsService(
      creditsRepository,
      new CreditGrantsRepository(scope)
    );
    const client = new PaypalClient();
    const intake = new PaypalWebhookIntake(
      client,
      new PaypalEventsRepository(new PrismaTransaction(prisma), repo)
    );
    const subscriptionsRepository = new PaypalSubscriptionsRepository(
      repo,
      repo,
      repo
    );
    const orders = new VideosPurchaseService(
      new VideosPurchaseRepository(repo, scope),
      client,
      grants,
      pricing,
      intake,
      accounts,
      new CreditBalanceService(
        accounts,
        pricing,
        new CreditBalanceRepository(scope, repo, repo)
      )
    );
    const subscriptions = new PaypalSubscriptionsService(
      client,
      intake,
      subscriptionsRepository,
      pricing,
      grants,
      accounts,
      orders,
      { lowerToPlatformLimit: async () => undefined } as any
    );
    const reversals = new ReversalsService(
      new ReversalsRepository(repo),
      client,
      intake,
      subscriptions,
      orders,
      grants,
      accounts
    );
    const clientId = process.env.PAYPAL_CLIENT_ID;
    delete process.env.PAYPAL_CLIENT_ID;
    await subscriptions.onModuleInit();
    process.env.PAYPAL_CLIENT_ID = clientId;
    reversals.onModuleInit();
    return {
      reversals,
      subscriptions,
      subscriptionsRepository,
      intake,
      credits,
      grants,
      accounts,
    };
  };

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
    db = new PrismaClient({ datasourceUrl: url });
    const repo = new PrismaRepository<any>(apiService);
    const accounts = new AccountsService(
      new AccountsRepository(repo, repo, repo)
    );
    const scope = new MoneyScope(new PrismaTransaction(apiService), accounts);
    await new PricingService(new PricingRepository(repo)).sync();
  });

  afterAll(async () => {
    await apiService.$disconnect();
    await workerService.$disconnect();
    await db.$disconnect();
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
    run = randomUUID();
    jest.clearAllMocks();
    process.env.PAYPAL_API_BASE = baseUrl;
    process.env.PAYPAL_CLIENT_ID = 'client-id';
    process.env.PAYPAL_CLIENT_SECRET = 'client-secret';
    process.env.PAYPAL_WEBHOOK_ID = 'WH-CONFIG';
    process.env.FRONTEND_URL = 'https://app.test';
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await db.billingSubscription.deleteMany();
    await db.paypalPlan.deleteMany();
    await db.paypalPlan.create({
      data: {
        planKey: tier.key,
        productId: 'PROD-1',
        planId: `P-${tier.key}`,
        priceCents: tier.priceCents,
        chargedCents: tier.priceCents,
        currency: 'USD',
      },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // A workspace whose account belongs to its owner.
  const workspace = async (accounts: AccountsService) => {
    const org = await db.organization.create({
      data: {
        name: 'ws-' + randomUUID(),
        users: {
          create: {
            role: 'SUPERADMIN',
            user: {
              create: {
                email: randomUUID() + '@test.local',
                providerName: 'LOCAL',
                timezone: 0,
              },
            },
          },
        },
      },
    });
    const accountId = await accounts.getAccountIdForOrganization(org.id);
    const account = await db.account.findUniqueOrThrow({
      where: { id: accountId },
    });
    return { organizationId: org.id, accountId, ownerId: account.ownerId };
  };

  // The account's plan key.
  const planKey = async (accountId: string) =>
    (await db.account.findUniqueOrThrow({ where: { id: accountId } })).planKey;

  // The credits an account can spend now (negative while reversals are owed).
  const available = async (credits: CreditsService, organizationId: string) =>
    (await credits.balance(organizationId)).available;

  // The REVERSAL bucket a refund or reversal id wrote, or null.
  const reversal = (accountId: string, id: string) =>
    db.creditBucket.findFirst({
      where: { accountId, grantKey: `paypal:reversal:${id}` },
    });

  // The error status and body a call fails with.
  const failure = async (call: Promise<unknown>) => {
    try {
      await call;
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const http = error as HttpException;
      return { status: http.getStatus(), body: http.getResponse() as any };
    }
    throw new Error('the call did not fail');
  };

  type Wired = Awaited<ReturnType<typeof wire>>;

  // An account on the tier whose renewal of `sale` was processed: renewalCredits granted, salePrice paid.
  const subscribed = async (wired: Wired, nextBilling = inDays(30)) => {
    const ws = await workspace(wired.accounts);
    const subscriptionId = 'I-' + randomUUID();
    fake.subscriptions.set(subscriptionId, {
      id: subscriptionId,
      plan_id: `P-${tier.key}`,
      custom_id: ws.accountId,
      status: 'ACTIVE',
      billing_info: { next_billing_time: nextBilling.toISOString() },
    });
    await wired.subscriptions.syncFromPaypal(subscriptionId);
    const saleId = 'SALE-' + randomUUID();
    fake.sales.set(saleId, {
      id: saleId,
      amount: { currency: 'USD', total: salePrice },
    });
    const renewal = saleCompleted(subscriptionId, saleId);
    expect(await wired.intake.process(renewal)).toBe('processed');
    return { ...ws, subscriptionId, saleId, renewalId: renewal.id };
  };

  describe.each(['api', 'worker'] as const)('as the %s role', (role) => {
    const svc = () => wire(role === 'api' ? apiService : workerService);

    describe('plan payment refunds and reversals', () => {
      it('takes back the share of the renewal credits that the refunded money is of the sale', async () => {
        const w = await svc();
        const s = await subscribed(w);

        const outcome = await w.intake.process(
          saleReturned('PAYMENT.SALE.REFUNDED', s.saleId, id('REF-1'), thirdOfSale)
        );

        expect(outcome).toBe('processed');
        expect(await available(w.credits, s.organizationId)).toBe(afterThirdRefunded);
        expect(await reversal(s.accountId, id('REF-1'))).toMatchObject({
          type: 'REVERSAL',
          initial: -renewalCredits / 3,
        });
      });

      it('takes back the whole renewal on a full refund and on a reversal, once per refund id', async () => {
        const w = await svc();
        const refunded = await subscribed(w);
        const reversed = await subscribed(w);
        const again = saleReturned(
          'PAYMENT.SALE.REFUNDED',
          refunded.saleId,
          id('REF-1'),
          salePrice
        );

        await w.intake.process(again);
        await w.intake.process({ ...again, id: 'WH-' + randomUUID() });
        await w.intake.process(
          saleReturned(
            'PAYMENT.SALE.REVERSED',
            reversed.saleId,
            id('REV-1'),
            salePrice
          )
        );

        expect(await available(w.credits, refunded.organizationId)).toBe(0);
        expect(await available(w.credits, reversed.organizationId)).toBe(0);
        expect(
          await db.creditBucket.count({
            where: { accountId: refunded.accountId, type: 'REVERSAL' },
          })
        ).toBe(1);
      });

      it('fails while the renewal is unprocessed, and takes the credits back once the renewal is processed', async () => {
        const w = await svc();
        const ws = await workspace(w.accounts);
        const subscriptionId = 'I-' + randomUUID();
        fake.subscriptions.set(subscriptionId, {
          id: subscriptionId,
          plan_id: `P-${tier.key}`,
          custom_id: ws.accountId,
          status: 'ACTIVE',
          billing_info: { next_billing_time: inDays(30).toISOString() },
        });
        const saleId = 'SALE-' + randomUUID();
        fake.sales.set(saleId, {
          id: saleId,
          amount: { currency: 'USD', total: salePrice },
        });
        const refund = saleReturned(
          'PAYMENT.SALE.REFUNDED',
          saleId,
          id('REF-1'),
          thirdOfSale
        );

        await expect(w.intake.process(refund)).rejects.toThrow();
        expect(
          (
            await db.paymentEvent.findUniqueOrThrow({
              where: { id: refund.id },
            })
          ).processedAt
        ).toBeNull();
        await w.intake.process(saleCompleted(subscriptionId, saleId));
        expect(await available(w.credits, ws.organizationId)).toBe(renewalCredits);
        expect(await w.intake.process(refund)).toBe('processed');

        expect(await available(w.credits, ws.organizationId)).toBe(afterThirdRefunded);
      });

      it('alerts and counts a refund processed when its renewal never was and it is older than the replay window', async () => {
        const w = await svc();
        const old = saleReturned(
          'PAYMENT.SALE.REFUNDED',
          'SALE-' + randomUUID(),
          id('REF-1'),
          thirdOfSale,
          undefined,
          new Date(Date.now() - 4 * DAY).toISOString()
        );

        expect(await w.intake.process(old)).toBe('processed');

        expect(
          (await db.paymentEvent.findUniqueOrThrow({ where: { id: old.id } }))
            .processedAt
        ).not.toBeNull();
        expect(Sentry.captureMessage).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            extra: expect.objectContaining({ eventId: old.id }),
          })
        );
      });

      it('has nothing to take back when the renewal granted nothing, or the subscription is not ours', async () => {
        const w = await svc();
        const none = await subscribed(w);
        await db.creditEntry.deleteMany({
          where: { accountId: none.accountId },
        });
        await db.creditBucket.deleteMany({
          where: { accountId: none.accountId },
        });
        const foreignSale = 'SALE-' + randomUUID();
        await w.intake.process(saleCompleted('I-unknown', foreignSale));

        expect(
          await w.intake.process(
            saleReturned(
              'PAYMENT.SALE.REFUNDED',
              none.saleId,
              id('REF-1'),
              thirdOfSale
            )
          )
        ).toBe('processed');
        expect(
          await w.intake.process(
            saleReturned(
              'PAYMENT.SALE.REFUNDED',
              foreignSale,
              id('REF-2'),
              thirdOfSale
            )
          )
        ).toBe('processed');

        expect(
          await db.creditBucket.count({ where: { accountId: none.accountId } })
        ).toBe(0);
      });
    });

    describe('bought videos refunds and reversals', () => {
      // An order of 3 videos paid $30 by capture CAP-<run>, its videos granted under the order's key.
      const bought = async (w: Wired, kind = 'extra') => {
        const ws = await workspace(w.accounts);
        const row = await db.videoOrder.create({
          data: {
            accountId: ws.accountId,
            userId: ws.ownerId,
            kind,
            videos: 3,
            unitPriceCents: 1000,
            priceCents: 3000,
            currency: 'USD',
            paypalOrderId: id('ORD'),
            captureId: id('CAP'),
            status: 'CAPTURED',
            grantedAt: new Date(),
          },
        });
        await w.grants.grantUntil(ws.accountId, {
          type: kind === 'single' ? 'SINGLE' : 'EXTRA',
          source: 'PURCHASE',
          amount: 3000,
          expiresAt: inDays(30),
          unitPriceCents: 1000,
          grantKey: `order:${row.id}`,
        });
        fake.captures.set(id('CAP'), {
          id: id('CAP'),
          custom_id: row.id,
          amount: { currency_code: 'USD', value: '30.00' },
        });
        return { ...ws, row };
      };

      // PayPal's webhook for a refund of a capture: the resource is the refund, linking up to its capture.
      const captureRefunded = (refundId: string, value: string): PaypalEvent => ({
        id: 'WH-' + randomUUID(),
        event_type: 'PAYMENT.CAPTURE.REFUNDED',
        resource_type: 'refund',
        resource: {
          id: refundId,
          amount: { currency_code: 'USD', value },
          links: [
            { rel: 'up', href: `https://paypal.test/v2/payments/captures/${id('CAP')}` },
          ],
        },
        create_time: new Date().toISOString(),
      });

      it('takes back the share of the videos that the refunded money is of the payment, once per refund id', async () => {
        const w = await svc();
        const b = await bought(w);

        const event = captureRefunded(id('REF-1'), '10.00');
        await w.intake.process(event);
        await w.intake.process({ ...event, id: 'WH-' + randomUUID() });

        expect(await reversal(b.accountId, id('REF-1'))).toMatchObject({
          type: 'REVERSAL',
          initial: -1000,
        });
        expect(await available(w.credits, b.organizationId)).toBe(2000);
      });

      it('takes back all of the videos of a single order on a reversal of its capture', async () => {
        const w = await svc();
        const b = await bought(w, 'single');

        await w.intake.process({
          id: 'WH-' + randomUUID(),
          event_type: 'PAYMENT.CAPTURE.REVERSED',
          resource_type: 'capture',
          resource: { id: id('CAP') },
          create_time: new Date().toISOString(),
        });

        expect(await available(w.credits, b.organizationId)).toBe(0);
      });

      it('takes back the videos an upgrade paid for the same way', async () => {
        const w = await svc();
        const b = await bought(w, 'upgrade');

        await w.intake.process(captureRefunded(id('REF-1'), '30.00'));

        expect(await available(w.credits, b.organizationId)).toBe(0);
      });

      it('leaves a capture that is not one of ours alone', async () => {
        const w = await svc();
        const b = await bought(w);
        fake.captures.set(id('CAP'), {
          id: id('CAP'),
          amount: { currency_code: 'USD', value: '30.00' },
        });
        await db.videoOrder.update({
          where: { id: b.row.id },
          data: { captureId: null },
        });

        await w.intake.process(captureRefunded(id('REF-1'), '30.00'));

        expect(await available(w.credits, b.organizationId)).toBe(3000);
      });
    });

    describe('disputes', () => {
      it('only logs them, moving no credits and changing no plan', async () => {
        const w = await svc();
        const t = await subscribed(w);

        expect(
          await w.intake.process(
            simpleEvent('CUSTOMER.DISPUTE.CREATED', 'PP-D-1')
          )
        ).toBe('processed');
        expect(
          await w.intake.process(
            simpleEvent('CUSTOMER.DISPUTE.RESOLVED', 'PP-D-1')
          )
        ).toBe('processed');

        expect(await available(w.credits, t.organizationId)).toBe(renewalCredits);
        expect(
          await db.creditBucket.count({
            where: { accountId: t.accountId, type: 'REVERSAL' },
          })
        ).toBe(0);
      });
    });

    describe('the end of a subscription', () => {
      // Sets what PayPal now says about the subscription, then delivers the matching notice.
      const ends = async (
        w: Wired,
        s: { subscriptionId: string },
        status: string,
        nextBilling?: Date
      ) => {
        const state = fake.subscriptions.get(s.subscriptionId)!;
        state.status = status;
        if (nextBilling) {
          state.billing_info.next_billing_time = nextBilling.toISOString();
        }
        return w.intake.process(
          simpleEvent(`BILLING.SUBSCRIPTION.${status}`, s.subscriptionId)
        );
      };

      it.each(['SUSPENDED', 'EXPIRED'])(
        'puts the account on PLAN_0 at once when the subscription is %s',
        async (status) => {
          const w = await svc();
          const s = await subscribed(w);
          expect(await planKey(s.accountId)).toBe(tier.key);

          expect(await ends(w, s, status)).toBe('processed');

          expect(await planKey(s.accountId)).toBe('PLAN_0');
        }
      );

      it('keeps the tier of a cancelled subscription until its paid period ends, then puts the account on PLAN_0', async () => {
        const w = await svc();
        const s = await subscribed(w);

        await ends(w, s, 'CANCELLED');
        expect(await planKey(s.accountId)).toBe(tier.key);
        await ends(w, s, 'CANCELLED', inDays(-1));

        expect(await planKey(s.accountId)).toBe('PLAN_0');
      });

      it('leaves credits and reserved posts as they are', async () => {
        const w = await svc();
        const s = await subscribed(w);
        const key = 'post:' + randomUUID();
        // One Basic AI edit held (a priced action that still exists), paid by a grant of its own
        const cost = PRICING.actions.find((x) => x.key === 'ai.edit.basic')!.cost;
        await w.credits.grant(s.accountId, { type: 'EXTRA', source: 'PURCHASE', amount: cost });
        await w.credits.reserve({
          organizationId: s.organizationId,
          actionKey: 'ai.edit.basic',
          idempotencyKey: key,
        });

        await ends(w, s, 'SUSPENDED');

        expect(await planKey(s.accountId)).toBe('PLAN_0');
        expect(await available(w.credits, s.organizationId)).toBe(renewalCredits);
        expect(
          (
            await db.creditLedger.findUniqueOrThrow({
              where: { idempotencyKey: key },
            })
          ).status
        ).toBe('RESERVED');
      });

      it('ignores a subscription that is not ours', async () => {
        const w = await svc();
        const s = await subscribed(w);

        expect(
          await w.intake.process(
            simpleEvent('BILLING.SUBSCRIPTION.SUSPENDED', 'I-unknown')
          )
        ).toBe('processed');

        expect(await planKey(s.accountId)).toBe(tier.key);
      });
    });

    describe('enforceLapse', () => {
      // An account on the tier holding a stored subscription with this status and period end.
      const holding = async (w: Wired, status: string, end: Date | null) => {
        const ws = await workspace(w.accounts);
        await db.account.update({
          where: { id: ws.accountId },
          data: { planKey: tier.key },
        });
        await w.subscriptionsRepository.save({
          accountId: ws.accountId,
          externalId: 'I-' + randomUUID(),
          planKey: tier.key,
          status,
          currentPeriodEnd: end,
          cancelAtPeriodEnd: status === 'CANCELLED',
          lockedPriceCents: tier.priceCents,
          lockedVideos: tier.videos,
        });
        return ws;
      };

      it.each([
        ['SUSPENDED', 30, true],
        ['EXPIRED', 30, true],
        ['CANCELLED', 5, false],
        ['CANCELLED', -1, true],
        ['CANCELLED', null, true],
        ['ACTIVE', 5, false],
        ['ACTIVE', -1, true],
        ['ACTIVE', null, false],
        ['APPROVAL_PENDING', null, false],
      ] as const)(
        '%s with a period end %s days away: lapsed is %s',
        async (status, days, lapsed) => {
          const w = await svc();
          const ws = await holding(
            w,
            status,
            days === null ? null : inDays(days)
          );

          const result = await w.reversals.enforceLapse(ws.accountId);

          expect(result).toEqual({
            planKey: lapsed ? 'PLAN_0' : tier.key,
            changed: lapsed,
          });
          expect(await planKey(ws.accountId)).toBe(lapsed ? 'PLAN_0' : tier.key);
        }
      );

      it('changes nothing the second time, for an account already on PLAN_0, and for one with no subscription', async () => {
        const w = await svc();
        const ws = await holding(w, 'SUSPENDED', null);
        const bare = await workspace(w.accounts);
        await db.account.update({
          where: { id: bare.accountId },
          data: { planKey: tier.key },
        });

        expect((await w.reversals.enforceLapse(ws.accountId)).changed).toBe(
          true
        );
        expect(await w.reversals.enforceLapse(ws.accountId)).toEqual({
          planKey: 'PLAN_0',
          changed: false,
        });
        expect(await w.reversals.enforceLapse(bare.accountId)).toEqual({
          planKey: tier.key,
          changed: false,
        });
      });

      it('judges the period against the given moment', async () => {
        const w = await svc();
        const ws = await holding(w, 'CANCELLED', inDays(5));

        expect(
          (await w.reversals.enforceLapse(ws.accountId, inDays(4))).changed
        ).toBe(false);
        expect(await w.reversals.enforceLapse(ws.accountId, inDays(6))).toEqual(
          { planKey: 'PLAN_0', changed: true }
        );
      });

      it('answers 404 for an account that does not exist', async () => {
        const w = await svc();

        const error = await failure(w.reversals.enforceLapse(randomUUID()));

        expect(error.status).toBe(404);
      });
    });

    describe('dailyPoll', () => {
      it('replays the last three days of PayPal events, applying a refund whose webhook was lost, once', async () => {
        const w = await svc();
        const t = await subscribed(w);
        const now = new Date();
        fake.events = [
          saleReturned('PAYMENT.SALE.REFUNDED', t.saleId, id('REF-1'), thirdOfSale),
        ];

        const first = await w.reversals.dailyPoll(now);
        const second = await w.reversals.dailyPoll(now);

        const listing = fake.seen.find((s) =>
          s.url.startsWith('/v1/notifications/webhooks-events')
        )!;
        expect(decodeURIComponent(listing.url)).toContain(
          `start_time=${new Date(now.getTime() - 3 * DAY).toISOString()}`
        );
        expect(first.replayed).toBe(1);
        expect(second.replayed).toBe(0);
        expect(await available(w.credits, t.organizationId)).toBe(afterThirdRefunded);
      });

      it('puts an account on PLAN_0 within one poll even though every webhook was lost', async () => {
        const w = await svc();
        const lost = await subscribed(w);
        const kept = await subscribed(w);
        fake.subscriptions.get(lost.subscriptionId)!.status = 'SUSPENDED';

        const result = await w.reversals.dailyPoll();

        expect(result).toEqual({ replayed: 0, checked: 2, lapsed: 1 });
        expect(await planKey(lost.accountId)).toBe('PLAN_0');
        expect(await planKey(kept.accountId)).toBe(tier.key);
      });

      it('syncs every PayPal subscription, a page at a time', async () => {
        const w = await svc();
        const count = 101;
        const ids = Array.from({ length: count }, () => randomUUID());
        await db.user.createMany({
          data: ids.map((id) => ({
            id,
            email: id + '@test.local',
            providerName: 'LOCAL',
            timezone: 0,
          })),
        });
        await db.account.createMany({
          data: ids.map((ownerId) => ({ ownerId })),
        });
        const accounts = await db.account.findMany({
          where: { ownerId: { in: ids } },
        });
        for (const account of accounts) {
          const externalId = 'I-' + account.id;
          fake.subscriptions.set(externalId, {
            id: externalId,
            plan_id: `P-${tier.key}`,
            custom_id: account.id,
            status: 'ACTIVE',
            billing_info: { next_billing_time: inDays(30).toISOString() },
          });
        }
        await db.billingSubscription.createMany({
          data: accounts.map((account) => ({
            accountId: account.id,
            provider: 'paypal',
            externalId: 'I-' + account.id,
            planKey: tier.key,
            status: 'APPROVAL_PENDING',
            lockedPriceCents: tier.priceCents,
            lockedVideos: tier.videos,
          })),
        });

        const result = await w.reversals.dailyPoll();

        expect(result).toEqual({ replayed: 0, checked: count, lapsed: 0 });
        expect(
          await db.account.count({
            where: { ownerId: { in: ids }, planKey: tier.key },
          })
        ).toBe(count);
      });

      it('carries on past a subscription PayPal does not know and one it cannot read', async () => {
        const w = await svc();
        const lapsing = await subscribed(w);
        const unknown = await subscribed(w);
        const broken = await subscribed(w);
        fake.subscriptions.get(lapsing.subscriptionId)!.status = 'EXPIRED';
        fake.subscriptions.delete(unknown.subscriptionId);
        fake.failing.add(`/v1/billing/subscriptions/${broken.subscriptionId}`);

        const result = await w.reversals.dailyPoll();

        expect(result).toEqual({ replayed: 0, checked: 1, lapsed: 1 });
        expect(await planKey(lapsing.accountId)).toBe('PLAN_0');
        expect(Sentry.captureException).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            extra: { subscriptionId: broken.subscriptionId },
          })
        );
      });

      it('does nothing, and asks PayPal nothing, while PayPal is not configured', async () => {
        const w = await svc();
        await subscribed(w);
        fake.seen = [];
        delete process.env.PAYPAL_CLIENT_SECRET;

        const result = await w.reversals.dailyPoll();

        expect(result).toEqual({ replayed: 0, checked: 0, lapsed: 0 });
        expect(fake.seen).toEqual([]);
      });
    });
  });
});

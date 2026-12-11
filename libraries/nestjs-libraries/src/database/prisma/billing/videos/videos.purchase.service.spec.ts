// Videos paid for with a PayPal order: extra videos are quoted at the plan's rate of the month and single videos
// at the list price; the order is created at the snapshotted price, a capture is read back and checked against
// that price, and the videos are granted once under the order's key. No database: PayPal, the repository and
// the grants are stand-ins.
import { HttpException } from '@nestjs/common';
import dayjs from 'dayjs';
import { PaypalApiError } from '@gitroom/nestjs-libraries/services/paypal/paypal.client';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { VideosPurchaseService } from '@gitroom/nestjs-libraries/database/prisma/billing/videos/videos.purchase.service';

const row = (over: Record<string, unknown> = {}) =>
  ({
    id: 'row-1',
    accountId: 'acc-1',
    kind: 'upgrade',
    videos: 22,
    unitPriceCents: 640,
    priceCents: 14100,
    currency: 'USD',
    paypalOrderId: 'ORD-1',
    status: 'CREATED',
    ...over,
  }) as any;

const paypalOrder = (captures: object[]) => ({
  id: 'ORD-1',
  purchase_units: [{ payments: { captures } }],
});
const paid = { id: 'CAP-1', status: 'COMPLETED', amount: { currency_code: 'USD', value: '141.00' } };

const DAY = 24 * 60 * 60 * 1000;

describe('VideosPurchaseService', () => {
  let client: { request: jest.Mock; isConfigured: jest.Mock };
  let repository: Record<string, jest.Mock>;
  let grants: { grantUntil: jest.Mock };
  let intake: { on: jest.Mock };
  let balance: { view: jest.Mock };
  let service: VideosPurchaseService;

  beforeEach(() => {
    client = { request: jest.fn(), isConfigured: jest.fn(() => true) };
    repository = {
      subscription: jest.fn(async () => null),
      planVideosEnd: jest.fn(async () => null),
      findByCapture: jest.fn(async () => null),
      create: jest.fn(async (order: any) => ({ ...order, status: 'CREATED' })),
      setStatus: jest.fn(async (id: string, status: string) => row({ id, status })),
      findForAccount: jest.fn(),
      findByReference: jest.fn(),
      markCaptured: jest.fn(),
    };
    grants = { grantUntil: jest.fn() };
    intake = { on: jest.fn() };
    balance = { view: jest.fn(async () => ({ whole: 3 })) };
    service = new VideosPurchaseService(
      repository as any,
      client as any,
      grants as any,
      new PricingService({} as any),
      intake as any,
      {
        getAccountIdForOrganization: jest.fn(async () => 'acc-1'),
        getAccountById: jest.fn(async () => ({ id: 'acc-1', ownerId: 'u-1' })),
      } as any,
      balance as any
    );
    process.env.FRONTEND_URL = 'https://app.test';
  });

  // The paid plan an account holds, as the repository reads it.
  const subscription = (over: Record<string, unknown> = {}) => ({
    planKey: 'PLAN_5',
    status: 'ACTIVE',
    currentPeriodEnd: new Date(Date.now() + 20 * DAY),
    lockedPriceCents: 6900,
    lockedVideos: 8,
    periodStart: new Date(Date.now() - 10 * DAY),
    pricePaidCents: 6900,
    ...over,
  });

  describe('quote', () => {
    it('prices extra videos on an Edit + Post plan at the plan\'s rate: 3 videos at 862 is 2586', async () => {
      const lastsUntil = new Date(Date.now() + 50 * DAY);
      repository.subscription.mockResolvedValue(subscription());
      repository.planVideosEnd.mockResolvedValue(lastsUntil);

      expect(await service.quote('org-1', 3)).toEqual({
        kind: 'extra',
        count: 3,
        unitPriceCents: 862,
        totalCents: 2586,
        validUntil: lastsUntil.toISOString().slice(0, 10),
        sentence:
          'As per your active plan (Twice a week), you get every extra video for $8.62.',
      });
    });

    it('prices a video without a plan at the single price, usable for 90 days (Free quote(1) is 1000 / 1000)', async () => {
      const quote = await service.quote('org-1', 1);

      expect(quote).toEqual({
        kind: 'single',
        count: 1,
        unitPriceCents: 1000,
        totalCents: 1000,
        validUntil: new Date(Date.now() + 90 * DAY).toISOString().slice(0, 10),
        sentence: 'One video: $10. Usable for 90 days. Includes posting.',
      });
    });

    it('prices a video on a post plan, or a plan whose period is over, at the single price', async () => {
      repository.subscription.mockResolvedValueOnce(
        subscription({ planKey: 'PLAN_2', lockedVideos: 0, lockedPriceCents: 1000 })
      );
      expect((await service.quote('org-1', 2)).kind).toBe('single');

      repository.subscription.mockResolvedValueOnce(
        subscription({ status: 'CANCELLED', currentPeriodEnd: new Date(Date.now() - DAY) })
      );
      expect((await service.quote('org-1', 2)).totalCents).toBe(2000);
    });

    it('prices a discounted month by what was paid: 5900 over 8 videos is 737', async () => {
      repository.subscription.mockResolvedValue(subscription({ pricePaidCents: 5900 }));

      const quote = await service.quote('org-1', 3);

      expect([quote.unitPriceCents, quote.totalCents]).toEqual([737, 2211]);
    });

    it('prices an extra by the price now when no sale is recorded yet, and by the lower price when the plan got cheaper', async () => {
      repository.subscription.mockResolvedValueOnce(subscription({ pricePaidCents: null }));
      expect((await service.quote('org-1', 1)).unitPriceCents).toBe(862);

      repository.subscription.mockResolvedValueOnce(
        subscription({ lockedPriceCents: 4000, pricePaidCents: 6900 })
      );
      expect((await service.quote('org-1', 1)).unitPriceCents).toBe(500);
    });

    it('ends extra videos one month after the period when no plan videos are left to end with', async () => {
      const periodEnd = new Date(Date.now() + 20 * DAY);
      repository.subscription.mockResolvedValue(subscription({ currentPeriodEnd: periodEnd }));

      const quote = await service.quote('org-1', 1);

      expect(quote.validUntil).toBe(
        dayjs(periodEnd).add(1, 'month').toDate().toISOString().slice(0, 10)
      );
    });

    it.each([0, -1, 101, 1.5, NaN])('refuses %p videos with 400 BAD_COUNT and a plain sentence', async (count) => {
      const err = await service.quote('org-1', count).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(400);
      expect(err.getResponse()).toMatchObject({
        code: 'BAD_COUNT',
        message: 'Choose between 1 and 100 videos.',
      });
    });

    it('accepts the most one purchase can hold', async () => {
      expect((await service.quote('org-1', 100)).totalCents).toBe(100000);
    });
  });

  describe('buy', () => {
    const created = { id: 'ORD-9', links: [{ rel: 'payer-action', href: 'https://paypal.test/pay' }] };

    it('creates the PayPal order for the quoted total and snapshots every quoted field on the row', async () => {
      const lastsUntil = new Date(Date.now() + 50 * DAY);
      const own = subscription();
      repository.subscription.mockResolvedValue(own);
      repository.planVideosEnd.mockResolvedValue(lastsUntil);
      client.request.mockResolvedValue(created);

      const answer = await service.buy('org-1', 'u-1', 3);

      expect(client.request.mock.calls[0][2].purchase_units[0]).toMatchObject({
        amount: { currency_code: 'USD', value: '25.86' },
        description: expect.stringContaining('3 videos'),
      });
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
          userId: 'u-1',
          kind: 'extra',
          videos: 3,
          unitPriceCents: 862,
          priceCents: 2586,
          planKey: 'PLAN_5',
          periodStart: own.periodStart,
          validUntil: lastsUntil,
          paypalOrderId: 'ORD-9',
        })
      );
      expect(client.request.mock.calls[0][2].payment_source.paypal.experience_context.return_url).toBe(
        'https://app.test/w/org-1/billing'
      );
      expect(answer).toEqual({ orderId: 'ORD-9', approveUrl: 'https://paypal.test/pay' });
    });

    it('snapshots a single video order with no plan and 90 days', async () => {
      client.request.mockResolvedValue(created);

      await service.buy('org-1', 'u-1', 1);

      const stored = repository.create.mock.calls[0][0];
      expect(stored).toMatchObject({ kind: 'single', videos: 1, unitPriceCents: 1000, priceCents: 1000 });
      expect(stored.planKey).toBeUndefined();
      expect(stored.validUntil.getTime()).toBeGreaterThan(Date.now() + 89 * DAY);
    });

    it('is refused for a user who does not own the account, and while PayPal is not configured', async () => {
      const notOwner = await service.buy('org-1', 'u-2', 1).catch((e) => e);
      expect(notOwner.getResponse()).toMatchObject({ code: 'NOT_ACCOUNT_OWNER' });

      client.isConfigured.mockReturnValue(false);
      const off = await service.buy('org-1', 'u-1', 1).catch((e) => e);
      expect(off.getResponse()).toMatchObject({ code: 'BILLING_NOT_CONFIGURED' });
      expect(repository.create).not.toHaveBeenCalled();
    });

    it('refuses a bad count before PayPal is asked anything', async () => {
      await expect(service.buy('org-1', 'u-1', 0)).rejects.toBeInstanceOf(HttpException);
      expect(client.request).not.toHaveBeenCalled();
    });
  });

  describe('confirm', () => {
    const extra = (over: Record<string, unknown> = {}) =>
      row({
        kind: 'extra',
        videos: 3,
        unitPriceCents: 862,
        priceCents: 2586,
        periodStart: new Date('2026-12-03T00:00:00Z'),
        validUntil: new Date(Date.now() + 50 * DAY),
        ...over,
      });
    const paid25 = { ...paid, amount: { currency_code: 'USD', value: '25.86' } };

    it('captures, grants an EXTRA bucket that ends on the quoted day with the unit price, and answers the balance', async () => {
      const order = extra();
      repository.findForAccount.mockResolvedValue(order);
      client.request.mockResolvedValueOnce({}).mockResolvedValueOnce(paypalOrder([paid25]));

      const answer = await service.confirm('org-1', 'u-1', 'ORD-1');

      expect(grants.grantUntil).toHaveBeenCalledWith('acc-1', {
        type: 'EXTRA',
        source: 'PURCHASE',
        note: 'extra order row-1',
        amount: 3000,
        expiresAt: order.validUntil,
        periodStart: order.periodStart,
        unitPriceCents: 862,
        grantKey: 'order:row-1',
      });
      expect(repository.markCaptured).toHaveBeenCalledWith('row-1', 'CAP-1', true);
      expect(answer).toEqual({ granted: 3, balance: { whole: 3 } });
    });

    it('grants a SINGLE bucket for a single video order, usable for at least 90 days from the payment', async () => {
      repository.findForAccount.mockResolvedValue(
        extra({ kind: 'single', videos: 1, priceCents: 1000, validUntil: new Date(Date.now() + DAY) })
      );
      client.request
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(paypalOrder([{ ...paid, amount: { currency_code: 'USD', value: '10.00' } }]));

      await service.confirm('org-1', 'u-1', 'ORD-1');

      const [, params] = grants.grantUntil.mock.calls[0];
      expect(params.type).toBe('SINGLE');
      expect(params.source).toBe('PURCHASE');
      expect(params.note).toBe('single order row-1');
      expect(params.expiresAt.getTime()).toBeGreaterThan(Date.now() + 89 * DAY);
    });

    it('gives an order paid after its quoted day a new month rather than a past date', async () => {
      repository.findForAccount.mockResolvedValue(extra({ validUntil: new Date(Date.now() - DAY) }));
      client.request.mockResolvedValueOnce({}).mockResolvedValueOnce(paypalOrder([paid25]));

      await service.confirm('org-1', 'u-1', 'ORD-1');

      expect(grants.grantUntil.mock.calls[0][1].expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('grants nothing a second time: a captured order answers its videos and asks PayPal nothing', async () => {
      repository.findForAccount.mockResolvedValue(extra({ status: 'CAPTURED', grantedAt: new Date() }));

      expect(await service.confirm('org-1', 'u-1', 'ORD-1')).toEqual({
        granted: 3,
        balance: { whole: 3 },
      });
      expect(client.request).not.toHaveBeenCalled();
      expect(grants.grantUntil).not.toHaveBeenCalled();
    });

    it('grants nothing for a refunded payment, and nothing yet for one still pending', async () => {
      repository.findForAccount.mockResolvedValue(extra());
      client.request
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(paypalOrder([{ ...paid25, status: 'REFUNDED' }]));
      expect((await service.confirm('org-1', 'u-1', 'ORD-1')).granted).toBe(0);
      expect(repository.markCaptured).toHaveBeenCalledWith('row-1', 'CAP-1', false);

      client.request
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce(paypalOrder([{ ...paid25, status: 'PENDING' }]));
      expect((await service.confirm('org-1', 'u-1', 'ORD-1')).granted).toBe(0);
      expect(grants.grantUntil).not.toHaveBeenCalled();
    });

    it('does not finish an upgrade order, another account\'s order, or one for a user who is not the owner', async () => {
      repository.findForAccount.mockResolvedValueOnce(row({ kind: 'upgrade' }));
      const upgrade = await service.confirm('org-1', 'u-1', 'ORD-1').catch((e) => e);
      expect(upgrade.getResponse()).toMatchObject({ code: 'ORDER_NOT_FOUND' });

      repository.findForAccount.mockResolvedValueOnce(null);
      const other = await service.confirm('org-1', 'u-1', 'ORD-X').catch((e) => e);
      expect(other.getResponse()).toMatchObject({ code: 'ORDER_NOT_FOUND' });

      const stranger = await service.confirm('org-1', 'u-2', 'ORD-1').catch((e) => e);
      expect(stranger.getResponse()).toMatchObject({ code: 'NOT_ACCOUNT_OWNER' });
      expect(client.request).not.toHaveBeenCalled();
    });
  });

  describe('the capture notice', () => {
    const handler = () => {
      service.onModuleInit();
      expect(intake.on.mock.calls[0][0]).toEqual(['PAYMENT.CAPTURE.COMPLETED']);
      return intake.on.mock.calls[0][1] as (event: any) => Promise<void>;
    };
    const completed = { resource: { id: 'CAP-1', custom_id: 'row-1' } };
    const extra = (over: Record<string, unknown> = {}) =>
      row({ kind: 'extra', videos: 3, priceCents: 2586, validUntil: new Date(Date.now() + 50 * DAY), ...over });
    const paid25 = { ...paid, amount: { currency_code: 'USD', value: '25.86' } };

    it('grants the bought videos once whether the buyer returns or PayPal tells first: captured twice is one bucket', async () => {
      repository.findByReference.mockResolvedValue(extra());
      client.request.mockResolvedValue(paypalOrder([paid25]));
      const onCapture = handler();

      await onCapture(completed);
      // the buyer's return finds the order already captured
      repository.findForAccount.mockResolvedValue(extra({ status: 'CAPTURED', grantedAt: new Date() }));
      await service.confirm('org-1', 'u-1', 'ORD-1');
      repository.findByReference.mockResolvedValue(extra({ status: 'CAPTURED' }));
      await onCapture(completed);

      expect(grants.grantUntil).toHaveBeenCalledTimes(1);
      expect(grants.grantUntil.mock.calls[0][1].grantKey).toBe('order:row-1');
    });

    it('leaves an upgrade\'s payment to the subscriptions service, and a capture that is not one of ours', async () => {
      const onCapture = handler();
      repository.findByReference.mockResolvedValueOnce(row({ kind: 'upgrade' }));
      await onCapture(completed);
      repository.findByReference.mockResolvedValueOnce(null);
      await onCapture(completed);

      expect(client.request).not.toHaveBeenCalled();
      expect(grants.grantUntil).not.toHaveBeenCalled();
    });
  });

  describe('createOrder', () => {
    it('creates the PayPal order at the snapshotted price in cents as dollars, and stores the row under it', async () => {
      client.request.mockResolvedValue({
        id: 'ORD-9',
        links: [{ rel: 'payer-action', href: 'https://paypal.test/pay' }],
      });

      const { row: stored, approveUrl } = await service.createOrder(
        { accountId: 'acc-1', userId: 'u-1', kind: 'upgrade', videos: 22, unitPriceCents: 640, priceCents: 14100 },
        'Brand Every day',
        'https://app.test/billing'
      );

      const [method, path, body] = client.request.mock.calls[0];
      expect([method, path]).toEqual(['POST', '/v2/checkout/orders']);
      expect(body.purchase_units[0]).toMatchObject({
        description: 'Brand Every day',
        amount: { currency_code: 'USD', value: '141.00' },
      });
      expect(body.payment_source.paypal.experience_context.return_url).toBe('https://app.test/billing');
      expect(stored).toMatchObject({ paypalOrderId: 'ORD-9', currency: 'USD', priceCents: 14100 });
      expect(body.purchase_units[0].custom_id).toBe(stored.id);
      expect(approveUrl).toBe('https://paypal.test/pay');
    });

    it('refuses an order PayPal gave no approval link for, storing nothing', async () => {
      client.request.mockResolvedValue({ id: 'ORD-9', links: [] });

      await expect(
        service.createOrder(
          { accountId: 'a', userId: 'u', kind: 'extra', videos: 1, unitPriceCents: 100, priceCents: 100 },
          'd',
          'https://app.test'
        )
      ).rejects.toBeInstanceOf(HttpException);
      expect(repository.create).not.toHaveBeenCalled();
    });
  });

  describe('settle', () => {
    it('reads a completed capture of the right amount as paid, with its id', async () => {
      client.request.mockResolvedValue(paypalOrder([paid]));

      expect(await service.settle(row())).toMatchObject({ outcome: 'paid', captureId: 'CAP-1' });
    });

    it('is pending while there is no capture, or it is not completed, and marks an approved order', async () => {
      client.request.mockResolvedValueOnce(paypalOrder([]));
      expect((await service.settle(row())).outcome).toBe('pending');

      client.request.mockResolvedValueOnce(paypalOrder([{ ...paid, status: 'PENDING' }]));
      expect((await service.settle(row())).outcome).toBe('pending');
      expect(repository.setStatus).toHaveBeenCalledWith('row-1', 'APPROVED');
    });

    it('is refunded for a capture paid and given back, and declined for one the bank refused', async () => {
      client.request.mockResolvedValueOnce(paypalOrder([{ ...paid, status: 'REFUNDED' }]));
      expect((await service.settle(row())).outcome).toBe('refunded');

      client.request.mockResolvedValueOnce(paypalOrder([{ ...paid, status: 'DECLINED' }]));
      expect((await service.settle(row())).outcome).toBe('declined');
      expect(repository.setStatus).toHaveBeenCalledWith('row-1', 'FAILED');
    });

    it('refuses a capture that is not the order\'s own amount', async () => {
      client.request.mockResolvedValue(
        paypalOrder([{ ...paid, amount: { currency_code: 'USD', value: '1.00' } }])
      );

      await expect(service.settle(row())).rejects.toThrow('does not match the amount');
    });
  });

  describe('capture', () => {
    const refused = (issue: string) =>
      new PaypalApiError(422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue }] } as any);

    it('captures and reads the payment back', async () => {
      client.request.mockResolvedValueOnce({}).mockResolvedValueOnce(paypalOrder([paid]));

      expect((await service.capture(row())).outcome).toBe('paid');
      expect(client.request.mock.calls[0][1]).toBe('/v2/checkout/orders/ORD-1/capture');
    });

    it('goes on to read the payment of an order that was already captured', async () => {
      client.request.mockRejectedValueOnce(refused('ORDER_ALREADY_CAPTURED')).mockResolvedValueOnce(paypalOrder([paid]));

      expect((await service.capture(row())).outcome).toBe('paid');
    });

    it('answers 402 PAYMENT_DECLINED when the buyer\'s bank turned it down, and marks the order failed', async () => {
      client.request.mockRejectedValueOnce(refused('INSTRUMENT_DECLINED'));

      const err = await service.capture(row()).catch((e) => e);

      expect(err).toBeInstanceOf(HttpException);
      expect([err.getStatus(), err.getResponse().code]).toEqual([402, 'PAYMENT_DECLINED']);
      expect(repository.setStatus).toHaveBeenCalledWith('row-1', 'FAILED');
    });
  });

  describe('grant', () => {
    it('grants the order\'s videos once under the order\'s key, at the unit price the order snapshotted', async () => {
      const expiresAt = new Date(Date.now() + 86_400_000);

      await service.grant(row(), 'EXTRA', expiresAt, new Date('2026-12-03T00:00:00Z'));

      expect(grants.grantUntil).toHaveBeenCalledWith('acc-1', {
        type: 'EXTRA',
        source: 'PURCHASE',
        note: 'upgrade order row-1',
        amount: 22 * 1000,
        expiresAt,
        periodStart: new Date('2026-12-03T00:00:00Z'),
        unitPriceCents: 640,
        grantKey: 'order:row-1',
      });
    });
  });
});

// Changing plan (R9, R10, C6): what a move costs and gives, an upgrade paid by one PayPal order and finished
// once it is captured, a downgrade that only tells PayPal to bill the new plan from the next period, and the
// plan PayPal keeps reporting meanwhile. No database: the repository, PayPal and the orders are stand-ins.
import { HttpException } from '@nestjs/common';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PaypalSubscriptionsService } from '@gitroom/nestjs-libraries/database/prisma/billing/subscriptions/paypal.subscriptions.service';

const periodEnd = new Date('2027-01-03T00:00:00Z');

// A paid subscription of the account, on a plan at the price and videos it locked.
const subscription = (planKey: string, over: Record<string, unknown> = {}) => {
  const plan = PRICING.plans.find((p) => p.key === planKey)!;
  return {
    accountId: 'acc-1',
    externalId: 'I-1',
    planKey,
    status: 'ACTIVE',
    currentPeriodEnd: periodEnd,
    cancelAtPeriodEnd: false,
    lockedPriceCents: plan.priceCents,
    lockedVideos: plan.videos,
    periodStart: new Date('2026-12-03T00:00:00Z'),
    pricePaidCents: plan.priceCents,
    pendingPlanKey: null,
    ...over,
  };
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
const codeOf = (err: HttpException) => [err.getStatus(), (err.getResponse() as any).code];

describe('PaypalSubscriptionsService: changing plan', () => {
  let stored: ReturnType<typeof subscription> | null;
  let saved: any[];
  let paypal: jest.Mock;
  let repository: Record<string, jest.Mock>;
  let orders: Record<string, jest.Mock>;
  let grants: { grantUntil: jest.Mock };
  let service: PaypalSubscriptionsService;
  let handlers: Record<string, (event: any) => Promise<void>>;

  beforeEach(() => {
    stored = null;
    saved = [];
    handlers = {};
    paypal = jest.fn(async (method: string, path: string) => {
      if (path === '/v1/billing/subscriptions' && method === 'POST') {
        return { id: 'I-NEW', links: [{ rel: 'approve', href: 'https://paypal.test/approve' }] };
      }
      if (path.endsWith('/revise')) {
        return { links: [] };
      }
      return {};
    });
    repository = {
      getByAccount: jest.fn(async () => stored),
      getPlanAt: jest.fn(async (planKey: string, priceCents: number) => ({
        planKey,
        environment: 'paypal.test',
        planId: `PLAN-${planKey}`,
        priceCents,
        chargedCents: priceCents,
        currency: 'USD',
      })),
      getPlansChargingMoreThan: jest.fn(async () => []),
      getPlanByPlanId: jest.fn(async (planId: string) => ({
        planKey: planId.replace('PLAN-', ''),
        planId,
      })),
      save: jest.fn(async (row: any) => {
        saved.push(row);
        return row;
      }),
      setPlanKey: jest.fn(),
      setPendingPlan: jest.fn(),
      moveUp: jest.fn(),
      recordSale: jest.fn(),
    };
    orders = {
      createOrder: jest.fn(async () => ({
        row: { id: 'row-1' },
        approveUrl: 'https://paypal.test/pay',
      })),
      requireOrder: jest.fn(),
      capture: jest.fn(),
      settle: jest.fn(),
      grant: jest.fn(),
      markCaptured: jest.fn(),
      findOfEvent: jest.fn(),
    };
    grants = { grantUntil: jest.fn() };
    process.env.FRONTEND_URL = 'https://app.test';
    service = new PaypalSubscriptionsService(
      { isConfigured: () => true, apiHost: () => 'paypal.test', request: paypal } as any,
      { on: (types: string[], handler: any) => types.forEach((t) => (handlers[t] = handler)) } as any,
      repository as any,
      new PricingService({} as any),
      grants as any,
      {
        getAccountIdForOrganization: async () => 'acc-1',
        getAccountById: async () => ({ id: 'acc-1', ownerId: 'user-1' }),
      } as any,
      orders as any,
      { lowerToPlatformLimit: async () => undefined } as any
    );
  });

  describe('preview', () => {
    const preview = (to: string) => service.preview('org-1', 'user-1', to);

    it('Twice a week to Every day: pay $141 now, 22 more videos now, $210 from the billing date (R9)', async () => {
      stored = subscription('EDIT_2W');

      expect(await preview('EDIT_DAILY')).toEqual({
        direction: 'up',
        payNowCents: 14100,
        videosNow: 22,
        nextChargeCents: 21000,
        nextChargeAt: '2027-01-03',
        sentence: 'Pay $141 now and get 22 more videos today. From 3 Jan, $210 a month.',
      });
    });

    it('3-4 times a week to Every day is 9000 and 15 videos', async () => {
      stored = subscription('EDIT_4W');

      expect(await preview('EDIT_DAILY')).toMatchObject({ payNowCents: 9000, videosNow: 15 });
    });

    it('a post plan to Once a week is 3400 and 4 videos', async () => {
      stored = subscription('POST_1');

      expect(await preview('EDIT_1W')).toMatchObject({
        direction: 'up',
        payNowCents: 3400,
        videosNow: 4,
      });
    });

    it('between two post plans there are no videos to get, and the sentence leaves them out', async () => {
      stored = subscription('POST_1');

      expect(await preview('POST_2')).toMatchObject({
        payNowCents: 500,
        videosNow: 0,
        sentence: 'Pay $5 now. From 3 Jan, $10 a month.',
      });
    });

    it('takes the price and videos the subscriber signed up at as what they hold (R16, R17)', async () => {
      stored = subscription('EDIT_2W', { lockedPriceCents: 5900, lockedVideos: 9 });

      expect(await preview('EDIT_DAILY')).toMatchObject({
        payNowCents: 21000 - 5900,
        videosNow: 30 - 9,
      });
    });

    it('a downgrade pays nothing, gives nothing, and moves on the billing date (R10)', async () => {
      stored = subscription('EDIT_2W');

      expect(await preview('EDIT_1W')).toEqual({
        direction: 'down',
        payNowCents: 0,
        videosNow: 0,
        nextChargeCents: 3900,
        nextChargeAt: '2027-01-03',
        sentence: 'From 3 Jan you move to Once a week, $39 a month. Every video you have stays.',
      });
    });

    it('from Free it is the whole price and every video, billed from a month from today', async () => {
      const now = Date.now();
      const answer = await preview('EDIT_1W');

      expect(answer).toMatchObject({ direction: 'up', payNowCents: 3900, videosNow: 4, nextChargeCents: 3900 });
      const days = (new Date(answer.nextChargeAt).getTime() - now) / 86_400_000;
      expect(days).toBeGreaterThan(26);
      expect(days).toBeLessThan(33);
    });

    it('treats a subscription that is not active as Free', async () => {
      stored = subscription('EDIT_2W', { status: 'CANCELLED' });

      expect(await preview('EDIT_1W')).toMatchObject({ direction: 'up', payNowCents: 3900 });
    });

    it('refuses the plan the account is on, Free, an unknown plan and a member who is not the owner', async () => {
      stored = subscription('EDIT_2W');

      expect(codeOf(await failure(preview('EDIT_2W')))).toEqual([409, 'SAME_PLAN']);
      expect(codeOf(await failure(preview('FREE')))).toEqual([400, 'FREE_PLAN']);
      expect(codeOf(await failure(preview('GOLD')))).toEqual([400, 'UNKNOWN_TIER']);
      expect(codeOf(await failure(service.preview('org-1', 'someone-else', 'EDIT_1W')))).toEqual([
        403,
        'NOT_ACCOUNT_OWNER',
      ]);
    });

    it('carries a plain sentence on every refusal', async () => {
      stored = subscription('EDIT_2W');

      expect((await failure(preview('EDIT_2W'))).getResponse()).toMatchObject({
        message: 'You are already on this plan.',
      });
      expect((await failure(preview('FREE'))).getResponse()).toMatchObject({
        message: 'To move to Free, cancel your plan.',
      });
    });

    it('never uses the word credit', async () => {
      stored = subscription('EDIT_2W');

      expect((await preview('EDIT_DAILY')).sentence.toLowerCase()).not.toContain('credit');
    });
  });

  describe('change', () => {
    it('going down asks PayPal to bill the new plan from the next period and keeps the plan, price and videos as they are', async () => {
      stored = subscription('EDIT_2W');

      const answer = await service.change('org-1', 'user-1', 'EDIT_1W');

      const [, path, body] = paypal.mock.calls.find((call) => call[1].endsWith('/revise'))!;
      expect(path).toBe('/v1/billing/subscriptions/I-1/revise');
      expect(body).toEqual({ plan_id: 'PLAN-EDIT_1W' });
      expect(repository.setPendingPlan).toHaveBeenCalledWith('acc-1', 'EDIT_1W');
      expect(repository.moveUp).not.toHaveBeenCalled();
      expect(repository.setPlanKey).not.toHaveBeenCalled();
      expect(orders.createOrder).not.toHaveBeenCalled();
      expect(answer.approveUrl).toBeNull();
      expect(answer.preview).toMatchObject({ direction: 'down', payNowCents: 0, videosNow: 0 });
    });

    it("hands on PayPal's approve link when it asks the owner to approve the move down", async () => {
      stored = subscription('EDIT_2W');
      paypal.mockImplementation(async (_m: string, path: string) =>
        path.endsWith('/revise') ? { links: [{ rel: 'approve', href: 'https://paypal.test/revise' }] } : {}
      );

      expect((await service.change('org-1', 'user-1', 'EDIT_1W')).approveUrl).toBe('https://paypal.test/revise');
    });

    it('going up creates one PayPal order for the price difference and moves nothing yet (R9)', async () => {
      stored = subscription('EDIT_2W');

      const answer = await service.change('org-1', 'user-1', 'EDIT_DAILY');

      expect(orders.createOrder).toHaveBeenCalledTimes(1);
      const [order, description, returnUrl] = orders.createOrder.mock.calls[0];
      expect(order).toMatchObject({
        accountId: 'acc-1',
        userId: 'user-1',
        kind: 'upgrade',
        videos: 22,
        unitPriceCents: 640,
        priceCents: 14100,
        planKey: 'EDIT_2W',
        targetPlanKey: 'EDIT_DAILY',
      });
      // the videos last as long as this period's own: to the end of the next period
      expect(order.validUntil).toEqual(new Date('2027-02-03T00:00:00Z'));
      expect(description).toContain('Every day');
      expect(returnUrl).toBe('https://app.test/w/org-1/billing');
      expect(answer).toMatchObject({
        approveUrl: 'https://paypal.test/pay',
        preview: { direction: 'up', payNowCents: 14100, videosNow: 22 },
      });
      expect(repository.moveUp).not.toHaveBeenCalled();
      expect(paypal.mock.calls.some((call) => call[1].endsWith('/revise'))).toBe(false);
    });

    it('from Free starts the normal subscription and answers its approve link with the preview', async () => {
      const answer = await service.change('org-1', 'user-1', 'EDIT_1W');

      expect(answer.approveUrl).toBe('https://paypal.test/approve');
      expect(answer.preview).toMatchObject({ direction: 'up', payNowCents: 3900, videosNow: 4 });
      expect(orders.createOrder).not.toHaveBeenCalled();
    });

    it('staying on the plan after a scheduled move down sends PayPal back to the plan it bills now and drops the move', async () => {
      stored = subscription('EDIT_2W', { pendingPlanKey: 'EDIT_1W' });
      paypal.mockImplementation(async (method: string, path: string) =>
        method === 'GET'
          ? { custom_id: 'acc-1', plan_id: 'PLAN-EDIT_2W', status: 'ACTIVE', billing_info: {} }
          : {}
      );

      const answer = await service.change('org-1', 'user-1', 'EDIT_2W');

      expect(paypal.mock.calls.find((call) => call[1].endsWith('/revise'))![2]).toEqual({
        plan_id: 'PLAN-EDIT_2W',
      });
      expect(repository.setPendingPlan).toHaveBeenCalledWith('acc-1', null);
      expect(answer.preview.sentence).toBe('You stay on Twice a week. From 3 Jan, $69 a month.');
    });

    it('refuses the plan the account is on when no move is scheduled', async () => {
      stored = subscription('EDIT_2W');

      expect(codeOf(await failure(service.change('org-1', 'user-1', 'EDIT_2W')))).toEqual([409, 'SAME_PLAN']);
    });
  });

  describe('confirmChange', () => {
    const row = (over: Record<string, unknown> = {}) => ({
      id: 'row-1',
      accountId: 'acc-1',
      kind: 'upgrade',
      status: 'APPROVED',
      videos: 22,
      unitPriceCents: 640,
      priceCents: 14100,
      planKey: 'EDIT_2W',
      targetPlanKey: 'EDIT_DAILY',
      periodStart: new Date('2026-12-03T00:00:00Z'),
      validUntil: new Date(Date.now() + 40 * 86_400_000),
      ...over,
    });

    it('grants the videos once as extras, puts the account on the new plan with its price and videos, and tells PayPal to bill it next period', async () => {
      stored = subscription('EDIT_2W', { currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) });
      const paid = row();
      orders.requireOrder.mockResolvedValue(paid);
      orders.capture.mockResolvedValue({ outcome: 'paid', row: paid, captureId: 'CAP-1' });

      const answer = await service.confirmChange('org-1', 'user-1', 'ORDER-1');

      expect(orders.grant).toHaveBeenCalledTimes(1);
      const [granted, type, expiresAt] = orders.grant.mock.calls[0];
      expect([granted.id, type]).toEqual(['row-1', 'EXTRA']);
      expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(paypal.mock.calls.find((call) => call[1].endsWith('/revise'))![2]).toEqual({
        plan_id: 'PLAN-EDIT_DAILY',
      });
      expect(repository.moveUp).toHaveBeenCalledWith('acc-1', {
        planKey: 'EDIT_DAILY',
        lockedPriceCents: 21000,
        lockedVideos: 30,
        paidCents: 14100,
      });
      expect(orders.markCaptured).toHaveBeenCalledWith(paid, 'CAP-1', true);
      expect(answer).toEqual({ granted: 22, approveUrl: null });
    });

    it('does nothing more for an order already captured, so a repeated return or notice changes nothing', async () => {
      orders.requireOrder.mockResolvedValue(row({ status: 'CAPTURED' }));

      expect(await service.confirmChange('org-1', 'user-1', 'ORDER-1')).toEqual({
        granted: 22,
        approveUrl: null,
      });
      expect(orders.capture).not.toHaveBeenCalled();
      expect(orders.grant).not.toHaveBeenCalled();
      expect(repository.moveUp).not.toHaveBeenCalled();
    });

    it('the notice of the capture finishes the upgrade the same way, and ignores a capture that is no upgrade', async () => {
      await service.onModuleInit();
      stored = subscription('EDIT_4W', { currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) });
      const paid = row({ planKey: 'EDIT_4W', videos: 15 });
      orders.findOfEvent.mockResolvedValue(paid);
      orders.settle.mockResolvedValue({ outcome: 'paid', row: paid, captureId: 'CAP-2' });

      await handlers['PAYMENT.CAPTURE.COMPLETED']({ resource: { id: 'CAP-2' } });

      expect(orders.settle).toHaveBeenCalledWith(paid, 'CAP-2');
      expect(orders.grant).toHaveBeenCalledTimes(1);
      expect(repository.moveUp).toHaveBeenCalledTimes(1);

      orders.findOfEvent.mockResolvedValue(row({ kind: 'extra' }));
      await handlers['PAYMENT.CAPTURE.COMPLETED']({ resource: { id: 'CAP-3' } });
      orders.findOfEvent.mockResolvedValue(null);
      await handlers['PAYMENT.CAPTURE.COMPLETED']({ resource: { id: 'CAP-4' } });

      expect(orders.settle).toHaveBeenCalledTimes(1);
    });

    it('an upgrade between post plans grants no videos but still moves the plan', async () => {
      stored = subscription('POST_1', { currentPeriodEnd: new Date(Date.now() + 20 * 86_400_000) });
      const paid = row({ planKey: 'POST_1', targetPlanKey: 'POST_2', videos: 0, unitPriceCents: 0, priceCents: 500 });
      orders.requireOrder.mockResolvedValue(paid);
      orders.capture.mockResolvedValue({ outcome: 'paid', row: paid, captureId: 'CAP-5' });

      await service.confirmChange('org-1', 'user-1', 'ORDER-2');

      expect(orders.grant).not.toHaveBeenCalled();
      expect(repository.moveUp).toHaveBeenCalledWith('acc-1', expect.objectContaining({ planKey: 'POST_2' }));
      expect(orders.markCaptured).toHaveBeenCalledWith(paid, 'CAP-5', false);
    });

    it('moves nothing for a payment that is not paid yet or was refunded, and grants nothing', async () => {
      stored = subscription('EDIT_2W');
      const unpaid = row();
      orders.requireOrder.mockResolvedValue(unpaid);
      orders.capture.mockResolvedValue({ outcome: 'pending', row: unpaid });

      expect(await service.confirmChange('org-1', 'user-1', 'ORDER-1')).toEqual({ granted: 0, approveUrl: null });
      orders.capture.mockResolvedValue({ outcome: 'refunded', row: unpaid, captureId: 'CAP-6' });
      await service.confirmChange('org-1', 'user-1', 'ORDER-1');

      expect(orders.grant).not.toHaveBeenCalled();
      expect(repository.moveUp).not.toHaveBeenCalled();
    });

    it('keeps the videos for a buyer whose subscription ended meanwhile, and moves no plan', async () => {
      stored = subscription('EDIT_2W', { status: 'CANCELLED' });
      const paid = row();
      orders.requireOrder.mockResolvedValue(paid);
      orders.capture.mockResolvedValue({ outcome: 'paid', row: paid, captureId: 'CAP-7' });

      await service.confirmChange('org-1', 'user-1', 'ORDER-1');

      expect(orders.grant).toHaveBeenCalledTimes(1);
      expect(repository.moveUp).not.toHaveBeenCalled();
    });

    it('answers 404 for an order that is not an upgrade', async () => {
      orders.requireOrder.mockResolvedValue(row({ kind: 'single' }));

      expect(codeOf(await failure(service.confirmChange('org-1', 'user-1', 'ORDER-1')))).toEqual([
        404,
        'ORDER_NOT_FOUND',
      ]);
    });
  });

  describe('the plan PayPal reports after a change', () => {
    const reports = (planKey: string) =>
      paypal.mockImplementation(async (method: string) =>
        method === 'GET'
          ? {
              custom_id: 'acc-1',
              plan_id: `PLAN-${planKey}`,
              status: 'ACTIVE',
              billing_info: { next_billing_time: periodEnd.toISOString() },
            }
          : {}
      );

    it('keeps the stored plan, price and videos while PayPal still reports the old plan, and the scheduled move', async () => {
      stored = subscription('EDIT_2W', { pendingPlanKey: 'EDIT_1W' });
      reports('EDIT_2W');

      await service.syncFromPaypal('I-1');

      expect(saved[0]).toMatchObject({
        planKey: 'EDIT_2W',
        pendingPlanKey: 'EDIT_1W',
        lockedPriceCents: 6900,
        lockedVideos: 8,
      });
      expect(repository.setPlanKey).toHaveBeenCalledWith('acc-1', 'EDIT_2W');
    });

    it('does not move the plan on a plain sync even when PayPal already reports the new plan: only a sale does', async () => {
      stored = subscription('EDIT_2W', { pendingPlanKey: 'EDIT_1W' });
      reports('EDIT_1W');

      await service.syncFromPaypal('I-1');

      expect(saved[0]).toMatchObject({ planKey: 'EDIT_2W', pendingPlanKey: 'EDIT_1W' });
    });

    it('does not put an upgraded account back on the old plan PayPal still bills', async () => {
      stored = subscription('EDIT_DAILY', { pendingPlanKey: 'EDIT_DAILY' });
      reports('EDIT_2W');

      await service.syncFromPaypal('I-1');

      expect(saved[0]).toMatchObject({ planKey: 'EDIT_DAILY', lockedPriceCents: 21000, lockedVideos: 30 });
      expect(repository.setPlanKey).toHaveBeenCalledWith('acc-1', 'EDIT_DAILY');
    });

    it('a sale billed on the plan the move asked for makes it the plan, with its price and videos, and ends the move', async () => {
      await service.onModuleInit();
      stored = subscription('EDIT_2W', { pendingPlanKey: 'EDIT_1W' });
      reports('EDIT_1W');
      paypal.mockImplementation(async (method: string, path: string) =>
        method === 'GET' && path.includes('/transactions')
          ? { transactions: [] }
          : method === 'GET'
          ? {
              custom_id: 'acc-1',
              plan_id: 'PLAN-EDIT_1W',
              status: 'ACTIVE',
              billing_info: { next_billing_time: new Date(Date.now() + 30 * 86_400_000).toISOString() },
            }
          : {}
      );

      await handlers['PAYMENT.SALE.COMPLETED']({
        id: 'WH-1',
        event_type: 'PAYMENT.SALE.COMPLETED',
        resource: {
          id: 'SALE-1',
          billing_agreement_id: 'I-1',
          create_time: new Date().toISOString(),
          amount: { total: '39.00' },
        },
        create_time: new Date().toISOString(),
      });

      expect(saved[0]).toMatchObject({
        planKey: 'EDIT_1W',
        pendingPlanKey: null,
        lockedPriceCents: 3900,
        lockedVideos: 4,
      });
    });
  });
});

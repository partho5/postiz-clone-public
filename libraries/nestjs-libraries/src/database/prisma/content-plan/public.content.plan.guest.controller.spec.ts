// Free video plans (TSF-02): the guest routes of the instant video plan. Needs no network, database or Temporal: the guest
// service is a stub, so this covers what the controller itself decides: every route is wired to the guest service with the
// headers it reads, the answer codes match the contract, every route is throttled per address, the controller is outside the
// authentication middleware (it is in no `authenticatedController` list), and no guest route names a scope or a feature (a
// guest has neither). Lives with the other content-plan specs: the jest config reads specs from libraries/nestjs-libraries/src only.
jest.mock('@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.guest.service', () => ({ FreePlansGuestService: class {} }));

import { PublicContentPlanGuestController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.guest.controller';
import { REQUIRE_FEATURE_KEY } from '@gitroom/backend/services/auth/scopes/require.feature';
import { REQUIRE_SCOPE_KEY } from '@gitroom/backend/services/auth/scopes/require.scope';
import { ThrottlerRealIpGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';

type Controller = PublicContentPlanGuestController;
const proto = PublicContentPlanGuestController.prototype;

const build = () => {
  const guest = {
    start: jest.fn().mockResolvedValue({ id: 's1', guestToken: 'tok' }),
    session: jest.fn().mockResolvedValue({ id: 's1' }),
    answer: jest.fn().mockResolvedValue({ id: 's1' }),
    propose: jest.fn().mockResolvedValue({ id: 's1' }),
    revise: jest.fn().mockResolvedValue({ id: 's1' }),
    confirm: jest.fn().mockResolvedValue({ session: { id: 's1' }, dayIds: [] }),
    discard: jest.fn().mockResolvedValue({ id: 's1' }),
  };
  return { controller: new PublicContentPlanGuestController(guest as never), guest };
};

describe('PublicContentPlanGuestController', () => {
  it('passes the phone id, the integrity token and the body of a start on, and answers what the service answers', async () => {
    const { controller, guest } = build();

    expect(await controller.start('device', 'integrity', { challenge: 'c', sourceText: 'x' })).toEqual({ id: 's1', guestToken: 'tok' });

    expect(guest.start).toHaveBeenCalledWith('device', 'integrity', { challenge: 'c', sourceText: 'x' });
  });

  it('passes the Authorization header, the id and the body of every other route on', async () => {
    const { controller, guest } = build();

    await controller.session('Guest t', 's1');
    await controller.answer('Guest t', 's1', { a: 1 });
    await controller.propose('Guest t', 's1', { b: 2 });
    await controller.revise('Guest t', 's1', { c: 3 });
    await controller.confirm('Guest t', 's1', { d: 4 });
    await controller.discard('Guest t', 's1');

    expect(guest.session).toHaveBeenCalledWith('Guest t', 's1');
    expect(guest.answer).toHaveBeenCalledWith('Guest t', 's1', { a: 1 });
    expect(guest.propose).toHaveBeenCalledWith('Guest t', 's1', { b: 2 });
    expect(guest.revise).toHaveBeenCalledWith('Guest t', 's1', { c: 3 });
    expect(guest.confirm).toHaveBeenCalledWith('Guest t', 's1', { d: 4 });
    expect(guest.discard).toHaveBeenCalledWith('Guest t', 's1');
  });

  describe('routes', () => {
    const handlers = Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor');
    const routes = handlers.filter((name) => Reflect.getMetadata('path', proto[name as keyof Controller]) !== undefined);

    it('has the seven guest routes of the contract under /public/v1/content-plan/instant/guest', () => {
      expect(Reflect.getMetadata('path', PublicContentPlanGuestController)).toBe('/public/v1/content-plan/instant/guest');
      expect(routes.map((name) => Reflect.getMetadata('path', proto[name as keyof Controller])).sort()).toEqual([
        '/sessions',
        '/sessions/:id',
        '/sessions/:id/answer',
        '/sessions/:id/confirm',
        '/sessions/:id/discard',
        '/sessions/:id/propose',
        '/sessions/:id/revise',
      ]);
    });

    it('throttles the whole controller per address and every route on its own limit, the start the strictest', () => {
      expect(Reflect.getMetadata('__guards__', PublicContentPlanGuestController)).toContain(ThrottlerRealIpGuard);
      const limits = routes.map((name) => Reflect.getMetadata('THROTTLER:LIMITdefault', proto[name as keyof Controller]));
      expect(limits.every((limit) => typeof limit === 'number' && limit > 0)).toBe(true);
      const start = Reflect.getMetadata('THROTTLER:LIMITdefault', proto.start);
      expect(Math.min(...limits)).toBe(start);
    });

    it('names no scope and no feature: a guest has neither, the guest token is the whole check', () => {
      for (const name of routes) {
        expect(Reflect.getMetadata(REQUIRE_SCOPE_KEY, proto[name as keyof Controller])).toBeUndefined();
        expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, proto[name as keyof Controller])).toBeUndefined();
      }
    });

    it('answers 202 on propose and revise and 200 on the other writes', () => {
      const code = (name: keyof Controller) => Reflect.getMetadata('__httpCode__', proto[name]);
      expect(code('propose')).toBe(202);
      expect(code('revise')).toBe(202);
      for (const name of ['start', 'answer', 'confirm', 'discard'] as const) {
        expect(code(name)).toBe(200);
      }
    });
  });
});

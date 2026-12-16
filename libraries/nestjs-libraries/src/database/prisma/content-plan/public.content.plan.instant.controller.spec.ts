// Content plan, phone side (TSI-01, TSS-04): the public routes of the instant video plan. Needs no network, database or
// Temporal: the session service and the plan service are stubs, so this covers what the controller itself decides: the kind
// is chosen on start (`video_set` with an ACTIVE weekly plan, `video_set_free` without, whatever the body says), open reads
// both kinds, a session of another kind (a plan setup session) answers 404 SESSION_NOT_FOUND on the read and on every
// write route and is never passed on, a session of either phone kind is passed on, a member who is not an admin gets 403 ADMIN_REQUIRED on every
// write and 200 on the reads, confirm answers the new videos' ids in the order the plan service gives them (date order),
// and every handler names a scope and asks the access check (InstantPlanAccess) instead of naming the `content_plan` feature
// itself, and the free path (set TSF, TSF-03): the free kind is forced and the start gets the free options, the revision and
// propose caps apply to a free session only, and the access check runs before anything else. Lives with the other content-plan specs: the jest
// config reads specs from libraries/nestjs-libraries/src only.
import { PublicContentPlanInstantController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.instant.controller';
import { PlanNotFoundException } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { REQUIRE_SCOPE_KEY } from '@gitroom/backend/services/auth/scopes/require.scope';

jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.repository',
  () => ({ ContentPlanRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.repository',
  () => ({ ContentPlanSessionRepository: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/credits.service',
  () => ({ CreditsService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/accounts/accounts.service',
  () => ({ AccountsService: class {} })
);
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/brands/brands.repository',
  () => ({ BrandsRepository: class {} })
);
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));
jest.mock('@gitroom/backend/public-api/routes/v1/instant.plan.access', () => ({ InstantPlanAccess: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/credits/free/free.plans.service', () => ({ FreePlansService: class {} }));
jest.mock('@gitroom/backend/services/auth/scopes/scope.guard', () => ({ ScopeGuard: class {} }));
jest.mock('@gitroom/backend/services/auth/scopes/feature.guard', () => ({ FeatureGuard: class {} }));
jest.mock('@sentry/nestjs', () => ({ metrics: { count: jest.fn() } }));

const admin = { id: 'org-1', users: [{ role: 'ADMIN' }] } as any;
const superAdmin = { id: 'org-1', users: [{ role: 'SUPERADMIN' }] } as any;
const member = { id: 'org-1', users: [{ role: 'USER' }] } as any;
const user = { id: 'user-1' } as any;

const sessionView = (kind: string, extra: object = {}) => ({ id: 's-1', kind, status: 'ASKING', ...extra });

// A controller on stubs; `kinds` maps a session id to its kind, an id not in it is unknown (404 from the service).
function build(
  kinds: Record<string, string> = { 'vs-1': 'video_set', 'free-1': 'video_set_free', 'plan-1': 'plan' },
  activePlan = true
) {
  const sessions = {
    view: jest.fn(async (_org: unknown, id: string) => {
      if (!kinds[id]) {
        throw new PlanNotFoundException('SESSION_NOT_FOUND');
      }
      return sessionView(kinds[id], { id });
    }),
    openOf: jest.fn(async () => null),
    start: jest.fn(async (_org: unknown, body: unknown) => sessionView('video_set', { body })),
    answer: jest.fn(async (_org: unknown, id: string) => sessionView('video_set', { id })),
    propose: jest.fn(async (_org: unknown, id: string) => sessionView('video_set', { id })),
    revise: jest.fn(async (_org: unknown, id: string) => sessionView('video_set', { id })),
    confirm: jest.fn(async (_org: unknown, id: string) => sessionView('video_set', { id, status: 'DONE' })),
    discard: jest.fn(async (_org: unknown, id: string) => sessionView('video_set', { id, status: 'DISCARDED' })),
  };
  const plan = {
    sessionVideoIds: jest.fn(async (id: string) => (kinds[id] === 'video_set_free' ? [] : ['day-a', 'day-b', 'day-c'])),
    hasActivePlan: jest.fn(async () => activePlan),
  };
  // the access check: the feature path by default (nothing free), `free` answers the free path
  const access = {
    resolve: jest.fn(async () => ({ free: false })),
    freeStart: jest.fn(async () => ({ freeGrant: true, gate: { before: jest.fn(), failed: jest.fn() } })),
  };
  const freePlans = {
    assertProposeAllowed: jest.fn(),
    assertReviseAllowed: jest.fn(),
  };
  const controller = new PublicContentPlanInstantController(sessions as never, plan as never, access as never, freePlans as never);
  return { controller, sessions, plan, access, freePlans };
}

type Controller = PublicContentPlanInstantController;
// The write routes that take a session id, each as a call with the given org and session id.
const idWrites: [string, (c: Controller, org: any, id: string) => Promise<unknown>, keyof ReturnType<typeof build>['sessions']][] = [
  ['answerSession', (c, org, id) => c.answerSession(org, user, id, { roundId: 'r' }), 'answer'],
  ['proposeSession', (c, org, id) => c.proposeSession(org, user, id, { summary: 's' }), 'propose'],
  ['reviseSession', (c, org, id) => c.reviseSession(org, user, id, { proposalVersion: 1, feedback: 'f' }), 'revise'],
  ['confirmSession', (c, org, id) => c.confirmSession(org, user, id, { proposalVersion: 1 }), 'confirm'],
  ['discardSession', (c, org, id) => c.discardSession(org, user, id), 'discard'],
];

describe('content plan, phone side: the instant video plan routes (TSI-01)', () => {
  describe('start', () => {
    it('sets the kind to video_set when the weekly plan is ACTIVE and keeps the rest of the body', async () => {
      const { controller, sessions } = build();
      await controller.startSession(admin, user, undefined, { sourceText: 'idea', options: { count: 2 } });
      expect(sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', options: { count: 2 }, kind: 'video_set' });
    });

    it('sets the kind to video_set_free when the workspace has no ACTIVE weekly plan and keeps the rest of the body', async () => {
      const { controller, sessions, plan } = build(undefined, false);
      await controller.startSession(admin, user, undefined, { sourceText: 'idea', options: { count: 2 } });
      expect(plan.hasActivePlan).toHaveBeenCalledWith(admin);
      expect(sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', options: { count: 2 }, kind: 'video_set_free' });
    });

    it('overrides a kind the body names, both ways', async () => {
      const withPlan = build();
      await withPlan.controller.startSession(admin, user, undefined, { kind: 'plan', sourceText: 'idea' });
      expect(withPlan.sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', kind: 'video_set' });
      const withoutPlan = build(undefined, false);
      await withoutPlan.controller.startSession(admin, user, undefined, { kind: 'video_set', sourceText: 'idea' });
      expect(withoutPlan.sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', kind: 'video_set_free' });
    });

    it('passes only the kind on when the body is not an object, so the service answers 400', async () => {
      const { controller, sessions } = build();
      await controller.startSession(admin, user, undefined, 'text');
      expect(sessions.start).toHaveBeenCalledWith(admin, { kind: 'video_set' });
    });

    it('passes a date on untouched, so the free kind can ignore it', async () => {
      const { controller, sessions } = build(undefined, false);
      await controller.startSession(admin, user, undefined, { sourceText: 'idea', options: { date: '2026-12-20' } });
      expect(sessions.start).toHaveBeenCalledWith(admin, {
        sourceText: 'idea',
        options: { date: '2026-12-20' },
        kind: 'video_set_free',
      });
    });

    it('is open to a SUPERADMIN of the workspace too', async () => {
      const { controller, sessions } = build();
      await controller.startSession(superAdmin, user, undefined, { sourceText: 'idea' });
      expect(sessions.start).toHaveBeenCalledTimes(1);
    });
  });

  describe('reads', () => {
    it('opens the open session of either phone kind', async () => {
      const { controller, sessions } = build();
      await expect(controller.openSession(member, user)).resolves.toBeNull();
      expect(sessions.openOf).toHaveBeenCalledWith(member, ['video_set', 'video_set_free'], false);
    });

    it('lets a member read a video_set session', async () => {
      const { controller } = build();
      await expect(controller.session(member, user, 'vs-1')).resolves.toMatchObject({ id: 'vs-1', kind: 'video_set' });
    });

    it('lets a member read a video_set_free session', async () => {
      const { controller } = build();
      await expect(controller.session(member, user, 'free-1')).resolves.toMatchObject({ id: 'free-1', kind: 'video_set_free' });
    });

    it('answers 404 SESSION_NOT_FOUND for a session of another kind, as for an unknown id', async () => {
      const { controller } = build();
      const other = controller.session(member, user, 'plan-1');
      await expect(other).rejects.toMatchObject({ status: 404, response: { statusCode: 404, code: 'SESSION_NOT_FOUND' } });
      await expect(controller.session(member, user, 'nope')).rejects.toMatchObject({ status: 404, response: { code: 'SESSION_NOT_FOUND' } });
    });
  });

  describe.each(idWrites)('%s', (_name, call, method) => {
    it('passes the call on for a video_set session of an admin', async () => {
      const { controller, sessions } = build();
      await expect(call(controller, admin, 'vs-1')).resolves.toBeDefined();
      expect(sessions[method]).toHaveBeenCalledTimes(1);
    });

    it('passes the call on for a video_set_free session of an admin', async () => {
      const { controller, sessions } = build();
      await expect(call(controller, admin, 'free-1')).resolves.toBeDefined();
      expect(sessions[method]).toHaveBeenCalledTimes(1);
    });

    it('answers 404 SESSION_NOT_FOUND for a plan-kind session and never reaches the service', async () => {
      const { controller, sessions } = build();
      await expect(call(controller, admin, 'plan-1')).rejects.toMatchObject({
        status: 404,
        response: { statusCode: 404, code: 'SESSION_NOT_FOUND' },
      });
      expect(sessions[method]).not.toHaveBeenCalled();
    });

    it('answers 403 ADMIN_REQUIRED to a member who is not an admin, before anything is read', async () => {
      const { controller, sessions } = build();
      await expect(call(controller, member, 'vs-1')).rejects.toMatchObject({
        status: 403,
        response: { statusCode: 403, code: 'ADMIN_REQUIRED' },
      });
      expect(sessions.view).not.toHaveBeenCalled();
      expect(sessions[method]).not.toHaveBeenCalled();
    });

    it('answers 403 ADMIN_REQUIRED when the request has no user role at all', async () => {
      const { controller } = build();
      await expect(call(controller, { id: 'org-1' }, 'vs-1')).rejects.toMatchObject({ status: 403 });
    });
  });

  it('answers 403 ADMIN_REQUIRED on start to a member and does not start', async () => {
    const { controller, sessions } = build();
    await expect(controller.startSession(member, user, undefined, { sourceText: 'idea' })).rejects.toMatchObject({
      status: 403,
      response: { statusCode: 403, code: 'ADMIN_REQUIRED' },
    });
    expect(sessions.start).not.toHaveBeenCalled();
  });

  describe('confirm', () => {
    it('answers the ended session and the ids of the new videos in the order the plan gives them (date order)', async () => {
      const { controller, plan } = build();
      const answer = await controller.confirmSession(admin, user, 'vs-1', { proposalVersion: 1 });
      expect(answer.session).toMatchObject({ id: 'vs-1', status: 'DONE' });
      expect(answer.dayIds).toEqual(['day-a', 'day-b', 'day-c']);
      expect(plan.sessionVideoIds).toHaveBeenCalledWith('vs-1');
    });

    it('answers no ids for a video_set_free session: nothing is created on the server', async () => {
      const { controller, sessions } = build();
      const answer = await controller.confirmSession(admin, user, 'free-1', { proposalVersion: 1 });
      expect(answer.session).toMatchObject({ id: 'free-1', status: 'DONE' });
      expect(answer.dayIds).toEqual([]);
      expect(sessions.confirm).toHaveBeenCalledTimes(1);
    });

    it('reads the ids only after the session was confirmed', async () => {
      const { controller, sessions, plan } = build();
      await controller.confirmSession(admin, user, 'vs-1', { proposalVersion: 1 });
      expect(sessions.confirm.mock.invocationCallOrder[0]).toBeLessThan(plan.sessionVideoIds.mock.invocationCallOrder[0]);
    });

    it('reads no ids when the confirmation fails', async () => {
      const { controller, sessions, plan } = build();
      sessions.confirm.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409 }));
      await expect(controller.confirmSession(admin, user, 'vs-1', { proposalVersion: 9 })).rejects.toMatchObject({ status: 409 });
      expect(plan.sessionVideoIds).not.toHaveBeenCalled();
    });
  });

  describe('the access check and the free path (TSF-03)', () => {
    it('asks the access check first, on every route, and passes the user and the session id', async () => {
      const { controller, access } = build();
      await controller.openSession(admin, user);
      expect(access.resolve).toHaveBeenLastCalledWith(admin, user);
      await controller.session(admin, user, 'free-1');
      expect(access.resolve).toHaveBeenLastCalledWith(admin, user, 'free-1');
      await controller.startSession(admin, user, undefined, { sourceText: 'idea' });
      expect(access.resolve).toHaveBeenLastCalledWith(admin, user);
      for (const [, call] of idWrites) {
        access.resolve.mockClear();
        await call(controller, admin, 'free-1');
        expect(access.resolve).toHaveBeenCalledWith(admin, user, 'free-1');
      }
    });

    it('a refusal of the access check ends the route before anything is read or started', async () => {
      const { controller, sessions, plan, access } = build();
      const refusal = Object.assign(new Error('no'), { status: 403 });
      access.resolve.mockRejectedValue(refusal);
      await expect(controller.openSession(admin, user)).rejects.toBe(refusal);
      await expect(controller.session(admin, user, 'vs-1')).rejects.toBe(refusal);
      await expect(controller.startSession(admin, user, 'device', { sourceText: 'idea' })).rejects.toBe(refusal);
      for (const [, call] of idWrites) {
        await expect(call(controller, admin, 'vs-1')).rejects.toBe(refusal);
      }
      expect(sessions.view).not.toHaveBeenCalled();
      expect(sessions.openOf).not.toHaveBeenCalled();
      expect(sessions.start).not.toHaveBeenCalled();
      expect(plan.hasActivePlan).not.toHaveBeenCalled();
    });

    it('free start: the kind is video_set_free whatever the body or the weekly plan says, with the free options', async () => {
      const { controller, sessions, plan, access } = build(undefined, true);
      access.resolve.mockResolvedValue({ free: true });
      const options = { freeGrant: true, gate: { before: jest.fn(), failed: jest.fn() } };
      access.freeStart.mockResolvedValue(options);
      await controller.startSession(admin, user, 'device-1', { kind: 'video_set', sourceText: 'idea' });
      expect(access.freeStart).toHaveBeenCalledWith(user, 'device-1');
      expect(sessions.start).toHaveBeenCalledWith(admin, { kind: 'video_set_free', sourceText: 'idea' }, options);
      expect(plan.hasActivePlan).not.toHaveBeenCalled();
    });

    it('free start: a member who is not an admin is refused before the free plan is reserved', async () => {
      const { controller, sessions, access } = build();
      access.resolve.mockResolvedValue({ free: true });
      await expect(controller.startSession(member, user, 'device-1', { sourceText: 'idea' })).rejects.toMatchObject({
        response: { code: 'ADMIN_REQUIRED' },
      });
      expect(access.freeStart).not.toHaveBeenCalled();
      expect(sessions.start).not.toHaveBeenCalled();
    });

    it('free start: a refused reservation or device id (the options step) never starts a session', async () => {
      const { controller, sessions, access } = build();
      access.resolve.mockResolvedValue({ free: true });
      access.freeStart.mockRejectedValue(Object.assign(new Error('used'), { status: 403 }));
      await expect(controller.startSession(admin, user, undefined, { sourceText: 'idea' })).rejects.toMatchObject({ status: 403 });
      expect(sessions.start).not.toHaveBeenCalled();
    });

    it('a start with the feature passes no free options and asks for no device id', async () => {
      const { controller, sessions, access } = build();
      await controller.startSession(admin, user, 'device-1', { sourceText: 'idea' });
      expect(access.freeStart).not.toHaveBeenCalled();
      expect(sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', kind: 'video_set' });
    });

    it('open: a free caller reads only its open free session', async () => {
      const { controller, sessions, access } = build();
      access.resolve.mockResolvedValue({ free: true });
      await expect(controller.openSession(admin, user)).resolves.toBeNull();
      expect(sessions.openOf).toHaveBeenCalledWith(admin, ['video_set_free'], true);
    });

    it('propose: a free session is refused a second proposal (409 PROPOSAL_STALE) and the AI is not asked', async () => {
      const { controller, sessions, freePlans, access } = build({ 'free-1': 'video_set_free' });
      access.resolve.mockResolvedValue({ free: true });
      sessions.view.mockResolvedValue({ id: 'free-1', kind: 'video_set_free', proposalVersion: 1 } as never);
      freePlans.assertProposeAllowed.mockImplementation(() => {
        throw Object.assign(new Error('stale'), { status: 409 });
      });
      await expect(controller.proposeSession(admin, user, 'free-1', { summary: 's' })).rejects.toMatchObject({ status: 409 });
      expect(freePlans.assertProposeAllowed).toHaveBeenCalledWith(1);
      expect(sessions.propose).not.toHaveBeenCalled();
    });

    it('revise: a free session is refused past its revisions (403 FREE_PLAN_REVISIONS_USED) and the AI is not asked', async () => {
      const { controller, sessions, freePlans, access } = build({ 'free-1': 'video_set_free' });
      access.resolve.mockResolvedValue({ free: true });
      sessions.view.mockResolvedValue({ id: 'free-1', kind: 'video_set_free', proposalVersion: 4 } as never);
      freePlans.assertReviseAllowed.mockImplementation(() => {
        throw Object.assign(new Error('revisions'), { status: 403 });
      });
      await expect(controller.reviseSession(admin, user, 'free-1', { proposalVersion: 4, feedback: 'f' })).rejects.toMatchObject({ status: 403 });
      expect(freePlans.assertReviseAllowed).toHaveBeenCalledWith(4);
      expect(sessions.revise).not.toHaveBeenCalled();
    });

    it('propose and revise within the caps are passed on for a free session', async () => {
      const { controller, sessions, freePlans, access } = build({ 'free-1': 'video_set_free' });
      access.resolve.mockResolvedValue({ free: true });
      await controller.proposeSession(admin, user, 'free-1', { summary: 's' });
      await controller.reviseSession(admin, user, 'free-1', { proposalVersion: 1, feedback: 'f' });
      expect(freePlans.assertProposeAllowed).toHaveBeenCalledTimes(1);
      expect(freePlans.assertReviseAllowed).toHaveBeenCalledTimes(1);
      expect(sessions.propose).toHaveBeenCalledTimes(1);
      expect(sessions.revise).toHaveBeenCalledTimes(1);
    });

    it('an account with the feature has no caps: propose and revise never ask the free plan rules', async () => {
      const { controller, freePlans } = build();
      await controller.proposeSession(admin, user, 'vs-1', { summary: 's' });
      await controller.reviseSession(admin, user, 'vs-1', { proposalVersion: 9, feedback: 'f' });
      expect(freePlans.assertProposeAllowed).not.toHaveBeenCalled();
      expect(freePlans.assertReviseAllowed).not.toHaveBeenCalled();
    });

    it('a free caller still gets 404 for a session of a kind that is not an instant video session', async () => {
      const { controller, access } = build();
      access.resolve.mockResolvedValue({ free: true });
      await expect(controller.session(admin, user, 'plan-1')).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('routes', () => {
    const handlers = Object.getOwnPropertyNames(PublicContentPlanInstantController.prototype).filter((name) => name !== 'constructor');
    const routes = handlers.filter((name) => Reflect.getMetadata('path', PublicContentPlanInstantController.prototype[name as keyof Controller]) !== undefined);

    it('has the eight routes of the contract', () => {
      expect(routes).toHaveLength(8);
    });

    it.each(routes)('%s names a posts scope and no feature of its own (the access check decides)', (name) => {
      const handler = PublicContentPlanInstantController.prototype[name as keyof Controller];
      expect(Reflect.getMetadata('require_feature', handler)).toBeUndefined();
      expect(['posts:read', 'posts:write']).toContain(Reflect.getMetadata(REQUIRE_SCOPE_KEY, handler));
    });

    it('declares /sessions/open before /sessions/:id so "open" is never read as an id', () => {
      const paths = routes.map((name) => Reflect.getMetadata('path', PublicContentPlanInstantController.prototype[name as keyof Controller]));
      expect(paths.indexOf('/content-plan/instant/sessions/open')).toBeGreaterThanOrEqual(0);
      expect(paths.indexOf('/content-plan/instant/sessions/open')).toBeLessThan(paths.indexOf('/content-plan/instant/sessions/:id'));
    });

    it('answers 202 on propose and revise and 200 on the other writes', () => {
      const code = (name: keyof Controller) => Reflect.getMetadata('__httpCode__', PublicContentPlanInstantController.prototype[name]);
      expect(code('proposeSession')).toBe(202);
      expect(code('reviseSession')).toBe(202);
      for (const name of ['startSession', 'answerSession', 'confirmSession', 'discardSession'] as const) {
        expect(code(name)).toBe(200);
      }
    });
  });
});

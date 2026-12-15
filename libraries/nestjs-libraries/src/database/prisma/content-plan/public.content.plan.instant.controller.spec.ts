// Content plan, phone side (TSI-01, TSS-04): the public routes of the instant video plan. Needs no network, database or
// Temporal: the session service and the plan service are stubs, so this covers what the controller itself decides: the kind
// is chosen on start (`video_set` with an ACTIVE weekly plan, `video_set_free` without, whatever the body says), open reads
// both kinds, a session of another kind (a plan setup session) answers 404 SESSION_NOT_FOUND on the read and on every
// write route and is never passed on, a session of either phone kind is passed on, a member who is not an admin gets 403 ADMIN_REQUIRED on every
// write and 200 on the reads, confirm answers the new videos' ids in the order the plan service gives them (date order),
// and every handler names the `content_plan` feature and a scope. Lives with the other content-plan specs: the jest
// config reads specs from libraries/nestjs-libraries/src only.
import { PublicContentPlanInstantController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.instant.controller';
import { PlanNotFoundException } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { REQUIRE_FEATURE_KEY } from '@gitroom/backend/services/auth/scopes/require.feature';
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
jest.mock('@gitroom/backend/services/auth/scopes/scope.guard', () => ({ ScopeGuard: class {} }));
jest.mock('@gitroom/backend/services/auth/scopes/feature.guard', () => ({ FeatureGuard: class {} }));
jest.mock('@sentry/nestjs', () => ({ metrics: { count: jest.fn() } }));

const admin = { id: 'org-1', users: [{ role: 'ADMIN' }] } as any;
const superAdmin = { id: 'org-1', users: [{ role: 'SUPERADMIN' }] } as any;
const member = { id: 'org-1', users: [{ role: 'USER' }] } as any;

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
  const controller = new PublicContentPlanInstantController(sessions as never, plan as never);
  return { controller, sessions, plan };
}

type Controller = PublicContentPlanInstantController;
// The write routes that take a session id, each as a call with the given org and session id.
const idWrites: [string, (c: Controller, org: any, id: string) => Promise<unknown>, keyof ReturnType<typeof build>['sessions']][] = [
  ['answerSession', (c, org, id) => c.answerSession(org, id, { roundId: 'r' }), 'answer'],
  ['proposeSession', (c, org, id) => c.proposeSession(org, id, { summary: 's' }), 'propose'],
  ['reviseSession', (c, org, id) => c.reviseSession(org, id, { proposalVersion: 1, feedback: 'f' }), 'revise'],
  ['confirmSession', (c, org, id) => c.confirmSession(org, id, { proposalVersion: 1 }), 'confirm'],
  ['discardSession', (c, org, id) => c.discardSession(org, id), 'discard'],
];

describe('content plan, phone side: the instant video plan routes (TSI-01)', () => {
  describe('start', () => {
    it('sets the kind to video_set when the weekly plan is ACTIVE and keeps the rest of the body', async () => {
      const { controller, sessions } = build();
      await controller.startSession(admin, { sourceText: 'idea', options: { count: 2 } });
      expect(sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', options: { count: 2 }, kind: 'video_set' });
    });

    it('sets the kind to video_set_free when the workspace has no ACTIVE weekly plan and keeps the rest of the body', async () => {
      const { controller, sessions, plan } = build(undefined, false);
      await controller.startSession(admin, { sourceText: 'idea', options: { count: 2 } });
      expect(plan.hasActivePlan).toHaveBeenCalledWith(admin);
      expect(sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', options: { count: 2 }, kind: 'video_set_free' });
    });

    it('overrides a kind the body names, both ways', async () => {
      const withPlan = build();
      await withPlan.controller.startSession(admin, { kind: 'plan', sourceText: 'idea' });
      expect(withPlan.sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', kind: 'video_set' });
      const withoutPlan = build(undefined, false);
      await withoutPlan.controller.startSession(admin, { kind: 'video_set', sourceText: 'idea' });
      expect(withoutPlan.sessions.start).toHaveBeenCalledWith(admin, { sourceText: 'idea', kind: 'video_set_free' });
    });

    it('passes only the kind on when the body is not an object, so the service answers 400', async () => {
      const { controller, sessions } = build();
      await controller.startSession(admin, 'text');
      expect(sessions.start).toHaveBeenCalledWith(admin, { kind: 'video_set' });
    });

    it('passes a date on untouched, so the free kind can ignore it', async () => {
      const { controller, sessions } = build(undefined, false);
      await controller.startSession(admin, { sourceText: 'idea', options: { date: '2026-12-20' } });
      expect(sessions.start).toHaveBeenCalledWith(admin, {
        sourceText: 'idea',
        options: { date: '2026-12-20' },
        kind: 'video_set_free',
      });
    });

    it('is open to a SUPERADMIN of the workspace too', async () => {
      const { controller, sessions } = build();
      await controller.startSession(superAdmin, { sourceText: 'idea' });
      expect(sessions.start).toHaveBeenCalledTimes(1);
    });
  });

  describe('reads', () => {
    it('opens the open session of either phone kind', async () => {
      const { controller, sessions } = build();
      await expect(controller.openSession(member)).resolves.toBeNull();
      expect(sessions.openOf).toHaveBeenCalledWith(member, ['video_set', 'video_set_free']);
    });

    it('lets a member read a video_set session', async () => {
      const { controller } = build();
      await expect(controller.session(member, 'vs-1')).resolves.toMatchObject({ id: 'vs-1', kind: 'video_set' });
    });

    it('lets a member read a video_set_free session', async () => {
      const { controller } = build();
      await expect(controller.session(member, 'free-1')).resolves.toMatchObject({ id: 'free-1', kind: 'video_set_free' });
    });

    it('answers 404 SESSION_NOT_FOUND for a session of another kind, as for an unknown id', async () => {
      const { controller } = build();
      const other = controller.session(member, 'plan-1');
      await expect(other).rejects.toMatchObject({ status: 404, response: { statusCode: 404, code: 'SESSION_NOT_FOUND' } });
      await expect(controller.session(member, 'nope')).rejects.toMatchObject({ status: 404, response: { code: 'SESSION_NOT_FOUND' } });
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
    await expect(controller.startSession(member, { sourceText: 'idea' })).rejects.toMatchObject({
      status: 403,
      response: { statusCode: 403, code: 'ADMIN_REQUIRED' },
    });
    expect(sessions.start).not.toHaveBeenCalled();
  });

  describe('confirm', () => {
    it('answers the ended session and the ids of the new videos in the order the plan gives them (date order)', async () => {
      const { controller, plan } = build();
      const answer = await controller.confirmSession(admin, 'vs-1', { proposalVersion: 1 });
      expect(answer.session).toMatchObject({ id: 'vs-1', status: 'DONE' });
      expect(answer.dayIds).toEqual(['day-a', 'day-b', 'day-c']);
      expect(plan.sessionVideoIds).toHaveBeenCalledWith('vs-1');
    });

    it('answers no ids for a video_set_free session: nothing is created on the server', async () => {
      const { controller, sessions } = build();
      const answer = await controller.confirmSession(admin, 'free-1', { proposalVersion: 1 });
      expect(answer.session).toMatchObject({ id: 'free-1', status: 'DONE' });
      expect(answer.dayIds).toEqual([]);
      expect(sessions.confirm).toHaveBeenCalledTimes(1);
    });

    it('reads the ids only after the session was confirmed', async () => {
      const { controller, sessions, plan } = build();
      await controller.confirmSession(admin, 'vs-1', { proposalVersion: 1 });
      expect(sessions.confirm.mock.invocationCallOrder[0]).toBeLessThan(plan.sessionVideoIds.mock.invocationCallOrder[0]);
    });

    it('reads no ids when the confirmation fails', async () => {
      const { controller, sessions, plan } = build();
      sessions.confirm.mockRejectedValueOnce(Object.assign(new Error('stale'), { status: 409 }));
      await expect(controller.confirmSession(admin, 'vs-1', { proposalVersion: 9 })).rejects.toMatchObject({ status: 409 });
      expect(plan.sessionVideoIds).not.toHaveBeenCalled();
    });
  });

  describe('routes', () => {
    const handlers = Object.getOwnPropertyNames(PublicContentPlanInstantController.prototype).filter((name) => name !== 'constructor');
    const routes = handlers.filter((name) => Reflect.getMetadata('path', PublicContentPlanInstantController.prototype[name as keyof Controller]) !== undefined);

    it('has the eight routes of the contract', () => {
      expect(routes).toHaveLength(8);
    });

    it.each(routes)('%s names the content_plan feature and a posts scope', (name) => {
      const handler = PublicContentPlanInstantController.prototype[name as keyof Controller];
      expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, handler)).toBe('content_plan');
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

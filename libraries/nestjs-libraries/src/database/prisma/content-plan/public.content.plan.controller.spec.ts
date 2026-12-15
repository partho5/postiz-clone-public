// Content plan, phone side (TSI-03): the route the phone saves its edited topics of an instant video with. Needs no
// network or database: the plan service is a stub, so this covers what the controller itself decides: it hands the
// workspace, the id and the raw body to the service and answers what the service answers, and the route is a PUT that
// names the `posts:write` scope and the `content_plan` feature. Lives with the other content-plan specs: the jest config
// reads specs from libraries/nestjs-libraries/src only.
import { PublicContentPlanController } from '@gitroom/backend/public-api/routes/v1/public.content.plan.controller';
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

const member = { id: 'org-1', users: [{ role: 'USER' }] } as any;

describe('content plan, phone side: save the beats of an instant video (TSI-03)', () => {
  it('passes the workspace, the id and the body on and answers what the service answers', async () => {
    const saved = { id: 'i-1', beats: [{ hook: 'h', say: '' }] };
    const plan = { saveInstantBeats: jest.fn(async () => saved) };
    const controller = new PublicContentPlanController(plan as never);
    const body = { beats: [{ hook: 'h', say: '' }] };
    await expect(controller.saveInstantBeats(member, 'i-1', body)).resolves.toBe(saved);
    expect(plan.saveInstantBeats).toHaveBeenCalledWith(member, 'i-1', body);
  });

  it("lets the service's refusal through (404, 409, 400)", async () => {
    const refusal = Object.assign(new Error('closed'), { status: 409 });
    const plan = { saveInstantBeats: jest.fn(async () => Promise.reject(refusal)) };
    const controller = new PublicContentPlanController(plan as never);
    await expect(controller.saveInstantBeats(member, 'i-1', {})).rejects.toBe(refusal);
  });

  it('names the posts:write scope and the content_plan feature, and is a PUT', () => {
    const handler = PublicContentPlanController.prototype.saveInstantBeats;
    expect(Reflect.getMetadata(REQUIRE_SCOPE_KEY, handler)).toBe('posts:write');
    expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, handler)).toBe('content_plan');
    // RequestMethod.PUT is 2 in @nestjs/common; the path is the one the phone calls
    expect(Reflect.getMetadata('method', handler)).toBe(2);
    expect(Reflect.getMetadata('path', handler)).toBe('/content-plan/instant-ideas/:id/beats');
  });
});

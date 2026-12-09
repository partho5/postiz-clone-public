// api.entitlements (E3): @RequireFeature and FeatureGuard. Runs the real guard, entitlements service and
// pricing service on a hand-made repository and a fake request, with a copy of the pricing file each test may
// edit (to make auto_publish a free feature); needs no database. The two public routes that carry the
// decorator are read from the controller's source with the TypeScript parser, because the real controller
// pulls in ES-module-only packages jest here cannot load.
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  FeatureKey,
  PRICING,
  PricingConfig,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { FeatureNotInPlanException } from '@gitroom/backend/services/auth/scopes/feature.exceptions';
import { FeatureGuard } from '@gitroom/backend/services/auth/scopes/feature.guard';
import {
  REQUIRE_FEATURE_KEY,
  RequireFeature,
} from '@gitroom/backend/services/auth/scopes/require.feature';

// The file under test is a copy each test may edit; the checked-in values stay in FILE.
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config',
  () => {
    const actual = jest.requireActual(
      '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
    );
    return { ...actual, PRICING: structuredClone(actual.PRICING) };
  }
);
const FILE: PricingConfig = jest.requireActual(
  '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config'
).PRICING;

const root = path.resolve(__dirname, '../../../../../..');
const publicController =
  'apps/backend/src/public-api/routes/v1/public.integrations.controller.ts';

const USER = 'user-1';
const ORG = 'org-1';

// Routes as a controller declares them: one for a tier 1 feature, one for a tier 2 feature, and one that names no
// feature.
class Probe {
  @RequireFeature('auto_publish')
  autoPublish() {}

  @RequireFeature('ai_agent')
  aiAgent() {}

  open() {}
}

// What the authentication middleware sets on the request of a device token (a user and the workspace
// it acts in) and of an API key (the key's workspace only; no user).
const deviceRequest = { user: { id: USER }, org: { id: ORG } };
const keyRequest = { org: { id: ORG } };

// The execution context of a call to a route handler.
const contextOf = (handler: () => void, request: object) =>
  ({
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);

// The decorators of a node, as { name, args } with string-literal arguments unquoted.
const decoratorsOf = (node: ts.Node) =>
  (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []).flatMap(
    (decorator) => {
      const expression = decorator.expression;
      if (
        !ts.isCallExpression(expression) ||
        !ts.isIdentifier(expression.expression)
      ) {
        return [];
      }
      return [
        {
          name: expression.expression.text,
          args: expression.arguments.map((arg) =>
            ts.isStringLiteralLike(arg) ? arg.text : arg.getText()
          ),
        },
      ];
    }
  );

describe('api.entitlements: @RequireFeature and FeatureGuard', () => {
  let repo: any;
  let guard: FeatureGuard;

  // The plan the user's own account has and the plan of the workspace's account (null: no such account)
  const plans = (own: string | null, workspace: string | null) => {
    repo.ownPlan.mockResolvedValue(own);
    repo.workspacePlan.mockResolvedValue(workspace);
  };

  // Runs the guard for a route of the probe and answers what it threw, or true when it let the call through
  const run = (
    handler: () => void,
    request: object = deviceRequest
  ): Promise<unknown> =>
    guard.canActivate(contextOf(handler, request)).catch((err) => err);

  // Expects the guard to have refused with the exact body the contract gives
  const expectRefused = (result: unknown, feature: string, requiredPlan: string) => {
    expect(result).toBeInstanceOf(FeatureNotInPlanException);
    const refusal = result as FeatureNotInPlanException;
    expect(refusal.getStatus()).toBe(403);
    expect(refusal.getResponse()).toEqual({
      statusCode: 403,
      code: 'FEATURE_NOT_IN_PLAN',
      feature,
      requiredPlan,
      message: FILE.permissions.refusals[feature as FeatureKey].replace(
        '{plan}',
        FILE.plans.find((plan) => plan.key === requiredPlan)!.name
      ),
    });
  };

  beforeEach(() => {
    repo = {
      ownPlan: jest.fn(),
      workspacePlan: jest.fn(),
      hasValidSingle: jest.fn().mockResolvedValue(false),
    };
    plans(null, null);
    const pricing = new PricingService({} as any);
    guard = new FeatureGuard(
      new Reflector(),
      new EntitlementsService(repo, pricing, {} as any),
      pricing
    );
  });

  afterEach(() => {
    Object.assign(PRICING, structuredClone(FILE));
  });

  describe('the decorator', () => {
    it('stores the feature on the route handler, where the guard reads it', () => {
      expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, Probe.prototype.autoPublish)).toBe(
        'auto_publish'
      );
      expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, Probe.prototype.aiAgent)).toBe(
        'ai_agent'
      );
      expect(Reflect.getMetadata(REQUIRE_FEATURE_KEY, Probe.prototype.open)).toBeUndefined();
    });
  });

  describe('a route that names no feature', () => {
    it('passes without reading any plan', async () => {
      plans(null, null);

      await expect(run(Probe.prototype.open)).resolves.toBe(true);
      await expect(run(Probe.prototype.open, keyRequest)).resolves.toBe(true);
      await expect(run(Probe.prototype.open, {})).resolves.toBe(true);
      expect(repo.ownPlan).not.toHaveBeenCalled();
      expect(repo.workspacePlan).not.toHaveBeenCalled();
    });
  });

  describe('a feature made free in the file', () => {
    beforeEach(() => {
      PRICING.features.auto_publish = 0;
    });

    it('passes for a FREE user, a user and workspace with no account, and a FREE key', async () => {
      plans('FREE', 'FREE');
      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);

      plans(null, null);
      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);
      await expect(run(Probe.prototype.autoPublish, keyRequest)).resolves.toBe(true);
    });

    it('passes on every plan', async () => {
      for (const plan of ['FREE', 'POST_1', 'POST_2', 'POST_5', 'EDIT_2W']) {
        plans(plan, plan);

        await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);
      }
    });

    it('reads no plan, so the route behaves as it did before it was decorated (even on a corrupt stored plan)', async () => {
      plans('ENTERPRISE', 'ENTERPRISE');

      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);
      await expect(run(Probe.prototype.autoPublish, keyRequest)).resolves.toBe(true);
      expect(repo.ownPlan).not.toHaveBeenCalled();
      expect(repo.workspacePlan).not.toHaveBeenCalled();
    });
  });

  describe('a tier 1 feature (auto_publish in the checked-in file)', () => {
    it('refuses a FREE user with 403 FEATURE_NOT_IN_PLAN, the feature and its cheapest plan', async () => {
      plans('FREE', 'FREE');

      expectRefused(await run(Probe.prototype.autoPublish), 'auto_publish', 'POST_1');
      expect(repo.ownPlan).toHaveBeenCalledWith(USER);
      expect(repo.workspacePlan).toHaveBeenCalledWith(ORG);
    });

    it('refuses a user and workspace with no account (FREE)', async () => {
      plans(null, null);

      expectRefused(await run(Probe.prototype.autoPublish), 'auto_publish', 'POST_1');
    });

    it('lets a POST_1 user through, and a richer one', async () => {
      plans('POST_1', 'FREE');
      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);

      plans('EDIT_2W', 'FREE');
      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);
    });

    it('lets a FREE member of a POST_1 workspace through (the better plan counts)', async () => {
      plans('FREE', 'POST_1');

      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);
    });

    it('names the cheapest plan of the file, so moving the feature again changes the answer', async () => {
      PRICING.features.auto_publish = 3;
      plans('POST_2', 'FREE');

      expectRefused(await run(Probe.prototype.autoPublish), 'auto_publish', 'POST_5');
    });

    it('reads the plan on every call, so a plan just confirmed lets the next call through', async () => {
      plans('FREE', 'FREE');
      expectRefused(await run(Probe.prototype.autoPublish), 'auto_publish', 'POST_1');

      plans('POST_1', 'FREE');
      await expect(run(Probe.prototype.autoPublish)).resolves.toBe(true);

      plans('FREE', 'FREE');
      expectRefused(await run(Probe.prototype.autoPublish), 'auto_publish', 'POST_1');
    });
  });

  describe('an API key (no user)', () => {
    it('uses the plan of the key\'s workspace: POST_2 passes a tier 2 feature', async () => {
      plans('EDIT_2W', 'POST_2');

      await expect(run(Probe.prototype.aiAgent, keyRequest)).resolves.toBe(true);
      expect(repo.ownPlan).not.toHaveBeenCalled();
      expect(repo.workspacePlan).toHaveBeenCalledWith(ORG);
    });

    it('uses the plan of the key\'s workspace: FREE is refused, whatever its members pay', async () => {
      plans('EDIT_2W', 'FREE');

      expectRefused(await run(Probe.prototype.aiAgent, keyRequest), 'ai_agent', 'POST_2');
      expect(repo.ownPlan).not.toHaveBeenCalled();
    });

    it('treats a workspace with no account yet as FREE', async () => {
      plans(null, null);

      expectRefused(await run(Probe.prototype.aiAgent, keyRequest), 'ai_agent', 'POST_2');
    });
  });

  describe('an API key needs the `api` feature, on any route (R29)', () => {
    // What the authentication middleware sets on the request of a scoped key: the key's workspace and its scopes.
    const scopedKeyRequest = { org: { id: ORG }, apiKeyScopes: ['posts:write'] };

    it('refuses a key of a workspace on a plan below the $15 plans, even on a route that names no feature', async () => {
      for (const plan of ['FREE', 'POST_1', 'POST_2']) {
        plans(null, plan);

        expectRefused(await run(Probe.prototype.open, scopedKeyRequest), 'api', 'POST_5');
      }
    });

    it('lets a key of a $15 or video plan through', async () => {
      for (const plan of ['POST_5', 'EDIT_1W', 'EDIT_TEAMS']) {
        plans(null, plan);

        await expect(run(Probe.prototype.open, scopedKeyRequest)).resolves.toBe(true);
      }
    });

    it('does not touch a device token of the same free workspace', async () => {
      plans('FREE', 'FREE');

      await expect(run(Probe.prototype.open, deviceRequest)).resolves.toBe(true);
    });

    it('checks the route feature after `api`: POST_5 passes a tier 2 route, a lower plan is told about `api` first', async () => {
      plans(null, 'POST_5');
      await expect(run(Probe.prototype.aiAgent, scopedKeyRequest)).resolves.toBe(true);

      plans(null, 'POST_2');
      expectRefused(await run(Probe.prototype.aiAgent, scopedKeyRequest), 'api', 'POST_5');
    });

    it('says in one sentence which plan has the API', async () => {
      plans(null, 'FREE');

      const refusal = (await run(Probe.prototype.open, scopedKeyRequest)) as FeatureNotInPlanException;

      expect((refusal.getResponse() as { message: string }).message).toBe(
        'The API comes with the 5 times a day plan and every video plan.'
      );
    });
  });

  describe('the other paid features of the file', () => {
    it('refuses a POST_1 plan for a tier 2 feature and names POST_2', async () => {
      plans('POST_1', 'FREE');

      expectRefused(await run(Probe.prototype.aiAgent), 'ai_agent', 'POST_2');
    });

    it('lets POST_2 through', async () => {
      plans('POST_2', 'FREE');

      await expect(run(Probe.prototype.aiAgent)).resolves.toBe(true);
    });
  });

  describe('a stored plan the pricing file does not know, on a paid feature', () => {
    it('is a 500, never a pass and never a 403', async () => {
      plans('ENTERPRISE', 'FREE');

      const result = await run(Probe.prototype.aiAgent);

      expect(result).toMatchObject({ status: 500 });
      expect(result).not.toBeInstanceOf(FeatureNotInPlanException);
    });
  });

  describe('the public auto-publish routes', () => {
    // The `VERB path feature` of every route of the public controller that names a feature, and the
    // controller's guards in the order they run.
    const gatedRoutes = () => {
      const full = path.resolve(root, publicController);
      const source = ts.createSourceFile(
        full,
        fs.readFileSync(full, 'utf8'),
        ts.ScriptTarget.Latest,
        true
      );
      const found = { routes: [] as string[], guards: [] as string[] };
      // Walks the file for the controller class and reads its decorators and its routes'.
      const visit = (node: ts.Node) => {
        if (
          ts.isClassDeclaration(node) &&
          node.name?.text === 'PublicIntegrationsController'
        ) {
          found.guards = decoratorsOf(node)
            .filter((d) => d.name === 'UseGuards')
            .flatMap((d) => d.args);
          for (const member of node.members) {
            const decorators = ts.isMethodDeclaration(member)
              ? decoratorsOf(member)
              : [];
            const verb = decorators.find((d) =>
              ['Get', 'Post', 'Put', 'Delete', 'Patch'].includes(d.name)
            );
            const feature = decorators.find((d) => d.name === 'RequireFeature');
            if (verb && feature) {
              found.routes.push(
                `${verb.name.toUpperCase()} ${verb.args[0]} ${feature.args[0]}`
              );
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    };

    it('name auto_publish on POST /auto-publish and PUT /auto-publish/channels/:integrationId, ai_post_text on POST /ai-captions, and on no other route', () => {
      expect(gatedRoutes().routes.sort()).toEqual([
        'POST /ai-captions ai_post_text',
        'POST /auto-publish auto_publish',
        'PUT /auto-publish/channels/:integrationId auto_publish',
      ]);
    });

    it('run the scope guard first and the feature guard second', () => {
      expect(gatedRoutes().guards).toEqual(['ScopeGuard', 'FeatureGuard']);
    });

    it('are paid in the checked-in file: auto_publish is a tier 1 feature', () => {
      expect(FILE.features.auto_publish).toBe(1);
    });
  });
});

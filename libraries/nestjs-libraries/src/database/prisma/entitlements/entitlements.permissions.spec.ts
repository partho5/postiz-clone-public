// api.entitlements (TSP-13): permissions by plan (R29), AI text and the hidden generators (R30). Runs the real
// permissions service, entitlements service, pricing service and refusal filter on a hand-made repository, with a
// copy of the pricing file each test may edit; needs no database. The routes that carry the policies are read from
// the controllers' source with the TypeScript parser, because the real controllers pull in ES-module-only packages
// jest here cannot load.
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { HttpException } from '@nestjs/common';
import {
  FEATURE_KEYS,
  PRICING,
  PricingConfig,
} from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { EntitlementsService } from '@gitroom/nestjs-libraries/database/prisma/entitlements/entitlements.service';
import { PermissionsService } from '@gitroom/backend/services/auth/permissions/permissions.service';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { SubscriptionExceptionFilter } from '@gitroom/backend/services/auth/permissions/subscription.exception';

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
const ORG = 'org-1';
const { Create } = AuthorizationActions;

describe('permissions by plan (R29) and hidden features (R30)', () => {
  let repo: any;
  let pricing: PricingService;
  let permissions: PermissionsService;

  // The plan of the workspace's account (null: no account yet)
  const workspacePlan = (plan: string | null) =>
    repo.workspacePlan.mockResolvedValue(plan);

  // Whether the plan may use a section: the rules the guard builds for a route that names it
  const can = async (plan: string | null, section: Sections) => {
    workspacePlan(plan);
    const ability = await permissions.check(ORG, new Date(), 'USER', [
      [Create, section],
    ]);
    return ability.can(Create, section);
  };

  // The refusal body a denied policy answers with
  const refusalOf = (section: Sections) =>
    (permissions.refusal([Create, section]) as SubscriptionException).getResponse();

  beforeEach(() => {
    repo = {
      ownPlan: jest.fn(),
      workspacePlan: jest.fn(),
      hasValidSingle: jest.fn().mockResolvedValue(false),
    };
    workspacePlan(null);
    pricing = new PricingService({} as any);
    permissions = new PermissionsService(
      new EntitlementsService(repo, pricing, {} as any),
      pricing
    );
  });

  afterEach(() => {
    Object.assign(PRICING, structuredClone(FILE));
  });

  describe('team members', () => {
    it('refuses POST_2 adding a team member, with the sentence naming the plan', async () => {
      workspacePlan('POST_2');
      const ability = await permissions.check(ORG, new Date(), 'ADMIN', [
        [Create, Sections.TEAM_MEMBERS],
        [Create, Sections.ADMIN],
      ]);

      expect(ability.can(Create, Sections.TEAM_MEMBERS)).toBe(false);
      expect(ability.can(Create, Sections.ADMIN)).toBe(true);
      expect(refusalOf(Sections.TEAM_MEMBERS)).toEqual({
        code: 'FEATURE_NOT_IN_PLAN',
        feature: 'team_members',
        requiredPlan: 'POST_5',
        message:
          'Team members come with the 5 times a day plan and every video plan.',
      });
    });

    it('answers 402 with the sentence, the plan and the billing url through the filter', () => {
      process.env.FRONTEND_URL = 'https://app.test';
      const sent: { status?: number; body?: unknown } = {};
      const response = {
        status: (code: number) => {
          sent.status = code;
          return response;
        },
        json: (body: unknown) => {
          sent.body = body;
        },
      };
      const exception = permissions.refusal([Create, Sections.TEAM_MEMBERS]);

      new SubscriptionExceptionFilter().catch(exception, {
        switchToHttp: () => ({ getResponse: () => response }),
      } as any);

      expect(sent.status).toBe(402);
      expect(sent.body).toEqual({
        statusCode: 402,
        code: 'FEATURE_NOT_IN_PLAN',
        feature: 'team_members',
        requiredPlan: 'POST_5',
        message:
          'Team members come with the 5 times a day plan and every video plan.',
        url: 'https://app.test/billing',
      });
    });

    it.each(['POST_5', 'EDIT_1W', 'EDIT_2W', 'EDIT_4W', 'EDIT_DAILY', 'EDIT_TEAMS'])(
      'lets %s add one',
      async (plan) => {
        expect(await can(plan, Sections.TEAM_MEMBERS)).toBe(true);
      }
    );

    it.each(['FREE', 'POST_1', 'POST_2'])('refuses %s', async (plan) => {
      expect(await can(plan, Sections.TEAM_MEMBERS)).toBe(false);
    });

    it('reads the plan once for a route that asks twice', async () => {
      workspacePlan('POST_5');

      await permissions.check(ORG, new Date(), 'ADMIN', [
        [Create, Sections.TEAM_MEMBERS],
        [Create, Sections.TEAM_MEMBERS],
        [Create, Sections.ADMIN],
      ]);

      expect(repo.workspacePlan).toHaveBeenCalledTimes(1);
      expect(repo.workspacePlan).toHaveBeenCalledWith(ORG);
    });
  });

  describe('AI post text', () => {
    it('lets POST_1 write post text', async () => {
      expect(await can('POST_1', Sections.AI_POST_TEXT)).toBe(true);
    });

    it('refuses FREE post text and names the plan that has it', async () => {
      expect(await can('FREE', Sections.AI_POST_TEXT)).toBe(false);
      expect(refusalOf(Sections.AI_POST_TEXT)).toEqual({
        code: 'FEATURE_NOT_IN_PLAN',
        feature: 'ai_post_text',
        requiredPlan: 'POST_1',
        message:
          'Post text written for you comes with the Once a day plan and every plan above it.',
      });
    });

    it('treats a workspace with no account yet as FREE', async () => {
      expect(await can(null, Sections.AI_POST_TEXT)).toBe(false);
    });
  });

  describe('the AI assistant (copilot, agent, autopost)', () => {
    it('refuses POST_1 and names Twice a day', async () => {
      expect(await can('POST_1', Sections.AI)).toBe(false);
      expect(refusalOf(Sections.AI)).toMatchObject({
        feature: 'ai_agent',
        requiredPlan: 'POST_2',
        message:
          'The AI assistant comes with the Twice a day plan and every plan above it.',
      });
    });

    it.each(['POST_2', 'POST_5', 'EDIT_1W'])('lets %s use it', async (plan) => {
      expect(await can(plan, Sections.AI)).toBe(true);
    });
  });

  describe('webhooks and plugs', () => {
    it.each([Sections.WEBHOOKS, Sections.PLUGS])(
      'refuses POST_2 and lets POST_5 and a video plan through: %s',
      async (section) => {
        expect(await can('POST_2', section)).toBe(false);
        expect(await can('POST_5', section)).toBe(true);
        expect(await can('EDIT_2W', section)).toBe(true);
      }
    );
  });

  describe('sections that are no feature of a plan', () => {
    it.each([Sections.CHANNEL, Sections.ADMIN])(
      'stay open to FREE: %s',
      async (section) => {
        expect(await can('FREE', section)).toBe(true);
        expect(repo.workspacePlan).not.toHaveBeenCalled();
      }
    );
  });

  describe('assertFeature, for a route that decides inside its handler', () => {
    it('throws the 402 refusal when the plan lacks the feature, and passes when it has it', async () => {
      workspacePlan('POST_1');

      const refused = await permissions
        .assertFeature(ORG, 'ai_agent')
        .catch((err) => err);
      expect(refused).toBeInstanceOf(SubscriptionException);
      expect(refused.getStatus()).toBe(402);
      expect(refused.getResponse()).toMatchObject({
        feature: 'ai_agent',
        requiredPlan: 'POST_2',
      });

      await expect(
        permissions.assertFeature(ORG, 'ai_post_text')
      ).resolves.toBeUndefined();
    });
  });

  describe('the sentences come from the pricing file', () => {
    it('has one sentence for every feature, each naming the plan, and no word "credit"', () => {
      for (const feature of FEATURE_KEYS) {
        const refusal = pricing.featureRefusal(feature);

        expect(refusal.message).toContain(
          pricing.requirePlan(pricing.requiredPlan(feature)).name
        );
        expect(refusal.message).not.toMatch(/credit/i);
      }
      for (const text of Object.values(FILE.permissions.switchedOff)) {
        expect(text).not.toMatch(/credit/i);
      }
    });

    it('follows an edit of the file: a renamed plan and a moved feature', () => {
      PRICING.plans.find((plan) => plan.key === 'POST_5')!.name = 'Five a day';
      PRICING.features.team_members = 2;

      expect(pricing.featureRefusal('team_members')).toMatchObject({
        requiredPlan: 'POST_2',
        message: 'Team members come with the Twice a day plan and every video plan.',
      });
      expect(pricing.featureRefusal('api').message).toBe(
        'The API comes with the Five a day plan and every video plan.'
      );
    });

    it('refuses a pricing file with a feature that has no sentence or a sentence that names no plan', () => {
      delete (PRICING.permissions.refusals as Record<string, string>).plugs;
      expect(() => new PricingService({} as any)).toThrow('Missing refusal of plugs');

      Object.assign(PRICING, structuredClone(FILE));
      PRICING.permissions.refusals.pen = 'Drawing is not included.';
      expect(() => new PricingService({} as any)).toThrow('permissions.refusals');
    });
  });

  describe('the generators the server keeps switched off', () => {
    it.each([
      ['aiImage', 'Making pictures is not available right now.'],
      ['aiVideo', 'Making videos is not available right now.'],
      ['clipping', 'Clipping is not available right now.'],
    ] as const)('refuses %s with 403 FEATURE_UNAVAILABLE while the switch is off', (name, message) => {
      expect(PRICING.switches[name]).toBe(false);

      let refusal: HttpException | undefined;
      try {
        pricing.assertSwitch(name);
      } catch (err) {
        refusal = err as HttpException;
      }

      expect(refusal?.getStatus()).toBe(403);
      expect(refusal?.getResponse()).toEqual({
        statusCode: 403,
        code: 'FEATURE_UNAVAILABLE',
        switch: name,
        message,
      });
    });

    it('lets the generator through once the file switches it on', () => {
      PRICING.switches.aiImage = true;

      expect(() => pricing.assertSwitch('aiImage')).not.toThrow();
      expect(() => pricing.assertSwitch('aiVideo')).toThrow();
    });
  });

  describe('the routes', () => {
    // The policies of a controller's methods as `method -> [Section, ...]`, read from its source.
    const policiesOf = (file: string) => {
      const full = path.resolve(root, file);
      const source = ts.createSourceFile(
        full,
        fs.readFileSync(full, 'utf8'),
        ts.ScriptTarget.Latest,
        true
      );
      const found: Record<string, string[]> = {};
      const visit = (node: ts.Node) => {
        if (ts.isMethodDeclaration(node) && ts.canHaveDecorators(node)) {
          const policies = (ts.getDecorators(node) ?? [])
            .map((decorator) => decorator.expression)
            .filter(
              (expression): expression is ts.CallExpression =>
                ts.isCallExpression(expression) &&
                expression.expression.getText() === 'CheckPolicies'
            )
            .flatMap((call) =>
              call.arguments.map((arg) => arg.getText().replace(/.*\./, '').replace(/\]$/, ''))
            );
          found[node.name.getText()] = policies;
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      return found;
    };
    const routes = 'apps/backend/src/api/routes/';

    it('names the sections of the AI text routes, the assistant, autopost, team, webhooks and plugs', () => {
      const posts = policiesOf(`${routes}posts.controller.ts`);
      expect(posts.generatePosts).toEqual(['AI_POST_TEXT']);
      expect(posts.separatePosts).toEqual(['AI_POST_TEXT']);
      expect(posts.createPost).toEqual([]);
      expect(posts.generatePostsDraft).toEqual([]);

      const copilot = policiesOf(`${routes}copilot.controller.ts`);
      expect(copilot.agent).toEqual(['AI']);
      expect(copilot.chatAgent).toEqual([]);

      const autopost = policiesOf(`${routes}autopost.controller.ts`);
      for (const method of ['createAutopost', 'updateAutopost', 'changeActive']) {
        expect(autopost[method]).toEqual(['AI']);
      }

      const settings = policiesOf(`${routes}settings.controller.ts`);
      for (const method of ['getTeam', 'inviteTeamMember', 'addTeamMember', 'deleteTeamMember']) {
        expect(settings[method]).toContain('TEAM_MEMBERS');
      }

      const webhooks = policiesOf(`${routes}webhooks.controller.ts`);
      expect(webhooks.createAWebhook).toEqual(['WEBHOOKS']);
      expect(webhooks.updateWebhook).toEqual(['WEBHOOKS']);

      const integrations = policiesOf(`${routes}integrations.controller.ts`);
      expect(integrations.postPlugsByIntegrationId).toEqual(['PLUGS']);
      expect(integrations.changePlugActivation).toEqual(['PLUGS']);
    });

    it('has no section left of the deleted limits', () => {
      for (const deleted of [
        'POSTS_PER_MONTH',
        'VIDEOS_PER_MONTH',
        'CLIPPING_MINUTES',
        'COMMUNITY_FEATURES',
        'FEATURED_BY_GITROOM',
        'IMPORT_FROM_CHANNELS',
      ]) {
        expect(Object.keys(Sections)).not.toContain(deleted);
      }
    });
  });

  describe('no charge is left for AI text, pictures, videos or clips', () => {
    // Every source file of apps and libraries that is not a spec.
    const sources = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          return entry.name === 'node_modules' || entry.name === 'dist'
            ? []
            : sources(full);
        }
        return /\.(ts|tsx)$/.test(entry.name) && !/\.spec\.tsx?$/.test(entry.name)
          ? [full]
          : [];
      });

    it('quotes no action key the pricing file no longer has', () => {
      const deleted = /'ai\.(text|image|clip\.per_minute|video\.per_second|captions[\w.]*)'/;
      const offenders = ['apps', 'libraries']
        .flatMap((dir) => sources(path.join(root, dir)))
        .filter((file) => deleted.test(fs.readFileSync(file, 'utf8')))
        .map((file) => file.slice(root.length + 1));

      expect(offenders).toEqual([]);
    });

    it('charges only an edit through AiChargingService', () => {
      const kinds = /kind:\s*'(text|image|video|clip)'/;
      const offenders = ['apps', 'libraries']
        .flatMap((dir) => sources(path.join(root, dir)))
        .filter((file) => /AiChargingService/.test(fs.readFileSync(file, 'utf8')))
        .filter((file) => kinds.test(fs.readFileSync(file, 'utf8')))
        .map((file) => file.slice(root.length + 1));

      expect(offenders).toEqual([]);
    });
  });
});

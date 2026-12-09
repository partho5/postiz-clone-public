// Webhooks at run time (TSP-13 gap): after a post published, saved webhooks are sent only while the workspace's plan
// has webhooks; a plan that lost them sends nothing and deletes nothing, and sends again after an upgrade. The real
// PostActivity.sendWebhooks with the plan check and the webhook store stood in. Needs no database.
import { PostActivity } from './post.activity';

// Modules that pull ESM-only packages ts-jest cannot load; the activity only names them.
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({ ioRedis: {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/posts/posts.service', () => ({ PostsService: class {} }));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({ IntegrationManager: class {} }));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => ({
  RefreshIntegrationService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/integrations/integration.service', () => ({
  IntegrationService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/notifications/notification.service', () => ({
  NotificationService: class {},
  NotificationType: {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service', () => ({
  WebhooksService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/database/prisma/app-credentials/app.credentials.service', () => ({
  AppCredentialsService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/integrations/social.abstract', () => ({
  BadBody: class {},
  Disconnect: class {},
}));
jest.mock('@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher', () => ({
  getSsrfSafeDispatcher: () => undefined,
}));

const ORG = 'brand-a';

describe('sendWebhooks follows the plan', () => {
  let has: jest.Mock;
  let getWebhooks: jest.Mock;
  let sent: string[];
  let activity: PostActivity;
  const realFetch = global.fetch;

  beforeEach(() => {
    sent = [];
    has = jest.fn(async () => true);
    getWebhooks = jest.fn(async () => [{ url: 'https://example.test/hook', integrations: [] }]);
    global.fetch = jest.fn(async (url: any) => {
      sent.push(String(url));
      return {} as Response;
    }) as any;
    activity = new PostActivity(
      { getPostByForWebhookId: async () => ({ id: 'post-1' }) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getWebhooks } as any,
      {} as any,
      {} as any,
      { has } as any
    );
  });

  afterEach(() => {
    global.fetch = realFetch;
  });

  it('sends the webhooks of a plan that has them', async () => {
    await activity.sendWebhooks('post-1', ORG, 'i1');

    expect(has).toHaveBeenCalledWith(null, ORG, 'webhooks');
    expect(sent).toEqual(['https://example.test/hook']);
  });

  it('sends nothing after a downgrade and does not even read the saved webhooks', async () => {
    has.mockResolvedValue(false);

    await activity.sendWebhooks('post-1', ORG, 'i1');

    expect(sent).toEqual([]);
    expect(getWebhooks).not.toHaveBeenCalled();
  });

  it('sends again once the plan has webhooks back', async () => {
    has.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await activity.sendWebhooks('post-1', ORG, 'i1');
    await activity.sendWebhooks('post-1', ORG, 'i1');

    expect(sent).toEqual(['https://example.test/hook']);
  });
});

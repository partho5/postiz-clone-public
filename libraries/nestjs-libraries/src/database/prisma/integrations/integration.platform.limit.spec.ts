// Platform limit (R25): the real IntegrationService and PricingService on a stand-in channel store. A new connect is
// refused at the plan's limit across every workspace of the account; a refresh or reconnect never is; a lowered plan
// turns the newest extra channels off and deletes nothing. Needs no database.
import { HttpException } from '@nestjs/common';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';

// Modules that pull ESM-only packages ts-jest cannot load, or a live Redis; the paths under test only name them.
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({ ioRedis: {} }));
jest.mock('@gitroom/nestjs-libraries/integrations/integration.manager', () => ({
  IntegrationManager: class {},
}));
jest.mock('@gitroom/nestjs-libraries/integrations/refresh.integration.service', () => ({
  RefreshIntegrationService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/upload/upload.factory', () => ({
  UploadFactory: {
    createStorage: () => ({ uploadSimple: async (picture: string) => picture }),
  },
}));
jest.mock('nestjs-temporal-core', () => ({ TemporalService: class {} }));

interface Channel {
  id: string;
  org: string;
  internalId: string;
  createdAt: number;
  disabled: boolean;
  deleted: boolean;
}

const ACCOUNT = 'acc-1';
const ORGS = ['brand-a', 'brand-b'];

// A channel store behind the repository methods the service calls; every brand belongs to the one account.
const build = (planKey: string) => {
  const account = { id: ACCOUNT, planKey };
  const channels: Channel[] = [];
  let clock = 0;
  const live = () => channels.filter((c) => !c.disabled && !c.deleted);
  const repository = {
    isNewChannel: async (org: string, internalId: string) => {
      const row = channels.find((c) => c.org === org && c.internalId === internalId);
      return !row || row.deleted;
    },
    countEnabledForAccount: async () => live().length,
    channelsOfAccount: async () =>
      channels
        .filter((c) => !c.deleted)
        .map((c) => ({
          id: c.id,
          name: c.internalId,
          providerIdentifier: 'x',
          disabled: c.disabled,
          organization: { id: c.org, name: c.org.toUpperCase() },
        })),
    disableNewestForAccount: async (_accountId: string, total: number) => {
      [...live()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, total)
        .forEach((c) => (c.disabled = true));
    },
    getIntegrationById: async (_org: string, id: string) => {
      const row = channels.find((c) => c.id === id);
      return row ? { id: row.id, disabled: row.disabled } : null;
    },
    enableChannel: async (_org: string, id: string) => {
      channels.find((c) => c.id === id)!.disabled = false;
    },
    createOrUpdateIntegration: async (
      _s: unknown,
      _o: boolean,
      org: string,
      _name: string,
      _picture: unknown,
      _type: string,
      internalId: string
    ) => {
      const row = channels.find((c) => c.org === org && c.internalId === internalId);
      if (row) {
        row.deleted = false;
        return row;
      }
      const created = {
        id: `${org}:${internalId}`,
        org,
        internalId,
        createdAt: ++clock,
        disabled: false,
        deleted: false,
      };
      channels.push(created);
      return created;
    },
  };
  const service = new IntegrationService(
    repository as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {
      getAccountIdForOrganization: async () => ACCOUNT,
      getAccountById: async () => account,
    } as any,
    new PricingService({} as any),
    {} as any
  );
  const connect = (org: string, internalId: string, refresh?: string) =>
    service.createOrUpdateIntegration(
      undefined,
      false,
      org,
      internalId,
      undefined,
      'social',
      internalId,
      'x',
      'token',
      '',
      undefined,
      undefined,
      false,
      refresh
    );
  // Connects `count` channels, alternating between the two brands.
  const connectMany = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await connect(ORGS[i % 2], `c${i}`);
    }
  };
  return { service, account, channels, live, connect, connectMany };
};

const refusal = async (promise: Promise<unknown>) => {
  const err: HttpException = await promise.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e) => e
  );
  return { status: err.getStatus(), body: err.getResponse() as any };
};

describe('platform limit', () => {
  describe('a new connect', () => {
    it('is refused on POST_1 at the 6th account across two brands, with 402 PLATFORM_LIMIT', async () => {
      const { connectMany, connect, live } = build('POST_1');
      await connectMany(5);

      const { status, body } = await refusal(connect('brand-b', 'sixth'));

      expect(status).toBe(402);
      expect(body).toEqual({
        statusCode: 402,
        code: 'PLATFORM_LIMIT',
        limit: 5,
        used: 5,
        message: 'Your plan connects up to 5 accounts. Twice a day connects 10.',
      });
      expect(live()).toHaveLength(5);
    });

    it('is allowed up to the limit', async () => {
      const { connectMany, live } = build('POST_1');

      await connectMany(5);

      expect(live()).toHaveLength(5);
    });

    it('is refused on POST_2 at the 11th, naming the plan with no limit', async () => {
      const { connectMany, connect } = build('POST_2');
      await connectMany(10);

      const { body } = await refusal(connect('brand-a', 'eleventh'));

      expect(body.limit).toBe(10);
      expect(body.message).toBe(
        'Your plan connects up to 10 accounts. 5 times a day connects as many as you like.'
      );
    });

    it('is refused on Free at the 6th (the paid-edit allowance)', async () => {
      const { connectMany, connect } = build('FREE');
      await connectMany(5);

      const { body } = await refusal(connect('brand-a', 'sixth'));

      expect(body.code).toBe('PLATFORM_LIMIT');
      expect(body.limit).toBe(5);
    });

    it.each(['POST_5', 'EDIT_1W', 'EDIT_2W', 'EDIT_4W', 'EDIT_DAILY', 'EDIT_TEAMS'])(
      '%s never refuses',
      async (planKey) => {
        const { connectMany, live } = build(planKey);

        await connectMany(40);

        expect(live()).toHaveLength(40);
      }
    );

    it('counts a channel disabled by a downgrade as off, so a freed place can be used', async () => {
      const { connectMany, connect, channels, live } = build('POST_1');
      await connectMany(5);
      channels[0].disabled = true;

      await connect('brand-a', 'new');

      expect(live()).toHaveLength(5);
    });

    it('counts a reconnect of a deleted channel as new', async () => {
      const { connectMany, connect, channels } = build('POST_1');
      await connectMany(5);
      channels[0].deleted = true;
      await connect('brand-a', 'other');

      const { body } = await refusal(connect(channels[0].org, channels[0].internalId));

      expect(body.code).toBe('PLATFORM_LIMIT');
    });
  });

  describe('a refresh or reconnect of an existing channel', () => {
    it('is never refused at the limit', async () => {
      const { connectMany, connect, live } = build('POST_1');
      await connectMany(5);

      await expect(connect('brand-a', 'c0')).resolves.toBeDefined();
      await expect(connect('brand-b', 'c1', 'c1')).resolves.toBeDefined();
      await expect(connect('brand-a', 'c4', 'c4')).resolves.toBeDefined();

      expect(live()).toHaveLength(5);
    });

    it('is never refused even when the account is over the limit', async () => {
      const { connectMany, connect, account } = build('EDIT_1W');
      await connectMany(8);
      account.planKey = 'POST_1';

      await expect(connect('brand-a', 'c0')).resolves.toBeDefined();
    });

    it('is never refused when the reconnect carries a refresh id for an id the workspace has not stored yet', async () => {
      const { connectMany, connect } = build('POST_1');
      await connectMany(5);

      await expect(connect('brand-a', 'migrated', 'c0')).resolves.toBeDefined();
    });
  });

  describe('turning a disabled channel back on', () => {
    it('is refused at the limit and allowed once there is room', async () => {
      const { connectMany, service, channels } = build('POST_1');
      await connectMany(5);
      channels[0].disabled = true;
      await service.createOrUpdateIntegration(
        undefined, false, 'brand-a', 'n', undefined, 'social', 'fresh', 'x', 't'
      );

      const { body } = await refusal(service.enableChannel('brand-a', channels[0].id));
      expect(body.code).toBe('PLATFORM_LIMIT');
      expect(channels[0].disabled).toBe(true);

      channels[1].disabled = true;
      await service.enableChannel('brand-a', channels[0].id);
      expect(channels[0].disabled).toBe(false);
    });

    it('does nothing for a channel that is already on', async () => {
      const { connectMany, service, channels } = build('POST_1');
      await connectMany(5);

      await expect(service.enableChannel('brand-a', channels[0].id)).resolves.not.toThrow();
    });
  });

  describe('when a plan lowers the limit', () => {
    it('disables the newest extra channels across both brands and deletes nothing', async () => {
      const { connectMany, service, account, channels, live } = build('POST_2');
      await connectMany(10);
      account.planKey = 'POST_1';

      await service.lowerToPlatformLimit(ACCOUNT);

      expect(live().map((c) => c.internalId)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
      expect(channels).toHaveLength(10);
      expect(channels.every((c) => !c.deleted)).toBe(true);
      expect(channels.filter((c) => c.disabled).map((c) => c.internalId)).toEqual([
        'c5', 'c6', 'c7', 'c8', 'c9',
      ]);
    });

    it('keeps the oldest when an edit plan drops to Free', async () => {
      const { connectMany, service, account, live } = build('EDIT_DAILY');
      await connectMany(7);
      account.planKey = 'FREE';

      await service.lowerToPlatformLimit(ACCOUNT);

      expect(live().map((c) => c.internalId)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4']);
    });

    it('does nothing when the account is within the limit or the plan has none; and runs twice with the same result', async () => {
      const { connectMany, service, account, live } = build('POST_2');
      await connectMany(4);
      account.planKey = 'POST_1';
      await service.lowerToPlatformLimit(ACCOUNT);
      expect(live()).toHaveLength(4);

      account.planKey = 'EDIT_1W';
      await service.lowerToPlatformLimit(ACCOUNT);
      expect(live()).toHaveLength(4);

      await connectMany(1);
      account.planKey = 'POST_1';
      await service.lowerToPlatformLimit(ACCOUNT);
      await service.lowerToPlatformLimit(ACCOUNT);
      expect(live()).toHaveLength(5);
    });
  });

  describe('platformUsage', () => {
    it('is the connected count with the plan limit, for the website', async () => {
      const { connectMany, service } = build('POST_1');
      await connectMany(3);

      expect(await service.platformUsage('brand-a')).toEqual({
        used: 3,
        limit: 5,
        planKey: 'POST_1',
      });
    });
  });

  describe('the connect screen', () => {
    it('states the count against the limit, with no sentence while there is room', async () => {
      const { service, connectMany } = build('POST_1');
      await connectMany(3);

      const view = await service.platforms('brand-a', 'user-1');

      expect(view).toMatchObject({ used: 3, limit: 5, message: null });
    });

    it('carries the plan sentence at the limit', async () => {
      const { service, connectMany } = build('POST_1');
      await connectMany(5);

      const view = await service.platforms('brand-a', 'user-1');

      expect(view.message).toBe(
        'Your plan connects up to 5 accounts. Twice a day connects 10.'
      );
    });

    it('lists the channels of every brand, on or off, each with its workspace', async () => {
      const { service, account, connectMany } = build('POST_2');
      await connectMany(7);
      account.planKey = 'POST_1';
      await service.lowerToPlatformLimit(ACCOUNT);

      const view = await service.platforms('brand-a', 'user-1');

      expect(view.used).toBe(5);
      expect(view.channels).toHaveLength(7);
      expect(view.channels.filter((c: any) => c.disabled)).toHaveLength(2);
      expect(view.channels[1]).toEqual({
        id: 'brand-b:c1',
        name: 'c1',
        identifier: 'x',
        disabled: false,
        workspaceId: 'brand-b',
        workspaceName: 'BRAND-B',
      });
    });

    it('has no limit and no sentence on a plan that connects any number', async () => {
      const { service, connectMany } = build('POST_5');
      await connectMany(12);

      const view = await service.platforms('brand-a', 'user-1');

      expect(view).toMatchObject({ used: 12, limit: null, message: null });
    });
  });
});

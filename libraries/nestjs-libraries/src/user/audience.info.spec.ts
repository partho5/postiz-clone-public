// Audience info (TST-01): the caller's address behind the proxies, the country from the shipped database, and the
// routes and services that store or empty them. No database server and no network. Run from the repo root:
//   REDIS_URL= npx jest -c libraries/nestjs-libraries/jest.config.cjs audience.info
import { join } from 'path';
import { clientIpOf } from '@gitroom/nestjs-libraries/user/client.ip';
import { countryOfIp, loadIpCountry } from '@gitroom/nestjs-libraries/user/ip.country';
import { TrackerController } from '@gitroom/backend/api/routes/tracker.controller';
import { TokenService } from '@gitroom/backend/services/auth/tokens/token.service';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

// Modules that pull ESM-only packages or open connections; nothing here calls them
jest.mock('file-type', () => ({}));
jest.mock('@gitroom/nestjs-libraries/chat/mastra.service', () => ({
  MastraService: class {},
}));
jest.mock('@gitroom/nestjs-libraries/redis/redis.service', () => ({
  ioRedis: {},
}));

// A request that came through the proxies with this `X-Forwarded-For`, from this socket address.
const request = (forwarded?: string, ip = '::ffff:127.0.0.1') => ({
  headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  ip,
});

describe('the caller address', () => {
  it.each([
    ['host nginx or Caddy, then the container nginx', '8.8.8.8, 172.18.0.1', '8.8.8.8'],
    ['an address the caller wrote itself', '1.2.3.4, 8.8.8.8, 172.18.0.1', '8.8.8.8'],
    ['a domain proxied through Cloudflare', '1.2.3.4, 8.8.8.8, 162.158.1.1, 172.18.0.1', '8.8.8.8'],
    ['an IPv6 caller', '2001:4860:4860::8888, 172.18.0.1', '2001:4860:4860::8888'],
    ['a caller on a private network', '10.1.2.3, 172.18.0.1', '10.1.2.3'],
    ['text that is no address', 'unknown, 8.8.8.8', '8.8.8.8'],
  ])('is read from the right of the header: %s', (_, forwarded, expected) => {
    expect(clientIpOf(request(forwarded))).toBe(expected);
  });

  it("is the socket's when no proxy added a header", () => {
    expect(clientIpOf(request(undefined, '8.8.4.4'))).toBe('8.8.4.4');
  });
});

describe('the country of an address', () => {
  // Puts the shipped database back after a test that replaced it.
  afterEach(() => loadIpCountry());

  it('comes from the shipped database', () => {
    expect(countryOfIp('8.8.8.8')).toBe('US');
    expect(countryOfIp('::ffff:8.8.8.8')).toBe('US');
  });

  it.each([
    '10.1.2.3',
    '127.0.0.1',
    '192.168.1.10',
    '::1',
    '203.0.113.7',
    'not-an-address',
    '',
    undefined,
  ])('is empty for the private, unknown or malformed %s', (ip) => {
    expect(countryOfIp(ip)).toBeNull();
  });

  it.each([
    ['missing', join(__dirname, 'no-such-file.mmdb')],
    ['not a database', __filename],
  ])('is empty, and nothing throws, when the file is %s', (_, path) => {
    expect(() => loadIpCountry(path)).not.toThrow();
    expect(countryOfIp('8.8.8.8')).toBeNull();
  });
});

describe('what stores and empties it', () => {
  it("gives the upload's address and agent to the tracker service, signed in or not", async () => {
    const store = jest.fn(async () => ({}));
    const controller = new TrackerController({} as any, { store } as any);
    const body = {} as any;
    await controller.upload(body, undefined, '8.8.8.8', 'agent');
    expect(store).toHaveBeenCalledWith(body, undefined, {
      ip: '8.8.8.8',
      userAgent: 'agent',
    });
  });

  it('stores the address, country and agent on the session a sign-in creates', async () => {
    process.env.JWT_SECRET ||= 'audience-info-spec';
    const create = jest.fn(async () => undefined);
    await new TokenService({ create } as any).issue('user', {
      ip: '8.8.8.8',
      userAgent: 'agent',
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ ip: '8.8.8.8', country: 'US', userAgent: 'agent' })
    );
  });

  // A users service whose deletion steps write their names into `order`; `forget` replaces the record deletion.
  const deletion = (forget?: () => Promise<void>) => {
    const order: string[] = [];
    const users = new UsersService(
      {
        deleteAccount: jest.fn(async () => order.push('account')),
      } as any,
      {
        getOrgsByUserId: jest.fn(async () => [{ id: 'org', users: [{ role: 'USER' }] }]),
        deleteTeamMember: jest.fn(async () => order.push('workspace')),
      } as any,
      {} as any,
      {} as any,
      {
        forgetUser: jest.fn(async (id: string) => {
          order.push(`forget ${id}`);
          await forget?.();
        }),
      } as any
    );
    jest.spyOn(users, 'getOrgsToDeleteForAccount').mockResolvedValue([]);
    return { users, order };
  };

  it("deletes the user's records before anything else, and once more after the account is marked deleted", async () => {
    const { users, order } = deletion();
    await users.deleteAccount('user');
    expect(order).toEqual(['forget user', 'workspace', 'account', 'forget user']);
  });

  it('removes nothing else and says so when the records cannot be deleted', async () => {
    const { users, order } = deletion(async () => {
      throw new Error('database');
    });
    await expect(users.deleteAccount('user')).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('your account was not deleted'),
    });
    expect(order).toEqual(['forget user']);
  });

  it('keeps the deletion done when only the second pass fails: the daily run retries it', async () => {
    let calls = 0;
    const { users, order } = deletion(async () => {
      if (++calls === 2) {
        throw new Error('database');
      }
    });
    await expect(users.deleteAccount('user')).resolves.toEqual({ deletedOrgs: [] });
    expect(order).toContain('account');
  });
});

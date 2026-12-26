// Free allowances (R19 to R22) on a hand-made repository: the trial AI edits go once to an account and once to a
// phone, and a paid caller has no count. The counts across phones are read by the repository (the database block).
import { FreeAllowanceService } from '@gitroom/nestjs-libraries/database/prisma/credits/free/free.allowance.service';
import { PricingService } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.service';
import { PRICING } from '@gitroom/nestjs-libraries/database/prisma/credits/pricing/pricing.config';

describe('free allowances: FreeAllowanceService', () => {
  const heavy = PRICING.levels.heavy;
  let repo: any;
  let grants: { grantUntil: jest.Mock };
  let accounts: { getAccountByOwner: jest.Mock };
  let entitlements: { planFor: jest.Mock; featuresFor: jest.Mock };
  let service: FreeAllowanceService;
  // Phones that already got their trial, and the accounts that got theirs
  let marked: Set<string>;
  let granted: Set<string>;

  beforeEach(() => {
    marked = new Set();
    granted = new Set();
    repo = {
      upsertDevice: jest.fn().mockResolvedValue({}),
      claimTrial: jest.fn(async (deviceId: string) => {
        if (marked.has(deviceId)) {
          return false;
        }
        marked.add(deviceId);
        return true;
      }),
      unclaimTrial: jest.fn(async (deviceId: string) => {
        marked.delete(deviceId);
      }),
      usedByTool: jest.fn().mockResolvedValue(new Map()),
      record: jest.fn().mockResolvedValue(undefined),
      release: jest.fn().mockResolvedValue(undefined),
    };
    grants = {
      // A grant key already used answers created: false, as the real one does
      grantUntil: jest.fn(async (_account: string, params: any) => {
        const created = !granted.has(params.grantKey);
        granted.add(params.grantKey);
        return { bucket: {}, created };
      }),
    };
    accounts = {
      getAccountByOwner: jest.fn(async (userId: string) => ({ id: `acc-${userId}` })),
    };
    entitlements = {
      planFor: jest.fn().mockResolvedValue('PLAN_0'),
      featuresFor: jest.fn().mockResolvedValue([]),
    };
    service = new FreeAllowanceService(
      repo,
      accounts as any,
      grants as any,
      new PricingService({} as any),
      entitlements as any,
      { attachDevice: jest.fn().mockResolvedValue(undefined) } as any
    );
  });

  describe('linkDevice: the trial AI edits (R21)', () => {
    it('links the phone and grants 3 videos that never expire under trial:<accountId>', async () => {
      await service.linkDevice('phone-1', 'acc-1');

      expect(repo.upsertDevice).toHaveBeenCalledWith('phone-1', 'acc-1');
      expect(grants.grantUntil).toHaveBeenCalledTimes(1);
      expect(grants.grantUntil).toHaveBeenCalledWith('acc-1', {
        type: 'TRIAL',
        source: 'TRIAL',
        note: 'free trial',
        amount: PRICING.free.aiEditVideos * heavy,
        expiresAt: null,
        grantKey: 'trial:acc-1',
      });
      expect(PRICING.free.aiEditVideos * heavy).toBe(3000);
    });

    it('grants once to an account: a second phone of the same account gets nothing more', async () => {
      await service.linkDevice('phone-1', 'acc-1');
      await service.linkDevice('phone-2', 'acc-1');

      expect(granted.size).toBe(1);
      // the second phone was not marked: it can still bring a new account its trial
      expect(marked.has('phone-2')).toBe(false);
    });

    it('grants once to a phone: a new account on the same phone gets nothing', async () => {
      await service.linkDevice('phone-1', 'acc-1');
      await service.linkDevice('phone-1', 'acc-2');
      await service.linkDevice('phone-1', 'acc-1');

      expect([...granted]).toEqual(['trial:acc-1']);
    });

    it('a new phone brings a new account its trial', async () => {
      await service.linkDevice('phone-1', 'acc-1');
      await service.linkDevice('phone-2', 'acc-2');

      expect([...granted].sort()).toEqual(['trial:acc-1', 'trial:acc-2']);
    });

    it('gives the phone its mark back when the grant fails, so the next sign-in tries again', async () => {
      grants.grantUntil.mockRejectedValueOnce(new Error('down'));

      await expect(service.linkDevice('phone-1', 'acc-1')).rejects.toThrow('down');
      expect(marked.has('phone-1')).toBe(false);

      await service.linkDevice('phone-1', 'acc-1');
      expect(granted.has('trial:acc-1')).toBe(true);
    });

    it('still grants the trial AI edits when the free plan ledger fails to tie the phone to the account', async () => {
      const attachDevice = jest.fn().mockRejectedValue(new Error('ledger down'));
      const broken = new FreeAllowanceService(
        repo,
        accounts as any,
        grants as any,
        new PricingService({} as any),
        entitlements as any,
        { attachDevice } as any
      );

      await expect(broken.linkDevice('phone-1', 'acc-1')).resolves.toBeUndefined();

      expect(attachDevice).toHaveBeenCalledWith('phone-1', 'acc-1');
      expect(granted.has('trial:acc-1')).toBe(true);
    });

    it('links a user through the account they own, and leaves a user without an account alone', async () => {
      await service.linkUserDevice('phone-1', 'u1');
      expect(repo.upsertDevice).toHaveBeenCalledWith('phone-1', 'acc-u1');

      accounts.getAccountByOwner.mockResolvedValueOnce(null);
      repo.upsertDevice.mockClear();
      await service.linkUserDevice('phone-2', 'u2');
      expect(repo.upsertDevice).not.toHaveBeenCalled();
    });
  });

  describe('toolCounts (C7)', () => {
    it('answers every free tool with used and the limit from the pricing file', async () => {
      repo.usedByTool.mockResolvedValue(new Map([['pen', 1]]));

      const { tools } = await service.toolCounts('phone-1');

      expect(Object.keys(tools)).toEqual([...PRICING.free.tools]);
      expect(tools.pen).toEqual({ used: 1, limit: PRICING.free.toolRecordings });
      expect(tools.board).toEqual({ used: 0, limit: PRICING.free.toolRecordings });
      // an anonymous caller counts the phone alone
      expect(repo.usedByTool).toHaveBeenCalledWith('phone-1', null, ['brand_canvas']);
    });

    it('caps what was used at the limit', async () => {
      repo.usedByTool.mockResolvedValue(new Map([['pen', 5]]));

      expect((await service.toolCounts('phone-1')).tools.pen.used).toBe(
        PRICING.free.toolRecordings
      );
    });

    it('counts the account and its phones for a signed-in user', async () => {
      await service.toolCounts('phone-1', 'u1');

      expect(repo.usedByTool).toHaveBeenCalledWith('phone-1', 'acc-u1', ['brand_canvas']);
    });

    it('answers limit null for a tool the plan or a valid bought video grants (R22)', async () => {
      entitlements.planFor.mockResolvedValue('PLAN_1');
      entitlements.featuresFor.mockResolvedValue(['pen', 'board']);
      repo.usedByTool.mockResolvedValue(new Map([['pen', 7]]));

      const { tools } = await service.toolCounts('phone-1', 'u1');

      expect(tools.pen).toEqual({ used: 7, limit: null });
      expect(tools.board.limit).toBeNull();
      expect(tools.bg_replace.limit).toBe(PRICING.free.toolRecordings);
      expect(entitlements.featuresFor).toHaveBeenCalledWith('u1', null, 'PLAN_1');
    });
  });

  describe('use and release', () => {
    it('records each tool of the recording once and answers the counts', async () => {
      await service.use('phone-1', '09-23-55-AM-2026-12-06-Face', ['pen', 'board', 'pen']);

      expect(repo.record).toHaveBeenCalledWith(
        'phone-1',
        null,
        '09-23-55-AM-2026-12-06-Face',
        ['pen', 'board']
      );
      expect(repo.usedByTool).toHaveBeenCalled();
    });

    it('stamps the account on the use of a signed-in user', async () => {
      await service.use('phone-1', 'rec', ['pen'], 'u1');

      expect(repo.record).toHaveBeenCalledWith('phone-1', 'acc-u1', 'rec', ['pen']);
    });

    it('does not record a tool the caller has without limit', async () => {
      entitlements.featuresFor.mockResolvedValue(['pen']);

      await service.use('phone-1', 'rec', ['pen', 'board'], 'u1');

      expect(repo.record).toHaveBeenCalledWith('phone-1', 'acc-u1', 'rec', ['board']);

      repo.record.mockClear();
      await service.use('phone-1', 'rec', ['pen'], 'u1');
      expect(repo.record).not.toHaveBeenCalled();
    });

    it('release gives the recording back and answers the counts', async () => {
      const counts = await service.release('phone-1', 'rec');

      expect(repo.release).toHaveBeenCalledWith('phone-1', 'rec');
      expect(Object.keys(counts.tools)).toEqual([...PRICING.free.tools]);
    });
  });
});

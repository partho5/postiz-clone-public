// Free video plans (TSF-02): the one system workspace of the free guest sessions: made on first use with the fixed id, never
// twice, never with a member, and handed to the session service as an admin's workspace.
import { Role } from '@prisma/client';
import {
  GUEST_PLAN_ORGANIZATION_NAME,
  GuestPlanOrganizationService,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/guest.plan.organization.service';
import { GUEST_PLAN_ORGANIZATION_ID } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

jest.mock('@gitroom/nestjs-libraries/database/prisma/prisma.service', () => ({ PrismaRepository: class {} }));
jest.mock('@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service', () => ({}));

const build = (existing: any = null) => {
  const row = { id: GUEST_PLAN_ORGANIZATION_ID, name: GUEST_PLAN_ORGANIZATION_NAME, locale: null, timezone: 'UTC' };
  const model = {
    findUnique: jest.fn().mockResolvedValue(existing),
    create: jest.fn().mockResolvedValue(row),
  };
  const service = new GuestPlanOrganizationService({ model: { organization: model } } as any);
  return { service, model, row };
};

describe('GuestPlanOrganizationService', () => {
  it('makes the workspace with the fixed id, a neutral name and no member or account, the first time', async () => {
    const { service, model } = build();

    const org = await service.get();

    expect(model.create).toHaveBeenCalledTimes(1);
    const data = model.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ id: GUEST_PLAN_ORGANIZATION_ID, name: 'My business', timezone: 'UTC' });
    expect(data).not.toHaveProperty('users');
    expect(data).not.toHaveProperty('accountId');
    expect(org.id).toBe(GUEST_PLAN_ORGANIZATION_ID);
    expect(org.users).toEqual([{ role: Role.ADMIN }]);
  });

  it('uses the workspace that exists and keeps it for later calls', async () => {
    const { service, model, row } = build({ id: GUEST_PLAN_ORGANIZATION_ID, name: 'My business' });

    await service.get();
    await service.get();

    expect(model.create).not.toHaveBeenCalled();
    expect(model.findUnique).toHaveBeenCalledTimes(1);
    expect(row).toBeDefined();
  });

  it('takes the row another start made at the same moment', async () => {
    const { service, model } = build();
    model.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: GUEST_PLAN_ORGANIZATION_ID, name: 'My business' });
    model.create.mockRejectedValueOnce(new Error('Unique constraint failed'));

    const org = await service.get();

    expect(org.id).toBe(GUEST_PLAN_ORGANIZATION_ID);
  });

  it('throws when the workspace cannot be made and does not exist, and tries again on the next call', async () => {
    const { service, model } = build();
    model.create.mockRejectedValueOnce(new Error('database down'));

    await expect(service.get()).rejects.toThrow('database down');
    await expect(service.get()).resolves.toMatchObject({ id: GUEST_PLAN_ORGANIZATION_ID });
  });
});

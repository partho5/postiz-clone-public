// Paid features (api.entitlements): reads the plan of an account. It never writes.
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

@Injectable()
export class EntitlementsRepository {
  // Receives the Prisma repositories for `account`, `organization` and `creditBucket`.
  constructor(
    private readonly _account: PrismaRepository<'account'>,
    private readonly _organization: PrismaRepository<'organization'>,
    private readonly _creditBucket: PrismaRepository<'creditBucket'>
  ) {}

  // The plan of the account this user owns; null when they have none yet.
  async ownPlan(userId: string) {
    const account = await this._account.model.account.findUnique({
      where: { ownerId: userId },
      select: { planKey: true },
    });
    return account?.planKey ?? null;
  }

  // The plan of the account that owns this workspace; null when the workspace is unknown or has no
  // account yet.
  async workspacePlan(organizationId: string) {
    const organization = await this._organization.model.organization.findUnique({
      where: { id: organizationId },
      select: { account: { select: { planKey: true } } },
    });
    return organization?.account?.planKey ?? null;
  }

  // Whether the user's own account or the account that owns the workspace holds a bought single video that is
  // still valid (R22): a SINGLE bucket with videos left that has not expired.
  async hasValidSingle(
    userId: string | null,
    organizationId: string | null,
    now = new Date()
  ) {
    const owners = [
      ...(userId ? [{ account: { ownerId: userId } }] : []),
      ...(organizationId
        ? [{ account: { organizations: { some: { id: organizationId } } } }]
        : []),
    ];
    if (!owners.length) {
      return false;
    }
    const count = await this._creditBucket.model.creditBucket.count({
      where: {
        type: 'SINGLE',
        remaining: { gt: 0 },
        expiresAt: { gt: now },
        OR: owners,
      },
    });
    return count > 0;
  }
}

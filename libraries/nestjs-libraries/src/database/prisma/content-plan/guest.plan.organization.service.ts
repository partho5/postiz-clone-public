// Free video plans (set TSF): the one system workspace that holds the planning sessions of phones that are not signed in.
// It is made the first time it is needed, with a fixed id. It has no member, no account and no channel, so it appears in no
// user's list of workspaces and no page of a real workspace, and its AI calls book no credits (`ContentPlanService.charge`).
// Its name is what the planning prompts call the brand: a neutral "My business" (a guest has no brand).
import { Injectable } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { PlanOrganization } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { GUEST_PLAN_ORGANIZATION_ID } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The name the planning prompts see for a guest's brand.
export const GUEST_PLAN_ORGANIZATION_NAME = 'My business';

@Injectable()
export class GuestPlanOrganizationService {
  private _org: PlanOrganization | null = null;

  // Receives the Prisma repository of the workspaces.
  constructor(private _organization: PrismaRepository<'organization'>) {}

  // The guest workspace as the session service takes it (the caller acts as its admin); made on first use.
  async get(): Promise<PlanOrganization> {
    if (!this._org) {
      const row = await this.ensure();
      this._org = { ...row, users: [{ role: Role.ADMIN }] };
    }
    return this._org;
  }

  // Finds the workspace or makes it; two starts that make it at the same time both end with the one row.
  private async ensure() {
    const model = this._organization.model.organization;
    const found = await model.findUnique({ where: { id: GUEST_PLAN_ORGANIZATION_ID } });
    if (found) {
      return found;
    }
    try {
      return await model.create({
        data: {
          id: GUEST_PLAN_ORGANIZATION_ID,
          name: GUEST_PLAN_ORGANIZATION_NAME,
          description: 'System workspace of the free guest video plans. Has no member and no account.',
          timezone: 'UTC',
        },
      });
    } catch (err) {
      const raced = await model.findUnique({ where: { id: GUEST_PLAN_ORGANIZATION_ID } });
      if (raced) {
        return raced;
      }
      throw err;
    }
  }
}

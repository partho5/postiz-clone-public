import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SchedulePlan } from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';

// Schedule Plan: where a workspace's weekly posting rhythm is stored, and which of its times are already taken.
@Injectable()
export class SchedulePlanRepository {
  constructor(
    private _organization: PrismaRepository<'organization'>,
    private _post: PrismaRepository<'post'>
  ) {}

  // The workspace's stored plan and the time zone its times are in.
  planOf(orgId: string) {
    return this._organization.model.organization.findUnique({
      where: { id: orgId },
      select: { schedulePlan: true, timezone: true },
    });
  }

  // Stores the plan; null clears it.
  save(orgId: string, plan: SchedulePlan | null) {
    return this._organization.model.organization.update({
      where: { id: orgId },
      data: {
        schedulePlan: plan ? (plan as unknown as Prisma.InputJsonObject) : Prisma.DbNull,
      },
      select: { id: true },
    });
  }

  // The posts of the workspace that publish at one of these times (a time with a post is taken).
  takenAt(orgId: string, dates: Date[]) {
    return this._post.model.post.findMany({
      where: {
        deletedAt: null,
        organizationId: orgId,
        publishDate: { in: dates },
      },
      select: { publishDate: true },
    });
  }
}

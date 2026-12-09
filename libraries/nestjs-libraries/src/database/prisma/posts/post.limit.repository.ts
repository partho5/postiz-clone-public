import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// What the daily post limit (R26) and the publishing of paid AI edits (R27) read from the database.
@Injectable()
export class PostLimitRepository {
  constructor(
    private _post: PrismaRepository<'post'>,
    private _organization: PrismaRepository<'organization'>,
    private _edit: PrismaRepository<'aiVideoEdit'>
  ) {}

  // The time zone a workspace's days are read in; null reads as UTC.
  async timezone(orgId: string) {
    const org = await this._organization.model.organization.findUnique({
      where: { id: orgId },
      select: { timezone: true },
    });
    return org?.timezone ?? null;
  }

  // The rows of these groups (first posts only): the batch they were written in, the AI edit they publish and
  // where they came from.
  rowsOfGroups(orgId: string, groups: string[]) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        group: { in: groups },
        deletedAt: null,
        parentPostId: null,
      },
      select: { group: true, batchId: true, aiEditId: true, source: true },
    });
  }

  // The posts of an account that use up a day, publishing between two instants, across all its workspaces: not
  // drafts, not missed-slot posts, not posts of a paid AI edit.
  countedBetween(accountId: string, from: Date, to: Date) {
    return this._post.model.post.findMany({
      where: {
        organization: { accountId },
        deletedAt: null,
        parentPostId: null,
        state: { not: 'DRAFT' },
        aiEditId: null,
        OR: [{ source: null }, { source: { not: 'missed_slot' } }],
        publishDate: { gte: from, lt: to },
      },
      select: { publishDate: true, batchId: true, group: true },
    });
  }

  // A finished AI edit of one of the account's workspaces; null when there is none.
  editOf(accountId: string, id: string) {
    return this._edit.model.aiVideoEdit.findFirst({
      where: {
        id,
        status: 'READY',
        deletedAt: null,
        organization: { accountId },
      },
      select: { id: true, organizationId: true, creditKey: true },
    });
  }

  // The channels among these that already carry a post of the AI edit, leaving out the groups being saved.
  async channelsWithEdit(aiEditId: string, integrationIds: string[], exceptGroups: string[]) {
    const rows = await this._post.model.post.findMany({
      where: {
        aiEditId,
        integrationId: { in: integrationIds },
        group: { notIn: exceptGroups },
        deletedAt: null,
        parentPostId: null,
        state: { notIn: ['DRAFT', 'ERROR'] },
      },
      select: { integrationId: true },
    });
    return rows.map((row) => row.integrationId);
  }
}

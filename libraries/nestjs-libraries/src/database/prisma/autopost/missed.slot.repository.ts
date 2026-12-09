import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';

@Injectable()
export class MissedSlotRepository {
  constructor(
    private _organization: PrismaRepository<'organization'>,
    private _integration: PrismaRepository<'integration'>,
    private _post: PrismaRepository<'post'>,
    private _missedSlot: PrismaRepository<'missedSlot'>
  ) {}

  // The brands whose switch is on and that have published something, a page at a time (by id, after `afterId`).
  brandsAfter(afterId: string | null, take: number) {
    return this._organization.model.organization.findMany({
      where: {
        deletedAt: null,
        missedSlotOn: true,
        accountId: { not: null },
        post: { some: { state: 'PUBLISHED', deletedAt: null } },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take,
      select: { id: true, timezone: true },
    });
  }

  // The channels a brand can post to now, with their posting times.
  channelsOf(orgId: string) {
    return this._integration.model.integration.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        disabled: false,
        inBetweenSteps: false,
        refreshNeeded: false,
      },
      select: {
        id: true,
        providerIdentifier: true,
        postingTimes: true,
      },
    });
  }

  // How many posts of the brand are scheduled or published for a slot: the slot has its post.
  postsInSlot(orgId: string, from: Date, to: Date) {
    return this._post.model.post.count({
      where: {
        organizationId: orgId,
        deletedAt: null,
        parentPostId: null,
        state: { in: ['QUEUE', 'PUBLISHED'] },
        publishDate: { gte: from, lt: to },
      },
    });
  }

  // The brand's newest published posts written by the owner (a missed-slot post is not one), newest first.
  recentPublished(orgId: string, take: number) {
    return this._post.model.post.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
        OR: [{ source: null }, { source: { not: 'missed_slot' } }],
      },
      orderBy: { publishDate: 'desc' },
      take,
      select: { content: true, group: true, batchId: true },
    });
  }

  // The channels the rows of one post (a batch, or a group for a row written before batches) went to.
  channelIdsOfPost(orgId: string, post: { group: string; batchId: string | null }) {
    return this._post.model.post
      .findMany({
        where: {
          organizationId: orgId,
          deletedAt: null,
          parentPostId: null,
          ...(post.batchId ? { batchId: post.batchId } : { group: post.group }),
        },
        select: { integrationId: true },
        distinct: ['integrationId'],
      })
      .then((rows) => rows.map((row) => row.integrationId));
  }

  // Only the attempt that writes the row may write the slot's post (the pair is unique).
  async claim(orgId: string, slotAt: Date) {
    const { count } = await this._missedSlot.model.missedSlot.createMany({
      data: { organizationId: orgId, slotAt },
      skipDuplicates: true,
    });
    return count === 1;
  }

  // Gives a slot back when nothing was written for it, so the next tick may try again.
  release(orgId: string, slotAt: Date) {
    return this._missedSlot.model.missedSlot.deleteMany({
      where: { organizationId: orgId, slotAt },
    });
  }

  // The brand's switch (the settings toggle).
  getSwitch(orgId: string) {
    return this._organization.model.organization.findUnique({
      where: { id: orgId },
      select: { missedSlotOn: true },
    });
  }

  setSwitch(orgId: string, missedSlotOn: boolean) {
    return this._organization.model.organization.update({
      where: { id: orgId },
      data: { missedSlotOn },
      select: { missedSlotOn: true },
    });
  }
}

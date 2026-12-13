import { Prisma } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// AI cost ledger (TCL-01): the rows of `AiCost`. Writes are inserts only (calls made at the same time never lose a row);
// the reads are the totals the super admin's AI costs page shows, all with Prisma groupBy / aggregate.
@Injectable()
export class AiCostRepository {
  constructor(private _aiCost: PrismaRepository<'aiCost'>) {}

  createMany(rows: Prisma.AiCostCreateManyInput[]) {
    return this._aiCost.model.aiCost.createMany({ data: rows });
  }

  totals(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.aggregate({
      where,
      _sum: { costMicroUsd: true, inputTokens: true, outputTokens: true },
      _count: { _all: true },
    });
  }

  countWhere(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.count({ where });
  }

  byStepAndModel(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['area', 'step', 'model'],
      where,
      _sum: { costMicroUsd: true, inputTokens: true, outputTokens: true },
      _count: { _all: true },
    });
  }

  byArea(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['area'],
      where,
      _sum: { costMicroUsd: true, inputTokens: true, outputTokens: true },
      _count: { _all: true },
    });
  }

  byCaption(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['captionId', 'area'],
      where: { ...where, captionId: { not: null } },
      _sum: { costMicroUsd: true },
      _count: { _all: true },
      _min: { createdAt: true },
    });
  }

  byEditWithoutCaption(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['editId', 'area'],
      where: { ...where, editId: { not: null }, captionId: null },
      _sum: { costMicroUsd: true },
      _count: { _all: true },
      _min: { createdAt: true },
    });
  }

  byUser(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['userId', 'organizationId'],
      where,
      _sum: { costMicroUsd: true },
      _count: { _all: true },
    });
  }

  // The rows that are part of a video and the rows that are not, per user (for the users table).
  byUserNotTiedToVideo(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['userId', 'organizationId'],
      where: { ...where, editId: null, captionId: null },
      _sum: { costMicroUsd: true },
    });
  }

  // The video keys (caption id, else edit id) of every row of a user or account, for the count of videos per user.
  videoKeysByUser(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['userId', 'organizationId', 'captionId', 'editId'],
      where: { ...where, OR: [{ captionId: { not: null } }, { editId: { not: null } }] },
    });
  }

  // The rows of one video: its caption job and its edit together.
  videoRows(ids: { captionId?: string; editIds: string[] }) {
    const or: Prisma.AiCostWhereInput[] = [];
    if (ids.captionId) {
      or.push({ captionId: ids.captionId });
    }
    if (ids.editIds.length) {
      or.push({ editId: { in: ids.editIds } });
    }
    if (!or.length) {
      return Promise.resolve([]);
    }
    return this._aiCost.model.aiCost.groupBy({
      by: ['area', 'step', 'model'],
      where: { OR: or },
      _sum: { costMicroUsd: true, inputTokens: true, outputTokens: true },
      _count: { _all: true },
    });
  }
}

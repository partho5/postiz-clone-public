import { Prisma } from '@prisma/client';
import { Injectable } from '@nestjs/common';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// AI cost ledger: the rows of `AiCost`. Writes are inserts only (calls made at the same time never lose a row). The reads
// serve the super admin's AI costs page, which shows one row per AI job: an edit run (`AiVideoEdit`) or a caption job
// (`AiCaption`). A job's cost is the sum of its own rows, never a total of a date range. All with Prisma, no raw SQL.

// The sums of a group of rows. Rows are grouped by model and by `priced` too, so a row written before its model had a
// price can be priced again when it is read (see ai.cost.report.service.ts).
const SUMS = {
  _sum: {
    costMicroUsd: true,
    inputTokens: true,
    outputTokens: true,
    cachedTokens: true,
    audioSeconds: true,
  },
  _count: { _all: true },
} as const;

// How many ids one `in` list holds.
export const ID_CHUNK = 1000;

export const chunks = <T>(list: T[], size = ID_CHUNK) => {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
};

// The fields of an edit run the page shows.
const RUN_FIELDS = {
  id: true,
  organizationId: true,
  userId: true,
  aiCaptionId: true,
  status: true,
  createdAt: true,
  deletedAt: true,
  log: true,
} as const;

// The fields of a caption job the page shows.
const CAPTION_FIELDS = {
  id: true,
  organizationId: true,
  userId: true,
  status: true,
  createdAt: true,
  deletedAt: true,
} as const;

const NEWEST = [{ createdAt: 'desc' as const }, { id: 'desc' as const }];

@Injectable()
export class AiCostRepository {
  constructor(
    private _aiCost: PrismaRepository<'aiCost'>,
    private _user: PrismaRepository<'user'>,
    private _organization: PrismaRepository<'organization'>,
    private _aiVideoEdit: PrismaRepository<'aiVideoEdit'>,
    private _aiCaption: PrismaRepository<'aiCaption'>
  ) {}

  createMany(rows: Prisma.AiCostCreateManyInput[]) {
    return this._aiCost.model.aiCost.createMany({ data: rows });
  }

  // ---- edit runs and caption jobs ----

  // The id and status of every run that matches (for the header cards). A run that was deleted later is kept: its
  // money was spent.
  runIds(where: Prisma.AiVideoEditWhereInput) {
    return this._aiVideoEdit.model.aiVideoEdit.findMany({ where, select: { id: true, status: true } });
  }

  captionIds(where: Prisma.AiCaptionWhereInput) {
    return this._aiCaption.model.aiCaption.findMany({ where, select: { id: true, status: true } });
  }

  // One page of runs, newest first. `cursor` is the id of the last run of the page before.
  runsPage(where: Prisma.AiVideoEditWhereInput, take: number, cursor?: string) {
    return this._aiVideoEdit.model.aiVideoEdit.findMany({
      where,
      orderBy: NEWEST,
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: RUN_FIELDS,
    });
  }

  captionsPage(where: Prisma.AiCaptionWhereInput, take: number, cursor?: string) {
    return this._aiCaption.model.aiCaption.findMany({
      where,
      orderBy: NEWEST,
      take,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: CAPTION_FIELDS,
    });
  }

  async runsByIds(ids: string[]) {
    const out = [];
    for (const part of chunks(ids)) {
      out.push(
        ...(await this._aiVideoEdit.model.aiVideoEdit.findMany({ where: { id: { in: part } }, select: RUN_FIELDS }))
      );
    }
    return out;
  }

  async captionsByIds(ids: string[]) {
    const out = [];
    for (const part of chunks(ids)) {
      out.push(
        ...(await this._aiCaption.model.aiCaption.findMany({ where: { id: { in: part } }, select: CAPTION_FIELDS }))
      );
    }
    return out;
  }

  // Every run made from this caption job (retries, set aside and deleted runs too), newest first.
  runsOfCaption(captionId: string) {
    return this._aiVideoEdit.model.aiVideoEdit.findMany({
      where: { aiCaptionId: captionId },
      orderBy: NEWEST,
      select: RUN_FIELDS,
    });
  }

  run(id: string) {
    return this._aiVideoEdit.model.aiVideoEdit.findUnique({ where: { id }, select: RUN_FIELDS });
  }

  caption(id: string) {
    return this._aiCaption.model.aiCaption.findUnique({ where: { id }, select: CAPTION_FIELDS });
  }

  countRuns(where: Prisma.AiVideoEditWhereInput) {
    return this._aiVideoEdit.model.aiVideoEdit.count({ where });
  }

  countCaptions(where: Prisma.AiCaptionWhereInput) {
    return this._aiCaption.model.aiCaption.count({ where });
  }

  // The number of runs of each user that match (for the users table).
  runsPerUser(where: Prisma.AiVideoEditWhereInput) {
    return this._aiVideoEdit.model.aiVideoEdit.groupBy({
      by: ['userId'],
      where: { ...where, userId: { not: null } },
      _count: { _all: true },
    });
  }

  // ---- cost rows ----

  // The cost of each run (all its rows, of any date), by model and priced.
  async costOfRuns(editIds: string[]) {
    const out = [];
    for (const part of chunks(editIds)) {
      out.push(
        ...(await this._aiCost.model.aiCost.groupBy({
          by: ['editId', 'model', 'priced'],
          where: { editId: { in: part } },
          ...SUMS,
        }))
      );
    }
    return out;
  }

  // The cost of each caption job: its rows that belong to no run (the transcript and the post text), by model and priced.
  async costOfCaptions(captionIds: string[]) {
    const out = [];
    for (const part of chunks(captionIds)) {
      out.push(
        ...(await this._aiCost.model.aiCost.groupBy({
          by: ['captionId', 'model', 'priced'],
          where: { captionId: { in: part }, editId: null },
          ...SUMS,
        }))
      );
    }
    return out;
  }

  // The steps of these runs: one group per run, area, step, model and priced.
  stepsOfRuns(editIds: string[]) {
    return editIds.length
      ? this._aiCost.model.aiCost.groupBy({
          by: ['editId', 'area', 'step', 'model', 'priced'],
          where: { editId: { in: editIds } },
          ...SUMS,
        })
      : Promise.resolve([]);
  }

  // The steps of one caption job (its rows that belong to no run).
  stepsOfCaption(captionId: string) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['area', 'step', 'model', 'priced'],
      where: { captionId, editId: null },
      ...SUMS,
    });
  }

  // Runs ordered by their cost as written, highest first. `skip` and `take` count runs.
  runsByCost(where: Prisma.AiCostWhereInput, skip: number, take: number) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['editId'],
      where: { ...where, editId: { not: null } },
      _sum: { costMicroUsd: true },
      orderBy: [{ _sum: { costMicroUsd: 'desc' } }, { editId: 'desc' }],
      skip,
      take,
    });
  }

  captionsByCost(where: Prisma.AiCostWhereInput, skip: number, take: number) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['captionId'],
      where: { ...where, captionId: { not: null }, editId: null },
      _sum: { costMicroUsd: true },
      orderBy: [{ _sum: { costMicroUsd: 'desc' } }, { captionId: 'desc' }],
      skip,
      take,
    });
  }

  // The rows of the dates by area, model and priced (the total and the money not tied to a video).
  byArea(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({ by: ['area', 'model', 'priced'], where, ...SUMS });
  }

  // The rows of the dates that belong to a run or a caption job, by run or job (to find the jobs that are gone).
  jobsOfRows(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({
      by: ['editId', 'captionId', 'model', 'priced'],
      where: { ...where, OR: [{ editId: { not: null } }, { captionId: { not: null } }] },
      ...SUMS,
    });
  }

  // The rows of the dates by user, account, model and priced (the users table).
  byUser(where: Prisma.AiCostWhereInput) {
    return this._aiCost.model.aiCost.groupBy({ by: ['userId', 'organizationId', 'model', 'priced'], where, ...SUMS });
  }

  // ---- names ----

  // The names of these users (a user deleted since is simply missing).
  users(ids: string[]) {
    return ids.length
      ? this._user.model.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })
      : Promise.resolve([]);
  }

  organizations(ids: string[]) {
    return ids.length
      ? this._organization.model.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : Promise.resolve([]);
  }
}

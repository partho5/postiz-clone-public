import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AiCostRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.repository';
import { costOfCall } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.service';

// What the super admin's AI costs page shows. Money is in millionths of a dollar (the page formats it).
//
// The page is about jobs, not date totals. An edit run is one `AiVideoEdit` row: a failed edit that the user starts
// again is a new run with a new id, so a video edited twice is two runs, each with its own cost. A caption job is one
// `AiCaption` row (the transcript and the post text). A job's cost is the sum of every ledger row of that job, of any
// date. The rows of a run carry the caption id too, so a caption job's own cost is its rows that have no run.
//
// A row written while its model had no price has `priced: false` and cost 0. Such rows are priced again here, from the
// price list as it is now, and the stored rows are never changed. A row whose model still has no price is counted as
// "unpriced calls", so the page can say the number is incomplete.

export interface AiCostsFilter {
  from?: Date;
  to?: Date;
  userId?: string;
  organizationId?: string;
}

export type AiCostKind = 'runs' | 'captions';
export type AiCostStatus = 'all' | 'finished' | 'failed';
export type AiCostSort = 'newest' | 'cost';

export interface AiCostsPageQuery extends AiCostsFilter {
  kind?: AiCostKind;
  status?: AiCostStatus;
  sort?: AiCostSort;
  cursor?: string;
}

// The areas whose rows belong to a video.
export const VIDEO_AREAS = ['video_edit', 'captions'];
export const PAGE_SIZE = 50;
const TOP_USERS = 20;

// The statuses of a finished job and of a failed one; any other status is still running.
const FINISHED = ['READY', 'NO_SPEECH'];
const FAILED = ['FAILED'];

// One group of `groupBy` on the ledger: the sums of its rows, its model and whether its rows were priced when written.
export interface CostGroup {
  model: string;
  priced: boolean;
  _count: { _all: number };
  _sum: {
    costMicroUsd: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cachedTokens: number | null;
    audioSeconds: number | null;
  };
}

export interface CostSum {
  costMicroUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
  // calls whose model has no price even now (they count as $0)
  unpricedCalls: number;
}

const n = (value?: number | null) => value ?? 0;

export const emptySum = (): CostSum => ({
  costMicroUsd: 0,
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  audioSeconds: 0,
  unpricedCalls: 0,
});

// The cost of one group. A priced group keeps the cost it was written with; an unpriced one is priced now from its
// summed tokens or seconds (a price is per token or per second, so the price of a sum is the sum of the prices).
export const costOfGroup = (group: CostGroup): CostSum => {
  const base = {
    calls: group._count._all,
    inputTokens: n(group._sum.inputTokens),
    outputTokens: n(group._sum.outputTokens),
    audioSeconds: n(group._sum.audioSeconds),
  };
  if (group.priced) {
    return { ...base, costMicroUsd: n(group._sum.costMicroUsd), unpricedCalls: 0 };
  }
  const now = costOfCall({
    model: group.model,
    input_tokens: base.inputTokens,
    output_tokens: base.outputTokens,
    cached_tokens: n(group._sum.cachedTokens),
    audio_seconds: base.audioSeconds,
    estimated: false,
    latency_ms: 0,
    ok: true,
  });
  return now.priced
    ? { ...base, costMicroUsd: now.costMicroUsd, unpricedCalls: 0 }
    : { ...base, costMicroUsd: 0, unpricedCalls: base.calls };
};

export const addSum = (a: CostSum, b: CostSum): CostSum => ({
  costMicroUsd: a.costMicroUsd + b.costMicroUsd,
  calls: a.calls + b.calls,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  audioSeconds: a.audioSeconds + b.audioSeconds,
  unpricedCalls: a.unpricedCalls + b.unpricedCalls,
});

// The cost of each key (a run id, a caption id, a user) of the groups.
export const sumsBy = <G extends CostGroup>(groups: G[], key: (group: G) => string | null) => {
  const out = new Map<string, CostSum>();
  for (const group of groups) {
    const k = key(group);
    if (k === null) {
      continue;
    }
    out.set(k, addSum(out.get(k) ?? emptySum(), costOfGroup(group)));
  }
  return out;
};

// The average, the median and the highest of the amounts (0 for none).
export const spread = (amounts: number[]) => {
  if (!amounts.length) {
    return { averageMicroUsd: 0, medianMicroUsd: 0, highestMicroUsd: 0 };
  }
  const sorted = [...amounts].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    averageMicroUsd: Math.round(sorted.reduce((s, a) => s + a, 0) / sorted.length),
    medianMicroUsd: Math.round(median),
    highestMicroUsd: sorted[sorted.length - 1],
  };
};

// The step a run failed at, from its log (`log.failure.step`), else null.
export const failedStepOf = (log: unknown): string | null => {
  const failure = (log as { failure?: { step?: unknown } } | null)?.failure;
  return typeof failure?.step === 'string' ? failure.step : null;
};

// The steps of a job: one line per area, step and model, highest cost first.
export interface AiCostStepLine extends CostSum {
  area: string;
  step: string;
  model: string;
}

export const stepLines = (
  groups: (CostGroup & { area: string; step: string })[]
): AiCostStepLine[] => {
  const lines = new Map<string, AiCostStepLine>();
  for (const group of groups) {
    const key = `${group.area}|${group.step}|${group.model}`;
    const line = lines.get(key) ?? { area: group.area, step: group.step, model: group.model, ...emptySum() };
    lines.set(key, { ...line, ...addSum(line, costOfGroup(group)) });
  }
  return [...lines.values()].sort((a, b) => b.costMicroUsd - a.costMicroUsd);
};

// One row of the jobs table (a run or a caption job).
export interface AiCostJobRow extends CostSum {
  id: string;
  kind: 'run' | 'caption';
  // what the video panel opens: the caption job of a run (all its runs), else the run itself
  videoId: string;
  captionId: string | null;
  createdAt: Date | null;
  status: string;
  failedStep: string | null;
  // the job was deleted (by the user, or with its account: then the job row itself is gone)
  deleted: boolean;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  organizationId: string | null;
  organizationName: string | null;
}

type RunRecord = {
  id: string;
  organizationId: string;
  userId: string | null;
  aiCaptionId: string | null;
  status: string;
  createdAt: Date;
  deletedAt: Date | null;
  log: Prisma.JsonValue | null;
};

type CaptionRecord = {
  id: string;
  organizationId: string;
  userId: string | null;
  status: string;
  createdAt: Date;
  deletedAt: Date | null;
};

@Injectable()
export class AiCostReportService {
  constructor(private _repository: AiCostRepository) {}

  // The ledger rows of the dates and the user or account.
  private rowsWhere(filter: AiCostsFilter): Prisma.AiCostWhereInput {
    return {
      ...(filter.from || filter.to
        ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } }
        : {}),
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.organizationId ? { organizationId: filter.organizationId } : {}),
    };
  }

  // The jobs started in the dates, of the user or account. A job belongs to the date it was started.
  private jobsWhere(filter: AiCostsFilter, status: AiCostStatus = 'all') {
    return {
      ...(this.rowsWhere(filter) as Prisma.AiVideoEditWhereInput & Prisma.AiCaptionWhereInput),
      ...(status === 'finished' ? { status: { in: FINISHED } } : {}),
      ...(status === 'failed' ? { status: { in: FAILED } } : {}),
    };
  }

  // The header cards, the users table and the money not tied to a video, for the dates.
  async summary(filter: AiCostsFilter) {
    const rowsWhere = this.rowsWhere(filter);
    const jobsWhere = this.jobsWhere(filter);
    const [runs, captions, areas, jobs, users, runsPerUser] = await Promise.all([
      this._repository.runIds(jobsWhere),
      this._repository.captionIds(jobsWhere),
      this._repository.byArea(rowsWhere),
      this._repository.jobsOfRows(rowsWhere),
      this._repository.byUser(rowsWhere),
      this._repository.runsPerUser(jobsWhere),
    ]);
    const [runGroups, captionGroups] = await Promise.all([
      this._repository.costOfRuns(runs.map((r) => r.id)),
      this._repository.costOfCaptions(captions.map((c) => c.id)),
    ]);
    const runCost = sumsBy(runGroups, (g) => g.editId);
    const captionCost = sumsBy(captionGroups, (g) => g.captionId);
    const costOf = (map: Map<string, CostSum>, id: string) => map.get(id)?.costMicroUsd ?? 0;

    const finishedRuns = runs.filter((r) => FINISHED.includes(r.status));
    const failedRuns = runs.filter((r) => FAILED.includes(r.status));
    const finishedCaptions = captions.filter((c) => FINISHED.includes(c.status));

    // the money of jobs that no longer exist (deleted with their account)
    const editIds = [...new Set(jobs.filter((j) => j.editId).map((j) => j.editId!))];
    const captionIds = [...new Set(jobs.filter((j) => !j.editId && j.captionId).map((j) => j.captionId!))];
    const [liveRuns, liveCaptions] = await Promise.all([
      this._repository.runsByIds(editIds),
      this._repository.captionsByIds(captionIds),
    ]);
    const live = new Set([...liveRuns.map((r) => r.id), ...liveCaptions.map((c) => c.id)]);
    const gone = jobs.filter((j) => !live.has((j.editId ?? j.captionId)!));
    const goneSum = gone.reduce((s, g) => addSum(s, costOfGroup(g)), emptySum());

    const areaSums = sumsBy(areas, (g) => g.area);
    const total = [...areaSums.values()].reduce(addSum, emptySum());
    const unpricedMap = new Map<string, { area: string; model: string; calls: number }>();
    for (const group of areas) {
      const cost = costOfGroup(group);
      if (cost.unpricedCalls > 0) {
        const key = `${group.area}|${group.model}`;
        const existing = unpricedMap.get(key) ?? { area: group.area, model: group.model, calls: 0 };
        existing.calls += cost.unpricedCalls;
        unpricedMap.set(key, existing);
      }
    }
    const unpricedModels = [...unpricedMap.values()].sort((a, b) => b.calls - a.calls);
    const notTied = [...areaSums.entries()]
      .filter(([area]) => !VIDEO_AREAS.includes(area))
      .map(([area, s]) => ({ area, ...s }))
      .sort((a, b) => b.costMicroUsd - a.costMicroUsd);

    // the users with the most spend in the dates
    const userSums = sumsBy(users, (g) => `${g.userId ?? ''}|${g.organizationId ?? ''}`);
    const runCount = new Map(runsPerUser.map((u) => [u.userId!, u._count._all]));
    const topUsers = [...userSums.entries()]
      .map(([key, s]) => {
        const [userId, organizationId] = key.split('|');
        return { userId: userId || null, organizationId: organizationId || null, ...s };
      })
      .sort((a, b) => b.costMicroUsd - a.costMicroUsd)
      .slice(0, TOP_USERS);
    const named = await this.names(topUsers);

    return {
      from: filter.from ?? null,
      to: filter.to ?? null,
      userId: filter.userId ?? null,
      organizationId: filter.organizationId ?? null,
      runs: {
        started: runs.length,
        finished: finishedRuns.length,
        failed: failedRuns.length,
        running: runs.length - finishedRuns.length - failedRuns.length,
        // what one finished run cost: failed runs are not in it (they are their own card)
        perFinished: spread(finishedRuns.map((r) => costOf(runCost, r.id))),
        failedMicroUsd: failedRuns.reduce((s, r) => s + costOf(runCost, r.id), 0),
        totalMicroUsd: runs.reduce((s, r) => s + costOf(runCost, r.id), 0),
      },
      captions: {
        started: captions.length,
        finished: finishedCaptions.length,
        perFinished: spread(finishedCaptions.map((c) => costOf(captionCost, c.id))),
        totalMicroUsd: captions.reduce((s, c) => s + costOf(captionCost, c.id), 0),
      },
      // every ledger row written in the dates (any job, and the rows of no job)
      total,
      unpricedModels,
      notTied,
      notTiedMicroUsd: notTied.reduce((s, a) => s + a.costMicroUsd, 0),
      deletedAccountsMicroUsd: goneSum.costMicroUsd,
      users: topUsers.map((u) => ({
        ...u,
        userName: named.user(u.userId)?.name ?? null,
        userEmail: named.user(u.userId)?.email ?? null,
        organizationName: named.organization(u.organizationId),
        runs: u.userId ? runCount.get(u.userId) ?? 0 : 0,
      })),
    };
  }

  // One page of the jobs table: runs or caption jobs started in the dates (all time when there are no dates), newest
  // first or highest cost first. `cursor` is the last id of the page before (newest), or how many rows were shown
  // already (cost). Sorting by cost uses the cost as written and the dates of the rows, and shows every status.
  async jobs(query: AiCostsPageQuery) {
    const kind = query.kind ?? 'runs';
    const sort = query.sort ?? 'newest';
    if (sort === 'cost') {
      const skip = Math.max(0, Number.parseInt(query.cursor ?? '0', 10) || 0);
      const rowsWhere = this.rowsWhere(query);
      const ranked =
        kind === 'runs'
          ? (await this._repository.runsByCost(rowsWhere, skip, PAGE_SIZE + 1)).map((g) => g.editId!)
          : (await this._repository.captionsByCost(rowsWhere, skip, PAGE_SIZE + 1)).map((g) => g.captionId!);
      const ids = ranked.slice(0, PAGE_SIZE);
      const rows = kind === 'runs' ? await this.runRows(ids) : await this.captionRows(ids);
      return {
        rows: ids.map((id) => rows.find((r) => r.id === id)!),
        nextCursor: ranked.length > PAGE_SIZE ? String(skip + PAGE_SIZE) : null,
      };
    }
    const where = this.jobsWhere(query, query.status ?? 'all');
    const page =
      kind === 'runs'
        ? await this._repository.runsPage(where, PAGE_SIZE + 1, query.cursor)
        : await this._repository.captionsPage(where, PAGE_SIZE + 1, query.cursor);
    const shown = page.slice(0, PAGE_SIZE);
    const rows =
      kind === 'runs'
        ? await this.runRows(shown.map((r) => r.id), shown as RunRecord[])
        : await this.captionRows(shown.map((c) => c.id), shown as CaptionRecord[]);
    return {
      rows,
      nextCursor: page.length > PAGE_SIZE ? shown[shown.length - 1].id : null,
    };
  }

  // One video: the caption job and every run made from it (each run its own section, with its own cost), or one run
  // with no caption job. `id` is a run id or a caption id; a job deleted with its account still shows its rows.
  async video(id: string) {
    const [run, caption] = await Promise.all([this._repository.run(id), this._repository.caption(id)]);
    const captionId = run ? run.aiCaptionId : caption ? caption.id : null;
    const runs = captionId ? await this._repository.runsOfCaption(captionId) : run ? [run] : [];
    const runIds = runs.length ? runs.map((r) => r.id) : captionId ? [] : [id];
    const [runSteps, captionSteps, captionRow] = await Promise.all([
      this._repository.stepsOfRuns(runIds),
      this._repository.stepsOfCaption(captionId ?? id),
      captionId && !caption ? this._repository.caption(captionId) : Promise.resolve(caption),
    ]);
    const named = await this.names([...runs, ...(captionRow ? [captionRow] : [])]);

    const sections = runIds
      .map((runId) => {
      const record = runs.find((r) => r.id === runId);
      const steps = stepLines(runSteps.filter((s) => s.editId === runId));
      return {
        id: runId,
        createdAt: record?.createdAt ?? null,
        status: record?.status ?? 'GONE',
        failedStep: failedStepOf(record?.log ?? null),
        deleted: !record || !!record.deletedAt,
        ...steps.reduce(addSum, emptySum()),
        steps,
      };
      })
      // an id that is neither a run nor a caption job shows no empty run
      .filter((section) => !!runs.find((r) => r.id === section.id) || section.steps.length > 0);
    const captionLines = stepLines(captionSteps);
    const captionSection =
      captionRow || captionLines.length
        ? {
            id: captionId ?? id,
            createdAt: captionRow?.createdAt ?? null,
            status: captionRow?.status ?? 'GONE',
            deleted: !captionRow || !!captionRow.deletedAt,
            ...captionLines.reduce(addSum, emptySum()),
            steps: captionLines,
          }
        : null;
    const owner = captionRow ?? runs[0] ?? null;
    const all = [...sections, ...(captionSection ? [captionSection] : [])].reduce(
      (s, x) => addSum(s, x),
      emptySum()
    );
    return {
      id,
      captionId: captionId ?? (captionSection ? id : null),
      userId: owner?.userId ?? null,
      userName: named.user(owner?.userId ?? null)?.name ?? null,
      userEmail: named.user(owner?.userId ?? null)?.email ?? null,
      organizationName: named.organization(owner?.organizationId ?? null),
      ...all,
      caption: captionSection,
      runs: sections,
    };
  }

  // One user, all time: their name, their runs and caption jobs, and every dollar of their rows.
  async user(userId: string) {
    const [groups, runs, failed, captions, people] = await Promise.all([
      this._repository.byUser({ userId }),
      this._repository.countRuns({ userId }),
      this._repository.countRuns({ userId, status: { in: FAILED } }),
      this._repository.countCaptions({ userId }),
      this._repository.users([userId]),
    ]);
    return {
      userId,
      userName: people[0]?.name ?? null,
      userEmail: people[0]?.email ?? null,
      runs,
      failedRuns: failed,
      captionJobs: captions,
      ...groups.reduce((s, g) => addSum(s, costOfGroup(g)), emptySum()),
    };
  }

  // The rows of the jobs table for these runs, in the order of `ids`; `records` when the caller has them already.
  private async runRows(ids: string[], records?: RunRecord[]): Promise<AiCostJobRow[]> {
    const [found, groups] = await Promise.all([
      records ? Promise.resolve(records) : this._repository.runsByIds(ids),
      this._repository.costOfRuns(ids),
    ]);
    const costs = sumsBy(groups, (g) => g.editId);
    const named = await this.names(found);
    return ids.map((id) => {
      const r = found.find((x) => x.id === id);
      return {
        id,
        kind: 'run' as const,
        videoId: r?.aiCaptionId ?? id,
        captionId: r?.aiCaptionId ?? null,
        createdAt: r?.createdAt ?? null,
        status: r?.status ?? 'GONE',
        failedStep: failedStepOf(r?.log ?? null),
        deleted: !r || !!r.deletedAt,
        userId: r?.userId ?? null,
        userName: named.user(r?.userId ?? null)?.name ?? null,
        userEmail: named.user(r?.userId ?? null)?.email ?? null,
        organizationId: r?.organizationId ?? null,
        organizationName: named.organization(r?.organizationId ?? null),
        ...(costs.get(id) ?? emptySum()),
      };
    });
  }

  private async captionRows(ids: string[], records?: CaptionRecord[]): Promise<AiCostJobRow[]> {
    const [found, groups] = await Promise.all([
      records ? Promise.resolve(records) : this._repository.captionsByIds(ids),
      this._repository.costOfCaptions(ids),
    ]);
    const costs = sumsBy(groups, (g) => g.captionId);
    const named = await this.names(found);
    return ids.map((id) => {
      const c = found.find((x) => x.id === id);
      return {
        id,
        kind: 'caption' as const,
        videoId: id,
        captionId: id,
        createdAt: c?.createdAt ?? null,
        status: c?.status ?? 'GONE',
        failedStep: null,
        deleted: !c || !!c.deletedAt,
        userId: c?.userId ?? null,
        userName: named.user(c?.userId ?? null)?.name ?? null,
        userEmail: named.user(c?.userId ?? null)?.email ?? null,
        organizationId: c?.organizationId ?? null,
        organizationName: named.organization(c?.organizationId ?? null),
        ...(costs.get(id) ?? emptySum()),
      };
    });
  }

  // The names of the users and accounts of these records.
  private async names(records: { userId: string | null; organizationId: string | null }[]) {
    const userIds = [...new Set(records.map((r) => r.userId).filter((x): x is string => !!x))];
    const orgIds = [...new Set(records.map((r) => r.organizationId).filter((x): x is string => !!x))];
    const [users, orgs] = await Promise.all([
      this._repository.users(userIds),
      this._repository.organizations(orgIds),
    ]);
    return {
      user: (id: string | null) => (id ? users.find((u) => u.id === id) ?? null : null),
      organization: (id: string | null) => (id ? orgs.find((o) => o.id === id)?.name ?? null : null),
    };
  }
}

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AiCostRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-costs/ai.cost.repository';

// AI cost ledger (TCL-04): what the super admin's AI costs page shows. Money is in millionths of a dollar (the page
// formats it). "A video" is one recording: its caption job and the edit made from it; an edit row carries the caption
// id of its edit, so the rows of a video are grouped by caption id, and an edit with no caption job by its edit id.

export interface AiCostsFilter {
  from: Date;
  to: Date;
  userId?: string;
  organizationId?: string;
}

// The areas whose rows belong to a video.
const VIDEO_AREAS = ['video_edit', 'captions'];
const TOP = 20;

export interface AiCostVideo {
  key: string;
  captionId: string | null;
  editId: string | null;
  createdAt: Date | null;
  organizationId: string | null;
  organizationName: string | null;
  editingMicroUsd: number;
  captionsMicroUsd: number;
  totalMicroUsd: number;
  calls: number;
}

// One group of `groupBy` on the video rows: a caption id or an edit id, an area, the money, the calls, the first time.
interface VideoGroup {
  key: string;
  captionId: string | null;
  editId: string | null;
  area: string;
  organizationId: string | null;
  costMicroUsd: number;
  calls: number;
  createdAt: Date | null;
}

// The videos of the groups, each with its editing and captions money.
export const videosOf = (groups: VideoGroup[]): AiCostVideo[] => {
  const videos = new Map<string, AiCostVideo>();
  for (const group of groups) {
    const video =
      videos.get(group.key) ??
      ({
        key: group.key,
        captionId: group.captionId,
        editId: group.editId,
        createdAt: group.createdAt,
        organizationId: group.organizationId,
        organizationName: null,
        editingMicroUsd: 0,
        captionsMicroUsd: 0,
        totalMicroUsd: 0,
        calls: 0,
      } as AiCostVideo);
    if (group.area === 'captions') {
      video.captionsMicroUsd += group.costMicroUsd;
    } else {
      video.editingMicroUsd += group.costMicroUsd;
    }
    video.totalMicroUsd += group.costMicroUsd;
    video.calls += group.calls;
    if (group.createdAt && (!video.createdAt || group.createdAt < video.createdAt)) {
      video.createdAt = group.createdAt;
    }
    video.organizationId = video.organizationId ?? group.organizationId;
    videos.set(group.key, video);
  }
  return [...videos.values()];
};

// The average, the median and the highest of the amounts (0 for none).
export const spread = (amounts: number[]) => {
  if (!amounts.length) {
    return { averageMicroUsd: 0, medianMicroUsd: 0, highestMicroUsd: 0 };
  }
  const sorted = [...amounts].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return {
    averageMicroUsd: Math.round(sorted.reduce((sum, a) => sum + a, 0) / sorted.length),
    medianMicroUsd: Math.round(median),
    highestMicroUsd: sorted[sorted.length - 1],
  };
};

const sum = (value?: number | null) => value ?? 0;

@Injectable()
export class AiCostReportService {
  constructor(private _repository: AiCostRepository) {}

  // The rows of the page: the dates, and the user or account when one is chosen.
  private where(filter: AiCostsFilter): Prisma.AiCostWhereInput {
    return {
      createdAt: { gte: filter.from, lte: filter.to },
      ...(filter.userId ? { userId: filter.userId } : {}),
      ...(filter.organizationId ? { organizationId: filter.organizationId } : {}),
    };
  }

  async report(filter: AiCostsFilter) {
    const where = this.where(filter);
    const videoWhere = { ...where, area: { in: VIDEO_AREAS } };
    const [
      totals,
      steps,
      areas,
      captionGroups,
      editGroups,
      users,
      usersNotTied,
      keys,
      unpriced,
      estimated,
    ] = await Promise.all([
      this._repository.totals(where),
      this._repository.byStepAndModel(where),
      this._repository.byArea(where),
      this._repository.byCaption(videoWhere),
      this._repository.byEditWithoutCaption(videoWhere),
      this._repository.byUser(where),
      this._repository.byUserNotTiedToVideo(where),
      this._repository.videoKeysByUser(videoWhere),
      this._repository.countWhere({ ...where, priced: false }),
      this._repository.countWhere({ ...where, estimated: true }),
    ]);

    const videos = videosOf([
      ...captionGroups.map((g) => ({
        key: g.captionId!,
        captionId: g.captionId,
        editId: null,
        area: g.area,
        organizationId: g.organizationId,
        costMicroUsd: sum(g._sum.costMicroUsd),
        calls: g._count._all,
        createdAt: g._min.createdAt,
      })),
      ...editGroups.map((g) => ({
        key: g.editId!,
        captionId: null,
        editId: g.editId,
        area: g.area,
        organizationId: g.organizationId,
        costMicroUsd: sum(g._sum.costMicroUsd),
        calls: g._count._all,
        createdAt: g._min.createdAt,
      })),
    ]).sort((a, b) => b.totalMicroUsd - a.totalMicroUsd);

    // a user's or account's page lists every video of it; everyone's only the most expensive
    const shown = filter.userId || filter.organizationId ? videos : videos.slice(0, TOP);
    const edits = await this._repository.editsOfCaptions(
      shown.filter((v) => v.captionId).map((v) => v.captionId!)
    );
    for (const video of shown) {
      video.editId =
        video.editId ?? edits.find((e) => e.aiCaptionId === video.captionId)?.id ?? null;
    }

    // the users: their money, their videos and the money not tied to a video
    const userKey = (u: { userId: string | null; organizationId: string | null }) =>
      `${u.userId ?? ''}|${u.organizationId ?? ''}`;
    const videoCount = new Map<string, Set<string>>();
    for (const k of keys) {
      const set = videoCount.get(userKey(k)) ?? new Set<string>();
      set.add((k.captionId ?? k.editId)!);
      videoCount.set(userKey(k), set);
    }
    const notTiedOf = new Map(
      usersNotTied.map((u) => [userKey(u), sum(u._sum.costMicroUsd)])
    );
    const topUsers = users
      .map((u) => {
        const total = sum(u._sum.costMicroUsd);
        const notTied = notTiedOf.get(userKey(u)) ?? 0;
        const count = videoCount.get(userKey(u))?.size ?? 0;
        return {
          userId: u.userId,
          organizationId: u.organizationId,
          name: null as string | null,
          email: null as string | null,
          organizationName: null as string | null,
          videos: count,
          perVideoMicroUsd: count ? Math.round((total - notTied) / count) : 0,
          totalMicroUsd: total,
          notTiedMicroUsd: notTied,
          calls: u._count._all,
        };
      })
      .sort((a, b) => b.totalMicroUsd - a.totalMicroUsd)
      .slice(0, TOP);

    const [userNames, orgNames] = await Promise.all([
      this._repository.users(
        [...new Set(topUsers.map((u) => u.userId).filter((id): id is string => !!id))]
      ),
      this._repository.organizations([
        ...new Set(
          [...topUsers, ...shown]
            .map((r) => r.organizationId)
            .filter((id): id is string => !!id)
        ),
      ]),
    ]);
    for (const row of topUsers) {
      const found = userNames.find((u) => u.id === row.userId);
      row.name = found?.name ?? null;
      row.email = found?.email ?? null;
      row.organizationName = orgNames.find((o) => o.id === row.organizationId)?.name ?? null;
    }
    for (const video of shown) {
      video.organizationName =
        orgNames.find((o) => o.id === video.organizationId)?.name ?? null;
    }

    const videoTotal = videos.reduce((s, v) => s + v.totalMicroUsd, 0);
    const notTiedAreas = areas
      .filter((a) => !VIDEO_AREAS.includes(a.area))
      .map((a) => ({
        area: a.area,
        calls: a._count._all,
        inputTokens: sum(a._sum.inputTokens),
        outputTokens: sum(a._sum.outputTokens),
        costMicroUsd: sum(a._sum.costMicroUsd),
      }))
      .sort((a, b) => b.costMicroUsd - a.costMicroUsd);

    const models = new Map<string, { model: string; calls: number; inputTokens: number; outputTokens: number; costMicroUsd: number }>();
    for (const s of steps) {
      const row = models.get(s.model) ?? { model: s.model, calls: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
      row.calls += s._count._all;
      row.inputTokens += sum(s._sum.inputTokens);
      row.outputTokens += sum(s._sum.outputTokens);
      row.costMicroUsd += sum(s._sum.costMicroUsd);
      models.set(s.model, row);
    }

    return {
      from: filter.from,
      to: filter.to,
      userId: filter.userId ?? null,
      organizationId: filter.organizationId ?? null,
      perVideo: {
        videos: videos.length,
        ...spread(videos.map((v) => v.totalMicroUsd)),
        editingMicroUsd: videos.reduce((s, v) => s + v.editingMicroUsd, 0),
        captionsMicroUsd: videos.reduce((s, v) => s + v.captionsMicroUsd, 0),
      },
      totals: {
        calls: totals._count._all,
        inputTokens: sum(totals._sum.inputTokens),
        outputTokens: sum(totals._sum.outputTokens),
        costMicroUsd: sum(totals._sum.costMicroUsd),
        videoMicroUsd: videoTotal,
        notTiedMicroUsd: notTiedAreas.reduce((s, a) => s + a.costMicroUsd, 0),
      },
      // the steps of a video (editing and captions), by step and model
      videoSteps: steps
        .filter((s) => VIDEO_AREAS.includes(s.area))
        .map((s) => ({
          area: s.area,
          step: s.step,
          model: s.model,
          calls: s._count._all,
          inputTokens: sum(s._sum.inputTokens),
          outputTokens: sum(s._sum.outputTokens),
          costMicroUsd: sum(s._sum.costMicroUsd),
        }))
        .sort((a, b) => b.costMicroUsd - a.costMicroUsd),
      models: [...models.values()].sort((a, b) => b.costMicroUsd - a.costMicroUsd),
      notTied: notTiedAreas,
      videos: shown,
      users: topUsers,
      unpricedRows: unpriced,
      estimatedRows: estimated,
    };
  }

  // One video's rows, caption job and edit together, by step and model. `id` is a caption id or an edit id.
  async video(id: string) {
    const edit = await this._repository.edit(id);
    const captionId = edit ? edit.aiCaptionId : id;
    const editIds = captionId
      ? [
          ...new Set([
            ...(edit ? [edit.id] : []),
            ...(await this._repository.editsOfCaptions([captionId])).map((e) => e.id),
          ]),
        ]
      : [edit!.id];
    const rows = (
      await this._repository.videoRows({ captionId: captionId ?? undefined, editIds })
    )
      .map((s) => ({
        area: s.area,
        step: s.step,
        model: s.model,
        calls: s._count._all,
        inputTokens: sum(s._sum.inputTokens),
        outputTokens: sum(s._sum.outputTokens),
        costMicroUsd: sum(s._sum.costMicroUsd),
      }))
      .sort((a, b) => b.costMicroUsd - a.costMicroUsd);
    return {
      captionId: captionId ?? null,
      editIds,
      totalMicroUsd: rows.reduce((s, r) => s + r.costMicroUsd, 0),
      rows,
    };
  }
}

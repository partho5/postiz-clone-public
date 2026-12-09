// AI video editing (ai.video-editing): reads and writes a workspace's AI edit jobs, and the uploads and captions
// they read their words and proxies from.
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// Whether a write failed because the workspace already has a job for that recording and level.
const isTaken = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

// An edit job as `create` stores it (its status starts as PENDING).
export interface NewAiVideoEdit {
  organizationId: string;
  userId?: string;
  sessionId: string;
  level: string;
  aiCaptionId?: string;
  audioUploadId?: string;
  proxyUploadIds: string[];
  request: Prisma.InputJsonValue;
  // whole seconds of the recording, rounded up: what the credits were held for
  sourceSeconds: number;
  // the credits held (0 for a free re-run)
  cost: number;
  // the key of the committed charge that pays for a re-run of this recording and level (R15)
  creditKey?: string;
}

// What a job changes on its edit.
export interface AiVideoEditChanges {
  status?: string;
  error?: string | null;
  words?: Prisma.InputJsonValue;
  scores?: Prisma.InputJsonValue;
  texts?: Prisma.InputJsonValue;
  moments?: Prisma.InputJsonValue;
  plan?: Prisma.InputJsonValue;
  assets?: Prisma.InputJsonValue;
  delivered?: Prisma.InputJsonValue;
  log?: Prisma.InputJsonValue;
  language?: string | null;
  // only an edit whose credit hold was refused stops naming its uploads (TSD-02), so the sweep of old uploads frees them
  audioUploadId?: string | null;
  proxyUploadIds?: string[];
}

@Injectable()
export class AiVideoEditsRepository {
  // Receives the Prisma repositories for the edit jobs, the uploads they read and the captions they reuse.
  constructor(
    private _edit: PrismaRepository<'aiVideoEdit'>,
    private _upload: PrismaRepository<'mobileUpload'>,
    private _caption: PrismaRepository<'aiCaption'>
  ) {}

  // The workspace's upload with this id (its object key, where it stands and what it is for); null when it is
  // not the workspace's.
  upload(organizationId: string, id: string) {
    return this._upload.model.mobileUpload.findFirst({
      where: { id, organizationId },
      select: { id: true, objectKey: true, status: true, purpose: true },
    });
  }

  // The workspace's live caption with this id, as far as an edit reads it; null when it is not the workspace's or
  // is deleted.
  caption(organizationId: string, id: string) {
    return this._caption.model.aiCaption.findFirst({
      where: { id, organizationId, deletedAt: null },
      select: {
        id: true,
        status: true,
        audioSeconds: true,
        segments: true,
        language: true,
      },
    });
  }

  // The workspace's edit of a recording at a level, a deleted one included (the three name one job for good);
  // null when there is none. An edit set aside (`setAside`) carries `<session>:<reason>:<id>` as its session, which no
  // recording's session (a uuid) can equal, so it is never found here.
  findBySession(organizationId: string, sessionId: string, level: string) {
    return this._edit.model.aiVideoEdit.findFirst({
      where: { organizationId, sessionId, level },
    });
  }

  // Every job of a recording at one level, the set-aside ones included (an edit set aside carries `<session>:<reason>:<id>`
  // as its session), newest first.
  editsOfRecording(organizationId: string, sessionId: string, level: string) {
    return this._edit.model.aiVideoEdit.findMany({
      where: {
        organizationId,
        level,
        OR: [{ sessionId }, { sessionId: { startsWith: `${sessionId}:` } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Stores a new edit job; null when the recording already has one at that level (P2002), i.e. a repeat that raced.
  async createEdit(data: NewAiVideoEdit) {
    try {
      return await this._edit.model.aiVideoEdit.create({ data });
    } catch (err) {
      if (isTaken(err)) {
        return null;
      }
      throw err;
    }
  }

  // An edit by id for the job that works on it (an edit deleted meanwhile is still finished and settled).
  getEditById(id: string) {
    return this._edit.model.aiVideoEdit.findFirst({ where: { id } });
  }

  // The workspace's live edit; null when it is not the workspace's or is deleted.
  getEdit(organizationId: string, id: string) {
    return this._edit.model.aiVideoEdit.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
  }

  // Changes an edit of the workspace.
  updateEdit(organizationId: string, id: string, data: AiVideoEditChanges) {
    return this._edit.model.aiVideoEdit.update({
      where: { id, organizationId },
      data,
      select: { id: true, status: true },
    });
  }

  // Keeps the words of a live edit of the workspace; false when it was deleted meanwhile (the words of a deleted
  // recording must not come back).
  async saveWords(
    organizationId: string,
    id: string,
    data: Pick<AiVideoEditChanges, 'words' | 'language'>
  ) {
    const { count } = await this._edit.model.aiVideoEdit.updateMany({
      where: { id, organizationId, deletedAt: null },
      data,
    });
    return count === 1;
  }

  // Ends a job that is still in progress and has not changed since `before` (its workflow died, or never started).
  // The write is guarded on both, so a job that moved on or ended meanwhile is left alone; true when this call
  // ended it, i.e. the caller alone settles the credits and deletes the uploads. `updatedAt` moves with the write.
  async closeStale(
    organizationId: string,
    id: string,
    before: Date,
    data: Pick<AiVideoEditChanges, 'status' | 'error'>
  ) {
    const { count } = await this._edit.model.aiVideoEdit.updateMany({
      where: {
        id,
        organizationId,
        // the three final statuses of the service
        status: { notIn: ['READY', 'NO_SPEECH', 'FAILED'] },
        updatedAt: { lt: before },
      },
      data,
    });
    return count === 1;
  }

  // Moves a job out of its recording's slot (organization, session, level) by giving it another session id; the job,
  // its traces and its stages are kept. Used for a job of the other flow, a FAILED job tried again and a job whose
  // credit hold was refused (TSD-02: an edit is never deleted).
  setAside(organizationId: string, id: string, sessionId: string) {
    return this._edit.model.aiVideoEdit.updateMany({
      where: { id, organizationId },
      data: { sessionId },
    });
  }

  // Removes an edit for good. No path of `create` calls it any more (TSD-02): a job is set aside instead.
  deleteEdit(organizationId: string, id: string) {
    return this._edit.model.aiVideoEdit.deleteMany({
      where: { id, organizationId },
    });
  }

  // The edits a user started between the two times, deleted and set-aside ones included (no session filter), oldest
  // first, with every hand-over and trace row: the super admin's video timeline.
  editsOfUser(userId: string, since: Date, until: Date) {
    return this._edit.model.aiVideoEdit.findMany({
      where: { userId, createdAt: { gte: since, lte: until } },
      orderBy: { createdAt: 'asc' },
      include: {
        stages: { orderBy: { createdAt: 'asc' } },
        traces: { orderBy: { seq: 'asc' } },
      },
    });
  }

  // As editsOfUser, but each trace row without its payload (a payload is up to 8 MiB): the log of one person (TSD-09)
  // loads only the payloads of the lines of its page, with tracePayloads.
  editsOfUserForLog(userId: string, since: Date, until: Date) {
    return this._edit.model.aiVideoEdit.findMany({
      where: { userId, createdAt: { gte: since, lte: until } },
      orderBy: { createdAt: 'asc' },
      include: {
        stages: { orderBy: { createdAt: 'asc' } },
        traces: {
          orderBy: { seq: 'asc' },
          select: {
            id: true,
            editId: true,
            organizationId: true,
            seq: true,
            step: true,
            kind: true,
            attempt: true,
            durationMs: true,
            ok: true,
            payloadBytes: true,
            payloadSha256: true,
            createdAt: true,
          },
        },
      },
    });
  }

  // The payloads of these trace rows of these edits, by trace id.
  async tracePayloads(editIds: string[], traceIds: string[]) {
    if (!editIds.length || !traceIds.length) {
      return new Map<string, Prisma.JsonValue>();
    }
    const rows = await this._edit.model.aiVideoEdit.findMany({
      where: { id: { in: editIds } },
      select: { traces: { where: { id: { in: traceIds } }, select: { id: true, payload: true } } },
    });
    return new Map(rows.flatMap((row) => row.traces.map((trace) => [trace.id, trace.payload] as const)));
  }

  // One edit with every column but its stages and traces (deleted and set-aside ones too); null when none.
  editRow(id: string) {
    return this._edit.model.aiVideoEdit.findUnique({ where: { id } });
  }

  // The owner of an edit and its trace row number `seq`, whole; null when the edit does not exist.
  traceOfEdit(id: string, seq: number) {
    return this._edit.model.aiVideoEdit.findUnique({
      where: { id },
      select: { userId: true, traces: { where: { seq }, take: 1 } },
    });
  }

  // The owner of an edit and its stage row (`stage`, `taskId`), whole; null when the edit does not exist.
  stageOfEdit(id: string, stage: string, taskId: string) {
    return this._edit.model.aiVideoEdit.findUnique({
      where: { id },
      select: { userId: true, stages: { where: { stage, taskId }, take: 1 } },
    });
  }

  // How many edits each user has, by status (every user with edits when `userIds` is absent): the people list.
  async editCountsByUsers(userIds?: string[]) {
    const rows = await this._edit.model.aiVideoEdit.groupBy({
      by: ['userId', 'status'],
      where: { userId: userIds ? { in: userIds } : { not: null } },
      _count: { _all: true },
    });
    const counts = new Map<string, { all: number; failed: number }>();
    for (const row of rows) {
      if (!row.userId) {
        continue;
      }
      const count = counts.get(row.userId) ?? { all: 0, failed: 0 };
      count.all += row._count._all;
      if (row.status === 'FAILED') {
        count.failed += row._count._all;
      }
      counts.set(row.userId, count);
    }
    return counts;
  }
}

// AI video editing (ai.video-editing), flow v2: reads and writes the `AiVideoEditStage` rows of an edit, the hand-overs
// between the phone and the server (one row per edit, stage and task id).
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';

// Whether a write failed because the (edit, stage, task id) row already exists.
const isTaken = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

// The row of one render receipt of the phone (TSD-07): the whole receipt as `request`, the attempt id as `taskId`, written
// for every edit (both flows) and in every trace mode. Diagnosis only: the poll and the workflow never read it.
export const RENDER_REPORT_STAGE = 'render_report';

// A hand-over as the service stores it: `answer` is absent while the server is still making it.
export interface NewAiVideoEditStage {
  editId: string;
  stage: string;
  taskId: string;
  request: Prisma.InputJsonValue;
  answer?: Prisma.InputJsonValue;
}

@Injectable()
export class AiVideoEditStageRepository {
  // Receives the Prisma repository of the stage rows.
  constructor(private _stage: PrismaRepository<'aiVideoEditStage'>) {}

  // The row of one hand-over; null when there is none.
  find(editId: string, stage: string, taskId: string) {
    return this._stage.model.aiVideoEditStage.findUnique({
      where: { editId_stage_taskId: { editId, stage, taskId } },
    });
  }

  // Every row of an edit, the oldest first.
  list(editId: string) {
    return this._stage.model.aiVideoEditStage.findMany({
      where: { editId },
      orderBy: { createdAt: 'asc' },
    });
  }

  // How many rows of one stage an edit has (without reading them).
  count(editId: string, stage: string) {
    return this._stage.model.aiVideoEditStage.count({ where: { editId, stage } });
  }

  // Stores a new hand-over; null when the edit already has one for that stage and task id (P2002), i.e. a repeat that raced.
  async create(data: NewAiVideoEditStage) {
    try {
      return await this._stage.model.aiVideoEditStage.create({ data });
    } catch (err) {
      if (isTaken(err)) {
        return null;
      }
      throw err;
    }
  }

  // Keeps the answer of a hand-over that was stored without one.
  setAnswer(editId: string, stage: string, taskId: string, answer: Prisma.InputJsonValue) {
    return this._stage.model.aiVideoEditStage.update({
      where: { editId_stage_taskId: { editId, stage, taskId } },
      data: { answer },
    });
  }

  // Writes a row of the server's own (`progress`, `phone_task`, `words`, `plan`, `sound`, `error`): replaces it when it exists.
  put(data: NewAiVideoEditStage) {
    const { editId, stage, taskId, request, answer } = data;
    return this._stage.model.aiVideoEditStage.upsert({
      where: { editId_stage_taskId: { editId, stage, taskId } },
      create: { editId, stage, taskId, request, ...(answer === undefined ? {} : { answer }) },
      update: { request, ...(answer === undefined ? {} : { answer }) },
    });
  }

  // Removes a hand-over (one whose work could not be started, so the phone may send it again).
  remove(editId: string, stage: string, taskId: string) {
    return this._stage.model.aiVideoEditStage.deleteMany({
      where: { editId, stage, taskId },
    });
  }
}

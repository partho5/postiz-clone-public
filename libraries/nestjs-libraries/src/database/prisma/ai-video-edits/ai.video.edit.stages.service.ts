// AI video editing (ai.video-editing), flow v2: the hand-overs between the phone and the server (guide S6) and the poll
// answer built from them. Every hand-over is kept as one `AiVideoEditStage` row per (edit, stage, task id), so a repeat of it
// is answered from the row and starts nothing a second time; the workflow reads the stored request when it is signalled.
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TemporalService } from 'nestjs-temporal-core';
import {
  AiEditStageSignal,
  AI_EDIT_STAGE_SIGNAL,
  PHONE_TASK_RESULT,
  PhoneStage,
  PhoneTaskKind,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import { EditRequest, EditWord } from '@gitroom/nestjs-libraries/ai-video-edit/contract/edit.contract';
import {
  PauseAsk,
  PauseLabelsAnswer,
  PauseLabelsInputError,
  PauseStep,
  makePauseLabels,
  slideTimes,
} from '@gitroom/nestjs-libraries/ai-video-edit/v2/cuts/ai.edit.pause.labels';
import { AiVideoEditModelService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.model.service';
import { TraceService } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.service';
import { correlation } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.trace.helpers';
import { CandidatesLog } from '@gitroom/nestjs-libraries/ai-video-edit/v2/trace/ai.edit.candidates';
import {
  AiVideoEditStageRepository,
  RENDER_REPORT_STAGE,
} from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.stage.repository';
import { AiVideoEditsRepository } from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.repository';
import {
  AiVideoEditView,
  AiVideoEditsException,
  AiVideoEditsService,
  workflowIdOf,
} from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edits.service';
import {
  AiEditGateResultsDto,
  AiEditPauseLabelsDto,
} from '@gitroom/nestjs-libraries/dtos/ai-video-edits/ai.video.edit.stage.dto';

// The answer of a hand-over the workflow takes on in the background.
const ACCEPTED = { accepted: true };

// The statuses after which no workflow is left to take a hand-over.
const ENDED = ['FAILED', 'NO_SPEECH'];

// What the phone is asked to do next: the task, its kind and its items (S6).
export interface AiVideoEditPhoneTask {
  task_id: string;
  kind: PhoneTaskKind;
  items: unknown[];
}

// How long one pause-label or warm-up call may take, per try (the SDK tries twice); the route answers the phone at once, so a small prompt
// that thinks for minutes is given up and the phone's punctuation rules are used (sim: cuts.py:ask answers "no model answer").
const PAUSE_CALL_TIMEOUT_MS = 120 * 1000;

// The edit a pause-label call reads: its words (the phone's `phantom_word_idx` and `before` index them) and the request's slides.
interface PauseLabelsEdit {
  id: string;
  sessionId: string;
  words: Prisma.JsonValue;
  request: Prisma.JsonValue;
}

// An edit as the phone polls it in flow v2: the old fields and the stage, the open phone task and what the server has
// answered so far. `plan` is the old READY plan, or the plan the server answered before the render.
export type AiVideoEditPollView = Omit<AiVideoEditView, 'plan'> & {
  plan?: unknown;
  stage?: string;
  phone_task?: AiVideoEditPhoneTask | null;
  words?: unknown;
  sound?: unknown;
};

@Injectable()
export class AiVideoEditStagesService {
  private readonly _logger = new Logger(AiVideoEditStagesService.name);

  // Receives the stage rows, the edit jobs, the service that serves the old poll fields, the workflow engine, the model call and the trace (the
  // diagnosis rows of the pause labels, TSD-05; none: nothing is traced).
  constructor(
    private _stages: AiVideoEditStageRepository,
    private _edits: AiVideoEditsRepository,
    private _aiVideoEditsService: AiVideoEditsService,
    private _temporalService: TemporalService,
    private _model: AiVideoEditModelService,
    private _trace?: TraceService
  ) {}

  // An edit as the phone polls it: the old answer, and, for an edit of flow v2 (the one that has stage rows), `stage`,
  // `phone_task` (null when none is open), `words`, `plan`, `sound` and `error` read from them. The kept render receipts
  // (`render_report` rows, TSD-07, written for edits of both flows) are not part of the answer.
  async poll(orgId: string, id: string, appVersion?: string): Promise<AiVideoEditPollView> {
    const base: AiVideoEditPollView = await this._aiVideoEditsService.get(orgId, id, appVersion);
    const rows = (await this._stages.list(id)).filter((row) => row.stage !== RENDER_REPORT_STAGE);
    if (!rows.length) {
      return base;
    }
    const answer = (stage: string) =>
      [...rows].reverse().find((row) => row.stage === stage && row.answer !== null)?.answer;
    const stage = (answer('progress') as { stage?: string } | undefined)?.stage;
    // the text written for the customer when the failing step wrote one, else the short code
    const failed = answer('error') as { code?: string; message?: string } | undefined;
    const code = failed?.message || failed?.code;
    const words = answer('words');
    const plan = answer('plan');
    const sound = answer('sound');
    return {
      ...base,
      ...(stage ? { stage } : {}),
      phone_task: ENDED.includes(base.status) ? null : this.openTask(rows),
      ...(words === undefined ? {} : { words }),
      ...(plan === undefined || base.plan ? {} : { plan }),
      ...(sound === undefined ? {} : { sound }),
      ...(code ? { error: code } : {}),
    };
  }

  // A hand-over the workflow takes on in the background (`clef-windows`, `plan-request`, `broll-results`, `icon-checks`,
  // `picture-measures`, `sound-request`, `music-openings`): stores the request, signals the workflow once and answers
  // `{ accepted: true }`; a repeat of the same (edit, stage, task id) answers the stored answer and does nothing else.
  async accept(orgId: string, id: string, stage: PhoneStage, body: object & { task_id?: string }) {
    const taskId = body.task_id ?? '';
    const edit = await this.editOfFlowV2(orgId, id);
    const { fresh, answer } = await this.claim(edit.id, stage, taskId, body, ACCEPTED);
    if (fresh) {
      await this.signalOrRelease(edit.id, stage, taskId);
    }
    return answer;
  }

  // The phone's check of the cuts before the render (`gate-results`): answers `go` "render" when it passed, else "stop" (Q15),
  // and signals the workflow once (which fails and refunds the edit on "stop").
  async gate(orgId: string, id: string, body: AiEditGateResultsDto) {
    const edit = await this.editOfFlowV2(orgId, id);
    const { fresh, answer } = await this.claim(edit.id, 'gate-results', '', body, { go: body.ok ? 'render' : 'stop' });
    if (fresh) {
      await this.signalOrRelease(edit.id, 'gate-results', '');
    }
    return answer;
  }

  // The pause labels and the warm-up (`pause-labels`): made at once, kept with the request, and answered again from the row
  // on a repeat. A failed call keeps nothing, so the phone may send it again.
  async labelPauses(orgId: string, id: string, body: AiEditPauseLabelsDto) {
    const edit = await this.editOfFlowV2(orgId, id);
    const { fresh, answer } = await this.claim(edit.id, 'pause-labels', '', body);
    if (!fresh) {
      return answer;
    }
    try {
      const made = (await this.pauseLabels(edit, body)) as unknown as Prisma.InputJsonValue;
      await this._stages.setAnswer(edit.id, 'pause-labels', '', made);
      return made;
    } catch (err) {
      await this._stages.remove(edit.id, 'pause-labels', '');
      throw err;
    }
  }

  // The pause-label call and the warm-up call (S7 step 6): the sim's two prompts from the edit's words and the phone's pauses, and what the
  // model answered (sim: cuts.py:run). 409 WORDS_NOT_READY before the words exist, 400 PAUSES_INVALID for an index outside the words.
  async pauseLabels(edit: PauseLabelsEdit, body: AiEditPauseLabelsDto): Promise<PauseLabelsAnswer> {
    const words = edit.words as unknown as EditWord[] | null;
    if (!Array.isArray(words) || !words.length) {
      throw new AiVideoEditsException(409, 'WORDS_NOT_READY', 'The words of this edit are not ready');
    }
    const request = edit.request as unknown as EditRequest;
    // diagnosis trace (TSD-05): each pause with its label and why, the warm-up count with its inputs; trace only, never in the answer
    const candidatesLog = new CandidatesLog();
    try {
      const made = await makePauseLabels(
        {
          words: words.map((word) => ({ text: word.w, startMs: word.start_ms, endMs: word.end_ms, type: 'word' })),
          phantomIdx: body.phantom_word_idx,
          pauses: body.pauses,
          slides: slideTimes(request.activity_map, request.chapters),
        },
        (step, prompt) => this.askModel(edit, step, prompt),
        candidatesLog
      );
      await this.traceCandidates(edit, candidatesLog);
      return made;
    } catch (err) {
      throw err instanceof PauseLabelsInputError ? new AiVideoEditsException(400, 'PAUSES_INVALID', err.message) : err;
    }
  }

  // The pause labels' candidates as one trace row; never fails the call.
  private async traceCandidates(edit: PauseLabelsEdit, log: CandidatesLog) {
    try {
      await this._trace?.record(edit.id, { step: 'pause_labels', kind: 'decision', payload: { ...correlation(edit), decision: 'candidates', rows: log.rows } });
    } catch {
      // a trace row is never worth failing a step for
    }
  }

  // One small model call of the cuts step (sim: cuts.py:ask), through the shared model call (it keeps the answer of the same prompt with the
  // job and traces the prompt and the answer). A failed call answers `answer` null and why, as the sim: the caller falls back.
  private async askModel(edit: PauseLabelsEdit, step: PauseStep, prompt: string): ReturnType<PauseAsk> {
    try {
      return { answer: await this._model.ask(edit, { step: 'pause_labels', call: step, prompt, timeoutMs: PAUSE_CALL_TIMEOUT_MS }), why: null };
    } catch (err) {
      return { answer: null, why: `no model answer (${(err as Error)?.name ?? 'Error'})` };
    }
  }

  // Tells the edit's workflow that the phone's request of this stage is stored (the workflow reads it; the signal carries
  // only the stage and task id). Throws 503 when there is no workflow engine or no workflow to take it.
  async signalStage(editId: string, stage: PhoneStage, taskId: string) {
    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw this.unavailable();
    }
    const signal: AiEditStageSignal = { stage, taskId };
    await client.workflow.getHandle(workflowIdOf(editId)).signal(AI_EDIT_STAGE_SIGNAL, signal);
  }

  // The workspace's edit, when it is one of flow v2 and still running: 404 EDIT_NOT_FOUND for another workspace's edit,
  // 400 EDIT_NOT_FLOW_V2 for an edit of today's flow, 409 EDIT_ENDED for one that failed or has no speech.
  private async editOfFlowV2(orgId: string, id: string) {
    const edit = await this._edits.getEdit(orgId, id);
    if (!edit) {
      throw new AiVideoEditsException(404, 'EDIT_NOT_FOUND', 'Edit not found');
    }
    if ((edit.request as unknown as EditRequest)?.flow !== 'v2') {
      throw new AiVideoEditsException(400, 'EDIT_NOT_FLOW_V2', 'This edit does not use the v2 flow');
    }
    if (ENDED.includes(edit.status)) {
      throw new AiVideoEditsException(409, 'EDIT_ENDED', 'This edit has ended');
    }
    return edit;
  }

  // Stores the request of a hand-over, or finds the one stored before: `fresh` says it was stored now. A repeat that finds the
  // row still without its answer (the first is being made) is 409 STAGE_IN_PROGRESS.
  private async claim(
    editId: string,
    stage: PhoneStage,
    taskId: string,
    body: object,
    answer?: Prisma.InputJsonValue
  ): Promise<{ fresh: boolean; answer: Prisma.JsonValue }> {
    const known = (row: { answer: Prisma.JsonValue } | null) => {
      if (!row || row.answer === null) {
        throw new AiVideoEditsException(409, 'STAGE_IN_PROGRESS', 'This step is being made');
      }
      return { fresh: false, answer: row.answer };
    };
    const existing = await this._stages.find(editId, stage, taskId);
    if (existing) {
      return known(existing);
    }
    const row = await this._stages.create({
      editId,
      stage,
      taskId,
      request: body as unknown as Prisma.InputJsonValue,
      ...(answer === undefined ? {} : { answer }),
    });
    // a repeat that raced this one stored its row first
    return row
      ? { fresh: true, answer: (answer ?? null) as Prisma.JsonValue }
      : known(await this._stages.find(editId, stage, taskId));
  }

  // Signals the workflow of a hand-over just stored; when that fails the row is removed again, so the phone's next try is a
  // new hand-over and the lost signal cannot leave the workflow waiting for ever.
  private async signalOrRelease(editId: string, stage: PhoneStage, taskId: string) {
    try {
      await this.signalStage(editId, stage, taskId);
    } catch (err) {
      this._logger.warn(`Could not signal the workflow of edit ${editId} (${stage}): ${(err as Error)?.name}`);
      await this._stages.remove(editId, stage, taskId);
      throw err instanceof AiVideoEditsException ? err : this.unavailable();
    }
  }

  // The newest `phone_task` row that the phone has not answered yet (no row of the stage that answers its kind with its task
  // id); null when there is none.
  private openTask(rows: { stage: string; taskId: string; request: Prisma.JsonValue }[]): AiVideoEditPhoneTask | null {
    const tasks = rows.filter((row) => row.stage === 'phone_task');
    const task = tasks[tasks.length - 1];
    const request = task?.request as { kind?: PhoneTaskKind; items?: unknown[] } | null | undefined;
    if (!task || !request?.kind || !PHONE_TASK_RESULT[request.kind]) {
      return null;
    }
    const answered = rows.some((row) => row.stage === PHONE_TASK_RESULT[request.kind!] && row.taskId === task.taskId);
    return answered ? null : { task_id: task.taskId, kind: request.kind, items: request.items ?? [] };
  }

  // 503 EDIT_UNAVAILABLE: the workflow engine could not take the hand-over; the phone sends it again.
  private unavailable() {
    return new AiVideoEditsException(503, 'EDIT_UNAVAILABLE', 'The AI edit could not take this step; try again');
  }
}

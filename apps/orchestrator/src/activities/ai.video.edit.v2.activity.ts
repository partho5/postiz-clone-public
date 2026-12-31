import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { AiEditProgress, PhoneTaskKind } from '@gitroom/nestjs-libraries/ai-video-edit/v2/stages/ai.edit.stages';
import {
  AiEditPhoneAsk,
  AiVideoEditFlowService,
} from '@gitroom/nestjs-libraries/database/prisma/ai-video-edits/ai.video.edit.flow.service';

// The steps of the AI video edit workflow of flow v2 (ai.video-editing, aiVideoEditWorkflowV201). Like the activities of
// AiVideoEditActivity, every one takes a single object: the state lives on the edit record and its stage rows, so a field can be added
// to the object without a new activity. The phone's hand-overs are read from the stage rows, never carried by the workflow.
@Injectable()
@Activity()
export class AiVideoEditV2Activity {
  constructor(private _aiVideoEditFlowService: AiVideoEditFlowService) {}

  // Gets the words (caption or transcription) and answers them as `words` when the server transcribed; `noSpeech` says the
  // job ended without enough of them (credits given back).
  @ActivityMethod()
  async transcribeEditV2({ editId }: { editId: string }) {
    return this._aiVideoEditFlowService.transcribe(editId);
  }

  // Keeps where the workflow stands (the poll's `stage`).
  @ActivityMethod()
  async markStageV2({ editId, stage }: { editId: string; stage: AiEditProgress }) {
    return this._aiVideoEditFlowService.markStage(editId, stage);
  }

  // Asks the phone for a task (the poll's `phone_task`).
  @ActivityMethod()
  async askPhoneV2({ editId, taskId, kind, items }: { editId: string; taskId: string; kind: PhoneTaskKind; items: unknown[] }) {
    return this._aiVideoEditFlowService.askPhone(editId, taskId, kind, items);
  }

  // Builds the Clef profile from the phone's window clips (`clef-windows`, task id `taskId`).
  @ActivityMethod()
  async clefProfileV2({ editId, taskId }: { editId: string; taskId: string }): Promise<void> {
    await this._aiVideoEditFlowService.clefProfile(editId, taskId);
  }

  // Maps the phone's plan request (`plan-request`, task id `taskId`) to the planner's inputs.
  @ActivityMethod()
  async planPrepareV2({ editId, taskId }: { editId: string; taskId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planPrepare(editId, taskId);
  }

  // The text call.
  @ActivityMethod()
  async planTextV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planText(editId);
  }

  // The effects call.
  @ActivityMethod()
  async planEffectsV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planEffects(editId);
  }

  // The B-roll call (Heavy): the model's choices, kept for the clips.
  @ActivityMethod()
  async planBrollCallV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planBrollCall(editId);
  }

  // The next B-roll clip (Heavy), after the phone's answer to `answeredTaskId` when there is one; `ask` is the `cut_broll` task for it, or null when
  // no choice is left.
  @ActivityMethod()
  async planBrollV2({ editId, answeredTaskId }: { editId: string; answeredTaskId?: string }): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this._aiVideoEditFlowService.planBroll(editId, answeredTaskId);
  }

  // The variation call.
  @ActivityMethod()
  async planVariationV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planVariation(editId);
  }

  // One round of the pictures (Standard, Heavy); `ask` is the next task for the phone, or null when the pictures are done.
  @ActivityMethod()
  async planPicturesV2({
    editId,
    round,
    answeredTaskId,
  }: {
    editId: string;
    round: number;
    answeredTaskId?: string;
  }): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this._aiVideoEditFlowService.planPictures(editId, round, answeredTaskId);
  }

  // Builds the plan to its end.
  @ActivityMethod()
  async planBuildV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planBuild(editId);
  }

  // The server's gates on the plan (a failing gate fails the edit).
  @ActivityMethod()
  async checkGatesV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.checkGates(editId);
  }

  // Answers the `plan` row of the poll.
  @ActivityMethod()
  async answerPlanV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.answerPlan(editId);
  }

  // Whether the phone's check of the cuts (`gate-results`, task id `taskId`) said go.
  @ActivityMethod()
  async gateResultV2({ editId, taskId }: { editId: string; taskId: string }) {
    return this._aiVideoEditFlowService.gateResult(editId, taskId);
  }

  // The sound calls after the phone's `sound-request` (task id `taskId`); `ask` is the `measure_openings` task, or null.
  @ActivityMethod()
  async soundCallsV2({ editId, taskId }: { editId: string; taskId: string }): Promise<{ ask: AiEditPhoneAsk | null }> {
    return this._aiVideoEditFlowService.soundCalls(editId, taskId);
  }

  // The `sound` row of the poll, after the phone's `music-openings` (task id `answeredTaskId`, when it was asked).
  @ActivityMethod()
  async soundAnswerV2({ editId, answeredTaskId }: { editId: string; answeredTaskId?: string }): Promise<void> {
    await this._aiVideoEditFlowService.soundAnswer(editId, answeredTaskId);
  }

  // Commits the credits and marks the edit READY; `reported` says the phone's render report came.
  @ActivityMethod()
  async finishEditV2({ editId, reported }: { editId: string; reported: boolean }) {
    return this._aiVideoEditFlowService.finish(editId, reported);
  }

  // Ends an edit that failed: `code` is the short code the poll answers as `error`, `stage` where it failed, `error` the text written
  // for the customer when the failing step wrote one. The credits are given back.
  @ActivityMethod()
  async failEditV2({ editId, code, stage, error }: { editId: string; code: string; stage: string; error?: string }) {
    return this._aiVideoEditFlowService.fail(editId, code, stage, error);
  }

  // Generates HTML canvas animations (Heavy, `html_animations` + phone capability `html_animation`) from `plan_effects`.
  @ActivityMethod()
  async planHtmlAnimationsV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planHtmlAnimations(editId);
  }

  // Decides HTML animation placement before parallel planning fan-out.
  @ActivityMethod()
  async planHtmlAnimationDecisionV2({ editId }: { editId: string }): Promise<void> {
    await this._aiVideoEditFlowService.planHtmlAnimationDecision(editId);
  }
}

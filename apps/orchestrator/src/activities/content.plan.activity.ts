// Content plan: the activities the plan's hourly tick and its jobs run. The state lives on the plan, week and day rows,
// so every method takes one object and a field can be added to it without a new activity.
import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { ApplicationFailure } from '@temporalio/activity';
import {
  PlanAiFailed,
  PlanNotConfigured,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.generator';
import {
  ContentPlanService,
  PlanJob,
} from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import { ContentPlanSetupService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.setup.service';
import { ContentPlanSessionService } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.session.service';
import {
  PlanFailureReason,
  isPlanFailureReason,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

@Injectable()
@Activity()
export class ContentPlanActivity {
  constructor(
    private _contentPlanService: ContentPlanService,
    private _contentPlanSessionService: ContentPlanSessionService,
    private _contentPlanSetupService: ContentPlanSetupService
  ) {}

  // Advances every ACTIVE plan: leftovers carried on, the week written, the roadmap topped up.
  @ActivityMethod()
  async contentPlanTick(_input: Record<string, never>) {
    return this._contentPlanService.tick(new Date());
  }

  // Runs one job: the proposal or its revision (of a session; `proposal` and `revise` are jobs queued before the setup became
  // a session, which carry the plan id and are run on the plan's session), a week, some days or one day of a week, a
  // replan of the roadmap, or the refining of an instant idea.
  @ActivityMethod()
  async contentPlanRunJob(job: PlanJob) {
    try {
      switch (job.kind) {
        case 'proposal':
          return await this._contentPlanSetupService.buildProposal(job.id, null);
        case 'revise':
          return await this._contentPlanSetupService.buildProposal(job.id, job.feedback ?? null);
        case 'week':
          return await this._contentPlanService.generateWeek(job.id);
        case 'days':
          return await this._contentPlanService.regenerateDays(job.id, job.fromDate ?? '');
        case 'day':
          return await this._contentPlanService.regenerateDay(job.id);
        case 'replan':
          return await this._contentPlanService.replan(job.id);
        case 'instant':
          return await this._contentPlanService.refineInstantIdea(job.id);
        case 'session_proposal':
          return await this._contentPlanSessionService.buildProposal(job.id, null);
        case 'session_revise':
          return await this._contentPlanSessionService.buildProposal(job.id, job.feedback ?? null);
      }
    } catch (err) {
      if (err instanceof PlanNotConfigured) {
        throw ApplicationFailure.nonRetryable(err.message, 'not_configured');
      }
      if (err instanceof PlanAiFailed) {
        throw ApplicationFailure.nonRetryable(err.message, err.reason);
      }
      throw err;
    }
  }

  // Ends a job that did not finish: the plan, week, day or session is free again and the owner is told it did not work.
  @ActivityMethod()
  async contentPlanJobFailed({
    kind,
    id,
    reason,
  }: Pick<PlanJob, 'kind' | 'id'> & { reason?: PlanFailureReason }) {
    const safeReason = isPlanFailureReason(reason) ? reason : undefined;
    switch (kind) {
      case 'proposal':
      case 'revise':
        return this._contentPlanSetupService.proposalFailed(id, safeReason);
      case 'week':
        return this._contentPlanService.weekFailed(id);
      case 'days':
        return this._contentPlanService.daysFailed(id);
      case 'day':
        return this._contentPlanService.dayFailed(id);
      case 'replan':
        return this._contentPlanService.replanFailed(id);
      case 'instant':
        return this._contentPlanService.instantFailed(id);
      case 'session_proposal':
      case 'session_revise':
        return this._contentPlanSessionService.sessionFailed(id, safeReason);
    }
  }
}

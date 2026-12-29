// Content plan job: one piece of work the owner or the tick asked for (a proposal, a week, some days, one day or a
// replan), started with a workflow id that names the job so it cannot run twice.
import {
  ApplicationFailure,
  CancellationScope,
  TimeoutFailure,
  proxyActivities,
} from '@temporalio/workflow';
import { ContentPlanActivity } from '@gitroom/orchestrator/activities/content.plan.activity';
import { PlanJob } from '@gitroom/nestjs-libraries/database/prisma/content-plan/content.plan.service';
import type { PlanFailureReason } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// Inline allowlist so the workflow bundle does not pull NestJS/Zod code into the Temporal sandbox.
const FAILURE_REASONS: ReadonlySet<string> = new Set([
  'refused',
  'timeout',
  'rate_limited',
  'overloaded',
  'cut_off',
  'invalid_output',
  'network',
  'not_configured',
  'failed',
]);

// Run each content-plan job at most once: on failure, surface a clear gentle message so the user decides to retry.
const { contentPlanRunJob } = proxyActivities<ContentPlanActivity>({
  startToCloseTimeout: '10 minute',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 1,
  },
});

// Freeing the plan, week or day is idempotent: ride out an outage of a few minutes
const { contentPlanJobFailed } = proxyActivities<ContentPlanActivity>({
  startToCloseTimeout: '2 minute',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 10,
    backoffCoefficient: 2,
    initialInterval: '10 seconds',
    maximumInterval: '2 minutes',
  },
});

const failureReasonOf = (err: unknown): PlanFailureReason | undefined => {
  const cause = (err as { cause?: unknown } | null)?.cause;
  if (cause instanceof TimeoutFailure || err instanceof TimeoutFailure) {
    return 'timeout';
  }
  const candidate =
    cause instanceof ApplicationFailure
      ? cause.type
      : err instanceof ApplicationFailure
        ? err.type
        : undefined;
  return candidate && FAILURE_REASONS.has(candidate)
    ? (candidate as PlanFailureReason)
    : undefined;
};

// One plan job. A job that fails or is cancelled is closed in a scope that cannot be cancelled, so the plan is never
// left busy.
export async function contentPlanJobWorkflow(job: PlanJob) {
  try {
    await contentPlanRunJob(job);
  } catch (err) {
    const reason = failureReasonOf(err);
    await CancellationScope.nonCancellable(() =>
      contentPlanJobFailed({
        kind: job.kind,
        id: job.id,
        ...(reason ? { reason } : {}),
      })
    );
  }
}

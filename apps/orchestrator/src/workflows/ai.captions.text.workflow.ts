import {
  ActivityFailure,
  ApplicationFailure,
  CancellationScope,
  proxyActivities,
} from '@temporalio/workflow';
import { AiCaptionsActivity } from '@gitroom/orchestrator/activities/ai.captions.activity';

// Writing is up to a few calls to the model per platform, a few platforms at a time; running it again writes the same
// set in one write
const { writeCaptionText } = proxyActivities<AiCaptionsActivity>({
  startToCloseTimeout: '10 minute',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: '1 minute',
  },
});

// Closing the job is idempotent: ride out an outage of a few minutes
const { finishCaptionText, failCaptionText } =
  proxyActivities<AiCaptionsActivity>({
    startToCloseTimeout: '2 minute',
    taskQueue: 'main',
    retry: {
      maximumAttempts: 10,
      backoffCoefficient: 2,
      initialInterval: '10 seconds',
      maximumInterval: '2 minutes',
    },
  });

// The workflow only sees the activity failure wrapper; the reason is its cause. Only an "ai_captions_stop" was written
// for the customer, anything else (a provider's answer, a timeout) is for the logs
const customerError = (err: any) => {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  return cause instanceof ApplicationFailure &&
    cause.type === 'ai_captions_stop'
    ? cause.message
    : undefined;
};

// The post text of a recording whose transcript is kept already (ai.video-captions, write later): write, mark done. A job
// that fails or is cancelled is closed in a scope that cannot be cancelled, so its credit is always given back (unless
// the texts were already written)
export async function aiCaptionsWriteTextWorkflow({
  captionId,
}: {
  captionId: string;
}) {
  try {
    await writeCaptionText({ captionId });
    await finishCaptionText({ captionId });
  } catch (err: any) {
    await CancellationScope.nonCancellable(() =>
      failCaptionText({ captionId, error: customerError(err) })
    );
  }
}

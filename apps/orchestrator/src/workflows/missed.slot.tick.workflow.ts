// Missed-slot tick: every 15 minutes, write a post for each brand slot that ended without one.
import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';
import { MissedSlotActivity } from '@gitroom/orchestrator/activities/missed.slot.activity';

// A tick reads the brands a page at a time and a slot is claimed before it is written, so running it again is safe
const { missedSlotTick } = proxyActivities<MissedSlotActivity>({
  startToCloseTimeout: '30 minute',
  retry: {
    maximumAttempts: 2,
  },
});

// Waits 15 minutes, runs the tick, and repeats; after 96 runs (a day) it starts again so the history stays small.
export async function missedSlotTickWorkflow() {
  for (let run = 0; run < 96; run += 1) {
    await sleep(15 * 60 * 1000);
    await missedSlotTick({});
  }
  await continueAsNew<typeof missedSlotTickWorkflow>();
}

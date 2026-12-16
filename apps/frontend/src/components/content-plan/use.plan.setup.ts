'use client';

// Content plan: the setup of the workspace, its `plan` session of the planning engine, shared by the tab that asks about
// the business and the tab that shows the questions and the proposal.
import { useState } from 'react';
import { useOpenPlanSession } from '@gitroom/frontend/components/content-plan/use.plan.open.session';
import { usePlanSession } from '@gitroom/frontend/components/content-plan/use.plan.session';
import { PLAN_SESSION_KIND } from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// Nothing is loaded while `wanted` is false (the plan runs). `live` is the session being worked on, `done` is true from
// the confirm until the page shows the running plan, and `pick` follows the session the owner just started.
export const usePlanSetup = (wanted: boolean) => {
  const open = useOpenPlanSession(wanted ? PLAN_SESSION_KIND : null);
  // The session the owner works on: the open one found on opening, or the one the owner starts. Its id is kept, so the
  // confirmed session (no longer "open") stays in view until the page shows the running plan.
  const [picked, setPicked] = useState<string | null>(null);
  // the plan runs: the session picked before is over, so "Start over" begins without it
  if (!wanted && picked) {
    setPicked(null);
  }
  const sessionId = wanted ? picked ?? open.data?.id ?? null : null;
  const loaded = usePlanSession(sessionId);
  const found = open.data?.id === sessionId ? open.data : undefined;
  const session = loaded.data ?? found ?? null;
  const live =
    session &&
    (session.status === 'ASKING' ||
      session.status === 'PROPOSING' ||
      session.status === 'PROPOSED')
      ? session
      : null;
  if (live && !picked) {
    setPicked(live.id);
  }
  // replaced or dropped elsewhere: follow the open one again
  if (session?.status === 'DISCARDED' && picked) {
    setPicked(null);
  }

  return {
    live,
    done: session?.status === 'DONE',
    loading: wanted && !live && !open.error && open.data === undefined && !picked,
    pick: setPicked,
  };
};

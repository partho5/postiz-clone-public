'use client';

// Content plan: the steps between the business questions (the About tab) and the running plan: each round of questions and
// the proposal, as one flow. A bar shows where the owner is, every step can be gone back to, and moving between steps
// slides. All steps stay mounted (the others hidden), so what was typed in a step is still there when the owner comes
// back to it.
import React, { FC, useMemo } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { PlanPreview } from '@gitroom/frontend/components/content-plan/plan.preview';
import { PlanRoundStep } from '@gitroom/frontend/components/content-plan/plan.setup';
import {
  PlanStep,
  PlanSteps,
} from '@gitroom/frontend/components/content-plan/plan.steps';
import {
  PlanSessionView,
  PlanView,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The flow before the plan runs, drawn with the shared steps: each round of questions, then the proposal. The step the AI
// has reached is the "front"; the owner moves with Previous, Continue or the bar. `session` has at least one round;
// `onBack` is "Previous" on the first one.
export const PlanWizard: FC<{
  plan: PlanView;
  session: PlanSessionView;
  onBack: () => void;
}> = ({ plan, session, onBack }) => {
  const t = useT();
  const rounds = session.rounds;
  const hasPlanStep =
    session.status === 'PROPOSED' || session.status === 'PROPOSING';
  const busy = !!session.busy || session.status === 'PROPOSING';
  const steps = useMemo<PlanStep[]>(
    () => [
      ...rounds.map((round, index) => ({
        key: round.id,
        label: t('plan_step_questions', {
          defaultValue: 'Question Set {{number}}',
          number: index + 1,
        }),
      })),
      ...(hasPlanStep
        ? [{ key: 'plan', label: t('plan_step_plan', 'Your plan') }]
        : []),
    ],
    [hasPlanStep, rounds, t]
  );

  return (
    <PlanSteps
      steps={steps}
      upcoming={hasPlanStep ? null : t('plan_step_plan', 'Your plan')}
      disabled={busy}
      onFirstBack={onBack}
      renderStep={(step, nav) => {
        const round = rounds.find((item) => item.id === step.key);
        return step.key === 'plan' ? (
          <PlanPreview session={session} onBack={nav.back} />
        ) : round ? (
          <PlanRoundStep plan={plan} session={session} round={round} nav={nav} />
        ) : null;
      }}
    />
  );
};

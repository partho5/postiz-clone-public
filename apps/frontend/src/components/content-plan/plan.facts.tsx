'use client';

// Content plan: the facts about the business ("About your business") that every video is written from, editable.
import React, { FC, useCallback, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  PLAN_PRIMARY_BUTTON,
  PlanGrowingText,
  PlanSection,
} from '@gitroom/frontend/components/content-plan/plan.parts';
import { ABOUT_QUESTIONS } from '@gitroom/frontend/components/content-plan/plan.setup';
import { usePlanRequest } from '@gitroom/frontend/components/content-plan/use.plan.request';
import {
  PlanFacts,
  PlanView,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// One line per entry, as the lists of the facts are edited.
const toLines = (items: string[]) => items.join('\n');
const fromLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

// What the owner edits: the lists are text with one entry per line. The video length is a setting of the videos and is
// changed on the Content Plan tab.
type FactsDraft = Record<
  Exclude<keyof PlanFacts, 'videoSeconds'>,
  string
>;

const draftOf = ({ videoSeconds, ...facts }: PlanFacts): FactsDraft => ({
  ...facts,
  usp: facts.usp ?? '',
  idealCustomer: facts.idealCustomer ?? '',
  problems: toLines(facts.problems),
  objections: toLines(facts.objections),
});

const factsOf = (
  draft: FactsDraft,
  videoSeconds: PlanFacts['videoSeconds']
): PlanFacts => ({
  whatWeDo: draft.whatWeDo.trim(),
  usp: draft.usp.trim(),
  audience: draft.audience.trim(),
  idealCustomer: draft.idealCustomer.trim(),
  problems: fromLines(draft.problems),
  solution: draft.solution.trim(),
  objections: fromLines(draft.objections),
  tone: draft.tone.trim(),
  videoSeconds,
});

// The label and the example of the setup's question, so a fact is asked for here in the words it was first asked in.
const asked = (key: (typeof ABOUT_QUESTIONS)[number]['key']) =>
  ABOUT_QUESTIONS.find((question) => question.key === key)!;

// The fields of the form in the order they are read. The setup has no question for the last three.
const FIELDS: {
  fact: keyof FactsDraft;
  key: string;
  label: string;
  example: string;
  list?: boolean;
  max?: number;
}[] = [
  { ...asked('business'), fact: 'whatWeDo', max: 2000 },
  { ...asked('usp'), fact: 'usp', max: 2000 },
  { ...asked('problem'), fact: 'problems', list: true },
  {
    fact: 'solution',
    key: 'solution',
    label: 'How do you solve it?',
    example: 'Example: We stitch every bag by hand from thick leather.',
    max: 2000,
  },
  { ...asked('audience'), fact: 'audience', max: 2000 },
  { ...asked('idealCustomer'), fact: 'idealCustomer', max: 2000 },
  {
    fact: 'objections',
    key: 'objections',
    label: 'What do people worry about before buying?',
    example: 'Example: Is it worth the price?',
    list: true,
  },
  {
    fact: 'tone',
    key: 'tone',
    label: 'How should your videos sound?',
    example: 'Example: Warm and simple, without sales talk.',
    max: 500,
  },
];

// The form of the facts with Save. It starts again when the saved facts change.
const PlanFactsForm: FC<{ plan: PlanView; facts: PlanFacts }> = ({
  plan,
  facts,
}) => {
  const t = useT();
  const { send, pending } = usePlanRequest();
  const [draft, setDraft] = useState<FactsDraft>(() => draftOf(facts));
  const disabled = pending || !!plan.busy || !plan.canEdit;
  const changed =
    JSON.stringify(factsOf(draft, facts.videoSeconds)) !==
    JSON.stringify(factsOf(draftOf(facts), facts.videoSeconds));

  const save = useCallback(() => {
    return send('PUT', '/content-plan/facts', {
      facts: factsOf(draft, facts.videoSeconds),
    });
  }, [draft, facts.videoSeconds, send]);

  return (
    <PlanSection title={t('plan_about_title', 'About your business')}>
      {FIELDS.map((field) => (
        <div key={field.fact} className="flex flex-col">
          <PlanGrowingText
            label={t(`plan_about_${field.key}`, field.label)}
            name={`planFact_${field.fact}`}
            data-testid={`plan-fact-${field.key}`}
            disableForm={true}
            disabled={disabled}
            dir="auto"
            placeholder={t(`plan_about_${field.key}_example`, field.example)}
            value={draft[field.fact]}
            maxLength={field.max}
            className="!min-h-[88px] w-full"
            onChange={(event) =>
              setDraft((held) => ({ ...held, [field.fact]: event.target.value }))
            }
          />
          {field.list && (
            <div className="text-newTextColor/60 text-[15px]">
              {t('plan_fact_one_per_line', 'One entry per line')}
            </div>
          )}
        </div>
      ))}
      {plan.canEdit && (
        <div className="flex">
          <Button
            loading={pending}
            disabled={disabled || !changed}
            onClick={save}
            data-testid="plan-fact-save"
            className={PLAN_PRIMARY_BUTTON}
          >
            {t('plan_save', 'Save')}
          </Button>
        </div>
      )}
    </PlanSection>
  );
};

// The "About your business" block; nothing while the plan holds no facts. A video length saved elsewhere does not start
// the form again, so what was typed here stays.
export const PlanFactsEditor: FC<{ plan: PlanView }> = ({ plan }) =>
  plan.facts ? (
    <PlanFactsForm
      key={JSON.stringify(draftOf(plan.facts))}
      plan={plan}
      facts={plan.facts}
    />
  ) : null;

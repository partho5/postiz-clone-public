'use client';

// Content plan: the setup steps. The owner first tells about the business; then each round shows what the AI understood
// (one editable text), its questions, and the choice to go on or to see the plan. Every step can be gone back to: it
// shows what was entered, and changing it changes the steps after it.
import React, { FC, useCallback, useState } from 'react';
import { useSWRConfig } from 'swr';
import { Button } from '@gitroom/react/form/button';
import { Textarea } from '@gitroom/react/form/textarea';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  PLAN_PRIMARY_BUTTON,
  PlanChangeNote,
  PlanFailed,
  PlanThinking,
} from '@gitroom/frontend/components/content-plan/plan.parts';
import { PlanRoundForm } from '@gitroom/frontend/components/content-plan/plan.round.form';
import { PlanStepNav } from '@gitroom/frontend/components/content-plan/plan.steps';
import { usePlanSessionRequest } from '@gitroom/frontend/components/content-plan/use.plan.session.request';
import { CONTENT_PLAN_KEY } from '@gitroom/frontend/components/content-plan/use.content.plan';
import {
  DEFAULT_VIDEOS_PER_WEEK,
  LIMITS,
  PLAN_ABOUT_KEYS,
  PLAN_SESSION_KIND,
  PlanAbout,
  PlanAnswer,
  PlanSessionRoundView,
  PlanSessionView,
  PlanSetupOptions,
  PlanView,
  VIDEOS_PER_WEEK,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The longest answer to one guided question (the server's limit).
const ABOUT_MAX = 2000;

// The guided questions of the first step, in the order a new owner answers them. `business` is the session's first text;
// the others go with it as the setup's `about` option. Only `business` and `audience` must be filled to start.
const ABOUT_QUESTIONS: {
  key: 'business' | (typeof PLAN_ABOUT_KEYS)[number];
  label: string;
  example: string;
  required?: boolean;
}[] = [
  {
    key: 'business',
    label: 'What does your business do?',
    example: 'Example: We make handmade leather bags and sell them online.',
    required: true,
  },
  {
    key: 'usp',
    label: 'What makes you different from others?',
    example: 'Example: Every bag is stitched by hand and we repair it free for 10 years.',
  },
  {
    key: 'problem',
    label: 'What problem do you solve?',
    example: 'Example: Cheap bags break within a year and people keep buying new ones.',
  },
  {
    key: 'audience',
    label: 'Who do you solve it for?',
    example: 'Example: Office workers who carry a laptop every day.',
    required: true,
  },
  {
    key: 'idealCustomer',
    label: 'Describe your ideal customer',
    example:
      'Example: 30 to 45 years old, works in an office, buys few things but wants them to last, shops on Instagram.',
  },
  {
    key: 'other',
    label: 'Anything else that matters for your content?',
    example: 'Example: We never show prices in videos. We speak in a warm, simple way.',
  },
];

// The answers as they are sent and compared: trimmed, the empty ones left out.
const cleanAbout = (about: PlanAbout): PlanAbout =>
  Object.fromEntries(
    PLAN_ABOUT_KEYS.map((key) => [key, about[key]?.trim() ?? ''] as const).filter(([, answer]) => !!answer)
  );

// The first step: the guided questions about the business, and the button that starts the AI's questions. Gone back to,
// it shows the answers and goes on without asking again when nothing changed. `session` is the plan's open session, null
// before there is one; `onStarted` gets the id of the session a start made.
export const PlanStartStep: FC<{
  plan: PlanView;
  session: PlanSessionView | null;
  nav: PlanStepNav;
  onStarted: (id: string) => void;
}> = ({ plan, session, nav, onStarted }) => {
  const t = useT();
  const { start: open, pending } = usePlanSessionRequest();
  const { mutate } = useSWRConfig();
  const startedAbout = (session?.options as Partial<PlanSetupOptions> | null)?.about ?? {};
  const [sourceText, setSourceText] = useState(
    session?.sourceText ?? plan.sourceText ?? plan.prefill
  );
  const [about, setAbout] = useState<PlanAbout>(startedAbout);
  const working = pending || !!session?.busy || session?.status === 'PROPOSING';
  const started = !!session && session.rounds.length > 0;
  const changed =
    started &&
    (sourceText.trim() !== (session?.sourceText ?? '').trim() ||
      JSON.stringify(cleanAbout(about)) !== JSON.stringify(cleanAbout(startedAbout)));
  // A start needs what the business does and who it is for; a session started before the questions goes on as it is.
  const starting = !started || changed;
  const ready = !!sourceText.trim() && (!starting || !!about.audience?.trim());

  const start = useCallback(async () => {
    const view = await open({
      kind: PLAN_SESSION_KIND,
      sourceText: sourceText.trim(),
      options: { about: cleanAbout(about) },
    });
    if (view) {
      onStarted(view.id);
    } else {
      await mutate(CONTENT_PLAN_KEY);
    }
  }, [about, mutate, onStarted, open, sourceText]);

  if (!plan.canEdit) {
    return (
      <div className="text-newTextColor/70">
        {t(
          'plan_setup_read_only',
          'There is no content plan yet. Ask an admin to set it up.'
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="text-newTextColor/70 text-[15px]">
        {t(
          'plan_about_intro',
          'Answer in your own words. Short answers are fine. Questions with * are needed to start; the AI asks about anything that is missing.'
        )}
      </div>
      {ABOUT_QUESTIONS.map((question) => (
        <Textarea
          key={question.key}
          label={`${t(`plan_about_${question.key}`, question.label)}${question.required ? ' *' : ''}`}
          name={`planAbout_${question.key}`}
          data-testid={`plan-about-${question.key}`}
          disableForm={true}
          disabled={working}
          dir="auto"
          placeholder={t(`plan_about_${question.key}_example`, question.example)}
          value={question.key === 'business' ? sourceText : about[question.key] ?? ''}
          maxLength={question.key === 'business' ? LIMITS.sourceText : ABOUT_MAX}
          className="!min-h-[88px] w-full"
          onChange={(event) =>
            question.key === 'business'
              ? setSourceText(event.target.value)
              : setAbout((held) => ({ ...held, [question.key]: event.target.value }))
          }
        />
      ))}
      {changed && (
        <PlanChangeNote
          text={t(
            'plan_change_next_questions',
            'If you change this, the next questions will change.'
          )}
        />
      )}
      {working ? (
        <PlanThinking kind="start" />
      ) : (
        <div className="flex">
          <Button
            onClick={starting ? start : nav.next}
            disabled={!ready}
            data-testid="plan-about-start"
            className={PLAN_PRIMARY_BUTTON}
          >
            {!starting
              ? t('plan_continue', 'Continue')
              : t('plan_start', 'Start')}
            <span aria-hidden="true" className="ms-[8px] inline-block rtl:rotate-180">
              →
            </span>
          </Button>
        </div>
      )}
    </div>
  );
};

// One round: what the AI understood, its questions, the videos per week (on the last round), and the ways on. The round
// itself is the shared `PlanRoundForm`; this adds what only the setup has: the videos per week and the calls it makes.
export const PlanRoundStep: FC<{
  plan: PlanView;
  session: PlanSessionView;
  round: PlanSessionRoundView;
  nav: PlanStepNav;
}> = ({ plan, session, round, nav }) => {
  const t = useT();
  const { act, pending } = usePlanSessionRequest();
  const isLatest = round.id === session.round?.id;
  const chosen = (session.options as Partial<PlanSetupOptions> | null)?.videosPerWeek;
  const [videosPerWeek, setVideosPerWeek] = useState<number>(
    chosen || plan.videosPerWeek || DEFAULT_VIDEOS_PER_WEEK
  );
  const [writingPlan, setWritingPlan] = useState(false);
  const proposing = session.status === 'PROPOSING';
  const working = pending || !!session.busy || proposing;
  const disabled = working || !session.canEdit;

  const next = useCallback(
    async (summary: string, answers: PlanAnswer[]) => {
      setWritingPlan(false);
      await act(session.id, 'answer', { roundId: round.id, summary, answers });
    },
    [act, round.id, session.id]
  );

  const showPlan = useCallback(
    async (summary: string, answers: PlanAnswer[]) => {
      setWritingPlan(true);
      const answer = await act(session.id, 'propose', {
        summary,
        answers,
        options: { videosPerWeek },
      });
      if (answer) {
        nav.next?.();
      }
    },
    [act, nav, session.id, videosPerWeek]
  );

  return (
    <PlanRoundForm
      round={round}
      summary={round.summary}
      summaryName={`planDirection${round.index}`}
      summaryMax={LIMITS.direction}
      resultLabel={t('plan_show_plan', 'Show me the plan')}
      isLatest={isLatest}
      canEdit={session.canEdit}
      busy={working}
      nav={nav}
      onContinue={next}
      onResult={showPlan}
      extrasChanged={videosPerWeek !== (chosen ?? plan.videosPerWeek)}
      failure={
        session.notice === 'proposal_failed' && isLatest ? (
          <PlanFailed
            text={t(
              'plan_proposal_failed',
              'The plan could not be written. Please try again.'
            )}
          />
        ) : null
      }
      extras={
        isLatest && (
          <div className="flex flex-col gap-[6px]">
            <div className="text-[17px] font-[600]">
              {t('plan_videos_per_week', 'Videos per week')}
            </div>
            <select
              value={videosPerWeek}
              disabled={disabled}
              aria-label={t('plan_videos_per_week', 'Videos per week')}
              onChange={(event) => setVideosPerWeek(Number(event.target.value))}
              className="bg-newBgColorInner h-[56px] border-2 border-newTextColor/15 rounded-[14px] px-[14px] text-[17px] text-textColor w-full sm:w-[160px] focus:border-btnPrimary outline-none"
            >
              {VIDEOS_PER_WEEK.map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
            <div className="text-newTextColor/60 text-[15px]">
              {t(
                'plan_videos_per_week_help',
                'How many videos can you make a week? You can change this later; it applies from the next week.'
              )}
            </div>
          </div>
        )
      }
      thinking={
        <PlanThinking kind={writingPlan || proposing ? 'proposal' : 'round'} />
      }
    />
  );
};

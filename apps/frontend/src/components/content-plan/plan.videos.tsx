'use client';

// Content plan: how many videos a week the plan makes and how long each one is. A new value applies from the next week.
import React, { FC, useCallback, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  PLAN_PRIMARY_BUTTON,
  PLAN_SELECT,
  PlanSection,
} from '@gitroom/frontend/components/content-plan/plan.parts';
import { usePlanRequest } from '@gitroom/frontend/components/content-plan/use.plan.request';
import {
  PlanFacts,
  PlanView,
  VIDEO_SECONDS,
  VIDEOS_PER_WEEK,
} from '@gitroom/nestjs-libraries/dtos/content-plan/content.plan.schema';

// The videos-per-week control: a select with Save, or the plain number for a member who cannot change it.
const PlanVideosForm: FC<{ plan: PlanView }> = ({ plan }) => {
  const t = useT();
  const { send, pending } = usePlanRequest();
  const [videosPerWeek, setVideosPerWeek] = useState<number>(plan.videosPerWeek);

  const save = useCallback(() => {
    return send('PUT', '/content-plan/videos-per-week', { videosPerWeek });
  }, [send, videosPerWeek]);

  return (
    <PlanSection title={t('plan_videos_per_week', 'Videos per week')}>
      {plan.canEdit ? (
        <div className="flex flex-col sm:flex-row gap-[12px]">
          <select
            value={videosPerWeek}
            disabled={pending || !!plan.busy}
            aria-label={t('plan_videos_per_week', 'Videos per week')}
            onChange={(event) => setVideosPerWeek(Number(event.target.value))}
            className={PLAN_SELECT}
          >
            {VIDEOS_PER_WEEK.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
          <Button
            loading={pending}
            disabled={pending || !!plan.busy || videosPerWeek === plan.videosPerWeek}
            onClick={save}
            className={PLAN_PRIMARY_BUTTON}
          >
            {t('plan_save', 'Save')}
          </Button>
        </div>
      ) : (
        <div>
          {t('plan_videos_a_week', {
            defaultValue: '{{videos}} videos a week',
            videos: plan.videosPerWeek,
          })}
        </div>
      )}
      <div className="text-newTextColor/60 text-[15px]">
        {t('plan_applies_next_week', 'Applies from next week')}
      </div>
    </PlanSection>
  );
};

// The video-length control: a select with Save, or the plain length for a member who cannot change it. The length is
// held with the facts about the business, so it is saved with them.
const PlanLengthForm: FC<{ plan: PlanView; facts: PlanFacts }> = ({
  plan,
  facts,
}) => {
  const t = useT();
  const { send, pending } = usePlanRequest();
  const [videoSeconds, setVideoSeconds] = useState<PlanFacts['videoSeconds']>(
    facts.videoSeconds
  );
  const lengthOf = (seconds: number) =>
    t('plan_seconds', { defaultValue: '{{seconds}} seconds', seconds });

  const save = useCallback(() => {
    return send('PUT', '/content-plan/facts', {
      facts: { ...facts, videoSeconds },
    });
  }, [facts, send, videoSeconds]);

  return (
    <PlanSection title={t('plan_fact_length', 'Video length')}>
      {plan.canEdit ? (
        <div className="flex flex-col sm:flex-row gap-[12px]">
          <select
            value={videoSeconds}
            disabled={pending || !!plan.busy}
            aria-label={t('plan_fact_length', 'Video length')}
            data-testid="plan-video-length"
            onChange={(event) =>
              setVideoSeconds(
                Number(event.target.value) as PlanFacts['videoSeconds']
              )
            }
            className={PLAN_SELECT}
          >
            {VIDEO_SECONDS.map((seconds) => (
              <option key={seconds} value={seconds}>
                {lengthOf(seconds)}
              </option>
            ))}
          </select>
          <Button
            loading={pending}
            disabled={pending || !!plan.busy || videoSeconds === facts.videoSeconds}
            onClick={save}
            data-testid="plan-video-length-save"
            className={PLAN_PRIMARY_BUTTON}
          >
            {t('plan_save', 'Save')}
          </Button>
        </div>
      ) : (
        <div>{lengthOf(facts.videoSeconds)}</div>
      )}
      <div className="text-newTextColor/60 text-[15px]">
        {t(
          'plan_fact_length_help',
          'A new length applies from the next week that is written.'
        )}
      </div>
    </PlanSection>
  );
};

// The two blocks; each is drawn again from the saved value when that changes.
export const PlanVideos: FC<{ plan: PlanView }> = ({ plan }) => (
  <>
    <PlanVideosForm key={plan.videosPerWeek} plan={plan} />
    {plan.facts && (
      <PlanLengthForm
        key={`length-${plan.facts.videoSeconds}`}
        plan={plan}
        facts={plan.facts}
      />
    )}
  </>
);

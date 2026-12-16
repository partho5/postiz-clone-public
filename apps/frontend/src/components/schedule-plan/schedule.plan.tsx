'use client';

// Schedule Plan: the tab of the plan page where the owner sets the weekly posting rhythm once (days, and posting times
// for each day). Every scheduled post, from the web or the phone, then takes the next free time of it.
import React, { FC, useCallback, useMemo, useState } from 'react';
import { useSWRConfig } from 'swr';
import clsx from 'clsx';
import { Button } from '@gitroom/react/form/button';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  PLAN_OUTLINE_BUTTON,
  PLAN_PRIMARY_BUTTON,
  PlanChangeNote,
  PlanSection,
} from '@gitroom/frontend/components/content-plan/plan.parts';
import { useContentPlan } from '@gitroom/frontend/components/content-plan/use.content.plan';
import {
  SCHEDULE_PLAN_KEY,
  useSchedulePlan,
} from '@gitroom/frontend/components/schedule-plan/use.schedule.plan';
import {
  SCHEDULE_PLAN_DAYS,
  SCHEDULE_PLAN_MAX_TIMES,
  SchedulePlan,
  SchedulePlanView,
} from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';

// The plan as the form holds it: each ticked day and its times (minutes after midnight), in the order they were added.
type Draft = Record<number, number[]>;

// A time a ticked day starts with, and the step "Add time" moves on from the day's last time.
const FIRST_TIME = 10 * 60;
const ADD_STEP = 60;
const EVENING = 19 * 60;

// The one-click starts. Each fills the form; nothing is stored until Save.
const PRESETS: { key: string; label: string; days: Draft }[] = [
  { key: 'once_week', label: 'Once a week', days: { 3: [EVENING] } },
  { key: 'twice_week', label: 'Twice a week', days: { 0: [10 * 60], 4: [21 * 60] } },
  {
    key: 'every_other_day',
    label: 'Every other day',
    days: { 0: [EVENING], 1: [EVENING], 3: [EVENING], 5: [EVENING] },
  },
  {
    key: 'daily',
    label: 'Daily',
    days: Object.fromEntries(SCHEDULE_PLAN_DAYS.map((day) => [day, [EVENING]])),
  },
];

const draftOf = (plan: SchedulePlan | null): Draft =>
  Object.fromEntries((plan?.days ?? []).map((entry) => [entry.day, [...entry.times]]));

// The form as it is sent and compared: the ticked days in order, each with its times once each and in order.
const planOf = (draft: Draft): SchedulePlan => ({
  days: SCHEDULE_PLAN_DAYS.filter((day) => draft[day]?.length).map((day) => ({
    day,
    times: [...new Set(draft[day])].sort((a, b) => a - b),
  })),
});

// "HH:mm" of a time and back, as the time field reads and writes it.
const toField = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const fromField = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number);
  return Number.isInteger(hours) && Number.isInteger(minutes) ? hours * 60 + minutes : null;
};

// The day's name in the reader's language (2026-12-13 is a Sunday, day 0).
const dayName = (day: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2026, 11, 13 + day))
  );

// The form with its presets, days, times, notes and Save. It starts again when the saved plan changes.
const SchedulePlanForm: FC<{ view: SchedulePlanView }> = ({ view }) => {
  const t = useT();
  const fetch = useFetch();
  const { show } = useToaster();
  const { mutate } = useSWRConfig();
  const { data: contentPlan } = useContentPlan();
  const [draft, setDraft] = useState<Draft>(() => draftOf(view.plan));
  const [saving, setSaving] = useState(false);
  const disabled = saving || !view.canEdit;

  const cleaned = useMemo(() => planOf(draft), [draft]);
  const changed = JSON.stringify(cleaned) !== JSON.stringify(planOf(draftOf(view.plan)));
  const timesAWeek = cleaned.days.reduce((sum, entry) => sum + entry.times.length, 0);
  const crowded = cleaned.days.filter((entry) => entry.times.length > view.postsPerDay);
  const videosPerWeek =
    contentPlan?.status === 'ACTIVE' ? contentPlan.videosPerWeek : 0;

  const toggleDay = (day: number) =>
    setDraft((held) => {
      const { [day]: ticked, ...rest } = held;
      return ticked ? rest : { ...held, [day]: [FIRST_TIME] };
    });

  const addTime = (day: number) =>
    setDraft((held) => {
      const times = held[day] ?? [];
      const last = times.length ? Math.max(...times) : FIRST_TIME - ADD_STEP;
      return { ...held, [day]: [...times, (last + ADD_STEP) % (24 * 60)] };
    });

  // Removing a day's last time unticks the day.
  const removeTime = (day: number, index: number) =>
    setDraft((held) => {
      const times = held[day].filter((_, at) => at !== index);
      const { [day]: _removed, ...rest } = held;
      return times.length ? { ...held, [day]: times } : rest;
    });

  const editTime = (day: number, index: number, value: string) => {
    const minutes = fromField(value);
    if (minutes === null) {
      return;
    }
    setDraft((held) => ({
      ...held,
      [day]: held[day].map((time, at) => (at === index ? minutes : time)),
    }));
  };

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const response = await fetch(SCHEDULE_PLAN_KEY, {
        method: 'PUT',
        body: JSON.stringify(cleaned),
      });
      if (!response.ok) {
        show(t('schedule_plan_not_saved', 'The schedule could not be saved. Please try again.'), 'warning');
        return;
      }
      await mutate(SCHEDULE_PLAN_KEY, await response.json(), { revalidate: false });
      show(t('schedule_plan_saved', 'Schedule saved'), 'success');
    } catch {
      show(t('schedule_plan_not_saved', 'The schedule could not be saved. Please try again.'), 'warning');
    } finally {
      setSaving(false);
    }
  }, [cleaned, fetch, mutate, show, t]);

  return (
    <div className="flex flex-col gap-[16px]" data-testid="schedule-plan">
      {!view.canEdit && (
        <PlanChangeNote
          text={t('schedule_plan_read_only', 'Only an admin can change the posting schedule.')}
        />
      )}
      <PlanSection title={t('schedule_plan_presets', 'Quick start')}>
        <div className="text-newTextColor/70 text-[15px]">
          {t(
            'schedule_plan_presets_help',
            'Pick how often you want to post. You can change any day or time after this.'
          )}
        </div>
        <div className="flex flex-wrap gap-[8px]">
          {PRESETS.map((preset) => (
            <Button
              key={preset.key}
              disabled={disabled}
              data-testid={`schedule-plan-preset-${preset.key}`}
              onClick={() => setDraft(preset.days)}
              className={PLAN_OUTLINE_BUTTON}
            >
              {t(`schedule_plan_preset_${preset.key}`, preset.label)}
            </Button>
          ))}
        </div>
      </PlanSection>

      <PlanSection title={t('schedule_plan_week', 'Your posting week')}>
        <div className="flex flex-col divide-y divide-newTextColor/10">
          {SCHEDULE_PLAN_DAYS.map((day) => {
            const times = draft[day];
            return (
              <div
                key={day}
                className="flex flex-col sm:flex-row sm:items-start gap-[10px] py-[12px]"
                data-testid={`schedule-plan-day-${day}`}
              >
                <label className="flex items-center gap-[10px] min-h-[44px] sm:w-[180px] shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!times}
                    disabled={disabled}
                    onChange={() => toggleDay(day)}
                    data-testid={`schedule-plan-day-toggle-${day}`}
                    className="w-[20px] h-[20px] accent-btnPrimary cursor-pointer"
                  />
                  <span className={clsx('text-[16px]', times ? 'font-[600]' : 'text-newTextColor/60')}>
                    {dayName(day)}
                  </span>
                </label>
                {times && (
                  <div className="flex flex-wrap items-center gap-[8px]">
                    {times.map((time, index) => (
                      <div
                        key={index}
                        className="flex items-center h-[44px] rounded-[10px] border border-newTextColor/25 bg-newFieldBg focus-within:border-btnPrimary"
                      >
                        <input
                          type="time"
                          step={60}
                          value={toField(time)}
                          disabled={disabled}
                          aria-label={`${dayName(day)} ${toField(time)}`}
                          onChange={(event) => editTime(day, index, event.target.value)}
                          data-testid={`schedule-plan-time-${day}-${index}`}
                          className="h-full bg-transparent ps-[12px] pe-[4px] text-[15px] text-newTextColor outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => removeTime(day, index)}
                          aria-label={t('schedule_plan_remove_time', 'Remove this time')}
                          data-testid={`schedule-plan-remove-time-${day}-${index}`}
                          className="h-full px-[10px] text-newTextColor/60 hover:text-red-400 disabled:opacity-50"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                    {times.length < SCHEDULE_PLAN_MAX_TIMES && (
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => addTime(day)}
                        data-testid={`schedule-plan-add-time-${day}`}
                        className="h-[44px] px-[14px] rounded-[10px] border border-dashed border-btnPrimary/60 text-[14px] font-[600] text-newTextColor hover:bg-btnPrimary/10 disabled:opacity-50"
                      >
                        + {t('schedule_plan_add_time', 'Add time')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="text-newTextColor/60 text-[14px]" data-testid="schedule-plan-timezone">
          {t('schedule_plan_timezone', 'Times are in your workspace time zone: {{timezone}}.', {
            timezone: view.timezone,
          })}
        </div>
      </PlanSection>

      {timesAWeek === 0 && (
        <div className="text-newTextColor/70 text-[15px]" data-testid="schedule-plan-empty-note">
          {t(
            'schedule_plan_empty_note',
            'No day is ticked, so each channel uses its own posting times.'
          )}
        </div>
      )}
      {timesAWeek > 0 && view.postsPerDay === 0 && (
        <div className="text-newTextColor/70 text-[15px]" data-testid="schedule-plan-no-posting-note">
          {t(
            'schedule_plan_no_posting_note',
            'Your plan does not include posting yet. When it does, posts follow this schedule.'
          )}
        </div>
      )}
      {view.postsPerDay > 0 && crowded.length > 0 && (
        <div className="text-newTextColor/70 text-[15px]" data-testid="schedule-plan-crowded-note">
          {t(
            'schedule_plan_crowded_note',
            'Your plan allows {{count}} posts a day. On {{days}}, only the first {{count}} times are used.',
            {
              count: view.postsPerDay,
              days: crowded.map((entry) => dayName(entry.day)).join(', '),
            }
          )}
        </div>
      )}
      {timesAWeek > 0 && videosPerWeek > timesAWeek && (
        <div className="text-newTextColor/70 text-[15px]" data-testid="schedule-plan-fewer-note">
          {t(
            'schedule_plan_fewer_note',
            'Your content plan makes {{videos}} videos a week, and this schedule has {{times}} times a week. Extra posts go to the next free time.',
            { videos: videosPerWeek, times: timesAWeek }
          )}
        </div>
      )}

      {view.canEdit && (
        <div className="flex">
          <Button
            onClick={save}
            disabled={!changed || saving}
            loading={saving}
            data-testid="schedule-plan-save"
            className={PLAN_PRIMARY_BUTTON}
          >
            {t('schedule_plan_save', 'Save')}
          </Button>
        </div>
      )}
    </div>
  );
};

// The Schedule Plan tab: the form once the plan is loaded.
export const SchedulePlanComponent: FC = () => {
  const t = useT();
  const { data, error, isLoading } = useSchedulePlan();

  if (isLoading) {
    return <LoadingComponent />;
  }
  if (error || !data) {
    return (
      <div className="text-red-400">
        {t('schedule_plan_unavailable', 'The posting schedule could not be loaded.')}
      </div>
    );
  }
  return <SchedulePlanForm key={JSON.stringify(data.plan)} view={data} />;
};

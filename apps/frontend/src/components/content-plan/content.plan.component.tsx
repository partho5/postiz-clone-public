'use client';

// Content plan: the plan page. Three tabs: "About your business" holds what the videos are written from (the guided
// questions of a new owner, later the form that edits the answers); "Content Plan" shows the questions, the proposal or
// the running plan; "Schedule Plan" is the weekly posting rhythm. The open tab is in the URL (`?tab=`), so a link can
// open any of them. Without one, the page opens on Content Plan, or on About while there is nothing about the business.
import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import { usePathname, useSearchParams } from 'next/navigation';
import { Button } from '@gitroom/react/form/button';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { PlanActive } from '@gitroom/frontend/components/content-plan/plan.active';
import { PlanFactsEditor } from '@gitroom/frontend/components/content-plan/plan.facts';
import {
  PLAN_PRIMARY_BUTTON,
  PlanThinking,
} from '@gitroom/frontend/components/content-plan/plan.parts';
import { PlanStartStep } from '@gitroom/frontend/components/content-plan/plan.setup';
import { PlanWizard } from '@gitroom/frontend/components/content-plan/plan.wizard';
import { useContentPlan } from '@gitroom/frontend/components/content-plan/use.content.plan';
import { usePlanSetup } from '@gitroom/frontend/components/content-plan/use.plan.setup';
import { SchedulePlanComponent } from '@gitroom/frontend/components/schedule-plan/schedule.plan';

const TABS = [
  { key: 'about', label: 'About your business' },
  { key: 'content', label: 'Content Plan' },
  { key: 'schedule', label: 'Schedule Plan' },
] as const;
type PlanTab = (typeof TABS)[number]['key'];

// The page: its tabs and the open one.
export const ContentPlanComponent: FC = () => {
  const t = useT();
  const router = useWorkspaceRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: plan, error, isLoading } = useContentPlan();
  const running = !!plan && plan.status === 'ACTIVE' && plan.busy !== 'proposal';
  const { live, done, loading, pick } = usePlanSetup(!!plan && !running);
  const waiting = isLoading || loading;
  const asked = !!live?.rounds.length;
  const tab: PlanTab | null =
    TABS.find(({ key }) => key === searchParams.get('tab'))?.key ??
    (waiting
      ? null
      : plan && plan.canEdit && !running && !done && !asked
      ? 'about'
      : 'content');
  // The tab on screen now, null once the page is left: Start answers after the AI, and by then the owner may be elsewhere.
  const shown = useRef(tab);
  useEffect(() => {
    shown.current = tab;
    return () => {
      shown.current = null;
    };
  }, [tab]);
  // A tab is drawn from its first visit on and then only hidden, so what was typed in it is still there.
  const [seen, setSeen] = useState<PlanTab[]>([]);
  if (tab && !seen.includes(tab)) {
    setSeen([...seen, tab]);
  }

  const open = useCallback(
    (key: PlanTab) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set('tab', key);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  // What a tab of the content plan shows while there is no plan to show it from.
  const notYet = waiting ? (
    <LoadingComponent />
  ) : error || !plan ? (
    <div className="text-red-400">
      {t('plan_unavailable', 'The content plan could not be loaded.')}
    </div>
  ) : done ? (
    // confirmed: the page is about to show the running plan
    <PlanThinking />
  ) : null;

  const about =
    notYet ??
    (running ? (
      <PlanFactsEditor plan={plan!} />
    ) : (
      <PlanStartStep
        plan={plan!}
        session={live}
        nav={{ next: asked ? () => open('content') : undefined }}
        onStarted={(id) => {
          pick(id);
          if (shown.current === 'about') {
            open('content');
          }
        }}
      />
    ));

  const content =
    notYet ??
    (running ? (
      <PlanActive plan={plan!} onStartOver={() => open('about')} />
    ) : live && asked ? (
      <PlanWizard plan={plan!} session={live} onBack={() => open('about')} />
    ) : live?.busy ? (
      <PlanThinking kind="start" />
    ) : (
      <div className="flex flex-col items-start gap-[12px]">
        <div className="text-newTextColor/70">
          {plan!.canEdit
            ? t(
                'plan_about_needed',
                'Your content plan is made from what you tell about your business.'
              )
            : t(
                'plan_setup_read_only',
                'There is no content plan yet. Ask an admin to set it up.'
              )}
        </div>
        {plan!.canEdit && (
          <Button
            onClick={() => open('about')}
            data-testid="plan-open-about"
            className={PLAN_PRIMARY_BUTTON}
          >
            {t('plan_about_open', 'Tell us about your business')}
          </Button>
        )}
      </div>
    ));

  return (
    <div className="flex flex-col gap-[16px] max-w-[1200px]">
      <div role="tablist" className="flex flex-wrap gap-[8px]">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            data-testid={`plan-tab-${key}`}
            onClick={() => open(key)}
            className={clsx(
              'min-h-[44px] rounded-full border px-[20px] text-[15px]',
              tab === key
                ? 'border-btnPrimary bg-btnPrimary text-white font-[600]'
                : 'border-newTableBorder text-textItemBlur'
            )}
          >
            {t(`plan_tab_${key}`, label)}
          </button>
        ))}
      </div>
      {!tab && <LoadingComponent />}
      {seen.includes('about') && (
        <div role="tabpanel" hidden={tab !== 'about'}>
          {about}
        </div>
      )}
      {seen.includes('content') && (
        <div role="tabpanel" hidden={tab !== 'content'}>
          {content}
        </div>
      )}
      {tab === 'schedule' && (
        <div role="tabpanel">
          <SchedulePlanComponent />
        </div>
      )}
    </div>
  );
};

'use client';

// Content plan: the plan page. Two tabs: "Content Plan" shows the step the workspace's plan is in (the setup, the
// proposal to confirm, or the running plan); "Schedule Plan" is the weekly posting rhythm. The open tab is in the URL
// (`?tab=schedule`), so a link can open either.
import React, { FC, useCallback } from 'react';
import clsx from 'clsx';
import { usePathname, useSearchParams } from 'next/navigation';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { PlanActive } from '@gitroom/frontend/components/content-plan/plan.active';
import { PlanWizard } from '@gitroom/frontend/components/content-plan/plan.wizard';
import { useContentPlan } from '@gitroom/frontend/components/content-plan/use.content.plan';
import { SchedulePlanComponent } from '@gitroom/frontend/components/schedule-plan/schedule.plan';

const TABS = [
  { key: 'content', label: 'Content Plan' },
  { key: 'schedule', label: 'Schedule Plan' },
] as const;
type PlanTab = (typeof TABS)[number]['key'];

// The Content Plan tab: the plan of the workspace, drawn by its status.
const ContentPlanTab: FC = () => {
  const t = useT();
  const { data: plan, error, isLoading } = useContentPlan();

  if (isLoading) {
    return <LoadingComponent />;
  }
  if (error || !plan) {
    return (
      <div className="text-red-400">
        {t('plan_unavailable', 'The content plan could not be loaded.')}
      </div>
    );
  }

  return plan.status === 'ACTIVE' && plan.busy !== 'proposal' ? (
    <div className="plan-step plan-in-next">
      <PlanActive plan={plan} />
    </div>
  ) : (
    <PlanWizard plan={plan} />
  );
};

// The page: its tabs and the open one.
export const ContentPlanComponent: FC = () => {
  const t = useT();
  const router = useWorkspaceRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab: PlanTab = searchParams.get('tab') === 'schedule' ? 'schedule' : 'content';

  const open = useCallback(
    (key: PlanTab) => {
      const params = new URLSearchParams(searchParams.toString());
      if (key === 'content') {
        params.delete('tab');
      } else {
        params.set('tab', key);
      }
      const query = params.toString();
      router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false });
    },
    [pathname, router, searchParams]
  );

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
      <div role="tabpanel">
        {tab === 'schedule' ? <SchedulePlanComponent /> : <ContentPlanTab />}
      </div>
    </div>
  );
};

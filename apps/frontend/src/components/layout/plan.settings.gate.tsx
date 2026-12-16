'use client';

// App view: what stands where the plans, prices and checkout would be.
import React, { FC, ReactNode } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useAppView } from '@gitroom/helpers/utils/use.app.view';

export const PlanSettingsUnavailable: FC = () => {
  const t = useT();
  return (
    <div
      className="bg-newBgColorInner text-newTextColor flex-1 flex items-center justify-center text-center p-[20px] text-[16px]"
      data-testid="plan-settings-unavailable"
    >
      {t(
        'plan_settings_unavailable',
        'Plan settings are not available in this view.'
      )}
    </div>
  );
};

// Renders its pages only once the tab is known not to be in the app view, so nothing of them loads there.
export const PlanSettingsGate: FC<{ children: ReactNode }> = ({ children }) => {
  const appView = useAppView();
  if (appView === undefined) {
    return null;
  }
  return appView ? <PlanSettingsUnavailable /> : <>{children}</>;
};

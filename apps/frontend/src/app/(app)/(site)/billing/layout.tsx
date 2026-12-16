// Every billing page, closed in the app view.
import { ReactNode } from 'react';
import { PlanSettingsGate } from '@gitroom/frontend/components/layout/plan.settings.gate';

export default function BillingLayout({ children }: { children: ReactNode }) {
  return <PlanSettingsGate>{children}</PlanSettingsGate>;
}

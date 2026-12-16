// next.config.js sends /documentation to the public website, except in the app view (`?app=1`), which lands here.
import { notFound } from 'next/navigation';
import { PlanSettingsUnavailable } from '@gitroom/frontend/components/layout/plan.settings.gate';

export default async function DocumentationPage({
  searchParams,
}: {
  searchParams: Promise<{ app?: string }>;
}) {
  if ((await searchParams).app !== '1') {
    notFound();
  }
  return (
    <div className="min-h-screen flex">
      <PlanSettingsUnavailable />
    </div>
  );
}

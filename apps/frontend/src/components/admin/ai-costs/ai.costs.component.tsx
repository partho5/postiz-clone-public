'use client';

// The super admin's AI costs page (/super-admin/ai-costs): what the server paid for AI. One row is one job: an edit
// run (a video edited twice is two runs, each with its own cost, failed runs included) or a caption job. A click on a
// row opens its video in a side panel (every run and the caption job, each with its own breakdown); a click on a user
// opens all their jobs. Only the owner sees it.
import React, { FC, ReactNode, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useWorkspaceRouter } from '@gitroom/frontend/components/layout/workspace.navigation';
import {
  AiCostJobsFilter,
  dayRange,
  formatUsd,
  localDay,
  useAiCostsSummary,
  useAiCostsUserSearch,
} from '@gitroom/frontend/components/admin/ai-costs/ai.costs.hooks';
import {
  AREA_LABEL,
  Cell,
  Incomplete,
  JobsTable,
  Table,
} from '@gitroom/frontend/components/admin/ai-costs/ai.cost.breakdown';
import { UserPanel, VideoPanel } from '@gitroom/frontend/components/admin/ai-costs/ai.cost.panel';

const daysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return localDay(d);
};

const today = () => localDay(new Date());

// The Monday of this week.
const startOfWeek = () => {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d);
};

const startOfMonth = () => {
  const d = new Date();
  d.setDate(1);
  return localDay(d);
};

// The presets, as days in this browser's time zone.
const PRESETS: { id: string; label: string; range: () => { from: string; to: string } }[] = [
  { id: 'today', label: 'Today', range: () => ({ from: today(), to: today() }) },
  { id: 'week', label: 'This week', range: () => ({ from: startOfWeek(), to: today() }) },
  { id: 'month', label: 'This month', range: () => ({ from: startOfMonth(), to: today() }) },
  { id: '7d', label: 'Last 7 days', range: () => ({ from: daysAgo(6), to: today() }) },
  { id: '30d', label: 'Last 30 days', range: () => ({ from: daysAgo(29), to: today() }) },
];

const SummaryCard: FC<{ label: string; value: string; testId: string; sub?: ReactNode }> = ({
  label,
  value,
  testId,
  sub,
}) => (
  <div data-testid={testId} className="border border-newTableBorder rounded-[8px] p-[16px] bg-newBgColorInner h-full flex flex-col justify-between">
    <div className="text-[12px] opacity-70 break-words">{label}</div>
    <div className="text-[26px] font-[600] mt-[4px]">{value}</div>
    {sub && <div className="text-[12px] opacity-70 mt-[4px]">{sub}</div>}
  </div>
);

// The user lookup: email or name, from the super admin's people search. A pick opens the user.
const UserLookup: FC<{ onPick: (userId: string) => void }> = ({ onPick }) => {
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);
  const { data } = useAiCostsUserSearch(q);
  const people = q ? (data?.people || []).filter((p) => p.kind === 'user').slice(0, 5) : [];
  return (
    <div className="flex flex-col gap-[6px] relative flex-1 sm:flex-none min-w-[220px]">
      <div className="text-[12px] opacity-70">Look up a user</div>
      <input
        data-testid="ai-costs-user-lookup"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Email or name"
        className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor w-full"
      />
      {people.length > 0 && (
        <div className="absolute top-[64px] start-0 end-0 z-[10] border border-newTableBorder rounded-[8px] bg-newBgColorInner overflow-hidden">
          {people.map((person) => (
            <button
              key={person.id}
              type="button"
              data-testid="ai-costs-user-option"
              onClick={() => {
                onPick(person.id);
                setInput('');
              }}
              className="block w-full text-start px-[10px] py-[8px] text-[13px] hover:bg-tableBorder"
            >
              {person.email || person.id}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export const AiCostsComponent: FC = () => {
  const user = useUser();
  const router = useWorkspaceRouter();
  const search = useSearchParams();
  const openVideo = search?.get('video') || null;
  const openUser = search?.get('user') || null;

  const month = PRESETS.find((p) => p.id === 'month')!.range();
  const [fromInput, setFromInput] = useState(month.from);
  const [toInput, setToInput] = useState(month.to);
  const [days, setDays] = useState(month);
  const range = dayRange(days.from, days.to);
  const [jobs, setJobs] = useState<Omit<AiCostJobsFilter, 'from' | 'to'>>({
    kind: 'runs',
    status: 'all',
    sort: 'newest',
  });

  const { data, isLoading, error } = useAiCostsSummary(range);

  // what the side panel shows lives in the URL
  const show = useCallback(
    (next: { video?: string | null; user?: string | null }) => {
      const params = new URLSearchParams();
      if (next.user) {
        params.set('user', next.user);
      }
      if (next.video) {
        params.set('video', next.video);
      }
      const q = params.toString();
      router.replace(`/super-admin/ai-costs${q ? `?${q}` : ''}`, { scroll: false });
    },
    [router]
  );

  const applyDays = useCallback((next: { from: string; to: string }) => {
    setFromInput(next.from);
    setToInput(next.to);
    setDays(next);
  }, []);

  if (!user?.isSuperAdmin) {
    return <div className="text-textColor p-[20px]">You do not have access to this page.</div>;
  }

  return (
    <div data-testid="ai-costs-page" className="flex flex-col gap-[16px] text-textColor w-full min-w-0">
      <div className="flex flex-wrap gap-[8px] items-center justify-between">
        <div className="text-[20px] font-[600]">AI costs</div>
        <div className="text-[13px] opacity-70">
          {new Date(range.from).toLocaleDateString()} – {new Date(range.to).toLocaleDateString()}
        </div>
      </div>

      <div className="flex flex-wrap gap-[8px]">
        {PRESETS.map((preset) => {
          const next = preset.range();
          const active = days.from === next.from && days.to === next.to;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`ai-costs-preset-${preset.id}`}
              onClick={() => applyDays(next)}
              className={`h-[36px] sm:h-[32px] px-[12px] rounded-[8px] text-[13px] border cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-forth text-white border-forth'
                  : 'bg-newBgColorInner text-textColor border-newTableBorder hover:bg-tableBorder'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-[8px] sm:gap-[12px] items-stretch sm:items-end bg-newBgColorInner border border-newTableBorder rounded-[8px] p-[12px]">
        <div className="flex flex-col gap-[6px] flex-1 sm:flex-none min-w-[130px]">
          <div className="text-[12px] opacity-70">From</div>
          <input
            type="date"
            data-testid="ai-costs-from"
            value={fromInput}
            max={toInput}
            onChange={(e) => setFromInput(e.target.value)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor w-full"
          />
        </div>
        <div className="flex flex-col gap-[6px] flex-1 sm:flex-none min-w-[130px]">
          <div className="text-[12px] opacity-70">To</div>
          <input
            type="date"
            data-testid="ai-costs-to"
            value={toInput}
            min={fromInput}
            max={today()}
            onChange={(e) => setToInput(e.target.value)}
            className="bg-newBgColorInner h-[38px] border border-newTableBorder rounded-[8px] px-[10px] text-[14px] text-textColor w-full"
          />
        </div>
        <div className="flex items-end">
          <Button
            data-testid="ai-costs-apply"
            className="min-h-[38px]"
            onClick={() => setDays({ from: fromInput, to: toInput })}
            disabled={!fromInput || !toInput || fromInput > toInput}
          >
            Apply
          </Button>
        </div>
        <UserLookup onPick={(id) => show({ user: id })} />
      </div>

      {isLoading ? (
        <LoadingComponent />
      ) : error || !data ? (
        <div className="text-red-400">Failed to load the AI costs.</div>
      ) : (
        <div className="flex flex-col gap-[16px] w-full min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-[16px] min-w-0">
            <SummaryCard
              testId="ai-costs-card-per-run"
              label="Cost of one finished edit run"
              value={formatUsd(data.runs.perFinished.averageMicroUsd)}
              sub={`Average of ${data.runs.finished.toLocaleString()} finished runs · median ${formatUsd(
                data.runs.perFinished.medianMicroUsd
              )} · highest ${formatUsd(data.runs.perFinished.highestMicroUsd)}`}
            />
            <SummaryCard
              testId="ai-costs-card-runs"
              label="Edit runs started"
              value={data.runs.started.toLocaleString()}
              sub={`${data.runs.finished.toLocaleString()} finished · ${data.runs.failed.toLocaleString()} failed · ${data.runs.running.toLocaleString()} running`}
            />
            <SummaryCard
              testId="ai-costs-card-failed"
              label="Spent on failed runs"
              value={formatUsd(data.runs.failedMicroUsd)}
              sub={`of ${formatUsd(data.runs.totalMicroUsd)} spent on all runs`}
            />
            <SummaryCard
              testId="ai-costs-card-per-caption"
              label="Cost of one caption job"
              value={formatUsd(data.captions.perFinished.averageMicroUsd)}
              sub={`Average of ${data.captions.finished.toLocaleString()} finished · ${formatUsd(data.captions.totalMicroUsd)} in all`}
            />
            <SummaryCard
              testId="ai-costs-card-total"
              label="All AI spend in these days"
              value={formatUsd(data.total.costMicroUsd)}
              sub={`${data.total.calls.toLocaleString()} calls`}
            />
            <SummaryCard testId="ai-costs-card-not-tied" label="Not tied to a video" value={formatUsd(data.notTiedMicroUsd)} />
            <SummaryCard
              testId="ai-costs-card-deleted"
              label="Jobs of deleted accounts"
              value={formatUsd(data.deletedAccountsMicroUsd)}
            />
          </div>
          <Incomplete calls={data.total.unpricedCalls} models={data.unpricedModels} />
          <div className="text-[12px] opacity-70" data-testid="ai-costs-note">
            A run belongs to the day it started, and its cost is every call it made. The cost per run counts finished runs
            only; failed runs are their own card. All AI spend counts every call made in these days.
          </div>
        </div>
      )}

      <JobsTable
        title="Jobs"
        filter={{ ...jobs, ...range }}
        onFilter={(next) => setJobs((current) => ({ ...current, ...next }))}
        onOpenVideo={(id) => show({ video: id })}
        onOpenUser={(id) => show({ user: id })}
      />

      {data && (
        <>
          <Table
            title="Users who cost the most in these days"
            testId="ai-costs-table-users"
            columns={['User', 'Account', 'Edit runs', 'Spent']}
            empty={!data.users.length}
          >
            {data.users.map((row) => (
              <tr key={`${row.userId}|${row.organizationId}`} data-testid="ai-costs-user-row">
                <Cell left>
                  {row.userId ? (
                    <button
                      type="button"
                      data-testid="ai-costs-user-pick"
                      className="underline text-start"
                      onClick={() => show({ user: row.userId })}
                    >
                      {row.userEmail || row.userName || row.userId}
                    </button>
                  ) : (
                    <span className="opacity-70">No user</span>
                  )}
                </Cell>
                <Cell>{row.organizationName || ''}</Cell>
                <Cell>{row.runs.toLocaleString()}</Cell>
                <Cell>{formatUsd(row.costMicroUsd)}</Cell>
              </tr>
            ))}
          </Table>

          <Table
            title="Not tied to a video"
            testId="ai-costs-table-not-tied"
            columns={['Area', 'Calls', 'Spent']}
            empty={!data.notTied.length}
          >
            {data.notTied.map((row) => (
              <tr key={row.area} data-testid="ai-costs-not-tied-row">
                <Cell left>{AREA_LABEL[row.area] || row.area}</Cell>
                <Cell>{row.calls.toLocaleString()}</Cell>
                <Cell>
                  {formatUsd(row.costMicroUsd)}
                  {row.unpricedCalls > 0 ? ' *' : ''}
                </Cell>
              </tr>
            ))}
          </Table>
        </>
      )}

      {openVideo ? (
        <VideoPanel
          id={openVideo}
          onClose={() => show({})}
          onBack={openUser ? () => show({ user: openUser }) : undefined}
          onOpenUser={(id) => show({ user: id })}
        />
      ) : openUser ? (
        <UserPanel
          key={openUser}
          id={openUser}
          onClose={() => show({})}
          onOpenVideo={(id) => show({ user: openUser, video: id })}
        />
      ) : null}
    </div>
  );
};

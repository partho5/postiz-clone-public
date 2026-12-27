'use client';

// The reusable parts of the AI costs page: the table frame, one job's breakdown by step and model (the same block in
// every place a job is opened), and the jobs table (runs or caption jobs, one row each with its own cost).
import React, { FC, ReactNode } from 'react';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  AiCostJobRow,
  AiCostJobSection,
  AiCostJobsFilter,
  AiCostKind,
  AiCostSort,
  AiCostStatus,
  AiCostStepLine,
  AiCostUnpricedModel,
  formatUsd,
  useAiCostJobs,
} from '@gitroom/frontend/components/admin/ai-costs/ai.costs.hooks';

// The readable name of an area.
export const AREA_LABEL: Record<string, string> = {
  video_edit: 'Editing',
  captions: 'Captions and post text',
  content_plan: 'Content plan',
  other: 'Other tools',
};

const count = (value: number) => value.toLocaleString();

// What a job's status means to the owner.
export const statusLabel = (job: { status: string; failedStep?: string | null }) => {
  switch (job.status) {
    case 'READY':
      return 'Finished';
    case 'NO_SPEECH':
      return 'Finished (no speech)';
    case 'FAILED':
      return job.failedStep ? `Failed at ${job.failedStep}` : 'Failed';
    case 'GONE':
      return 'Deleted with its account';
    default:
      return 'Running';
  }
};

export const shortId = (id: string) => id.slice(0, 8);

export const when = (at: string | null) => (at ? new Date(at).toLocaleString() : '');

// A table with a title row; `columns` are the header cells, the first one left aligned.
export const Table: FC<{
  title?: ReactNode;
  testId: string;
  columns: string[];
  empty: boolean;
  emptyText?: string;
  children: ReactNode;
}> = ({ title, testId, columns, empty, emptyText, children }) => (
  <div data-testid={testId} className="border border-newTableBorder rounded-[8px] overflow-x-auto bg-newBgColorInner w-full min-w-0">
    {title && <div className="px-[12px] py-[10px] text-[14px] font-[600] border-b border-newTableBorder">{title}</div>}
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-[12px] uppercase opacity-70 border-b border-newTableBorder">
          {columns.map((column, index) => (
            <th key={column || index} className={`px-[12px] py-[8px] font-[500] whitespace-nowrap ${index ? 'text-right' : 'text-left'}`}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {empty ? (
          <tr>
            <td colSpan={columns.length} className="px-[12px] py-[10px] opacity-70">
              {emptyText ?? 'Nothing for these days.'}
            </td>
          </tr>
        ) : (
          children
        )}
      </tbody>
    </table>
  </div>
);

export const Cell: FC<{ children: ReactNode; left?: boolean }> = ({ children, left }) => (
  <td className={`px-[12px] py-[8px] border-b border-newTableBorder ${left ? 'text-left' : 'text-right font-mono whitespace-nowrap'}`}>
    {children}
  </td>
);

// What a line used: tokens, or seconds of audio for a transcription.
const used = (line: AiCostStepLine) =>
  line.audioSeconds && !line.inputTokens && !line.outputTokens
    ? `${count(Math.round(line.audioSeconds))} s of audio`
    : `${count(line.inputTokens)} in / ${count(line.outputTokens)} out`;

// One job's cost by step and model. The same block for a run and for a caption job, wherever it is opened.
export const CostBreakdown: FC<{ steps: AiCostStepLine[] }> = ({ steps }) => (
  <Table
    testId="ai-costs-breakdown"
    columns={['Step', 'Model', 'Calls', 'Used', 'Cost']}
    empty={!steps.length}
    emptyText="No AI calls recorded for this job."
  >
    {steps.map((line) => (
      <tr key={`${line.area}|${line.step}|${line.model}`} data-testid="ai-costs-breakdown-row">
        <Cell left>
          {AREA_LABEL[line.area] || line.area} · {line.step}
        </Cell>
        <Cell>{line.model}</Cell>
        <Cell>{count(line.calls)}</Cell>
        <Cell>{used(line)}</Cell>
        <Cell>
          {formatUsd(line.costMicroUsd)}
          {line.unpricedCalls > 0 ? ' *' : ''}
        </Cell>
      </tr>
    ))}
  </Table>
);

// A note under a number whose calls had no price: the number is incomplete.
export const Incomplete: FC<{ calls: number; models?: AiCostUnpricedModel[] }> = ({ calls, models }) =>
  calls > 0 ? (
    <div data-testid="ai-costs-incomplete" className="text-[12px] text-orange-400">
      * {count(calls)} {calls === 1 ? 'call has' : 'calls have'} a model with no price yet, so they count as $0 and this total is
      incomplete.
      {models?.length ? (
        <span className="ml-[4px] font-mono">
          ({models.map((m) => `${m.model} · ${AREA_LABEL[m.area] || m.area}: ${count(m.calls)}`).join(', ')})
        </span>
      ) : null}
    </div>
  ) : null;

// One job of a video: its heading (kind, id, date, status, cost) and its breakdown.
export const JobSection: FC<{ title: string; job: AiCostJobSection }> = ({ title, job }) => (
  <div data-testid="ai-costs-job-section" className="flex flex-col gap-[6px]">
    <div className="flex flex-wrap items-baseline justify-between gap-[8px]">
      <div className="text-[14px] font-[600]">
        {title} <span className="font-mono text-[12px] opacity-70">{shortId(job.id)}</span>
      </div>
      <div className="text-[14px] font-[600] font-mono" data-testid="ai-costs-job-cost">
        {formatUsd(job.costMicroUsd)}
      </div>
    </div>
    <div className="text-[12px] opacity-70">
      {when(job.createdAt)} · {statusLabel(job)}
      {job.deleted && job.status !== 'GONE' ? ' · deleted by the user' : ''}
    </div>
    <CostBreakdown steps={job.steps} />
    <Incomplete calls={job.unpricedCalls} />
  </div>
);

const Choice = <T extends string>({
  value,
  options,
  onChange,
  testId,
  disabled,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
  testId: string;
  disabled?: boolean;
}) => (
  <div className={`flex gap-[4px] ${disabled ? 'opacity-50' : ''}`} data-testid={testId}>
    {options.map((option) => (
      <button
        key={option.id}
        type="button"
        disabled={disabled}
        data-testid={`${testId}-${option.id}`}
        onClick={() => onChange(option.id)}
        className={`h-[32px] px-[10px] rounded-[8px] text-[12px] border whitespace-nowrap ${
          value === option.id
            ? 'bg-forth text-white border-forth'
            : 'bg-newBgColorInner text-textColor border-newTableBorder hover:bg-tableBorder'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
);

// The jobs table: one row per edit run or caption job, each with its own cost, a page of 50 at a time. A click on a
// row opens its video; a click on a user opens the user.
export const JobsTable: FC<{
  filter: AiCostJobsFilter;
  onFilter: (next: Partial<AiCostJobsFilter>) => void;
  onOpenVideo: (id: string) => void;
  onOpenUser?: (id: string) => void;
  title: string;
}> = ({ filter, onFilter, onOpenVideo, onOpenUser, title }) => {
  const { data, error, isLoading, size, setSize, isValidating } = useAiCostJobs(filter);
  const rows: AiCostJobRow[] = (data || []).flatMap((page) => page.rows);
  const more = !!data?.[data.length - 1]?.nextCursor;
  const runs = filter.kind === 'runs';
  return (
    <div className="flex flex-col gap-[8px] min-w-0" data-testid="ai-costs-jobs">
      <div className="flex flex-wrap gap-[8px] items-center justify-between">
        <div className="text-[16px] font-[600]">{title}</div>
        <div className="flex flex-wrap gap-[8px]">
          <Choice<AiCostKind>
            testId="ai-costs-kind"
            value={filter.kind}
            onChange={(kind) => onFilter({ kind })}
            options={[
              { id: 'runs', label: 'Edit runs' },
              { id: 'captions', label: 'Caption jobs' },
            ]}
          />
          <Choice<AiCostStatus>
            testId="ai-costs-status"
            value={filter.sort === 'cost' ? 'all' : filter.status}
            disabled={filter.sort === 'cost'}
            onChange={(status) => onFilter({ status })}
            options={[
              { id: 'all', label: 'All' },
              { id: 'finished', label: 'Finished' },
              { id: 'failed', label: 'Failed' },
            ]}
          />
          <Choice<AiCostSort>
            testId="ai-costs-sort"
            value={filter.sort}
            onChange={(sort) => onFilter({ sort })}
            options={[
              { id: 'newest', label: 'Newest' },
              { id: 'cost', label: 'Highest cost' },
            ]}
          />
        </div>
      </div>
      {isLoading ? (
        <LoadingComponent />
      ) : error ? (
        <div className="text-red-400">Failed to load the jobs.</div>
      ) : (
        <Table
          testId="ai-costs-table-jobs"
          columns={[runs ? 'Run' : 'Caption job', 'Started', 'User', 'Status', 'Calls', 'Cost']}
          empty={!rows.length}
          emptyText={runs ? 'No edit runs for these days.' : 'No caption jobs for these days.'}
        >
          {rows.map((row) => (
            <tr
              key={row.id}
              data-testid="ai-costs-job-row"
              onClick={() => onOpenVideo(row.videoId)}
              className="cursor-pointer hover:bg-tableBorder"
              title="Open this video"
            >
              <Cell left>
                <span className="font-mono text-[12px] underline">{shortId(row.id)}</span>
              </Cell>
              <Cell>{when(row.createdAt)}</Cell>
              <Cell>
                {row.userId && onOpenUser ? (
                  <button
                    type="button"
                    data-testid="ai-costs-job-user"
                    className="underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenUser(row.userId!);
                    }}
                  >
                    {row.userEmail || row.userName || shortId(row.userId)}
                  </button>
                ) : (
                  row.userEmail || row.userName || ''
                )}
              </Cell>
              <Cell>
                <span className={row.status === 'FAILED' ? 'text-red-400' : ''}>{statusLabel(row)}</span>
              </Cell>
              <Cell>{count(row.calls)}</Cell>
              <Cell>
                {formatUsd(row.costMicroUsd)}
                {row.unpricedCalls > 0 ? ' *' : ''}
              </Cell>
            </tr>
          ))}
        </Table>
      )}
      {rows.some((r) => r.unpricedCalls > 0) && (
        <Incomplete calls={rows.reduce((s, r) => s + r.unpricedCalls, 0)} />
      )}
      {more && (
        <div>
          <Button data-testid="ai-costs-more" className="min-h-[32px]" disabled={isValidating} onClick={() => setSize(size + 1)}>
            Show 50 more
          </Button>
        </div>
      )}
    </div>
  );
};

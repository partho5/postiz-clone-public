'use client';

// AI cost ledger (TCL-04): the super admin's AI costs page (/super-admin/ai-costs). What AI spend costs, above all the
// complete cost of one video (its caption job and its edit together), for the chosen days, for everyone or for one
// user or account. Only the owner sees it.
import React, { FC, ReactNode, useCallback, useEffect, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  AiCostLine,
  AiCostsScope,
  formatUsd,
  useAiCosts,
  useAiCostVideo,
  useAiCostsUserSearch,
} from '@gitroom/frontend/components/admin/ai-costs/ai.costs.hooks';

// The day as YYYY-MM-DD, `days` days ago.
const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
};

const today = () => new Date().toISOString().slice(0, 10);

// The Monday of this week (ISO week).
const startOfWeek = () => {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

const startOfMonth = () => {
  const d = new Date();
  d.setDate(1);
  return d.toISOString().slice(0, 10);
};

// The same presets as View Stats.
const PRESETS: { id: string; label: string; range: () => { from: string; to: string } }[] = [
  { id: 'today', label: 'Today', range: () => ({ from: today(), to: today() }) },
  { id: 'week', label: 'This week', range: () => ({ from: startOfWeek(), to: today() }) },
  { id: 'month', label: 'This month', range: () => ({ from: startOfMonth(), to: today() }) },
  { id: '7d', label: 'Last 7 days', range: () => ({ from: isoDaysAgo(7), to: today() }) },
  { id: '30d', label: 'Last 30 days', range: () => ({ from: isoDaysAgo(30), to: today() }) },
];

// The readable name of an area.
const AREA_LABEL: Record<string, string> = {
  video_edit: 'Editing',
  captions: 'Captions and post text',
  content_plan: 'Content plan',
  other: 'Other tools',
};

const tokens = (value: number) => value.toLocaleString();

const SummaryCard: FC<{ label: string; value: string; testId: string; sub?: ReactNode; large?: boolean }> = ({
  label,
  value,
  testId,
  sub,
  large,
}) => (
  <div
    data-testid={testId}
    className={`border border-newTableBorder rounded-[8px] p-[16px] bg-newBgColorInner h-full flex flex-col justify-between ${
      large ? 'sm:col-span-2' : ''
    }`}
  >
    <div className="text-[12px] opacity-70 break-words">{label}</div>
    <div className={`${large ? 'text-[36px]' : 'text-[28px]'} font-[600] mt-[4px]`}>{value}</div>
    {sub && <div className="text-[12px] opacity-70 mt-[4px]">{sub}</div>}
  </div>
);

// A table with a title row; `columns` are the header cells, the first one wide.
const Table: FC<{
  title: string;
  testId: string;
  columns: string[];
  empty: boolean;
  children: ReactNode;
}> = ({ title, testId, columns, empty, children }) => (
  <div data-testid={testId} className="border border-newTableBorder rounded-[8px] overflow-x-auto bg-newBgColorInner w-full min-w-0">
    <div className="px-[12px] py-[10px] text-[14px] font-[600] border-b border-newTableBorder">{title}</div>
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-[12px] uppercase opacity-70 border-b border-newTableBorder">
          {columns.map((column, index) => (
            <th key={column} className={`px-[12px] py-[8px] font-[500] ${index ? 'text-right' : 'text-left'}`}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {empty ? (
          <tr>
            <td colSpan={columns.length} className="px-[12px] py-[10px] opacity-70">
              No AI calls for these days.
            </td>
          </tr>
        ) : (
          children
        )}
      </tbody>
    </table>
  </div>
);

const Cell: FC<{ children: ReactNode; left?: boolean }> = ({ children, left }) => (
  <td className={`px-[12px] py-[8px] border-b border-newTableBorder ${left ? 'text-left' : 'text-right font-mono'}`}>
    {children}
  </td>
);

// The rows of a table by step and model, by model or by area.
const LineRows: FC<{ lines: AiCostLine[]; name: (line: AiCostLine) => string; testId: string }> = ({
  lines,
  name,
  testId,
}) => (
  <>
    {lines.map((line) => (
      <tr key={name(line)} data-testid={testId}>
        <Cell left>{name(line)}</Cell>
        <Cell>{line.calls.toLocaleString()}</Cell>
        <Cell>{tokens(line.inputTokens)}</Cell>
        <Cell>{tokens(line.outputTokens)}</Cell>
        <Cell>{formatUsd(line.costMicroUsd)}</Cell>
      </tr>
    ))}
  </>
);

const LINE_COLUMNS = ['', 'Calls', 'Tokens in', 'Tokens out', 'Cost'];

const stepName = (line: AiCostLine) =>
  `${AREA_LABEL[line.area || ''] || line.area} · ${line.step} · ${line.model}`;

// One video's calls, its caption job and its edit together.
const VideoBreakdown: FC<{ id: string; onClose: () => void }> = ({ id, onClose }) => {
  const { data, isLoading, error } = useAiCostVideo(id);
  return (
    <div data-testid="ai-costs-video-breakdown" className="flex flex-col gap-[8px]">
      <div className="flex items-center justify-between gap-[8px]">
        <div className="text-[14px] font-[600] break-all">
          Video {id}
          {data ? ` · ${formatUsd(data.totalMicroUsd)}` : ''}
        </div>
        <Button data-testid="ai-costs-video-close" className="min-h-[32px]" onClick={onClose}>
          Close
        </Button>
      </div>
      {isLoading ? (
        <LoadingComponent />
      ) : error || !data ? (
        <div className="text-red-400">Failed to load the video.</div>
      ) : (
        <Table title="This video by step and model" testId="ai-costs-video-steps" columns={LINE_COLUMNS} empty={!data.rows.length}>
          <LineRows lines={data.rows} name={stepName} testId="ai-costs-video-step-row" />
        </Table>
      )}
    </div>
  );
};

// The user lookup: email or name, from the super admin's people search.
const UserLookup: FC<{ onPick: (scope: AiCostsScope) => void }> = ({ onPick }) => {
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
                onPick({ userId: person.id, label: person.email || person.id });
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
  const month = PRESETS.find((p) => p.id === 'month')!.range();
  const [fromInput, setFromInput] = useState(month.from);
  const [toInput, setToInput] = useState(month.to);
  const [range, setRange] = useState(month);
  const [scope, setScope] = useState<AiCostsScope | null>(null);
  const [video, setVideo] = useState<string | null>(null);

  const { data, isLoading, error } = useAiCosts({ ...range, scope });

  const applyRange = useCallback((next: { from: string; to: string }) => {
    setFromInput(next.from);
    setToInput(next.to);
    setRange(next);
  }, []);

  if (!user?.isSuperAdmin) {
    return <div className="text-textColor p-[20px]">You do not have access to this page.</div>;
  }

  return (
    <div data-testid="ai-costs-page" className="flex flex-col gap-[16px] text-textColor w-full min-w-0">
      <div className="flex flex-wrap gap-[8px] items-center justify-between">
        <div className="text-[20px] font-[600]">AI costs</div>
        {data && (
          <div className="text-[13px] opacity-70">
            {new Date(data.from).toLocaleDateString()} – {new Date(data.to).toLocaleDateString()}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-[8px]">
        {PRESETS.map((preset) => {
          const next = preset.range();
          const active = range.from === next.from && range.to === next.to;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`ai-costs-preset-${preset.id}`}
              onClick={() => applyRange(next)}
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
            onClick={() => setRange({ from: fromInput, to: toInput })}
            disabled={!fromInput || !toInput || fromInput > toInput}
          >
            Apply
          </Button>
        </div>
        <UserLookup onPick={(next) => { setScope(next); setVideo(null); }} />
      </div>

      {scope && (
        <div className="flex">
          <button
            type="button"
            data-testid="ai-costs-scope-chip"
            onClick={() => { setScope(null); setVideo(null); }}
            className="h-[32px] px-[12px] rounded-full text-[13px] border border-newTableBorder bg-boxFocused text-textItemFocused"
            title="Back to everyone"
          >
            {scope.userId ? 'User' : 'Account'}: {scope.label} ✕
          </button>
        </div>
      )}

      {isLoading ? (
        <LoadingComponent />
      ) : error || !data ? (
        <div className="text-red-400">Failed to load the AI costs.</div>
      ) : (
        <div className="flex flex-col gap-[16px] w-full min-w-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-[16px] min-w-0">
            <SummaryCard
              large
              testId="ai-costs-card-per-video"
              label="Cost per video (complete)"
              value={formatUsd(data.perVideo.averageMicroUsd)}
              sub={`Median ${formatUsd(data.perVideo.medianMicroUsd)} · Highest ${formatUsd(data.perVideo.highestMicroUsd)} · Editing ${formatUsd(data.perVideo.editingMicroUsd)} · Captions ${formatUsd(data.perVideo.captionsMicroUsd)}`}
            />
            <SummaryCard testId="ai-costs-card-videos" label="Videos" value={data.perVideo.videos.toLocaleString()} />
            <SummaryCard
              testId="ai-costs-card-total"
              label="Total AI cost"
              value={formatUsd(data.totals.costMicroUsd)}
              sub={`${data.totals.calls.toLocaleString()} calls · ${tokens(data.totals.inputTokens)} in · ${tokens(data.totals.outputTokens)} out`}
            />
            <SummaryCard
              testId="ai-costs-card-not-tied"
              label="Not tied to a video"
              value={formatUsd(data.totals.notTiedMicroUsd)}
            />
          </div>

          {(data.unpricedRows > 0 || data.estimatedRows > 0) && (
            <div data-testid="ai-costs-note" className="text-[13px] opacity-80">
              {data.unpricedRows > 0 &&
                `${data.unpricedRows.toLocaleString()} calls used a model with no price in the list, so they count as $0. `}
              {data.estimatedRows > 0 &&
                `${data.estimatedRows.toLocaleString()} calls have estimated tokens (the provider did not report them).`}
            </div>
          )}

          <Table title="Cost of a video by step and model" testId="ai-costs-table-steps" columns={LINE_COLUMNS} empty={!data.videoSteps.length}>
            <LineRows lines={data.videoSteps} name={stepName} testId="ai-costs-step-row" />
          </Table>

          <Table title="By model (everything)" testId="ai-costs-table-models" columns={LINE_COLUMNS} empty={!data.models.length}>
            <LineRows lines={data.models} name={(line) => line.model || ''} testId="ai-costs-model-row" />
          </Table>

          <Table title="Not tied to a video" testId="ai-costs-table-not-tied" columns={LINE_COLUMNS} empty={!data.notTied.length}>
            <LineRows
              lines={data.notTied}
              name={(line) => AREA_LABEL[line.area || ''] || line.area || ''}
              testId="ai-costs-not-tied-row"
            />
          </Table>

          {video && <VideoBreakdown id={video} onClose={() => setVideo(null)} />}

          <Table
            title={scope ? 'Videos' : 'Most expensive videos'}
            testId="ai-costs-table-videos"
            columns={['Video', 'Date', 'Account', 'Editing', 'Captions', 'Total', 'Calls']}
            empty={!data.videos.length}
          >
            {data.videos.map((row) => (
              <tr
                key={row.key}
                data-testid="ai-costs-video-row"
                onClick={() => setVideo(row.captionId || row.editId)}
                className="cursor-pointer hover:bg-tableBorder"
                title="Open this video's calls"
              >
                <Cell left>
                  <span className="font-mono text-[12px]">{row.captionId ? `caption ${row.captionId.slice(0, 8)}` : `edit ${row.editId?.slice(0, 8)}`}</span>
                </Cell>
                <Cell>{row.createdAt ? new Date(row.createdAt).toLocaleDateString() : ''}</Cell>
                <Cell>{row.organizationName || ''}</Cell>
                <Cell>{formatUsd(row.editingMicroUsd)}</Cell>
                <Cell>{formatUsd(row.captionsMicroUsd)}</Cell>
                <Cell>{formatUsd(row.totalMicroUsd)}</Cell>
                <Cell>{row.calls.toLocaleString()}</Cell>
              </tr>
            ))}
          </Table>

          <Table
            title="Most expensive users"
            testId="ai-costs-table-users"
            columns={['User', 'Account', 'Videos', 'Per video', 'Total', 'Not tied to a video']}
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
                      onClick={() => { setScope({ userId: row.userId!, label: row.email || row.name || row.userId! }); setVideo(null); }}
                    >
                      {row.name || row.email || row.userId}
                      {row.name && row.email ? ` (${row.email})` : ''}
                    </button>
                  ) : (
                    <span className="opacity-70">No user</span>
                  )}
                </Cell>
                <Cell>
                  {row.organizationId ? (
                    <button
                      type="button"
                      data-testid="ai-costs-account-pick"
                      className="underline"
                      onClick={() => { setScope({ organizationId: row.organizationId!, label: row.organizationName || row.organizationId! }); setVideo(null); }}
                    >
                      {row.organizationName || row.organizationId}
                    </button>
                  ) : (
                    ''
                  )}
                </Cell>
                <Cell>{row.videos.toLocaleString()}</Cell>
                <Cell>{formatUsd(row.perVideoMicroUsd)}</Cell>
                <Cell>{formatUsd(row.totalMicroUsd)}</Cell>
                <Cell>{formatUsd(row.notTiedMicroUsd)}</Cell>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </div>
  );
};

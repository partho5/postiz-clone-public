'use client';

// The side panel of the AI costs page: one video (its caption job and every run made from it, each with its own cost
// and its own breakdown) or one user (all time: their numbers and all their runs). The URL holds what is open
// (?video= or ?user=), so the back button and a shared link work.
import React, { FC, ReactNode, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import {
  AiCostJobsFilter,
  formatUsd,
  useAiCostUser,
  useAiCostVideo,
} from '@gitroom/frontend/components/admin/ai-costs/ai.costs.hooks';
import {
  Incomplete,
  JobSection,
  JobsTable,
  shortId,
} from '@gitroom/frontend/components/admin/ai-costs/ai.cost.breakdown';

const Drawer: FC<{ title: ReactNode; onClose: () => void; onBack?: () => void; children: ReactNode }> = ({
  title,
  onClose,
  onBack,
  children,
}) => (
  <div className="fixed inset-0 z-[60] flex justify-end bg-black/40" onClick={onClose}>
    <div
      data-testid="ai-costs-panel"
      onClick={(e) => e.stopPropagation()}
      className="h-full w-full sm:w-[720px] max-w-full overflow-y-auto bg-newBgColor text-textColor border-s border-newTableBorder p-[16px] flex flex-col gap-[16px]"
    >
      <div className="flex items-center justify-between gap-[8px]">
        <div className="text-[16px] font-[600] min-w-0 break-words">{title}</div>
        <div className="flex gap-[8px]">
          {onBack && (
            <Button data-testid="ai-costs-panel-back" className="min-h-[32px]" onClick={onBack}>
              Back to user
            </Button>
          )}
          <Button data-testid="ai-costs-panel-close" className="min-h-[32px]" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
      {children}
    </div>
  </div>
);

// One video: the total on top, then each run (newest first) and the caption job, each with its own breakdown.
export const VideoPanel: FC<{
  id: string;
  onClose: () => void;
  onBack?: () => void;
  onOpenUser: (id: string) => void;
}> = ({ id, onClose, onBack, onOpenUser }) => {
  const { data, isLoading, error } = useAiCostVideo(id);
  return (
    <Drawer title={<>Video <span className="font-mono text-[13px]">{shortId(id)}</span></>} onClose={onClose} onBack={onBack}>
      {isLoading ? (
        <LoadingComponent />
      ) : error || !data ? (
        <div className="text-red-400">Failed to load the video.</div>
      ) : (
        <>
          <div className="border border-newTableBorder rounded-[8px] p-[12px] bg-newBgColorInner flex flex-col gap-[4px]">
            <div className="text-[12px] opacity-70">Everything this video cost the server</div>
            <div className="text-[28px] font-[600]" data-testid="ai-costs-video-total">
              {formatUsd(data.costMicroUsd)}
            </div>
            <div className="text-[12px] opacity-70">
              {data.runs.length} edit {data.runs.length === 1 ? 'run' : 'runs'}
              {data.caption ? ' and a caption job' : ''} · {data.calls.toLocaleString()} calls
              {data.userId && (
                <>
                  {' · '}
                  <button type="button" className="underline" data-testid="ai-costs-video-user" onClick={() => onOpenUser(data.userId!)}>
                    {data.userEmail || data.userName || shortId(data.userId)}
                  </button>
                </>
              )}
              {data.organizationName ? ` · ${data.organizationName}` : ''}
            </div>
            <Incomplete calls={data.unpricedCalls} />
          </div>
          {data.runs.map((run, index) => (
            <JobSection key={run.id} title={`Edit run ${data.runs.length - index}`} job={run} />
          ))}
          {data.caption && <JobSection title="Caption job (transcript and post text)" job={data.caption} />}
        </>
      )}
    </Drawer>
  );
};

// One user, all time: their numbers, then all their runs (the same jobs table as the page).
export const UserPanel: FC<{
  id: string;
  onClose: () => void;
  onOpenVideo: (id: string) => void;
}> = ({ id, onClose, onOpenVideo }) => {
  const { data, isLoading, error } = useAiCostUser(id);
  const [filter, setFilter] = useState<AiCostJobsFilter>({
    userId: id,
    kind: 'runs',
    status: 'all',
    sort: 'newest',
  });
  return (
    <Drawer title={data ? data.userEmail || data.userName || shortId(id) : 'User'} onClose={onClose}>
      {isLoading ? (
        <LoadingComponent />
      ) : error || !data ? (
        <div className="text-red-400">Failed to load the user.</div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-[8px]" data-testid="ai-costs-user-summary">
          {[
            ['Spent, all time', formatUsd(data.costMicroUsd)],
            ['Edit runs', data.runs.toLocaleString()],
            ['Failed runs', data.failedRuns.toLocaleString()],
            ['Caption jobs', data.captionJobs.toLocaleString()],
          ].map(([label, value]) => (
            <div key={label} className="border border-newTableBorder rounded-[8px] p-[10px] bg-newBgColorInner">
              <div className="text-[12px] opacity-70">{label}</div>
              <div className="text-[18px] font-[600]">{value}</div>
            </div>
          ))}
          <div className="col-span-full">
            <Incomplete calls={data.unpricedCalls} />
          </div>
        </div>
      )}
      <JobsTable
        title="All their jobs"
        filter={filter}
        onFilter={(next) => setFilter((current) => ({ ...current, ...next }))}
        onOpenVideo={onOpenVideo}
      />
    </Drawer>
  );
};

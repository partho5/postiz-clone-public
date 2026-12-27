// SWR hooks and response types of the super admin's AI costs page. The types copy the backend's shapes in
// ai.cost.report.service.ts; money is in millionths of a dollar. One row of the page is one job: an edit run or a
// caption job, each with its own cost.
'use client';

import { useCallback } from 'react';
import useSWR from 'swr';
import useSWRInfinite from 'swr/infinite';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { PeoplePage } from '@gitroom/frontend/components/admin/users/users.hooks';
import { peopleQuery } from '@gitroom/frontend/components/admin/users/users.logic';

export interface AiCostSum {
  costMicroUsd: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  audioSeconds: number;
  // calls whose model has no price even now (they count as $0)
  unpricedCalls: number;
}

export interface AiCostStepLine extends AiCostSum {
  area: string;
  step: string;
  model: string;
}

export interface AiCostSpread {
  averageMicroUsd: number;
  medianMicroUsd: number;
  highestMicroUsd: number;
}

export interface AiCostUserRow extends AiCostSum {
  userId: string | null;
  organizationId: string | null;
  userName: string | null;
  userEmail: string | null;
  organizationName: string | null;
  runs: number;
}

export interface AiCostUnpricedModel {
  area: string;
  model: string;
  calls: number;
}

export interface AiCostsSummary {
  from: string | null;
  to: string | null;
  runs: {
    started: number;
    finished: number;
    failed: number;
    running: number;
    perFinished: AiCostSpread;
    failedMicroUsd: number;
    totalMicroUsd: number;
  };
  captions: {
    started: number;
    finished: number;
    perFinished: AiCostSpread;
    totalMicroUsd: number;
  };
  total: AiCostSum;
  unpricedModels?: AiCostUnpricedModel[];
  notTied: (AiCostSum & { area: string })[];
  notTiedMicroUsd: number;
  deletedAccountsMicroUsd: number;
  users: AiCostUserRow[];
}

export interface AiCostJobRow extends AiCostSum {
  id: string;
  kind: 'run' | 'caption';
  videoId: string;
  captionId: string | null;
  createdAt: string | null;
  status: string;
  failedStep: string | null;
  deleted: boolean;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  organizationId: string | null;
  organizationName: string | null;
}

export interface AiCostJobsPage {
  rows: AiCostJobRow[];
  nextCursor: string | null;
}

export interface AiCostJobSection extends AiCostSum {
  id: string;
  createdAt: string | null;
  status: string;
  failedStep?: string | null;
  deleted: boolean;
  steps: AiCostStepLine[];
}

export interface AiCostVideo extends AiCostSum {
  id: string;
  captionId: string | null;
  userId: string | null;
  userName: string | null;
  userEmail: string | null;
  organizationName: string | null;
  caption: AiCostJobSection | null;
  runs: AiCostJobSection[];
}

export interface AiCostUser extends AiCostSum {
  userId: string;
  userName: string | null;
  userEmail: string | null;
  runs: number;
  failedRuns: number;
  captionJobs: number;
}

export type AiCostKind = 'runs' | 'captions';
export type AiCostStatus = 'all' | 'finished' | 'failed';
export type AiCostSort = 'newest' | 'cost';

// What the jobs table shows: the dates (none for all time), the user, the kind, the status and the order.
export interface AiCostJobsFilter {
  from?: string;
  to?: string;
  userId?: string;
  kind: AiCostKind;
  status: AiCostStatus;
  sort: AiCostSort;
}

const query = (params: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(params).filter((entry): entry is [string, string] => !!entry[1])
  ).toString();

const useLoad = <T>(what: string) => {
  const fetch = useFetch();
  return useCallback(
    async (url: string): Promise<T> => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to load ${what}`);
      }
      return res.json();
    },
    [fetch, what]
  );
};

const QUIET = { revalidateOnFocus: false, revalidateOnReconnect: false };

// The header cards, the users table and the money not tied to a video, for the dates.
export const useAiCostsSummary = (range: { from: string; to: string }) =>
  useSWR<AiCostsSummary>(`/admin/ai-costs?${query(range)}`, useLoad<AiCostsSummary>('the AI costs'), QUIET);

// The path of the jobs page after `previous`; null once the previous page was the last.
export const jobsPath = (filter: AiCostJobsFilter) => (index: number, previous: AiCostJobsPage | null) => {
  if (previous && !previous.nextCursor) {
    return null;
  }
  return `/admin/ai-costs/jobs?${query({
    from: filter.from,
    to: filter.to,
    userId: filter.userId,
    kind: filter.kind,
    status: filter.sort === 'cost' ? 'all' : filter.status,
    sort: filter.sort,
    cursor: previous?.nextCursor ?? undefined,
  })}`;
};

// Every loaded page of the jobs table; `setSize` loads the next one.
export const useAiCostJobs = (filter: AiCostJobsFilter) =>
  useSWRInfinite<AiCostJobsPage>(jobsPath(filter), useLoad<AiCostJobsPage>('the jobs'), QUIET);

// One video: its caption job and every run made from it. Nothing is read while `id` is null.
export const useAiCostVideo = (id: string | null) =>
  useSWR<AiCostVideo>(
    id ? `/admin/ai-costs/videos/${encodeURIComponent(id)}` : null,
    useLoad<AiCostVideo>('the video'),
    QUIET
  );

// One user, all time. Nothing is read while `id` is null.
export const useAiCostUser = (id: string | null) =>
  useSWR<AiCostUser>(
    id ? `/admin/ai-costs/users/${encodeURIComponent(id)}` : null,
    useLoad<AiCostUser>('the user'),
    QUIET
  );

// The user lookup: the super admin's people search (email or name); nothing is read while `q` is empty.
export const useAiCostsUserSearch = (q: string) =>
  useSWR<PeoplePage>(
    q ? `/admin/tracker/people?${peopleQuery({ q, sort: 'last_seen', limit: 10 })}` : null,
    useLoad<PeoplePage>('users')
  );

// Dollars: 4 decimals under $1 (one run costs cents), 2 from $1; an amount above zero that rounds to nothing is
// `<$0.0001`.
export const formatUsd = (microUsd: number) => {
  if (microUsd > 0 && microUsd < 100) {
    return '<$0.0001';
  }
  const dollars = microUsd / 1_000_000;
  return `$${dollars.toFixed(Math.abs(dollars) < 1 ? 4 : 2)}`;
};

// The exact start and end of the chosen days in this browser's time zone (YYYY-MM-DD each), as instants.
export const dayRange = (from: string, to: string) => {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  return {
    from: new Date(fy, fm - 1, fd, 0, 0, 0, 0).toISOString(),
    to: new Date(ty, tm - 1, td, 23, 59, 59, 999).toISOString(),
  };
};

// A day in this browser's time zone as YYYY-MM-DD.
export const localDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

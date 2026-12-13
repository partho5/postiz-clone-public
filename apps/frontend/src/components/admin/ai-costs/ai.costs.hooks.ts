// AI cost ledger (TCL-04): SWR hooks and response types of the super admin's AI costs page, read from /admin/ai-costs.
// The types copy the backend's shapes in ai.cost.report.service.ts; money is in millionths of a dollar.
'use client';

import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import type { PeoplePage } from '@gitroom/frontend/components/admin/users/users.hooks';
import { peopleQuery } from '@gitroom/frontend/components/admin/users/users.logic';

export interface AiCostLine {
  area?: string;
  step?: string;
  model?: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
}

export interface AiCostVideoRow {
  key: string;
  captionId: string | null;
  editId: string | null;
  createdAt: string | null;
  organizationId: string | null;
  organizationName: string | null;
  editingMicroUsd: number;
  captionsMicroUsd: number;
  totalMicroUsd: number;
  calls: number;
}

export interface AiCostUserRow {
  userId: string | null;
  organizationId: string | null;
  name: string | null;
  email: string | null;
  organizationName: string | null;
  videos: number;
  perVideoMicroUsd: number;
  totalMicroUsd: number;
  notTiedMicroUsd: number;
  calls: number;
}

export interface AiCostsReport {
  from: string;
  to: string;
  userId: string | null;
  organizationId: string | null;
  perVideo: {
    videos: number;
    averageMicroUsd: number;
    medianMicroUsd: number;
    highestMicroUsd: number;
    editingMicroUsd: number;
    captionsMicroUsd: number;
  };
  totals: {
    calls: number;
    inputTokens: number;
    outputTokens: number;
    costMicroUsd: number;
    videoMicroUsd: number;
    notTiedMicroUsd: number;
  };
  videoSteps: AiCostLine[];
  models: AiCostLine[];
  notTied: AiCostLine[];
  videos: AiCostVideoRow[];
  users: AiCostUserRow[];
  unpricedRows: number;
  estimatedRows: number;
}

export interface AiCostVideoBreakdown {
  captionId: string | null;
  editIds: string[];
  totalMicroUsd: number;
  rows: AiCostLine[];
}

// Who the page is narrowed to: one user or one account; `label` is what the chip shows. Null is everyone.
export interface AiCostsScope {
  userId?: string;
  organizationId?: string;
  label: string;
}

// The query of the report: the days and the user or account.
export const aiCostsQuery = (params: {
  from: string;
  to: string;
  scope?: AiCostsScope | null;
}) =>
  new URLSearchParams({
    from: params.from,
    to: params.to,
    ...(params.scope?.userId ? { userId: params.scope.userId } : {}),
    ...(params.scope?.organizationId
      ? { organizationId: params.scope.organizationId }
      : {}),
  }).toString();

// Fetches the report of the days, for everyone or for the scope.
export const useAiCosts = (params: {
  from: string;
  to: string;
  scope?: AiCostsScope | null;
}) => {
  const fetch = useFetch();
  return useSWR<AiCostsReport>(
    `/admin/ai-costs?${aiCostsQuery(params)}`,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load the AI costs');
      }
      return res.json();
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};

// Fetches one video's calls by step and model; nothing is read while `id` is null.
export const useAiCostVideo = (id: string | null) => {
  const fetch = useFetch();
  return useSWR<AiCostVideoBreakdown>(
    id ? `/admin/ai-costs/videos/${encodeURIComponent(id)}` : null,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to load the video');
      }
      return res.json();
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false }
  );
};

// The user lookup: the super admin's people search (email or name); nothing is read while `q` is empty.
export const useAiCostsUserSearch = (q: string) => {
  const fetch = useFetch();
  return useSWR<PeoplePage>(
    q ? `/admin/tracker/people?${peopleQuery({ q, sort: 'last_seen', limit: 10 })}` : null,
    async (url: string) => {
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error('Failed to look up users');
      }
      return res.json();
    }
  );
};

// Dollars with 2 decimals; an amount above zero but under a cent is `<$0.01`.
export const formatUsd = (microUsd: number) => {
  if (microUsd > 0 && microUsd < 10_000) {
    return '<$0.01';
  }
  return `$${(microUsd / 1_000_000).toFixed(2)}`;
};

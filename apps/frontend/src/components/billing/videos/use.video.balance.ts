'use client';

// The workspace's videos left (C3): loaded once, kept fresh on focus and every minute, and revalidated by
// whatever just changed it. The billing page, the buy box and the app header read the same key.
import { useCallback } from 'react';
import useSWR, { mutate } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface VideoGroup {
  whole: number;
  // The last day these videos can be used, YYYY-MM-DD; null when they never expire (the free edits)
  until: string | null;
  kind: 'this_month' | 'carry_over' | 'extra' | 'single' | 'trial';
}

export interface VideoBalance {
  whole: number;
  exact: number;
  plan: string;
  planName: string;
  postTier: number;
  groups: VideoGroup[];
  trialLeft: number;
  extraUnitPriceCents: number;
  nextCharge: { cents: number; at: string } | null;
  cancelAtPeriodEnd: boolean;
}

export const VIDEO_BALANCE_KEY = '/videos/balance';

// The balance as the server states it; an answer that is not a balance is an error, never a number.
export const useVideoBalance = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const response = await fetch(VIDEO_BALANCE_KEY);
    if (!response.ok) {
      throw new Error('balance unavailable');
    }
    return response.json();
  }, [fetch]);

  return useSWR<VideoBalance>(VIDEO_BALANCE_KEY, load, {
    revalidateOnFocus: true,
    refreshInterval: 60000,
    refreshWhenHidden: false,
  });
};

// Asks the server for the balance again, after something that may have changed it.
export const mutateVideoBalance = async () => {
  await mutate(VIDEO_BALANCE_KEY);
};

// The agent chat's "run in progress" callback: once a run has ended, asks the server for the balance.
export const refreshVideoBalanceAfterRun = (inProgress: boolean) => {
  if (!inProgress) {
    mutateVideoBalance();
  }
};

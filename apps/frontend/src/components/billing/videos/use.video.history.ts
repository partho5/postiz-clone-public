'use client';

// Where the videos went (C4): the workspace's history a page at a time, newest first.
import { useCallback } from 'react';
import useSWRInfinite from 'swr/infinite';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface VideoHistoryItem {
  at: string;
  kind: 'used' | 'given_back' | 'plan' | 'bought' | 'trial' | 'expired';
  // Videos with their exact decimal, as the server states them
  videos: number;
  title?: string;
  // The recording's length as m:ss
  length?: string;
  // True while the edit is still running
  pending?: boolean;
  // Present on `bought` and `plan`
  priceCents?: number;
}

export interface VideoHistoryPage {
  items: VideoHistoryItem[];
  nextCursor: string | null;
}

// The path of the page after `previous`; null once the previous page was the last.
export const historyPath = (
  index: number,
  previous: VideoHistoryPage | null
) => {
  if (previous && !previous.nextCursor) {
    return null;
  }
  return `/videos/history${
    previous?.nextCursor
      ? `?cursor=${encodeURIComponent(previous.nextCursor)}`
      : ''
  }`;
};

// Every loaded page of the history, newest first; `setSize` loads the next one.
export const useVideoHistory = () => {
  const fetch = useFetch();
  const load = useCallback(
    async (path: string): Promise<VideoHistoryPage> => {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error('history unavailable');
      }
      return response.json();
    },
    [fetch]
  );

  return useSWRInfinite<VideoHistoryPage>(historyPath, load);
};

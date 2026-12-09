'use client';

// Buying videos (C5): the server's quote for a count. The quote is a read, so it is a keyed SWR call: one
// key per count, asked again whenever the count changes.
import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface VideoQuote {
  kind: 'extra' | 'single';
  count: number;
  unitPriceCents: number;
  totalCents: number;
  // The last day the bought videos can be used, YYYY-MM-DD
  validUntil: string;
  sentence: string;
}

export interface VideoQuoteRefusal {
  code: string;
  message: string;
}

export const QUOTE_KEY = '/videos/quote';

// The quote for `count` videos; `error.message` is the server's sentence when it refuses the count.
export const useVideoQuote = (count: number | null) => {
  const fetch = useFetch();
  const load = useCallback(async (): Promise<VideoQuote> => {
    const response = await fetch(QUOTE_KEY, {
      method: 'POST',
      body: JSON.stringify({ count }),
    });
    const answer = await response.json().catch(() => null);
    if (!response.ok || !answer) {
      throw (answer ?? {}) as VideoQuoteRefusal;
    }
    return answer;
  }, [fetch, count]);

  return useSWR<VideoQuote, VideoQuoteRefusal>(
    count ? `${QUOTE_KEY}/${count}` : null,
    load,
    {
      keepPreviousData: true,
      revalidateOnFocus: false,
    }
  );
};

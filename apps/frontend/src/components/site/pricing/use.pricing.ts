'use client';

// The public pricing file: GET /pricing (C11), loaded for the pricing and documentation pages.
import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface PricingPlanView {
  key: string;
  name: string;
  kind: 'free' | 'post' | 'edit';
  priceCents: number;
  platforms: number | null;
  postsPerDay: number;
  videos: number;
  recommended?: boolean;
  // The lines of the plan's card in display order; a feature the plan lacks is absent
  benefits: string[];
  // The card's words, built by the server from the pricing file
  big: string;
  unit: string;
  priceText: string;
}

export interface PricingView {
  currency: string;
  plans: PricingPlanView[];
  teamsNote: string;
  // The step of the buy-videos picker (extras on an edit plan, single videos otherwise) and the most in one purchase
  video: { extrasStep: number; singleStep: number; buyMax: number };
  singleVideoText: string;
  // The documentation page's sentences that hold a number
  docs: {
    levelsText: string;
    lengthText: string;
    carryOverText: string;
    singleValidText: string;
    freeToolsText: string;
    freeEditsText: string;
  };
}

export const PRICING_KEY = '/pricing';

// The pricing file as the server states it; an answer that is not the file is an error, never a number.
export const usePricing = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const response = await fetch(PRICING_KEY);
    if (!response.ok) {
      throw new Error('pricing unavailable');
    }
    return response.json();
  }, [fetch]);

  return useSWR<PricingView>(PRICING_KEY, load);
};

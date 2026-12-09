'use client';

// PayPal subscriptions: the plan tiers and the account's subscription, loaded from the server.
import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface PlanTier {
  key: string;
  name: string;
  priceCents: number;
  currency: string;
  // Advanced videos a month; 0 for a plan with no AI editing
  videos: number;
  // The keys of the app features the tier grants, the free ones included
  features: string[];
}

export interface PlanSubscription {
  accountId: string;
  provider: 'paypal';
  planKey: string;
  status: 'APPROVAL_PENDING' | 'ACTIVE' | 'SUSPENDED' | 'CANCELLED' | 'EXPIRED';
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  // The plan the account moves to at the next charge (a scheduled downgrade), else null
  pendingPlanKey?: string | null;
}

// C6: what moving to another plan costs and gives, as the server states it (cents; the sentence is the server's)
export interface PlanChangePreview {
  direction: 'up' | 'down';
  payNowCents: number;
  videosNow: number;
  nextChargeCents: number;
  nextChargeAt: string;
  sentence: string;
}

// C6: the answer of cancelling the plan
export interface PlanCancelAnswer {
  runsUntil: string;
  sentence: string;
}

export interface PlansView {
  tiers: PlanTier[];
  current: PlanSubscription | null;
}

// The plan tiers and the workspace account's subscription.
export const PLANS_KEY = '/billing/plans';

export const usePlans = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch('/billing/plans')).json();
  }, [fetch]);

  return useSWR<PlansView>(PLANS_KEY, load);
};

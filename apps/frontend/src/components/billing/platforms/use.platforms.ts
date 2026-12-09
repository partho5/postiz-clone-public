'use client';

// The accounts the plan connects (R25): the count against the limit and the account's channels.
import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface PlatformChannel {
  id: string;
  name: string;
  identifier: string;
  disabled: boolean;
  workspaceId: string;
  workspaceName: string;
}

export interface Platforms {
  used: number;
  // null: the plan connects any number
  limit: number | null;
  // the server's sentence once the limit is reached
  message: string | null;
  channels: PlatformChannel[];
}

export const PLATFORMS_KEY = '/integrations/platforms';

// The count as the server states it; an answer that is not one is an error, never a number.
export const usePlatforms = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const response = await fetch(PLATFORMS_KEY);
    if (!response.ok) {
      throw new Error('platforms unavailable');
    }
    return response.json();
  }, [fetch]);

  return useSWR<Platforms>(PLATFORMS_KEY, load);
};

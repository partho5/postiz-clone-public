'use client';

// Schedule Plan: the workspace's weekly posting rhythm, loaded from the server.
import { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { SchedulePlanView } from '@gitroom/nestjs-libraries/dtos/schedule-plan/schedule.plan.dto';

// The key the plan is cached under; a save writes the answer it got to it.
export const SCHEDULE_PLAN_KEY = '/schedule-plan';

// The workspace's Schedule Plan, with its time zone, the posts a day the account allows and whether this user may edit.
export const useSchedulePlan = () => {
  const fetch = useFetch();
  // Reads the plan; a refused or failed answer becomes an error so SWR never holds it as data.
  const load = useCallback(
    async (path: string): Promise<SchedulePlanView> => {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(`GET ${path} answered ${response.status}`);
      }
      return response.json();
    },
    [fetch]
  );

  return useSWR<SchedulePlanView>(SCHEDULE_PLAN_KEY, load);
};

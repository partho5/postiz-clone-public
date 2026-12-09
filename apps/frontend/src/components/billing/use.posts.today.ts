'use client';

// Today's posts against the plan's daily limit (C9): loaded once, kept fresh on focus and every minute, and
// asked again by whatever just wrote something.
import { useCallback } from 'react';
import useSWR, { mutate } from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';

export interface PostsToday {
  used: number;
  // 0 on a plan without posting
  limit: number;
  resetsAt: string;
}

export const POSTS_TODAY_KEY = '/posts/today';

// The count as the server states it; an answer that is not a count is an error, never a number.
export const usePostsToday = () => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    const response = await fetch(POSTS_TODAY_KEY);
    if (!response.ok) {
      throw new Error('posts today unavailable');
    }
    return response.json();
  }, [fetch]);

  return useSWR<PostsToday>(POSTS_TODAY_KEY, load, {
    revalidateOnFocus: true,
    refreshInterval: 60000,
    refreshWhenHidden: false,
  });
};

// Asks the server for today's count again, after something that may have changed it.
export const mutatePostsToday = async () => {
  await mutate(POSTS_TODAY_KEY);
};

'use client';

import { createContext, FC, ReactNode, useContext } from 'react';
import { User } from '@prisma/client';

// What the screens read to show or hide a part of the web app: the plan of the workspace's account and the parts it
// unlocks (the features the server sends), and the generators the server keeps switched off.
export interface UserTier {
  current: string;
  // The plan is a free one (price 0), whatever its name or key
  free: boolean;
  ai: boolean;
  image_generator: boolean;
  ai_video: boolean;
  public_api: boolean;
  webhooks: boolean;
  autoPost: boolean;
  team_members: boolean;
}
export interface UserPlan {
  plan: string;
  planFree: boolean;
  features: string[];
  switches: { aiImage: boolean; aiVideo: boolean; clipping: boolean };
}
const tierOf = ({ plan, planFree, features, switches }: UserPlan): UserTier => ({
  current: plan,
  free: planFree,
  ai: features.includes('ai_post_text'),
  image_generator: switches.aiImage,
  ai_video: switches.aiVideo,
  public_api: features.includes('api'),
  webhooks: features.includes('webhooks'),
  autoPost: features.includes('ai_agent'),
  team_members: features.includes('team_members'),
});
export const UserContext = createContext<
  | undefined
  | (User & {
      orgId: string;
      tier: UserTier;
      role: 'USER' | 'ADMIN' | 'SUPERADMIN';
      totalChannels: number;
      isLifetime?: boolean;
      impersonate: boolean;
      allowTrial: boolean;
      isTrailing: boolean;
      streakSince: string | null;
    })
>(undefined);
export const ContextWrapper: FC<{
  user: User &
    UserPlan & {
      orgId: string;
      role: 'USER' | 'ADMIN' | 'SUPERADMIN';
      totalChannels: number;
    };
  children: ReactNode;
}> = ({ user, children }) => {
  const values = user
    ? {
        ...user,
        tier: tierOf(user),
      }
    : ({} as any);
  return <UserContext.Provider value={values}>{children}</UserContext.Provider>;
};
export const useUser = () => useContext(UserContext);

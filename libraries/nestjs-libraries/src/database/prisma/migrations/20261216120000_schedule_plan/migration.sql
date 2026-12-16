-- Schedule Plan: the workspace's weekly posting rhythm. One column that may be empty is added; an empty one keeps
-- the channels' own posting times, so nothing changes for existing workspaces.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN "schedulePlan" JSONB;

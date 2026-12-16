-- Free video plans for signed-in accounts without the weekly plan (TSF-03): a planning session may be made on a free video
-- plan. One column, false for every existing session; nothing else changes.

-- AlterTable
ALTER TABLE "PlanSession" ADD COLUMN "freeGrant" BOOLEAN NOT NULL DEFAULT false;

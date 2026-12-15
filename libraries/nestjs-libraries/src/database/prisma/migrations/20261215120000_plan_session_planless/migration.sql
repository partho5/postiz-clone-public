-- A planning session may belong to no weekly plan (the phone's video without a weekly plan, TSS-01): one column is
-- loosened, nothing else changes.

-- AlterTable
ALTER TABLE "PlanSession" ALTER COLUMN "planId" DROP NOT NULL;

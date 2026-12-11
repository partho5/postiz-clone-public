-- Every video lot records how it was obtained (TSC-01): a source and a free-text note.
-- Safe on a live table: the columns are added empty, the existing rows are filled from their key and type,
-- and only then does source become required. Nothing a lot grants (amounts, expiry, keys) changes.

-- CreateEnum
CREATE TYPE "CreditBucketSource" AS ENUM ('TRIAL', 'PLAN_PAYMENT', 'PURCHASE', 'BONUS', 'REFUND', 'REVERSAL');

-- AlterTable
ALTER TABLE "CreditBucket" ADD COLUMN     "note" TEXT,
ADD COLUMN     "source" "CreditBucketSource";

-- The money-table policy is forced on the table owner too (20260926120000_money_rls), which would hide every
-- row from this backfill: it is lifted for the backfill and put back right after, in the same transaction.
ALTER TABLE "CreditBucket" NO FORCE ROW LEVEL SECURITY;

-- Backfill: a refund or reversal lot is what its type says, then the key says how a grant came (trial:<account>,
-- free:<account>:<month>, manual-bonus:<email>:<date>, paypal:event:<id>, paypal:capture:<id>, order:<id>), then the
-- type decides the rest (also a lot without a key).
UPDATE "CreditBucket" SET "source" = CASE
  WHEN "type" = 'REFUND' THEN 'REFUND'
  WHEN "type" = 'REVERSAL' THEN 'REVERSAL'
  WHEN "grantKey" LIKE 'trial:%' THEN 'TRIAL'
  WHEN "grantKey" LIKE 'free:%' THEN 'BONUS'
  WHEN "grantKey" LIKE 'manual-bonus:%' THEN 'BONUS'
  WHEN "grantKey" LIKE 'paypal:event:%' THEN 'PLAN_PAYMENT'
  WHEN "grantKey" LIKE 'paypal:capture:%' THEN 'PURCHASE'
  WHEN "grantKey" LIKE 'order:%' THEN 'PURCHASE'
  WHEN "type" = 'PLAN' THEN 'PLAN_PAYMENT'
  WHEN "type" IN ('EXTRA', 'SINGLE') THEN 'PURCHASE'
  ELSE 'TRIAL'
END::"CreditBucketSource",
"note" = CASE
  WHEN "type" IN ('REFUND', 'REVERSAL') THEN NULL
  WHEN "grantKey" LIKE 'free:%' THEN 'old monthly free allowance'
  WHEN "grantKey" LIKE 'manual-bonus:%' THEN 'manual bonus'
  ELSE NULL
END
WHERE "source" IS NULL;

ALTER TABLE "CreditBucket" FORCE ROW LEVEL SECURITY;

-- Every row has a source now
ALTER TABLE "CreditBucket" ALTER COLUMN "source" SET NOT NULL;

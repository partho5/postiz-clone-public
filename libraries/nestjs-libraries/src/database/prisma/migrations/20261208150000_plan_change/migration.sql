-- Changing plan (R9, R10): the plan PayPal will bill from the next period is kept on the subscription until
-- its next sale arrives, and an order records the day the videos it bought last until.

-- AlterTable
ALTER TABLE "BillingSubscription" ADD COLUMN     "pendingPlanKey" TEXT;

-- AlterTable
ALTER TABLE "VideoOrder" ADD COLUMN     "validUntil" TIMESTAMP(3);

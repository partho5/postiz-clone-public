-- The new pricing (Free / Post / Edit + Post): models for plan periods, video orders, free tool
-- uses and device links. The old tier tables are deleted; no users exist, so nothing is carried over.

-- DropForeignKey
ALTER TABLE "CreditPlanOverride" DROP CONSTRAINT "CreditPlanOverride_actionKey_fkey";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_organizationId_fkey";

-- AlterEnum
ALTER TYPE "CreditBucketType" RENAME TO "CreditBucketType_old";
CREATE TYPE "CreditBucketType" AS ENUM ('PLAN', 'EXTRA', 'SINGLE', 'TRIAL', 'REFUND', 'REVERSAL');
ALTER TABLE "CreditBucket" ALTER COLUMN "type" TYPE "CreditBucketType" USING (
    CASE "type"::text
        WHEN 'GRANT' THEN 'PLAN'
        WHEN 'TOPUP' THEN 'EXTRA'
        WHEN 'PROMO' THEN 'TRIAL'
        ELSE "type"::text
    END
)::"CreditBucketType";
DROP TYPE "CreditBucketType_old";

-- DropIndex
DROP INDEX "PaypalPlan_tierKey_environment_key";

-- AlterTable
ALTER TABLE "BillingSubscription" RENAME COLUMN "tierKey" TO "planKey";
ALTER TABLE "BillingSubscription" ADD COLUMN     "lockedPriceCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lockedVideos" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "periodStart" TIMESTAMP(3),
ADD COLUMN     "pricePaidCents" INTEGER;
ALTER TABLE "BillingSubscription" ALTER COLUMN "lockedPriceCents" DROP DEFAULT,
ALTER COLUMN "lockedVideos" DROP DEFAULT;

-- AlterTable
ALTER TABLE "PaypalPlan" RENAME COLUMN "tierKey" TO "planKey";

-- AlterTable
ALTER TABLE "CreditBucket" ADD COLUMN     "periodStart" TIMESTAMP(3),
ADD COLUMN     "unitPriceCents" INTEGER;

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "aiEditId" TEXT,
ADD COLUMN     "source" TEXT;

-- DropTable
DROP TABLE "TopupOrder";

-- DropTable
DROP TABLE "CreditPlanOverride";

-- DropTable
DROP TABLE "CreditSetting";

-- DropTable
DROP TABLE "RecurringCharge";

-- DropTable
DROP TABLE "Subscription";

-- DropEnum
DROP TYPE "SubscriptionTier";

-- DropEnum
DROP TYPE "Period";

-- CreateTable
CREATE TABLE "VideoOrder" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "videos" INTEGER NOT NULL,
    "unitPriceCents" INTEGER NOT NULL,
    "priceCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "planKey" TEXT,
    "targetPlanKey" TEXT,
    "periodStart" TIMESTAMP(3),
    "paypalOrderId" TEXT NOT NULL,
    "captureId" TEXT,
    "status" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FreeToolUse" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT,
    "accountId" TEXT,
    "tool" TEXT NOT NULL,
    "recordingKey" TEXT NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreeToolUse_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeviceAccount" (
    "deviceId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "linkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trialGranted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "DeviceAccount_pkey" PRIMARY KEY ("deviceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "VideoOrder_paypalOrderId_key" ON "VideoOrder"("paypalOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "VideoOrder_captureId_key" ON "VideoOrder"("captureId");

-- CreateIndex
CREATE INDEX "VideoOrder_accountId_idx" ON "VideoOrder"("accountId");

-- CreateIndex
CREATE INDEX "FreeToolUse_deviceId_idx" ON "FreeToolUse"("deviceId");

-- CreateIndex
CREATE INDEX "FreeToolUse_accountId_idx" ON "FreeToolUse"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "FreeToolUse_deviceId_tool_recordingKey_key" ON "FreeToolUse"("deviceId", "tool", "recordingKey");

-- CreateIndex
CREATE INDEX "DeviceAccount_accountId_idx" ON "DeviceAccount"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PaypalPlan_planKey_priceCents_environment_key" ON "PaypalPlan"("planKey", "priceCents", "environment");

-- CreateIndex
CREATE INDEX "Post_aiEditId_idx" ON "Post"("aiEditId");

-- Free video plans (TSF-01): the ledger of the free AI video plans (Instant video plan), one row per planning
-- session, counted per phone and per account. One new table; nothing existing changes.

-- CreateTable
CREATE TABLE "FreePlanUse" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "accountId" TEXT,
    "sessionId" TEXT NOT NULL,
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FreePlanUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FreePlanUse_sessionId_key" ON "FreePlanUse"("sessionId");

-- CreateIndex
CREATE INDEX "FreePlanUse_deviceId_idx" ON "FreePlanUse"("deviceId");

-- CreateIndex
CREATE INDEX "FreePlanUse_accountId_idx" ON "FreePlanUse"("accountId");

-- CreateIndex
CREATE INDEX "FreePlanUse_createdAt_idx" ON "FreePlanUse"("createdAt");

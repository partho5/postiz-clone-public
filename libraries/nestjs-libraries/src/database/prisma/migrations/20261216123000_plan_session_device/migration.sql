-- Free guest video plans (TSF-02): a planning session may belong to a phone that is not signed in (the sessions of the
-- one system guest workspace). One nullable column and its index; nothing existing changes.

-- AlterTable
ALTER TABLE "PlanSession" ADD COLUMN "deviceId" TEXT;

-- CreateIndex
CREATE INDEX "PlanSession_deviceId_idx" ON "PlanSession"("deviceId");

-- AlterTable
ALTER TABLE "PlanDay" ADD COLUMN "recordedById" TEXT;

-- AlterTable
ALTER TABLE "PlanInstantIdea" ADD COLUMN "recordedById" TEXT;

-- CreateIndex
CREATE INDEX "AiCaption_userId_createdAt_idx" ON "AiCaption"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiVideoEdit_userId_createdAt_idx" ON "AiVideoEdit"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PlanDay_recordedById_recordedAt_idx" ON "PlanDay"("recordedById", "recordedAt");

-- CreateIndex
CREATE INDEX "PlanInstantIdea_recordedById_recordedAt_idx" ON "PlanInstantIdea"("recordedById", "recordedAt");

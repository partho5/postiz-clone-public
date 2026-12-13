-- AI cost ledger (TCL-01): one new table, one row per AI call with its tokens and dollar cost. Nothing else changes.

-- CreateTable
CREATE TABLE "AiCost" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "area" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "call" TEXT,
    "model" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "editId" TEXT,
    "captionId" TEXT,
    "organizationId" TEXT,
    "userId" TEXT,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "cachedTokens" INTEGER,
    "images" INTEGER,
    "audioSeconds" DOUBLE PRECISION,
    "estimated" BOOLEAN NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "costMicroUsd" INTEGER NOT NULL,
    "priced" BOOLEAN NOT NULL,

    CONSTRAINT "AiCost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiCost_createdAt_idx" ON "AiCost"("createdAt");

-- CreateIndex
CREATE INDEX "AiCost_editId_idx" ON "AiCost"("editId");

-- CreateIndex
CREATE INDEX "AiCost_captionId_idx" ON "AiCost"("captionId");

-- CreateIndex
CREATE INDEX "AiCost_organizationId_createdAt_idx" ON "AiCost"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiCost_userId_createdAt_idx" ON "AiCost"("userId", "createdAt");


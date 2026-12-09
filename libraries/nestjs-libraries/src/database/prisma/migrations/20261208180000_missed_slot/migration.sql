-- Missed-slot posting (R26, R29): the brand's on/off switch (on by default) and the claim of each slot handled, so a
-- slot never gets more than one post.

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "missedSlotOn" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "MissedSlot" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slotAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissedSlot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MissedSlot_organizationId_slotAt_key" ON "MissedSlot"("organizationId", "slotAt");

-- AddForeignKey
ALTER TABLE "MissedSlot" ADD CONSTRAINT "MissedSlot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Clipping is no longer charged (it is off until the pricing file switches it on): the id of the held charge goes.

-- AlterTable
ALTER TABLE "Clipping" DROP COLUMN "creditsId";

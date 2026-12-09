-- One charge per AI edit (R15, R23): a re-run of the same level on the same recording points at the committed
-- charge of the first run, and captions no longer hold credits.

-- AlterTable
ALTER TABLE "AiVideoEdit" ADD COLUMN     "creditKey" TEXT;

-- AlterTable
ALTER TABLE "AiCaption" DROP COLUMN "creditState",
DROP COLUMN "textCreditState";

-- Daily post limit (R26): the rows one create request wrote share a batch, so a post sent to several channels is one post.
-- Posts written before it count as one post per group.

-- AlterTable
ALTER TABLE "Post" ADD COLUMN     "batchId" TEXT;

-- Existing rows: one batch per group
UPDATE "Post" SET "batchId" = "group";

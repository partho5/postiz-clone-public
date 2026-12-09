-- A lower config price is pushed to the older, dearer PayPal plans of the same plan key (R16): each plan
-- records the price PayPal charges on it now, next to the price it was created at.

-- AlterTable
ALTER TABLE "PaypalPlan" ADD COLUMN     "chargedCents" INTEGER;
UPDATE "PaypalPlan" SET "chargedCents" = "priceCents";
ALTER TABLE "PaypalPlan" ALTER COLUMN "chargedCents" SET NOT NULL;

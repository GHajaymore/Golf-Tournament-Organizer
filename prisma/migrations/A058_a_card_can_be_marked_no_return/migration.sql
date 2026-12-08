-- NR, "no return": the committee marks a card as started with no card returned
-- (the Golf Pro's ruling of 8 Dec 2026). Two nullable columns, no backfill, no
-- index: null is "no mark". Idempotent, so a second run changes nothing.

-- AlterTable
ALTER TABLE "Scorecard" ADD COLUMN IF NOT EXISTS "noReturnAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "noReturnBy" TEXT;

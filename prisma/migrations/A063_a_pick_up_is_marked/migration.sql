-- A STORED CARD SAYS WHICH HOLES WERE PICKED UP (PE design, 11 Dec 2026).
-- Nullable, no default, no backfill: an old card says nothing and reads exactly as it did
-- (domain/pick-up-mark.ts). A catalogue change only; safe to run twice.
ALTER TABLE "Scorecard" ADD COLUMN IF NOT EXISTS "pickUpMarks" TEXT;

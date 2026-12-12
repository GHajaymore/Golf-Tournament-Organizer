-- A Final result is a winner and a margin, not a card (QS2/QS3, 8 Dec 2026).
-- Empty for every existing row: rows are not back-marked by guessing from the
-- shape of the card, because a real card can have the same shape.
-- Idempotent, so a preview database that has run it once is unchanged.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "resultOnly" TEXT NOT NULL DEFAULT '';

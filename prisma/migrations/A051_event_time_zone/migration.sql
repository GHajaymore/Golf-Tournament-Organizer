-- AlterTable
-- P25: an away tournament keeps the venue's clock. "" = the club's own zone, so no existing tournament moves.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "timeZone" TEXT NOT NULL DEFAULT '';

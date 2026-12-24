-- The entry kept under scores (schema.prisma, Match.under). A constant default: no row is rewritten, and none is filled in.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "under" TEXT NOT NULL DEFAULT '';

-- A ROUND FREEZES THE INDEX TOO, for a match played at its own course (PE design, 13 Dec 2026).
-- Nullable, no default, no backfill: a round frozen before this says nothing, and its matches keep the
-- strokes they were given (domain/round-handicap.ts, rowForMatch). A catalogue change only; safe to run twice.
ALTER TABLE "RoundHandicap" ADD COLUMN IF NOT EXISTS "frozenIndex" DOUBLE PRECISION;

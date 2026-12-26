-- A score remembers which press put it there (24 Dec 2026), so a save that arrives late never replaces a newer one.
--
-- "writeNo" counts the writes of a card, as A075 already has it on "Match" and "MatchScorecard". "sends" says, hole by
-- hole, which write put the score there and what it was, and the last press taken from each page that keeps the card.
-- Both are written with the score, in the same UPDATE, and read only by the writers (domain/save-order.ts).
--
-- Adding only, with constant defaults: no row is rewritten and none is filled in. A row from before says "nobody known",
-- which is judged as it always was. No trigger: A075's are untouched, and a build that does not know these columns goes on
-- working. Safe to run twice.
ALTER TABLE "Scorecard" ADD COLUMN IF NOT EXISTS "writeNo" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TeamScorecard" ADD COLUMN IF NOT EXISTS "writeNo" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Scorecard" ADD COLUMN IF NOT EXISTS "sends" TEXT NOT NULL DEFAULT '';
ALTER TABLE "TeamScorecard" ADD COLUMN IF NOT EXISTS "sends" TEXT NOT NULL DEFAULT '';
ALTER TABLE "MatchScorecard" ADD COLUMN IF NOT EXISTS "sends" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "sends" TEXT NOT NULL DEFAULT '';

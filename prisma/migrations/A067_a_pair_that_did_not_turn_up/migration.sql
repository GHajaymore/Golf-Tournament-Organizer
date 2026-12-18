-- A pair that did not turn up, in a league of clubs (ruling 7, 14 Dec 2026).
-- Match.absentSide: the side that did not come (its Team id), 'both', or '' for nobody. What it is worth is written
-- on the match as any result is, so every reader already knows it; this says WHY, so the screen can say it and the
-- committee can put it back. Event.leagueAbsentPair: the league's own answer, '' for the Rules' (the pair loses).
-- Two empty defaults: no row is read differently. Safe to run twice.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "absentSide" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "leagueAbsentPair" TEXT NOT NULL DEFAULT '';

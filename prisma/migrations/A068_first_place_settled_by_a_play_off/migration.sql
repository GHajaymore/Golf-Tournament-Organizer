-- First place settled by a play-off (ruling 1, 14 Dec 2026).
-- Event.firstPlacePlayoffs: a JSON list, one entry for each first place a play-off decided: which (the tournament, or a
-- flight's Group id), who won it, the players who were level, the rounds they were level over, and where it ended. Read
-- and written through domain/first-place.ts only.
-- An empty default: nothing was recorded on any tournament there is, so no result moves. Safe to run twice.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "firstPlacePlayoffs" TEXT NOT NULL DEFAULT '';

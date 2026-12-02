-- AlterTable
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "scoreKeeping" TEXT NOT NULL DEFAULT '';

-- Backfill: an existing event takes the value its rounds already agree on, so its answer does not read
-- "One player per group" over rounds that are all "each". Changes no behaviour (nothing reads the event's value
-- for a round that exists) and touches no Stage row. Idempotent: only an event still holding '' is written.
UPDATE "Event" e SET "scoreKeeping" = s.v
FROM (SELECT "eventId", MIN("scoreKeeping") AS v FROM "Stage"
      GROUP BY "eventId" HAVING COUNT(DISTINCT "scoreKeeping") = 1) s
WHERE e.id = s."eventId" AND e."scoreKeeping" = '';

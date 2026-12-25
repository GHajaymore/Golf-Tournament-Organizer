-- A kept card remembers the club course it was kept from (P-COPY-CARD, 22 Dec 2026).
-- Event."fromCourseId": the course a tournament's own card was kept from, by "Keep those results as they were" or because
-- the tournament was completed. A plain id (no foreign key), so it outlives the course. Empty on every tournament there is: a kept
-- card already stored is not told apart from a typed one (counted read-only, a follow-up). Safe to run twice.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "fromCourseId" TEXT NOT NULL DEFAULT '';

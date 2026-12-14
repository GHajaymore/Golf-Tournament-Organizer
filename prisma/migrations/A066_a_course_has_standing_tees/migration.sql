-- A COURSE HAS STANDING TEES (RD-04; Golf Pro's ruling GP-2, 8 Dec 2026).
--
-- The club's own answer to "which tees do your men play from here?", asked once per course and kept. Null
-- for every course there is today: nobody has been asked, and guessing from the last event or from the order
-- on the card is what the ruling forbids. So there is no backfill.
--
-- SET NULL, not CASCADE or RESTRICT: deleting a set of tees must neither delete the course nor be refused; the
-- answer is simply no longer there and the create asks again. Nothing is scored off this column.
--
-- Idempotent, so a preview database that has run it once is unchanged (docs/claude/migrations.md).
ALTER TABLE "Course" ADD COLUMN IF NOT EXISTS "standingTeeId" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Course_standingTeeId_fkey'
  ) THEN
    ALTER TABLE "Course"
      ADD CONSTRAINT "Course_standingTeeId_fkey"
      FOREIGN KEY ("standingTeeId") REFERENCES "Tee"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

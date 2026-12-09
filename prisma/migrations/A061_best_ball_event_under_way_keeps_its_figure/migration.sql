-- A BEST BALL EVENT ALREADY UNDER WAY KEEPS ITS STARTING FIGURE (Golf Product Lead ruling 9, 9 Dec 2026).
--
-- From this release a Best Ball side is priced by its shape (75 / 85 / 100 by count). A060 keeps every
-- PLAYED round at the figure it was played at. This keeps the rest of an event that is under way: a
-- 36-hole event with round 1 played at 85 must not play round 2 at 75 because a release landed between
-- the rounds. The allowance is a term of the competition and belongs to the committee.
--
--   "kept"   an unplayed Best Ball round of an event that is UNDER WAY. It keeps 85 (90 in a match)
--            until the committee presses "Use the Rules' figure".
--   "moved"  an unplayed Best Ball round of an event with nothing played at all. It takes the per-side
--            figure, and the organizer is told once that it was 85 (90), with one press to keep it.
--
-- UNDER WAY is ANY round of the event played, in any format (PE review of #1701, M1): a league that has
-- played a stroke week, or a two-day event whose day 1 was a medal, is a competition in play ("a league
-- with weeks played"), and so is a knockout with a winner recorded (`BracketWinner`, keyed by the event,
-- not a round). Over-marking keeps the old figure, which changes nothing and is offered the Rules' figure;
-- under-marking would change a competition in play without a word.
-- PLAYED (a round) is A060's test (a returned card: a stroke above 0 on a stroke, match or team card; a hole
-- of a match decided), with a frozen row and a forfeit added. A played round is never marked: A060 or its
-- frozen rows already keep it at the figure it was played at.
-- A round with a committee figure of its own (handicapAllowance above 0, which includes every round A060
-- pinned) is never marked: the committee's figure wins flat, and a notice about 85 would be untrue.
-- The demo club is left out: it is replayed from its seed and has no committee to tell.
--
-- RUN ONCE, WHATEVER HAPPENS: the mark is made only in the run that creates the column. A second run
-- (a preview database meeting this file under a new name, docs/claude/migrations.md) finds the column and
-- changes nothing, so a round a committee has since moved is never marked "kept" again, and a round made
-- after the change is never marked at all. No played round, no figure and no other column is written.
-- The head-to-head types are not needed here: the figure kept is worked in the code
-- (`BEST_BALL_BEFORE_PER_SIDE`), from the round's own type, exactly as before this release.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'Stage' AND column_name = 'bestBallAtChange'
  ) THEN
    RETURN;
  END IF;

  ALTER TABLE "Stage" ADD COLUMN "bestBallAtChange" TEXT NOT NULL DEFAULT '';

  WITH played AS (
    SELECT p."id", p."eventId" FROM "Stage" p
    WHERE EXISTS (SELECT 1 FROM "RoundHandicap" r WHERE r."stageId" = p."id" AND r."frozen" IS NOT NULL)
      OR EXISTS (SELECT 1 FROM "Scorecard" c WHERE c."stageId" = p."id" AND c."strokes" ~ '[1-9]')
      OR EXISTS (SELECT 1 FROM "TeamScorecard" c WHERE c."stageId" = p."id" AND c."strokes" ~ '[1-9]')
      OR EXISTS (
        SELECT 1 FROM "MatchScorecard" c JOIN "Match" m ON m."id" = c."matchId"
        WHERE m."stageId" = p."id" AND c."strokes" ~ '[1-9]'
      )
      OR EXISTS (SELECT 1 FROM "Match" m WHERE m."stageId" = p."id" AND (m."holes" ~ '"[ABH]"' OR m."forfeitedBy" <> ''))
  )
  UPDATE "Stage" s
  SET "bestBallAtChange" = CASE
      WHEN EXISTS (SELECT 1 FROM played WHERE played."eventId" = s."eventId")
        OR EXISTS (SELECT 1 FROM "BracketWinner" w WHERE w."eventId" = s."eventId") THEN 'kept'
      ELSE 'moved'
    END
  FROM "Event" e JOIN "Organization" o ON o."id" = e."organizationId"
  WHERE e."id" = s."eventId"
    AND o."isDemo" = false
    AND lower(trim(s."format")) = 'best ball'
    AND s."handicapAllowance" = 0
    AND s."id" NOT IN (SELECT "id" FROM played);
END $$;

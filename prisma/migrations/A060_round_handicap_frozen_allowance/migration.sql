-- AlterTable
-- Renumbered from A053 on 9 Dec 2026 (main had reached A055; open branches hold A056-A059).
-- IF NOT EXISTS because a preview database that already ran it as A053 runs it again under
-- the new name (docs/claude/migrations.md, "A renumbered migration must be idempotent").
ALTER TABLE "RoundHandicap" ADD COLUMN IF NOT EXISTS "frozenAllowance" INTEGER;

-- A PLAYED BEST BALL ROUND KEEPS THE FIGURE IT WAS PLAYED AT (PE review M3, 9 Dec 2026).
--
-- From this release a Best Ball side is priced by its shape (75 / 85 / 100 by count). A round
-- frozen before it keeps 85 (90 in a match) because its frozen rows have no "frozenAllowance"
-- (`roundFrozenBeforeSideAllowance`). But a round that has scores and NO frozen row (scored before
-- the freeze shipped, and never run through scripts/freeze-played-rounds.ts) has no such marker,
-- and would be re-priced at deploy. So it is given, here, the figure it was played at, as the
-- round's committee figure: 85 at stroke play and Stableford, 90 in a match, which is exactly what
-- the code before this release gave it (`recommendedAllowance`: Best Ball 85, 90 head to head).
-- A committee figure wins, flat, for every side, so no number on any screen moves.
--
-- Only a round with no committee figure of its own (0), no frozen row, and a result in it: a
-- returned card (a stroke above 0 on a stroke, match or team card, `isReturnedCard`) or a hole of
-- a match decided. Over-inclusion is safe (it keeps the old figure); a round with nothing in it
-- takes the new figures. Running it twice changes nothing: the figure it writes is above 0.
-- The head-to-head types are `STAGE_TYPES` with `headToHead: true` in src/lib/stage-types.ts.
UPDATE "Stage" s
SET "handicapAllowance" = CASE
    WHEN s."type" IN ('Round Robin', 'Single Match Stage', 'Bracket Stage', 'Team Session') THEN 90
    ELSE 85
  END
WHERE lower(trim(s."format")) = 'best ball'
  AND s."handicapAllowance" = 0
  AND NOT EXISTS (SELECT 1 FROM "RoundHandicap" r WHERE r."stageId" = s."id" AND r."frozen" IS NOT NULL)
  AND (
    EXISTS (SELECT 1 FROM "Scorecard" c WHERE c."stageId" = s."id" AND c."strokes" ~ '[1-9]')
    OR EXISTS (SELECT 1 FROM "TeamScorecard" c WHERE c."stageId" = s."id" AND c."strokes" ~ '[1-9]')
    OR EXISTS (
      SELECT 1 FROM "MatchScorecard" c JOIN "Match" m ON m."id" = c."matchId"
      WHERE m."stageId" = s."id" AND c."strokes" ~ '[1-9]'
    )
    OR EXISTS (SELECT 1 FROM "Match" m WHERE m."stageId" = s."id" AND m."holes" ~ '"[ABH]"')
  );

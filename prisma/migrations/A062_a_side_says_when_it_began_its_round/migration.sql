-- A BEST BALL SIDE SAYS WHEN IT BEGAN ITS ROUND (GPL ruling 10 Dec 2026; PE design A062, slice 1: RECORD only).
--
-- A Best Ball side has begun a round when a hole score is saved in that round for one of its members while he
-- is on the side (or on the side's own card). Nothing else starts it. `SideInRound` records that instant, one
-- row per side per round (a tournament-wide side plays several rounds; a per-player column would let a moved
-- player carry the start). `thereAtFreeze` records that the side had a member when the round first froze: a
-- fact that cannot be rebuilt later (as `frozenPar`, A055), read only behind A_SIDE_THERE_AT_THE_FREEZE_HAS_BEGUN.
-- From this release the app writes it (`services/side-in-round.ts`); no figure reads it until slice 2.
--
-- BACKFILL: only a side that has a member AND holds a returned card in the round is stamped; every other side
-- stays unstamped (an empty side with old cards, a membered side with none, any round not Best Ball).
--   - Which sides a round is played in is `sidesOfRound`: the round's own sides where it has any, else the
--     tournament's (`stageId` null). Never both.
--   - A returned card is `isReturnedCard` (a stroke above 0), the same test A060 and A061 use: on the side's
--     card, or on a member's own card. On migration day a card entered before he joined cannot be told from a
--     later one, and over-stamping is the safe direction: it keeps the figure today's code already gives.
--   - `beganAt` is the round's earliest `frozenAt`; where a carded round has no frozen instant, the side's
--     `createdAt`. Never now(). Only its presence is ever read.
--   - The id is opaque text made here, because Prisma's cuid() default is made in the client.
--   - No `RoundHandicap` row is written, so no `frozenAllowance` changes. The demo club is not left out: this
--     is scoring state, not a message or a count.
--
-- RUN ONCE, WHATEVER HAPPENS: the whole file returns if the table exists. Load-bearing: a second run (a preview
-- database meeting this file under a new name, docs/claude/migrations.md) would re-stamp a side that has since
-- been emptied, because its old cards still sit under the team. On an empty database it creates the table and
-- inserts nothing; every table it reads is made by an earlier folder.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'SideInRound'
  ) THEN
    RETURN;
  END IF;

  -- CreateTable
  CREATE TABLE "SideInRound" (
      "id" TEXT NOT NULL,
      "eventId" TEXT NOT NULL,
      "stageId" TEXT NOT NULL,
      "teamId" TEXT NOT NULL,
      "beganAt" TIMESTAMP(3),
      "thereAtFreeze" BOOLEAN NOT NULL DEFAULT false,

      CONSTRAINT "SideInRound_pkey" PRIMARY KEY ("id")
  );

  -- CreateIndex
  CREATE INDEX "SideInRound_eventId_idx" ON "SideInRound"("eventId");

  -- CreateIndex
  CREATE INDEX "SideInRound_teamId_idx" ON "SideInRound"("teamId");

  -- CreateIndex
  CREATE UNIQUE INDEX "SideInRound_stageId_teamId_key" ON "SideInRound"("stageId", "teamId");

  -- AddForeignKey
  ALTER TABLE "SideInRound" ADD CONSTRAINT "SideInRound_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE CASCADE ON UPDATE CASCADE;

  -- AddForeignKey
  ALTER TABLE "SideInRound" ADD CONSTRAINT "SideInRound_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "Stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

  -- AddForeignKey
  ALTER TABLE "SideInRound" ADD CONSTRAINT "SideInRound_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

  -- BACKFILL: a side with a member that holds a returned card in a Best Ball round.
  INSERT INTO "SideInRound" ("id", "eventId", "stageId", "teamId", "beganAt")
  SELECT
    'a062' || md5(s."id" || ':' || t."id"),
    s."eventId", s."id", t."id",
    COALESCE(
      (SELECT min(r."frozenAt") FROM "RoundHandicap" r WHERE r."stageId" = s."id" AND r."frozen" IS NOT NULL),
      t."createdAt"
    )
  FROM "Stage" s
  JOIN "Team" t ON t."eventId" = s."eventId"
    AND (
      t."stageId" = s."id"
      OR (t."stageId" IS NULL AND NOT EXISTS (SELECT 1 FROM "Team" o WHERE o."stageId" = s."id"))
    )
  WHERE lower(trim(s."format")) = 'best ball'
    AND EXISTS (SELECT 1 FROM "TeamMember" m WHERE m."teamId" = t."id")
    AND (
      EXISTS (
        SELECT 1 FROM "TeamScorecard" c
        WHERE c."stageId" = s."id" AND c."teamId" = t."id" AND c."strokes" ~ '[1-9]'
      )
      OR EXISTS (
        SELECT 1 FROM "Scorecard" c JOIN "TeamMember" m ON m."playerId" = c."playerId"
        WHERE m."teamId" = t."id" AND c."stageId" = s."id" AND c."strokes" ~ '[1-9]'
      )
    )
  ON CONFLICT DO NOTHING;
END $$;

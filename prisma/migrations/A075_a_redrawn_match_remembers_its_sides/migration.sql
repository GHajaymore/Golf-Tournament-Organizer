-- A match drawn again remembers the sides it had (n13, 23 Dec 2026; the match half of A074's rule).
--
-- Draw again gives a match already made two new players and keeps its row. A phone opened before it held the same match
-- id, so "Ann won hole 1", tapped on Ann v Bea, was written on Cat v Ann as CAT's hole. Every door that writes a match
-- now sends the pair its page drew and holds it in the WHERE of its write. These columns hold the history the doors ask,
-- and the two triggers below hold the rule in the DATABASE as well, so a build that does not know these columns (the
-- minutes of a deploy, a warm function) cannot write the old way either.
--
-- Prisma does not model triggers or functions: `prisma migrate diff` never shows them, so a drift "fixed by hand" could
-- drop one unseen. `the-database-holds-the-tie-rule.audit.test.ts` asserts both exist.
--
-- Additive, constant defaults (no table rewrite), `IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP ... IF EXISTS`:
-- safe on a populated database and safe to run twice.

-- The sides the match was drawn with before, oldest first: JSON [{"a":"<id>","b":"<id>","at":"<ISO instant>"}].
-- "" on a match never drawn again. An entry with "a" and "b" empty: drawn again before this was kept, sides not known.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "drawnFrom" TEXT NOT NULL DEFAULT '';
-- Moved on by every write of a result, or of a card, made under the rule. How the triggers know such a write.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "writeNo" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "MatchScorecard" ADD COLUMN IF NOT EXISTS "writeNo" INTEGER NOT NULL DEFAULT 0;

-- Matches drawn again BEFORE this was kept, from the club's own record of the press: a round's one match (the line names
-- the match), and a play-off for third moved by a changed semi-final (the line names the tournament only, so the one
-- match of round 0 in it is marked). Marking one that was made afresh since is the safe side: only a save that does not
-- say which pair it was for is refused on it.
UPDATE "Match" m SET "drawnFrom" = '[{"a":"","b":"","at":""}]'
 WHERE m."drawnFrom" = ''
   AND (
     EXISTS (
       SELECT 1 FROM "AuditLog" l
        WHERE l."matchId" = m.id AND l.action = 'single-match'
          AND l.detail LIKE 'Drew this round''s match again:%'
     )
     OR (
       m."round" = 0
       AND EXISTS (
         SELECT 1 FROM "AuditLog" l
          WHERE l."eventId" = m."eventId" AND l.action = 'third-place'
            AND l.detail LIKE 'The play-off for third is now %'
       )
     )
   );

-- Trigger 1, on a match between two players (a match of sides is never drawn again in place):
--   (a) its players changed and the writer kept no history: the pair it had is kept, in the shape the app writes;
--   (b) a result written on a match drawn again, by a write that does not move "writeNo" on, is refused, SQLSTATE TQ013.
CREATE OR REPLACE FUNCTION "tq_match_remembers_its_sides"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF COALESCE(OLD."teamAId", '') <> '' OR COALESCE(OLD."teamBId", '') <> '' THEN
    RETURN NEW;
  END IF;
  IF (NEW."playerAId" IS DISTINCT FROM OLD."playerAId" OR NEW."playerBId" IS DISTINCT FROM OLD."playerBId")
     AND NEW."drawnFrom" IS NOT DISTINCT FROM OLD."drawnFrom" THEN
    NEW."drawnFrom" := (
      COALESCE(NULLIF(OLD."drawnFrom", ''), '[]')::jsonb
      || jsonb_build_array(jsonb_build_object(
           'a', OLD."playerAId",
           'b', OLD."playerBId",
           'at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
         ))
    )::text;
  END IF;
  IF OLD."drawnFrom" <> ''
     AND NEW."drawnFrom" IS NOT DISTINCT FROM OLD."drawnFrom"
     AND NEW."writeNo" IS NOT DISTINCT FROM OLD."writeNo"
     AND (NEW."holes" IS DISTINCT FROM OLD."holes"
          OR NEW."resultOnly" IS DISTINCT FROM OLD."resultOnly"
          OR NEW."forfeitedBy" IS DISTINCT FROM OLD."forfeitedBy"
          OR NEW."absentSide" IS DISTINCT FROM OLD."absentSide") THEN
    RAISE EXCEPTION 'TQ013: a result does not say which pair it is for, and this match was drawn again'
      USING ERRCODE = 'TQ013';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "match_remembers_its_sides" ON "Match";
CREATE TRIGGER "match_remembers_its_sides"
  BEFORE UPDATE ON "Match"
  FOR EACH ROW EXECUTE FUNCTION "tq_match_remembers_its_sides"();

-- Trigger 2: a stroke card written on a match drawn again, by a write that does not move the card's "writeNo" on, is
-- refused, SQLSTATE TQ013. It shares the match's row lock, so it waits for a redraw in flight and reads what it left.
--
-- THE EVENT BEFORE THE MATCH, for a card that is new. Its foreign key takes the event FOR KEY SHARE whatever the writer
-- does, but only after this has run. A writer that had not taken the event itself (the build before this one, in the
-- minutes of a deploy) then held the match and waited for the event, while a clear or a redraw held the event and waited
-- for the match, and the database ended one of the two (40P01): it was the card. Taken here first, it waits holding nothing.
CREATE OR REPLACE FUNCTION "tq_match_card_says_its_pair"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  was TEXT;
  said BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM 1 FROM "Event" e WHERE e.id = NEW."eventId" FOR KEY SHARE;
  END IF;
  SELECT m."drawnFrom" INTO was FROM "Match" m WHERE m.id = NEW."matchId" FOR SHARE;
  IF TG_OP = 'INSERT' THEN
    said := COALESCE(NEW."writeNo", 0) > 0;
  ELSE
    said := NEW."writeNo" IS DISTINCT FROM OLD."writeNo";
  END IF;
  IF COALESCE(was, '') <> '' AND NOT said THEN
    RAISE EXCEPTION 'TQ013: a card does not say which pair it is for, and this match was drawn again'
      USING ERRCODE = 'TQ013';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "match_card_says_its_pair" ON "MatchScorecard";
CREATE TRIGGER "match_card_says_its_pair"
  BEFORE INSERT OR UPDATE OF "strokes" ON "MatchScorecard"
  FOR EACH ROW EXECUTE FUNCTION "tq_match_card_says_its_pair"();

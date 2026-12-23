-- A knockout result names the tie it was recorded on (n14, 23 Dec 2026; design-redraw-race-final, section 2).
--
-- A secretary's page drawn before a corrected card made the draw again pressed "Ann won" on Ann v Dee, and the result
-- was recorded on whoever held that place now: Ann beat Cal, a match nobody played. Every door now sends the two players
-- its page drew and writes them down under the event's lock. These columns hold them, and the two triggers below hold
-- the rule in the DATABASE as well, so a build that does not know these columns (the minutes of a deploy, a warm
-- function) cannot write the old way either.
--
-- The schema's FIRST triggers. Prisma does not model triggers or functions: `prisma migrate diff` never shows them,
-- so a drift "fixed by hand" could drop one unseen. `the-database-holds-the-tie-rule.audit.test.ts` asserts both exist.
--
-- Additive, constant defaults (no table rewrite), `IF NOT EXISTS` / `CREATE OR REPLACE` / `DROP ... IF EXISTS`:
-- safe on a populated database and safe to run twice.

-- "a|b": the tie as the club read it under the lock when the report was filed. "" on a report filed before this.
ALTER TABLE "BracketReport" ADD COLUMN IF NOT EXISTS "players" TEXT NOT NULL DEFAULT '';
-- "a|b": the tie the result was recorded on. "" on a result recorded before this.
ALTER TABLE "BracketWinner" ADD COLUMN IF NOT EXISTS "players" TEXT NOT NULL DEFAULT '';
-- The draw as it stood the last time a non-empty draw was replaced: non-empty means the draw HAS changed.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "bracketDrawWas" TEXT NOT NULL DEFAULT '';

-- Trigger 1: a non-empty draw that changes is kept in "bracketDrawWas", unless the writer set "bracketDrawWas" itself.
-- So the record is left whichever build made the change.
CREATE OR REPLACE FUNCTION "tq_event_keeps_the_draw_it_had"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."bracketDraw" IS DISTINCT FROM OLD."bracketDraw"
     AND OLD."bracketDraw" <> ''
     AND NEW."bracketDrawWas" IS NOT DISTINCT FROM OLD."bracketDrawWas" THEN
    NEW."bracketDrawWas" := OLD."bracketDraw";
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "event_keeps_the_draw_it_had" ON "Event";
CREATE TRIGGER "event_keeps_the_draw_it_had"
  BEFORE UPDATE OF "bracketDraw" ON "Event"
  FOR EACH ROW EXECUTE FUNCTION "tq_event_keeps_the_draw_it_had"();

-- Trigger 2: a knockout result written with no tie ("players" '') on a tournament whose draw has changed is refused,
-- SQLSTATE TQ014. It takes the event's row lock first (the lock `lockEventFirst` takes), so it waits for a redraw in
-- flight and reads what it left. A tournament whose draw never changed is not asked: a result recorded there is on
-- the only draw there has been. It fires on UPDATE OF "winnerId" only, on purpose: the margin's own write (an update
-- of "result" alone) names no tie and must not fire it.
CREATE OR REPLACE FUNCTION "tq_bracket_winner_names_its_tie"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  was TEXT;
BEGIN
  SELECT e."bracketDrawWas" INTO was FROM "Event" e WHERE e.id = NEW."eventId" FOR UPDATE;
  IF COALESCE(was, '') <> '' AND COALESCE(NEW."players", '') = '' THEN
    RAISE EXCEPTION 'TQ014: a knockout result names no tie, and this tournament''s draw has changed'
      USING ERRCODE = 'TQ014';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "bracket_winner_names_its_tie" ON "BracketWinner";
CREATE TRIGGER "bracket_winner_names_its_tie"
  BEFORE INSERT OR UPDATE OF "winnerId" ON "BracketWinner"
  FOR EACH ROW EXECUTE FUNCTION "tq_bracket_winner_names_its_tie"();

-- A round remembers who was drawn together (24 Dec 2026), so that scores a phone kept for a player since moved to another
-- group are known for what they are. A round's tee sheet is one column, written over by every change; this keeps the groups
-- a change to a SHOWN sheet left behind: JSON [{ "at": "...", "players": ["id", ...] }], oldest first, the newest 300.
--
-- Adding only, with a constant default: no row is rewritten and none is filled in. "" is a round nobody has been moved in,
-- and a build that does not know the column goes on working. No trigger. Safe to run twice.
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "teeGroupsWas" TEXT NOT NULL DEFAULT '';

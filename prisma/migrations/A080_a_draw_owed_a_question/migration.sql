-- A round whose scores changed while its knockout draw could not be checked is remembered (23 Dec 2026).
--
-- A card corrected in a closed round asks the draw again. A tournament busy with another save could not answer, and
-- nothing remembered the question. Set as the question is put, taken off by the next answer (`keepPublishedDraw`).
-- On the round and not the tournament: writing it waits for no lock on the tournament, which is the lock it is about.
--
-- Additive: nullable, no default, no backfill, `IF NOT EXISTS`. Safe on a populated database and safe to run twice.
ALTER TABLE "Stage" ADD COLUMN IF NOT EXISTS "drawOwedAt" TIMESTAMP(3);

-- The tournament's tees, kept by the app and not chosen by a person (19 Dec 2026).
-- Event.defaultTeeKept: true where nobody had chosen the tees and a second course was put on the tournament, so the set it
-- was being played off was written down as Event."defaultTeeId" before the app could no longer tell which it was. Strokes are
-- worked from the set either way; publishing still asks for the tees, as it did before the set was kept.
-- False on every tournament there is: a set stored today is one somebody chose. Safe to run twice.
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "defaultTeeKept" BOOLEAN NOT NULL DEFAULT false;

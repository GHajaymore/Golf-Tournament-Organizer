-- A match whose course was written by the app and not named by a person (19 Dec 2026).
-- Match."courseKept": true where players choose their course, the match was already played at the only one, and a second course
-- was then named: Match."courseId" was written so the match does not lose its card. It was played where its round froze the
-- strokes, so it keeps those strokes; a match that somebody gave a course is worked from the frozen index at that course.
-- False on every match there is: a course stored today is one somebody named. Safe to run twice.
ALTER TABLE "Match" ADD COLUMN IF NOT EXISTS "courseKept" BOOLEAN NOT NULL DEFAULT false;

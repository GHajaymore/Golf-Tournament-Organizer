-- A group's side game stays with the people who agreed it (Golf Pro, 8 Dec 2026, on #1582; D19-REDRAW-GAME, 22 Dec 2026).
-- SideGame."agreedWith": who a group's game was agreed between, written from the sheet as it stood the first time a tee
-- sheet is saved over that group. Empty on every game there is: read as the group the sheet has now, which is what every
-- reader did before. The column as Prisma writes a String[] with a default (as Player."playWith"). Safe to run twice.
ALTER TABLE "SideGame" ADD COLUMN IF NOT EXISTS "agreedWith" TEXT[] DEFAULT ARRAY[]::TEXT[];

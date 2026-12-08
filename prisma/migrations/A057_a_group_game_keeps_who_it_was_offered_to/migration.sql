-- A2.5 (Golf Pro, 8 Dec 2026): a group's side game keeps the people it was offered to through a
-- redraw. Empty for every existing row, which reads exactly as before (offered to the group on the sheet).
-- Generated with `prisma migrate diff` (no database touched); IF NOT EXISTS so a second run changes nothing.
-- AlterTable
ALTER TABLE "SideGame" ADD COLUMN IF NOT EXISTS "offeredTo" TEXT[] DEFAULT ARRAY[]::TEXT[];

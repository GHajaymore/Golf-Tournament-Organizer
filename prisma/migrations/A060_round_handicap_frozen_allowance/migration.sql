-- AlterTable
-- Renumbered from A053 on 9 Dec 2026 (main had reached A055; open branches hold A056-A059).
-- IF NOT EXISTS because a preview database that already ran it as A053 runs it again under
-- the new name (docs/claude/migrations.md, "A renumbered migration must be idempotent").
ALTER TABLE "RoundHandicap" ADD COLUMN IF NOT EXISTS "frozenAllowance" INTEGER;

import "dotenv/config";
import { describe, it, expect, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { AUDIT_LOCK_CLASS, AUDIT_LOCK_OBJECT } from "../../../vitest.audit.global-setup";

/**
 * B151: while an audit run is under way it holds the database's audit lock, so a second run queues.
 *
 * A second, separate connection (this test's own) asks for the lock the run's global setup took. If the global
 * setup were dropped from `vitest.audit.config.ts`, the lock would be free here and this fails. The run's own
 * holder is visible in `pg_locks` too: exactly one backend holds it IN THIS DATABASE. `pg_locks` is server-wide and an
 * advisory lock is per database, so another database's run on the same server (another worktree's) holds the same
 * key; the count is taken for `current_database()` only.
 */
const prisma = new PrismaClient();
afterAll(() => prisma.$disconnect());

describe("an audit run holds the database alone", () => {
  it("cannot be taken by another connection while this run is under way", async () => {
    const [{ ok }] = await prisma.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(${AUDIT_LOCK_CLASS}::int, ${AUDIT_LOCK_OBJECT}::int) AS ok`;
    if (ok) await prisma.$queryRaw`SELECT pg_advisory_unlock(${AUDIT_LOCK_CLASS}::int, ${AUDIT_LOCK_OBJECT}::int)`;
    expect(ok, "the audit lock was free: the run's global setup did not take it").toBe(false);
  });

  it("is held by exactly one backend", async () => {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM pg_locks l
      JOIN pg_database d ON d.oid = l.database AND d.datname = current_database()
      WHERE l.locktype = 'advisory' AND l.classid = ${AUDIT_LOCK_CLASS}::oid AND l.objid = ${AUDIT_LOCK_OBJECT}::oid AND l.granted`;
    expect(Number(rows[0].n)).toBe(1);
  });
});

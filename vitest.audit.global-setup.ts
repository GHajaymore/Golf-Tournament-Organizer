/**
 * One audit run per database at a time (backlog B151).
 *
 * The audit suite writes real rows into ONE shared development database. On 2026-11-29 three builders ran it
 * at the same moment and tests that pass alone failed: an approved-card foreign-key error on its fixture
 * event, sign-in-doors 3b, and two rate-limit tests that share `RateLimitHit` rows. Inside one run the files
 * are already serial (`fileParallelism: false`), so the collision is BETWEEN runs, and this is the audit's
 * version of the e2e shared-fixture rule.
 *
 * The lock is a session-level Postgres advisory lock, taken on a dedicated one-connection client and held
 * until teardown. A session lock belongs to the connection, not to a transaction, so:
 *   - a run that crashes, is killed, or loses its machine releases it by itself: the operating system closes
 *     the socket and Postgres frees every session lock of a closed backend (the query engine runs inside this
 *     process, so nothing can outlive it holding the connection). There is no lock file to go stale.
 *   - the lock is on the DIRECT url (`DATABASE_URL`), never the pooled one: a transaction-mode pooler hands
 *     each statement a different backend and would take and drop the lock on different connections.
 *
 * It is a lock on the database, so it needs no coordination between worktrees: whoever points at the same
 * database queues behind whoever holds it. Two runs against DIFFERENT databases (CI's throwaway container,
 * one per job) never meet, so CI's one run takes the lock at once and never waits.
 *
 * Waiting: `pg_try_advisory_lock` polled every few seconds, so the wait can be reported and bounded. After
 * `AUDIT_LOCK_WAIT_MS` (default 30 minutes) the run fails with a message that names the holder.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";

/** Two-int form of the key so `pg_locks` can be asked who holds it (classid, objid). */
export const AUDIT_LOCK_CLASS = 1951;
export const AUDIT_LOCK_OBJECT = 151;

const POLL_MS = Number(process.env.AUDIT_LOCK_POLL_MS || 2_000);
const WAIT_MS = Number(process.env.AUDIT_LOCK_WAIT_MS || 30 * 60_000);

let client: PrismaClient | null = null;

function lockUrl(): string {
  const raw = process.env.DATABASE_URL || process.env.PRISMA_DATABASE_URL;
  if (!raw) throw new Error("audit lock: neither DATABASE_URL nor PRISMA_DATABASE_URL is set");
  const url = new URL(raw);
  // ONE connection: every statement of this client, lock and unlock included, runs on the same backend.
  url.searchParams.set("connection_limit", "1");
  url.searchParams.set("pool_timeout", "0");
  return url.toString();
}

async function holderSince(c: PrismaClient): Promise<string> {
  const rows = await c.$queryRaw<{ since: Date | null }[]>`
    SELECT a.backend_start AS since
    FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
    WHERE l.locktype = 'advisory' AND l.classid = ${AUDIT_LOCK_CLASS}::oid AND l.objid = ${AUDIT_LOCK_OBJECT}::oid
    LIMIT 1`;
  const since = rows[0]?.since;
  return since ? new Date(since).toISOString() : "an unknown time";
}

export async function setup(): Promise<void> {
  const c = new PrismaClient({ datasources: { db: { url: lockUrl() } } });
  const started = Date.now();
  let told = false;
  try {
    for (;;) {
      const got = await c.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_lock(${AUDIT_LOCK_CLASS}::int, ${AUDIT_LOCK_OBJECT}::int) AS ok`;
      if (got[0]?.ok) break;
      const since = await holderSince(c);
      if (!told) {
        console.log(`audit run waiting: another audit run holds the database since ${since}`);
        told = true;
      }
      if (Date.now() - started > WAIT_MS) {
        throw new Error(
          `audit run gave up: another audit run has held the database since ${since} and ${Math.round(WAIT_MS / 1000)} seconds of waiting passed.` +
            `Wait for it to finish (it releases the lock itself, even if it crashes) and run again.`,
        );
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  } catch (e) {
    await c.$disconnect().catch(() => {});
    throw e;
  }
  if (told) console.log(`audit run proceeding after ${Math.round((Date.now() - started) / 1000)}s wait`);
  client = c;
}

export async function teardown(): Promise<void> {
  if (!client) return;
  try {
    await client.$queryRaw`SELECT pg_advisory_unlock(${AUDIT_LOCK_CLASS}::int, ${AUDIT_LOCK_OBJECT}::int)`;
  } finally {
    await client.$disconnect();
    client = null;
  }
}

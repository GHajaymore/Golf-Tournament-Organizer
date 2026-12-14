import { Prisma } from "@prisma/client";

/**
 * HOW MANY TIMES ONE SCREEN READS THE DATABASE, COUNTED IN A TEST RUN AND NOWHERE ELSE.
 *
 * A casual round's screen read the database 323 times to draw itself once (14 Dec 2026), and nothing had ever counted.
 * `e2e/reads-per-draw.spec.ts` now does, against the ceilings in `e2e/read-budgets.ts`, off the file this writes.
 *
 * IT IS CLOSED UNLESS BOTH HALVES ARE PRESENT, as `e2e-force-error.ts` is:
 *
 *   - the server was started with `E2E_COUNT_READS`, the file to write to. Only `scripts/ci/slow-request-env.mjs` sets
 *     it, for the test server; and
 *   - the server is not on Vercel, production or preview, even if the variable were set there by mistake.
 *
 * Without both, `db.ts` builds the client it always built and nothing here runs again.
 *
 * WHAT IS WRITTEN IS THE NAME OF A TABLE, and nothing else: one of the schema's own (`Prisma.ModelName`), or "other". A
 * name is looked up in that list, never copied out of the statement, so no SQL, no value and no person can reach the
 * file. And only while the file is there: the spec makes it before it counts and takes it away after.
 */
export function readsLogFile(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const file = env.E2E_COUNT_READS;
  if (!file) return null;
  // Never on any Vercel deployment.
  if (env.VERCEL) return null;
  return file;
}

/** The table a statement reads, by the schema's name for it; null when it reads none (a write, a transaction's own lines). */
export function tableRead(sql: string): string | null {
  if (!/^\s*SELECT\b/i.test(sql)) return null;
  const from = /\bFROM\s+(?:"[^"]+"\.)?"([^"]+)"/i.exec(sql);
  if (!from) return null;
  return (Object.values(Prisma.ModelName) as string[]).find((name) => name === from[1]) ?? "other";
}

/** Put one read down, if a count is being taken. A file that cannot be written never touches the request. */
export function noteRead(file: string, sql: string): void {
  const table = tableRead(sql);
  if (!table) return;
  try {
    const fs = process.getBuiltinModule("node:fs");
    if (fs.existsSync(file)) fs.appendFileSync(file, `${table}\n`);
  } catch {
    // Counting only.
  }
}

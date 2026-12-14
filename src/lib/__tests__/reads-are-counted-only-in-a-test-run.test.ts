import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { noteRead, readsLogFile, tableRead } from "../e2e-read-count";
import { readSource } from "./source";

/**
 * THE COUNT OF DATABASE READS CANNOT BE TURNED ON IN PRODUCTION, AND HOLDS NOBODY'S DATA (14 Dec 2026).
 *
 * The test server writes down the TABLE each read was of, for `e2e/reads-per-draw.spec.ts`. Two locks, both needed: the
 * server was started with `E2E_COUNT_READS`, and it is not on Vercel. And only a table's name is ever written.
 */
describe("counting reads is for a test server and nothing else", () => {
  it("is off unless it was asked for, and off on Vercel whatever was asked", () => {
    expect(readsLogFile({})).toBeNull();
    expect(readsLogFile({ E2E_COUNT_READS: "" })).toBeNull();
    expect(readsLogFile({ E2E_COUNT_READS: "reads.log" })).toBe("reads.log");
    for (const VERCEL of ["1", "true", "preview"]) expect(readsLogFile({ E2E_COUNT_READS: "reads.log", VERCEL })).toBeNull();
  });

  it("the client is the plain one unless both locks are open", () => {
    const db = readSource("src/lib/db.ts");
    expect(db).toMatch(/const file = readsLogFile\(\);\s*if \(!file\) return null;/);
    expect(db).toMatch(/countingClient\(\) \?\?\s*new PrismaClient\(/);
  });

  it("writes the schema's name for a table, and never a word of the statement", () => {
    expect(tableRead('SELECT "public"."Player"."id", "public"."Player"."name" FROM "public"."Player" WHERE "public"."Player"."email" = $1')).toBe("Player");
    expect(tableRead('SELECT COUNT(*) FROM (SELECT "public"."Match"."id" FROM "public"."Match" WHERE 1=1) AS "sub"')).toBe("Match");
    // A table the schema does not have is "other", so a name nobody chose to write cannot be written.
    expect(tableRead('SELECT 1 FROM "ann@example.invalid"')).toBe("other");
    for (const not of ["BEGIN", "COMMIT", 'INSERT INTO "public"."Player" ("name") VALUES ($1)', 'UPDATE "public"."Player" SET "name" = $1', "SELECT 1"]) {
      expect(tableRead(not), not).toBeNull();
    }
  });

  it("writes only while a count is being taken, one name a line", () => {
    const dir = mkdtempSync(join(tmpdir(), "zz-reads-"));
    const file = join(dir, "reads.log");
    const read = 'SELECT "public"."Event"."id" FROM "public"."Event" WHERE "public"."Event"."name" = \'zz Ann Zed\'';
    try {
      noteRead(file, read);
      expect(() => readFileSync(file, "utf8"), "a file was made by a server nobody is counting").toThrow();
      writeFileSync(file, "");
      noteRead(file, read);
      noteRead(file, "COMMIT");
      noteRead(file, read);
      expect(readFileSync(file, "utf8")).toBe("Event\nEvent\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

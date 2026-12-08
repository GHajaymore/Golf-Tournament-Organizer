import { describe, it, expect } from "vitest";
import { readdirSync, existsSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * ONE WRITER OF RECORDED PAYMENTS (R1 of the record-only money design, 8 Dec 2026, section 3).
 *
 * A `PaymentRecord` moves only through `nextStatus`, and its `Settlement` row follows it, only because ONE file
 * writes both. A second writer of either is a second set of rules: a record settled without the receiver, or a
 * `Settlement` row (which reduces what is owed the moment it exists) written beside a record that still says
 * waiting. So:
 *
 *   - `PaymentRecord` and `PaymentRecordChange` are written in `services/payment-records.ts` and nowhere else in the
 *     app or its scripts (a seed included: the demo's seed goes through the writer, design section 13.3).
 *   - `Settlement` is written there, and by the TWO older doors that still exist until the stacked follow-up reshapes
 *     them (`recordSettlement` and `removeSettlement` in `actions/expenses.ts`), and by the development seed. The
 *     list below may only shrink: the follow-up removes `actions/expenses.ts` from it.
 */

const WRITER = "src/lib/services/payment-records.ts";

const SETTLEMENT_WRITERS_FOR_NOW: Record<string, string> = {
  [WRITER]: "the one writer",
  "src/app/actions/expenses.ts": "recordSettlement and removeSettlement, until the follow-up routes them through the writer",
  "scripts/seed-club.mjs": "the development seed's demo money",
};

const WRITE = "create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany";

function writes(src: string, model: string): boolean {
  return new RegExp(`\\.${model}\\s*\\.\\s*(?:${WRITE})\\s*\\(`).test(src) || new RegExp(`\\b${model}\\b`).test(rawSqlWrites(src));
}

/**
 * The tables raw SQL inserts into, updates or deletes from, so a write in SQL is seen too. The keywords in
 * capitals only, as this codebase writes SQL: "update" in a sentence on a screen is not a write.
 */
function rawSqlWrites(src: string): string {
  return [...src.matchAll(/(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?(\w+)"?/g)].map((m) => m[1]).join(" ");
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules" || e.name.startsWith(".")) continue;
      walk(rel, out);
    } else if (/\.(ts|tsx|mjs|js|cjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

const FILES = () => [...walk("src"), ...walk("scripts")].map((path) => ({ path, src: readSource(path) }));

describe("one writer of recorded payments", () => {
  it("CONTROL: a write by the client, by a transaction and in raw SQL is seen; a read is not", () => {
    expect(writes(`await prisma.paymentRecord.update({ where: { id } })`, "paymentRecord")).toBe(true);
    expect(writes(`await tx.paymentRecordChange.create({ data })`, "paymentRecordChange")).toBe(true);
    expect(writes(`await tx.$executeRaw\`UPDATE "PaymentRecord" SET status = 'settled'\``, "PaymentRecord")).toBe(true);
    expect(writes(`await db.settlement.deleteMany({ where })`, "settlement")).toBe(true);
    expect(writes(`await prisma.paymentRecord.findMany({ where })`, "paymentRecord")).toBe(false);
    expect(writes(`await prisma.settlement.findFirst({ where })`, "settlement")).toBe(false);
  });

  it("CONTROL: the sweep sees the writer it pins", () => {
    const w = readSource(WRITER);
    expect(writes(w, "paymentRecord")).toBe(true);
    expect(writes(w, "paymentRecordChange")).toBe(true);
    expect(writes(w, "settlement")).toBe(true);
  });

  it("PaymentRecord and its history are written in one file", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = FILES();
    expect(files.length).toBeGreaterThan(500);
    const others = files
      .filter((f) => f.path !== WRITER)
      .filter((f) => ["paymentRecord", "paymentRecordChange", "PaymentRecord", "PaymentRecordChange"].some((m) => writes(f.src, m)))
      .map((f) => f.path);
    expect(others).toEqual([]);
  });

  it("Settlement is written only by the writer and the listed doors, and each listed door still writes it", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = FILES()
      .filter((f) => writes(f.src, "settlement") || writes(f.src, "Settlement"))
      .map((f) => f.path)
      .sort();
    expect(found).toEqual(Object.keys(SETTLEMENT_WRITERS_FOR_NOW).sort());
  });
});

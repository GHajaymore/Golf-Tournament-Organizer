import { describe, it, expect } from "vitest";
import { readVerbatim } from "./source";
import { ACTING_SIDES, PARTY_KINDS, PAYMENT_METHODS, PAYMENT_STATUSES } from "@/lib/domain/payment-record";

/**
 * THE DATABASE'S CHECK SAYS WHAT THE DOMAIN SAYS (A056).
 *
 * `PaymentRecord_parties` is a CHECK Prisma cannot express, so it lives in the migration's SQL alone, and its lists
 * (kinds, statuses, methods, sides) are a second copy of `domain/payment-record.ts`'s. A status added to the domain
 * and not to the CHECK would fail at the insert, in production, on the first press; one added to the CHECK and not
 * the domain is a word the app can store and never explain. So the two are held equal here.
 */

const SQL = readVerbatim("prisma", "migrations", "A056_a_payment_is_recorded_and_confirmed", "migration.sql");

/** The quoted words of the `IN (...)` list after `"<column>" IN`, in the CHECK. */
function inList(sql: string, column: string): string[] {
  const check = sql.slice(sql.indexOf('"PaymentRecord_parties" CHECK'));
  const m = check.match(new RegExp(`"${column}" IN \\(([^)]*)\\)`));
  if (!m) return [];
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

describe("the CHECK holds the domain's lists", () => {
  it("CONTROL: the reader finds a list, and finds a changed one changed", () => {
    expect(inList(`"PaymentRecord_parties" CHECK ("status" IN ('a', 'b'))`, "status")).toEqual(["a", "b"]);
    expect(inList(SQL.replace("'not-paid'", "'gone'"), "status")).not.toEqual([...PAYMENT_STATUSES]);
  });

  it("statuses", () => expect(inList(SQL, "status")).toEqual([...PAYMENT_STATUSES]));
  it("methods", () => expect(inList(SQL, "method")).toEqual([...PAYMENT_METHODS]));
  it("the side it was recorded as", () => expect(inList(SQL, "recordedAs")).toEqual([...ACTING_SIDES]));
  it("party kinds, both ends", () => {
    expect(inList(SQL, "fromKind")).toEqual([...PARTY_KINDS]);
    expect(inList(SQL, "toKind")).toEqual([...PARTY_KINDS]);
  });

  it("refuses club to club, an empty player party, a player paying themselves, and nothing paid", () => {
    expect(SQL).toContain(`NOT ("fromKind" = 'club' AND "toKind" = 'club')`);
    expect(SQL).toContain(`(("fromKind" = 'player') = ("fromPlayerId" <> ''))`);
    expect(SQL).toContain(`(("toKind" = 'player') = ("toPlayerId" <> ''))`);
    expect(SQL).toContain(`NOT ("fromKind" = 'player' AND "toKind" = 'player' AND "fromPlayerId" = "toPlayerId")`);
    expect(SQL).toContain(`"cents" > 0`);
  });

  it("is additive and safe to run twice: nothing dropped or altered, every create guarded", () => {
    expect(SQL).not.toMatch(/\bDROP\b/i);
    expect(SQL).not.toMatch(/ALTER TABLE "(?!PaymentRecord|PaymentRecordChange)/);
    for (const create of SQL.match(/CREATE (TABLE|INDEX)[^\n]*/g) ?? []) expect(create).toMatch(/IF NOT EXISTS/);
    expect((SQL.match(/IF NOT EXISTS \(SELECT 1 FROM pg_constraint/g) ?? []).length).toBe(4);
  });

  it("the history goes with its record and its tournament, and the record with its tournament", () => {
    expect(SQL).toMatch(/"PaymentRecord_eventId_fkey" FOREIGN KEY \("eventId"\) REFERENCES "Event"\("id"\) ON DELETE CASCADE/);
    expect(SQL).toMatch(/"PaymentRecordChange_eventId_fkey" FOREIGN KEY \("eventId"\) REFERENCES "Event"\("id"\) ON DELETE CASCADE/);
    expect(SQL).toMatch(/"PaymentRecordChange_recordId_fkey" FOREIGN KEY \("recordId"\) REFERENCES "PaymentRecord"\("id"\) ON DELETE CASCADE/);
  });
});

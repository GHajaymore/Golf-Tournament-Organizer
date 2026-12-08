import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import {
  expectedHoles,
  halfDiffersFromRule,
  isNineHoleCard,
  isShortMatchCard,
  nineHoleIndexFault,
  notWholeTenths,
  ruleHalfIndex,
} from "../../../scripts/count-foundation-figures";

/**
 * `scripts/count-foundation-figures.ts` is the Golf Pro's three counts, run BEFORE any fix rewrites data. It must
 * never write: the fixture control lives in its own file so that this one can be held to "no write anywhere".
 */
const WRITES = /\.(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\s*\(|\$executeRaw|\$executeRawUnsafe|\$queryRawUnsafe|\$transaction/;

describe("the foundation counts only read", () => {
  it("the counting script holds no prisma write", () => {
    const src = readSource("scripts", "count-foundation-figures.ts");
    expect(src).toMatch(/findMany/); // a control for this test: the source was read, and it does read
    expect(src).not.toMatch(WRITES);
  });

  it("the control creates and deletes its own zz rows and never updates", () => {
    const src = readSource("scripts", "count-foundation-figures-control.ts");
    expect(src).toMatch(/\.create\(/); // control: the writes it is allowed are really there
    expect(src).not.toMatch(/\.(update|updateMany|upsert|createMany)\s*\(|\$executeRaw|\$queryRawUnsafe/);
    // Every delete is by an id built from the mark, never by a name or an open filter.
    const deletes = src.match(/\.deleteMany\(\{[^)]*\)/g) ?? [];
    expect(deletes.length).toBeGreaterThan(0);
    for (const d of deletes) expect(d).toMatch(/id\("(org|catalog)"\)/);
  });

  it("the plain run prints no name, email or phone column", () => {
    const src = readSource("scripts", "count-foundation-figures.ts");
    // Selects name nothing a person is called: ids, cards and indexes only.
    for (const m of src.matchAll(/select:\s*\{([^}]*)\}/g)) {
      expect(m[1], "a select that reads a name or contact").not.toMatch(/\b(name|email|phone|ghin|address)\b/);
    }
  });

  it("the control only runs against this machine", () => {
    const src = readSource("scripts", "count-foundation-figures.ts");
    expect(src).toMatch(/control && !local/);
  });
});

describe("the rules the counts use", () => {
  it("a nine-hole stroke index is judged against 1..9", () => {
    expect(nineHoleIndexFault(JSON.stringify([9, 1, 5, 3, 7, 2, 8, 4, 6]))).toBe("");
    expect(nineHoleIndexFault(JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 8]))).toBe("repeats-or-gaps");
    expect(nineHoleIndexFault(JSON.stringify([1, 3, 5, 7, 9, 11, 13, 15, 17]))).toBe("eighteen-style");
    expect(nineHoleIndexFault(JSON.stringify([0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("missing");
    expect(nineHoleIndexFault("")).toBe("missing");
    expect(nineHoleIndexFault(JSON.stringify([1, 2, 3]))).toBe("wrong-length");
    expect(isNineHoleCard(JSON.stringify(new Array(9).fill(4)))).toBe(true);
    expect(isNineHoleCard(JSON.stringify(new Array(18).fill(4)))).toBe(false);
    expect(isNineHoleCard("")).toBe(false);
  });

  it("Rule 6.1b's half index: 10.5 is 5.3, and an odd tenth differs from the old half", () => {
    expect(ruleHalfIndex(10.5)).toBe(5.3);
    expect(ruleHalfIndex(9.9)).toBe(5);
    expect(halfDiffersFromRule(10.5)).toBe(true);
    expect(halfDiffersFromRule(10.4)).toBe(false);
    expect(halfDiffersFromRule(0)).toBe(false);
  });

  it("a stored figure is whole tenths or it is not", () => {
    expect(notWholeTenths(5.3)).toBe(false);
    expect(notWholeTenths(5.25)).toBe(true);
    expect(notWholeTenths(-2.1)).toBe(false);
  });

  it("a match card is short only with some holes and fewer than the round", () => {
    expect(expectedHoles(18, null)).toBe(18);
    expect(expectedHoles(18, 9)).toBe(9);
    expect(expectedHoles(9, 18)).toBe(9);
    expect(isShortMatchCard('["A","H","B"]', 9)).toBe(true);
    expect(isShortMatchCard("[]", 18)).toBe(false);
    expect(isShortMatchCard(JSON.stringify(new Array(9).fill("H")), 9)).toBe(false);
    expect(isShortMatchCard("not json", 18)).toBe(false);
  });
});

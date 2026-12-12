/**
 * Tests written to kill the survivor at `round-handicap.ts` 187 (nightly run 48798733972, exit condition 4).
 *
 * A round that froze before the allowance was written down with the handicap keeps the old rule for every
 * side (S7, 6 Dec 2026): a frozen row WITHOUT a `frozenAllowance` is one frozen before the column existed. The
 * row may carry the field as null (read from the database) or not carry it at all (a row built by hand or
 * from an older select): both are "not written down".
 *
 * Every call is held to a deadline, as every file of this name must be (`mutation-ratchet.test.ts`).
 */
import { describe, it, expect } from "vitest";
import * as roundHandicap from "../round-handicap";
import { endsWithin } from "../../__tests__/ends-within";

const before = (rows: Parameters<typeof roundHandicap.roundFrozenBeforeSideAllowance>[0]) =>
  endsWithin(() => roundHandicap.roundFrozenBeforeSideAllowance(rows));

describe("a round frozen before the allowance was written down with it", () => {
  it("a frozen row with no allowance field at all is frozen before", () => {
    expect(before([{ frozen: 12 }])).toBe(true);
  });

  it("a frozen row whose allowance is null is frozen before", () => {
    expect(before([{ frozen: 12, frozenAllowance: null }])).toBe(true);
  });

  it("a frozen row that carries its allowance is not, whatever the figure", () => {
    expect(before([{ frozen: 12, frozenAllowance: 95 }])).toBe(false);
    expect(before([{ frozen: 12, frozenAllowance: 0 }])).toBe(false);
  });

  it("a row that has not frozen is neither", () => {
    expect(before([{ frozen: null }, { frozenAllowance: null }, {}])).toBe(false);
    expect(before([])).toBe(false);
  });

  it("one old row among new ones is enough: the round keeps the old figure for every side", () => {
    expect(before([{ frozen: 10, frozenAllowance: 95 }, { frozen: 14 }])).toBe(true);
  });
});

import { describe, it, expect } from "vitest";
import { roundRingWords } from "../round-ring";

/**
 * THE WORDS OF THE NEEDS RING (R1b). The count itself (`roundRing`, worked from the machine's own facts) went with its last
 * caller in RD-08, 2026-12-14; what stays is the one place the words are built.
 */
describe("the needs ring's words", () => {
  it("says how many settings are made of how many asked", () => {
    expect(roundRingWords({ set: 1, of: 3, holds: true })).toBe("1 of 3 set");
    expect(roundRingWords({ set: 3, of: 3, holds: false })).toBe("3 of 3 set");
    expect(roundRingWords({ set: 2, of: 2, holds: false })).toBe("2 of 2 set");
  });
});

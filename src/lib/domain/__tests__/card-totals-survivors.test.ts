import { describe, it, expect } from "vitest";
import { cardTotals } from "../card-totals";

/**
 * J49-d: the two mutants in `card-totals.ts` that survive (Stryker, 8 Dec 2026) are both EQUIVALENT:
 * line 72 `lookupFormat(format)?.engine ?? ""` and the `: ""` beside it. A placeholder string in
 * place of "" is looked up in ENGINE_TOTALS and found nowhere, exactly as "" is, so the basis decides
 * either way. No input can tell them apart. These cases pin the behaviour around them so a change to
 * what an unknown or missing format does would still be noticed.
 */
describe("a format the app does not know leaves the basis in charge", () => {
  it("an unknown format name and no format at all give the basis's own figures", () => {
    // Stroke play is won on strokes (Rule 3.3a); a net competition shows gross beside net.
    expect(cardTotals("net", "zz-no-such-format")).toEqual(["gross", "net"]);
    expect(cardTotals("net", undefined)).toEqual(["gross", "net"]);
    expect(cardTotals("both", "")).toEqual(["gross", "net", "toPar"]);
  });
});

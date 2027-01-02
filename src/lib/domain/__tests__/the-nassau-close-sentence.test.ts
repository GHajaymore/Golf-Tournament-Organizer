import { describe, it, expect } from "vitest";
import { roundCloseCheck } from "../tournament-status";

/**
 * P-NASSAU-ASK, N32b (Test Engineer, 22 Dec 2026): RED on main ba8eab5c9 by its words, written before the build.
 *
 * THE RULING (Golf Product Lead, 22 Dec 2026, Q4): the 18 Dec words are final and are asserted WHOLE. The sentence about
 * the nine comes first; any other sentence the dialog asks follows it; then the one question. On main no door writes a
 * stroke card into a round that holds matches, so "an unsigned card plus an unfinished nine" is pinned here, as the
 * composition of the one function that words the close, and not as a fixture a person cannot reach.
 *
 * Kept out of `tournament-status-actions.test.ts`, whose rows holding main's words the builder rewrites in the same change:
 * one file, one editor.
 */
describe("the close asks about a nine and an unsigned card in one dialog, the nine first", () => {
  it("N32b one unfinished nine and Ann Example's card not signed: the whole ask, word for word", () => {
    expect(
      roundCloseCheck({ halvedNines: 1, short: [], unsigned: ["Ann Example"], staffApproves: false, played: true, disputed: 0, unfinishedMatches: { left: 0, total: 0 }, unwonContests: [], skinsShort: [], skinsNobodyScored: false, casual: false, label: "Round 1" }),
    ).toEqual({
      ask: "1 match has a nine unfinished: closing Round 1 halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. Ann Example’s card isn’t signed yet and will count as it stands. It can still be signed after Round 1 is closed. Close Round 1 anyway?",
    });
  });

  it("a casual round with a nine unfinished is FINISHED, never closed, and it has no number", () => {
    const said = roundCloseCheck({ halvedNines: 1, short: [], unsigned: [], staffApproves: false, played: true, disputed: 0, unfinishedMatches: { left: 0, total: 0 }, unwonContests: [], skinsShort: [], skinsNobodyScored: false, casual: true, label: "Round 1" });
    expect(said).toEqual({
      ask: "1 match has a nine unfinished: finishing the round halves it, so nobody wins that nine in a Nassau. If one side gave it up, give the other side the holes left first. Finish anyway?",
    });
  });
});

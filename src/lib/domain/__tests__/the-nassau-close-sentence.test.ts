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

  // The Golf Product Lead's words of 2 Jan 2027, whole. Friends have no committee, and a casual round has no number.
  const casual = { short: [], unsigned: [], staffApproves: false, played: true, disputed: 0, unwonContests: [], skinsShort: [], skinsNobodyScored: false as const, casual: true, label: "this round" };
  it.each([
    [{ left: 1, total: 1 }, 0, "1 match is not decided. Finished like this, nobody wins it: a stake on the match goes back, and a Nassau pays only the nines already won. If one side gave it up, give the other side the holes left first. Finish anyway?"],
    [{ left: 2, total: 2 }, 0, "2 matches are not decided. Finished like this, nobody wins them: a stake on a match goes back, and a Nassau pays only the nines already won. If one side gave it up, give the other side the holes left first. Finish anyway?"],
    [{ left: 1, total: 2 }, 1, "1 match is not decided. Finished like this, nobody wins it: a stake on the match goes back, and a Nassau pays only the nines already won. 1 other match was won with a nine unfinished: finishing the round halves that nine, so nobody wins it in a Nassau. If one side gave it up, give the other side the holes left first. Finish anyway?"],
  ])("a casual round stopped with a staked match not decided: %j, %i nine(s) halved", (unfinishedMatches, halvedNines, ask) => {
    expect(roundCloseCheck({ ...casual, unfinishedMatches, halvedNines })).toEqual({ ask });
  });
});

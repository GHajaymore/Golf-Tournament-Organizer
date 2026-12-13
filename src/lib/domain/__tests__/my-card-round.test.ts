import { describe, expect, it } from "vitest";
import { cardRoundFor, otherRoundWords, type CardRound } from "../my-card-round";
import { DRAWN_FOR_ANOTHER_ROUND, drawnForAnother } from "../card-drawn-for";

/**
 * WHICH ROUND'S CARD "MY CARD" SHOWS (H9 F1, 13 Dec 2026).
 *
 * A card is the player's to check until they have signed it (Rule 3.3b), so the next round being ready does not take it
 * off the screen. Each case is a real weekend: what the player has on their cards, and which one they must be looking at.
 */
const round = (id: string, is: Partial<CardRound> = {}): CardRound => ({ id, open: true, ownCard: true, begun: false, signed: false, ...is });
const begun = { begun: true };
const signed = { begun: true, signed: true };
const at = (rounds: CardRound[], current: string, asked?: string) => cardRoundFor({ rounds, current, asked });

describe("which card My card shows", () => {
  it("Saturday's card is full and not signed, and Sunday's sheet is out: Saturday's, with Sunday's offered", () => {
    expect(at([round("sat", begun), round("sun")], "sun")).toEqual({ shown: "sat", onward: "sun", unsigned: null });
  });
  it("Saturday's is signed: Sunday's", () => {
    expect(at([round("sat", signed), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("signed a moment ago, the address still naming Saturday: Saturday's stays, with Sunday's offered", () => {
    expect(at([round("sat", signed), round("sun")], "sun", "sat")).toEqual({ shown: "sat", onward: "sun", unsigned: null });
  });
  it("the player presses for Sunday with Saturday's not signed: Sunday's, and Saturday's is not forgotten", () => {
    expect(at([round("sat", begun), round("sun")], "sun", "sun")).toEqual({ shown: "sun", onward: null, unsigned: "sat" });
  });
  it("Sunday's is begun: Sunday's, named in the address or not", () => {
    for (const asked of [undefined, "sun"]) {
      expect(at([round("sat", begun), round("sun", begun)], "sun", asked)).toEqual({ shown: "sun", onward: null, unsigned: "sat" });
    }
  });
  it("the committee has closed Saturday: nothing is left to sign there, so Sunday's", () => {
    expect(at([round("sat", { ...begun, open: false }), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("never begun Saturday's: there is no card to stay on", () => {
    expect(at([round("sat"), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("Saturday was played as a pair, or kept by the organizer: no card of theirs to stay on", () => {
    expect(at([round("sat", { ...begun, ownCard: false }), round("sun")], "sun")).toEqual({ shown: "sun", onward: null, unsigned: null });
  });
  it("a round the tournament has not reached is never opened by its address", () => {
    expect(at([round("sat", begun), round("sun")], "sat", "sun")).toEqual({ shown: "sat", onward: null, unsigned: null });
  });
  it("an address that names nothing of this tournament's is read as no address", () => {
    expect(at([round("sat", signed), round("sun")], "sun", "nonsense").shown).toBe("sun");
  });
  it("three weeks of a league: the last week begun is the one shown, the last unsigned one before it is said", () => {
    const weeks = [round("w1", signed), round("w2", begun), round("w3", begun), round("w4")];
    expect(at(weeks, "w4")).toEqual({ shown: "w3", onward: "w4", unsigned: "w2" });
    expect(at(weeks, "w4", "w2")).toEqual({ shown: "w2", onward: "w4", unsigned: null });
  });
});

describe("the words", () => {
  const say = (kind: "onward" | "unsigned", shownSigned: boolean, signs = true) =>
    otherRoundWords(kind, { shown: "Round 1", other: kind === "onward" ? "Round 2" : "Round 1", shownSigned, signs }).text;
  it("say a card is not signed only where it is not, and never on a casual round", () => {
    expect(say("onward", false)).toBe("This is your Round 1 card, and it isn't signed yet. Round 2 is ready.");
    expect(say("onward", true)).toBe("Round 2 is ready.");
    expect(say("unsigned", false)).toBe("Round 1: your card isn't signed yet.");
    expect(say("onward", false, false)).not.toMatch(/sign/);
    expect(say("unsigned", false, false)).not.toMatch(/sign/);
  });
});

describe("a card drawn for one round and sent for another", () => {
  const sat = { stageId: "sat", playerId: "ann" };
  it("is refused, in words, whichever of the two differs, and whatever was posted", () => {
    for (const sent of [{ stageId: "sun", playerId: "ann" }, { stageId: "sat", playerId: "ben" }, {}, "sat", { stageId: "sat" }]) {
      expect(drawnForAnother(sent, sat)).toBe(DRAWN_FOR_ANOTHER_ROUND);
    }
  });
  it("CONTROL: its own round is taken, and so is a page from before this, which says nothing", () => {
    expect([drawnForAnother({ ...sat }, sat), drawnForAnother(undefined, sat), drawnForAnother(null, sat)]).toEqual([null, null, null]);
  });
});

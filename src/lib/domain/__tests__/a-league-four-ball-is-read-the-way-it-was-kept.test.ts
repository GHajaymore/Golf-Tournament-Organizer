import { describe, it, expect } from "vitest";
import { leaguePairingHoles } from "../league-pairing-holes";
import type { HoleResult } from "../types";

/**
 * A LEAGUE FOUR-BALL IS READ THE WAY IT WAS KEPT (12 Dec 2026, a hunter's walk of a tapped week).
 *
 * The tapped holes are the match on a round kept by tapping; the cards are on a round kept on cards. Which of the two
 * is worth a table of cells, since each wrong cell is a week that reads 0-0 or a result rebuilt over.
 */
const TAPPED: HoleResult[] = ["A", "H", "B", null];
const CARDS: HoleResult[] = ["B", "B", null, null];
const read = (keptBy: "holes" | "cards" | null, stored: string, anyCardEntered: boolean) =>
  leaguePairingHoles({ keptBy, stored, holeCount: 4, anyCardEntered, fromCards: () => CARDS });
const NOTHING: HoleResult[] = [null, null, null, null];

describe("where a league four-ball's holes come from", () => {
  it("kept by tapping: the tapped holes, whatever cards were left behind", () => {
    expect(read("holes", JSON.stringify(TAPPED), false)).toEqual(TAPPED);
    expect(read("holes", JSON.stringify(TAPPED), true)).toEqual(TAPPED);
    expect(read("holes", "[]", true), "nothing tapped yet is nothing played").toEqual(NOTHING);
  });
  it("kept on cards: the cards, whatever the stored match says", () => {
    expect(read("cards", JSON.stringify(TAPPED), true)).toEqual(CARDS);
    expect(read(null, JSON.stringify(TAPPED), true)).toEqual(CARDS);
  });
  it("kept on cards with none entered: a result somebody gave the match counts, and no result is the cards' answer", () => {
    expect(read("cards", JSON.stringify(TAPPED), false)).toEqual(TAPPED);
    expect(read("cards", "[]", false)).toEqual(CARDS);
    expect(read("cards", JSON.stringify(NOTHING), false)).toEqual(CARDS);
  });
  it("a short list is filled to the round, and one that cannot be read is nothing played", () => {
    expect(read("holes", '["A"]', false)).toEqual(["A", null, null, null]);
    expect(read("holes", '["A","X",3,"B","H"]', false)).toEqual(["A", null, null, "B"]);
    expect(read("holes", "not a card", false)).toEqual(NOTHING);
    expect(read("holes", '{"0":"A"}', false)).toEqual(NOTHING);
  });
});

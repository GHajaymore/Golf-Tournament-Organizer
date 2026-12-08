import { describe, it, expect } from "vitest";
import { aLeaversCardCounts, outOfThePotsField, whyNotPlaying } from "@/lib/domain/left-the-field";

/**
 * A LEAVER'S CARD IN A SKINS POT (B59 N2, 2026-12-05).
 *
 * Worked from the Rules, not from the code: a skin is won off a RETURNED score,
 * and a player who withdraws part-way through a round returns no score for it
 * (Rule 3.3b). So a withdrawn player's card for this round counts only when every
 * hole of the round has a score on it; a disqualified player's never does; a
 * player still in the field is not this question at all. The real-rows half —
 * the money each case pays — is `a-withdrawn-skins-entrant.audit.test.ts`.
 */

const full18 = Array.from({ length: 18 }, () => 4);
const front9Only = [...Array.from({ length: 9 }, () => 4), ...Array.from({ length: 9 }, () => null)];
const full9 = Array.from({ length: 9 }, () => 4);

describe("aLeaversCardCounts", () => {
  it("a player still in the field: their card counts, whatever is on it", () => {
    expect(aLeaversCardCounts("confirmed", full18, 18)).toBe(true);
    expect(aLeaversCardCounts("confirmed", front9Only, 18), "a confirmed player mid-round still counts").toBe(true);
    expect(aLeaversCardCounts("confirmed", [], 18), "and one who has not teed off").toBe(true);
  });

  it("withdrawn after finishing the round: the card stands (their skins stand)", () => {
    expect(aLeaversCardCounts("withdrawn", full18, 18)).toBe(true);
    expect(aLeaversCardCounts("withdrawn", full9, 9), "a nine-hole round finished").toBe(true);
  });

  it("withdrawn part-way: no card, whichever hole is blank", () => {
    expect(aLeaversCardCounts("withdrawn", front9Only, 18), "walked off at the turn").toBe(false);
    const lastBlank = [...full18.slice(0, 17), null];
    expect(aLeaversCardCounts("withdrawn", lastBlank, 18), "the 18th left blank").toBe(false);
    const firstBlank = [null, ...full18.slice(1)];
    expect(aLeaversCardCounts("withdrawn", firstBlank, 18), "the 1st left blank").toBe(false);
  });

  it("withdrawn with no card, or a short array: no card", () => {
    expect(aLeaversCardCounts("withdrawn", [], 18)).toBe(false);
    expect(aLeaversCardCounts("withdrawn", full9, 18), "a nine-long array on an eighteen-hole round").toBe(false);
  });

  it("a hole that is not a number is not a score", () => {
    const nan = [...full18.slice(0, 5), Number.NaN, ...full18.slice(6)];
    expect(aLeaversCardCounts("withdrawn", nan, 18)).toBe(false);
    const undef = [...full18.slice(0, 5), undefined, ...full18.slice(6)];
    expect(aLeaversCardCounts("withdrawn", undef, 18)).toBe(false);
  });

  it("asks the ROUND's holes, not the pot's: a front-nine pot still needs the whole card returned", () => {
    // A withdrawn player whose front nine is complete did not return a card for the round.
    expect(aLeaversCardCounts("withdrawn", front9Only, 18)).toBe(false);
    // On a nine-hole round, nine holes are the whole card.
    expect(aLeaversCardCounts("withdrawn", front9Only.slice(0, 9), 9)).toBe(true);
  });

  it("disqualified: never counts, however complete (no score in the competition)", () => {
    expect(aLeaversCardCounts("disqualified", full18, 18)).toBe(false);
    expect(aLeaversCardCounts("disqualified", [], 18)).toBe(false);
  });

  it("NOT IN THE FIELD (B59 N3): waitlisted, pending, declined or an unknown status never counts, however complete", () => {
    // A paid entrant moved to the waitlist is not in the competition (no score in it), so no card that
    // can win or halve a skin. Fail closed: a status added later is out until somebody says otherwise.
    for (const status of ["waitlisted", "pending", "declined", "", "some-new-status"]) {
      expect(aLeaversCardCounts(status, full18, 18), status).toBe(false);
      expect(aLeaversCardCounts(status, full9, 9), `${status}, nine holes`).toBe(false);
      expect(aLeaversCardCounts(status, [], 18), `${status}, no card`).toBe(false);
    }
  });

  it("the sweep, worked from the rule by name: counts exactly when confirmed, or withdrawn with the whole round", () => {
    const statuses = ["confirmed", "withdrawn", "disqualified", "waitlisted", "pending", "declined"];
    const cards: Array<[string, (number | null)[], number, boolean]> = [
      ["whole 18", full18, 18, true],
      ["front nine of 18", front9Only, 18, false],
      ["none", [], 18, false],
      ["whole 9", full9, 9, true],
    ];
    for (const status of statuses) {
      for (const [label, strokes, holes, whole] of cards) {
        const expected = status === "confirmed" || (status === "withdrawn" && whole);
        expect(aLeaversCardCounts(status, strokes, holes), `${status}, ${label}`).toBe(expected);
      }
    }
  });

  it("out of the pot's field is every status but confirmed, and the word says which", () => {
    expect(outOfThePotsField("confirmed")).toBe(false);
    for (const s of ["withdrawn", "disqualified", "waitlisted", "pending", "declined", ""]) expect(outOfThePotsField(s), s).toBe(true);
    expect(whyNotPlaying("withdrawn")).toBe("(withdrawn)");
    expect(whyNotPlaying("disqualified")).toBe("(disqualified)");
    expect(whyNotPlaying("waitlisted")).toBe("(waitlisted)");
    expect(whyNotPlaying("pending")).toBe("(not in the field)");
  });

  it("the same answer for gross and net: handicaps are not an argument", () => {
    // The signature takes no handicap and no basis, so a net pot cannot be told otherwise.
    expect(aLeaversCardCounts.length).toBe(3);
  });
});

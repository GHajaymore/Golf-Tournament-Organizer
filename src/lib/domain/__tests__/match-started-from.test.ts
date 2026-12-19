import { describe, expect, it } from "vitest";
import { thirdPlaceCard } from "../knockout-ties";
import {
  asRead,
  enteredByHand,
  matchesStartedFrom,
  namesTheMatch,
  notClearedWords,
  resultInWords,
  standsKey,
  strokesNotSavedWords,
  type CardsUnder,
} from "../match-started-from";
import { MAX_STARTING_CARDS } from "../pending-card";
import { NO_NINES, resultOnlyColumn } from "../result-only";
import type { HoleResult } from "../types";

/**
 * A SAVE NAMES THE MATCH IT STARTED FROM (19 Dec 2026). The rule in plain values; who asks it, and what two phones do to one
 * row, is `a-save-names-its-match.audit.test.ts`. Over four holes, worked by hand: two up with one to play is over on the 3rd.
 */
const n = null;
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
const ONE_UP_AFTER_TWO: HoleResult[] = ["A", "H", n, n];
const J = (card: readonly unknown[]) => JSON.stringify(card);
const yes = (...holes: number[]) => [1, 2, 3, 4].map((h) => holes.includes(h));
const players = (a: boolean[], b: boolean[]): CardsUnder => ({ between: "players", a, b });
const sides = (a: boolean[], b: boolean[]): CardsUnder => ({ between: "sides", a, b });
const NONE = players(yes(), yes());
const FULL = players(yes(1, 2, 3, 4), yes(1, 2, 3, 4));

describe("whether somebody entered this result, or the cards made it", () => {
  const card = (holes: HoleResult[]) => ({ holes: J(holes), resultOnly: "" });
  const final = (holes: HoleResult[]) => ({ holes: J(holes), resultOnly: resultOnlyColumn(holes, NO_NINES) });

  it.each<[string, { holes: string; resultOnly: string }, CardsUnder, number, boolean]>([
    ["a Final result, with no cards", final(TWO_AND_ONE), NONE, 1, true],
    ["a Final result over two full cards: the mark says it was typed", final(TWO_AND_ONE), FULL, 1, true],
    ["a mark left from another card is no Final result", { holes: J(TWO_AND_ONE), resultOnly: resultOnlyColumn(ONE_UP_AFTER_TWO, NO_NINES) }, FULL, 1, false],
    ["tapped to the end, with no cards", card(TWO_AND_ONE), NONE, 1, true],
    ["tapped to the end, with one side's card", card(TWO_AND_ONE), players(yes(1, 2, 3), yes()), 1, true],
    ["tapped to the end, with one hole the cards do not have", card(TWO_AND_ONE), players(yes(1, 2, 3), yes(1, 2)), 1, true],
    ["worked from both cards", card(TWO_AND_ONE), players(yes(1, 2, 3), yes(1, 2, 3)), 1, false],
    ["still being played, tapped", card(ONE_UP_AFTER_TWO), NONE, 1, false],
    ["nothing yet", card([n, n, n, n]), NONE, 1, false],
    ["sides: one side's ball alone may win a hole", card(TWO_AND_ONE), sides(yes(1, 2, 3), yes(1)), 1, false],
    ["sides: a hole nobody has a ball on was tapped", card(TWO_AND_ONE), sides(yes(1, 2), yes(1)), 1, true],
    ["holes that cannot be read are no result", { holes: "not a card", resultOnly: "" }, NONE, 1, false],
  ])("%s", (_, row, under, startHole, hand) => {
    expect(enteredByHand(row, under, startHole)).toBe(hand);
  });

  // By hand: off the 3rd the order is 3, 4, 1, 2, so this is won, won, halved: two up with the 2nd to play. Off the 1st nobody knows past the 2nd.
  it("is asked from the hole the match started on", () => {
    const offTheThird = card(["H", n, "A", "A"]);
    expect(enteredByHand(offTheThird, NONE, 3)).toBe(true);
    expect(enteredByHand(offTheThird, NONE, 1)).toBe(false);
  });
});

describe("whether a save names the match that stands", () => {
  const held = J(TWO_AND_ONE);

  it("by itself, or among others", () => {
    expect(namesTheMatch([TWO_AND_ONE], held, 4)).toBe(true);
    expect(namesTheMatch([[n, n, n, n], TWO_AND_ONE], held, 4)).toBe(true);
  });

  it.each<[string, unknown]>([
    ["nothing: an older page", undefined],
    ["another match", [ONE_UP_AFTER_TWO]],
    ["an empty list", []],
    ["the card itself and no list", TWO_AND_ONE],
    ["a list with something in it that is no card", [TWO_AND_ONE, "A"]],
    ["a letter", "A"],
    ["more than a screen can have started from", Array.from({ length: MAX_STARTING_CARDS + 1 }, () => TWO_AND_ONE)],
  ])("not by %s", (_, sent) => {
    expect(namesTheMatch(sent, held, 4)).toBe(false);
  });
});

describe("the row a write asks for again", () => {
  const row = { holes: J(TWO_AND_ONE), resultOnly: "", forfeitedBy: "", scoreStatus: "pending", id: "m", attestedBy: "[]" };

  it("is the holes, the mark, the concession and the sign-off, and nothing else of it", () => {
    expect(asRead(row)).toEqual({ holes: row.holes, resultOnly: "", forfeitedBy: "", scoreStatus: "pending" });
  });

  it("a result is another one when its holes, its mark or its sign-off moved, and the same under a concession", () => {
    expect(standsKey({ ...row, scoreStatus: "confirmed" })).not.toBe(standsKey(row));
    expect(standsKey({ ...row, resultOnly: resultOnlyColumn(TWO_AND_ONE, NO_NINES) })).not.toBe(standsKey(row));
    expect(standsKey({ ...row, holes: J(ONE_UP_AFTER_TWO) })).not.toBe(standsKey(row));
    expect(standsKey({ ...row, ...{ forfeitedBy: "a" } })).toBe(standsKey(row));
  });
});

describe("the result in words", () => {
  const names = { a: "Ann Zz", b: "Ben Yy" };

  it.each<[HoleResult[], number, string]>([
    [TWO_AND_ONE, 1, "Ann Zz won 2&1"],
    [["B", "B", "B", n], 1, "Ben Yy won 3&1"],
    [["H", "H", "H", "B"], 1, "Ben Yy won 1 UP"],
    [["H", "H", "H", "H"], 1, "all square"],
  ])("%j", (holes, startHole, said) => {
    expect(resultInWords(J(holes), startHole, names)).toBe(said);
  });

  it("a refusal says the result, that nothing was changed, and what to do", () => {
    expect(strokesNotSavedWords("Ann Zz won 2&1")).toBe(
      "This match already has a result: Ann Zz won 2&1. Your strokes were not saved over it. Reload to see it. To use strokes instead, an organizer clears the match first.",
    );
    expect(notClearedWords("Ann Zz won 2&1")).toBe(
      "This match has a result you have not seen: Ann Zz won 2&1. Nothing was cleared. Reload to see it, then clear it if that is right.",
    );
  });
});

describe("the matches Score entry names with a stroke or a Clear", () => {
  const blank: HoleResult[] = [n, n, n, n];
  const at = (held: HoleResult[], over: Partial<Parameters<typeof matchesStartedFrom>[0]> = {}) =>
    matchesStartedFrom({ held: { card: held }, unseen: false, unanswered: [], out: [], ...over });

  it("the one the club last said it held", () => {
    expect(at(TWO_AND_ONE)).toEqual([TWO_AND_ONE]);
  });

  it("each whose answer was lost, and each on its way, once", () => {
    expect(at(blank, { unanswered: [{ card: ONE_UP_AFTER_TWO }, { card: blank }], out: [{ sent: { card: TWO_AND_ONE } }] })).toEqual([blank, ONE_UP_AFTER_TWO, TWO_AND_ONE]);
  });

  it("never one the club holds that nobody here was shown", () => {
    expect(at(TWO_AND_ONE, { unseen: true })).toBeUndefined();
    expect(at(TWO_AND_ONE, { unseen: true, unanswered: [{ card: blank }] })).toEqual([blank]);
    expect(at(blank, { unseen: true }), "a blank card replaces nothing").toEqual([blank]);
  });

  it("no more than the club reads, and the newest of them", () => {
    const many = Array.from({ length: MAX_STARTING_CARDS + 5 }, (_, i): HoleResult[] => Array.from({ length: 6 }, (__, h) => (Math.floor(i / 2 ** h) % 2 === 1 ? "A" : "B")));
    const named = at(blank, { unanswered: many.map((card) => ({ card })) });
    expect(named).toHaveLength(MAX_STARTING_CARDS);
    expect(named?.at(-1)).toEqual(many.at(-1));
  });
});

describe("the play-off for third place is cleared by name", () => {
  const nameOf = (id: string) => id;
  const playoff = (holes: HoleResult[], forfeitedBy = "") => thirdPlaceCard([{ id: "m", round: 0, playerAId: "a", playerBId: "b", holes: J(holes), forfeitedBy }], nameOf, false);
  const won: HoleResult[] = Array.from({ length: 18 }, (_, i) => (i < 10 ? "B" : n));
  const begun: HoleResult[] = Array.from({ length: 18 }, (_, i) => (i < 2 ? "A" : n));

  it("its card goes with a result and with one being played, and there is none before", () => {
    expect(playoff(won)).toMatchObject({ state: "decided", stands: won });
    expect(playoff(begun)).toMatchObject({ state: "under-way", stands: begun });
    expect(playoff(won.map(() => n))?.stands).toBeUndefined();
  });
});

import { describe, expect, it } from "vitest";
import { thirdPlaceCard } from "../knockout-ties";
import {
  approvedWords,
  asRead,
  entered,
  enteredByHand,
  holesWithScores,
  leftOutWords,
  matchesStartedFrom,
  namesTheMatch,
  namesTheStrokes,
  notClearedWords,
  notJudgedWords,
  resultInWords,
  sawThisResult,
  saysWhatItWasShown,
  scoresNotClearedWords,
  shownMatches,
  standingInWords,
  standsKey,
  strokesDrawn,
  strokesNotSavedOverHolesWords,
  strokesNotSavedWords,
  strokesStartedFrom,
  unnamedByClear,
  type CardHeld,
  type CardsUnder,
  type LeftOut,
} from "../match-started-from";
import { MAX_STARTING_CARDS } from "../pending-card";
import { isWorkedFromCards, NO_NINES, readResultOnly, resultOnlyColumn, workedFromCardsColumn } from "../result-only";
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
  const worked = (holes: HoleResult[]) => ({ holes: J(holes), resultOnly: workedFromCardsColumn(holes) });

  it.each<[string, { holes: string; resultOnly: string }, CardsUnder, number, boolean]>([
    ["a Final result, with no cards", final(TWO_AND_ONE), NONE, 1, true],
    ["a Final result over two full cards: the mark says it was typed", final(TWO_AND_ONE), FULL, 1, true],
    ["a mark left from another card is no Final result", { holes: J(TWO_AND_ONE), resultOnly: resultOnlyColumn(ONE_UP_AFTER_TWO, NO_NINES) }, FULL, 1, false],
    ["tapped to the end, with no cards", card(TWO_AND_ONE), NONE, 1, true],
    ["tapped to the end, with one side's card", card(TWO_AND_ONE), players(yes(1, 2, 3), yes()), 1, true],
    ["tapped to the end, with one hole the cards do not have", card(TWO_AND_ONE), players(yes(1, 2, 3), yes(1, 2)), 1, true],
    ["worked from both cards", card(TWO_AND_ONE), players(yes(1, 2, 3), yes(1, 2, 3)), 1, false],
    ["worked from the cards, over holes a side that has left the field gave away", worked(TWO_AND_ONE), sides(yes(1), yes(1)), 1, false],
    ["the cards' mark, over holes that are not the ones it names", { holes: J(TWO_AND_ONE), resultOnly: workedFromCardsColumn(ONE_UP_AFTER_TWO) }, NONE, 1, true],
    ["still being played, tapped", card(ONE_UP_AFTER_TWO), NONE, 1, false],
    ["nothing yet", card([n, n, n, n]), NONE, 1, false],
    ["sides: one side's ball alone may win a hole", card(TWO_AND_ONE), sides(yes(1, 2, 3), yes(1)), 1, false],
    ["sides: a hole nobody has a ball on was tapped", card(TWO_AND_ONE), sides(yes(1, 2), yes(1)), 1, true],
    ["holes that cannot be read are no result", { holes: "not a card", resultOnly: "" }, NONE, 1, false],
  ])("%s", (_, row, under, startHole, hand) => {
    expect(enteredByHand(row, under, startHole)).toBe(hand);
  });

  // Finished or not: what a stroke card asks before it works a match again (`entry-under.ts`).
  it.each<[string, { holes: string; resultOnly: string }, CardsUnder, boolean]>([
    ["a hole tapped, with no cards", card(ONE_UP_AFTER_TWO), NONE, true],
    ["the same holes under both players' cards", card(ONE_UP_AFTER_TWO), FULL, false],
    ["a hole under one player's card only", card(ONE_UP_AFTER_TWO), players(yes(1, 2), yes(1)), true],
    ["two holes the cards made, and said so", worked(ONE_UP_AFTER_TWO), NONE, false],
    ["a hole tapped over what the cards made, though both cards are full", { holes: J(ONE_UP_AFTER_TWO), resultOnly: workedFromCardsColumn(["A", n, n, n]) }, FULL, true],
    ["a Final result", final(TWO_AND_ONE), FULL, true],
    ["nothing on it", card([n, n, n, n]), NONE, false],
    ["nothing on it, under a mark of other holes", { holes: J([n, n, n, n]), resultOnly: workedFromCardsColumn(ONE_UP_AFTER_TWO) }, NONE, false],
  ])("finished or not: %s", (_, row, under, hand) => {
    expect(entered(row, under)).toBe(hand);
  });

  it("the cards' mark is no Final result, and holds only while the card is the one it names", () => {
    expect(readResultOnly(worked(TWO_AND_ONE)), "a hole reader still reads these holes").toBeNull();
    expect(isWorkedFromCards(worked(TWO_AND_ONE))).toBe(true);
    for (const resultOnly of ["", "not a mark", "null", "{}", JSON.stringify({ worked: [] }), workedFromCardsColumn(ONE_UP_AFTER_TWO), final(TWO_AND_ONE).resultOnly]) {
      expect(isWorkedFromCards({ holes: J(TWO_AND_ONE), resultOnly }), resultOnly).toBe(false);
    }
    expect(isWorkedFromCards({ holes: "not a card", resultOnly: workedFromCardsColumn(TWO_AND_ONE) })).toBe(false);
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

describe("whether a press on a result was shown this one", () => {
  const row = { holes: J(TWO_AND_ONE), forfeitedBy: "" };
  const seen = { card: TWO_AND_ONE, forfeitedBy: "" };

  it("yes: the same card and the same concession", () => {
    expect(sawThisResult(seen, row)).toBe(true);
    expect(sawThisResult({ ...seen, forfeitedBy: "b" }, { ...row, forfeitedBy: "b" })).toBe(true);
  });

  it("a match nobody played a hole of is the same from either shape of an empty card", () => {
    const blank: HoleResult[] = Array.from({ length: 18 }, () => n);
    expect(sawThisResult({ card: blank, forfeitedBy: "b" }, { holes: "[]", forfeitedBy: "b" })).toBe(true);
  });

  it.each<[string, unknown]>([
    ["another card", { ...seen, card: ONE_UP_AFTER_TWO }],
    ["a concession it was not shown", { ...seen, forfeitedBy: "b" }],
    ["nothing said of a concession", { card: TWO_AND_ONE }],
    ["no card", { forfeitedBy: "" }],
    ["a card that is none", { ...seen, card: ["won"] }],
    ["nothing: an older page", undefined],
    ["null", null],
    ["a letter", "A"],
    ["the card by itself", TWO_AND_ONE],
  ])("no: %s", (_, sent) => {
    expect(sawThisResult(sent, row)).toBe(false);
  });

  it("no: a match conceded since, over the same card", () => {
    expect(sawThisResult(seen, { ...row, forfeitedBy: "a" })).toBe(false);
  });
});

describe("the results a list was shown", () => {
  it("by match, each as it was sent, whatever that is: it is judged beside its own row", () => {
    const one = { id: " m1 ", card: TWO_AND_ONE, forfeitedBy: "" };
    const shown = shownMatches([one, "m2", { id: "m3" }, { id: 4 }, null, "", { card: TWO_AND_ONE }]);
    expect([...shown.keys()]).toEqual(["m1", "m2", "m3"]);
    expect(sawThisResult(shown.get("m1"), { holes: J(TWO_AND_ONE), forfeitedBy: "" })).toBe(true);
    expect(sawThisResult(shown.get("m2"), { holes: J(TWO_AND_ONE), forfeitedBy: "" })).toBe(false);
  });

  it("an entry says what it was shown by its card, right or wrong; an id by itself, from an older page, says nothing", () => {
    expect([{ id: "m1", card: TWO_AND_ONE, forfeitedBy: "" }, { id: "m1", card: "A" }].map(saysWhatItWasShown)).toEqual([true, true]);
    expect(["m1", { id: "m1" }, null, undefined, 4].map(saysWhatItWasShown)).toEqual([false, false, false, false, false]);
  });

  it.each([undefined, null, "m1", { id: "m1" }, 3])("%j is no list, and names nothing", (raw) => {
    expect(shownMatches(raw).size).toBe(0);
  });
});

describe("the row a write asks for again", () => {
  const row = { holes: J(TWO_AND_ONE), resultOnly: "", forfeitedBy: "", scoreStatus: "pending", under: "kept", id: "m", attestedBy: "[]" };

  it("is the holes, the mark, the concession, the sign-off and what is kept under it, and nothing else of it", () => {
    expect(asRead(row)).toEqual({ holes: row.holes, resultOnly: "", forfeitedBy: "", scoreStatus: "pending", under: "kept" });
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
    expect(strokesNotSavedWords("Ann Zz won 2&1", "players")).toBe(
      "This match already has a result: Ann Zz won 2&1. Your strokes were not saved over it. Reload to see it. To use strokes instead, an organizer clears the match first.",
    );
    expect(strokesNotSavedOverHolesWords(1)).toBe("This match has scores you have not seen, on 1 hole. Your strokes were not saved over them. Reload to see them.");
    expect(strokesNotSavedOverHolesWords(3)).toBe("This match has scores you have not seen, on 3 holes. Your strokes were not saved over them. Reload to see them.");
    expect(strokesNotSavedWords("Zz Blues won 2&1", "sides"), "a team round has no Clear for one match").toBe(
      "This match already has a result: Zz Blues won 2&1. Your strokes were not saved over it. Reload to see it. To use strokes instead, an organizer clears this match's scores first, with Clear scores.",
    );
    expect(notClearedWords("Ann Zz won 2&1")).toBe(
      "This match has a result you have not seen: Ann Zz won 2&1. Nothing was cleared. Reload to see it, then clear it if that is right.",
    );
  });
});

describe("what stands at the club, for somebody who was shown something else", () => {
  const names = { a: "Ann Zz", b: "Ben Yy" };
  const singles = { playerAId: "a", playerBId: "b", teamAId: "", teamBId: "", forfeitedBy: "" };

  it.each<[string, Parameters<typeof standingInWords>[0], string | null]>([
    ["a result", { ...singles, holes: J(TWO_AND_ONE) }, "Ann Zz won 2&1"],
    ["side A conceded, whatever the card says", { ...singles, holes: J(TWO_AND_ONE), forfeitedBy: "a" }, "Ben Yy won by concession"],
    ["side B conceded before a hole was played", { ...singles, holes: J([n, n, n, n]), forfeitedBy: "b" }, "Ann Zz won by concession"],
    ["a team conceded", { ...singles, playerAId: "", playerBId: "", teamAId: "t1", teamBId: "t2", holes: J([n, n, n, n]), forfeitedBy: "t1" }, "Ben Yy won by concession"],
    ["conceded by somebody in neither side", { ...singles, holes: J(TWO_AND_ONE), forfeitedBy: "z" }, "a concession"],
    ["no result: still being played", { ...singles, holes: J(ONE_UP_AFTER_TWO) }, null],
  ])("%s", (_, row, said) => {
    expect(standingInWords(row, 1, names)).toBe(said);
  });

  it("a refusal says the result, that nothing was done, and what to do", () => {
    expect(notJudgedWords("Ben Yy won 2&1", "confirmed")).toBe(
      "This match has a result you have not seen: Ben Yy won 2&1. Nothing was confirmed. Reload to see it, then confirm it if it is right.",
    );
    expect(notJudgedWords("Ben Yy won 2&1", "disputed")).toBe(
      "This match has a result you have not seen: Ben Yy won 2&1. Nothing was disputed. Reload to see it, then dispute it if it is wrong.",
    );
    expect(notJudgedWords(null, "confirmed")).toBe(
      "This match has changed since this page was opened, and is not finished now. Nothing was confirmed. Reload to see it.",
    );
  });
});

describe("what a press that approves says", () => {
  const changed: LeftOut = { id: "m1", is: "changed", standing: "Ben Yy won 2&1" };
  const reopened: LeftOut = { id: "m2", is: "changed", standing: null };
  const disputed: LeftOut = { id: "m3", is: "disputed", standing: null };
  const signed: LeftOut = { id: "m4", is: "signed-off", standing: null };
  const gone: LeftOut = { id: "m5", is: "not-here", standing: null };

  it("one match by itself", () => {
    expect(leftOutWords(changed)).toBe(notJudgedWords("Ben Yy won 2&1", "confirmed"));
    expect(leftOutWords(reopened)).toBe(notJudgedWords(null, "confirmed"));
    expect(leftOutWords(disputed)).toBe("This result has been disputed since this page was opened, so it is not confirmed. Reload to see it.");
    expect(leftOutWords(gone)).toBe("That match is no longer in this tournament.");
  });

  it("a list: how many, and each that was not, by name, with why", () => {
    expect(approvedWords(2, [])).toBe("Approved 2 results.");
    expect(approvedWords(1, [{ match: "Ann Zz v Ben Yy", left: changed }, { match: "Cy Xx v Di Ww", left: disputed }])).toBe(
      "Approved 1 result. Not approved: Ann Zz v Ben Yy (the result is now: Ben Yy won 2&1); Cy Xx v Di Ww (disputed). Reload to see what changed.",
    );
    expect(approvedWords(1, [{ match: "Ann Zz v Ben Yy", left: signed }])).toBe("Approved 1 result. Not approved: Ann Zz v Ben Yy (already signed off).");
    expect(approvedWords(0, [{ match: "Ann Zz v Ben Yy", left: reopened }, { match: "Cy Xx v Di Ww", left: gone }])).toBe(
      "Nothing was approved. Not approved: Ann Zz v Ben Yy (not finished now); Cy Xx v Di Ww (no longer in this tournament). Reload to see what changed.",
    );
  });

  it("a list that had all been signed off already says so", () => {
    expect(approvedWords(0, [{ match: "Ann Zz v Ben Yy", left: signed }])).toBe("Nothing left to approve — those were already signed off.");
    expect(approvedWords(0, [])).toBe("Nothing left to approve — those were already signed off.");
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

  it("the entry the club keeps under the scores: it is back where the last of them was taken off and the answer was lost", () => {
    expect(at(ONE_UP_AFTER_TWO, { held: { card: ONE_UP_AFTER_TWO, kept: { card: TWO_AND_ONE } } })).toEqual([ONE_UP_AFTER_TWO, TWO_AND_ONE]);
    // The same under holes tapped over it.
    expect(at(blank, { held: { card: blank, kept: null, laid: { card: TWO_AND_ONE } } })).toEqual([blank, TWO_AND_ONE]);
    expect(at(blank, { held: { card: blank, kept: null, laid: null } })).toEqual([blank]);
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

describe("a Clear empties only what its screen named", () => {
  const BLANK = [n, n, n, n];
  const held = (slot: string, strokes: (number | null)[], pickedUp: boolean[] = []): CardHeld => ({ slot, strokes: J(strokes), pickedUp: J(pickedUp) });
  const bens = held("B", [4, 5, n, n]);

  it.each<[string, CardHeld, unknown, boolean]>([
    ["the very card, for its own side", bens, { A: [], B: [[4, 5, n, n]] }, true],
    ["one of several it may have been", bens, { A: [], B: [BLANK, [4, 5]] }, true],
    ["the same card named for the other side", bens, { A: [[4, 5, n, n]], B: [] }, false],
    ["a card one hole older", bens, { A: [], B: [[4, n, n, n]] }, false],
    ["nothing named", bens, undefined, false],
    ["a card with nothing on it needs no name", held("A", BLANK), undefined, true],
    ["nor does one with no pick-up and no score", held("", [], [false, false]), undefined, true],
    ["a side's card, which no screen names", held("", [4, n, n, n]), { A: [[4]], B: [[4]], "": [[4]] }, false],
    ["a side's card with a pick-up and no score", held("", BLANK, [true]), { A: [BLANK], B: [BLANK] }, false],
    ["more cards than the club reads", bens, { A: [], B: new Array(MAX_STARTING_CARDS + 1).fill([4, 5, n, n]) }, false],
    ["as many as it reads", bens, { A: [], B: new Array(MAX_STARTING_CARDS).fill([4, 5, n, n]) }, true],
    ["not a list of cards", bens, { A: 4, B: [4, 5, n, n] }, false],
    ["a word", bens, "B", false],
  ])("%s", (_, card, seen, named) => {
    expect(namesTheStrokes(seen, card)).toBe(named);
  });

  const row = (holes: HoleResult[], forfeitedBy = "") => ({ holes: J(holes), forfeitedBy });
  const seen = { startedFrom: [ONE_UP_AFTER_TWO], concession: "", strokes: { A: [], B: [[4, 5, n, n]] } };
  it.each<[string, ReturnType<typeof row>, CardHeld[], Parameters<typeof unnamedByClear>[2], ReturnType<typeof unnamedByClear>]>([
    ["everything named: it may go", row(ONE_UP_AFTER_TWO), [bens], seen, null],
    ["a blank match, and a page that says nothing", row([n, n, n, n]), [held("A", BLANK)], { startedFrom: undefined, concession: undefined, strokes: undefined }, null],
    ["a match still being played, and a page that says nothing", row(ONE_UP_AFTER_TWO), [], { startedFrom: undefined, concession: undefined, strokes: undefined }, "holes"],
    ["another match's holes", row(TWO_AND_ONE), [bens], seen, "holes"],
    ["a stroke card it did not name, over no hole decided", row([n, n, n, n]), [held("A", [4, n, n, n])], seen, "strokes"],
    ["a concession it did not name", row(ONE_UP_AFTER_TWO, "a"), [bens], seen, "concession"],
    ["a concession it says the other one made", row(ONE_UP_AFTER_TWO, "a"), [bens], { ...seen, concession: "b" }, "concession"],
    ["the concession it named", row(ONE_UP_AFTER_TWO, "a"), [bens], { ...seen, concession: "a" }, null],
  ])("%s", (_, match, cards, named, left) => {
    expect(unnamedByClear(match, cards, named, 4)).toBe(left);
  });

  it("counts each hole once, whatever is on it", () => {
    // Who won the 1st and 2nd; a score on the 2nd and 3rd; a pick-up on the 4th.
    expect(holesWithScores(J(ONE_UP_AFTER_TWO), [held("B", [n, 5, 4, n]), held("", BLANK, [false, false, false, true])])).toBe(4);
    expect(holesWithScores(J([n, n, n, n]), [held("B", [4, n, n, n])])).toBe(1);
    expect(holesWithScores("not a card", [])).toBe(0);
  });

  it("says how many holes, and what to press next", () => {
    expect(scoresNotClearedWords(1, "players")).toBe("This match has scores you have not seen, on 1 hole. Nothing was cleared. Reload to see them, then clear it if that is right.");
    expect(scoresNotClearedWords(3, "sides")).toBe(
      "This match has scores you have not seen, on 3 holes. Nothing was cleared. Reload to see them. An organizer clears this match's scores with Clear scores.",
    );
  });

  it("Score entry names, for each side, the card the club last said it held and each whose answer was lost, once", () => {
    const now = { A: { read: [4, n, n, n], unanswered: [[4, 5, n, n], BLANK] }, B: { read: BLANK, unanswered: [BLANK] } };
    expect(strokesStartedFrom({ unseen: false, sides: now })).toEqual({ A: [[4, n, n, n], [4, 5, n, n], BLANK], B: [BLANK] });
    expect(strokesStartedFrom({ unseen: true, sides: now }), "never a card nobody here was shown").toEqual({ A: [[4, 5, n, n], BLANK], B: [BLANK] });
    const many = Array.from({ length: MAX_STARTING_CARDS + 5 }, (_, i) => [i + 1, n, n, n]);
    const named = strokesStartedFrom({ unseen: false, sides: { ...now, A: { read: BLANK, unanswered: many } } }).A;
    expect(named).toHaveLength(MAX_STARTING_CARDS);
    expect(named.at(-1)).toEqual(many.at(-1));
  });

  it("a list names the cards it was drawn with", () => {
    expect(strokesDrawn([{ slot: "B", strokes: J([4, 5, n, n]) }])).toEqual({ A: [], B: [[4, 5, n, n]] });
    expect(strokesDrawn([{ slot: "A", strokes: "not a card" }])).toEqual({ A: [[]], B: [] });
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

  it("who conceded goes with it, and there is none to name where nobody did", () => {
    expect(playoff(won, "b")).toMatchObject({ state: "decided", winnerId: "a", concededBy: "b" });
    expect(playoff(won)).not.toHaveProperty("concededBy");
  });
});

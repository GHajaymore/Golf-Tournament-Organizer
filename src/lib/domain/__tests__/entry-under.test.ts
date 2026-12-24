import { describe, expect, it } from "vitest";
import { absenceWritten } from "../absent-pair";
import type { CardCell } from "../card-write";
import { noResult } from "../clear-scores";
import {
  cardsUnderOf,
  heldAs,
  keptUnder,
  leftOnTheRow,
  newScore,
  putBack,
  rulingOnACard,
  rulingOnTappedHoles,
  sideCardKey,
  underOnceWorked,
  type CardRuling,
  type MatchCards,
  type RowHeld,
  type Sides,
} from "../entry-under";
import { standsKey } from "../match-started-from";
import { NO_NINES, resultOnlyColumn, workedFromCardsColumn } from "../result-only";
import type { HoleResult } from "../types";

/**
 * THE RULE OF AN ENTRY KEPT UNDER SCORES, on four holes: H A A is 2 up with one to play, 2&1. The doors that ask it, on real rows,
 * are `the-club-puts-an-entry-back.audit.test.ts`.
 */
const n = null;
const BLANK: HoleResult[] = [n, n, n, n];
const TWO_AND_ONE: HoleResult[] = ["H", "A", "A", n];
const TWO_HOLES: HoleResult[] = ["A", "B", n, n];
const FIRST_TO_B: HoleResult[] = ["B", n, n, n];
const J = (card: readonly unknown[]) => JSON.stringify(card);
const on = (cell: CardCell, hole = 1): CardCell[] => BLANK.map((_, i) => (i === hole - 1 ? cell : n));
const OFF: CardCell[] = [n, n, n, n];
const PLAYERS: Sides = { teamAId: "", teamBId: "" };
const PAIRS: Sides = { teamAId: "TA", teamBId: "TB" };
const CAL = sideCardKey("TA", "cal");
const EVE = sideCardKey("TB", "eve");

const row = (over: Partial<RowHeld> = {}): RowHeld => ({
  holes: J(BLANK), resultOnly: "", forfeitedBy: "", scoreStatus: "pending", under: "", absentSide: "", enteredBy: "Zz Desk", enteredById: "", ...over,
});
const result = (over: Partial<RowHeld> = {}) => row({ holes: J(TWO_AND_ONE), resultOnly: resultOnlyColumn(TWO_AND_ONE, NO_NINES), ...over });
const tapped = (over: Partial<RowHeld> = {}) => row({ holes: J(TWO_HOLES), enteredBy: "Zz Bea", enteredById: "bea", ...over });

/** The club: one match, its cards, and the two steps a stroke card's save takes. */
interface Club {
  row: RowHeld;
  cards: MatchCards;
  sides: Sides;
}
const club = (at: RowHeld, cards: MatchCards = {}, sides = PLAYERS): Club => ({ row: at, cards, sides });
const ALL_NAMED = [BLANK, TWO_AND_ONE, TWO_HOLES, FIRST_TO_B];
function judge(at: Club, key: string, now: CardCell[], over: { startedFrom?: unknown; seen?: string; stands?: boolean } = {}): CardRuling {
  return rulingOnACard({ row: at.row, sides: at.sides, cards: at.cards, key, now, total: 4, startHole: 1, startedFrom: ALL_NAMED, seen: standsKey(at.row), ...over });
}
/** The card's own save: the card in, and what the match keeps or the entry back with it. What is left to do is the answer. */
function store(at: Club, key: string, now: CardCell[], over: Parameters<typeof judge>[3] = {}): CardRuling {
  const ruling = judge(at, key, now, over);
  if (ruling.may === "no") return ruling;
  at.cards = { ...at.cards, [key]: now };
  if (ruling.then === "back") Object.assign(at.row, putBack(ruling.entry, new Date(), 1));
  else Object.assign(at.row, leftOnTheRow(at.row, ruling));
  return ruling;
}
/** The match worked from its cards, which give these holes. False: what is there stands. */
function work(at: Club, holes: HoleResult[], judged: string[] = []): boolean {
  const under = underOnceWorked({ row: at.row, sides: at.sides, cards: at.cards, holes: J(holes), total: 4, judged: new Set(judged) });
  if (under === null) return false;
  const made = holes.some((h) => h !== null) ? workedFromCardsColumn(holes) : "";
  Object.assign(at.row, { holes: J(holes), resultOnly: made, forfeitedBy: "", absentSide: "", scoreStatus: "pending", under });
  return true;
}
const then = (ruling: CardRuling): string => (ruling.may === "no" ? ruling.why : ruling.then);
/** Both steps, as one press. */
function save(at: Club, key: string, now: CardCell[], gives: HoleResult[] = BLANK): string {
  const did = then(store(at, key, now));
  if (did === "work") expect(work(at, gives)).toBe(true);
  return did;
}

describe("what counts as a new score", () => {
  it.each<[string, CardCell[] | undefined, CardCell[], boolean]>([
    ["a score on an empty hole", OFF, on(5), true],
    ["a first card with a score on it", undefined, on(5), true],
    ["a first card with nothing on it", undefined, OFF, false],
    ["the same card again", on(5), on(5), false],
    ["a score taken off", on(5), OFF, false],
    ["a score corrected", on(5), on(6), true],
    ["a pick-up", OFF, on("P"), true],
    ["a pick-up where there was a score", on(5), on("P"), true],
    ["the same pick-up again", on("P"), on("P"), false],
    ["a nought is no score", OFF, on(0), false],
  ])("%s", (_, was, now, is) => {
    expect(newScore(was, now)).toBe(is);
  });

  it("where each side has one: a player by slot, a pair by either partner's ball, a pick-up too", () => {
    expect(cardsUnderOf({ A: on(5), B: on(4, 2) }, PLAYERS, 4)).toEqual({ between: "players", a: [true, false, false, false], b: [false, true, false, false] });
    const pair = { [CAL]: on("P"), [sideCardKey("TA", "dee")]: on(4, 3), [EVE]: on(4, 4) };
    expect(cardsUnderOf(pair, PAIRS, 4)).toEqual({ between: "sides", a: [true, false, true, false], b: [false, false, false, true] });
  });
});

describe("a score over an entry, and off again", () => {
  it("is kept with the cards as they were, and back, waiting, with its first author, when the score is off", () => {
    const at = club(result({ scoreStatus: "confirmed" }), { B: on(4, 2) });
    const entered = { ...at.row };
    expect(save(at, "A", on(5))).toBe("work");
    const kept = keptUnder(at.row);
    expect(kept).toMatchObject({ by: "cards", over: J(BLANK), entry: { holes: J(TWO_AND_ONE), enteredBy: "Zz Desk" } });
    expect(kept?.cards, "the cards before the save, not after it").toEqual({ B: on(4, 2) });
    expect(save(at, "A", OFF)).toBe("back");
    expect(at.row).toMatchObject({ ...entered, scoreStatus: "pending", under: "" });
  });

  it("two scores, one from the other player: it stays away until both are off", () => {
    const at = club(tapped());
    expect(save(at, "A", on(5))).toBe("work");
    expect(save(at, "B", on(4), ["B", n, n, n])).toBe("work");
    expect(save(at, "A", OFF)).toBe("work");
    expect(keptUnder(at.row)?.entry.holes).toBe(J(TWO_HOLES));
    expect(save(at, "B", OFF)).toBe("back");
    expect(at.row).toMatchObject({ holes: J(TWO_HOLES), enteredById: "bea" });
  });

  it("a ball picked up is a score, between sides too", () => {
    const at = club(tapped(), {}, PAIRS);
    expect(save(at, CAL, on("P"))).toBe("work");
    expect(save(at, EVE, OFF), "the other side's empty card takes nothing off").toBe("work");
    expect(save(at, CAL, OFF)).toBe("back");
  });

  it("a score that was under it, corrected and put back as it was", () => {
    const at = club(result(), { A: on(5) });
    expect(save(at, "A", on(6))).toBe("work");
    expect(save(at, "A", on(5))).toBe("back");
  });

  it("a score that was under it, taken off: the match is left alone; typed again, it is new", () => {
    const at = club(result(), { A: on(5) });
    expect(save(at, "A", OFF)).toBe("leave");
    expect(at.row).toEqual(result());
    expect(save(at, "A", on(5))).toBe("work");
    expect(keptUnder(at.row)?.cards).toEqual({ A: OFF });
    expect(save(at, "A", OFF)).toBe("back");
  });

  it("a save that changes nothing leaves an entry alone, and works again what the cards made", () => {
    expect(then(judge(club(result(), { A: on(5) }), "A", on(5)))).toBe("leave");
    const made = row({ holes: J(["A", n, n, n]), resultOnly: workedFromCardsColumn(["A", n, n, n]) });
    expect(judge(club(made, { A: on(4), B: on(5) }), "A", on(4))).toEqual({ may: "yes", then: "work", under: "" });
    expect(judge(club(row(), { A: on(4), B: on(5) }), "A", on(4)), "one that stopped before is finished").toEqual({ may: "yes", then: "work", under: "" });
  });

  it("a hole entered since is the entry now, and the one before it is gone", () => {
    const at = club(result());
    save(at, "A", on(5));
    Object.assign(at.row, { ...tapped(), under: at.row.under });
    expect(keptUnder(at.row), "a writer that left the column behind brings nothing back").toBeNull();
    expect(save(at, "A", OFF)).toBe("leave");
    expect(at.row.holes).toBe(J(TWO_HOLES));
  });
});

describe("a score over an entry its save does not name", () => {
  it.each<[string, RowHeld, unknown, string]>([
    ["a finished result, by a phone that names nothing", result(), undefined, "result"],
    ["a finished result, by a screen that shows the match blank", result(), [BLANK], "result"],
    ["holes not finished, by a screen that shows the match blank", tapped(), [BLANK], "holes"],
    ["holes not finished, by a phone that names nothing", tapped(), undefined, "work"],
    ["a list that is no list of cards", result(), "2&1", "result"],
    ["a match halved by absence, which no screen can name", row(absenceWritten("TB", "halve", 4)), undefined, "work"],
  ])("%s", (_, held, startedFrom, is) => {
    const sides = held.absentSide ? PAIRS : PLAYERS;
    expect(then(judge(club(held, {}, sides), sides === PAIRS ? CAL : "A", on(5), { startedFrom }))).toBe(is);
  });

  it("taking a score off asks nothing: it goes over no entry", () => {
    expect(then(judge(club(result(), { A: on(5) }), "A", OFF, { startedFrom: undefined }))).toBe("leave");
  });

  it("signed off or disputed since the save read it: nothing is written, named or not", () => {
    for (const scoreStatus of ["confirmed", "disputed"]) {
      expect(then(judge(club(result({ scoreStatus })), "A", on(5), { seen: standsKey(result()) })), scoreStatus).toBe("signed");
      expect(then(judge(club(result({ scoreStatus })), "A", on(5))), `CONTROL: ${scoreStatus}, as it was read`).toBe("work");
    }
  });
});

describe("the card is in, and the match not worked from it yet", () => {
  const between = () => {
    const at = club(result());
    expect(then(store(at, "A", on(5)))).toBe("work");
    return at;
  };
  it("the row still holds the entry, and what is kept says the holes over it are not known", () => {
    const at = between();
    expect(at.row.holes).toBe(J(TWO_AND_ONE));
    expect(keptUnder(at.row)).toMatchObject({ over: null, cards: {} });
  });

  it("the score comes off first: the entry is back, and the first save's working-out writes nothing over it", () => {
    const at = between();
    expect(then(store(at, "A", OFF))).toBe("back");
    expect(work(at, BLANK)).toBe(false);
    expect(at.row).toMatchObject({ holes: J(TWO_AND_ONE), under: "" });
  });

  it("the other player's score lands first: the cards are not taken again, and both must come off", () => {
    const at = between();
    expect(then(store(at, "B", on(4)))).toBe("work");
    expect(keptUnder(at.row)?.cards, "a score over it would pass for one that was there before").toEqual({});
    expect([work(at, ["B", n, n, n]), work(at, ["B", n, n, n])]).toEqual([true, true]);
    expect(save(at, "B", OFF)).toBe("work");
    expect(save(at, "A", OFF)).toBe("back");
  });

  it("another score over it is asked the same question; the same card again finishes it", () => {
    expect(then(judge(between(), "B", on(4), { startedFrom: [BLANK] }))).toBe("result");
    expect(then(judge(between(), "A", on(5), { startedFrom: undefined }))).toBe("work");
  });

  it("another result lands first: it stands, and so does a sign-off this save did not read", () => {
    const at = between();
    Object.assign(at.row, { holes: J(["B", "B", "B", n]), resultOnly: resultOnlyColumn(["B", "B", "B", n], NO_NINES), under: "" });
    expect(work(at, BLANK)).toBe(false);
    const signed = row({ holes: J(["A", n, n, n]), resultOnly: workedFromCardsColumn(["A", n, n, n]), scoreStatus: "confirmed" });
    expect(work(club({ ...signed }), BLANK)).toBe(false);
    expect(work(club({ ...signed }), BLANK, [standsKey(signed)]), "CONTROL: the one it read").toBe(true);
  });

  it("halved by absence while the match was worked: the pair was playing, so the cards stand and the halve is kept", () => {
    const at = club(row(absenceWritten("TB", "halve", 4)), { [CAL]: on(5) }, PAIRS);
    const halved = at.row.holes;
    expect(work(at, BLANK)).toBe(true);
    expect(keptUnder(at.row)?.entry).toMatchObject({ holes: halved, absentSide: "TB" });
    expect(save(at, CAL, OFF)).toBe("back");
  });
});

/**
 * A MATCH WITH NO MARK, as it was stored before 19 Dec 2026: what its cards made is told from what somebody entered by asking the
 * cards, and the save that takes the last score off a hole is the one that changes their answer. A won the 1st and B the 2nd.
 */
describe("a match with no mark of where its holes came from", () => {
  const A_CARD: CardCell[] = [4, 5, n, n];
  const B_CARD: CardCell[] = [5, 4, n, n];
  const DEE = sideCardKey("TA", "dee");
  const unmarked = (sides: Sides): Club =>
    sides === PAIRS ? club(row({ holes: J(TWO_HOLES) }), { [CAL]: [...A_CARD], [EVE]: [...B_CARD] }, PAIRS) : club(row({ holes: J(TWO_HOLES) }), { A: [...A_CARD], B: [...B_CARD] });

  it.each<[string, Sides, string]>([["between two players", PLAYERS, "A"], ["between sides", PAIRS, CAL]])("%s: a score on, changed or taken off, and the match is worked again", (_, sides, key) => {
    const says: [CardCell[], HoleResult[]][] = [
      [[4, 5, 4, n], TWO_HOLES],
      [[6, 5, n, n], ["B", "B", n, n]],
      [[n, 5, n, n], [n, "B", n, n]],
    ];
    for (const [card, gives] of says) {
      const at = unmarked(sides);
      expect(then(store(at, key, card)), J(card)).toBe("work");
      expect(at.row, "its cards still made these holes when it was asked, and it says so").toMatchObject({ holes: J(TWO_HOLES), resultOnly: workedFromCardsColumn(TWO_HOLES), under: "" });
      expect(work(at, gives), `${J(card)}: what nobody entered stood`).toBe(true);
      expect(at.row.holes).toBe(J(gives));
    }
  });

  it("signed off as the save read it: the mark is in what it may write over", () => {
    const at = unmarked(PLAYERS);
    at.row.scoreStatus = "confirmed";
    expect(then(store(at, "A", [n, 5, n, n]))).toBe("work");
    expect(work(at, [n, "B", n, n]), "CONTROL: one it did not read").toBe(false);
    expect(work(at, [n, "B", n, n], [standsKey(at.row)])).toBe(true);
  });

  it("what is entered in between stands: a hole tapped, and a Final result of the very same holes", () => {
    const tap = unmarked(PLAYERS);
    store(tap, "A", [n, 5, n, n]);
    tap.row.holes = J(["A", "A", n, n]);
    expect(work(tap, [n, "B", n, n]), "another hole tapped").toBe(false);
    const typed = unmarked(PLAYERS);
    store(typed, "A", [n, 5, n, n]);
    typed.row.resultOnly = resultOnlyColumn(TWO_HOLES, NO_NINES);
    expect(work(typed, [n, "B", n, n]), "a Final result").toBe(false);
  });

  it("only what the cards made is marked: not a match nobody has begun, a hole somebody tapped, nor an entry left alone", () => {
    const begun = club(row());
    store(begun, "A", on(5));
    expect(begun.row.resultOnly).toBe("");
    const mine = club(tapped());
    expect(then(store(mine, "A", on(5, 3), { startedFrom: undefined }))).toBe("work");
    expect([mine.row.resultOnly, keptUnder(mine.row)?.entry.holes], "kept as somebody's").toEqual(["", J(TWO_HOLES)]);
    const left = club(tapped());
    expect(then(store(left, "A", OFF))).toBe("leave");
    expect(left.row.resultOnly).toBe("");
  });

  it("between sides, the other partner's score is still under the hole; without it the hole goes too", () => {
    const at = unmarked(PAIRS);
    at.cards = { ...at.cards, [DEE]: [5, n, n, n] };
    expect(save(at, CAL, [n, 5, n, n], ["H", "B", n, n])).toBe("work");
    expect(save(at, DEE, OFF, [n, "B", n, n])).toBe("work");
    expect(at.row).toMatchObject({ holes: J([n, "B", n, n]), under: "" });
  });
});

describe("“the match shown stands over these scores”", () => {
  it("stores the card only, where the save names the entry that is on the row", () => {
    expect(judge(club(result()), "A", on(5), { stands: true })).toEqual({ may: "yes", then: "leave", under: "" });
    expect(then(judge(club(result()), "A", on(5), { stands: true, startedFrom: [BLANK] })), "not named").toBe("result");
    const at = club(result());
    store(at, "A", on(5));
    expect(judge(at, "A", on(5), { stands: true }), "kept, and still on the row").toEqual({ may: "yes", then: "leave", under: "" });
  });
  it("says nothing where the cards are what is shown", () => {
    expect(then(judge(club(row()), "A", on(5), { stands: true }))).toBe("work");
    const at = club(result());
    save(at, "A", on(5));
    expect(then(judge(at, "A", on(5), { stands: true }))).toBe("work");
  });
});

describe("holes tapped at the desk over a result", () => {
  const over = (holes: HoleResult[], startedFrom: unknown) => rulingOnTappedHoles(result(), J(holes), startedFrom, 4);
  const after = () => {
    const ruling = over(FIRST_TO_B, [TWO_AND_ONE]);
    return row({ holes: J(FIRST_TO_B), under: ruling.then === "write" ? ruling.under : "" });
  };
  it("a card with no hole on it says nothing about a result", () => {
    expect(over(BLANK, [TWO_AND_ONE])).toEqual({ then: "leave" });
  });
  it("a hole keeps it; the hole off, naming it, brings it back", () => {
    expect(keptUnder(after())).toMatchObject({ by: "holes", over: J(FIRST_TO_B), entry: { holes: J(TWO_AND_ONE) } });
    expect(rulingOnTappedHoles(after(), J(BLANK), [FIRST_TO_B, TWO_AND_ONE], 4)).toMatchObject({ then: "back", entry: { holes: J(TWO_AND_ONE) } });
  });
  it("a second hole that names it carries it on; one that does not ends it", () => {
    const second = rulingOnTappedHoles(after(), J(TWO_HOLES), [FIRST_TO_B, TWO_AND_ONE], 4);
    expect(second.then === "write" && keptUnder({ holes: J(TWO_HOLES), under: second.under })?.entry.holes).toBe(J(TWO_AND_ONE));
    expect(rulingOnTappedHoles(after(), J(TWO_HOLES), [FIRST_TO_B], 4)).toEqual({ then: "write", under: "" });
  });
  it("CONTROL: over holes nobody called a result, nothing is kept", () => {
    expect(rulingOnTappedHoles(tapped(), J(FIRST_TO_B), [TWO_HOLES], 4)).toEqual({ then: "write", under: "" });
  });
  it("a score on a card over those holes makes them the entry, and the result before them is gone", () => {
    const at = club(after());
    expect(save(at, "A", on(5))).toBe("work");
    expect(keptUnder(at.row)).toMatchObject({ by: "cards", entry: { holes: J(FIRST_TO_B) } });
  });
});

describe("the column, and what is said of it", () => {
  it("an entry goes back unsigned, dated now; a dispute is not an approval, so it is disputed still", () => {
    const now = new Date("2026-12-19T15:00:00.000Z");
    const entry = { holes: J(TWO_AND_ONE), resultOnly: "r", forfeitedBy: "", absentSide: "", enteredBy: "Zz Desk", enteredById: "d" };
    expect(putBack({ ...entry, scoreStatus: "confirmed" }, now, 1)).toEqual({ ...entry, scoreStatus: "pending", scoredAt: now, confirmedById: null, confirmedBy: "", attestedBy: "[]", under: "" });
    expect(putBack({ ...entry, scoreStatus: "disputed" }, now, 1).scoreStatus).toBe("disputed");
  });

  /** A match is won when one side leads by more holes than are left to play, in the order they were played (Rule 3.2a(3)). */
  const won = (total: number, ...by: number[]): HoleResult[] => Array.from({ length: total }, (_, i) => (by.includes(i + 1) ? "A" : n));
  const OFF_THE_TENTH = [10, 11, 12, 13, 14, 15, 16, 17, 18, 1];
  it.each<[string, HoleResult[], number, boolean]>([
    ["two holes of four", TWO_HOLES, 1, false],
    ["2&1", TWO_AND_ONE, 1, true],
    ["all four halved", ["H", "H", "H", "H"], 1, true],
    ["five up after five of nine, four to play", won(9, 1, 2, 3, 4, 5), 1, true],
    ["four up after four of nine, five to play", won(9, 1, 2, 3, 4), 1, false],
    ["five up after five of eighteen", won(18, 1, 2, 3, 4, 5), 1, false],
    ["off the 10th, ten up with eight to play", won(18, ...OFF_THE_TENTH), 10, true],
    ["the same holes off the 1st: one hole played, and a gap", won(18, ...OFF_THE_TENTH), 1, false],
    ["off the 10th, nine up with nine to play", won(18, ...OFF_THE_TENTH.slice(0, 9)), 10, false],
  ])("is dated only where it is over: %s", (_, holes, startHole, over) => {
    const now = new Date("2026-12-19T15:00:00.000Z");
    const entry = { holes: J(holes), resultOnly: "", forfeitedBy: "", absentSide: "", enteredBy: "Zz Bea", enteredById: "b", scoreStatus: "pending" };
    expect(putBack(entry, now, startHole).scoredAt).toEqual(over ? now : null);
    expect(putBack({ ...entry, forfeitedBy: "b" }, now, startHole).scoredAt, "conceded: it is settled").toEqual(now);
  });

  it("a cleared match, and one a pair did not come to, keep nothing", () => {
    expect(noResult(4).under).toBe("");
    for (const answer of ["halve", "loses", "later"] as const) expect(absenceWritten("TB", answer, 4).under, answer).toBe("");
  });

  it("what cannot be read keeps nothing", () => {
    const at = club(result());
    save(at, "A", on(5));
    const good = JSON.parse(at.row.under) as Record<string, unknown>;
    expect(keptUnder(at.row), "CONTROL").not.toBeNull();
    for (const bad of ["", "{", "null", "[]", "kept", J([good]), JSON.stringify({ ...good, by: "hand" }), JSON.stringify({ ...good, over: 1 }), JSON.stringify({ ...good, entry: {} }), JSON.stringify({ ...good, cards: { A: ["x"] } })]) {
      expect(keptUnder({ holes: at.row.holes, under: bad }), bad).toBeNull();
    }
  });

  it("the answer to a save says what stands and what is kept under it, and nobody's name", () => {
    expect(heldAs(result()).kept).toBeNull();
    const at = club(result());
    save(at, "A", on(5));
    expect(heldAs(at.row)).toEqual({
      holes: J(BLANK), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending",
      kept: { by: "cards", holes: J(TWO_AND_ONE), resultOnly: result().resultOnly, forfeitedBy: "", absentSide: "", cards: {} },
    });
  });
});

import { describe, expect, it } from "vitest";
import {
  CONCESSION_AGAIN,
  CONCESSION_BENEATH,
  CONCESSION_STANDS,
  cardsInOverConcessionWords,
  concessionBeneathWords,
  concessionOnRecord,
  concessionStandsWords,
  concessionStoodOver,
  scoreOverConcession,
  standsOverAWonCard,
  type ConcessionRow,
} from "@/lib/domain/concession-kept";
import { concessionMark, NOBODYS_PRESS, type WhosePress } from "@/lib/domain/concession-stands";
import { concessionAlone, concessionUnder, keptUnder, putBack, rulingOnACard, withoutConcession, type RowHeld } from "@/lib/domain/entry-under";
import { standsKey } from "@/lib/domain/match-started-from";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A CONCESSION KEPT BENEATH A WON CARD, THE RULE ALONE (Golf's ruling, 20 Dec 2026). Every answer here was worked by hand.
 *
 * Ann won the 1st and the 2nd and fourteen holes were halved: 2 up with 2 to play, and Ben concedes. A match is won when one side is
 * up more holes than are left (Rule 3.2a(3)), so Ann winning 17 is 3 up with 1 to play, 3&1, and Ben winning it is Ann 1 up with 1
 * to play, not won. A concession is final (Rule 3.2b(2)). The doors, on real rows: `a-concession-is-not-lost-to-one-score.audit.test.ts`.
 */
const card = (word: string): HoleResult[] => [...word.padEnd(18, ".")].map((h) => (h === "." ? null : (h as HoleResult)));
const SIXTEEN = "AAHHHHHHHHHHHHHH";
const TWO_UP = card(SIXTEEN);
const ANN_3_AND_1 = card(`${SIXTEEN}A`);
const ANN_1_UP_AFTER_17 = card(`${SIXTEEN}B`);
const LEVEL = card("ABHHHHHHHHHHHHHHH");
const BEN_1_UP = card("ABHHHHHHHHHHHHHHHB");
const ALL_HALVED_AT_THE_END = card("ABHHHHHHHHHHHHHHHH");

const NOW = new Date("2026-12-24T15:00:00Z");
const on = (holes: HoleResult[], over: Partial<ConcessionRow> = {}): ConcessionRow => ({ holes: JSON.stringify(holes), forfeitedBy: "", absentSide: "", under: "", ...over });
const conceded = (holes: HoleResult[]) => on(holes, { forfeitedBy: "ben" });
const beneath = (holes: HoleResult[], by = "ben") => on(holes, { under: JSON.stringify({ over: JSON.stringify(holes), conceded: by }) });
/** The committee's save, from a screen that drew what is on the match, unless it says whose it is. */
const save = (row: ConcessionRow, holes: HoleResult[], more: { entryUnder?: string; cup?: boolean; approved?: boolean; startHole?: number } & Partial<WhosePress> = {}) =>
  scoreOverConcession({ row, holes, startHole: 1, entryUnder: "", cup: false, approved: false, now: NOW, by: "staff", drew: concessionMark(row), ...more });
/** The row after a save, as the database holds it. */
const after = (row: ConcessionRow, holes: HoleResult[], more?: Parameters<typeof save>[2]): ConcessionRow => {
  const wrote = save(row, holes, more);
  return { holes: JSON.stringify(holes), forfeitedBy: wrote.forfeitedBy ?? row.forfeitedBy, absentSide: wrote.absentSide ?? row.absentSide, under: wrote.under };
};

describe("what a score writes over a concession", () => {
  it("the card is not won: the concession stands, and with it the day it was settled", () => {
    for (const holes of [TWO_UP, ANN_1_UP_AFTER_17, LEVEL, ALL_HALVED_AT_THE_END]) expect(save(conceded(TWO_UP), holes)).toEqual({ under: "" });
  });

  it("row 1: Ann's 3&1 decides, scored now, and Ben's concession is kept beneath it", () => {
    expect(save(conceded(TWO_UP), ANN_3_AND_1)).toEqual({ under: JSON.stringify({ over: JSON.stringify(ANN_3_AND_1), conceded: "ben" }), forfeitedBy: "", absentSide: "", scoredAt: NOW });
  });

  it("row 2: the score is taken off: the concession decides again by itself, scored now, and nothing is left beneath", () => {
    expect(save(beneath(ANN_3_AND_1), TWO_UP)).toEqual({ under: "", forfeitedBy: "ben", absentSide: "", scoredAt: NOW });
  });

  it("row 4: another score on a card still won keeps it, however many come", () => {
    const eighteen = card(`${SIXTEEN}AB`);
    const twice = after(after(conceded(TWO_UP), ANN_3_AND_1), eighteen);
    expect(concessionUnder(twice)).toBe("ben");
    // 17 off, 18 Ben's: Ann is 1 up with the 17th to play.
    expect(save(twice, card(`${SIXTEEN}.B`))).toMatchObject({ forfeitedBy: "ben", under: "" });
  });

  it("row 5: Ben is 1 up by a mistaken 18; halved, the match is level, not won, and his concession decides", () => {
    const won = after(conceded(LEVEL), BEN_1_UP);
    expect(won.forfeitedBy).toBe("");
    expect(save(won, ALL_HALVED_AT_THE_END)).toMatchObject({ forfeitedBy: "ben", scoredAt: NOW });
  });

  it("row 6: approved, nothing comes back", () => {
    expect(save(beneath(ANN_3_AND_1), TWO_UP, { approved: true })).toEqual({ under: "", forfeitedBy: "", absentSide: "", scoredAt: null });
    // CONTROL: an approval of the concession itself does not end it when a score goes over it.
    expect(concessionUnder(after(conceded(TWO_UP), ANN_3_AND_1, { approved: true }))).toBe("ben");
  });

  it("CONTROL: with nothing conceded, a match under way has no day it was scored, and one that is over is scored now", () => {
    expect(save(on(TWO_UP), ANN_1_UP_AFTER_17)).toEqual({ under: "", forfeitedBy: "", absentSide: "", scoredAt: null });
    expect(save(on(TWO_UP), ANN_3_AND_1)).toEqual({ under: "", forfeitedBy: "", absentSide: "", scoredAt: NOW });
  });

  it("in a team cup it never comes off, and none is ever beneath", () => {
    expect(save(conceded(TWO_UP), ANN_3_AND_1, { cup: true })).toEqual({ under: "", scoredAt: NOW });
    expect(after(conceded(TWO_UP), ANN_3_AND_1, { cup: true }).forfeitedBy).toBe("ben");
  });

  it("a pair that did not turn up conceded nothing: the card that is won shows they did, and it goes for good", () => {
    const won = after(on(TWO_UP, { forfeitedBy: "ben", absentSide: "ben" }), ANN_3_AND_1);
    expect(won).toMatchObject({ forfeitedBy: "", absentSide: "", under: "" });
    expect(save(won, TWO_UP)).toMatchObject({ forfeitedBy: "" });
  });

  it("is counted in the order the holes were played: off the 10th, nine wins with nine to play are not a match won, and ten are", () => {
    const back = card(".........AAAAAAAAA");
    expect(save(conceded(card("")), back, { startHole: 10 })).toEqual({ under: "" });
    expect(save(conceded(back), ["A", ...back.slice(1)], { startHole: 10 })).toMatchObject({ forfeitedBy: "" });
  });
});

/**
 * WHOSE CARD SETS ONE ASIDE (Golf's ruling, 24 Dec 2026). A concession cannot be withdrawn between the players (Rule 3.2b): only the
 * committee corrects its own record, with a card entered from a screen that showed it. Everybody else's is on the card, and it decides.
 */
describe("whose won card it is", () => {
  const absent = on(TWO_UP, { forfeitedBy: "ben", absentSide: "ben" });
  const NOT_THE_COMMITTEE: [string, WhosePress][] = [
    ["a player whose page did not show it", { by: "player", drew: "" }],
    ["a player whose page did", { by: "player", drew: "ben" }],
    ["a file", { by: "file", drew: "" }],
    ["nobody: a course put right", NOBODYS_PRESS],
    ["the committee, from a page that did not show it", { by: "staff", drew: "" }],
    ["the committee, from an older page, which says nothing", { by: "staff", drew: undefined }],
    ["the committee, from a page that showed Ann's", { by: "staff", drew: "ann" }],
    ["the committee, from a page that showed Ben as not there", { by: "staff", drew: "absent:ben" }],
  ];
  it.each(NOT_THE_COMMITTEE)("%s: the concession stands, nothing is kept beneath, and its day is as it was", (_who, press) => {
    for (const won of [ANN_3_AND_1, BEN_1_UP]) {
      expect(save(conceded(LEVEL), won, press)).toEqual({ under: "" });
      expect(standsOverAWonCard({ row: conceded(LEVEL), holes: won, startHole: 1, cup: false, ...press })).toBe(true);
    }
    expect(save(conceded(TWO_UP), ANN_3_AND_1, { ...press, entryUnder: "an entry" }), "an entry kept under the scores is kept as the door ruled it").toEqual({ under: "an entry" });
  });
  it("CONTROL: the committee's own from a screen that showed it does, and a card that is not won is no question for anybody", () => {
    expect(standsOverAWonCard({ row: conceded(LEVEL), holes: BEN_1_UP, startHole: 1, cup: false, by: "staff", drew: "ben" })).toBe(false);
    for (const [who, press] of NOT_THE_COMMITTEE) expect(standsOverAWonCard({ row: conceded(LEVEL), holes: ALL_HALVED_AT_THE_END, startHole: 1, cup: false, ...press }), who).toBe(false);
    expect(standsOverAWonCard({ row: on(LEVEL), holes: BEN_1_UP, startHole: 1, cup: false, by: "player", drew: "" }), "nobody conceded").toBe(false);
    expect(standsOverAWonCard({ row: conceded(LEVEL), holes: BEN_1_UP, startHole: 1, cup: true, by: "player", drew: "" }), "a cup asks nobody: it always stands").toBe(false);
  });
  it.each(NOT_THE_COMMITTEE)("%s: one already beneath comes back when the card is no longer won, for that takes none off", (_who, press) => {
    expect(save(beneath(ANN_3_AND_1), TWO_UP, press)).toEqual({ under: "", forfeitedBy: "ben", absentSide: "", scoredAt: NOW });
    expect(concessionUnder(after(beneath(ANN_3_AND_1), card(`${SIXTEEN}AB`), press)), "and stays beneath while it is won").toBe("ben");
  });
  it("a pair that did not turn up: only the committee, from a screen that said so, ends it, and then for good", () => {
    for (const press of [{ by: "player", drew: "absent:ben" }, { by: "file", drew: "" }, { by: "staff", drew: "" }, { by: "staff", drew: "ben" }] as WhosePress[]) expect(save(absent, ANN_3_AND_1, press)).toEqual({ under: "" });
    expect(save(absent, ANN_3_AND_1, { by: "staff", drew: "absent:ben" })).toEqual({ under: "", forfeitedBy: "", absentSide: "", scoredAt: NOW });
  });
});

/** It stands, and the card is won by the side that conceded: without a word of it Ben's phone shows a card he has won under a match he has lost. */
describe("what is said where it stands over a card the side that conceded has won", () => {
  const names = { a: "Zz Ann Ash", b: "Zz Ben Birch" };
  const sides = { playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "" };
  const over = (holes: HoleResult[], more: Partial<ConcessionRow> = {}) => ({ ...sides, ...on(holes, { forfeitedBy: "ben", ...more }) });
  it("word for word, on a phone and at the desk", () => {
    expect(concessionStandsWords(over(BEN_1_UP), 1, names, "phone")).toBe(
      "Zz Ben Birch conceded this match, so Zz Ann Ash is the winner. The scores on this card make Zz Ben Birch the winner, 1 up, but the concession stands. If that is wrong, tell the organizer.",
    );
    expect(concessionStandsWords(over(BEN_1_UP), 1, names, "desk")).toBe(
      "Zz Ben Birch conceded this match, so Zz Ann Ash is the winner. The card has Zz Ben Birch winning 1 up. If the card is right, press Undo concession.",
    );
    expect(cardsInOverConcessionWords(over(BEN_1_UP), 1, names)).toBe(
      "Zz Ann Ash v Zz Ben Birch: the cards are in. Zz Ben Birch conceded this match, so Zz Ann Ash is still the winner. If the cards are right, undo the concession.",
    );
  });
  it("of a pair that did not turn up, which nobody conceded", () => {
    const gone = over(BEN_1_UP, { absentSide: "ben" });
    expect(concessionStandsWords(gone, 1, names, "phone")).toBe(
      "Zz Ben Birch did not turn up for this match, so Zz Ann Ash is the winner. The scores on this card make Zz Ben Birch the winner, 1 up, but that stands. If that is wrong, tell the organizer.",
    );
    expect(concessionStandsWords(gone, 1, names, "desk")).toBe(
      "Zz Ben Birch did not turn up for this match, so Zz Ann Ash is the winner. The card has Zz Ben Birch winning 1 up. If the card is right, press Put it back on this match in the league.",
    );
    expect(cardsInOverConcessionWords(gone, 1, names)).toMatch(/did not turn up for this match, so Zz Ann Ash is still the winner\. If the cards are right, clear the match and import again\.$/);
  });
  it("CONTROL: nothing where the card's winner is the one the concession makes the winner, where it is not won, or where nobody conceded", () => {
    for (const match of [over(ANN_3_AND_1), over(LEVEL), over(ALL_HALVED_AT_THE_END), over(BEN_1_UP, { forfeitedBy: "" })]) {
      expect([concessionStandsWords(match, 1, names, "phone"), concessionStandsWords(match, 1, names, "desk"), cardsInOverConcessionWords(match, 1, names)]).toEqual([null, null, null]);
    }
  });
  it("the history has it once: when the card is first won, and not for another save of a card won already", () => {
    const line = (was: ReturnType<typeof over>, holes: HoleResult[], wrote: { forfeitedBy?: string } = {}) => concessionStoodOver(was, { holes: JSON.stringify(holes), ...wrote }, { was: 1, now: 1 });
    expect(line(over(LEVEL), BEN_1_UP)).toEqual({ action: CONCESSION_STANDS, detail: "The card has ben winning, 1 up. The match had been conceded by ben, so ann is still the winner" });
    expect(line(over(LEVEL, { absentSide: "ben" }), BEN_1_UP)?.detail).toBe("The card has ben winning, 1 up. ben did not turn up for the match, so ann is still the winner");
    expect(line(over(BEN_1_UP), BEN_1_UP), "sent again").toBeNull();
    expect(line(over(TWO_UP), ANN_3_AND_1), "the same winner either way").toBeNull();
    expect(line(over(LEVEL), BEN_1_UP, { forfeitedBy: "" }), "set aside, which has its own line").toBeNull();
  });
});

describe("kept in `Match.under`, beside an entry or alone", () => {
  const typed = (over: Partial<RowHeld> = {}): RowHeld => ({ holes: JSON.stringify(TWO_UP), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", under: "", enteredBy: "Zz Ann", enteredById: "ann", ...over });
  const entry = (row: RowHeld) =>
    JSON.stringify({ by: "cards", entry: { holes: row.holes, resultOnly: "", forfeitedBy: row.forfeitedBy, absentSide: "", scoreStatus: "pending", enteredBy: "Zz Ann", enteredById: "ann" }, cards: {}, over: JSON.stringify(ANN_3_AND_1) });

  it("alone it is no entry, so nothing that puts an entry back finds one", () => {
    expect(keptUnder(beneath(ANN_3_AND_1))).toBeNull();
    expect(concessionAlone(beneath(ANN_3_AND_1))).toBe(beneath(ANN_3_AND_1).under);
  });
  it("beside an entry both are read, and what ends the entry leaves the concession", () => {
    const row = typed({ holes: JSON.stringify(ANN_3_AND_1), under: save(conceded(TWO_UP), ANN_3_AND_1, { entryUnder: entry(typed()) }).under });
    expect([keptUnder(row)?.entry.holes, concessionUnder(row)]).toEqual([JSON.stringify(TWO_UP), "ben"]);
    const alone = concessionAlone(row);
    expect([keptUnder({ ...row, under: alone }), concessionUnder({ ...row, under: alone })]).toEqual([null, "ben"]);
  });
  it("read only while the holes it was kept under are still the row's, and never where one stands on the row", () => {
    expect(concessionUnder({ ...beneath(ANN_3_AND_1), holes: JSON.stringify(BEN_1_UP) })).toBe("");
    expect(concessionUnder({ ...beneath(ANN_3_AND_1), forfeitedBy: "ann" })).toBe("");
    expect(concessionUnder(on(ANN_3_AND_1, { under: "not json" }))).toBe("");
  });
  it("an entry with a concession beneath it takes it along when strokes go over it, and brings it back", () => {
    const row = typed({ holes: JSON.stringify(ANN_3_AND_1), under: beneath(ANN_3_AND_1).under });
    const ruling = rulingOnACard({ row, sides: { teamAId: "", teamBId: "" }, cards: {}, key: "A", now: [4], total: 18, startHole: 1, startedFrom: [ANN_3_AND_1], seen: standsKey(row) });
    if (ruling.may !== "yes" || ruling.then !== "work") throw new Error(`CONTROL: the strokes go over it: ${JSON.stringify(ruling)}`);
    const waiting = { ...row, under: ruling.under };
    expect(concessionUnder(waiting), "until the match is worked").toBe("ben");
    expect(concessionUnder(putBack(keptUnder(waiting)!.entry, NOW, 1))).toBe("ben");
  });
  it("approved since, neither it nor the entry's own concession is kept, and the entry is", () => {
    const own = typed({ forfeitedBy: "ben" });
    const under = save(own, ANN_3_AND_1, { entryUnder: entry(own) }).under;
    const row = { holes: JSON.stringify(ANN_3_AND_1), forfeitedBy: "", under };
    expect([concessionUnder(row), keptUnder(row)?.entry.forfeitedBy], "CONTROL").toEqual(["ben", "ben"]);
    const left = { ...row, under: withoutConcession(under) };
    expect([concessionUnder(left), keptUnder(left)?.entry.forfeitedBy, keptUnder(left)?.entry.holes]).toEqual(["", "", JSON.stringify(TWO_UP)]);
    expect(withoutConcession(beneath(ANN_3_AND_1).under)).toBe("");
  });
});

describe("what is said of it", () => {
  const names = { a: "Zz Ann Ash", b: "Zz Ben Birch" };
  const sides = { playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "" };
  it("row 1, word for word", () => {
    expect(concessionBeneathWords({ ...sides, ...beneath(ANN_3_AND_1) }, 1, names)).toBe(
      "Zz Ben Birch conceded this match. The scores now make Zz Ann Ash the winner, 3&1, so the scores decide. If a score is wrong, put it right and the concession stands again.",
    );
  });
  it("row 5: the one who conceded is the one the scores make the winner", () => {
    expect(concessionBeneathWords({ ...sides, ...beneath(BEN_1_UP) }, 1, names)).toContain("Zz Ben Birch conceded this match. The scores now make Zz Ben Birch the winner, 1 up, so");
  });
  it("nothing where the concession decides, and nothing where there is none", () => {
    expect(concessionBeneathWords({ ...sides, ...conceded(TWO_UP) }, 1, names)).toBeNull();
    expect(concessionBeneathWords({ ...sides, ...on(ANN_3_AND_1) }, 1, names)).toBeNull();
  });
  it("the history has a line when it is set aside, one when it comes back, and none for any other save", () => {
    const line = (was: ConcessionRow, holes: HoleResult[]) => concessionOnRecord({ ...sides, ...was }, { holes: JSON.stringify(holes), ...save(was, holes) }, 1);
    expect(line(conceded(TWO_UP), ANN_3_AND_1)).toEqual({ action: CONCESSION_BENEATH, detail: "Conceded by ben. The scores now make ann the winner, 3&1, so the scores decide. The concession is kept" });
    expect(line(beneath(ANN_3_AND_1), TWO_UP)).toEqual({ action: CONCESSION_AGAIN, detail: "Conceded by ben. The scores no longer make a winner, so the concession decides the match again" });
    expect(line(conceded(TWO_UP), ANN_1_UP_AFTER_17)).toBeNull();
    expect(line(beneath(ANN_3_AND_1), card(`${SIXTEEN}AB`))).toBeNull();
    expect(line(on(TWO_UP), ANN_3_AND_1)).toBeNull();
    expect(line(on(TWO_UP, { forfeitedBy: "ben", absentSide: "ben" }), ANN_3_AND_1), "a pair that did not turn up").toBeNull();
  });
});

/**
 * A SHOTGUN START (the Principal Engineer's review, 24 Dec 2026). A match is won by more holes than are left to PLAY (Rule 3.2a(3)), and
 * off the 10th those are 10 to 18, then 1 to 9. The same match both times, hole by hole as it was played, worked by hand:
 *
 *   played 1st and 2nd    Ann's                       the 10th and 11th, or off the 1st tee the 1st and 2nd
 *   played 3rd to 15th    halved                      Ann 2 up with three to play, and Ben concedes
 *   played 16th           Ann's                       the 7th, or the 16th: 3 up with two to play, 3&2
 *                         Ben's / halved              1 up, or 2 up, with two to play: not won
 *   played 17th and 18th  walked in, both Ben's       after the match was won, so they count for nothing: 3&2 still
 */
const OFF_THE_10TH = { off: "the 10th", startHole: 10, two: "HHHHHH...AAHHHHHHH", won: "HHHHHHA..AAHHHHHHH", one: "HHHHHHAB.AAHHHHHHH", both: "HHHHHHABBAAHHHHHHH", bens: "HHHHHHB..AAHHHHHHH", halved: "HHHHHHH..AAHHHHHHH" };
const OFF_THE_1ST = { off: "the 1st, the control", startHole: 1, two: "AAHHHHHHHHHHHHH", won: "AAHHHHHHHHHHHHHA", one: "AAHHHHHHHHHHHHHAB", both: "AAHHHHHHHHHHHHHABB", bens: "AAHHHHHHHHHHHHHB", halved: "AAHHHHHHHHHHHHHH" };

describe.each([OFF_THE_10TH, OFF_THE_1ST])("the same match off $off", ({ startHole, two, won, one, both, bens, halved }) => {
  const names = { a: "Zz Ann Ash", b: "Zz Ben Birch" };
  const sides = { playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "" };
  const setAside = () => after(conceded(card(two)), card(won), { startHole });

  it("Ann's 3&2 sets the concession aside, and it is kept, and said, by that margin while the last two holes are walked in", () => {
    expect(save(conceded(card(two)), card(won), { startHole })).toMatchObject({ forfeitedBy: "", scoredAt: NOW });
    let row = setAside();
    for (const holes of [won, one, both]) {
      row = after(row, card(holes), { startHole });
      expect([row.forfeitedBy, concessionUnder(row)], holes).toEqual(["", "ben"]);
      expect(concessionBeneathWords({ ...sides, ...row }, startHole, names), holes).toBe(
        "Zz Ben Birch conceded this match. The scores now make Zz Ann Ash the winner, 3&2, so the scores decide. If a score is wrong, put it right and the concession stands again.",
      );
    }
  });

  it("put right to Ben's hole or to a half it is not won, and the concession decides again, scored now", () => {
    for (const holes of [bens, halved]) {
      expect(save(setAside(), card(holes), { startHole }), holes).toEqual({ under: "", forfeitedBy: "ben", absentSide: "", scoredAt: NOW });
      expect(save(conceded(card(two)), card(holes), { startHole }), `never won: ${holes}`).toEqual({ under: "" });
    }
  });

  it("the history says 3&2 when it is set aside, and that it decides again", () => {
    const line = (was: ConcessionRow, holes: string) => concessionOnRecord({ ...sides, ...was }, { holes: JSON.stringify(card(holes)), ...save(was, card(holes), { startHole }) }, startHole);
    expect(line(conceded(card(two)), won)).toEqual({ action: CONCESSION_BENEATH, detail: "Conceded by ben. The scores now make ann the winner, 3&2, so the scores decide. The concession is kept" });
    expect(line(setAside(), one)).toBeNull();
    expect(line(setAside(), bens)?.action).toBe(CONCESSION_AGAIN);
  });
});

it("CONTROL: the card off the 10th, read from the 1st, is another match: not over at the blank 8th, and 1 up when all are in", () => {
  const said = (holes: string) => concessionBeneathWords({ playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "", ...beneath(card(holes)) }, 1, { a: "Ann", b: "Ben" });
  expect(said(OFF_THE_10TH.won)).toBeNull();
  // From the 1st: the 7th Ann's, the 8th and 9th Ben's, the 10th and 11th Ann's. Three holes to two.
  expect(said(OFF_THE_10TH.both)).toContain("make Ann the winner, 1 up, so");
});

import { describe, expect, it } from "vitest";
import { lateChangeWords, lateChanges, type CardOfAConcession } from "../scores-after-a-concession";
import type { HoleResult } from "../types";

/**
 * WHAT RECENT CHANGES SAYS OF SCORES SENT AFTER A CONCESSION (F2, 25 Dec 2026), worked by hand. zz-Ana is A and zz-Bo is B, and
 * zz-Bo conceded unless the row says otherwise. `.` is a hole nobody has played.
 */
const card = (word: string, over: Partial<CardOfAConcession> = {}): CardOfAConcession => ({
  holes: [...word].map((c): HoleResult => (c === "." ? null : (c as "A" | "B" | "H"))),
  startHole: 1,
  resultOnly: null,
  ...over,
});
const names = { a: "zz-Ana", b: "zz-Bo" };
const said = (was: CardOfAConcession, now: CardOfAConcession, gave: "A" | "B" = "B") => lateChanges(was, now, gave).map((c) => lateChangeWords(c, names, gave));

/** zz-Ana 5 up after nine, and zz-Bo conceded. */
const AFTER_NINE = "AAAAAHHHH.........";
/** zz-Bo's next five: five up on the back nine with four to play. */
const HIS_BACK = "AAAAAHHHHBBBBB....";
const TAKE_OFF = "If those holes were played after the concession, take them off the card.";

describe("a nine the side that conceded has now won", () => {
  it("the back nine, 5&4: Golf's sentence", () => {
    expect(said(card(AFTER_NINE), card(HIS_BACK))).toEqual([`zz-Ana v zz-Bo: scores sent after zz-Bo conceded give zz-Bo the back nine, 5&4, and it counts in a Nassau. ${TAKE_OFF}`]);
  });
  it("the late front nine, 2&1, and by one hole after nine: 1 up", () => {
    expect(said(card(".................."), card("BBHHHHHH.........."))).toEqual([`zz-Ana v zz-Bo: scores sent after zz-Bo conceded give zz-Bo the front nine, 2&1, and it counts in a Nassau. ${TAKE_OFF}`]);
    expect(lateChanges(card("BHHHHHHH.........."), card("BHHHHHHHH........."), "B")).toEqual([{ leg: "front", margin: "1 up" }]);
  });
  it("said once: a nine he had won already is not said again by the next hole", () => {
    expect(said(card(HIS_BACK), card("AAAAAHHHHBBBBBH..."))).toEqual([]);
  });
  it("CONTROL: a nine still being played, one halved, and one zz-Ana wins say nothing", () => {
    for (const now of ["AAAAAHHHHBBBB.....", "AAAAAHHHHHHHHHHHHH", "AAAAAHHHHAAAAA...."]) expect(said(card(AFTER_NINE), card(now)), now).toEqual([]);
  });
  it("off the 10th the back nine is played first, and the holes of it are still its own", () => {
    const off = { startHole: 10 };
    expect(lateChanges(card("..................", off), card(".........BBBBB....", off), "B")).toEqual([{ leg: "back", margin: "5&4" }]);
  });
  it("zz-Ana conceded: the nine that is said is hers", () => {
    expect(said(card(".................."), card("AAAAA............."), "A")).toEqual([`zz-Ana v zz-Bo: scores sent after zz-Ana conceded give zz-Ana the front nine, 5&4, and it counts in a Nassau. ${TAKE_OFF}`]);
  });
});

describe("a card that comes out level", () => {
  /** Hard case 1: zz-Ana 2 up after sixteen, and zz-Bo's phone sends the last two as his. */
  const AFTER_16 = "AHHHHHHHHAHHHHHH..";
  const LEVEL = "AHHHHHHHHAHHHHHHBB";
  it("case 1: he has the back nine, 1 up, and the eighteen is level", () => {
    expect(said(card(AFTER_16), card(LEVEL))).toEqual([
      `zz-Ana v zz-Bo: scores sent after zz-Bo conceded give zz-Bo the back nine, 1 up, and it counts in a Nassau. ${TAKE_OFF}`,
      `zz-Ana v zz-Bo: scores sent after zz-Bo conceded make the card level, so the eighteen is halved in a Nassau. ${TAKE_OFF}`,
    ]);
  });
  it("CONTROL: level before he conceded, on the 19th, it says nothing", () => {
    expect(said(card(LEVEL), card(LEVEL))).toEqual([]);
  });
});

it("a result typed beside the concession is no score anybody sent", () => {
  expect(said(card(AFTER_NINE), card(HIS_BACK, { resultOnly: { front: null, back: "B" } }))).toEqual([]);
});

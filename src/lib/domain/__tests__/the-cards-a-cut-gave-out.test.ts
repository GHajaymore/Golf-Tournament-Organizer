import { describe, it, expect } from "vitest";
import { cutGaveOutCards, cutHasBeenMade, cutsToMakeAgain } from "../cut-ready";

/**
 * WHICH ROUNDS KEEP THEIR FIELD IN THEIR CARDS (PE review F1, 11 Dec 2026): the question `clearRoundScores` asks before it
 * takes a round's cards away. Worked by hand on invented rounds; the real rows are
 * `clearing-a-round-a-cut-was-made-into-keeps-its-field.audit.test.ts`.
 */
const when = new Date("2026-03-01T10:00:00Z");
const st = (id: string, position: number, over: Record<string, unknown> = {}) => ({
  id, position, type: "Stroke Play Round", format: "Individual Stroke Play",
  cutEnabled: false, cutMadeAt: null as Date | null, closedAt: null as Date | null, ...over,
});
const r1 = st("r1", 1, { closedAt: when });
const r2 = st("r2", 2, { cutEnabled: true, cutMadeAt: when });
const into = (stages: ReturnType<typeof st>[], id: string) => cutGaveOutCards(stages, id);

describe("a cut made on cards", () => {
  it("the round it was made into, and no other", () => {
    expect(into([r1, r2], "r2")).toBe(true);
    expect(into([r1, r2], "r1"), "the round it was cut from, and the first").toBe(false);
    expect(into([r1, r2], "gone"), "a round that is not there").toBe(false);
  });

  it("whatever order the rounds are handed in, with a stage that is not played between them", () => {
    expect(into([st("x", 2, { type: "Not A Type" }), st("r3", 3, { cutEnabled: true, cutMadeAt: when }), r1], "r3")).toBe(true);
    expect(into([r2, r1], "r2")).toBe(true);
    expect(into([r2, r1], "r1")).toBe(false);
  });

  it("not before the cut is made, with the cut switched off, or where no card cut can be", () => {
    expect(into([r1, st("r2", 2, { cutEnabled: true })], "r2")).toBe(false);
    expect(into([r1, st("r2", 2, { cutMadeAt: when })], "r2")).toBe(false);
    expect(into([st("r1", 1, { format: "Four-Ball" }), r2], "r2"), "the round before is not a medal").toBe(false);
    expect(into([r2], "r2"), "no round before it").toBe(false);
  });

  it("STILL, while the round before is open again to correct a card: the cards are the cut's, though the round is open to all", () => {
    const reopened = st("r1", 1);
    expect(into([reopened, r2], "r2")).toBe(true);
    expect(cutHasBeenMade([reopened, r2], "r2"), "the field is open until it is closed again").toBe(false);
  });
});

describe("a cut to make again: a round re-opened after the cut out of it was made", () => {
  const ids = (...stages: ReturnType<typeof st>[]) => [...cutsToMakeAgain(stages)];
  it("names the round to mark finished, in any order, with a stage that is not played between them", () => {
    expect(ids(r2, st("r1", 1))).toEqual(["r1"]);
    expect(ids(st("r3", 3, { cutEnabled: true, cutMadeAt: when }), st("x", 2, { type: "Not A Type" }), st("r1", 1))).toEqual(["r1"]);
    // Two cuts in three rounds, the second round re-opened: its own cut, and not the one into it.
    expect(ids(r1, r2, st("r3", 3, { cutEnabled: true, cutMadeAt: when }))).toEqual(["r2"]);
  });

  it("CONTROL: none while the round is closed, before any cut was made, with the cut off, or out of a round robin's table", () => {
    expect(ids(r1, r2)).toEqual([]);
    expect(ids(st("r1", 1), st("r2", 2, { cutEnabled: true }))).toEqual([]);
    expect(ids(st("r1", 1), st("r2", 2, { cutMadeAt: when }))).toEqual([]);
    expect(ids(st("r1", 1, { type: "Round Robin", format: "Match Play" }), r2)).toEqual([]);
  });
});

describe("a cut taken on a round robin's table: its cards are given out, recorded or not", () => {
  const rr = st("r1", 1, { type: "Round Robin", format: "Match Play" });
  it("into a medal, or a team medal, the round robin beside it or one before that, in any order", () => {
    for (const format of ["Individual Stroke Play", "Four-Ball"]) {
      expect(into([st("r2", 2, { format, cutEnabled: true }), rr], "r2"), format).toBe(true);
    }
    const team = st("r2", 2, { format: "Four-Ball" });
    expect(into([st("r3", 3, { cutEnabled: true }), team, rr], "r3")).toBe(true);
  });

  it("not into a round that draws matches or is seeded, nor with no cut, nor with no round robin before it", () => {
    expect(into([rr, st("r2", 2, { type: "Round Robin", format: "Match Play", cutEnabled: true })], "r2")).toBe(false);
    expect(into([rr, st("r2", 2, { type: "Bracket Stage", format: "Match Play", cutEnabled: true })], "r2")).toBe(false);
    expect(into([rr, st("r2", 2)], "r2")).toBe(false);
    expect(into([r1, st("r2", 2, { format: "Four-Ball", cutEnabled: true })], "r2")).toBe(false);
    expect(into([{ ...rr, position: 3 }, st("r2", 2, { cutEnabled: true })], "r2")).toBe(false);
  });
});

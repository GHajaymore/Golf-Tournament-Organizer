import { describe, it, expect } from "vitest";
import { printedFigures } from "../print-side-figures";
import { sideGraphic } from "../report-graphics";
import { readSource } from "../../__tests__/source";

/**
 * S3 (H2 faults 6 and 11). Invented names throughout.
 *
 * 6: in a one-ball format only the side has a handicap and strokes, so a cart sign and the starting sheet print the SIDE's.
 * 11: the report picture counted whose ball counted by FIRST NAME, so two partners called alike were each told their ball "alone
 *     counted" on every hole.
 */

// A Texas side playing off 5 (strokes on holes 4, 6, 8, 11, 17); the partners' own figures are 2 and 5.
const SIDE_SHOTS = Array.from({ length: 18 }, (_, i) => ([4, 6, 8, 11, 17].includes(i + 1) ? 1 : 0));
const sides = [{ name: "Zz Pair", playingHandicap: 5, shots: SIDE_SHOTS }];
const partnerA = { playingHandicap: 2, shots: Array.from({ length: 18 }, (_, i) => ([4, 11].includes(i + 1) ? 1 : 0)), sideName: "Zz Pair" };
const partnerB = { playingHandicap: 5, shots: SIDE_SHOTS, sideName: "Zz Pair" };

describe("S3: the strokes a sign or the starting sheet prints", () => {
  it("a shared ball prints the side's handicap and strokes on every partner's row", () => {
    for (const p of [partnerA, partnerB]) {
      const f = printedFigures(p, sides, true);
      expect(f.playingHandicap).toBe(5);
      expect(f.shots).toBe(SIDE_SHOTS);
      expect(f.side).toBe(true);
    }
  });

  it("CONTROL: a ball each (four-ball, shamble) keeps each player's own figures", () => {
    const f = printedFigures(partnerA, sides, false);
    expect(f.playingHandicap).toBe(2);
    expect(f.shots).toBe(partnerA.shots);
    expect(f.side).toBe(false);
  });

  it("a player on no side keeps their own, even in a shared-ball round", () => {
    expect(printedFigures({ ...partnerA, sideName: "" }, sides, true).playingHandicap).toBe(2);
  });

  it("the kit prints the sign and the starting sheet through it, and tells a side to sign one card", () => {
    const src = readSource("src/lib/services/print-kit.ts");
    expect(src.match(/printedFigures\(p, sides, !!teamRound\?\.sharedBall\)/g)?.length).toBe(2);
    expect(src).toMatch(/scorerJob: teamRound\?\.sharedBall && !matchRound \? sharedScorerJob : scorerJob/);
    // On the holes of the card THEIR match is on, which can be the other nine, and the sign says where that is.
    expect(src).toContain("strokesByNine(fig.shots, p.firstHole)");
    expect(src).toContain('inTheMatch("in the match", p.at) : fig.side ? "the side\'s strokes"');
  });
});

describe("S3: the report picture tells two partners with one first name apart", () => {
  const picture = (names: [string, string]) =>
    sideGraphic({
      side: "Sam & Sam",
      round: "",
      basis: "gross",
      shared: false,
      firstHole: 1,
      pars: [4, 4, 4, 4],
      holes: [
        { gross: 4, net: 4, playerId: "a" },
        { gross: 4, net: 4, playerId: "a" },
        { gross: 4, net: 4, playerId: "b" },
        { gross: 3, net: 3, playerId: "b" },
      ],
      names: new Map([
        ["a", names[0]],
        ["b", names[1]],
      ]),
    })!;

  it("each partner is credited with his own holes, and the two are told apart", () => {
    const g = picture(["Sam", "Sam"]);
    expect(g.counted.map((c) => c.holes)).toEqual([2, 2]);
    expect(new Set(g.counted.map((c) => c.name)).size).toBe(2);
    expect(g.caption).toContain("(1)'s ball alone counted on 2");
    expect(g.caption).toContain("(2)'s ball alone counted on 2");
  });

  it("CONTROL: with different first names the picture reads as it always did", () => {
    const g = picture(["Ann", "Bob"]);
    expect(g.counted).toEqual([
      { name: "Ann", holes: 2 },
      { name: "Bob", holes: 2 },
    ]);
    expect(g.caption).toBe("Sam & Sam: Ann's ball alone counted on 2 and Bob's ball alone counted on 2.");
  });
});

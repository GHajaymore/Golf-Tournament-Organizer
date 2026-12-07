import { describe, it, expect } from "vitest";
import { aggregateTeamCard, singleBallTeamCard, matchHolesOffTheLow, type TeamMemberCard } from "../team";
import { reportHighlights, type HighlightRound } from "../report-highlights";
import { holeStrip, sideGraphic } from "../report-graphics";

/**
 * A MISSING PAR OR STROKE INDEX FAILS CLOSED IN THE TEAM AND REPORT READERS (P44-B1b, 2026-12-07).
 *
 * The ruling (uncarded-course ruling, 5 Dec 2026, B1): a missing par or index is not a number; the
 * hole is not scored and the card says why; never a default. `team.ts`, `report-graphics.ts` and
 * `report-highlights.ts` read `pars[i] ?? 0` and `strokeIndex[i] ?? 18` until now.
 *
 * Every expectation below was worked by hand, by DEALING the strokes one at a time round the stroke
 * index ring (Rules of Handicapping 6.2, Appendix E) and adding Stableford points hole by hole
 * (2 for a net par, one more for each stroke under, one less for each over, never below nought),
 * not by calling anything the code calls.
 *
 * CASE A, the gate's own: an eighteen-hole round on a NINE-entry card, playing handicap 20, gross
 * 82. Twenty strokes over eighteen holes is one on every hole and a second on indexes 1 and 2.
 * The round's strokes are 20 wherever they fall, so the net is 82 - 20 = 62.
 */

// The card holds nine holes: the round has eighteen.
const PARS9 = [4, 5, 3, 4, 4, 4, 3, 4, 5]; // 36
const SI9 = [7, 3, 1, 9, 5, 2, 8, 4, 6];

// 44 on the card's nine and 38 on the nine it does not hold: 82.
const FRONT = [5, 6, 3, 5, 5, 5, 4, 5, 6];
const BACK = [4, 4, 4, 4, 4, 4, 4, 5, 5];

describe("a single ball, an eighteen-hole round on a nine-entry card (Case A)", () => {
  const card = singleBallTeamCard([...FRONT, ...BACK], PARS9, 20, SI9);

  it("the net is the gross less the whole playing handicap once every hole is in: 82 - 20 = 62", () => {
    expect(card.grossTotal).toBe(82);
    expect(card.played).toBe(18);
    expect(card.netTotal).toBe(62);
    expect(card.netKnown).toBe(true);
  });

  it("the holes the card has no index for have no net, and the card has no par for them", () => {
    expect(card.holes.slice(9).map((h) => h.net)).toEqual(Array(9).fill(null));
    expect(card.parKnown).toBe(false);
    expect(card.pointsKnown).toBe(false);
  });

  it("points are the nine holes the card holds: 21, and nothing for the other nine", () => {
    // Index 1 is hole 3 and index 2 is hole 6, so they take two strokes; the rest one:
    // holes 1-9 take 1,1,2,1,1,2,1,1,1 (11 strokes). Net 4,5,1,4,4,3,3,4,5 against par
    // 4,5,3,4,4,4,3,4,5 is 2,2,4,2,2,3,2,2,2 points.
    expect(card.holes.slice(0, 9).map((h) => h.points)).toEqual([2, 2, 4, 2, 2, 3, 2, 2, 2]);
    expect(card.pointsTotal).toBe(21);
    expect(card.holes.slice(9).map((h) => h.points)).toEqual(Array(9).fill(0));
  });

  it("to-par covers only the nine holes with a par: 44 - 36 = 8, not 82 - 36", () => {
    expect(card.toPar).toBe(8);
  });

  it("part-way, with a returned hole the strokes cannot be placed on, the net is not known", () => {
    const part = singleBallTeamCard([...FRONT, 4, 4, 4], PARS9, 20, SI9);
    expect(part.played).toBe(12);
    expect(part.netKnown).toBe(false);
    expect(part.holes.slice(9, 12).map((h) => h.net)).toEqual([null, null, null]);
  });

  it("a scratch side needs no index to be known: nothing is dealt", () => {
    const scratch = singleBallTeamCard([...FRONT, 4, 4, 4], PARS9, 0, SI9);
    expect(scratch.netKnown).toBe(true);
    expect(scratch.netTotal).toBe(44 + 12);
  });
});

describe("a hole with no par scores no points, however good the score (a 1 against 'par 0' would be one)", () => {
  it("a single ball: a scratch side's 1 on a hole past the card is nothing, not 2 - (1 - 0) = 1 point", () => {
    const c = singleBallTeamCard([...FRONT, 1], PARS9, 0, SI9);
    expect(c.holes[9].points).toBe(0);
    // Off scratch each hole is gross against par: one over on eight holes (1 point), level on the third (2).
    expect(c.pointsTotal).toBe(1 + 1 + 2 + 1 + 1 + 1 + 1 + 1 + 1);
  });

  it("a four-ball: the same, off the best ball on a gross round", () => {
    const one: TeamMemberCard = { playerId: "ann", strokes: [...Array(9).fill(4), 1], courseHandicap: 0 };
    const c = aggregateTeamCard([one], Array(9).fill(4), [1, 2, 3, 4, 5, 6, 7, 8, 9], 100, 1, "gross");
    expect(c.holes[9].points).toBe(0);
    expect(c.pointsTotal).toBe(9 * 2);
  });
});

describe("a single ball, a full card with one index missing (Case B)", () => {
  // Par 4 throughout, index 1..18 in order, the 16th hole's index stored as 0 (none).
  const PARS18 = Array(18).fill(4);
  const SI18 = Array.from({ length: 18 }, (_, i) => (i === 15 ? 0 : i + 1));
  // Gross 5 on every hole: 90. Playing handicap 20: one stroke a hole and a second on indexes 1 and 2.
  const card = singleBallTeamCard(Array(18).fill(5), PARS18, 20, SI18);

  it("the net is 90 - 20 = 70, known, because the round is finished", () => {
    expect(card.netTotal).toBe(70);
    expect(card.netKnown).toBe(true);
  });

  it("the hole with no index scores nothing: 3 + 3 + 15 holes of 2 = 36, not 38", () => {
    // Holes 1 and 2 take two strokes (net 3, 3 points each); holes 3-15, 17 and 18 take one
    // (net 4, 2 points each, fifteen of them); the 16th has no index.
    expect(card.pointsTotal).toBe(36);
    expect(card.holes[15].points).toBe(0);
    expect(card.holes[15].net).toBeNull();
    expect(card.pointsKnown).toBe(false);
    expect(card.parKnown).toBe(true);
  });
});

describe("a four-ball, one hole past the card (nine entries, ten holes returned)", () => {
  const PARS = Array(9).fill(4);
  const SI = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const m = (id: string, ch: number): TeamMemberCard => ({ playerId: id, strokes: Array(10).fill(5), courseHandicap: ch });
  // Round of eighteen: Ann plays off 20 (one a hole and a second on indexes 1 and 2), Bob off scratch.
  // On the nine holes the card holds Ann's net is 3, 3, 4, 4, 4, 4, 4, 4, 4 = 34 against Bob's 5s.

  it("on a net round the tenth hole cannot choose a best ball, so it is not scored", () => {
    const c = aggregateTeamCard([m("ann", 20), m("bob", 0)], PARS, SI, 100, 1, "net");
    expect(c.holes).toHaveLength(10);
    // Both balls made 5 there, so whichever counted the side's gross on the hole is 5: the gross needs only the scores.
    expect(c.holes[9]).toEqual({ net: null, gross: 5, playerId: "", points: 0 });
    expect(c.netTotal).toBe(34);
    expect(c.netKnown).toBe(false);
    expect(c.parKnown).toBe(false);
    expect(c.pointsKnown).toBe(false);
    // Points off the nine holes: 3, 3 then seven pars of 2.
    expect(c.pointsTotal).toBe(3 + 3 + 7 * 2);
    expect(c.played).toBe(10);
    // Gross counted on the nine holes with a par: 9 x 5 = 45 against par 36.
    expect(c.grossTotal).toBe(50);
    expect(c.toPar).toBe(9);
    expect(c.grossKnown).toBe(true);
  });

  it("on a gross round the tenth hole is chosen on gross, and no par is made up for it", () => {
    const c = aggregateTeamCard([m("ann", 20), m("bob", 0)], PARS, SI, 100, 1, "gross");
    // Level on gross everywhere; the net breaks the tie, and Ann's net cannot be worked on the
    // tenth hole, so Bob (whose net is his gross, off scratch) goes first there.
    expect(c.holes[9].playerId).toBe("bob");
    expect(c.holes[9].points).toBe(0);
    expect(c.grossTotal).toBe(50);
    expect(c.toPar).toBe(9);
    expect(c.parKnown).toBe(false);
  });

  it("a padded array of blanks does not lengthen the card", () => {
    const padded: TeamMemberCard = { playerId: "ann", strokes: [...Array(9).fill(5), ...Array(9).fill(null)], courseHandicap: 20 };
    const c = aggregateTeamCard([padded], PARS, SI, 100, 1, "net");
    expect(c.holes).toHaveLength(9);
    expect(c.parKnown).toBe(true);
    expect(c.netKnown).toBe(true);
    expect(c.pointsKnown).toBe(true);
  });
});

describe("a gross needs only the scores, and a to-par only the par (a hole with a par and no index)", () => {
  // Par 4 throughout, index 1..18 with the 16th stored as 0; two balls, both 5 on every hole: 90 gross, par 72.
  const PARS18 = Array(18).fill(4);
  const SI_BLANK = Array.from({ length: 18 }, (_, i) => (i === 15 ? 0 : i + 1));
  const ball = (id: string, ch: number, strokes: number[]): TeamMemberCard => ({ playerId: id, strokes, courseHandicap: ch });

  it("a net four-ball whose 16th has no index still has a gross of 90 and a to-par of +18: 5 x 18 and 90 - 72", () => {
    const c = aggregateTeamCard([ball("a", 14, Array(18).fill(5)), ball("b", 7, Array(18).fill(5))], PARS18, SI_BLANK, 85, 1, "net");
    expect(c.grossTotal).toBe(90);
    expect(c.toPar).toBe(18);
    expect(c.grossKnown).toBe(true);
    // The net is what cannot be worked: the strokes on the 16th have nowhere to go.
    expect(c.netKnown).toBe(false);
    expect(c.holes[15].net).toBeNull();
    expect(c.holes[15].gross).toBe(5);
  });

  it("where the balls scored differently the counted ball is unknown, so is the gross: said, not guessed", () => {
    const c = aggregateTeamCard([ball("a", 14, Array(18).fill(4)), ball("b", 7, Array(18).fill(6))], PARS18, SI_BLANK, 85, 1, "net");
    expect(c.grossKnown).toBe(false);
    expect(c.holes[15].gross).toBeNull();
    // The 17 holes it can be worked on are a 4 (a's) or a 6 (b's) each: never a total made of the 16th.
    expect(c.played).toBe(18);
  });
});

describe("a match off the low, a hole the card has no index for", () => {
  const SI = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const ball = (playingHandicap: number) => ({ strokes: Array(10).fill(4), playingHandicap });

  it("is undecided where the balls play off different figures: 10 strokes cannot be placed", () => {
    // Ann off 10, Bob off 0: nine holes, one stroke each and a second on index 1. Ann nets 3 (2 on
    // the first) to Bob's 4 on every hole the card holds; the tenth is nobody's.
    const out = matchHolesOffTheLow([ball(10)], [ball(0)], SI, 10);
    expect(out).toEqual(["A", "A", "A", "A", "A", "A", "A", "A", "A", null]);
  });

  it("is played where every ball is off the same figure: nothing is dealt", () => {
    const out = matchHolesOffTheLow([ball(10)], [ball(10)], SI, 10);
    expect(out).toEqual(Array(10).fill("H"));
  });
});

describe("the highlights read a par only where the card holds one", () => {
  const PARS = [4, 4, 3, 4, 4, 4, 4, 4, 4]; // nine entries, a round of eighteen
  const round = (strokes: (number | null)[]): HighlightRound => ({
    stageId: "s",
    label: "Round 1",
    holes: 18,
    firstHole: 1,
    pars: PARS,
    strokePlay: true,
    venue: "home",
    cards: [{ playerId: "ann", name: "Ann", strokes }],
  });

  it("a hole-in-one on a hole with no par is still an ace and says no par: never 'par 0'", () => {
    const h = reportHighlights([round([...PARS, 4, 4, 1, ...Array(6).fill(4)])]);
    expect(h.aces).toEqual([{ name: "Ann", round: "Round 1", hole: 12, par: null, strokes: 1, what: "hole-in-one" }]);
  });

  it("an eagle on a hole with no par is not named: two under what?", () => {
    const h = reportHighlights([round([...PARS, 4, 4, 2, ...Array(6).fill(4)])]);
    expect(h.eagles).toEqual([]);
    expect(h.numbers.birdies).toBe(0);
  });

  it("the run at par or better stops where the card does: nine holes, not eighteen", () => {
    const h = reportHighlights([round([...PARS, ...Array(9).fill(3)])]);
    expect(h.longestRun?.length).toBe(9);
  });

  it("a stored par of nought is no par either", () => {
    const r = round([...PARS.slice(0, 2), 1, ...PARS.slice(3), ...Array(9).fill(4)]);
    const h = reportHighlights([{ ...r, pars: [4, 4, 0, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4] }]);
    expect(h.aces[0].par).toBeNull();
  });

  it("the hardest hole is read only off holes with a par", () => {
    const cards = Array.from({ length: 2 }, (_, k) => ({ playerId: `p${k}`, name: `P${k}`, strokes: [5, 4, 3, 4, 4, 4, 4, 4, 4, ...Array(9).fill(6)] }));
    const h = reportHighlights([{ ...round([]), cards }]);
    // Hole 1 averages 5 on a par 4, one over; the holes past the card have no par to be over.
    expect(h.numbers.hardest.map((s) => s.hole)).toEqual([1]);
    expect(h.numbers.easiest.every((s) => s.hole <= 9)).toBe(true);
  });
});

describe("the report graphics leave out a hole they cannot give a par for", () => {
  const eight = Array.from({ length: 8 }, (_, k) => ({ playerId: `p${k}`, name: `P${k}`, strokes: Array(18).fill(4) as (number | null)[] }));
  const base = (pars: number[]): HighlightRound => ({
    stageId: "s",
    label: "Round 1",
    holes: 18,
    firstHole: 1,
    pars,
    strokePlay: true,
    venue: "",
    cards: eight,
  });

  it("the hole strip is not drawn for an eighteen-hole round on a nine-entry card (it read NaN)", () => {
    expect(holeStrip(base(Array(9).fill(4)))).toBeNull();
  });

  it("the control: the same round on a full card is drawn", () => {
    const g = holeStrip(base(Array(18).fill(4)));
    expect(g).not.toBeNull();
    expect(g?.cells).toHaveLength(18);
    expect(g?.cells.every((c) => c.par === 4 && c.average === "4.0")).toBe(true);
  });

  const side = (pars: number[]) =>
    sideGraphic({
      side: "Ann & Bob",
      round: "",
      basis: "gross",
      shared: false,
      firstHole: 1,
      pars,
      holes: [
        { gross: 3, net: 3, playerId: "a" },
        { gross: 4, net: 4, playerId: "b" },
        { gross: 5, net: 5, playerId: "a" },
      ],
      names: new Map([
        ["a", "Ann"],
        ["b", "Bob"],
      ]),
    });

  it("a side's card is not drawn with a hole that has no par ('par 0' is not a par)", () => {
    expect(side([4, 4])).toBeNull();
    expect(side([4, 0, 5])).toBeNull();
  });

  it("the control: with every par it is drawn, and the to-par is worked off them", () => {
    const g = side([4, 4, 5])!;
    expect(g.holes.map((h) => [h.par, h.toPar])).toEqual([
      [4, -1],
      [4, 0],
      [5, 0],
    ]);
  });
});

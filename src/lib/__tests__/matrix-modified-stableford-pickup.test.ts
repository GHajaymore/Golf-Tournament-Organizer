import { describe, it, expect } from "vitest";
import { blankHolePoints, modifiedStablefordForHole, stablefordPointsForHole, holeStrokesReceived, allocationHoles, computeStrokeCard } from "@/lib/domain/stroke";
import { cardWorking } from "@/lib/domain/figure-working";
import { cardPickUps, cardPoints, pickedUpHoles, stablefordPickUp } from "@/lib/domain/card-points";
import { aggregateStroke, type StrokeAggOptions } from "@/lib/domain/stroke-agg";
import { stablefordTableFor } from "@/lib/formats";

/**
 * A MODIFIED STABLEFORD PICK-UP, AND A BLANK ON A ROUND THAT IS OVER, SCORE -3 (Golf Pro, 8 Dec 2026).
 *
 * Not holing out earns the WORST result the form can give, never a better one (Rules 21.1b, 21.1c,
 * 21.2, 21.3). On the Modified table (albatross +8, eagle +5, birdie +2, par 0, bogey -1, double
 * bogey or worse -3) the worst is -3. The pick-up was not offered on Modified, so a player who
 * picked up left the hole blank, and all three points sinks (`cardPoints`, `aggregateStroke`,
 * `modifiedStablefordBoard`) counted the blank as 0: PAR. Blanking a disaster beat holing out.
 *
 * Worked by hand, never through the code's own route: every hole a par 4, scratch unless said.
 *   - a pick-up off 2 strokes received on a par 4: par + 2 + 2 = 8; net 8 - 2 = 6, two over
 *     par, so the "double bogey or worse" band: -3.
 *   - Ann holes out 3, 6, 4: birdie +2, double bogey -3, par 0 = -1.
 *   - Bea plays 3, blank, 4. Live, the blank is a hole to come: +2 thru 2. Over (the round closed,
 *     or the card finished): +2 - 3 + 0 = -1, level with Ann and never ahead of her.
 *   - one birdie and 17 blanks on a closed eighteen: 2 + 17 x (-3) = -49, below a full card at -5.
 *
 * A pick-up is the hole Picked up was pressed on (A063): the figure beside it decides nothing, so a 5
 * holed where the pick-up figure was 5 before the handicap was corrected stays the bogey it is.
 *
 * The board's own wiring (`modifiedStablefordBoard`, the standings, the skins pot) is held against
 * real rows in `a-modified-stableford-blank-is-minus-three.audit.test.ts`.
 */

const P3 = [4, 4, 4];
const SI3 = [1, 2, 3];
const ANN = [3, 6, 4];
const BEA = [3, null, 4];

describe("blankHolePoints, the one answer", () => {
  it("is -3 for a blank on a Modified card that is over and has begun", () => {
    expect(blankHolePoints("modified", true, true)).toBe(-3);
  });
  it("is nothing while the round is live: a blank there is a hole still to come", () => {
    expect(blankHolePoints("modified", false, true)).toBeNull();
  });
  it("is nothing for a card with no score at all: no card is not a round of -3s", () => {
    expect(blankHolePoints("modified", true, false)).toBeNull();
  });
  it("is nothing on the standard table, where a blank already adds the 0 it is worth", () => {
    expect(blankHolePoints("standard", true, true)).toBeNull();
    expect(blankHolePoints(null, true, true)).toBeNull();
  });
});

describe("the pick-up figure on the Modified table", () => {
  it("scores -3 off 2 strokes received on a par 4, worked by hand as 8 gross, 6 net", () => {
    expect(stablefordPickUp(4, 2)).toBe(8);
    expect(modifiedStablefordForHole(8, 4, 2)).toBe(-3);
  });
  it("is level with a double bogey holed out, and never ahead of it", () => {
    expect(modifiedStablefordForHole(stablefordPickUp(4, 0), 4, 0)).toBe(modifiedStablefordForHole(6, 4, 0));
    const points = (card: (number | null)[], pickedUp: boolean[]) => cardPoints(card, P3, SI3, [0, 0, 0], 0, 3, "modified", { pickedUp, over: false });
    expect(points([3, stablefordPickUp(4, 0), 4], [false, true, false])).toBe(points(ANN, [false, false, false]));
  });
});

describe("what was pressed decides, whatever the figure", () => {
  // Hole 2 was picked up and recorded as 5; the committee has since given a stroke back there. Pressed: -3. Holed: a bogey, -1.
  // Birdie +2 and par 0 beside it, so the card is -1 or +1.
  const points = (up: boolean) => cardPoints([3, 5, 4], P3, SI3, [0, 0, 0], 0, 3, "modified", { pickedUp: [false, up, false], over: false });
  it("cardPoints: -1 picked up, +1 holed", () => {
    expect([points(true), points(false)]).toEqual([-1, 1]);
  });
  it("and on the standard table: a figure that would score is worth 0 once the hole was picked up (Rule 21.1b)", () => {
    const standard = (up: boolean) => cardPoints([3, 5, 4], P3, SI3, [0, 0, 0], 0, 3, "standard", { pickedUp: [false, up, false], over: false });
    expect([standard(true), standard(false)]).toEqual([3 + 0 + 2, 3 + 1 + 2]);
  });
  it("a 6 with nothing said on a Modified card was holed: those cards never offered a pick-up", () => {
    expect(cardPickUps([3, 6, 4], "modified")).toEqual([false, false, false]);
    expect(pickedUpHoles([3, 6, 4], P3, SI3, 0, 3, [null, null, null], "modified")).toEqual([false, false, false]);
  });
  it("a standard card with nothing said shows its 6; only skins and the handicap record read it as a pick-up; a mark is read by both", () => {
    expect(cardPickUps([3, 6, 4], "standard")).toEqual([false, false, false]);
    expect(pickedUpHoles([3, 6, 4], P3, SI3, 0, 3, [null, null, null], "standard")).toEqual([false, true, false]);
    for (const table of ["standard", "modified"] as const) {
      expect(cardPickUps(["H3", "P6", "H4"], table)).toEqual([false, true, false]);
      expect(pickedUpHoles([3, 6, 4], P3, SI3, 0, 3, [false, true, false], table)).toEqual([false, true, false]);
    }
  });
  it("and a round not won on points has no pick-up, marked or not", () => {
    expect(cardPickUps(["H3", "P6", "H4"], null)).toEqual([false, false, false]);
  });
});

describe("cardPoints: the player's card", () => {
  const pts = (card: (number | null)[], over: boolean) => cardPoints(card, P3, SI3, [0, 0, 0], 0, 3, "modified", { pickedUp: [], over });

  it("CONTROL: Ann's full card is -1 whether or not the round is over", () => {
    expect([pts(ANN, false), pts(ANN, true)]).toEqual([-1, -1]);
  });
  it("live: Bea's blank is a hole to come, +2", () => {
    expect(pts(BEA, false)).toBe(2);
  });
  it("over: Bea's blank is -3, so she is level with Ann at -1, never ahead", () => {
    expect(pts(BEA, true)).toBe(-1);
    expect(pts(BEA, true)).toBeLessThanOrEqual(pts(ANN, true) as number);
  });
  it("a card with no score is 0 on a closed round, never 3 x -3", () => {
    expect(pts([null, null, null], true)).toBe(0);
  });
  it("one birdie and 17 blanks on a closed eighteen is -49, below a full card at -5", () => {
    const pars = new Array(18).fill(4);
    const si = Array.from({ length: 18 }, (_, i) => i + 1);
    const birdieAndBlanks = [3, ...new Array(17).fill(null)];
    const fullAtMinus5 = [6, 5, 5, ...new Array(15).fill(4)]; // -3 -1 -1, pars
    expect(cardPoints(birdieAndBlanks, pars, si, new Array(18).fill(0), 0, 18, "modified", { pickedUp: [], over: true })).toBe(-49);
    expect(cardPoints(fullAtMinus5, pars, si, new Array(18).fill(0), 0, 18, "modified", { pickedUp: [], over: true })).toBe(-5);
  });
  it("the standard table is untouched: a blank adds nothing, live or closed", () => {
    expect(cardPoints(BEA, P3, SI3, [0, 0, 0], 0, 3, "standard", { pickedUp: [], over: true })).toBe(3 + 2);
  });
});

describe("the card's working says what the total holds (cardWorking)", () => {
  const working = (roundOver: boolean) =>
    cardWorking({ holes: 3, pars: P3, strokeIndex: SI3, strokes: BEA, shotsPerHole: [0, 0, 0], playingHandicap: 0, pointsTable: "modified", pickedUp: [], roundOver });

  it("closed: the -1 is said to hold -3 for the blank hole", () => {
    const w = working(true);
    expect(w.points).toBe(-1);
    expect(w.pointsWhy?.says).toContain("−3 for the hole left blank");
  });
  it("live: +2 over the 2 holes played, and no blank charged", () => {
    const w = working(false);
    expect(w.points).toBe(2);
    expect(w.pointsWhy?.says).not.toContain("left blank");
  });
  it("the hole picked up says so, and its points, never a double bogey holed", () => {
    const w = cardWorking({ holes: 3, pars: P3, strokeIndex: SI3, strokes: ANN, shotsPerHole: [0, 0, 0], playingHandicap: 0, pointsTable: "modified", pickedUp: [false, true, false], roundOver: false });
    expect(w.hole(1)).toContain("Picked up: −3 points");
    expect(w.hole(0)).not.toContain("Picked up");
  });
  it("whether the round is over is REQUIRED of every card (a type check: tsc fails if it becomes optional)", () => {
    // @ts-expect-error roundOver is required, so a caller cannot forget to say it
    const w = cardWorking({ holes: 3, pars: P3, strokeIndex: SI3, strokes: BEA, shotsPerHole: [0, 0, 0], playingHandicap: 0, pointsTable: "modified", pickedUp: [] });
    expect(w.points).toBe(2);
  });
});

describe("computeStrokeCard: the console's and the round-code card's total", () => {
  const total = (over: boolean, card = BEA, pickedUp: boolean[] = []) =>
    computeStrokeCard([...card], P3, 0, SI3, {
      shotsPerHole: [0, 0, 0],
      pointsForHole: modifiedStablefordForHole,
      unholed: { table: "modified", over, holes: 3, pickedUp },
    }).points;

  it("a 5 recorded for a hole picked up is -3, and a 5 holed is -1", () => {
    expect([total(false, [3, 5, 4], [false, true, false]), total(false, [3, 5, 4])]).toEqual([-1, 1]);
  });

  it("closed: Bea's blank is -3, so -1, as on the board", () => {
    expect(total(true)).toBe(-1);
  });
  it("live: +2, the blank a hole to come", () => {
    expect(total(false)).toBe(2);
  });
});

describe("aggregateStroke: the standings, the cut, the season, the week sheet", () => {
  // Wired the way `loadEventState` wires it: the table per round, and whether the round is closed.
  const opts = (format: string, closed: boolean): StrokeAggOptions => ({
    courseFor: () => ({ pars: P3, holeDifficulty: SI3 }),
    handicapFor: () => 0,
    holeStrokesReceived,
    stablefordPointsForHole: stablefordTableFor(() => format, stablefordPointsForHole, modifiedStablefordForHole),
    allocationHoles,
    unholed: () => ({ table: format === "Modified Stableford" ? "modified" : "standard", closed }),
  });
  const agg = (cards: { playerId: string; strokes: (number | null)[]; finished?: boolean; marks?: (boolean | null)[] }[], format: string, closed: boolean) =>
    aggregateStroke(
      cards.map((c) => ({ ...c, stageId: "r1" })),
      opts(format, closed),
    );

  it("CONTROL: the table chooser reads this format as Modified", () => {
    expect(agg([{ playerId: "ann", strokes: ANN }], "Modified Stableford", false).get("ann")!.points).toBe(-1);
  });
  it("a hole marked picked up is worth the pick-up whatever its figure, in the total and the countback", () => {
    const row = (format: string, mark: boolean | null) =>
      agg([{ playerId: "dee", strokes: [3, 5, 4], marks: [null, mark, null] }], format, false).get("dee")!;
    expect([row("Modified Stableford", true).points, row("Modified Stableford", false).points]).toEqual([-1, 1]);
    expect([row("Stableford", true).points, row("Stableford", null).points]).toEqual([5, 6]);
    expect(row("Stableford", true).holesByStage.get("r1")!.points).toEqual([3, 0, 2]);
  });
  it("live: Bea's blank adds nothing and her countback card holds no score there", () => {
    const bea = agg([{ playerId: "bea", strokes: BEA }], "Modified Stableford", false).get("bea")!;
    expect(bea.points).toBe(2);
    expect(bea.holesByStage.get("r1")!.points).toEqual([2, null, 0]);
  });
  it("closed: Bea's blank is -3 in the total AND in the countback, level with Ann", () => {
    const out = agg([{ playerId: "ann", strokes: ANN }, { playerId: "bea", strokes: BEA }], "Modified Stableford", true);
    expect(out.get("bea")!.points).toBe(-1);
    expect(out.get("bea")!.holesByStage.get("r1")!.points).toEqual(out.get("ann")!.holesByStage.get("r1")!.points);
    expect(out.get("bea")!.thru, "a blank is not a hole played").toBe(2);
  });
  it("a finished card is over though the round is open", () => {
    expect(agg([{ playerId: "bea", strokes: BEA, finished: true }], "Modified Stableford", false).get("bea")!.points).toBe(-1);
  });
  it("a card with no score is 0 on a closed round", () => {
    expect(agg([{ playerId: "cat", strokes: [null, null, null] }], "Modified Stableford", true).get("cat")!.points).toBe(0);
  });
  it("standard Stableford is untouched: a closed round's blank still adds nothing and stays null", () => {
    const bea = agg([{ playerId: "bea", strokes: BEA }], "Stableford", true).get("bea")!;
    expect(bea.points).toBe(3 + 2);
    expect(bea.holesByStage.get("r1")!.points).toEqual([3, null, 2]);
  });
});

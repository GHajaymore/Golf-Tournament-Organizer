import { describe, it, expect } from "vitest";
import { courseHandicapMap } from "@/lib/domain/handicap";
import { keepsNoSet, rosterTeeId, roundCourseHandicaps, teeRatingsOf, teeViewsOf, teesForRoster, type TeeView } from "@/lib/services/handicaps";
import { divisionFiguresOf, type DivisionRound } from "@/lib/services/division-handicap";
import { divisionFigure } from "@/lib/domain/division-figure";
import { TEE_POLICY } from "@/lib/tournament-settings";

/**
 * THE ROSTER FIGURE FOR A SET A PLAYER OR FLIGHT NAMES, WHERE THE TOURNAMENT KEEPS NO SET (the Golf Product Lead's ruling,
 * 23 Dec 2026, "roster tees keeps no set", answering F4 of the review of #1892's join). Written by the test engineer before
 * the build, from the ruling and the Rules of Handicapping, not from the code.
 *
 * THE RULE. Where a tournament keeps no set (`defaultTeeKept` with no `defaultTeeId`), a set a player or a flight NAMES is
 * priced by its own Course Rating and Slope against the par of ITS OWN course's card. The tournament's kept card belongs to
 * the course with no tees and prices no set, ever. A player and a flight naming no set stay on the Handicap Index (K13).
 *
 * WHY (Rules of Handicapping 6.1): Course Handicap = Index x Slope / 113 + (Course Rating - Par), the par of the tees
 * played. Blue is at the second course; the only round anybody plays Blue in is a round there, on its par-72 card, where
 * 20.6 is 28. Blue's rating with the kept card's par 71 gives 29, a figure no round of the tournament ever gives him.
 *
 * THE FIXTURE is the matrix cell "Keeps no set" (`matrix.test.ts`): course A, the kept card, par 71, no tees; course B,
 * its own card, par 72, White 72.9 / 131 and Blue 74.9 / 137, sets with no card of their own. Built as the roster map is
 * built (`tournament.ts`): `courseHandicapMap(..., teeRatingsOf(teesForRoster(tees, event)),
 * rosterTeeId(tees, event), 18, policy)`. 100%, eighteen holes. No round, so no par strokes (6.2b is a round's question).
 * Flights made by handicap ask `divisionFiguresOf`, which answers the same here (the last block).
 *
 * The figures by hand, decimals, rounded ONCE at the end (.5 up). None is within 0.2 of a half:
 *   20.6 Blue  2822.2 / 113 = 24.97522124 + (74.9 - 72) 2.9 = 27.87522124 -> 28   (+ (74.9 - 71) 3.9 = 28.87522124 -> 29, wrong)
 *   10.2 Blue  1397.4 / 113 = 12.36637168 + 2.9              = 15.26637168 -> 15   (+ 3.9 = 16.26637168 -> 16, wrong)
 *   20.6 White 2698.6 / 113 = 23.88141593 + (72.9 - 72) 0.9 = 24.78141593 -> 25   (+ (72.9 - 71) 1.9 = 25.78141593 -> 26, wrong)
 *   20.6, no set named: the index, 20.6 -> 21
 *
 *   npx vitest run src/lib/__tests__/roster-tees-keeps-no-set.test.ts
 */

/** Course A's card, kept on the tournament: par 71. Course A has no tees. */
const PARS_A = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const SI = [7, 15, 3, 11, 1, 17, 5, 13, 9, 8, 16, 4, 12, 2, 18, 6, 14, 10];
/** Course B's own card: par 72 (A's with the 17th a five). */
const PARS_B = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4];
const RATED = { white: { courseRating: 72.9, slopeRating: 131 }, blue: { courseRating: 74.9, slopeRating: 137 } } as const;
type SetAtB = keyof typeof RATED;
const ORDERS: SetAtB[][] = [["blue", "white"], ["white", "blue"]];

/** B's sets in a list order, each with no card of its own (so each is on B's card). */
function setsAtB(order: readonly SetAtB[]): TeeView[] {
  return teeViewsOf({
    id: "second", name: "zz second links", pars: JSON.stringify(PARS_B), yards: "[]", strokeIndex: JSON.stringify(SI),
    tees: order.map((name, position) => ({ id: name, name, gender: "any", par: 72, position, pars: "[]", yards: "[]", strokeIndex: "[]", ...RATED[name] })),
  });
}

type RosterEvent = { courseId: string | null; customPars: string; customStrokeIndex: string; defaultTeeId: string | null; defaultTeeKept: boolean };
/** Keeps no set: course A taken off ("Keep those results"), its card kept on the tournament, the mark set. */
const KEEPS_NO_SET: RosterEvent = {
  courseId: null, customPars: JSON.stringify(PARS_A), customStrokeIndex: JSON.stringify(SI), defaultTeeId: null, defaultTeeKept: true,
};
/** R6: keeps no set and still NAMES course A (no tees), B ticked beside it. No set is at home. */
const NAMES_THE_COURSE_WITH_NO_TEES: RosterEvent = { courseId: "first", customPars: "", customStrokeIndex: "", defaultTeeId: null, defaultTeeKept: true };
/** R7: NOT keeps no set. A card typed for the tournament (par 71), its sets at one course, no mark. */
const TYPED_CARD: RosterEvent = {
  courseId: null, customPars: JSON.stringify(PARS_A), customStrokeIndex: JSON.stringify(SI), defaultTeeId: null, defaultTeeKept: false,
};

type RosterPlayer = { id: string; handicap: number; teeId: string | null; flightTeeId: string | null };
const golfer = (over: Partial<RosterPlayer> = {}): RosterPlayer => ({ id: "golfer", handicap: 20.6, teeId: null, flightTeeId: null, ...over });

/** The roster map, built as `tournament.ts` builds it, with no round in hand. */
function rosterOf(tees: TeeView[], event: RosterEvent, players: RosterPlayer[], policy: string) {
  return courseHandicapMap(players, teeRatingsOf(teesForRoster(tees, event)), rosterTeeId(tees, event), 18, policy, players);
}

/** Rules of Handicapping 6.1 by another route: in 1/1130ths of a stroke, index and rating in tenths. */
const by1130 = (index10: number, rating10: number, slope: number, par: number) => (index10 * slope + (rating10 - par * 10) * 113) / 1130;

// The figures, as literals, the way the ruling worked them (decimals above).
const BLUE_206 = 27.8752212389; // 20.6 x 137 / 113 + (74.9 - 72): 28
const BLUE_102 = 15.2663716814; // 10.2 x 137 / 113 + (74.9 - 72): 15
const WHITE_206 = 24.7814159292; // 20.6 x 131 / 113 + (72.9 - 72): 25
const BLUE_206_ON_71 = 28.8752212389; // 20.6 x 137 / 113 + (74.9 - 71): 29, right only on a typed card (R7)

describe("the figures, worked by hand (Rules of Handicapping 6.1)", () => {
  it("A's kept card is par 71 and B's par 72; the literals agree with the 1/1130 route; none is near a half", () => {
    expect(PARS_A.reduce((a, b) => a + b, 0)).toBe(71);
    expect(PARS_B.reduce((a, b) => a + b, 0)).toBe(72);
    expect(by1130(206, 749, 137, 72)).toBeCloseTo(BLUE_206, 9);
    expect(by1130(102, 749, 137, 72)).toBeCloseTo(BLUE_102, 9);
    expect(by1130(206, 729, 131, 72)).toBeCloseTo(WHITE_206, 9);
    expect(by1130(206, 749, 137, 71)).toBeCloseTo(BLUE_206_ON_71, 9);
    // The absolute row, in decimals: 20.6 x 137 / 113 = 24.975221..., + 2.9 = 27.875221...
    expect(Math.abs((20.6 * 137) / 113 + (74.9 - 72) - 27.875221)).toBeLessThan(1e-6);
    // Each Course Handicap at least 0.2 from a half, so the rounding of halves cannot move a row.
    for (const exact of [BLUE_206, BLUE_102, WHITE_206, BLUE_206_ON_71]) expect(Math.abs((exact % 1) - 0.5)).toBeGreaterThan(0.2);
    expect([BLUE_206, BLUE_102, WHITE_206, BLUE_206_ON_71].map(Math.round)).toEqual([28, 15, 25, 29]);
  });

  it("the fixture: the tournament keeps no set, R6's too, R7's does not", () => {
    expect([keepsNoSet(KEEPS_NO_SET), keepsNoSet(NAMES_THE_COURSE_WITH_NO_TEES), keepsNoSet(TYPED_CARD)]).toEqual([true, true, false]);
  });
});

describe("the roster, a tournament that keeps no set: a NAMED set on its own course's card (ruling 23 Dec, R1-R8)", () => {
  // R8: every row in both list orders of B's sets, so the answer is the named set's, never the first in the list.
  for (const order of ORDERS) {
    const tees = setsAtB(order);

    it(`R1 (B lists ${order.join(", ")}): 20.6 names Blue himself: 27.8752, 28 (was 28.875, 29 on the kept par 71)`, () => {
      // 20.6 x 137 / 113 + (74.9 - 72) = 24.97522 + 2.9 = 27.87522 -> 28
      const roster = rosterOf(tees, KEEPS_NO_SET, [golfer({ teeId: "blue" })], "own");
      expect(roster.exact("golfer"), "Blue on B's par 72; 28.875 is Blue on the kept card's par 71").toBeCloseTo(BLUE_206, 9);
      expect(roster.get("golfer")).toBe(28);
    });

    it(`R2 (B lists ${order.join(", ")}): 10.2 names Blue himself: 15.2664, 15 (was 16.266, 16)`, () => {
      // 10.2 x 137 / 113 + (74.9 - 72) = 12.36637 + 2.9 = 15.26637 -> 15
      const roster = rosterOf(tees, KEEPS_NO_SET, [golfer({ id: "dan", handicap: 10.2, teeId: "blue" })], "own");
      expect(roster.exact("dan")).toBeCloseTo(BLUE_102, 9);
      expect(roster.get("dan")).toBe(15);
    });

    for (const policy of ["flight", "own"]) {
      it(`R3 (B lists ${order.join(", ")}, ${policy}): 20.6, no set of his own, his flight names White: 24.7814, 25 (was 25.781, 26)`, () => {
        // 20.6 x 131 / 113 + (72.9 - 72) = 23.88142 + 0.9 = 24.78142 -> 25
        const roster = rosterOf(tees, KEEPS_NO_SET, [golfer({ flightTeeId: "white" })], policy);
        expect(roster.exact("golfer"), "White on B's par 72; 25.781 is White on the kept par 71").toBeCloseTo(WHITE_206, 9);
        expect(roster.get("golfer")).toBe(25);
      });

      it(`R4 (B lists ${order.join(", ")}, ${policy}): 20.6, his flight names Blue: 27.8752, 28 (was 29)`, () => {
        // 20.6 x 137 / 113 + (74.9 - 72) = 27.87522 -> 28
        const roster = rosterOf(tees, KEEPS_NO_SET, [golfer({ flightTeeId: "blue" })], policy);
        expect(roster.exact("golfer")).toBeCloseTo(BLUE_206, 9);
        expect(roster.get("golfer")).toBe(28);
      });
    }

    for (const policy of TEE_POLICY) {
      it(`R5, K13 (B lists ${order.join(", ")}, ${policy}): 20.6 naming no set, his flight none: the index, 21 (never 25, 26, 28, 29)`, () => {
        // No rated set where he is priced: the Handicap Index as it is, 20.6 -> 21. B's first set would be 25 or 28 (26 or 29 on 71).
        const roster = rosterOf(tees, KEEPS_NO_SET, [golfer()], policy);
        expect(roster.exact("golfer"), "the index as it is, never B's first set").toBeCloseTo(20.6, 9);
        expect(roster.get("golfer")).toBe(21);
      });
    }

    it(`R6, control (B lists ${order.join(", ")}): keeps no set and still names course A: 20.6 naming Blue is 28`, () => {
      // No set is at A, so every set comes back on its own card: 27.87522 -> 28. Green before the build and after it.
      const roster = rosterOf(tees, NAMES_THE_COURSE_WITH_NO_TEES, [golfer({ teeId: "blue" })], "own");
      expect(roster.exact("golfer")).toBeCloseTo(BLUE_206, 9);
      expect(roster.get("golfer")).toBe(28);
    });

    it(`R7, control (B lists ${order.join(", ")}): a TYPED card of par 71, no mark: 20.6 on Blue stays 28.8752, 29`, () => {
      // A typed card is the card the round is counted on (H13-3, H13-4): 20.6 x 137 / 113 + (74.9 - 71) = 28.87522 -> 29.
      // The build must not reach it: a put-back that forgot `keepsNoSet` would give 28 here.
      const roster = rosterOf(tees, TYPED_CARD, [golfer({ teeId: "blue" })], "own");
      expect(roster.exact("golfer"), "the typed card prices its own sets").toBeCloseTo(BLUE_206_ON_71, 9);
      expect(roster.get("golfer")).toBe(29);
    });

    it(`R5 beside R1 (B lists ${order.join(", ")}): in one field, the golfer naming Blue is 28 and the others stay on their index`, () => {
      // Blue: 27.87522 -> 28. Dan 10.2, Kit 28.6 and Wes 36.0 name no set: 10, 29, 36, the index as it is.
      const field = [golfer({ teeId: "blue" }), golfer({ id: "dan", handicap: 10.2 }), golfer({ id: "kit", handicap: 28.6 }), golfer({ id: "wes", handicap: 36 })];
      const roster = rosterOf(tees, KEEPS_NO_SET, field, "own");
      expect(roster.exact("golfer")).toBeCloseTo(BLUE_206, 9);
      for (const [id, index] of [["dan", 10.2], ["kit", 28.6], ["wes", 36]] as const) expect(roster.exact(id), `${id} on his index`).toBeCloseTo(index, 9);
      expect(["golfer", "dan", "kit", "wes"].map((id) => roster.get(id))).toEqual([28, 10, 29, 36]);
    });
  }
});

describe("R9, one answer: the roster and the round he can play agree", () => {
  for (const order of ORDERS) {
    const tees = setsAtB(order);
    for (const stageTee of ["blue", null]) {
      it(`B lists ${order.join(", ")}; a round at B ${stageTee ? "on Blue" : "with no tees of its own"}, the golfer naming Blue: the same 27.8752 as the roster`, () => {
        const players = [{ id: "golfer", handicap: 20.6, teeId: "blue", gender: null }];
        const round = roundCourseHandicaps({
          tees, players, field: players, flightTeeOf: new Map(), stage: { courseId: "second", teeId: stageTee }, event: { ...KEEPS_NO_SET, teePolicy: "own" },
        });
        // A round at B is counted on B's par 72: 27.87522 -> 28 (already so before the build).
        expect(round.exact("golfer")).toBeCloseTo(BLUE_206, 9);
        const roster = rosterOf(tees, KEEPS_NO_SET, [golfer({ teeId: "blue" })], "own");
        expect(roster.exact("golfer"), "the roster shows the figure he can actually play off").toBeCloseTo(round.exact("golfer")!, 9);
        expect(roster.get("golfer")).toBe(round.get("golfer"));
      });
    }
  }
});

describe("flights made by handicap ask the same: the roster's figure, whichever course the first round is at (23 Dec)", () => {
  const round = (position: number, courseId: string | null, teeId: string | null = null): DivisionRound =>
    ({ type: "Stroke Play Round", position, holes: 18, courseId, teeId });
  const FIRST: { name: string; rounds: DivisionRound[] }[] = [
    { name: "Round 1 names no course", rounds: [round(0, null), round(1, "second")] },
    { name: "Round 1 is at the course with no tees", rounds: [round(0, "first"), round(1, "second")] },
    { name: "Round 1 is at B, on White", rounds: [round(1, null), round(0, "second", "white")] },
  ];
  const field = [
    { id: "golfer", handicap: 20.6, teeId: "blue", gender: null },
    { id: "dan", handicap: 10.2, teeId: null, gender: null },
    { id: "kit", handicap: 24.0, teeId: null, gender: null },
    { id: "wes", handicap: 20.6, teeId: null, gender: null },
  ];
  const figuresFor = (tees: TeeView[], event: RosterEvent, rounds: DivisionRound[]) =>
    divisionFiguresOf({ tees, rounds, event: { ...event, teePolicy: "own" }, field, flightTeeOf: new Map([["wes", "white"]]) });

  for (const order of ORDERS) {
    for (const c of FIRST) {
      it(`B lists ${order.join(", ")}; ${c.name}: Blue named 27.8752, his flight's White 24.7814, nobody else off any set`, () => {
        const figures = figuresFor(setsAtB(order), KEEPS_NO_SET, c.rounds);
        const on = (id: string) => divisionFigure(figures, field.find((p) => p.id === id)!);
        expect(on("golfer"), "on Blue at Entries, so drawn on Blue: never his bare 20.6, which puts him above Kit").toBeCloseTo(BLUE_206, 9);
        expect(on("wes"), "his flight is on White").toBeCloseTo(WHITE_206, 9);
        expect(on("dan"), "the index as it is").toBeCloseTo(10.2, 9);
        expect(on("kit"), "the index as it is").toBeCloseTo(24, 9);
      });
    }

    it(`CONTROL (B lists ${order.join(", ")}): a tournament that does keep a set is made off the first round's tees, Dan on White`, () => {
      const tees = setsAtB(order);
      const keeps: RosterEvent = { courseId: null, customPars: "", customStrokeIndex: "", defaultTeeId: "white", defaultTeeKept: true };
      const figures = figuresFor(tees, keeps, [round(0, "second", "white")]);
      // 10.2 x 131 / 113 + (72.9 - 72) = 11.82478 + 0.9 = 12.72478.
      expect(divisionFigure(figures, field[1])).toBeCloseTo(by1130(102, 729, 131, 72), 9);
      expect(by1130(102, 729, 131, 72)).toBeCloseTo(12.7247787611, 9);
    });
  }
});

import { describe, it, expect } from "vitest";
import * as launchCheck from "../launch-check";
import * as phaseGate from "../phase-gate";
import * as machine from "../tournament-status";
import { missingCardsRefusal } from "../round-card-status";
import { eventNext } from "../event-next";
import { nextLineOf } from "../needs-you-now";
import type { TeeLike } from "../venue";
import { cellOf, TODAY as CELL_TODAY, day as cellDay } from "./event-next-fixtures";
import { completed, facts, launched, round } from "./tournament-facts-fixtures";

/**
 * HARD CASES, WRITTEN BEFORE THE BUILD: PUBLISHING ASKS A ROUND NAMING NO COURSE FOR ITS COURSE (the Golf Product Lead's ruling of
 * 23 Dec 2026, "publish asks course", with its "Confirmed after the design" section, which wins where the two differ; the Principal
 * Engineer's design of the same day, sections 1 and 8). The pure half: who owes a course, the words, the order at the gate, and what the
 * machine says with it. The real rows are `src/lib/__tests__/publish-asks-a-rounds-course.audit.test.ts`; the screens are
 * `e2e/publish-asks-a-rounds-course.spec.ts`.
 *
 * WHO OWES A COURSE (ruling 1, all six at once): the tournament keeps no set; neither it nor the round names a course; the players do not
 * choose theirs; the round uses a handicap; it has not started and is not shut; and the tournament has at least one course, EVERY one of
 * them rated. The design adds the seventh: a completed tournament never owes one (PC16). A round the card refusal already names is never
 * named a second time (PC19).
 *
 * WRITTEN BEFORE THE PIECES EXIST. `courseOwedFact`, `courseRefusal`, `courseOwedLine`, `courseStepWords` and `courseWayOut` are reached
 * through `piece`, which gives each its built type once it is exported (so these calls are type-checked against the build) and says
 * "not built yet" until then. `LaunchFacts.courseOwed` and `TournamentFacts.courseOwed` are handed in by spreading, so the file
 * compiles on a base that lacks them. Rows marked CONTROL hold today as well as after the build.
 *
 * The courses are the ruling's, invented: zz Ardmore, White 70.1 / 125 par 71; zz Second Links, White 72.9 / 131 at position 0 and Blue
 * 74.9 / 137 at position 1, par 72.
 */

interface CourseOwed {
  rounds: readonly { id: string; label: string }[];
}
type TeesRound = launchCheck.TeesRound;
interface CourseOwedInput {
  keepsNoSet: boolean;
  eventCourseId: string | null;
  open: boolean;
  finished: boolean;
  venues: readonly string[];
  sets: readonly TeeLike[];
  rounds: readonly TeesRound[];
  cardOwed: ReadonlySet<string>;
}
interface WayOut {
  says: string;
  href: string;
}

/** A piece the design names: its built type once the module exports it, the design's until then. */
type Piece<M, K extends string, Designed> = M extends Record<K, infer F> ? F : Designed;
function piece<F>(mod: object, name: string): F {
  const found = (mod as Record<string, unknown>)[name];
  if (typeof found !== "function") throw new Error(`${name} is not built yet: this row was written before the build (design 1.1-1.2)`);
  return found as F;
}

const courseOwedFact = (input: CourseOwedInput): CourseOwed | null =>
  piece<Piece<typeof launchCheck, "courseOwedFact", (i: CourseOwedInput) => CourseOwed | null>>(launchCheck, "courseOwedFact")(input);
const courseRefusal = (owed: CourseOwed | null): string | null =>
  piece<Piece<typeof phaseGate, "courseRefusal", (o: CourseOwed | null) => string | null>>(phaseGate, "courseRefusal")(owed);
const courseOwedLine = (label: string): string => piece<Piece<typeof phaseGate, "courseOwedLine", (l: string) => string>>(phaseGate, "courseOwedLine")(label);
const courseStepWords = (owed: CourseOwed): string =>
  piece<Piece<typeof phaseGate, "courseStepWords", (o: CourseOwed) => string>>(phaseGate, "courseStepWords")(owed);
const courseWayOut = (owed: CourseOwed): WayOut => piece<Piece<typeof machine, "courseWayOut", (o: CourseOwed) => WayOut>>(machine, "courseWayOut")(owed);

const set = (id: string, courseId: string, position: number, courseRating: number, slopeRating: number, par: number, name: string): TeeLike => ({
  id,
  courseId,
  name,
  gender: "any",
  courseRating,
  slopeRating,
  par,
  position,
});
const ARDMORE_WHITE = set("ard-white", "ardmore", 0, 70.1, 125, 71, "White");
const SECOND_WHITE = set("sl-white", "second", 0, 72.9, 131, 72, "White");
const SECOND_BLUE = set("sl-blue", "second", 1, 74.9, 137, 72, "Blue");
const EVERY_SET = [ARDMORE_WHITE, SECOND_WHITE, SECOND_BLUE];

const r = (n: number, over: Partial<TeesRound> = {}): TeesRound => ({
  id: `r${n}`,
  label: `Round ${n}`,
  format: "Stroke Play",
  scoringBasis: "net",
  netGame: false,
  courseId: null,
  teeId: null,
  settled: false,
  ...over,
});
const [r1, r2, r3] = [r(1), r(2), r(3)];

/** Fixture PC as the fact reads it: keeps no set, no course of its own, both courses rated, Round 1 naming none. */
const PC: CourseOwedInput = {
  keepsNoSet: true,
  eventCourseId: null,
  open: false,
  finished: false,
  venues: ["ardmore", "second"],
  sets: EVERY_SET,
  rounds: [r1],
  cardOwed: new Set(),
};
const owedOf = (over: Partial<CourseOwedInput> = {}) => courseOwedFact({ ...PC, ...over });
const named = (...rounds: { id: string; label: string }[]): CourseOwed => ({ rounds: rounds.map(({ id, label }) => ({ id, label })) });

/** The ruling's words, section 2, exact. Straight apostrophes in the gate and the line; the typographic one in the way out. */
const ONE = (label: string) => `${label} has no course, so its players would get strokes off the Handicap Index as it is. Choose its course on Rounds & formats before publishing.`;
const MANY = (labels: string) =>
  `${labels} have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.`;
const TEES_FOR = (label: string) => `Choose the tees for ${label} first. Handicaps are worked from the tees played.`;

describe("who owes a course: the six conditions, one at a time (ruling 1)", () => {
  it("PC1: the PC fixture, Round 1 naming no course, is owed its course", () => {
    expect(owedOf()).toEqual(named(r1));
  });

  it("PC7: with ONE course left on a tournament that keeps no set it is asked too: the app never names the course itself", () => {
    expect(owedOf({ venues: ["second"], sets: [SECOND_WHITE, SECOND_BLUE] })).toEqual(named(r1));
    expect(owedOf({ venues: ["ardmore"], sets: [ARDMORE_WHITE] }), "one course with one set").toEqual(named(r1));
  });

  it("PC6 CONTROL: an ordinary tournament, no mark: never asked", () => {
    expect(owedOf({ keepsNoSet: false })).toBeNull();
    expect(owedOf({ keepsNoSet: false, venues: ["ardmore"], sets: [ARDMORE_WHITE] })).toBeNull();
  });

  it("PC25 CONTROL (F4): no mark, two courses, a typed card, Round 1 naming none: not this rule's job", () => {
    expect(owedOf({ keepsNoSet: false, eventCourseId: null })).toBeNull();
  });

  it("PC26 CONTROL: the tournament names a course of its own (zz Ardmore): not asked", () => {
    expect(owedOf({ eventCourseId: "ardmore" })).toBeNull();
  });

  it("a round that names a course is not asked; the one beside it that names none is", () => {
    expect(owedOf({ rounds: [r(1, { courseId: "second" })] })).toBeNull();
    expect(owedOf({ rounds: [r(1, { courseId: "second" }), r2] })).toEqual(named(r2));
  });

  it("PC14 CONTROL: players choose their course: never asked", () => {
    expect(owedOf({ open: true })).toBeNull();
  });

  it("PC9: a gross round with no net side game uses no handicap; a net skins pot on it does", () => {
    expect(owedOf({ rounds: [r(1, { scoringBasis: "gross" })] })).toBeNull();
    expect(owedOf({ rounds: [r(1, { scoringBasis: "gross", netGame: true })] })).toEqual(named(r1));
    for (const scoringBasis of ["net", "both", "stableford"]) expect(owedOf({ rounds: [r(1, { scoringBasis })] }), scoringBasis).toEqual(named(r1));
    expect(owedOf({ rounds: [r(1, { format: "Stableford" })] })).toEqual(named(r1));
    // A committee's own format is scored by hand: no handicap is used by the app.
    expect(owedOf({ rounds: [r(1, { format: "Other (scored by hand)" })] })).toBeNull();
  });

  it("PC10: a round with a card in, or shut, is never named; the round still to start is", () => {
    const started = r(1, { settled: true });
    const shut = r(3, { settled: true });
    expect(owedOf({ rounds: [started, r2, shut] })).toEqual(named(r2));
    expect(owedOf({ rounds: [started] })).toBeNull();
  });

  it("PC5 CONTROL: a course of the tournament still has no tees (or none rated): not asked", () => {
    expect(owedOf({ sets: [SECOND_WHITE, SECOND_BLUE] }), "zz Ardmore has no tees").toBeNull();
    expect(owedOf({ sets: [{ ...ARDMORE_WHITE, courseRating: 0, slopeRating: 0 }, SECOND_WHITE, SECOND_BLUE] }), "zz Ardmore's only set unrated").toBeNull();
    expect(owedOf({ sets: [{ ...ARDMORE_WHITE, courseRating: 0 }, SECOND_WHITE, SECOND_BLUE] }), "a Slope with no Course Rating is no rated set").toBeNull();
    // One rated set is enough at a course that also has an unrated one.
    expect(owedOf({ sets: [{ ...ARDMORE_WHITE, id: "ard-red", slopeRating: 0 }, ARDMORE_WHITE, SECOND_WHITE] })).toEqual(named(r1));
  });

  it("PC8 CONTROL: no course on the tournament at all: nothing to choose, not asked", () => {
    expect(owedOf({ venues: [], sets: [] })).toBeNull();
  });

  it("PC16 CONTROL: a completed tournament is asked nothing, even of a round never played and never shut", () => {
    expect(owedOf({ finished: true, rounds: [r(1, { settled: true }), r2] })).toBeNull();
  });

  it("PC19: a round the card refusal already names is not named again; its neighbour still is", () => {
    expect(owedOf({ cardOwed: new Set(["r1"]) })).toBeNull();
    expect(owedOf({ rounds: [r1, r2], cardOwed: new Set(["r1"]) })).toEqual(named(r2));
  });

  it("the rounds come back in play order, as they were handed", () => {
    expect(owedOf({ rounds: [r1, r2, r3] })).toEqual(named(r1, r2, r3));
  });
});

describe("the words (ruling 2, exact)", () => {
  it("PC1 / PC11: one, two, three, and more than three rounds", () => {
    expect(courseRefusal(named(r2))).toBe(
      "Round 2 has no course, so its players would get strokes off the Handicap Index as it is. Choose its course on Rounds & formats before publishing.",
    );
    expect(courseRefusal(named(r2, r3))).toBe(
      "Round 2 and Round 3 have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.",
    );
    expect(courseRefusal(named(r1, r2, r3))).toBe(MANY("Round 1, Round 2 and Round 3"));
    const fiveFrom = (first: number) => named(...[0, 1, 2, 3, 4].map((i) => r(first + i)));
    expect(courseRefusal(fiveFrom(2))).toBe(
      "Round 2 and 4 more have no course, so their players would get strokes off the Handicap Index as it is. Choose each one's course on Rounds & formats before publishing.",
    );
    expect(courseRefusal(fiveFrom(1))).toBe(MANY("Round 1 and 4 more"));
    expect(courseRefusal(named(...[1, 2, 3, 4].map((n) => r(n))))).toBe(MANY("Round 1 and 3 more"));
  });

  it("PC13: a league names each week by its own label", () => {
    const weeks = named({ id: "w3", label: "Week 3" }, { id: "w4", label: "Week 4" });
    expect(courseRefusal(weeks)).toBe(MANY("Week 3 and Week 4"));
    expect(courseStepWords(weeks)).toBe("Week 3 and Week 4 have no course chosen.");
    expect(courseWayOut(weeks)).toEqual({ says: "Choose Week 3’s course on Rounds & formats", href: "/stages?round=w3" });
  });

  it("nothing owed says nothing", () => {
    expect(courseRefusal(null)).toBeNull();
    expect(courseRefusal({ rounds: [] })).toBeNull();
  });

  it("a round with no label reads 'A round' (the design's word, as the step bar says it today)", () => {
    expect(courseRefusal(named({ id: "x", label: "" }))).toBe(ONE("A round"));
  });

  it("the round's own line, under Course", () => {
    expect(courseOwedLine("Round 2")).toBe("No course chosen, so Round 2's players get strokes off the Handicap Index as it is.");
    expect(courseOwedLine("Week 3")).toBe("No course chosen, so Week 3's players get strokes off the Handicap Index as it is.");
  });

  it("PC11: the step bar's three forms", () => {
    expect(courseStepWords(named(r2))).toBe("Round 2 has no course chosen.");
    expect(courseStepWords(named(r2, r3))).toBe("Round 2 and Round 3 have no course chosen.");
    expect(courseStepWords(named(...[2, 3, 4, 5, 6].map((n) => r(n))))).toBe("Round 2 and 4 more have no course chosen.");
  });

  it("the way out opens the first round named; with no label, 'the round’s'", () => {
    expect(courseWayOut(named(r2, r3))).toEqual({ says: "Choose Round 2’s course on Rounds & formats", href: "/stages?round=r2" });
    expect(courseWayOut(named({ id: "x", label: "" })).says).toBe("Choose the round’s course on Rounds & formats");
  });

  it("PC22: no word of it says 'closed'", () => {
    const all = [
      courseRefusal(named(r1)),
      courseRefusal(named(r1, r2)),
      courseRefusal(named(...[1, 2, 3, 4, 5].map((n) => r(n)))),
      courseOwedLine("Round 1"),
      courseStepWords(named(r1)),
      courseWayOut(named(r1)).says,
      "A round has no course chosen",
    ];
    for (const words of all) expect(words, String(words)).not.toMatch(/closed/i);
  });

  it("CONTROL: the tees sentence PC4 hands on to is today's, unchanged", () => {
    expect(phaseGate.teesRefusal({ rounds: [{ id: "r1", label: "Round 1" }], on: "round" })).toBe(TEES_FOR("Round 1"));
  });
});

describe("the order at the gate: every refusal there is today, the card's included, then the course, then the tees", () => {
  const READY: phaseGate.LaunchFacts = {
    playingRounds: 1,
    confirmed: 4,
    dated: true,
    missingCards: [],
    unscorable: [],
    noSides: false,
    cupTeams: null,
    undrawn: [],
    flightsMade: false,
    teesOwed: null,
    courseOwed: null,
  };
  /** `LaunchFacts.courseOwed` is REQUIRED once built; spread in, so this compiles before it is. */
  const gate = (over: Partial<phaseGate.LaunchFacts>, courseOwed: CourseOwed | null) => {
    const launchFacts = { ...READY, ...over, courseOwed };
    return phaseGate.launchRefusal(launchFacts);
  };

  it("CONTROL: the fixture is ready to publish with nothing owed", () => {
    expect(gate({}, null)).toBeNull();
  });

  it("PC1: a round owed its course is refused in the one sentence", () => {
    expect(gate({}, named(r1))).toBe(ONE("Round 1"));
  });

  it("PC19: the card refusal comes first, and alone", () => {
    const card = [{ stageId: "r1", label: "Round 1", course: "", unchosen: true }] as unknown as phaseGate.LaunchFacts["missingCards"];
    const sentence = "Round 1 has no course, and the tournament has more than one. Choose its course on Rounds & formats before publishing.";
    expect(missingCardsRefusal(card), "CONTROL: today's card sentence").toBe(sentence);
    expect(gate({ missingCards: card }, named(r2))).toBe(sentence);
  });

  it("PC21: nobody entered is said first (an earlier refusal keeps its words)", () => {
    expect(gate({ confirmed: 0 }, named(r1))).toMatch(/^Nobody is entered yet/);
  });

  it("PC23: the course before the tees; once the course is chosen, the tees", () => {
    const tees = { rounds: [{ id: "r1", label: "Round 1" }], on: "round" as const };
    expect(gate({ teesOwed: tees }, named(r2))).toBe(ONE("Round 2"));
    expect(gate({ teesOwed: tees }, null)).toBe(TEES_FOR("Round 1"));
  });
});

describe("one answer, through the machine (ruling 2, 'One answer'; design 1.3)", () => {
  type Facts = machine.TournamentFacts;
  /** `TournamentFacts.courseOwed` is handed in by spreading, so this compiles before it is a field. */
  const withCourse = (f: Facts, courseOwed: CourseOwed | null): Facts => ({ ...f, ...{ courseOwed } }) as Facts;
  const stepOf = (st: machine.TournamentStatus, key: string) => st.setup.steps.find((s) => s.key === key);

  it("PC2: refused in the sentence; Rounds & formats holds and is the Now; Event details is not held; the way out opens the round", () => {
    const ready = facts();
    expect(machine.tournamentStatus(ready).refusals.launch, "CONTROL: the fixture publishes").toBeNull();
    const st = machine.tournamentStatus(withCourse(ready, named(r1)));
    expect(st.refusals.launch).toBe(ONE("Round 1"));
    expect(st.nextAction).toMatchObject({
      kind: "launch",
      enabled: false,
      disabledBecause: ONE("Round 1"),
      wayOut: { says: "Choose Round 1’s course on Rounds & formats", href: "/stages?round=r1" },
    });
    expect(stepOf(st, "stages")).toMatchObject({ done: false, holds: true, optional: false, missing: "Round 1 has no course chosen." });
    expect(stepOf(st, "event")).toMatchObject({ holds: false });
    expect(st.setup.current?.key, "the Now").toBe("stages");
  });

  it("PC11: two rounds and five rounds, on the step bar", () => {
    const two = facts({ rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })] });
    expect(stepOf(machine.tournamentStatus(withCourse(two, named(r1, r2))), "stages")?.missing).toBe("Round 1 and Round 2 have no course chosen.");
    const five = facts({ rounds: [0, 1, 2, 3, 4].map((i) => round({ id: `r${i + 1}`, position: i })) });
    const st = machine.tournamentStatus(withCourse(five, named(...[1, 2, 3, 4, 5].map((n) => r(n)))));
    expect(st.refusals.launch).toBe(MANY("Round 1 and 4 more"));
    expect(stepOf(st, "stages")?.missing).toBe("Round 1 and 4 more have no course chosen.");
  });

  it("PC21 CONTROL: nobody entered: the Now is Entries, and Rounds & formats is not held for the course", () => {
    const st = machine.tournamentStatus(withCourse(facts({ confirmed: 0 }), named(r1)));
    expect(st.refusals.launch).toMatch(/^Nobody is entered yet/);
    expect(st.nextAction?.wayOut?.href).toBe("/registration");
    expect(st.setup.current?.key).toBe("registration");
    expect(stepOf(st, "stages")).toMatchObject({ holds: false });
    expect(stepOf(st, "stages")?.missing ?? "").not.toContain("no course chosen");
  });

  it("PC15 CONTROL: published, a round owed its course holds nothing and refuses nothing", () => {
    const live = (courseOwed: CourseOwed | null) => machine.tournamentStatus(withCourse(launched(facts({ rounds: [round({ id: "r1", position: 0, hasResult: true }), round({ id: "r2", position: 1 })] })), courseOwed));
    const st = live(named(r2));
    expect(st.step).toBe("live");
    expect(st.refusals.play).toBeNull();
    expect(st.setup.steps.some((s) => s.holds), "a stop held under a lock").toBe(false);
    expect(JSON.stringify(st.setup.steps)).not.toContain("no course chosen");
    expect(st.nextAction).toEqual(live(null).nextAction);
  });

  it("PC16 CONTROL: a completed tournament says nothing of it anywhere", () => {
    const st = machine.tournamentStatus(withCourse(completed(facts()), named(r1)));
    const said = JSON.stringify(st);
    expect(said).not.toContain("no course");
    expect(said).not.toContain("Handicap Index as it is");
  });

  it("PC2, What's next: another tournament's line says the sentence and its button is the way out, opening that round", () => {
    const cell = cellOf("stroke", "ready", (f) => withCourse(f, named({ id: "r1", label: "Round 1" })));
    expect(cell, "the ready cell exists for a stroke medal").not.toBeNull();
    const next = eventNext({ status: cell!.status, facts: cell!.next, today: CELL_TODAY, day: cellDay });
    const line = nextLineOf({ eventId: "e-zz-pc", name: "zz-pc Autumn Medal", next: next!, due: CELL_TODAY });
    expect(line?.text).toContain(ONE("Round 1"));
    expect([line?.action, line?.href]).toEqual(["Choose Round 1’s course on Rounds & formats", "/stages?round=r1"]);
  });
});

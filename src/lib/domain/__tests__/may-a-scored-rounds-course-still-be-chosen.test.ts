import { describe, expect, it } from "vitest";
import { courseStanding, scoredBeforeItsCourse, scoredWithNoCourse, type CourseStanding, type CourseStandingFacts } from "../round-without-a-course";

/**
 * MAY THE COURSE OF A SCORED ROUND STILL BE CHOSEN? Every state it can be in, against answers written by hand (19 Dec 2026).
 *
 * Two mistakes are each easy to make while curing the other: a round OFFERED FOR EVER, because its strokes are kept and still say "no
 * par" after somebody chose, and a round NEVER OFFERED AGAIN, because the app wrote a course on it or one late player was priced there.
 */
const AT = ["none", "not-chosen", "course", "typed-card"] as const;
const RECORD = [null, "without", "chosen"] as const;
/** The par each figure was worked from: 0 is none, null a figure from before it was kept. No figures is a round where the committee set them all. */
const PARS: readonly (readonly (number | null)[])[] = [[], [71, 71], [null, null], [null, 71], [0, 0], [0, 71], [0, null]];

/** A scored round that reads a course, by hand: one answer for each of PARS, in its order. */
const READS_A_COURSE: Record<"nothing" | "without" | "chosen", { rated: CourseStanding[]; unrated: CourseStanding[] }> = {
  nothing: {
    rated: ["priced", "priced", "priced", "priced", "offered", "offered", "offered"],
    unrated: ["priced", "priced", "priced", "priced", "priced", "priced", "priced"],
  },
  without: {
    rated: ["offered", "offered", "offered", "offered", "offered", "offered", "offered"],
    unrated: ["offered", "offered", "offered", "offered", "offered", "offered", "offered"],
  },
  chosen: {
    rated: ["finished", "finished", "finished", "finished", "finished", "finished", "finished"],
    unrated: ["finished", "finished", "finished", "finished", "finished", "finished", "finished"],
  },
};

const every: { facts: CourseStandingFacts; parsAt: number }[] = AT.flatMap((at) =>
  [true, false].flatMap((scored) =>
    RECORD.flatMap((record) => PARS.flatMap((pars, parsAt) => [true, false].map((rated) => ({ facts: { at, scored, record, pars, rated }, parsAt })))),
  ),
);

function byHand({ facts, parsAt }: (typeof every)[number]): CourseStanding {
  if (!facts.scored) return "unscored";
  switch (facts.at) {
    case "none":
    case "not-chosen":
      return "offered";
    case "typed-card":
      // Scored with none and the card typed afterwards: still asked where it was played (golf ruling, 20 Dec 2026).
      return facts.record === "without" ? "offered" : "own-card";
    case "course":
      return READS_A_COURSE[facts.record ?? "nothing"][facts.rated ? "rated" : "unrated"][parsAt];
  }
}
const wrong = (cells: typeof every, want: (cell: (typeof every)[number]) => CourseStanding) =>
  cells.filter((c) => courseStanding(c.facts) !== want(c)).map((c) => `${JSON.stringify(c.facts)} is ${courseStanding(c.facts)}, not ${want(c)}`);

describe("a scored round's course", () => {
  it("has the answer written here in every state", () => {
    expect(every).toHaveLength(4 * 2 * 3 * 7 * 2);
    expect(wrong(every, byHand)).toEqual([]);
  });

  it("is never offered for ever: the press that chooses one finishes it, whatever its strokes still say", () => {
    const offered = every.filter((c) => courseStanding(c.facts) === "offered");
    expect(offered.length).toBeGreaterThan(0);
    const pressed = offered.map((c) => ({ ...c, facts: { ...c.facts, at: "course" as const, record: "chosen" as const } }));
    expect(wrong(pressed, () => "finished")).toEqual([]);
  });

  it("is never lost: a course the app puts on a round scored with none, and written down, leaves it offered", () => {
    const bare = every.filter((c) => c.facts.scored && (c.facts.at === "none" || c.facts.at === "not-chosen"));
    const given = bare.map((c) => ({ ...c, facts: { ...c.facts, at: "course" as const, record: "without" as const } }));
    expect(wrong(given, () => "offered")).toEqual([]);
  });

  it("nor by a late player: his figure, worked at the course it reads, changes no answer of offered", () => {
    const offered = every.filter((c) => courseStanding(c.facts) === "offered");
    const later = offered.map((c) => ({ ...c, facts: { ...c.facts, pars: [...c.facts.pars, 71] } }));
    expect(wrong(later, () => "offered")).toEqual([]);
  });
});

it("a gross round has no handicap strokes to be wrong, so it is not said of one", () => {
  expect([scoredBeforeItsCourse("Round 2", false), scoredBeforeItsCourse("Round 2", true)]).toEqual([
    "Round 2 was scored before its course and tees were known, so its handicap strokes may be wrong. Choose the course it was played on.",
    "Round 2 was scored before its course and tees were known. Choose the course it was played on.",
  ]);
  expect([scoredWithNoCourse("Round 2", false), scoredWithNoCourse("Round 2", true)]).toEqual([
    "Round 2 was scored with no course chosen, so its handicap strokes may be wrong. Choose the course it was played on.",
    "Round 2 was scored with no course chosen. Choose the course it was played on.",
  ]);
});

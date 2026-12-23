import { describe, expect, it, vi } from "vitest";
import { flightHasOneSet } from "@/lib/domain/course-after-scores-words";

vi.mock("@/lib/db", () => ({ prisma: {} }));
const { readingOf } = await import("@/lib/services/tournament-read");
const { flightTeeRefusal } = await import("@/lib/services/course-after-scores");
const { keepsNoSet, teesForRound } = await import("@/lib/services/handicaps");
type TournamentRead = import("@/lib/services/tournament-read").TournamentRead;
type StoredCard = import("@/lib/services/tournament-read").StoredCard;
type TeeWithCard = import("@/lib/services/handicaps").TeeWithCard;
type Round = TournamentRead["rounds"][number];

/**
 * WHERE A ROUND'S TEES ARE, IN A TOURNAMENT THAT KEEPS NO SET (the Principal Engineer's F2 on #1892's join, 23 Dec 2026; the
 * keeps-no-set ruling D19-29-FOR-21 of 22 Dec). It was played at a course with no tees, and that course was then taken off it
 * ("Keep those results") or another ticked beside it. A round that names no course is then played where nothing is rated: the
 * Rules of Handicapping 6.1 work a Course Handicap from the Course Rating, Slope and par of the tees the player PLAYS, and there
 * are none, so the Handicap Index is used as it is. `teesForRound` prices it so (no set). `readingOf` is the course doors' twin of
 * the same question, and it must answer no course too: answering the only other course that has sets fed refusal words about tees
 * the round never read (`flightTeeRefusal`, `usesIt`, `sameReading`, `canStay` in course-after-scores.ts).
 *
 * What is at stake, worked by hand: a 20.6 Index on zz second links' Blue (74.9 / 137, par 72) is 20.6 x 137 / 113 + (74.9 - 72)
 * = 27.88, so 28; on the Index he plays off 21. A course door that thinks the round is on Blue is asking about the wrong figure.
 *
 * Written from the ruling and the review, not from the code. On 8bb08ab1e (before the correction) every "reads no course" row is
 * red: `teesAt` came back "second", and the flight's move was refused.
 */
const PARS = [4, 5, 3, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4];
const INDEX = [7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14];
const whole = (id: string): StoredCard => ({ id, name: `zz ${id} links`, pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(INDEX) });
/** "home" has a card and no tees (where day one was played); "second" has a card and two sets, Blue and White. */
const CARDS = new Map([whole("home"), whole("second")].map((c) => [c.id, c] as const));
const SETS = [
  { id: "blue", courseId: "second" },
  { id: "white", courseId: "second" },
];

const round = (n: number, more: Partial<Round> = {}): Round => ({
  id: `r${n}`, name: `Round ${n}`, listed: `Round ${n}`, knockout: false, closed: false, playing: true, courseId: null, teeId: null, scored: false, scoredOffItsCard: false, readsACard: true, matches: [], ...more,
});
/** Both ways the tournament can stand with no course of its own: its home taken off (one course left), or two ticked and none named. */
const SAID: Record<string, TournamentRead["said"]> = {
  "home taken off": { courseId: null, course: "", customPars: "", customStrokeIndex: "", venues: ["second"] },
  "two ticked, none named": { courseId: null, course: "", customPars: "", customStrokeIndex: "", venues: ["home", "second"] },
};
const tournament = (said: TournamentRead["said"], more: Partial<TournamentRead> = {}): TournamentRead => ({
  id: "t1", name: "zz Winter Medal", organizationId: "club", createdAt: new Date(Date.UTC(2031, 0, 10)), published: true, completed: false, archived: false,
  casual: false, open: false, said, defaultTeeId: null, defaultTeeKept: true, rounds: [round(1), round(2)], cards: CARDS, sets: SETS, ...more,
});
const teesAt = (t: TournamentRead, r: Round) => readingOf(t, r, t.said).teesAt;

describe("a tournament that keeps no set: a round naming no course reads no course's tees", () => {
  for (const [how, said] of Object.entries(SAID)) {
    it(`${how}: no course, whatever set was chosen at the other, as the pricer says`, () => {
      const t = tournament(said);
      expect(keepsNoSet(t), "the fixture is the state it claims").toBe(true);
      expect(teesAt(t, round(1))).toBeNull();
      expect(teesAt(t, round(2, { teeId: "blue" })), "a set chosen at the other course does not put the round there").toBeNull();

      // The pricer, asked the same round by its own route: no set at all.
      const tee = (id: string, name: string, courseRating: number, slopeRating: number, position: number): TeeWithCard => ({
        id, courseId: "second", name, courseRating, slopeRating, par: 72, position, pars: JSON.stringify(PARS), course: { pars: JSON.stringify(PARS), strokeIndex: JSON.stringify(INDEX) },
      });
      const tees = [tee("blue", "Blue", 74.9, 137, 0), tee("white", "White", 71.2, 128, 1)];
      const event = { courseId: null, customPars: "", customStrokeIndex: "", defaultTeeId: null, defaultTeeKept: true };
      expect(teesForRound(tees, { stage: { courseId: null, teeId: "blue" }, event }, ["blue", null])).toEqual([]);
    });
  }

  it("CONTROLS: a tournament that keeps its set, a round naming the course, a tournament naming it, still read the course's tees", () => {
    const said = SAID["home taken off"];
    expect(teesAt(tournament(said, { defaultTeeKept: false }), round(1)), "keeps its set: the only course with sets").toBe("second");
    expect(teesAt(tournament(said, { defaultTeeKept: undefined }), round(1)), "not told: reads as it did").toBe("second");
    expect(teesAt(tournament(said, { defaultTeeId: "blue" }), round(1)), "a set is the tournament's: keeps one").toBe("second");
    expect(teesAt(tournament(said), round(3, { courseId: "second" })), "the round names the course").toBe("second");
    expect(teesAt(tournament({ ...said, courseId: "second" }), round(1)), "the tournament names the course").toBe("second");
  });
});

describe("a flight's set moved to a third course, in a tournament that keeps no set (flightTeeRefusal)", () => {
  const has = { name: "Blue", courseId: "second", course: "zz second links" };
  const asked = { name: "Yellow", courseId: "third", course: "zz third links" };
  const refused = flightHasOneSet("zz Flight A", { set: "Blue", course: "zz second links" }, { set: "Yellow", course: "zz third links" }, []);

  it("no round is played at the flight's course, so the move takes it off nothing: not refused", () => {
    for (const said of Object.values(SAID)) {
      expect(flightTeeRefusal(tournament(said), "zz Flight A", has, asked)).toBeNull();
    }
  });

  it("CONTROLS: refused where a round is played at the flight's course, by naming it or by the tournament keeping its set", () => {
    const said = SAID["home taken off"];
    expect(flightTeeRefusal(tournament(said, { rounds: [round(1), round(2, { courseId: "second" })] }), "zz Flight A", has, asked)).toBe(refused);
    expect(flightTeeRefusal(tournament(said, { defaultTeeKept: false }), "zz Flight A", has, asked)).toBe(refused);
  });
});

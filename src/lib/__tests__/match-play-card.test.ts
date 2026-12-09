import { describe, it, expect } from "vitest";
import { resolveCourse } from "@/lib/courses";
import { matchHolesOffTheLow, matchStrokesPerHole } from "@/lib/domain/team";
import { resolveMatch } from "@/lib/domain/match";
import {
  cardForMatch,
  countbackCardsFor,
  courseForMatch,
  matchCardsFor,
  matchCountbackIndex,
  matchPlayCard,
  roundCard,
  type EventCourseFields,
  type StoredCourse,
} from "@/lib/services/course-resolution";

/**
 * A MOVED MATCH IS PLAYED ON THE CARD OF THE COURSE IT MOVED TO (row 6a, 9 Dec 2026).
 *
 * The stroke index is allocated per course (Rules of Handicapping, Appendix E),
 * so a match moved from the home course to the away course receives its strokes
 * on the away card's hardest holes. `matchPlayCard` is the one answer to "which
 * card"; the countback reads it, and the four readers that deal strokes move onto
 * it in row 6b.
 *
 * The expectations are worked by hand, by a route the code does not take: the
 * holes a player receiving N strokes is dealt on are the holes whose printed
 * index is AT MOST N, read off the card by value and written out below as hole
 * numbers. Nothing here sorts or allocates to find them.
 */

/** The home course (the round's venue) and the away course (the match's), as the design prints them. */
const HOME_SI = [7, 15, 3, 11, 1, 17, 9, 13, 5, 8, 16, 4, 12, 2, 18, 10, 14, 6];
const AWAY_SI = [12, 2, 16, 6, 10, 4, 18, 8, 14, 1, 11, 5, 15, 9, 3, 13, 7, 17];
/** The tournament's own card: neither of the two, so a fall to it is visible. */
const EVENT_SI = Array.from({ length: 18 }, (_, i) => i + 1);

const stored = (id: string, si: number[]): StoredCourse => ({
  id,
  name: id,
  city: "",
  pars: JSON.stringify(new Array(si.length).fill(4)),
  yards: "",
  strokeIndex: JSON.stringify(si),
});

const HOME = stored("zz-home", HOME_SI);
const AWAY = stored("zz-away", AWAY_SI);
/** A course row whose card will not parse: the walk must fall through it, never stop on it. */
const BROKEN: StoredCourse = { ...stored("zz-broken", HOME_SI), strokeIndex: "not a card" };

const EVENT: EventCourseFields = {
  course: "zz-event",
  city: "",
  customPars: JSON.stringify(new Array(18).fill(4)),
  customYards: "",
  customStrokeIndex: JSON.stringify(EVENT_SI),
};
/** A tournament naming no card at all: the preset by name answers, as it does for a round. */
const NO_CARD: EventCourseFields = { course: "zz-nowhere", city: "", customPars: "", customYards: "", customStrokeIndex: "" };

const ROUND = { holes: 18, nine: "full" };

/** Hole numbers (1-based) whose index on `si` is at most `n`, read by value. */
const holesAtMost = (si: number[], n: number) => si.flatMap((v, i) => (v <= n ? [i + 1] : []));
/** Hole numbers (1-based) a stroke row gives a stroke on. */
const strokeHoles = (row: ("A" | "B" | "H" | null)[] | number[]) => row.flatMap((v, i) => (v ? [i + 1] : []));

describe("the hand-worked case: a foursomes receiving 11 on the away course", () => {
  /*
   * Blue at the away course 70.1 / 120 / par 72; foursomes, 50% of the
   * combined Course Handicaps, rounded once (worked in the PR body):
   * low side 7.6 + 12.4 -> 8.7195 -> 9; high side 18.5 + 23.3 -> 20.2947 -> 20.
   * The high side receives 20 - 9 = 11.
   */
  const LOW = 9;
  const HIGH = 20;
  const RIGHT_HOLES = [2, 4, 5, 6, 8, 10, 11, 12, 14, 15, 17];
  const HOME_HOLES = [1, 3, 4, 5, 7, 9, 10, 12, 14, 16, 18];

  /** Gross, one ball a side. The low side makes 4 on every hole. */
  const LOW_GROSS = new Array(18).fill(4);
  const HIGH_GROSS = [6, 4, 6, 5, 5, 4, 6, 4, 3, 5, 4, 5, 4, 5, 4, 3, 4, 6];

  const play = (si: number[]) =>
    matchHolesOffTheLow(
      [{ strokes: LOW_GROSS, playingHandicap: LOW }],
      [{ strokes: HIGH_GROSS, playingHandicap: HIGH }],
      si,
      18,
    );

  it("the moved match's card is the AWAY card, and its eleven strokes fall on the away S.I. 1 to 11", () => {
    const card = matchPlayCard({ match: AWAY, round: HOME }, { nine: null }, ROUND, EVENT);
    expect(card.source).toBe("match");
    expect(card.strokeIndex).toEqual(AWAY_SI);
    expect(holesAtMost(card.strokeIndex, HIGH - LOW)).toEqual(RIGHT_HOLES);
  });

  it("the match's result off that card: the high side wins 4 and 2 (on the home card it would lose 2 down)", () => {
    const away = play(matchPlayCard({ match: AWAY, round: HOME }, { nine: null }, ROUND, EVENT).strokeIndex);
    // B is the high side. Holes 17 and 18 are played out after the close-out and do not count.
    expect(away.slice(0, 16)).toEqual(["A", "B", "A", "H", "H", "B", "A", "B", "B", "H", "B", "H", "H", "H", "B", "B"]);
    expect(resolveMatch(away)).toMatchObject({ winner: "B", resultText: "4&2" });

    // The same eleven strokes on the wrong card: the match goes to the other side.
    const home = play(HOME_SI);
    expect(home).toEqual(["A", "H", "A", "H", "H", "H", "A", "H", "B", "H", "H", "H", "H", "H", "H", "B", "H", "A"]);
    expect(resolveMatch(home)).toMatchObject({ winner: "A", resultText: "2 UP" });
  });

  it("CONTROL: the same match with no venue of its own is played on the round's course", () => {
    const card = matchPlayCard({ match: null, round: HOME }, { nine: null }, ROUND, EVENT);
    expect(card.source).toBe("round");
    expect(card.strokeIndex).toEqual(HOME_SI);
    expect(holesAtMost(card.strokeIndex, HIGH - LOW)).toEqual(HOME_HOLES);
    // ...and with no match row at all (`match: null`), the same card.
    expect(matchPlayCard({ match: null, round: HOME }, null, ROUND, EVENT).strokeIndex).toEqual(HOME_SI);
  });

  it("the app's own allocator, handed each card, deals the strokes on those holes", () => {
    const strokesOn = (si: number[]) => strokeHoles(matchStrokesPerHole(HIGH, LOW, si));
    expect(strokesOn(matchPlayCard({ match: AWAY, round: HOME }, null, ROUND, EVENT).strokeIndex)).toEqual(RIGHT_HOLES);
    expect(strokesOn(matchPlayCard({ match: null, round: HOME }, null, ROUND, EVENT).strokeIndex)).toEqual(HOME_HOLES);
  });
});

describe("matchPlayCard walks match, then round, then tournament", () => {
  it("the match's own venue wins over the round's", () => {
    expect(matchPlayCard({ match: AWAY, round: HOME }, null, ROUND, EVENT)).toMatchObject({ source: "match", strokeIndex: AWAY_SI, name: "zz-away" });
  });

  it("no match venue: the round's", () => {
    expect(matchPlayCard({ match: null, round: HOME }, null, ROUND, EVENT)).toMatchObject({ source: "round", strokeIndex: HOME_SI });
  });

  it("neither: the tournament's", () => {
    expect(matchPlayCard({ match: null, round: null }, null, ROUND, EVENT)).toMatchObject({ source: "event", strokeIndex: EVENT_SI });
  });

  it("a match venue whose card will not parse falls through to the round's, never to an empty card", () => {
    expect(matchPlayCard({ match: BROKEN, round: HOME }, null, ROUND, EVENT)).toMatchObject({ source: "round", strokeIndex: HOME_SI });
  });

  it("a tournament with no card of its own: the fallback by name, said to be NO card (row 10), never the tournament's", () => {
    const card = matchPlayCard({ match: null, round: null }, null, ROUND, NO_CARD);
    expect(card.source).toBe("none");
    expect(card.strokeIndex).toEqual(resolveCourse(NO_CARD).strokeIndex);
  });

  it("a match's own nine is the nine it is dealt on, re-ranked 1 to 9 (a nine-hole round)", () => {
    // The away back nine reads 1, 11, 5, 15, 9, 3, 13, 7, 17 off the eighteen-hole card. Ranked by hand:
    // 1st, 6th, 3rd, 8th, 5th, 2nd, 7th, 4th, 9th.
    const card = matchPlayCard({ match: AWAY, round: HOME }, { nine: "back" }, { holes: 9, nine: "full" }, EVENT);
    expect(card.strokeIndex).toEqual([1, 6, 3, 8, 5, 2, 7, 4, 9]);
    expect(card.pars).toHaveLength(9);
    // The round's nine, when the match names none: the home front nine 7, 15, 3, 11, 1, 17, 9, 13, 5, ranked by hand.
    const front = matchPlayCard({ match: null, round: HOME }, { nine: "full" }, { holes: 9, nine: "front" }, EVENT);
    expect(front.strokeIndex).toEqual([4, 8, 2, 6, 1, 9, 5, 7, 3]);
  });
});

/** Every combination of venue, nine and holes the walk can meet. */
const ROWS = (() => {
  const out: Array<{
    label: string;
    venue: { match: StoredCourse | null; round: StoredCourse | null };
    match: { nine?: string | null };
    round: { holes: number; nine: string } | null;
    event: EventCourseFields;
  }> = [];
  for (const [mv, matchVenue] of [["none", null], ["away", AWAY], ["broken", BROKEN]] as const)
    for (const [rv, roundVenue] of [["none", null], ["home", HOME]] as const)
      for (const [ev, event] of [["custom", EVENT], ["preset", NO_CARD]] as const)
        for (const nine of [null, "full", "front", "back"])
          for (const round of [null, { holes: 18, nine: "full" }, { holes: 9, nine: "full" }, { holes: 9, nine: "back" }]) {
            out.push({
              label: `match ${mv} / round ${rv} / event ${ev} / nine ${nine} / ${round ? `${round.holes} ${round.nine}` : "no round"}`,
              venue: { match: matchVenue, round: roundVenue },
              match: { nine },
              round,
              event,
            });
          }
  return out;
})();

describe("the countback reads matchPlayCard, and its figures have not moved", () => {
  it("covers every combination (3 match venues x 2 round venues x 2 tournament cards x 4 nines x 4 rounds)", () => {
    expect(ROWS).toHaveLength(3 * 2 * 2 * 4 * 4);
  });

  it("matchCountbackIndex is matchPlayCard's stroke index on every row", () => {
    for (const r of ROWS) {
      expect(matchCountbackIndex(r.venue, r.match, r.round, r.event), r.label).toEqual(
        matchPlayCard(r.venue, r.match, r.round, r.event).strokeIndex,
      );
    }
  });

  it("...and equals what it returned before row 6a, on every row (the countback's figures do not move)", () => {
    // The body of matchCountbackIndex as it stood on main at 28edfb849, kept here verbatim.
    const before = (r: (typeof ROWS)[number]) =>
      cardForMatch(courseForMatch(r.venue.match, r.venue.round, r.event) ?? resolveCourse(r.event), r.match, r.round).strokeIndex;
    for (const r of ROWS) {
      expect(matchCountbackIndex(r.venue, r.match, r.round, r.event), r.label).toEqual(before(r));
    }
  });

  it("with no match venue and no match row, matchPlayCard is the round's card (`roundCard`) on every row", () => {
    for (const r of ROWS.filter((x) => x.venue.match === null)) {
      const card = matchPlayCard(r.venue, null, r.round, r.event);
      const round = roundCard(r.round, r.event, r.venue.round);
      expect({ name: card.name, pars: card.pars, yards: card.yards, strokeIndex: card.strokeIndex }, r.label).toEqual({
        name: round.name,
        pars: round.pars,
        yards: round.yards,
        strokeIndex: round.strokeIndex,
      });
    }
  });
});

describe("matchCardsFor: every match's card by id", () => {
  const venues = new Map<string, StoredCourse>([
    [HOME.id, HOME],
    [AWAY.id, AWAY],
  ]);
  const venueOf = (id: string) => venues.get(id) ?? null;
  const rounds = [
    { id: "zz-r1", courseId: HOME.id, holes: 18, nine: "full" },
    { id: "zz-r2", courseId: null, holes: 9, nine: "back" },
    { id: "zz-r3", courseId: HOME.id, holes: 9, nine: "full" },
  ];
  const matches = [
    { id: "zz-moved", stageId: "zz-r1", courseId: AWAY.id, nine: null },
    { id: "zz-stayed", stageId: "zz-r1", courseId: null, nine: null },
    { id: "zz-back", stageId: "zz-r2", courseId: AWAY.id, nine: null },
    { id: "zz-unknown-venue", stageId: "zz-r1", courseId: "zz-not-a-venue", nine: null },
    { id: "zz-own-back", stageId: "zz-r3", courseId: AWAY.id, nine: "back" },
    { id: "zz-own-back-home", stageId: "zz-r3", courseId: null, nine: "back" },
  ];
  const cardOf = matchCardsFor(EVENT, rounds, matches, venueOf);
  const countbackOf = countbackCardsFor(EVENT, rounds, matches, venueOf);

  it("the moved match is dealt on the away card, the one that stayed on the round's", () => {
    expect(cardOf({ id: "zz-moved" })).toMatchObject({ source: "match", strokeIndex: AWAY_SI });
    expect(cardOf({ id: "zz-stayed" })).toMatchObject({ source: "round", strokeIndex: HOME_SI });
    // A course id that is not one of the venues the caller holds: the round's card, the safe answer.
    expect(cardOf({ id: "zz-unknown-venue" })).toMatchObject({ source: "round", strokeIndex: HOME_SI });
    // A nine-hole round on the back: the away back nine, re-ranked as above.
    expect(cardOf({ id: "zz-back" }).strokeIndex).toEqual([1, 6, 3, 8, 5, 2, 7, 4, 9]);
  });

  it("a match's own nine decides the holes: the away back nine, and the round's own course back nine, each re-ranked by hand", () => {
    // Away back nine, re-ranked 1 to 9 by hand: 1, 6, 3, 8, 5, 2, 7, 4, 9.
    expect(cardOf({ id: "zz-own-back" })).toMatchObject({ source: "match", strokeIndex: [1, 6, 3, 8, 5, 2, 7, 4, 9] });
    // Home back nine 8, 16, 4, 12, 2, 18, 10, 14, 6 re-ranks to 4, 8, 2, 6, 1, 9, 5, 7, 3.
    expect(cardOf({ id: "zz-own-back-home" })).toMatchObject({ source: "round", strokeIndex: [4, 8, 2, 6, 1, 9, 5, 7, 3] });
  });

  it("is the countback's card for every match the reader holds: one answer, two readers", () => {
    for (const m of matches) expect(cardOf(m).strokeIndex, m.id).toEqual(countbackOf(m));
  });

  it("a match not in the list: the round's card when the caller names the round, the tournament's when not; the countback still skips it", () => {
    expect(cardOf({ id: "zz-elsewhere", stageId: "zz-r1" })).toMatchObject({ source: "round", strokeIndex: HOME_SI });
    expect(cardOf({ id: "zz-elsewhere", stageId: null })).toMatchObject({ source: "event", strokeIndex: EVENT_SI });
    expect(countbackOf({ id: "zz-elsewhere" })).toEqual([]);
  });
});

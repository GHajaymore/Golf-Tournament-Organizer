import { parseHoleArray, resolveCourse } from "../courses";
import { holesPlayed } from "../domain/handicap";
import { needsStrokeIndex } from "../domain/card-trust";
import { nineTwiceStrokeIndex, rankNine, storedNineStrokeIndex } from "../domain/hole-number";

/**
 * Which course a round or a match was actually played on.
 *
 * Three levels, most specific first:
 *
 *   match  — a community league where opponents arrange their own venue, or
 *            an organizer correcting a pairing that had to move at short
 *            notice.
 *   round  — a multi-day or multi-week tournament rotating courses the
 *            organizer booked in advance.
 *   event  — the ordinary single-venue tournament, set once at setup and
 *            never asked about again.
 *
 * Inheriting is the default, never a restriction: a level left unset simply
 * takes the one above it, and staff can always set any level explicitly.
 *
 * Returns null rather than a fallback when nothing is set, so callers decide
 * whether that matters. It is fatal for net or stroke scoring, which need par
 * and stroke index; it is fine for gross match play, which needs neither.
 */

/** A saved club course, as stored (JSON hole arrays). */
export interface StoredCourse {
  id: string;
  name: string;
  city: string;
  pars: string;
  yards: string;
  strokeIndex: string;
  /**
   * The two facts `resolveDistanceUnit` reads. Optional so a select written
   * before they existed still type-checks; it then resolves by the club's
   * country, which is what every card did before (as "Yards").
   */
  distanceUnit?: string;
  sourceUrl?: string;
}

/** The event's own course fields — a preset name or a saved custom card. */
export interface EventCourseFields {
  /**
   * The club course this tournament points at, when the caller loaded it.
   *
   * OPTIONAL on purpose. Adding it to a query is what switches that screen
   * from resolving by name to resolving by id, so the migration is one select
   * at a time rather than one commit that moves every card at once. A caller
   * that has not been changed passes nothing and behaves exactly as before.
   *
   * It wins over the name below because it is what the organizer actually
   * picked; the name is a label kept beside it. If its card will not parse,
   * resolution falls through to the old path rather than returning nothing —
   * a broken row must not take a working card away.
   */
  courseRef?: StoredCourse | null;
  /**
   * The tournament's venues, when the caller loaded them — see
   * `soleVenueCourse` for the one thing they are used for here.
   */
  courses?: { course: StoredCourse }[];
  course: string;
  city: string;
  customPars: string;
  customYards: string;
  customStrokeIndex: string;
}

/**
 * THE TOURNAMENT'S ONLY VENUE, when the event itself names no card.
 *
 * Found 2026-09-26 running a club Scramble from scratch the way a newcomer
 * would. `createEvent` starts a club's tournament at its home course by linking
 * it as a VENUE, and never set `Event.courseId`. Score entry has always read a
 * sole venue as the tournament's course (`soleVenue` in /entry), so the cards
 * went in against the right par and stroke index — and every other reader
 * resolved the card through `courseRef` alone, found nothing, and scored
 * against an empty card. Both sides' cards were in, the dashboard said "Sides
 * in 2/2", and the Leaderboard, Reports and the public board showed both
 * on 0 holes with no score.
 *
 * LAST, and only where the event has no card of its own: a `courseRef` or a
 * hand-entered card still wins, so this changes nothing that resolves today —
 * it only answers where the answer was "no card at all". And only a SOLE
 * venue: with two, which one the tournament "is" is a real question, and the
 * round or the match is where it gets answered.
 */
export function soleVenueCourse(event: EventCourseFields): StoredCourse | null {
  return event.courses?.length === 1 ? event.courses[0].course : null;
}

/**
 * The join that switches a query from resolving by name to resolving by id.
 *
 * One definition, because this is the migration: a screen still resolving by
 * name is a screen whose query has not had this added yet, and `include:
 * COURSE_REF` is the whole change. Written out at each site it would drift —
 * a select missing `strokeIndex` would parse to null and fall silently back
 * to the old path, which is the one failure here nothing would report.
 */
export const COURSE_REF = {
  courseRef: {
    select: { id: true, name: true, city: true, pars: true, yards: true, strokeIndex: true, distanceUnit: true, sourceUrl: true },
  },
  // The venues, for `soleVenueCourse`. Two at most in practice; one is the
  // only count that is read.
  courses: {
    select: {
      course: {
        select: { id: true, name: true, city: true, pars: true, yards: true, strokeIndex: true, distanceUnit: true, sourceUrl: true },
      },
    },
  },
} as const;

export type Nine = "full" | "front" | "back";

export interface ResolvedCourse {
  name: string;
  city: string;
  pars: number[];
  yards: number[];
  strokeIndex: number[];
  /** Where the answer came from — shown in the UI so an organizer can see
   *  whether a value is inherited or set on this row. */
  source: "match" | "round" | "event";
  /**
   * The course row's own unit and provenance, carried so the SAME walk that
   * chose the card also answers what its distances are in — a second walk to
   * find "which course was it" is how two screens would come to disagree.
   * Absent for a hand-entered tournament card, which has no course row.
   */
  distanceUnit?: string;
  sourceUrl?: string;
}

/**
 * YARDAGE IS OPTIONAL. Nothing scores off it, and CLAUDE.md is explicit that
 * it "must never be why a card is thrown away" — yet this returned null for a
 * card with no yards, so a course with every par and stroke index printed
 * "Par —" on the scoring screen and gave a net match no index to place its
 * strokes on. An empty array is the shape every caller already handles for "no
 * distances" (`roundCard?.yards ?? []`), so that is what a yardless card gets.
 * Also an empty array when the yards do not match the card's length: a wrong
 * yardage is still not a reason to lose the pars.
 */
function holeYards(json: string, holes: number): number[] {
  const yards = parseHoleArray(json);
  return yards && yards.length === holes ? yards : [];
}

function fromStored(c: StoredCourse, source: ResolvedCourse["source"]): ResolvedCourse | null {
  const pars = parseHoleArray(c.pars);
  const strokeIndex = parseHoleArray(c.strokeIndex);
  if (!pars || !strokeIndex) return null;
  const yards = holeYards(c.yards, pars.length);
  return { name: c.name, city: c.city, pars, yards, strokeIndex, source, distanceUnit: c.distanceUnit, sourceUrl: c.sourceUrl };
}

function fromEvent(event: EventCourseFields): ResolvedCourse | null {
  if (event.courseRef) {
    const resolved = fromStored(event.courseRef, "event");
    if (resolved) return resolved;
  }
  const pars = parseHoleArray(event.customPars);
  const strokeIndex = parseHoleArray(event.customStrokeIndex);
  if (!pars || !strokeIndex) {
    const venue = soleVenueCourse(event);
    return venue ? fromStored(venue, "event") : null;
  }
  // Optional, as on a stored course — see `holeYards`.
  const yards = holeYards(event.customYards, pars.length);
  return {
    name: event.course || "Course",
    city: event.city,
    pars,
    yards,
    strokeIndex,
    source: "event",
  };
}

/** The course for one match, walking match → round → event. */
export function courseForMatch(
  matchCourse: StoredCourse | null,
  roundCourse: StoredCourse | null,
  event: EventCourseFields,
): ResolvedCourse | null {
  if (matchCourse) {
    const resolved = fromStored(matchCourse, "match");
    if (resolved) return resolved;
  }
  if (roundCourse) {
    const resolved = fromStored(roundCourse, "round");
    if (resolved) return resolved;
  }
  return fromEvent(event);
}

/** The course for a whole round, walking round → event. */
export function courseForRound(
  roundCourse: StoredCourse | null,
  event: EventCourseFields,
): ResolvedCourse | null {
  if (roundCourse) {
    const resolved = fromStored(roundCourse, "round");
    if (resolved) return resolved;
  }
  return fromEvent(event);
}

/**
 * A stored `Stage.nine` narrowed to the three values that mean anything.
 *
 * Anything unrecognised reads as "full" — the whole card — because the safe
 * failure for an unknown value is to narrow nothing, not to guess a half.
 */
export function cleanNine(value: string | null | undefined): Nine {
  return value === "front" || value === "back" ? value : "full";
}

/**
 * Narrow an 18-hole card to the nine actually played.
 *
 * A 9-hole round is played on one half of a real course, and which half
 * decides both the pars and the stroke indexes — so a net match on the back
 * nine allocates strokes completely differently from the front. Returning the
 * first nine regardless would quietly mis-score half of them.
 *
 * The stroke indexes are re-ranked, not merely sliced — see `rankNine`
 * (`domain/hole-number.ts`, beside the rule for a nine played twice). Every
 * consumer of this card allocates strokes on a base of nine, and nine holes
 * carrying eighteen-hole index numbers is a card no handicap system describes.
 */
export function applyNine<
  // Generic over the card shape: the same narrowing is needed for a
  // ResolvedCourse (which carries where it came from) and for the plain
  // CoursePreset the server actions resolve. Requiring one of them meant the
  // match-scoring path could not call this at all, which is how it came to
  // score a back nine off the front.
  T extends { name: string; pars: number[]; yards: number[]; strokeIndex: number[] },
>(course: T, nine: Nine, holes: number): T {
  /**
   * EIGHTEEN HOLES ON A NINE-HOLE COURSE: you play the nine twice.
   *
   * The catalogue holds 54 genuine nine-hole cards, and `parseHoleArray`
   * accepts them precisely so a nine-hole club can score. Nothing then
   * lengthened one for an eighteen-hole round, so the card was handed on at
   * nine and every reader indexed off the end of it:
   *
   *   - `pars[i] ?? 0` for holes 10-18, so those nine holes were scored
   *     against a par of ZERO — a level round read +54 instead of level, and
   *     Stableford paid nothing at all for the second nine;
   *   - `allocationHoles` saw a nine-length index and used a base of NINE
   *     across eighteen holes, so a Course Handicap of 10 was allocated
   *     nineteen strokes.
   *
   * Doubling is what the golf does and what every club running an eighteen on
   * a nine already writes on the card. The second nine repeats the first's
   * pars and yards. Its stroke indexes are NOT the first's plus nine (S6,
   * 6 Dec 2026: that put every stroke up to nine on the first loop): the
   * nine's hardest hole is SI 1 the first time round and SI 2 the second,
   * odd on one loop and even on the other, unless the club's own printed
   * eighteen-hole index is entered. The rule, the re-ranking of a stored nine
   * and a missing index staying missing are all `nineTwiceStrokeIndex`.
   */
  if (holes !== 9) {
    if (course.pars.length !== 9) return course;
    return {
      ...course,
      pars: [...course.pars, ...course.pars],
      yards: [...course.yards, ...course.yards],
      strokeIndex: nineTwiceStrokeIndex(course.strokeIndex),
    };
  }
  /**
   * A NINE-HOLE CARD IN A NINE-HOLE ROUND: the card is the nine, so there is
   * nothing to narrow, but its index is ranked 1..9 like any other nine (row
   * 10). Stored with one loop's numbers of an eighteen (1, 3, ..., 17), it gave
   * a player owed five strokes three. `storedNineStrokeIndex` says which
   * indexes it ranks and which it leaves alone.
   */
  if (course.pars.length < 18) {
    if (course.pars.length !== 9) return course;
    return { ...course, strokeIndex: storedNineStrokeIndex(course.strokeIndex) };
  }

  /**
   * A nine-hole round that does not say WHICH nine still gets narrowed.
   *
   * `Stage.nine` defaults to "full", and "full" is a real choice in the picker
   * for a match-play round ("Not fixed — each match says which"; a round scored
   * from cards is no longer offered it, 2026-10-10), so it is the state of every nine-hole
   * round nobody has touched the dropdown on. Returning the whole eighteen for
   * it left a nine-hole card being allocated against eighteen-hole indexes on
   * an eighteen-hole base — a player owed five strokes over nine received
   * three. The re-ranking below only ever fired for organizers who had picked
   * a side, which is the minority of nine-hole rounds.
   *
   * The front nine is the assumption, and it is the one the rest of the app
   * already makes — the leaderboard slices `0..holeCount`, and a nine-hole
   * card is stored at indexes 0-8. Stating it here makes every surface agree,
   * and makes the assumption visible in the course name rather than silent.
   */
  const half: Nine = nine === "back" ? "back" : "front";
  const slice = <T,>(arr: T[]) => (half === "back" ? arr.slice(9, 18) : arr.slice(0, 9));
  const si = slice(course.strokeIndex);
  return {
    ...course,
    // The number the course itself gives the first hole played — see
    // `firstHoleOf`. Stamped here because this is the one place that knows the
    // card IS the back nine.
    firstHole: half === "back" ? 10 : 1,
    name: `${course.name} (${nine === "back" ? "back" : "front"} nine)`,
    pars: slice(course.pars),
    yards: slice(course.yards),
    // Only re-rank a full nine; a partial or empty index array is left alone
    // rather than being given invented ranks.
    // ... and a missing index (all zeros, or none) is not ranked: rankings of zeros would be hole order.
    strokeIndex: si.length === 9 && !needsStrokeIndex(si) ? rankNine(si) : si,
  };
}

/**
 * The card a round is actually played on.
 *
 * `applyNine` has always been correct; the problem was that calling it was
 * optional. Thirteen scoring and money call sites instead did the obvious
 * thing — `course.strokeIndex.slice(0, holes)` — which takes the right NUMBER
 * of holes and the wrong VALUES.
 *
 * An eighteen-hole card's stroke indexes are ranked across eighteen holes, so
 * the front nine of an ordinary card carries 1,3,5,...,17. Allocation compares
 * the index against the strokes to give, so a player owed seven strokes over
 * nine received four — and a round set to the BACK nine was scored off the
 * FRONT nine's indexes and pars entirely, counting a 4 on a par-5 11th as
 * nothing and a 4 on a par-3 13th as a birdie.
 *
 * It never showed up as an obvious fault because the individual stroke board
 * went through `applyNine` and was right, so a club saw two boards for the
 * same round, three strokes apart, with no clue which to believe.
 *
 * Takes the stage rather than a hole count so the caller cannot supply one
 * without the other: which nine and how many holes are one decision, and
 * splitting them is what let every one of those thirteen sites get it wrong.
 */
export function cardForStage<
  T extends { name: string; pars: number[]; yards: number[]; strokeIndex: number[] },
>(course: T, stage: { holes?: number | null; nine?: string | null } | null | undefined): T {
  return applyNine(course, cleanNine(stage?.nine), holesPlayed(stage?.holes));
}

/**
 * A ROUND'S CARD: the round's own venue, then the tournament's course, narrowed
 * to the nine actually played — the one chain.
 *
 * Six callers wrote `cardForStage(courseForRound(venue, event) ?? resolveCourse(event), stage)`
 * out for themselves (2026-10-14, `docs/one-rule-one-place.md` step 3), and five
 * callers once handed `cardForStage` the TOURNAMENT's course for a round played
 * away: every side's to-par out by four on the board a club sends its members.
 * The venue is the caller's to look up — some hold a map of the tournament's
 * courses, some ask the database scoped to them — and the rest is here.
 */
export function roundCard(
  stage: { holes?: number | null; nine?: string | null } | null | undefined,
  event: EventCourseFields,
  venue: StoredCourse | null,
) {
  return cardForStage(courseForRound(venue, event) ?? resolveCourse(event), stage);
}

/**
 * Which half a MATCH is played over: its own answer, then the round's.
 *
 * `Match.nine` exists because a pairing can arrange its own tee time on the
 * other nine, and two actions write it. It was read in exactly one place, and
 * only when the match ALSO named its own course — the reasoning being that a
 * pairing choosing a venue also chose which half of it.
 *
 * That is true and it is not the only case. A match playing the round's course
 * on the other nine sets `nine` and nothing else, and every such match was
 * scored on the round's half: a back-nine match counted a 4 on the par-5 11th
 * as nothing and a 4 on the par-3 13th as a birdie, and allocated its strokes
 * off the front nine's indexes.
 *
 * "full" is not a choice of half — it is the absence of one, and the default on
 * every match nobody has touched — so it defers to the round rather than
 * overriding it with the whole card.
 */
export function nineForMatch(
  match: { nine?: string | null } | null | undefined,
  stage: { nine?: string | null } | null | undefined,
): Nine {
  const own = cleanNine(match?.nine);
  return own !== "full" ? own : cleanNine(stage?.nine);
}

/**
 * The card one match is played on, narrowed to the holes it is played over.
 *
 * The match-level twin of `cardForStage`, and it exists for the same reason:
 * which nine and how many holes are one decision, and every site that split
 * them got it wrong.
 */
export function cardForMatch<
  T extends { name: string; pars: number[]; yards: number[]; strokeIndex: number[] },
>(
  course: T,
  match: { nine?: string | null } | null | undefined,
  stage: { holes?: number | null; nine?: string | null } | null | undefined,
): T {
  return applyNine(course, nineForMatch(match, stage), holesPlayed(stage?.holes));
}

/**
 * WHICH CARD THIS MATCH IS PLAYED ON: its own venue, then its round's, then
 * the tournament's, narrowed to the nine it is played over (row 6, 9 Dec 2026).
 *
 * One answer to two questions that must never differ: which holes a match's
 * strokes fall on, and which holes decide it when it is halved. A match moved
 * to another course is played on THAT course's card (Rules of Handicapping,
 * Appendix E: the stroke index is allocated per course, so the same numbers at
 * another club are another club's holes), and a foursomes receiving eleven
 * there receives them on the away card's S.I. 1 to 11, not the home card's.
 *
 * Until this existed the countback asked it (`matchCountbackIndex`) and the
 * tap card asked it (`courseForMatch` + `cardForMatch`), while the stored
 * result of a side match, Score entry's side cards, the cup's card line and
 * the print kit dealt every match on its ROUND's card. Those four readers move
 * onto this in their own PR; the countback reads it from today.
 *
 * All four arguments are REQUIRED. `match: null` is said out loud — a reader
 * with no match row — and is exactly the round's card (`roundCard`), because a
 * match with no nine of its own plays the round's.
 *
 * WHEN NOTHING NAMES A CARD it says so: `source: "none"` (row 10, Fable's
 * SHOULD 1 on #1666). The card is `resolveCourse`'s answer, which today is the
 * tournament's name with no pars and no index; it was labelled "event", the
 * label a real tournament card gets, so a writer of a NET result could not
 * tell "the tournament's card" from "no card" without walking the chain a
 * second time. A net stored result refuses a "none" card in the same words as
 * a card with no index (row 6b reads it), and never deals on whatever the
 * fallback holds, so no future change to that fallback can put strokes on an
 * invented index.
 *
 * This is a COURSE's card: the one table a one-ball side (foursomes,
 * greensomes, a scramble) is dealt on. Where each player plays their own ball
 * (singles, four-ball) each player takes strokes on their own set's index
 * (the Golf Pro's ruling of 9 Dec, row 9), so nothing here may be read as
 * "the one index of the match" for those.
 */
export function matchPlayCard(
  venue: { match: StoredCourse | null; round: StoredCourse | null },
  match: { nine?: string | null } | null,
  round: { holes?: number | null; nine?: string | null } | null | undefined,
  event: EventCourseFields,
): MatchCard {
  const course: MatchCard =
    courseForMatch(venue.match, venue.round, event) ?? { ...resolveCourse(event), source: "none" };
  return cardForMatch(course, match, round);
}

/** A match's card, and where it came from: a venue, or `"none"` when nothing named one (see `matchPlayCard`). */
export interface MatchCard extends Omit<ResolvedCourse, "source"> {
  source: ResolvedCourse["source"] | "none";
}

/**
 * WHICH CARD'S HOLES DECIDE THIS MATCH — the stroke index a halved match's
 * "toughest N holes" countback is ranked on (J26, 2026-11-06).
 *
 * The card the match was PLAYED on: its own venue, then its round's (a
 * league's week, an interclub's away fixture), then the tournament's —
 * `courseForMatch` — narrowed to the nine it was played over
 * (`cardForMatch`), so a back-nine match is decided on the back nine's
 * hardest holes, re-ranked 1..9.
 *
 * The VENUE is a required argument, and that is the point. Until this
 * existed the standings, the week view and the head-to-head record each took
 * the TOURNAMENT's stroke index (`resolveCourse(event).strokeIndex`) and
 * decided every match on it — so an away match halved on the course was
 * settled on the home club's toughest holes, which are just a list of
 * numbers at a club the players never stood on. The cut out of a match-play
 * round (`regroup.ts`) read it the same way, which made four. Committee
 * Procedures 5A(6) lets a committee decide a tie by the holes of the round,
 * and the round's holes are the course's it was played on.
 *
 * Every reader goes through `countbackCardsFor` below, which calls this;
 * `the-countback-card-is-the-match-venue.test.ts` refuses a fifth that goes
 * back to the tournament's card.
 *
 * It is `matchPlayCard`'s stroke index and nothing else (row 6a), so the card
 * that decides a halved match and the card its strokes fall on are one answer.
 */
export function matchCountbackIndex(
  venue: { match: StoredCourse | null; round: StoredCourse | null },
  match: { nine?: string | null },
  round: { holes?: number | null; nine?: string | null } | null | undefined,
  event: EventCourseFields,
): number[] {
  return matchPlayCard(venue, match, round, event).strokeIndex;
}

/**
 * Every match's countback card, for a reader holding a tournament's matches
 * and rounds — the function `MatchStrokeIndex` (domain/standings.ts) takes.
 *
 * Looked up by the match's id, so the domain's match (which carries no venue)
 * is answered from the stored row that does. A match not in `matches` has no
 * venue to ask and gets no card — the countback then skips its toughest-holes
 * steps rather than guessing the tournament's.
 */
export function countbackCardsFor(
  event: EventCourseFields,
  rounds: ReadonlyArray<{ id: string; courseId?: string | null; holes?: number | null; nine?: string | null }>,
  matches: ReadonlyArray<{ id: string; stageId: string; courseId?: string | null; nine?: string | null }>,
  venueOf: (courseId: string) => StoredCourse | null,
): (m: { id: string }) => number[] {
  const roundById = new Map(rounds.map((r) => [r.id, r]));
  const matchById = new Map(matches.map((m) => [m.id, m]));
  const cards = new Map<string, number[]>();
  return (m) => {
    const cached = cards.get(m.id);
    if (cached) return cached;
    const row = matchById.get(m.id);
    if (!row) return [];
    const round = roundById.get(row.stageId) ?? null;
    const card = matchCountbackIndex(
      {
        match: row.courseId ? venueOf(row.courseId) : null,
        round: round?.courseId ? venueOf(round.courseId) : null,
      },
      row,
      round,
      event,
    );
    cards.set(m.id, card);
    return card;
  };
}

/**
 * Every match's PLAYING card, by match id, for a reader holding a round's or a
 * tournament's matches — `matchPlayCard` for each, looked up the way
 * `countbackCardsFor` looks up the countback's (the two are pinned to each
 * other in `match-play-card.test.ts`).
 *
 * One difference, on purpose. A match not in `matches` has no venue of its own
 * to ask, and is played on its ROUND's card when the caller says which round
 * (`stageId`): a stroke still has to fall somewhere, and the round's card is
 * where every such match is dealt today. The countback instead returns `[]`
 * for it and skips its toughest-holes steps, which is why that guard stays in
 * `countbackCardsFor`. With no round either, the tournament's card answers, as
 * `roundCard` does for a round nobody named.
 */
export function matchCardsFor(
  event: EventCourseFields,
  rounds: ReadonlyArray<{ id: string; courseId?: string | null; holes?: number | null; nine?: string | null }>,
  matches: ReadonlyArray<{ id: string; stageId: string; courseId?: string | null; nine?: string | null }>,
  venueOf: (courseId: string) => StoredCourse | null,
): (m: { id: string; stageId?: string | null }) => MatchCard {
  const roundById = new Map(rounds.map((r) => [r.id, r]));
  const matchById = new Map(matches.map((m) => [m.id, m]));
  const cards = new Map<string, MatchCard>();
  return (m) => {
    const row = matchById.get(m.id) ?? null;
    const stageId = row?.stageId ?? m.stageId ?? null;
    // Cached only for a known match: an unknown id is answered from the round
    // the caller names this time, which a cache keyed by id would not see.
    const cached = row ? cards.get(m.id) : undefined;
    if (cached) return cached;
    const round = stageId ? (roundById.get(stageId) ?? null) : null;
    const card = matchPlayCard(
      {
        match: row?.courseId ? venueOf(row.courseId) : null,
        round: round?.courseId ? venueOf(round.courseId) : null,
      },
      row,
      round,
      event,
    );
    if (row) cards.set(m.id, card);
    return card;
  };
}

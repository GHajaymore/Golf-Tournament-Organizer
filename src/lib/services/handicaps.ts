import "server-only";
import { playedOnBy, playedOnByAny } from "./courses";
import { prisma } from "../db";
import {
  nineHoleTee,
  isRated,
  explainHandicap,
  indexForHoles,
  type TeeRating,
  teeIdFor,
  ladiesTeeFor,
  ladiesTeeOn,
  courseHandicapMap,
  holesPlayed,
  type CourseHandicaps,
  type IndexHolder,
} from "../domain/handicap";
import { parseHoleArray } from "../courses";
import { formationReadsHandicap } from "../domain/grouping";
import { courseOfSets, defaultTeeFor, type TeeLike } from "../domain/venue";
import { scoredCardPar, teeCard, frozenParWords } from "../domain/tee-par";
import { courseForMatch, type StoredCourse } from "./course-resolution";

/**
 * Turning a roster of Handicap Indexes into the strokes each player receives
 * for one particular round.
 *
 * The conversion needs three things the Player row doesn't carry: which tees
 * they are on, what those tees are rated, and how many holes are being played.
 * This resolves all three and hands the scoring engines a Course Handicap,
 * which is what every one of them already assumes it is being given.
 */

export interface PlayerHandicap {
  playerId: string;
  name: string;
  /** As held on the roster — portable, course-independent. */
  index: number;
  /** What that index is worth on these tees. */
  courseHandicap: number;
  teeName: string;
  /** False when nobody has entered a rating, so the index is used as-is. */
  rated: boolean;
  /** The arithmetic in words, for when a golfer queries their strokes. */
  detail: string;
}

/**
 * A SET OF TEES WITH ITS COURSE'S CARD: what every builder of a rating takes.
 *
 * The card is required so the compiler finds every loader. A rating built without it would read the
 * typed `Tee.par` again, and the Course Handicap would be worked from one par while the card is
 * counted against another (the GP-1a ruling; `scoredCardPar`). A loader selects it with `TEE_CARD`.
 */
export type TeeWithCard = TeeLike & {
  pars: string | readonly number[];
  /** Whether `pars` is the set's OWN card. Only a `TeeView` says it: its `pars` are already the course's where the set has none. */
  ownCard?: boolean;
  /** Both halves of the course's card: a card is scored on only where the pars AND the stroke index are there (`courseForMatch`). */
  course: { pars: string; strokeIndex: string };
};
/** `include: TEE_CARD` on a `prisma.tee` read, so the row carries its course's card. */
export const TEE_CARD = { course: { select: { pars: true, strokeIndex: true } } } as const;

/**
 * What decides the card an event is scored on, as a select: spread it beside `defaultTeeId` and `teePolicy`. With
 * `defaultTeeKept`, so a reader knows a tournament that keeps NO set (`keepsNoSet`).
 */
export const EVENT_CARD = { courseId: true, customPars: true, customStrokeIndex: true, defaultTeeKept: true } as const;

/** Where a round, or one match of it, is played, and the tournament's own card underneath them both. */
export interface PlayedAt {
  match?: { courseId?: string | null; teeId?: string | null } | null;
  stage: { courseId?: string | null; teeId?: string | null } | null;
  /**
   * REQUIRED with the tournament's own hole pars: a reader that left them out would price the round off the club's card while the
   * board counts it on the tournament's. `defaultTeeId` and `defaultTeeKept` say where it keeps no set (`keepsNoSet`); a reader that
   * selected neither reads as it did.
   */
  event: { courseId?: string | null; customPars: string; customStrokeIndex: string; defaultTeeId?: string | null; defaultTeeKept?: boolean } | null;
}

/**
 * A TOURNAMENT THAT KEEPS NO SET (D19-29-FOR-21, 22 Dec 2026): it was played at a course with no tees, and that course was then
 * taken off it ("Keep those results"), or another course was ticked beside it (`keepTheSetInUse`). `defaultTeeKept` with no
 * `defaultTeeId` says so. A round or match that names no course is then played where no set is rated, so the Handicap Index is
 * used as it is: never a set at the other course, chosen there or first in its list (20.6 was given 29 for 21). Strict: a reader
 * that did not select `defaultTeeId` is not told, and reads as it did.
 *
 * CHOOSING A SET NEVER CLEARS IT (the Golf Product Lead, 23 Dec, "Keeps no set"): such a tournament has no "tournament's tees", so
 * `setEventDefaultTee` puts the set on the rounds played at its course and leaves the mark as it is.
 */
export function keepsNoSet(event: { defaultTeeId?: string | null; defaultTeeKept?: boolean } | null | undefined): boolean {
  return event?.defaultTeeKept === true && event.defaultTeeId === null;
}

/** The course being played: the match's, else the round's, else the tournament's. Null where none is named. */
export function courseIdPlayed(at: PlayedAt): string | null {
  return at.match?.courseId ?? at.stage?.courseId ?? at.event?.courseId ?? null;
}

/**
 * THE SETS A ROUND IS PRICED FROM: the ones at the course it is played on, each carrying the card the round
 * is SCORED on. Every reader that turns an index into strokes for a round asks this first.
 *
 * AT THE COURSE (H13-1). A round moved to a course with no tees was priced off another club's slope and
 * rating, because an unresolved tee let every set through. Only this course's sets come back; none is an
 * answer, and then the index itself is used, unconverted. Nothing on screen says so for one round yet.
 *
 * ON THE CARD (H13-3, H13-4). Course Handicap takes off the par the holes are COUNTED against
 * (`tee-par.ts`). `cardParOf` reads the club's course, and a tournament can be scored on its own copy
 * instead: a card corrected with "Keep those results" leaves the old card on the event, and a card typed
 * for one tournament is nowhere else. The walk is `courseForMatch`, the one the board scores by, so the
 * two cannot part; a set with a card of its own still keeps it (`teeCard`).
 *
 * Left exactly as loaded where the walk finds no card, or where the tournament's course has no set here
 * to read its card from.
 *
 * NO COURSE NAMED (19 Dec 2026): the sets at the course of the first set somebody chose (`chosen`, the most particular first), else
 * the only course there are any at, else NONE. With two courses and nothing chosen every set came back, so one field could be priced
 * at two clubs and the rest off the first set in the list. None chosen is an answer: the index itself, until the course is.
 *
 * NO COURSE NAMED, AND THE TOURNAMENT KEEPS NO SET (`keepsNoSet`): played where nothing is rated, so no set at all, whatever set was
 * chosen at another course.
 */
export function teesForRound<T extends TeeWithCard>(tees: readonly T[], at: PlayedAt, chosen: readonly (string | null | undefined)[]): T[] {
  const named = courseIdPlayed(at);
  if (!named && keepsNoSet(at.event)) return [];
  const played = named ?? courseOfSets(tees, chosen);
  return onItsCard(tees.filter((t) => t.courseId === played), tees, at);
}

/** These sets, each carrying the card it is scored on there. `all` is every set loaded: a course's card is read off one of its own. */
function onItsCard<T extends TeeWithCard>(here: T[], all: readonly T[], at: PlayedAt): T[] {
  const stored = (id: string | null | undefined): StoredCourse | null => {
    const tee = id ? all.find((t) => t.courseId === id) : undefined;
    return tee ? { id: tee.courseId, name: "", city: "", yards: "", pars: tee.course.pars, strokeIndex: tee.course.strokeIndex } : null;
  };
  const home = stored(at.event?.courseId);
  const unread = !!at.event?.courseId && !home;
  const card = courseForMatch(stored(at.match?.courseId), stored(at.stage?.courseId), {
    courseRef: home,
    course: "",
    city: "",
    customPars: unread ? "" : (at.event?.customPars ?? ""),
    customYards: "",
    customStrokeIndex: unread ? "" : (at.event?.customStrokeIndex ?? ""),
  });
  if (!card) return here;
  const scored = { pars: JSON.stringify(card.pars), strokeIndex: JSON.stringify(card.strokeIndex) };
  return here.map((t) => ({ ...t, pars: t.ownCard === false ? "" : t.pars, course: scored }));
}

/**
 * The same, for a ROSTER with no round in hand (the flights, the event-wide figures): every set is kept, since none
 * is at the wrong course, and those at the tournament's own course carry the card the tournament is scored on.
 *
 * NAMING NO COURSE, AND KEEPING NO SET (`keepsNoSet`; the Golf Product Lead, 23 Dec 2026, "roster tees keeps no set"): the kept card
 * belongs to the course with no tees and prices no set, ever. Every set comes back as loaded, on its own course's card: 20.6 naming
 * Blue 74.9 / 137 at a par-72 course is 28, the figure a round there gives him, never 29 off the kept par 71. A card TYPED for a
 * tournament that does keep a set is still the card its sets are priced on (H13-3, H13-4).
 */
export function teesForRoster<T extends TeeWithCard>(tees: readonly T[], event: PlayedAt["event"]): T[] {
  if (!event?.courseId && keepsNoSet(event)) return [...tees];
  const home = event?.courseId ?? null;
  const scored = onItsCard(tees.filter((t) => home === null || t.courseId === home), tees, { stage: null, event });
  const atHome = new Map(scored.map((t) => [t.id, t]));
  return tees.map((t) => atHome.get(t.id) ?? t);
}

/**
 * The par these tees' Course Handicap is worked from: THE CARD'S (`scoredCardPar`), the set's own
 * card where it has one, else the course's (`teeCard`), the typed `Tee.par` only where neither is usable. A nine halves it in `nineHoleTee`, as it
 * halves the Course Rating: the app holds no nine-hole ratings, so a nine is CR / 2, the 18-hole
 * slope and the card's par / 2 (the Golf Pro's follow-up (a); a par-71 card gives 35.5).
 *
 * Rounds whose handicaps were FROZEN before this change keep what they were frozen with: the
 * Golf Pro's follow-up (b), nothing re-scores them. `frozenParNotice` tells the committee.
 */
export function cardParOf(tee: { par: number; pars: string | readonly number[]; course: { pars: string } }): number {
  // The set's own card first (`Tee.pars`, a JSON string on a row, already resolved on a `TeeView`), then the course's.
  const own = typeof tee.pars === "string" ? parseHoleArray(tee.pars) : tee.pars;
  return scoredCardPar(teeCard(own, parseHoleArray(tee.course.pars)), tee);
}

/** The tees for a round, with the holes actually being played accounted for. */
export function teeRatingFor(
  tee: { courseRating: number; slopeRating: number; par: number; pars: string; course: { pars: string } } | null,
  holes: number,
): TeeRating | null {
  if (!tee) return null;
  const full: TeeRating = {
    courseRating: tee.courseRating,
    slopeRating: tee.slopeRating,
    par: cardParOf(tee),
  };
  return holes === 9 ? nineHoleTee(full) : full;
}

/**
 * Every player's strokes for a round.
 *
 * `defaultTeeId` is the round's tees, used for anyone who hasn't been put on a
 * specific set — which is most fields most of the time. A player's own teeId
 * wins, because mixed tees are the case that makes this whole calculation
 * necessary.
 */
export async function handicapsForRound(
  eventId: string,
  holes: number,
  defaultTeeId: string | null,
  /** Where it is played; the tournament's own course and card are read here. Required: a round away from home is priced there. */
  round: Omit<PlayedAt, "event">,
  allowancePct = 100,
): Promise<PlayerHandicap[]> {
  const [players, everySet] = await Promise.all([
    prisma.player.findMany({
      where: { eventId, status: "confirmed" },
      // groupId comes too, because a flight can claim a set of tees and the
      // player inherits it — that is how a club championship expresses three
      // divisions off three tees without 120 separate decisions.
      select: { id: true, name: true, handicap: true, handicapType: true, teeId: true, groupId: true, gender: true },
      orderBy: { seed: "asc" },
    }),
    prisma.tee.findMany({
      // This club's tees only. An unscoped read let a player's teeId resolve
      // to another organization's rating, quietly changing their handicap.
      where: { course: playedOnBy(eventId) },
      include: TEE_CARD,
      orderBy: [{ position: "asc" }],
    }),
  ]);

  /**
   * The competition's tee policy, read here rather than threaded in.
   *
   * This function already knows the event, so asking callers to pass the
   * policy would be a check every one of them has to remember — and one that
   * forgets it scores a single-tee competition off whatever tees players
   * happen to have on their records, with nothing on screen wrong.
   */
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { teePolicy: true, defaultTeeId: true, ...EVENT_CARD },
  });
  const policy = event?.teePolicy ?? "own";
  const at: PlayedAt = { ...round, event };
  const teeById = new Map(teesForRound(everySet, at, [defaultTeeId]).map((t) => [t.id, t]));

  // Which tees each flight claims. Read once for the round, not per player.
  const flights = await prisma.group.findMany({
    where: { eventId },
    select: { id: true, teeId: true },
  });
  const flightTee = new Map(flights.map((g) => [g.id, g.teeId]));

  /**
   * Which sets are at the course this round is played on.
   *
   * The course it names (`courseIdPlayed`); where none is named, the one its
   * tee is at.
   *
   * A stored `Player.teeId` names a row on one course, and a tournament can be
   * played on several. Honouring it at another venue does not give a stale
   * answer, it gives a slope and a course rating from somewhere else.
   */
  const playingAt = courseIdPlayed(at) ?? (defaultTeeId ? teeById.get(defaultTeeId)?.courseId : undefined);
  const onThisCourse = (id: string) => {
    if (!playingAt) return true;
    return teeById.get(id)?.courseId === playingAt;
  };
  // The ladies' set at the course being played — the same rung `courseHandicapMap` reads, a women's set the round's chain
  // names being the one a woman plays (H13-10) where it is the round's set.
  const named = chosenTeeFor(
    [...teeById.values()],
    { matchTeeId: round.match?.teeId, stageTeeId: round.stage?.teeId, eventDefaultTeeId: event?.defaultTeeId },
    playingAt ?? null,
  );
  const ladies = ladiesTeeOn(teeById, playingAt, named === defaultTeeId ? named : null);

  return players.map((p) => {
    const tee =
      teeById.get(
        teeIdFor(
          policy,
          p.teeId,
          flightTee.get(p.groupId ?? "") ?? null,
          defaultTeeId,
          onThisCourse,
          ladiesTeeFor(p.gender, ladies),
        ),
      ) ?? null;
    const rating = teeRatingFor(tee, holes);
    // Index and rating are each converted to the holes being played, once.
    // The old conversion only handled stored 9-hole indexes; an ordinary
    // 18-hole index in a 9-hole round was never halved and got double strokes.
    const index = indexForHoles(p.handicap, p.handicapType, holes);
    const e = explainHandicap(index, rating, allowancePct);
    return {
      playerId: p.id,
      name: p.name,
      index,
      courseHandicap: e.courseHandicap,
      teeName: tee?.name ?? "",
      rated: e.rated,
      detail: e.detail,
    };
  });
}

/**
 * The tees a ROSTER is shown on, with no round in hand.
 *
 * The tournament's own choice, falling back to the club's first tee by
 * position. That fallback was previously the ONLY rule, written out as
 * `tees[0]?.id` at six separate call sites — so a club whose first set is
 * Blue scored every unassigned player off Blue even when the medal was off
 * the Whites, and no screen said so.
 *
 * One reader, because the fallback has to be identical everywhere: a path
 * that fell back differently would price the same player two ways in one
 * tournament.
 */
export function roundTeeId(
  tees: Array<{ id: string }>,
  configured: string | null | undefined,
): string | null {
  // Safe with the looser shape: the course passed is null, and a row that
  // holds only an id names no course either, so `defaultTeeFor` returns before
  // it reads a name or a rating and the first row stands. Whole rows that are
  // all at one course are answered by that course (H13-14).
  // THE FIRST ROW IS THIS QUESTION'S ONLY (19 Dec 2026): a round at no chosen course is never priced off it (`teeForPlay`).
  return teeForPlay(tees as TeeLike[], { eventDefaultTeeId: configured }, null) ?? tees[0]?.id ?? null;
}

/**
 * THE ROSTER'S SET (flights, registration, flights made by handicap: the event-wide figure, with no round in hand). `roundTeeId`,
 * except where the tournament keeps no set (`keepsNoSet`; the Golf Product Lead, 23 Dec, "Keeps no set", 4): then null, and the
 * roster is priced on the Handicap Index as it is, rounded once. Such a tournament has no one figure for all its rounds, and
 * another course's first set is the one figure that is certainly wrong: 20.6 was 26 there, where the rounds with no tees play 21.
 * A round's own figure is shown on that round's screens.
 */
export function rosterTeeId(
  tees: Array<{ id: string }>,
  event: { defaultTeeId: string | null; defaultTeeKept: boolean } | null | undefined,
): string | null {
  return keepsNoSet(event) ? null : roundTeeId(tees, event?.defaultTeeId);
}

/**
 * THE TEES A PARTICULAR ROUND IS PLAYED FROM — match, then round, then the
 * tournament's, then the first set on the course actually being played.
 *
 * The COURSE has walked match -> round -> event since the venue library was
 * built. The tees did not: they were an event-level answer with a flight and a
 * player layered on top, and nothing in between. Two consequences, both
 * measured rather than reasoned about:
 *
 *   a two-venue event   `roundTeeId` fell back to the first tee by position
 *                       across EVERY venue, and `teesForEvent` collects them
 *                       course by course. So a member-guest played over two
 *                       clubs scored day two off day one's slope and course
 *                       rating — a real number, from the wrong course, on a
 *                       card that named neither.
 *
 *   an open course      `nameMatchVenue` asks the scorer for the tees they
 *                       played off, validates them, CREATES the Tee row — and
 *                       then nothing pointed at it. The rating was collected
 *                       for a card it could not be used to score.
 *
 * The fallback is the part that matters most, because it is the one nobody
 * chooses. Scoping it to `courseId` means an unconfigured round is priced off
 * a set that is at least AT the course being played; the old one could not
 * promise that.
 *
 * `courseId` null means no course is named. A set somebody chose still answers, and so do the sets of an only course. Past those the
 * answer is null, NOT CHOSEN (19 Dec 2026): the first set in the list was a course nobody picked, and a net round was published and
 * scored off it. A roster with no round in hand keeps that last step for itself (`roundTeeId`).
 */
export function teeForPlay(
  /**
   * REQUIRED IN FULL, not `{ id }`, because the fallback below asks
   * `defaultTeeFor` — which sorts by name and prefers a rated set, so it needs
   * the ratings and the name to do either.
   *
   * A first draft declared `{ id; courseId? }` and cast to `TeeLike` at the
   * call. Every real caller passes whole rows so it worked, and the cast was a
   * lie the compiler had been told not to check: the unit fixture passed
   * `{ id, courseId }` and crashed on `localeCompare` inside the sort. Typed
   * honestly, the compiler finds a caller that cannot supply this instead of a
   * test finding it later — the same reason `courseHandicapMap` refuses to
   * default its policy argument.
   *
   * The half of the answer somebody chose is `chosenTeeFor`; the rest is the course's fallback.
   */
  tees: TeeLike[],
  chain: TeeChain,
  /** The course this round or match is played on, for the fallback. */
  courseId: string | null,
): string | null {
  const chosen = chosenTeeFor(tees, chain, courseId);
  if (chosen) return chosen;
  return fallbackTeeFor(tees, courseId);
}

/** The three rungs somebody may name a set on, most specific first. */
export interface TeeChain {
  /** The set this match was played from. Null falls through to the round. */
  matchTeeId?: string | null;
  /** The set this round is played from. Null falls through to the event. */
  stageTeeId?: string | null;
  /** The tournament's own choice. */
  eventDefaultTeeId?: string | null;
}

/**
 * THE SET SOMEBODY NAMED FOR THIS ROUND OR MATCH, of `teeForPlay`'s answer: the match's, the round's or the tournament's, each
 * only where it is on the course being played. Null where nobody named one there and the course's fallback decides. The
 * ladies' rung asks it (`ladiesTeeOn`, H13-10): a women's set named here is the one a woman plays.
 */
export function chosenTeeFor(tees: ReadonlyArray<{ id: string; courseId: string }>, chain: TeeChain, courseId: string | null): string | null {
  /**
   * Each rung is honoured only if it still EXISTS on this tournament's
   * courses. A tee that has been deleted, or that belongs to a venue this
   * round is no longer at, must not silently price the card — but it must not
   * break the round either, so the chain simply continues past it. Same rule
   * the configured event tee has always had, applied to every rung rather
   * than only the last.
   */
  const live = (id: string | null | undefined) => {
    if (!id) return null;
    const tee = tees.find((t) => t.id === id);
    if (!tee) return null;
    /**
     * AND ON THE COURSE BEING PLAYED, which is the half the paragraph above
     * promised in these words — "a tee that ... belongs to a venue this round
     * is no longer at must not silently price the card" — and did not do. `live`
     * checked EXISTENCE across every one of the tournament's venues, so a club
     * that had opened the tee setting once and picked its own whites priced
     * every away round off them: the rung was real, so the fallback that scopes
     * to `courseId` was never reached.
     *
     * Measured on the two-venue fixture in
     * `round-handicaps-follow-the-round-venue.audit.test.ts`: 18 where 7 is
     * right, on BOTH readers, which is why fixing the round-handicap screen
     * alone made it agree with a board that was also wrong.
     *
     * A null `courseId` means no round is in hand — the event-level screens,
     * pricing a roster rather than a card — and then there is no venue to be on
     * the wrong side of, so every rung is allowed through exactly as before.
     * The same escape, and the same wording, `courseHandicapMap` gives a caller
     * whose ratings carry no provenance.
     */
    if (!courseId) return id;
    return tee.courseId === courseId ? id : null;
  };
  return live(chain.matchTeeId) ?? live(chain.stageTeeId) ?? live(chain.eventDefaultTeeId);
}

/** The course's own answer where nobody named a set (`teeForPlay`'s second half). */
function fallbackTeeFor(tees: TeeLike[], courseId: string | null): string | null {
  /**
   * NO COURSE NAMED, AND EVERY SET IS AT ONE COURSE (H13-14). A tournament set up with
   * "Decide later" and given one venue names no course on itself or its rounds,
   * and every set here is at that venue. The card is already read from it
   * (`soleVenueCourse`) and so are its tees (`teesInPlayFor`), so its default
   * set is the round's. Taking the first row instead took an UNRATED set where
   * that came first, and the whole field played off bare indexes: 20.6 off
   * White 70.1 / 125 / par 71 is 22 and was given 21.
   */
  if (!courseId && tees.every((t) => t.courseId === tees[0]?.courseId)) {
    const only = defaultTeeFor(tees[0]?.courseId ?? null, tees);
    if (only) return only.id;
  }
  /**
   * Nobody chose, so the course decides — through `defaultTeeFor`, which is
   * the domain's answer to this exact question and was already being asked
   * elsewhere.
   *
   * A first draft filtered by course and took `[0]`, which is scoped correctly
   * and still a SECOND reader of "which set by default" — and the two
   * disagreed: `defaultTeeFor` prefers a RATED set over an unrated one, and
   * taking `[0]` does not. An unrated tee produces no course-handicap
   * conversion at all, so falling back to one silently prices the whole field
   * off raw indexes when a rated set was sitting behind it.
   *
   * A course that IS named and has no set answers null (H13-1): this said so and
   * still reached for another course's first set, so a round moved to a course
   * with no tees was played off the home club's slope and rating. No course
   * named, and several here, is null for the same reason.
   */
  return defaultTeeFor(courseId, tees)?.id ?? null;
}

/**
 * THE RATINGS MAP `courseHandicapMap` NEEDS, CARRYING THE PROVENANCE IT NEEDS TO
 * JUDGE A RUNG.
 *
 * Six call sites built this by hand and every one of them omitted `courseId`,
 * which `courseHandicapMap` reads — in its own words — as "a caller that supplies
 * ratings without a courseId cannot be judged, and must keep behaving exactly as
 * it did". So a stored `Player.teeId` from another venue resolved to a real
 * rating from the wrong club, while everybody with no stored tee beside them was
 * priced correctly, which is what made it invisible.
 *
 * One function, so a seventh caller cannot omit it by not knowing.
 *
 * AND THE PAR IS THE CARD'S (`cardParOf`): the par the holes are counted against, so the Course
 * Handicap, the strokes for tees of a higher par (Rule 6.2b) and the net all read one figure. With one
 * card per round every set on the course carries the same par, so 6.2b gives nothing by itself.
 */
export function teeRatingsOf(
  tees: readonly TeeWithCard[],
): Map<string, TeeRating & { courseId: string; gender: string | null }> {
  return new Map(
    tees.map((t) => [
      t.id,
      {
        courseRating: t.courseRating,
        slopeRating: t.slopeRating,
        par: cardParOf(t),
        courseId: t.courseId,
        // Whose card the set is rated for: the ladies' default reads it (`ladiesTeeOn`).
        gender: t.gender ?? null,
      },
    ]),
  );
}

/**
 * EVERY PLAYER'S COURSE HANDICAP FOR ONE ROUND — its tees, its course, its hole
 * count.
 *
 * Pure: the caller has already loaded the tees, the field and the flights, which
 * every one of them was doing anyway. It is here rather than in
 * `services/tournament.ts` because `tournament.ts` imports `teams.ts`, so the
 * dependency can only run this way — and because `teeForPlay`, the chain this
 * exists to make people walk, is three functions up in this same file.
 *
 * WHAT IT REPLACES, at six call sites: `teeSetupFor` — one `Event.defaultTeeId`
 * for the whole tournament — plus a ratings map with no `courseId`. Every one of
 * those six had the ROUND in hand; three take a `stageId` as a parameter. So the
 * defect was never a missing argument, it was a reader with the answer available
 * asking a cheaper question, and the fix is to make the correct question the
 * cheap one.
 *
 * Measured on the development database before the change: 5 of 34 seeded rounds
 * had these two answers picking a DIFFERENT SET OF TEES — the invitational's
 * evening nine at Ardmore priced off Braid Hollow's championship whites
 * (129/70.8 against 96/58.6), and four rounds of the demo event getting no tee
 * at all and so no conversion, where the board converts off a 133 slope.
 *
 * NOT MERGED WITH `loadEventState`, which resolves the same thing for the
 * boards. The two are pinned to each other by test instead, because two readers
 * that agree by construction agree whether or not they are right — see
 * CLAUDE.md on what consolidation takes away.
 */
/** A player as `roundCourseHandicaps` needs them: what decides their handicap, and their tees. */
export type FieldPlayer = Omit<IndexHolder, "flightTeeId" | "gender"> & { gender: string | null };
/** The columns that make one — select this rather than listing them, so a new one reaches every reader. */
export const FIELD_PLAYER = { id: true, handicap: true, handicapType: true, teeId: true, gender: true } as const;

export function roundCourseHandicaps(args: {
  /** This club's tees, whole rows — `teeForPlay`'s fallback sorts on name and rating — WITH their card (`TEE_CARD`). */
  tees: TeeWithCard[];
  /**
   * The field, without `flightTeeId`: this resolves that from `flightTeeOf`.
   * WITH `gender`, required: a woman with no set of her own and none from her
   * flight plays the course's ladies' set, and a reader whose query left the
   * column out would have her on the tournament's set while the board beside
   * it had her on her own.
   */
  players: readonly FieldPlayer[];
  /**
   * EVERYONE CONFIRMED IN THE TOURNAMENT — `confirmedField(eventId)`, or
   * `players` again where that is already all of them.
   *
   * Required, and not defaulted to `players`: the strokes for tees of a higher
   * par (Rule 6.2b) are a difference from the lowest par the FIELD is playing,
   * and five of this function's callers hand it part of a field — one pot, one
   * side, one match. A default would let each of them find its own lowest par
   * and disagree with the board by a stroke with nothing on any screen wrong.
   */
  field: readonly FieldPlayer[];
  /** `flightTeeByPlayer(eventId)`, so the `flight` policy has something to read. */
  flightTeeOf: Map<string, string | null>;
  /** The round. Null is honest — a stage that no longer exists prices off the event. */
  stage: { holes?: number | null; teeId?: string | null; courseId?: string | null } | null;
  event: ({ defaultTeeId?: string | null; teePolicy?: string | null } & NonNullable<PlayedAt["event"]>) | null;
  /**
   * THE FIXTURE, for the paths that price one match rather than a whole round.
   *
   * In a league with no fixed venue a pair says where they played at scoring
   * time and, since `Match.teeId` exists, off which tees — and that is a fact
   * about one pairing, not about the round the other nine matches are also in.
   * Omitted, a match resolves through its round exactly as before, so the common
   * case costs nothing. `loadEventState` keeps a separate per-match map for the
   * same reason; this is the same chain, walked once.
   */
  match?: { teeId?: string | null; courseId?: string | null } | null;
  /**
   * The hole count, when the caller has already decided it.
   *
   * `teamsForStage` is handed one by ITS caller and must keep using it — a side
   * handicap read out on the tee has to match the card the round is scored on,
   * and that caller knows about the nine-hole wrap. Omitted, the round's own
   * `holes` decides, which is what every other caller wants.
   */
  holes?: number;
}): CourseHandicaps {
  const { players, field, flightTeeOf, stage, event, match } = args;
  const at: PlayedAt = { match, stage, event };
  const chain: TeeChain = { matchTeeId: match?.teeId, stageTeeId: stage?.teeId, eventDefaultTeeId: event?.defaultTeeId };
  const tees = teesForRound(args.tees, at, [chain.matchTeeId, chain.stageTeeId, chain.eventDefaultTeeId]);
  const roundTee = teeForPlay(tees, chain, courseIdPlayed(at));
  return courseHandicapMap(
    players.map((p) => ({ ...p, flightTeeId: flightTeeOf.get(p.id) ?? null })),
    teeRatingsOf(tees),
    roundTee,
    args.holes ?? holesPlayed(stage?.holes ?? 18),
    event?.teePolicy ?? "own",
    field.map((p) => ({ ...p, flightTeeId: flightTeeOf.get(p.id) ?? null })),
    chosenTeeFor(tees, chain, courseIdPlayed(at)),
  );
}

/**
 * The tournament's confirmed field, as `roundCourseHandicaps` wants it for
 * `field` — for a caller that has only part of the field in hand.
 */
export async function confirmedField(eventId: string): Promise<FieldPlayer[]> {
  return prisma.player.findMany({
    where: { eventId, status: "confirmed" },
    select: FIELD_PLAYER,
  });
}

/**
 * Which tee each player is on, by name, for putting on a card.
 *
 * Every card — the printed one a group carries out, and the one on screen at
 * score entry — should say what each player is playing from, because that is
 * the thing a marker checks before anyone hits. Built on `handicapsForRound`
 * so the name on the card is the tee the round was actually SCORED from,
 * policy and all. A second resolution here would eventually print one tee and
 * score another, which is worse than printing nothing.
 *
 * Empty string for a player on no rated tee — the card then simply says
 * nothing rather than inventing a set.
 */
export async function teeNamesForRound(
  eventId: string,
  holes: number,
  defaultTeeId: string | null,
  round: Omit<PlayedAt, "event">,
): Promise<Map<string, string>> {
  const rows = await handicapsForRound(eventId, holes, defaultTeeId, round);
  return new Map(rows.map((r) => [r.playerId, r.teeName]));
}

/**
 * The competition's tee policy, for the paths that convert handicaps
 * themselves rather than going through `handicapsForRound`.
 *
 * One reader, so those paths cannot each decide the question differently.
 * Falls back to "own", which is the behaviour every tournament had before the
 * setting existed — a missing event must not silently make a field play off
 * one tee it never agreed to.
 */
export async function teePolicyFor(eventId: string): Promise<string> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { teePolicy: true },
  });
  return event?.teePolicy ?? "own";
}

/**
 * `teeMatcherFor` WAS HERE AND IS DELETED ON PURPOSE (2026-10-13).
 *
 * It turned what a golfer TYPED in "Preferred tee" into the set they play
 * from, for three entry doors — the public form, a member entering themselves
 * and adding a member from the roster — and each stored the answer as the
 * player's own tees, where it beat their flight's. Nobody on the committee had
 * decided it. The organizer decides the tees (`TEE_POLICY` in
 * `tournament-settings.ts`); the text is still kept on the entry as what the
 * golfer usually plays.
 */

/**
 * `teeSetupFor` WAS HERE AND IS DELETED ON PURPOSE.
 *
 * It read both tee questions at once — which set, and who decides — for paths
 * holding no event object, and the docstring's argument for pairing them was
 * sound. What it could not do was answer them for a ROUND: `defaultTeeId` came
 * out of `roundTeeId`, which is the tournament's own choice with no round and no
 * course in hand. Three callers used it and all three were pricing cards, so all
 * three priced an away round off the home club's slope.
 *
 * `roundCourseHandicaps` above answers both questions and the round's as well,
 * so keeping this would leave the wrong one one autocomplete away — which is how
 * six call sites came to ask it. `handicap-wiring.test.ts` and
 * `a-card-is-priced-by-its-own-round.test.ts` now hold the rule; this note holds
 * the reason, so that reintroducing it has to be a decision rather than a guess.
 */

export interface TeeView {
  id: string;
  courseId: string;
  /**
   * WHICH COURSE IT BELONGS TO, BY NAME.
   *
   * A tournament played over two venues offers both courses' sets in one
   * list, and clubs name their markers the same way — the demo data has
   * "Black" twice and "Green" three times across two courses. An id cannot
   * be read off a dropdown, so without this a reader picking "Black" has no
   * way to know whose.
   */
  courseName: string;
  name: string;
  gender: string;
  courseRating: number;
  slopeRating: number;
  par: number;
  /** The set's place in the course's order: the default tee is the first by it (WA-3). */
  position: number;
  rated: boolean;
  /**
   * The course's card as stored, so a view can be priced like a row (`TeeWithCard`): the Course
   * Handicap is worked from the par of the card the holes are scored on (`cardParOf`).
   */
  course: { pars: string; strokeIndex: string };
  /** Whether `pars` below is the set's own card, or the course's it fell back to. */
  ownCard: boolean;
  /** Per-hole data, falling back to the course's own where the tee has none. */
  pars: number[];
  yards: number[];
  strokeIndex: number[];
}

/**
 * The tees a tournament can be played from, with per-hole data resolved.
 *
 * A tee usually inherits the course's card and overrides only its ratings;
 * championship tees that genuinely play a different par or index carry their
 * own. Resolving it here means nothing downstream has to know the difference.
 */
export async function teesForEvent(eventId: string): Promise<TeeView[]> {
  const courses = await prisma.course.findMany({
    where: playedOnBy(eventId),
    include: { tees: { orderBy: [{ position: "asc" }, { name: "asc" }] } },
  });

  return courses.flatMap(teeViewsOf);
}

/** What `teesInPlayFor` reads for one tournament. */
export interface TeesInPlay {
  /** The sets its players are on. */
  tees: TeeView[];
  hasCourse: boolean;
  /** The players choose their own course. */
  open: boolean;
  /** The courses it is played on, by id, and every set on them. */
  venues: string[];
  sets: TeeView[];
  /** The course it is played at: its own, else its one venue. */
  courseId: string | null;
  /** The confirmed players: the set each names, and their flight's. */
  field: { teeId: string | null; flightTeeId: string | null; gender: string | null }[];
}

/**
 * THE TEES EACH TOURNAMENT'S FIELD IS ACTUALLY PLAYING, for several tournaments
 * in ONE batch (a handful of queries, however many tournaments).
 *
 * Resolved by `teeIdFor`, the one resolver, exactly as `handicapsForRound` does
 * per player: tournament policy, the flight's set, the ladies' set, the player's
 * own, then the round's default (`teeForPlay`). A tee nobody resolves to is not
 * in play, so an unrated set sitting unused on the course is not reported.
 * With nobody entered yet, the round's default set is the one in play.
 *
 * `courses` says whether a fixed course exists at all, which is what separates
 * "no tees are set up" from "players choose their own".
 *
 * With it, the rows `teesOwedFact` asks "did anybody CHOOSE these?" of (RD-39): every set on those courses, the
 * course the event is at, and what each confirmed player and their flight name. Read once, here, for both.
 */
export async function teesInPlayFor(
  events: readonly { id: string; teePolicy: string; defaultTeeId: string | null; courseId: string | null; courseMode: string }[],
): Promise<Map<string, TeesInPlay>> {
  const out = new Map<string, TeesInPlay>();
  if (events.length === 0) return out;
  const ids = events.map((e) => e.id);
  const [courses, players, groups] = await Promise.all([
    prisma.course.findMany({
      where: playedOnByAny(ids),
      include: {
        tees: { orderBy: [{ position: "asc" }, { name: "asc" }] },
        events: { where: { eventId: { in: ids } }, select: { eventId: true } },
        defaultFor: { where: { id: { in: ids } }, select: { id: true } },
      },
    }),
    prisma.player.findMany({
      where: { eventId: { in: ids }, status: "confirmed" },
      select: { eventId: true, teeId: true, groupId: true, gender: true },
    }),
    prisma.group.findMany({ where: { eventId: { in: ids } }, select: { id: true, teeId: true } }),
  ]);
  const flightTee = new Map(groups.map((g) => [g.id, g.teeId]));
  for (const e of events) {
    const mine = courses.filter((c) => c.events.some((x) => x.eventId === e.id) || c.defaultFor.some((x) => x.id === e.id));
    const views = mine.flatMap(teeViewsOf);
    const open = e.courseMode === "open";
    const playedCourse = e.courseId ?? (mine.length === 1 ? mine[0].id : null);
    const field = players
      .filter((p) => p.eventId === e.id)
      .map((p) => ({ teeId: p.teeId, flightTeeId: flightTee.get(p.groupId ?? "") ?? null, gender: p.gender }));
    const base = { hasCourse: mine.length > 0, open, venues: mine.map((c) => c.id), sets: views, courseId: playedCourse, field };
    if (views.length === 0) {
      out.set(e.id, { tees: [], ...base });
      continue;
    }
    const byId = new Map(views.map((t) => [t.id, t]));
    const like: TeeLike[] = views;
    // Not a round's price: a course with no sets of its own still lists the tournament's others, as it always has.
    const defaultTeeId =
      teeForPlay(like, { eventDefaultTeeId: e.defaultTeeId }, playedCourse) ?? roundTeeId(like, null);
    const playingAt = defaultTeeId ? byId.get(defaultTeeId)?.courseId : undefined;
    const onThisCourse = (id: string) => (playingAt ? byId.get(id)?.courseId === playingAt : true);
    const ladies = ladiesTeeOn(
      views.map((t) => [t.id, { courseId: t.courseId, gender: t.gender, courseRating: t.courseRating, slopeRating: t.slopeRating }] as const),
      playingAt,
      chosenTeeFor(like, { eventDefaultTeeId: e.defaultTeeId }, playedCourse),
    );
    const inPlay = new Set<string>();
    for (const p of field) {
      const id = teeIdFor(e.teePolicy, p.teeId, p.flightTeeId, defaultTeeId, onThisCourse, ladiesTeeFor(p.gender, ladies));
      if (id) inPlay.add(id);
    }
    if (inPlay.size === 0 && defaultTeeId) inPlay.add(defaultTeeId);
    out.set(e.id, { tees: views.filter((t) => inPlay.has(t.id)), ...base });
  }
  return out;
}

/**
 * ONE COURSE'S TEES, each with its card resolved — the rule `teesForEvent`
 * applies, for a reader that has the course and not a tournament (the setup
 * questionnaire shows the card before the tournament exists). One place, so
 * the card checked there is the card the round is scored off.
 */
export function teeViewsOf(c: {
  id: string;
  name: string;
  pars: string;
  yards: string;
  strokeIndex: string;
  tees: Array<{
    id: string;
    name: string;
    gender: string;
    courseRating: number;
    slopeRating: number;
    par: number;
    position: number;
    pars: string;
    yards: string;
    strokeIndex: string;
  }>;
}): TeeView[] {
  // parseHoleArray returns null for anything unparseable, and an empty array
  // is the honest representation of "no data" for every consumer here.
  const coursePars = parseHoleArray(c.pars) ?? [];
  const courseYards = parseHoleArray(c.yards) ?? [];
  const courseSi = parseHoleArray(c.strokeIndex) ?? [];
  return c.tees.map((t) => {
    const pars = parseHoleArray(t.pars) ?? [];
    const yards = parseHoleArray(t.yards) ?? [];
    const si = parseHoleArray(t.strokeIndex) ?? [];
    return {
      id: t.id,
      courseId: c.id,
      courseName: c.name,
      name: t.name,
      gender: t.gender,
      courseRating: t.courseRating,
      slopeRating: t.slopeRating,
      par: t.par,
      position: t.position,
      rated: isRated(t),
      course: { pars: c.pars, strokeIndex: c.strokeIndex },
      ownCard: pars.length > 0,
      pars: pars.length ? pars : coursePars,
      yards: yards.length ? yards : courseYards,
      strokeIndex: si.length ? si : courseSi,
    };
  });
}

/**
 * Whether a tournament is scoring net results off unrated tees.
 *
 * Worth surfacing rather than silently approximating: a club that has entered
 * its ratings expects them used, and one that hasn't should know its net
 * results are running on raw indexes.
 */
export async function unratedWarning(
  eventId: string,
  /**
   * EVERY ROUND, NOT A BASIS — and taking a single basis string is what the
   * defect was.
   *
   * This took `basis: string`, so its one caller had to reduce a tournament's
   * rounds to one answer, and reduced them to
   * `stages.find((s) => s.type === "Round Robin")?.scoringBasis ?? "gross"`.
   * Two ways that goes silent, and the fallback is the common one:
   *
   *   a net MEDAL           no Round Robin exists at all, so the fallback
   *                         "gross" wins and the banner never appears — and a
   *                         medal is the commonest tournament there is
   *   a MIXED tournament    a gross round robin beside a net medal answers
   *                         "gross" for the whole screen
   *
   * The banner is screen-level — one card at the top of the rounds screen
   * saying "Handicaps are approximate" — so the question it answers is "does
   * ANY round here score net", which no single round can answer. Asking the
   * rounds directly means a caller cannot reduce them wrongly, the shape
   * CLAUDE.md asks for: a rule enforced where the data is, not remembered at
   * each call site.
   *
   * THE TEST STAYS `!== "gross"`, AND A DRAFT OF THIS CHANGED IT TO
   * `isNetBasis`, WHICH WOULD HAVE BEEN A REGRESSION.
   *
   * `isNetBasis` is `basis === "net" || basis === "both"`. `setScoringBasis`
   * accepts FOUR values — `["gross", "net", "both", "stableford"]` — and the
   * development database holds 2 stableford rounds beside 22 net and 10 gross.
   * Stableford points are computed off a handicap, so a Stableford round needs
   * rated tees exactly as a net one does, and `isNetBasis` would have gone
   * silent on it. (The schema comment says `gross | net | both` and is stale;
   * the action is the authority.)
   *
   * So: warn unless EVERY round is gross. That keeps the old behaviour for a
   * fifth value added later, which is the direction to be wrong in here — see
   * the note on filtering below.
   *

   * NOT FILTERED TO PLAYING ROUNDS, deliberately. A cut carries a basis it
   * never scores, so including it can warn a club that did not strictly need
   * it — and that is the right direction to fail in. This is a WARNING, not a
   * refusal: an unnecessary one is a sentence to read, and a missing one is net
   * scores computed off raw indexes with nothing on screen to say so.
   */
  rounds: readonly { scoringBasis: string }[],
): Promise<string | null> {
  // Gross play needs no handicap at all, so nothing here matters to it.
  if (!rounds.some((r) => r.scoringBasis !== "gross")) return null;
  const tees = await teesForEvent(eventId);
  if (tees.length === 0) {
    return "No tees have been set up for this course, so net scores use each player's raw handicap index. Add a set of tees with its Course Rating and Slope to score properly.";
  }
  const unrated = tees.filter((t) => !t.rated);
  if (unrated.length === 0) return null;
  return `${unrated.map((t) => t.name).join(", ")} ${unrated.length === 1 ? "has" : "have"} no Course Rating or Slope, so players off ${unrated.length === 1 ? "it" : "them"} are scored on their raw index. That understates strokes on a hard course and overstates them on an easy one.`;
}

/**
 * ROUNDS FROZEN OFF THE TYPED TEE PAR, said to the committee and never re-scored (GP-1a; the Golf Pro's
 * follow-up (b)). A round whose handicaps were frozen by the old code (`frozenPar` null: the column records the card par a freeze worked from) was priced off `Tee.par`;
 * where that is not what the course's card adds up to, the strokes its field played off differ from
 * what the card's par gives today. The freeze is what they played off, so it stands; this only says so.
 * Rounds not yet frozen take the card's par by themselves. Read-only: nothing below writes.
 */
export async function frozenParNotice(eventId: string): Promise<string | null> {
  const frozen = await prisma.roundHandicap.findMany({
    // A committee's own figure is a whole number it chose, not worked from any par: left out.
    where: { eventId, frozen: { not: null }, frozenPar: null, override: null },
    select: { stageId: true },
    distinct: ["stageId"],
  });
  if (frozen.length === 0) return null;
  const [stages, event, tees] = await Promise.all([
    prisma.stage.findMany({ where: { id: { in: frozen.map((f) => f.stageId) } }, select: { courseId: true } }),
    prisma.event.findUnique({ where: { id: eventId }, select: { courseId: true } }),
    teesForEvent(eventId),
  ]);
  // The courses those rounds were played on; a round naming none was played on the tournament's.
  const courses = new Set(stages.map((s) => s.courseId ?? event?.courseId ?? null));
  const played = courses.has(null) ? tees : tees.filter((t) => courses.has(t.courseId));
  return frozenParWords(played.map((t) => ({ name: t.name, storedPar: t.par, cardPar: cardParOf(t) })));
}

/**
 * The same unrated-tee problem, as it affects the draw rather than the score.
 *
 * A handicap-balanced draw is balanced on Course Handicaps — so with no
 * ratings it is balanced on raw indexes instead, and the flights come out
 * subtly uneven with nothing on screen to say why. Distinct from
 * `unratedWarning`, which is about net *scoring*: this one fires regardless of
 * scoring basis, because the draw uses handicaps even in a gross event.
 */
export async function unratedFlightWarning(
  eventId: string,
  formationRule: string,
): Promise<string | null> {
  // Every rule that draws off handicaps — divisions and balanced as well as
  // the spread; this named the spread alone, and a medal starts on divisions.
  // Seeding, random and manual don't care what anyone plays off.
  if (!formationReadsHandicap(formationRule)) return null;
  const tees = await teesForEvent(eventId);
  if (tees.length === 0) {
    return "No tees have been set up, so flights are drawn on raw handicap indexes rather than Course Handicaps. Add a set of tees with its Course Rating and Slope for an even draw.";
  }
  const unrated = tees.filter((t) => !t.rated);
  if (unrated.length === 0) return null;
  return `${unrated.map((t) => t.name).join(", ")} ${unrated.length === 1 ? "has" : "have"} no Course Rating or Slope, so players off ${unrated.length === 1 ? "it" : "them"} are placed on their raw index. Flights will be slightly uneven.`;
}

/**
 * The tees each player's FLIGHT plays from, by player id.
 *
 * A club championship is one tournament off three sets — championship off the
 * blues, seniors off the whites, ladies off the reds. Expressing that per
 * player is 120 decisions nobody will make correctly; per flight it is three,
 * which is why `Group.teeId` and the `flight` tee policy exist.
 *
 * The policy was honoured on the printed card and the tee sheet, because those
 * read the group directly, and ignored by every scoring path — the flight's tee
 * lives on `Group.teeId` and not one of the eight callers of
 * `courseHandicapMap` ever joined it. So the whole field was scored off the
 * round's default set: a 12.0 index in the Ladies flight was given 12 strokes
 * off a neutral set instead of the ten she is owed off the reds, and the freeze
 * wrote that wrong number into history permanently.
 *
 * Two small reads rather than a join on every caller's own query, so a site
 * that supplies this cannot get it subtly different from the next one.
 * `IndexHolder.flightTeeId` is required, so the compiler is what makes every
 * caller reach for this.
 *
 * `db` is the caller's transaction where it has one (a freeze inside a join), so a player
 * created in it is seen.
 */
export async function flightTeeByPlayer(
  eventId: string,
  db: Pick<typeof prisma, "group" | "player"> = prisma,
): Promise<Map<string, string | null>> {
  const [flights, players] = await Promise.all([
    db.group.findMany({ where: { eventId }, select: { id: true, teeId: true } }),
    db.player.findMany({ where: { eventId }, select: { id: true, groupId: true } }),
  ]);
  const byGroup = new Map(flights.map((g) => [g.id, g.teeId]));
  return new Map(
    players.map((p) => [p.id, (p.groupId ? byGroup.get(p.groupId) ?? null : null)] as const),
  );
}

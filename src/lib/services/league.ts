import "server-only";
import { prisma } from "../db";
import { COURSE_REF, cleanNine, matchPlayCard, roundCard } from "./course-resolution";
import { playedOnBy } from "./courses";
import { matchHolesOffTheLow, type MatchBall } from "../domain/team";
import { holesPlayed, NO_PAR_STROKES, type CourseHandicaps } from "../domain/handicap";
import { effectiveCountBest, type MatchVenue } from "./teams";
import { matchSideBalls, STROKES_AS_PUBLISHED } from "./match-side-balls";
import { isNetBasis } from "../domain/match-entry";
import { matchPricing, playingHandicapInRound } from "../round-allowance";
import { courseIdPlayed, roundCourseHandicaps, flightTeeByPlayer, confirmedField, FIELD_PLAYER, TEE_CARD } from "./handicaps";
import { roundHandicapRows } from "./round-handicap";
import { playersInMatch, roundHandicapExactOf, roundParStrokesOf, type RoundHandicapRow } from "../domain/round-handicap";
import { hasLeftTheField } from "../domain/left-the-field";
import { isFinished } from "../domain/lifecycle-state";
import { completedBefore, LEAGUE_EVERY_MEETING_FROM, LEAGUE_GROSS_LEVEL_FROM, LEAGUE_OWN_TEES_FROM, LEAGUE_POINTS_TO_CLOSEOUT_FROM, MATCH_ENDINGS_FROM, SIDE_PAR_STROKES_FROM, type CompletedOn } from "../domain/rule-dates";
import {
  leagueHolesRuleFor,
  finishedPairingHoles,
  finishedPairingPoints,
  forfeitThatCounts,
  forfeitingSide,
  holesForTheTable,
  isLeaguePointsSystem,
  meetingPoints,
  meetingsIn,
  pairingSettled,
  type LeaguePointsSystem,
  type PairingResult,
  type PointsCorrection,
} from "../domain/league-meeting";
import { absenceOf, type Absence } from "../domain/absent-pair";
import { restingClub } from "../domain/league-draw";
import { unopposedThisWeek, type UnopposedPair } from "./league-unopposed";
import { countedHoles } from "../domain/match";
import { pairsWaiting } from "./league-seat";
import { matchStartsIn } from "../domain/match-start";
import { leaguePairingHoles } from "../domain/league-pairing-holes";
import { matchKeptBy } from "../domain/match-kept-by";
import { heldFromBoard, onBoard } from "../domain/board-hold";
import { readResultOnly } from "../domain/result-only";
import { needsTeams } from "../formats";
import { scoringFrom } from "./tournament";
import { tiebreakerLabel } from "../domain/types";
import { clubOrderNote, orderClubs, placeClubs, recordMeeting, type HeadToHead } from "../domain/league-order";
import {
  keptDecisionAwaitingReplay,
  needsPlayoffHole,
  playoffBracket,
  playoffChampion,
  splitSeason,
  standingDecision,
  type MeetingOutcome,
} from "../domain/league-playoff";

/** One meeting's outcome out of a round's list, either way round. */
function outcomeFor(round: readonly MeetingOutcome[], a: string, b: string) {
  return round.find(
    (o) => (o.clubA === a && o.clubB === b) || (o.clubA === b && o.clubB === a),
  );
}

/**
 * A WEEK OF AN INTERCLUB LEAGUE, READ OFF THE ROWS.
 *
 * Club teams, each fielding pairs, every pair playing a four-ball against an
 * opposing pair — several meetings at once on a shotgun, round robin over a
 * season. The golf is ordinary and already worked: this finds which pairs met,
 * scores each four-ball the way the app scores every other one, and adds the
 * results up to the clubs.
 *
 * THE CLUB IS A FLIGHT. `Group` is already the thing a club team is — named,
 * belonging to the tournament rather than a round, its roster is
 * `Player.groupId`, and it carries the optional captain the organizer appoints
 * in flights setup. `Team.clubGroupId` says which flight a weekly pair plays
 * for.
 *
 * THE MEETING IS DERIVED. Two pairs on one round playing for different clubs
 * ARE a meeting. Nothing stores a tie, which is why six pairings need no model
 * of their own and why a club can nominate different pairs every week without
 * anything being rebuilt.
 *
 * SCORED THROUGH THE SAME FUNCTIONS AS EVERY OTHER FOUR-BALL:
 * `matchSideBalls` for each side and `matchHolesOffTheLow` for who won the
 * hole, or the holes as they were tapped on a week kept that way
 * (`leaguePairingHoles`). A second opinion here is how a league table comes to
 * disagree with the scorecard a player is looking at.
 */

export interface LeaguePairing extends PairingResult {
  /** The match, and the two sides of it, for the desk that says who did not turn up (`markAbsentPair`). */
  matchId: string;
  aId: string;
  bId: string;
  /** Who did not turn up, while that is still the match's result (`absenceOf`), or null. */
  absence: Absence | null;
  /** The two sides, as they are named on the sheet. */
  aName: string;
  bName: string;
  /** The flights they play for. */
  clubA: string;
  clubB: string;
  clubAName: string;
  clubBName: string;
  /** Whether it is finished (`pairingFinished`): its points and holes count from then on, all at once. */
  finished: boolean;
  /**
   * What it puts into the meeting (`finishedPairingPoints`), side A first. The screen prints these, so its rows add
   * up to the meeting's total and the table moves with them.
   */
  points: [number, number];
  /** The corrected rules its points differ by, had they been worked out as they were before. */
  corrected: PointsCorrection[];
}

export interface LeagueMeeting {
  clubAId: string;
  clubBId: string;
  clubAName: string;
  clubBName: string;
  pointsA: number;
  pointsB: number;
  pairings: LeaguePairing[];
  /**
   * How many pairings this meeting SHOULD have, from the league's own setting,
   * and whether it has them.
   *
   * Six is a club's choice rather than a constant — some leagues play four,
   * some eight — so `Event.leaguePairs` carries it and zero means nobody has
   * said, in which case nothing is checked and `short` is false.
   *
   * It exists because being short is a state somebody has to ACT on: a captain
   * who has nominated five of six needs telling on Thursday afternoon, not
   * discovering it on the first tee, and no count of the rows can tell five
   * deliberate pairings from six with one missing.
   */
  expectedPairings: number;
  short: boolean;
  /**
   * The pairs that win here because the other club put up too few (ruling 10(a)), each with what its win pays.
   * `unopposedCounts` once it is in the totals above: from this meeting's first score, until when the missing pair may
   * still be named and the meeting drawn again.
   */
  unopposed: UnopposedPair[];
  unopposedCounts: boolean;
  /** Every four-ball had neither pair turn up: no result, and none still owed. It is played by neither club. */
  notPlayed: boolean;
  /**
   * Every pairing is finished (`pairingFinished`): a Nassau still playing its
   * back nine is not, nor is an unplayed card. One neither pair came to is not
   * waited for, as long as another was. The meeting is Played, has a
   * winner, asks for a play-off hole or sends a club through only once this is
   * true.
   */
  complete: boolean;
}

/*
 * ONE SIDE OF A LEAGUE PAIRING AS THE BALLS OF A MATCH, for `matchHolesOffTheLow`.
 *
 * This replaces a `cardFor` that built each side with `aggregateTeamCard` and
 * handed the two to `teamMatchHoles` — full allowance each, net better ball
 * against net better ball. That is the net MEDAL method and this is a MATCH;
 * the difference lands on the hardest holes, which the domain function sets
 * out with the measurement. A side with no scores yet yields balls of nulls
 * rather than nothing, so an unplayed pairing still reads as unplayed instead
 * of as a walkover.
 *
 * A SIDE THAT SHARES ONE BALL (foursomes, greensomes, Chapman, a scramble) is
 * ONE ball at the SIDE's playing handicap — Rules of Handicapping, Appendix C:
 * foursomes 50% of the partners' combined course handicaps, greensomes and
 * Chapman 60% of the lower and 40% of the higher, a scramble 35/15, 30/20/10
 * or 25/20/15/10 by the side's size, each taken of the UNROUNDED figures and
 * rounded once; the committee's own allowance or split, where the round has
 * one, in place of the Rule's, of the partners who play. That is
 * `sideHandicapFromPartners`, the one function the Teams screen, the board and
 * the stored result (`recomputeTeamMatch`) price such a side with.
 *
 * Until 2026-11-03 this priced the shared card the way it prices a four-ball
 * card — by its player — and a shared card has no player, so every side in a
 * league week played to one ball was priced at scratch (backlog J22). The
 * league table, its holes-won countback and the play-off seeding were decided
 * off nought while the side's own card, and the stored match, gave strokes.
 *
 * WHO HAS LEFT is said on every ball (`MatchBall.leftTheField`, FA1d), the
 * same as the stored match says it: a card whose player withdrew or was
 * disqualified is not waited on where it is blank, and a shared card has left
 * when every partner has. So a league week counting two, with a partner gone
 * after the turn, ends — it waited on that partner's blanks for ever.
 *
 * ONE BUILDER, SINCE FA1b (2026-12-08). This was `leagueSideBalls`, a second
 * copy of the balls `recomputeTeamMatch` builds for the stored match, and it
 * differed: it dropped `pickedUp`, so a pick-up read as a blank, and it made a
 * ball only of a card that existed, so a partner not yet entered left the side
 * a ball short (counting two, it LOST the hole) and a withdrawn low handicap
 * with no card dropped out of the low the strokes come off. Both now build a
 * side with `matchSideBalls` (match-side-balls.ts), so the same cards are the
 * same match in the league table and in the stored match.
 */

/**
 * The venue ONE league fixture is played at: its own tees, course and nine where it names any of them, else null, the week's.
 * Also null throughout a season COMPLETED before `LEAGUE_OWN_TEES_FROM` (rule-dates.ts): its table was published on the
 * week's strokes, is never stored, and a finished season does not change because the app did. One still in play, or
 * reopened, is priced right for every week of it, and its table says its points were corrected. `event` is REQUIRED.
 */
export function leagueFixtureVenue(match: MatchVenue & { nine: string }, event: CompletedOn): (MatchVenue & { nine: string }) | null {
  // "full" is the absence of a nine, not a choice of one (`nineForMatch`).
  if (!match.teeId && !match.courseId && cleanNine(match.nine) === "full") return null;
  if (completedBefore(event, LEAGUE_OWN_TEES_FROM)) return null;
  return { teeId: match.teeId, courseId: match.courseId, nine: match.nine, courseKept: match.courseKept };
}

/** One venue's prices: its course handicaps, and the round's rows as a match there reads them (`playersInMatch`). */
type PricedAt = { hcp: CourseHandicaps; rowOf: (playerId: string) => RoundHandicapRow | undefined };

export async function leagueMeetings(
  eventId: string,
  stageId: string,
  system: LeaguePointsSystem,
  matchBonus?: number,
): Promise<LeagueMeeting[]> {
  const [event, stage, sides, matches] = await Promise.all([
    /**
     * `COURSE_REF`, because a league is the thing that rotates venues.
     *
     * Without it `resolveCourse` never sees the linked course rows and falls
     * back to the free-text name on the event — so a league playing week three
     * at another club would be scored against the home card, allocating
     * strokes off the wrong stroke index. `course-by-id.test.ts` caught this
     * the first time this file was written, and CLAUDE.md records the same
     * defect having reached the birdie pots once already.
     */
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
    prisma.stage.findUnique({ where: { id: stageId } }),
    prisma.team.findMany({
      where: { eventId, stageId, clubGroupId: { not: null } },
      include: {
        club: { select: { id: true, name: true } },
        // Who is on the side, for a round played to a SHARED ball: its card
        // has no player, and its handicap is taken from the partners'.
        members: { select: { playerId: true, player: { select: { status: true } } } },
      },
    }),
    // In the order they were drawn. Unordered, a four-ball moved down the card whenever something was saved on it.
    prisma.match.findMany({ where: { eventId, stageId }, orderBy: [{ round: "asc" }, { id: "asc" }] }),
  ]);
  if (!event || !stage || sides.length === 0) return [];

  /**
   * THE CARD THIS WEEK IS PLAYED ON — the week's own course, then the club's.
   *
   * `COURSE_REF` above fixed half of this and its comment describes the other
   * half exactly: "a league is the thing that rotates venues". It makes
   * `resolveCourse` see the EVENT's linked course row; a league playing week
   * three at another club names that course on the WEEK, and `resolveCourse`
   * has never had a way to hear about it. So the round was still scored against
   * the home card — the very defect the block above says it closed.
   *
   * Scoped to courses attached to this event, the same guard every other
   * scoring path applies: a `courseId` is an id, and an id from somewhere else
   * must not resolve.
   */
  const weekVenue = stage.courseId
    ? await prisma.course.findFirst({ where: { id: stage.courseId, ...playedOnBy(eventId) } })
    : null;
  const card = roundCard(stage, event, weekVenue);
  /**
   * AND THE CARD ONE FIXTURE IS PLAYED ON, where it names its own course or nine (13 Dec 2026): its strokes fall on that
   * card's holes, as the stored result places them. The points read the fixture's tees and the week's card until then.
   */
  const ownVenueIds = [...new Set(matches.flatMap((m) => (m.courseId ? [m.courseId] : [])))];
  const ownVenues = new Map(
    (ownVenueIds.length ? await prisma.course.findMany({ where: { id: { in: ownVenueIds }, ...playedOnBy(eventId) } }) : []).map((c) => [c.id, c]),
  );
  const cardAt = (venue: ReturnType<typeof leagueFixtureVenue>) =>
    venue ? matchPlayCard({ match: ownVenues.get(venue.courseId ?? "") ?? null, round: weekVenue }, venue, stage, event) : card;
  const countBest = effectiveCountBest(stage.format, stage.countBest);

  const cards = await prisma.teamScorecard.findMany({ where: { eventId, stageId } });
  const players = await prisma.player.findMany({
    where: { eventId },
    select: FIELD_PLAYER,
  });

  /**
   * COURSE HANDICAPS, the way every other reader of this match prices it.
   *
   * This mapped playerId → `Player.handicap` — the roster INDEX — and applied
   * only the allowance: no slope/rating conversion, no per-week venue tee, no
   * frozen `RoundHandicap`. The stored result (`recomputeTeamMatch`), the
   * score-entry dots and the printed card all convert to the Course Handicap
   * first, so on any rated tee — every interclub venue — the league table was
   * scored off a different figure than the card the members played to, and
   * because the strokes are taken off the low and per hole the divergence lands
   * on the hardest holes. The exact 2026-08-12 defect `recomputeTeamMatch`
   * closed, reintroduced here when the method was swapped and the raw-index
   * source was kept "deliberately".
   *
   * Resolved for THIS WEEK'S venue (`stage.courseId`, which `cardForStage` read
   * above), through the same chain `recomputeTeamMatch` walks.
   */
  const teeRows = await prisma.tee.findMany({
    where: { course: playedOnBy(eventId) },
    include: TEE_CARD,
    orderBy: [{ position: "asc" }],
  });
  const teamFlightTee = await flightTeeByPlayer(eventId);
  const teamRound = await roundHandicapRows(eventId, stageId);
  const field = await confirmedField(eventId);
  /** One venue's course handicaps: the week's own (null), or the tees ONE fixture says it was played from. */
  const courseHcpAt = (match: MatchVenue | null): PricedAt => {
    // Each player as this fixture reads them: a week whose first card is in has frozen everybody at the WEEK's course.
    const priced = playersInMatch(players, (id) => teamRound.get(id), match, courseIdPlayed({ stage: stage ?? null, event: event ?? null }));
    const hcp = roundCourseHandicaps({
      tees: teeRows,
      players: priced.players,
      field,
      flightTeeOf: teamFlightTee,
      match,
      stage,
      event,
      holes: card.pars.length,
    });
    return { hcp, rowOf: priced.rowOf };
  };
  const handicapOf = new Map(players.map((p) => [p.id, p.handicap]));
  /** What a player plays off this week: the frozen round handicap if one was
   *  taken, else the Course Handicap, and only the raw index as a last resort;
   *  then the round's allowance and the strokes for the pars, as the board.
   *  Asked only of a card that belongs to ONE player — a side's shared ball is
   *  priced from its partners in `matchSideBalls`. A two-ball round's one card
   *  for the side (gross only) has no player either, and plays off nothing. */
  const playsOffAt = ({ hcp: courseHcp, rowOf }: PricedAt, round: typeof stage) => (id: string): number =>
    playingHandicapInRound(round, rowOf(id), {
      whole: courseHcp.get(id) ?? handicapOf.get(id) ?? 0,
      exact: courseHcp.exact(id) ?? handicapOf.get(id) ?? 0,
      parStrokes: id ? courseHcp.parStrokes(id) : NO_PAR_STROKES,
    });
  /** The same player's figure BEFORE any allowance, for a side's share of it
   *  (Rules of Handicapping, Appendix C): frozen, then the committee's, then
   *  the Course Handicap — the chain `recomputeTeamMatch` walks. */
  const exactAt = ({ hcp: courseHcp, rowOf }: PricedAt) => (id: string): number =>
    roundHandicapExactOf(
      rowOf(id),
      courseHcp.get(id) ?? handicapOf.get(id) ?? 0,
      courseHcp.exact(id) ?? handicapOf.get(id) ?? 0,
    );

  const sideById = new Map(sides.map((s) => [s.id, s]));

  // How the week is kept decides where a four-ball's holes are read from: tapped, or worked from the cards.
  const keptBy = matchKeptBy(stage);
  const anyCardEntered = (balls: MatchBall[]): boolean =>
    balls.some((b) => b.strokes.some((s) => s != null) || (b.pickedUp ?? []).some(Boolean));

  /**
   * EACH FIXTURE OFF THE TEES IT WAS PLAYED FROM (12 Dec 2026). A pair names its
   * own course and set (`nameMatchVenue`) and the stored result is priced off
   * them; this read gave the week's strokes instead, so the points could go to
   * the side that lost on its own card. Points are worked out on every read, so
   * a season completed before that day keeps the week's (`leagueFixtureVenue`).
   */
  const weekHcp = courseHcpAt(null);

  /** A gross week gives no strokes (`matchSideBalls`), except in a season completed before 12 Dec 2026, whose table gave them. */
  const strokesGiven = completedBefore(event, LEAGUE_GROSS_LEVEL_FROM) ? STROKES_AS_PUBLISHED : undefined;

  /**
   * A side sharing one ball takes the strokes for the pars, and so does every side in a week left on points, whose holes are
   * won in net strokes all the same (`matchPricing`); but for the same kind of season.
   */
  const sidesTakePars = !completedBefore(event, SIDE_PAR_STROKES_FROM);
  const asAMatch = matchPricing(stage, event);

  const ballsFor = (teamId: string, at: PricedAt, given = strokesGiven, pars = sidesTakePars): MatchBall[] => {
    const side = sideById.get(teamId);
    const round = pars ? asAMatch : stage;
    // Every drawn partner a ball, with their pick-ups: the stored match's own builder.
    return matchSideBalls(
      round,
      cards.filter((c) => c.teamId === teamId),
      (side?.members ?? []).map((m) => ({
        playerId: m.playerId,
        exact: exactAt(at)(m.playerId),
        withdrawn: hasLeftTheField(m.player.status),
        parStrokes: pars ? roundParStrokesOf(at.rowOf(m.playerId), at.hcp.parStrokes(m.playerId)) : NO_PAR_STROKES,
      })),
      playsOffAt(at, round),
      given,
    );
  };

  /** How long the week is: its card's length, or the round's own where no course card is loaded yet (a tapped hole still counts). */
  const lengthOf = (on: { pars: readonly number[] }) => on.pars.length || holesPlayed(stage.holes);
  const roundClosed = stage.closedAt != null;
  const rule = leagueHolesRuleFor(event);
  const startOf = matchStartsIn(event, [stage], (id) => (sideById.get(id)?.members ?? []).map((x) => x.playerId));
  const pairings: LeaguePairing[] = [];
  for (const m of matches) {
    const a = sideById.get(m.teamAId);
    const b = sideById.get(m.teamBId);
    // Not league play: an individual fixture, or a side with no club.
    if (!a || !b || !a.club || !b.club) continue;
    const venue = leagueFixtureVenue(m, event);

    // Off the lowest handicap in the four, not each side's full-allowance
    // net — see `matchHolesOffTheLow`. This decides the match and the league
    // points, and nothing else: the week sheet's own figures come from
    // `week-view.ts`, which still reads `aggregateTeamCard`.
    //
    // A result in dispute is held: no holes, so no league points, until the
    // committee settles it (`heldFromBoard`, domain/board-hold.ts).
    const holesOff = (at: PricedAt, on: typeof card, given = strokesGiven, pars = sidesTakePars) => {
      if (heldFromBoard(m.scoreStatus)) return [];
      const [ballsA, ballsB] = [ballsFor(a.id, at, given, pars), ballsFor(b.id, at, given, pars)];
      return leaguePairingHoles({
        keptBy,
        stored: m.holes,
        holeCount: lengthOf(on),
        anyCardEntered: anyCardEntered(ballsA) || anyCardEntered(ballsB),
        fromCards: () => matchHolesOffTheLow(ballsA, ballsB, on.strokeIndex, on.pars.length, countBest),
      });
    };
    const ownHcp = venue ? courseHcpAt(venue) : weekHcp;
    const ownCard = cardAt(venue);
    const holes = holesOff(ownHcp, ownCard);
    const [clubA, clubB] = [a.club.id, b.club.id];
    const cardOf = (holes: PairingResult["holes"], startHole: number): PairingResult => ({
      parentA: clubA,
      parentB: clubB,
      holes: holesForTheTable(onBoard(m), holes, event),
      startHole,
      rule,
      roundClosed,
      forfeitedBy: forfeitingSide(onBoard(m)),
      weekHoles: lengthOf(ownCard),
      // Only while the holes in hand ARE the Final result's: a week read off its cards has none.
      resultOnly: readResultOnly({ holes, resultOnly: m.resultOnly }),
      resultsFinal: isFinished(event.status),
    });
    // A week goes off in a shotgun, so most of its four-balls do not start on the 1st.
    const played = cardOf(holes, startOf(m, holes).startHole);
    const points = finishedPairingPoints(played, system, matchBonus);
    // What it was worth before each rule was corrected, so the table can say which of them moved its points.
    const differs = (was: PairingResult) => finishedPairingPoints(was, system, matchBonus).some((p, i) => p !== points[i]);
    const corrected: PointsCorrection[] = [];
    if (played.startHole !== 1 && differs(cardOf(holes, 1))) corrected.push("play-order");
    if (differs({ ...played, holes })) corrected.push("no-show");
    if (played.resultOnly && rule === "to-the-closeout" && differs({ ...played, rule: "nines-wait" })) corrected.push("final-result");
    if (!isNetBasis(stage.scoringBasis) && strokesGiven === undefined) {
      const withStrokes = holesOff(ownHcp, ownCard, STROKES_AS_PUBLISHED);
      if (differs(cardOf(withStrokes, startOf(m, withStrokes).startHole))) corrected.push("gross");
    }
    if (sidesTakePars) {
      const without = holesOff(ownHcp, ownCard, strokesGiven, false);
      if (differs(cardOf(without, startOf(m, without).startHole))) corrected.push("side-pars");
    }
    if (venue) {
      const onTheWeeks = holesOff(weekHcp, card);
      if (differs(cardOf(onTheWeeks, startOf(m, onTheWeeks).startHole))) corrected.push("own-tees");
    }
    // Read beside the holes in hand, so a match scored since, on the cards or by a tap, says nothing of who was late.
    const marked = heldFromBoard(m.scoreStatus) ? null : absenceOf({ ...m, holes: JSON.stringify(holes) });
    const lapsed = marked !== null && marked.who !== "both" && marked.answer === "loses" && forfeitThatCounts(played, system) === null;
    pairings.push({
      ...played,
      matchId: m.id,
      aId: a.id,
      bId: b.id,
      absence: lapsed ? null : marked,
      finished: pairingSettled(played, system),
      points,
      corrected,
      aName: a.name,
      bName: b.name,
      clubA: a.club.id,
      clubB: b.club.id,
      clubAName: a.club.name,
      clubBName: b.club.name,
    });
  }

  const nameOfClub = new Map<string, string>();
  for (const p of pairings) {
    nameOfClub.set(p.clubA, p.clubAName);
    nameOfClub.set(p.clubB, p.clubBName);
  }

  const unopposed = await unopposedThisWeek(eventId, stage, event, { system, matchBonus });

  return meetingsIn(pairings).map(([clubAId, clubBId]) => {
    const own = pairings.filter(
      (p) =>
        (p.clubA === clubAId && p.clubB === clubBId) ||
        (p.clubA === clubBId && p.clubB === clubAId),
    );
    const scored = meetingPoints(own, system, matchBonus);
    const by = new Map(scored.map((s) => [s.teamId, s.points]));
    const expectedPairings = event.leaguePairs;
    const won = unopposed.filter((u) => u.clubId === clubAId || u.clubId === clubBId);
    // One answer for the meeting, and never the week's: every pair in `won` is of this meeting.
    const paid = won.some((u) => u.counts);
    const wins = (clubId: string) => (paid ? won.filter((u) => u.clubId === clubId).reduce((n, u) => n + u.points, 0) : 0);
    const neitherCame = own.filter((p) => p.absence?.who === "both").length;
    return {
      clubAId,
      clubBId,
      clubAName: nameOfClub.get(clubAId) ?? "—",
      clubBName: nameOfClub.get(clubBId) ?? "—",
      pointsA: (by.get(clubAId) ?? 0) + wins(clubAId),
      pointsB: (by.get(clubBId) ?? 0) + wins(clubBId),
      pairings: own,
      unopposed: won,
      unopposedCounts: paid,
      expectedPairings,
      // Zero means the league has not said, so nothing is checked. Only FEWER
      // is a problem: a meeting with an extra pairing is an organizer doing
      // something deliberate, and refusing it would be the app arguing with a
      // club about its own league.
      short: expectedPairings > 0 && own.length < expectedPairings,
      notPlayed: neitherCame === own.length && !paid,
      complete:
        own.every((p) => p.finished || p.absence?.who === "both") &&
        (neitherCame < own.length || paid),
    };
  });
}

export interface LeagueTableRow {
  clubId: string;
  name: string;
  points: number;
  /** Meetings this club has actually played, for "after six weeks". */
  played: number;
  /** Meetings won outright. A halved meeting counts to neither side. */
  won: number;
  /** Holes won and lost across every pairing — the committee's countbacks. */
  holesWon: number;
  holesLost: number;
}

export interface LeagueTable {
  rows: LeagueTableRow[];
  /**
   * Each row's place by the WHOLE order, the committee's chain included: shared only by clubs nothing separates. The
   * table itself shows a tie on points as shared; who won the league is decided here.
   */
  places: number[];
  /** What decided the order, in the committee's own words. */
  orderNote: string;
  /**
   * How many of the season's meetings have no result yet — one still out on
   * the course, one drawn and not played, and one in a week that has not been
   * drawn at all. Nought is a season that is over, and the only state in which
   * the order above is the order the play-offs are seeded in.
   */
  unsettled: number;
  /**
   * Which corrected rules changed the points on it, in a tournament begun
   * before the rule was (`LEAGUE_POINTS_TO_CLOSEOUT_FROM`; `MATCH_ENDINGS_FROM`
   * for a pair that did not turn up) and not completed before it; empty
   * for every other. The table says so in one line (`pointsCorrectedLine`),
   * because a club that read it last week will see it differ.
   */
  corrected: PointsCorrection[];
  /** A match won without being played is in the points above, its holes in no club's count: the table says so (`WALKOVER_NOTE`). */
  walkover: boolean;
}

/**
 * The tournament's team rounds, split into the season and the play-offs.
 *
 * One reader for the split, so the table, the draw and the bracket cannot
 * disagree about which week is the semi-final.
 */
export async function leagueSeason(eventId: string): Promise<{
  season: string[];
  playoffs: string[];
  size: number;
}> {
  const [event, stages] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePlayoffClubs: true } }),
    prisma.stage.findMany({
      where: { eventId },
      select: { id: true, format: true },
      orderBy: { position: "asc" },
    }),
  ]);
  const size = event?.leaguePlayoffClubs ?? 0;
  const teamRounds = stages.filter((s) => needsTeams(s.format)).map((s) => s.id);
  const { season, playoffs } = splitSeason(teamRounds, size);
  return { season, playoffs, size: playoffs.length > 0 ? size : 0 };
}

export interface LeaguePlayoffs {
  rounds: {
    stageId: string;
    name: string;
    meetings: ({ seedA: number; seedB: number; clubA: string; clubB: string } | null)[];
    /**
     * The meetings in this round that finished LEVEL and are waiting on a
     * play-off hole, as `[clubA, clubB]`. The screen asks the organizer who
     * won it; nothing advances until they say.
     */
    awaitingHole: [string, string][];
    /**
     * The meetings in this round whose committee decision a clear kept and whose
     * meeting is open again, as `[clubA, clubB]`: the decision applies once the
     * meeting has been played again, and the card says so.
     */
    keptDecisions: [string, string][];
    /**
     * What was DECIDED off the course in this round, and by whom — the
     * play-off holes and the committee overrides. Carried so every screen can
     * name it: a decision nobody can see is a decision that reads as the
     * app getting the bracket wrong.
     */
    decisions: Array<{
      clubA: string;
      clubB: string;
      winner: string;
      overrode: boolean;
      note: string;
      decidedBy: string;
    }>;
  }[];
  /** Club id to name, for everything above. */
  names: Record<string, string>;
  champion: string | null;
  /**
   * How many season meetings still have no result WHILE THE PLAY-OFFS HAVE NOT
   * BEEN DRAWN, or nought. Above nought, the first round printed here is where
   * the table stands today and not who is in it.
   *
   * The bracket is seeded from the table at every moment, which is right: a
   * league wants to see who would be through. It printed that with nothing to
   * say it was not settled — "Final: (1) Ardlui v Balfron (2)" over a league
   * in which nobody had played, the two clubs being first in the alphabet
   * (2026-10-13). Once the play-offs are drawn the meetings are real whatever
   * the season holds, so this is nought from then on.
   */
  provisional: number;
}

/**
 * THE PLAY-OFF BRACKET, as far as the results allow.
 *
 * SEEDED BY THE TABLE ITSELF, in the order the screen prints it — points,
 * then the committee’s own tiebreak chain (see `orderClubs`), then the name.
 * One order, so the club listed above another is the club seeded above it.
 *
 * Advanced by `meetingWinner`, which reads the play-off meetings that were
 * actually played. Null when the league has no play-offs.
 */
export async function leaguePlayoffs(
  eventId: string,
  system: LeaguePointsSystem,
  matchBonus?: number,
): Promise<LeaguePlayoffs | null> {
  const { playoffs, size } = await leagueSeason(eventId);
  if (size === 0) return null;

  const table = await leagueTable(eventId, system, matchBonus);
  const seeded = table.rows.map((r) => r.clubId);
  /**
   * The play-off holes the organizer has recorded, because a level meeting
   * is settled on the course and the app cannot see that happen.
   */
  const decided = await prisma.leaguePlayoffHole.findMany({
    where: { eventId, stageId: { in: playoffs } },
    select: {
      stageId: true, clubLowId: true, clubHighId: true, winnerId: true,
      overrode: true, note: true, decidedBy: true,
    },
  });
  const holeKey = (stageId: string, a: string, b: string) =>
    [stageId, ...[a, b].sort()].join(":");
  const decisions = new Map(
    decided.map((d) => [holeKey(d.stageId, d.clubLowId, d.clubHighId), d]),
  );

  const outcomes: MeetingOutcome[][] = [];
  for (const stageId of playoffs) {
    const played = await leagueMeetings(eventId, stageId, system, matchBonus);
    outcomes.push(
      played.map((m) => ({
        clubA: m.clubAId,
        clubB: m.clubBId,
        pointsA: m.pointsA,
        pointsB: m.pointsB,
        complete: m.complete,
        ...(() => {
          const d = decisions.get(holeKey(stageId, m.clubAId, m.clubBId));
          return {
            holeWinner: d?.winnerId ?? null,
            overrode: d?.overrode ?? false,
            note: d?.note ?? "",
            decidedBy: d?.decidedBy ?? "",
          };
        })(),
      })),
    );
  }

  const bracket = playoffBracket(seeded, size, outcomes);
  if (bracket.length === 0) return null;
  return {
    rounds: bracket.map((r, i) => ({
      stageId: playoffs[i],
      name: r.name,
      meetings: r.meetings,
      awaitingHole: r.meetings
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .filter((m) => needsPlayoffHole(m, outcomeFor(outcomes[i] ?? [], m.clubA, m.clubB)))
        .map((m): [string, string] => [m.clubA, m.clubB]),
      keptDecisions: r.meetings
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .filter((m) => keptDecisionAwaitingReplay(m, outcomeFor(outcomes[i] ?? [], m.clubA, m.clubB)))
        .map((m): [string, string] => [m.clubA, m.clubB]),
      decisions: r.meetings
        .filter((m): m is NonNullable<typeof m> => m !== null)
        .flatMap((m) => {
          // Said only while the meeting is over (`standingDecision`): after a clear it is arranged, not played.
          const d = standingDecision(m, outcomeFor(outcomes[i] ?? [], m.clubA, m.clubB));
          return d ? [{ clubA: m.clubA, clubB: m.clubB, ...d }] : [];
        }),
    })),
    names: Object.fromEntries(table.rows.map((r) => [r.clubId, r.name])),
    champion: playoffChampion(bracket, outcomes.at(-1) ?? []),
    provisional: (outcomes[0] ?? []).length === 0 ? table.unsettled : 0,
  };
}

/**
 * THE TABLE A LEAGUE ACTUALLY CARES ABOUT: where the clubs stand after N
 * weeks.
 *
 * It is the ONLY table that ranks sides across weeks. A pair is drawn afresh
 * for each round (every `Team` a screen creates carries its round's
 * `stageId`; the development database held no stage-less team on that day), so no identity survives from one week to the next for a
 * pair-level season to be kept on. The club does survive, because the club
 * is a flight. `domain/season.ts` was a pair-level season engine that no
 * screen ever called, and it was retired on 2026-09-27 for that reason.
 *
 * Every round, added together. A club that has not met anybody yet sits on
 * nothing rather than being absent, because a league table with a missing team
 * reads as a bug on a clubhouse screen.
 */
export async function leagueTable(
  eventId: string,
  system: LeaguePointsSystem,
  matchBonus?: number,
): Promise<LeagueTable> {
  /**
   * THE CLUBS ARE THE FLIGHTS — every one, including a club that has not
   * nominated a pair yet. The same list the team sheets and the draw use.
   *
   * This used to be "flights that field a side", to keep an ordinary
   * tournament's flights from reading as a league of four. The league is a
   * switch now (`Event.leaguePoints`) and the screen only asks when it is on,
   * so that filter only emptied the table — and with it the play-off seeding —
   * until the first pairs were in.
   */
  const clubs = await prisma.group.findMany({
    where: { eventId, stageId: null, isCarrier: false },
    select: { id: true, name: true },
    orderBy: { position: "asc" },
  });
  if (clubs.length === 0) return { rows: [], places: [], orderNote: "", unsettled: 0, corrected: [], walkover: false };

  /**
   * THE SEASON ONLY. A play-off meeting decides who goes through, not where
   * a club finished — counting it would let the semi-final reorder the very
   * table that seeded it.
   */
  const { season } = await leagueSeason(eventId);

  const points = new Map(clubs.map((c) => [c.id, 0]));
  const played = new Map(clubs.map((c) => [c.id, 0]));
  const won = new Map(clubs.map((c) => [c.id, 0]));
  const holesWon = new Map(clubs.map((c) => [c.id, 0]));
  const holesLost = new Map(clubs.map((c) => [c.id, 0]));
  const add = (m: Map<string, number>, id: string, n: number) => m.set(id, (m.get(id) ?? 0) + n);
  /** Who beat whom, for the head-to-head key. See `HeadToHead`. */
  const h2h: HeadToHead = new Map(clubs.map((c) => [c.id, new Map<string, number>()]));
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  // Every meeting between two clubs, added up (H8, F4): a season that goes round twice read only the last.
  const everyMeeting = !completedBefore(event ?? { status: "", completedAt: null }, LEAGUE_EVERY_MEETING_FROM);
  const met = (a: string, b: string, result: 1 | 0 | -1) => recordMeeting(h2h, a, b, result, everyMeeting);

  /**
   * A week of an N-club league is N/2 meetings, with one club sitting out when
   * N is odd. Counted so that the table can say how much of the season is
   * still to come — see `LeagueTable.unsettled`.
   */
  const meetingsAWeek = Math.floor(clubs.length / 2);
  let unsettled = 0;
  let walkover = false;
  const moved = new Set<PointsCorrection>();
  const byHoles = system === "holes" || system === "holes-and-match";

  for (const stageId of season) {
    const week = await leagueMeetings(eventId, stageId, system, matchBonus);
    unsettled += Math.max(0, meetingsAWeek - week.filter((m) => m.complete).length);
    for (const m of week) {
      add(points, m.clubAId, m.pointsA);
      add(points, m.clubBId, m.pointsB);
      if (m.unopposedCounts && m.unopposed.length > 0) {
        moved.add("unopposed");
        walkover = true;
      }
      /**
       * PLAYED IS A MEETING WITH A RESULT, not a meeting that was drawn.
       *
       * This counted every meeting `leagueMeetings` returned, and a meeting
       * exists from the moment a week is drawn — so on the Monday a secretary
       * drew Thursday's four-balls, every club in the league had "Played 1"
       * beside "Won 0" and no points, and a fixture list published three
       * weeks ahead read "Played 3" before a ball was struck. The pairs'
       * own table on the leaderboard said "P 0" of the same four-balls, with
       * a line under it: "A pairing nobody has started yet counts for neither
       * side." Two panels, one question, two answers. Read off a league built
       * for the purpose, 2026-10-13.
       *
       * Complete rather than started, to match `won` just below ("only once
       * it is over") and the play-off draw, which waits until "every meeting
       * before them has a result". The win-percentage countback divides one
       * by the other, so they have to count the same thing.
       */
      if (m.complete) {
        add(played, m.clubAId, 1);
        add(played, m.clubBId, 1);
      }

      /**
       * HOLES WON AND LOST, for the committee's countbacks — the same count
       * the points are made of, up to the closeout and once the four-ball is
       * finished (`finishedPairingHoles`), so the two can never disagree about
       * what happened on a hole or about when it counts.
       */
      for (const p of m.pairings) {
        const won = finishedPairingHoles(p, system);
        if (won.playedOn > 0 && byHoles) moved.add("to-the-closeout");
        for (const why of p.corrected) moved.add(why);
        if (forfeitThatCounts(p, system) && countedHoles(p.holes, p.startHole).every((h) => h === null)) walkover = true;
        const [home, away] = p.clubA === m.clubAId ? [won.a, won.b] : [won.b, won.a];
        add(holesWon, m.clubAId, home);
        add(holesLost, m.clubAId, away);
        add(holesWon, m.clubBId, away);
        add(holesLost, m.clubBId, home);
      }

      // Won outright, and only once it is over.
      if (m.complete && m.pointsA > m.pointsB) {
        add(won, m.clubAId, 1);
        met(m.clubAId, m.clubBId, 1);
      } else if (m.complete && m.pointsB > m.pointsA) {
        add(won, m.clubBId, 1);
        met(m.clubAId, m.clubBId, -1);
      } else if (m.complete) {
        met(m.clubAId, m.clubBId, 0);
      }
    }
  }

  /**
   * Most points first, then the COMMITTEE'S OWN CHAIN — the one set on
   * Scoring & rules and applied to players by `rankPlayers` (`level-places.ts`). The
   * league table used to go straight to the club's name, so a four-way tie
   * at the top of a twelve-club league seeded the play-offs alphabetically.
   *
   * The same order the play-offs are seeded in, so the row above a club is
   * the club seeded above it. A tie on POINTS still shows as a shared place
   * — `placesByValue` works that out on the points alone, as every other
   * board does — and the columns beside it say what separated them.
   */
  const chain = event ? scoringFrom(event).tiebreakers : [];
  const records = clubs.map((c) => ({
    clubId: c.id,
    name: c.name,
    points: points.get(c.id) ?? 0,
    played: played.get(c.id) ?? 0,
    won: won.get(c.id) ?? 0,
    holesWon: holesWon.get(c.id) ?? 0,
    holesLost: holesLost.get(c.id) ?? 0,
  }));
  const rows = orderClubs(records, chain, h2h);
  const places = placeClubs(records, chain, h2h).map(({ place }) => place);
  // One begun since never showed the old figures, so it has nothing to say: asked of each rule's own day.
  const began = (why: PointsCorrection) => (why === "no-show" || why === "final-result" ? MATCH_ENDINGS_FROM : LEAGUE_POINTS_TO_CLOSEOUT_FROM).getTime();
  const corrected = event ? [...moved].filter((why) => event.createdAt.getTime() < began(why)).sort() : [];
  return { rows, places, orderNote: clubOrderNote(chain, tiebreakerLabel), unsettled, corrected, walkover };
}

/**
 * THE LEAGUE'S WEEKS IN THE ORDER THEY ARE PLAYED, play-offs after the season, and which of them are over: closed by the
 * organizer, or drawn with every meeting decided or never played. What a setting that "applies from that week on" asks.
 */
export async function leagueWeeks(eventId: string): Promise<{ id: string; over: boolean }[]> {
  const [{ season, playoffs }, event, stages] = await Promise.all([
    leagueSeason(eventId),
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, leagueMatchBonus: true } }),
    prisma.stage.findMany({ where: { eventId }, select: { id: true, closedAt: true } }),
  ]);
  const system = isLeaguePointsSystem(event?.leaguePoints) ? event.leaguePoints : "match";
  const closed = new Set(stages.filter((s) => s.closedAt !== null).map((s) => s.id));
  const weeks: { id: string; over: boolean }[] = [];
  for (const id of [...season, ...playoffs]) {
    const held = closed.has(id) ? [] : await leagueMeetings(eventId, id, system, event?.leagueMatchBonus);
    weeks.push({ id, over: closed.has(id) || (held.length > 0 && held.every((m) => m.complete || m.notPlayed)) });
  }
  return weeks;
}

/** THE WEEK'S PAIRS WAITING FOR AN OPPONENT, by id, for its team sheets (`pairsWaiting`, ruling 12). */
export async function leaguePairsWaiting(eventId: string, stageId: string): Promise<string[]> {
  const [{ season }, event, stage] = await Promise.all([
    leagueSeason(eventId),
    prisma.event.findUnique({ where: { id: eventId }, select: { leaguePoints: true, leagueMatchBonus: true, leaguePairs: true, status: true, completedAt: true } }),
    prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { id: true, holes: true, closedAt: true } }),
  ]);
  if (!event || !stage || !isLeaguePointsSystem(event.leaguePoints)) return [];
  const wins = await unopposedThisWeek(eventId, stage, event, { system: event.leaguePoints, matchBonus: event.leagueMatchBonus });
  return pairsWaiting(eventId, stage, season, new Set(wins.map((u) => u.teamId)));
}

/**
 * THE CLUB RESTING THIS WEEK, by name, or null (ruling 10(b)): in a league of an odd number one club plays nobody and
 * gets nothing, and the week's page says which, before the draw and after it. A play-off week rests nobody.
 */
export async function leagueRestingClub(eventId: string, stageId: string): Promise<string | null> {
  const [{ season }, clubs, matches] = await Promise.all([
    leagueSeason(eventId),
    prisma.group.findMany({
      where: { eventId, stageId: null, isCarrier: false },
      select: { id: true, name: true },
      orderBy: { position: "asc" },
    }),
    prisma.match.findMany({ where: { eventId, stageId }, select: { teamAId: true, teamBId: true } }),
  ]);
  const sides = await prisma.team.findMany({
    where: { eventId, id: { in: matches.flatMap((m) => [m.teamAId, m.teamBId]).filter(Boolean) } },
    select: { clubGroupId: true },
  });
  const playing = new Set(sides.flatMap((s) => (s.clubGroupId ? [s.clubGroupId] : [])));
  const resting = restingClub(clubs.map((c) => c.id), season.indexOf(stageId), playing);
  return clubs.find((c) => c.id === resting)?.name ?? null;
}

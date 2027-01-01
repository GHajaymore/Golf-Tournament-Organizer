import { hasLeftTheField } from "../domain/left-the-field";
import "server-only";
import { cache } from "react";
import { chosenTeeFor, courseIdPlayed, rosterTeeId, teeForPlay, teeRatingsOf, teesForRoster, teesForRound, TEE_CARD, type PlayedAt, type TeeChain } from "./handicaps";
import { playedOnBy } from "./courses";
import { matchIsDone } from "../domain/absent-pair";
import { boardKindForRound, hasKnockoutStage, isHeadToHead, isKnockoutRound, isPlayingRound, isStructuralStage, roundIsStroke, seededFromQualifiers } from "../stage-types";
import { qualifyingRoundOf } from "../domain/qualifying-round";
import {
  playersInMatch,
  roundHandicapKey,
  rowForMatch,
  type MatchPlace,
  type RoundHandicapRow,
} from "../domain/round-handicap";
import { carryUnitsCompatible, standingsUnit, type StandingsUnit } from "../format-chain";
import { boardKind, isManualFormat, needsTeams, stablefordTableFor, type BoardKind } from "../formats";
import { courseCalled, COURSE_REF, countbackCardsFor, roundCard } from "./course-resolution";
import {
  strokeCutOutcome,
  roundRobinCutOutcome,
  roundHasSomethingToCutOn,
  cutLineRows,
  cutTieRuleOf,
  cutTieDecisionsOf,
  currentRoundCutOf,
  fieldEnteringRound,
  type CutCandidate,
  type CutTie,
} from "../domain/cut";
import { roundLabel, roundKicker } from "../domain/round-label";
import { boardWaitsWords, nobodyDrawnWords, noNetOrderWords, whyNoStrokes, type BoardsNotWorkedOut, type NetSkinsNotWorkedOut, type WaitingRound, type WhyNoStrokes } from "../domain/board-without-an-index";
import { roundReadyForCut, cutProgress, cutFeederOf } from "../domain/cut-ready";
import { cutFieldOf, type CutMoment } from "../domain/cut-field";
import { aCutWasMadeBeforeTheKnockout, drawIsShortWords, flightsAsTheCutStands, whoMayBeDrawn, type DrawLine } from "../domain/who-may-be-drawn";
import { flightsAsOf } from "../domain/flights-then";
import { breakMatchTie, levelMatchSteps, parseMatchTiebreakers, type MatchTiebreakKey } from "../domain/match-tiebreak";
import type { PlayOffsOfRound } from "../domain/match-ending";
import { holesIn } from "../domain/match-started-from";
import { unitIsNet, toParOnBasis } from "../domain/ranked-score";
import { prisma } from "../db";
import { playingHandicapInRound, playingHandicapPartsInRound, sidesOfRound, matchPricing } from "../round-allowance";
import { sideCardState } from "../domain/side-card";
import { oneCardPerSide } from "../domain/team-entry";
import { eventRoundHandicapRows } from "./round-handicap";
import type { HandicapParts, TieWith } from "../domain/figure-working";
import {
  holeStrokesReceived, stablefordPointsForHole, modifiedStablefordForHole, allocationHoles } from "../domain";
import { skinsRoundClosed } from "../domain/skins";
import { saidPickedUp } from "../domain/card-points";
import { offersPickUp, pointsTableOf } from "../domain/points-table";
import { storedPickUpMarks } from "../domain/pick-up-mark";
import {
  aggregateStroke,
  chargedHoles,
  emptyAgg,
  noReturnRound,
  isRanked,
  netOf,
  type StrokeAgg,
  type StrokeCard,
} from "../domain/stroke-agg";
import { matchStrokeCards, withoutSupersededStrokeCards } from "../domain/match-cards";
import { roundsWithResultsFrom } from "../domain/rounds-with-results";
import { everyRoundCounts, keepsASeason } from "../domain/league-of";
import {
  // Imported under another name: this file's state also has a
  // `countbackBetween` (the report's "back 9" between two board rows), and a
  // local of that name would shadow the decision every board rank is read from.
  countbackBetween as countbackDecision,
  countbackStep,
  countbackStepWords,
  countbackCardOn,
  netCountbackMethodFor,
  fromTheOtherSide,
  compareOnBasis,
  levelOnBasis,
  countbackRoundsOver,
  countbackOnBoard,
  noCardToCountBack,
  type CountbackRounds,
  type RankingBasis,
} from "../domain/stroke-countback";
import { placesOnCountback, roundsOfTheCompetition, roundStandsAlone } from "../domain/round-competition";
import { boardRulesFor } from "../domain/board-rules";
import { BOARDS_NEED_AN_INDEX_FROM, completedBefore, LOWER_INDEX_FROM, ROUND_ROBIN_MOVES_ON_FROM, type CompletedOn } from "../domain/rule-dates";
import { inAPlayoff, playoffNote, readPlayoffs, settleFirstPlaces, settleHalvedFinal, type FirstPlace, type FlightPlayoff } from "../domain/first-place";
import { placesWithin } from "../domain/flight-places";
import { isBesideACup } from "../domain/default-board-is";
import { addedTogetherWith, isSingles, matchesAndCards, OVERALL_VIEW, overallHasItsOwnTable, overallRounds, ownRoundHeading, ownTotalHeading, ranksPlayersAlone, roundWithItsWay, totalNote, type OverallRounds } from "../domain/overall-rounds";
import { carriedInto } from "../domain/carry";
import { hasAStrokeTotal, type StrokeCardForTotal } from "../domain/stroke-total";
import { finalNote, HALVED_THE_FINAL, parseNamedPair, singleMatchIs, withTheFinal, type FinalResult } from "../domain/title-match";
import { reviewQueue, type ReviewQueue } from "../domain/review-queue";
import { bracketDraws, drawnDraws, myTie, openTieReport } from "../domain/my-tie";
import { levelAtEachLine } from "../domain/bracket-board-words";
import { lineupHidden } from "../domain/cup-lineup";
import { parseFlightPlan, planAgainstField, planWithoutLeavers, type FlightPlan } from "../domain/bracket-flights";
import { cardsIn, isFinished, isLaunched, resultsIn } from "../domain/lifecycle-state";
import { todayIso } from "../deadline";
import { clubDay, clubToday } from "../domain/club-clock";
import { zoneOfEventOn, zoneOfOrganization } from "./club-clock";
import type { LockDb } from "./tournament-facts";
import { drawWasEverPublished } from "./flights-fixed";
import { cleanIsoDate } from "../domain/round-dates";
import { drawnRoundRobinOfItsDay, roundIsFinished, roundIsUnderWay, roundsOfTheDay, roundTheFieldIsOn, type RoundPart } from "../domain/current-round";
import { pts as fmtPts, record as fmtRecord, diff as fmtDiff, placeOrdinal, listNames } from "../format";
import type { StandingRow } from "@/components/LeaderboardTable";
import {
  computeStandings,
  groupCutoff,
  qualificationBubble,
  cutLineTies,
  cutLineShape,
  buildBracket,
  drawBrackets,
  plateField,
  playersInDraw,
  drawIsPublished,
  drawTakesMorePlayers,
  knockoutPlacesRuleFor,
  vacateTitle,
  flightKind,
  knockoutProgress,
  isBracketMode,
  parseBracketDraw,
  roundRobinMatchCount,
  decidedOutcome,
  matchIsOver,
  resolveMatch,
  storedMatchIsOver,
  courseHandicapMap,
  type Player,
  type Match as DomainMatch,
  type ScoringRules,
  type RankedPlayer,
  type BracketView,
  lonePlayerIn,
  type BracketMode,
  tiebreakersFrom,
} from "../domain";
import type { Event, Player as DbPlayer, Group as DbGroup, Stage as DbStage, Match as DbMatch, Scorecard, TeamScorecard, MatchScorecard } from "@prisma/client";
import { playOrderCorrected, type MatchStart } from "../domain/match-start";
import { withMatchStarts } from "./match-start";
import { cleanSettings, allowsAutoConfirm, type TournamentSettings } from "../tournament-settings";
import { resolveAttendance, tracksPerRound, type AttendanceMode } from "../domain/attendance";
import { holesPlayed, type CourseHandicaps } from "../domain/handicap";
import { lowerIndexAfter, NO_FIGURE, type LowerIndexAfter } from "../domain/lower-index";
import { byHandicapThenEntry, qualifiedByHand } from "../domain/draw-seeding";
import { cardIsFinished, filledHoles } from "../domain/card-approval";
import { figureOnBasis, givesStrokes, isStablefordRound, valueOnBasis, weekBasis } from "../domain/week-basis";
import { isLeaguePointsSystem } from "../domain/league-meeting";
import { playoffHolesCanBe } from "../domain/league-playoff";
import { holesToComplete } from "../domain/completed-round";
import { isMatch, reviewsScores } from "../tournament-shape";
import { flightLabel } from "../domain/flight-label";
import { cardsOnBoard, heldFromBoard, onBoard } from "../domain/board-hold";
import { readResultOnly } from "../domain/result-only";
import { matchTableNotes } from "../domain/standings";
import { endCheckRule, matchSidesOf, sidesAgree } from "./attestation";

export type HoleResultArr = DomainMatch["holes"];

const AUTO_CONFIRM_MS = 24 * 60 * 60 * 1000;
export type ScoreStatus = "pending" | "confirmed" | "disputed" | "auto-confirmed";

/**
 * Effective confirmation status.
 *
 * `allowAutoConfirm` comes from the tournament's score-approval setting. When
 * an organizer signs off cards, a pending result stays pending however long it
 * sits — silently locking a score nobody reviewed is precisely what that
 * setting exists to prevent. Callers that genuinely have no settings to hand
 * default to false, so the safe reading is the one you get by forgetting.
 */
export function effectiveScoreStatus(
  m: { scoreStatus: string; scoredAt: Date | null },
  allowAutoConfirm = false,
): ScoreStatus {
  if (m.scoreStatus === "confirmed") return "confirmed";
  if (m.scoreStatus === "disputed") return "disputed";
  if (
    allowAutoConfirm &&
    m.scoreStatus === "pending" &&
    m.scoredAt &&
    Date.now() - new Date(m.scoredAt).getTime() > AUTO_CONFIRM_MS
  ) {
    return "auto-confirmed";
  }
  return "pending";
}

/** Read a tournament's settings off an Event row already in hand. */
export function settingsOf(event: Event): TournamentSettings {
  return cleanSettings(event);
}

export function scoringFrom(event: Event): ScoringRules {
  return {
    winPts: event.winPts,
    maxPerMatch: event.maxPerMatch,
    tiePts: event.tiePts,
    lossPts: event.lossPts,
    holeRatioPts: event.holeRatioPts,
    bonusPts: event.bonusPts,
    playPts: event.playPts,
    tiebreakers: tiebreakersFrom(event.tiebreakers),
  };
}

/**
 * A player as the table of match points and the draw see them.
 *
 * `handicap` here parts players level on points and nothing else, so it is the figure that does it: the Handicap Index,
 * from `lowerIndexAfter` (ruling 9, 14 Dec 2026). It was the rounded Course Handicap, and the cut compared the index.
 * Nothing is priced off it: a card asks `handicapFor`.
 */
function toDomainPlayer(p: DbPlayer, lowerIndex: number): Player {
  return {
    id: p.id,
    name: p.name,
    handicap: lowerIndex,
    seed: p.seed,
    groupId: p.groupId,
  };
}

/**
 * Whether anyone has written a score on this match yet.
 *
 * LOOSE ON PURPOSE, and the looseness is the whole point of keeping it
 * separate from the strict readings: one hole satisfies it. That is the right
 * question for "which round is this tournament on", where any evidence of play
 * moves the answer, and far too loose for anything that RELEASES something —
 * `roundMoneyIsFinal` and `storedMatchIsOver` both refuse it for that reason,
 * and `money-layout.ts` records the trap in its own words.
 *
 * It was also the test `matchProgress` called "complete" until that was
 * deleted on 2026-09-20 — see the note where it used to live, further down
 * this file. `matchSettled` is the surviving half and the rule itself;
 * `match-cards.audit.test.ts` asks it directly.
 */
/**
 * The holes on a card, as an array, with a bad row reading as an empty one.
 *
 * `hasAnyHole` answers "is there anything here", which is the only question
 * this file asked until a team round needed "how much of it is there" — a
 * side's card is RETURNED when every hole is accounted for, and that cannot be
 * decided without looking at the holes themselves.
 */
function parseHoles(holesJson: string): (number | null)[] {
  try {
    const holes = JSON.parse(holesJson) as (number | null)[];
    return Array.isArray(holes) ? holes : [];
  } catch {
    return [];
  }
}

export function hasAnyHole(holesJson: string): boolean {
  try {
    const holes = JSON.parse(holesJson) as HoleResultArr;
    return Array.isArray(holes) && holes.some((h) => h !== null);
  } catch {
    return false;
  }
}

/**
 * Whether a match has a result — by card OR by forfeit.
 *
 * A forfeited match has no holes at all, and every "is this round finished"
 * test in the app was reading holes. So a conceded match looked permanently
 * unplayed: `currentRoundIndex` pinned the tournament on that round FOREVER,
 * a fully played round after it became invisible on every screen, and round
 * progress stopped one short of the total.
 *
 * That is the same "live forever" failure the forfeit feature was built to
 * remove, arriving through the feature itself. A result is a result however it
 * was arrived at, which is what this function exists to say.
 */
export function matchSettled(m: { holes: string; forfeitedBy?: string | null }): boolean {
  return !!m.forfeitedBy || hasAnyHole(m.holes);
}

/**
 * Which round is being played now, as an index into the Round Robin stages.
 *
 * The earliest generated round that is not over, every match of it decided
 * (`matchIsDone`), or closed; and the next one once more than half its matches
 * have begun, so a match never finished holds nobody. It is the rule a day with
 * several rounds is read by (`roundTheFieldIsOn`). With every match over and the
 * round not closed, it waits for the next round's own day, if that is still to
 * come. -1 when no round has been generated at all.
 *
 * It left Round 1 when the last of its matches had ONE HOLE in (F-RR-NEXT): the
 * table went to Round 2's zeroes, and Score entry to Round 2, with everybody
 * still out on Round 1.
 *
 * "The latest round that has matches" looked equivalent and isn't. Every round
 * robin without a cut line is scheduled up front, in one pass, so a two-round
 * series has both rounds full of empty matches from the moment it is created —
 * and the latest of those is Round 2. Score entry opened on Round 2, the
 * dashboard called it the current round, the tee sheet said "no scores posted
 * yet", and the leaderboard and the printed standings showed its numbers: a
 * table of zeroes, with a fully played Round 1 one dropdown away. An organizer
 * reads that as scoring being broken, and from where they stand it is.
 *
 * Once every generated round is finished this lands on the last of them, so a
 * completed tournament still shows its final standings.
 */
/**
 * Which round a tournament with no Round Robin stages is on, read off the
 * calendar.
 *
 * The rule above needs matches to reason about, and a stroke-play league has
 * none — so the fallback was simply "the last playing round", which is right
 * for the one-round tournament this app started as and wrong for every league
 * since. A twelve-week league in week two opened every screen on week twelve:
 * an empty tee sheet, an empty card, and standings drawn from a round nobody
 * had played.
 *
 * The answer is the round most recently PLAYED, not the one coming next. The
 * day after a league night the organizer is entering scores and a player is
 * finishing a card, and both of those belong to the round just played; sending
 * them forward a week would put an unreturned card out of reach. Looking
 * forward is what the tee sheet and the availability card are for — and note
 * the player's "next round" there is deliberately a different question from
 * this one.
 *
 * SEVERAL ROUNDS ON THAT DAY are played in their order: the first one not
 * finished, or the next once more than half its field is out on it, so a card
 * that never comes in holds nobody (`roundTheFieldIsOn`,
 * `domain/current-round.ts`, where the rule and the 36-hole day it was written
 * for are told). With one round on the day, nothing is asked of its cards.
 *
 * Returns -1 when no round carries a date, which keeps every undated
 * tournament on exactly the behaviour it has always had.
 */
export function currentDatedRoundIndex(
  playRounds: Array<{ playedOn: string }>,
  /** The event's first day, or "": the day of a first round not dated on its own. */
  startOn: string,
  now: Date,
  /** Whether the round at this place is finished (`roundIsFinished`), and whether its field is out (`roundIsUnderWay`). */
  round: (index: number) => { finished: boolean; underWay: boolean },
): number {
  // Today counts as played: a round is "current" from the moment it starts,
  // not from the day after.
  const day = roundsOfTheDay(playRounds, startOn, todayIso(now));
  if (day.length > 0) return roundTheFieldIsOn(day, round);
  // Before the season opens there is nothing played, and the round everyone is
  // preparing for is the first — never the last.
  const firstDated = playRounds.findIndex((r) => cleanIsoDate(r.playedOn) !== "");
  /**
   * …AND THE FIRST ROUND, not the first DATED one (2026-10-16). With an
   * undated Round 1 above Rounds 2 and 3 on 7 and 14 November — exactly what
   * adding a dated pair under an existing round produces — this answered
   * Round 2, so before a ball was struck the app took Round 2 as the one being
   * played and Rounds & formats chipped Round 1 "Played". A date not yet come
   * says nothing about an earlier round with no date at all; -1 hands the
   * question to the cards (`currentPlayedRoundIndex`), which fall back to the
   * first round.
   */
  return firstDated > 0 ? -1 : firstDated;
}

/**
 * Which round an UNDATED tournament is on, read off the cards.
 *
 * The rule above needs dates. The one below it needs matches. A stroke-play
 * tournament with neither — which is most of them, because a date is optional
 * and a medal round has no matches — fell through both to "the last playing
 * round", and the comment there called that "all there is to go on". It is
 * not. THE CARDS SAY WHICH ROUND IS BEING PLAYED, and they are already loaded.
 *
 * Sunday morning of a two-round club championship, nobody having teed off yet:
 * the app said Round 2. A player opening the app was shown Round 2's tee sheet
 * — which is unpublished on Saturday, so most saw nothing at all, and those in
 * a club that had drawn both rounds saw the wrong tee time and the wrong
 * playing partners. Not a blank screen with a message: a confident, specific,
 * wrong answer, on the one morning of the year it matters.
 *
 * The same shape as the two rules it sits with — the last round with evidence
 * of play, falling back to the FIRST rather than the last when there is none.
 * A round with a card started on it is being played or has just been played;
 * either way that is where score entry and a player's own card belong, and
 * looking forward is the tee sheet's job rather than this one's.
 *
 * Both sources, because a round can be scored either way: scorecards for
 * stroke play, the matches themselves for pairings that are not round robin
 * (a bracket, a knockout) and so are invisible to `currentRoundIndex`.
 */
export function currentPlayedRoundIndex(
  playRounds: Array<{ id: string }>,
  cards: Array<{ stageId: string | null; strokes: string }>,
  matches: Array<{ stageId: string; holes: string }>,
): number {
  if (playRounds.length === 0) return -1;
  const started = new Set<string>();
  for (const c of cards) if (c.stageId && hasAnyHole(c.strokes)) started.add(c.stageId);
  for (const m of matches) if (hasAnyHole(m.holes)) started.add(m.stageId);

  let last = -1;
  for (let i = 0; i < playRounds.length; i += 1) {
    if (started.has(playRounds[i].id)) last = i;
  }
  // Nothing played yet is Round ONE. It is the only round anybody is preparing
  // for, and it is what every other rule here answers in the same state.
  return last >= 0 ? last : 0;
}

/**
 * THE LEAGUE IS ON ITS EARLIEST UNFINISHED ROUND, until the next round's own day comes or more than half of the next round
 * is out (the Golf Product Lead's ruling, 18 Dec 2026). What it is told of above `currentDatedRoundIndex`; two things more:
 *
 * - `dayRound`, the drawn round robin whose own day came last (`drawnRoundRobinOfItsDay`), counts as out from that day, with
 *   nothing scored on it: league night is the calendar, and a Week 1 match postponed for illness holds nobody else. So the
 *   answer is never before it again, and goes past it once it is finished.
 * - A ROUND WITH EVERY MATCH OVER AND NOT CLOSED KEEPS THE LEAGUE while the next drawn round's own day is still to come: the
 *   night's table stays up, not next week's zeroes. The committee closes it to go sooner. With no day on the next round there
 *   is nothing to wait for.
 * - WITH EVERY ROUND FINISHED it is the last one with a match begun: completing a tournament closes every round it has, and a
 *   league stopped after Round 2 finished on Round 2, not on a Round 3 nobody played.
 */
export function currentRoundIndex(
  rrStages: Array<{ id: string; closedAt: Date | null; playedOn: string }>,
  matches: Array<{ stageId: string; holes: string; forfeitedBy?: string | null; absentSide?: string | null; startHole: number }>,
  /** The id of the drawn round robin whose own day came last, or null: undated, or that day held another round too. */
  dayRound: string | null,
  /** The club's day, yyyy-mm-dd. */
  today: string,
): number {
  const generated = rrStages.flatMap((s, i) => (matches.some((m) => m.stageId === s.id) ? [i] : []));
  const standing = (i: number) => {
    const own = matches.filter((m) => m.stageId === rrStages[i].id);
    // A forfeited match is over, and one neither pair came to: reading holes alone
    // pinned the tournament on the round a concession was recorded in. A cut into
    // the next round holds nothing here: that round has no matches until it is made.
    return {
      finished: roundIsFinished({
        closed: rrStages[i].closedAt !== null,
        cardsIn: own.filter((m) => matchIsDone(m, m.startHole)).length,
        owed: own.length,
        cutWaits: false,
      }),
      underWay: rrStages[i].id === dayRound || roundIsUnderWay({ started: own.filter((m) => matchSettled(m)).length, total: own.length }),
    };
  };
  if (generated.every((i) => standing(i).finished)) {
    const begun = generated.filter((i) => matches.some((m) => m.stageId === rrStages[i].id && matchSettled(m)));
    if (begun.length > 0) return begun[begun.length - 1];
  }
  /** Not closed, and the next drawn round the committee has not closed has a day still to come. */
  const waitsForTheNextDay = (i: number): boolean => {
    const next = generated.find((j) => j > i && rrStages[j].closedAt === null);
    return rrStages[i].closedAt === null && next !== undefined && cleanIsoDate(rrStages[next].playedOn) > today;
  };
  return roundTheFieldIsOn(generated, (i) => {
    const at = standing(i);
    return { finished: at.finished && !waitsForTheNextDay(i), underWay: at.underWay };
  });
}

/**
 * THE ROUND A TOURNAMENT COMPLETED BEFORE `ROUND_ROBIN_MOVES_ON_FROM` FINISHED ON: the first drawn round holding a match
 * nobody had touched, else the last drawn. Its table was read out and its prizes given on that round, so it keeps it. Asked
 * of those tournaments only; every other reads `currentRoundIndex`.
 */
export function roundIndexAsPublished(
  rrStages: Array<{ id: string }>,
  matches: Array<{ stageId: string; holes: string; forfeitedBy?: string | null }>,
): number {
  const generated = rrStages.flatMap((s, i) => (matches.some((m) => m.stageId === s.id) ? [i] : []));
  const untouched = generated.find((i) => matches.some((m) => m.stageId === rrStages[i].id && !matchSettled(m)));
  return untouched ?? generated[generated.length - 1] ?? -1;
}

/** A match as the state carries it: its row, and the hole it is read from (`services/match-start.ts`). */
export type StartedMatch = DbMatch & MatchStart;

function toDomainMatch(m: StartedMatch): DomainMatch {
  let holes: HoleResultArr;
  try {
    holes = JSON.parse(m.holes) as HoleResultArr;
  } catch {
    holes = [];
  }
  return {
    id: m.id,
    stageId: m.stageId,
    groupId: m.groupId,
    round: m.round,
    playerAId: m.playerAId,
    playerBId: m.playerBId,
    holes,
    // Carried through so the standings can decide a conceded or walked-over
    // match by the forfeit rather than by whatever holes were on the card.
    forfeitedBy: m.forfeitedBy ?? "",
    // A Final result holds no hole (QS3): read off the row as the board holds
    // it, so a result held in dispute (blanked by `onBoard`) is no mark either.
    resultOnly: readResultOnly(m),
    startHole: m.startHole,
  };
}

export interface GroupStanding {
  group: DbGroup;
  ranked: RankedPlayer[];
  cutoff: number | null;
}

export interface StrokeStanding {
  player: DbPlayer;
  gross: number;
  net: number;
  /** GROSS to-par (`gross - parThru`) — the raw figure a countback and the
   *  "no par known" branches read. To PRINT a player's standing, use
   *  `toParShown`, which follows the board's basis. */
  toPar: number;
  /**
   * The to-par to PRINT, on the board's own basis: net to-par on a net board,
   * gross on a gross board. Computed once, at the sink, so no reader re-derives
   * it. The boards did — through `toParOnBasis` in `standingRows` — but the
   * leader highlight and the dashboard flight card read `toPar` directly and so
   * printed GROSS to-par on a net medal ("leads at +10" over a board of −18).
   * See `board-prints-what-it-ranked-on`.
   */
  toParShown: number;
  /** Whether a par was known for the holes played — see the leaderboard row. */
  parKnown: boolean;
  points: number;
  thru: number;
  /**
   * Par for the holes actually played, and what a LEVEL round scores over
   * them — the two terms that make a running total comparable between players
   * who are different distances round. See `BasisScore`; the board used to
   * rank on the raw totals and so led with whoever had played fewest holes.
   */
  parThru: number;
  levelPoints: number;
  /** Holes the cards counted here cover, so a screen can say "14 of 18". */
  holesOwed: number;
  /**
   * Whether this player holds a POSITION, as opposed to appearing on the sheet.
   *
   * A card that stopped short — a match won 5&4, four holes conceded and never
   * played — is shown with the holes actually played and is not ranked. See
   * `isRanked`; `rank` is 0 for everyone this is false for.
   */
  ranked: boolean;
  rank: number;
  /** A Stableford card with a pick-up: points, and no gross or net (`hasAStrokeTotal`). Left out where there is one. */
  noStrokeTotal?: boolean;
  /**
   * The CLOSED round this player has no card for, by name — "Round 2" — or
   * "" when there is none. It is one of the two reasons a stroke row holds no
   * place (see `missedAClosedRound`), and the sheet has to say which: a player
   * cut after round 1 was captioned "card incomplete" when their card was
   * complete and they simply did not play round 2. Optional so hand-built test
   * rows stay valid.
   */
  missedRound?: string;
  /**
   * The round this player was CUT after — "Round 1" — or "" (2026-10-08).
   *
   * A cut is decided the moment it is made, not when the round after it is
   * closed. Until then a player it left out stayed ranked on their one round,
   * so with round 2 under way the board read Dan 3rd on 74 (+3 over 18) above
   * Cat on 152 (+10 over 36) — a missed cut placed above a player who made it,
   * which no results sheet does. Read off the same field `strokeCutField`
   * gives the player app: the players holding a card for the round after an
   * applied cut. Without a place, beneath everyone who made it.
   */
  missedCut?: string;
  /**
   * Their score at the cut, "68 points", where the final is scored another way than the rounds that led to it (13 Dec 2026).
   * The final alone ranks those who made it; a row with this holds the place it has BEHIND every one of them, in the order
   * at the cut, and prints "Missed the cut (68 points)" for a score. Only on a row that missed that cut.
   */
  cutScore?: string;
  /** Withdrew after beginning — WD on the sheet. See `withdrawnStandings`. */
  withdrew?: boolean;
  /** Withdrew before teeing off, once launched — DNS on the results sheet. See `didNotStartStandings`. */
  didNotStart?: boolean;
  /** Disqualified by the committee — DQ, the last line. See actions/disqualify.ts. */
  disqualified?: boolean;
  /**
   * The neighbours this row is LEVEL with on the score, and what the countback
   * found between them — kept by the rank pass from the very decision that gave
   * the places, so the board's "why" cannot be a second opinion (2026-10-24).
   */
  tiedWith?: TieWith[];
  /** This row was level for first in its flight, and a play-off decided that flight (`settleFirstPlaces`). */
  flightPlayoff?: FlightPlayoff;
}

/** A side a team round waits for: out on the course or not, and in or not (its card whole, or its matches done with). `holes`: how many its card has a score on. */
export interface SideOwed {
  teamId: string;
  name: string;
  holes: number;
  begun: boolean;
  cardIn: boolean;
}

export interface EventState {
  event: Event;
  /**
   * TODAY AT THE CLUB, yyyy-mm-dd, and the zone it was asked of.
   *
   * Here, on the one object every screen already holds, so that a screen
   * asking "is this round today" or "has that deadline gone" asks the club's
   * clock without knowing the question has a zone in it. The server's own day
   * is UTC's in production and wrong for every club not on it — see
   * `domain/club-clock.ts`. `timeZone` is "" for a club that has not said.
   */
  today: string;
  timeZone: string;
  scoring: ScoringRules;
  accounts: Awaited<ReturnType<typeof prisma.account.findMany>>;
  players: DbPlayer[];
  confirmed: DbPlayer[];

  waitlist: DbPlayer[];
  groups: DbGroup[];
  /** The names of the sides of its rounds (`Team`): a prize may be named for one (`prizeNamesOf`). */
  sideNames?: string[];
  stages: DbStage[];
  matches: StartedMatch[];
  /**
   * EVERY CARD OF THE EVENT AS STORED, of whoever and whatever round: players' cards, sides' cards and the cards of matches. For a
   * screen that has to answer for the rows themselves (Clear scores marks what it was drawn over, `services/scores-shown.ts`);
   * the figures below are what the boards read. Optional only so hand-built test states stay valid; `loadEventState` always sets it.
   */
  scoreRows?: {
    cards: Scorecard[];
    sideCards: Pick<TeamScorecard, "id" | "stageId" | "teamId" | "playerId" | "strokes" | "pickedUp">[];
    matchCards: MatchScorecard[];
  };
  /** Whether a league's play-off hole can be recorded here (`playoffHolesCanBe`). Optional for the same reason: left out, one can. */
  mayHavePlayoffHoles?: boolean;
  /**
   * What each round's cleared cards left on it (`Stage.cleared`), by round id: the number a card nobody has begun since starts from
   * (`numberOfANewCard`), for a screen that tells its cards their number (Score entry). Read with the rounds, in their one read.
   * Optional only so hand-built test states stay valid; `loadEventState` always sets it.
   */
  clearedByRound?: Readonly<Record<string, string>>;
  /**
   * ROUNDS SOMEBODY HAS ACTUALLY RETURNED SOMETHING FOR.
   *
   * One hole answers it, which is the same line `playRefusal` and the
   * lifecycle warning already draw — this is "has anybody been out on the
   * course for this round", not "is it finished".
   *
   * Per ROUND, which is the part that was missing. `activeStage` is a single
   * pointer, so any screen deciding a round's state from its index relative to
   * that pointer calls everything after it upcoming — including a round the
   * field has started. Read off the demo on 2026-09-16: Rounds & formats
   * chipped Round 2 "Upcoming" with seven of thirty-three scorecards in, while
   * the dashboard called the same round the current one and the leaderboard
   * was ranking it.
   */
  roundsWithResults: Set<string>;
  /** Every Round Robin stage, in play order — a tournament can sequence more than one. */
  rrStages: DbStage[];
  /** Every round the field plays, including medal rounds that have no pairings. */
  playRounds: DbStage[];
  /** The current/most recent Round Robin round — what score entry and "current round" default to. */
  activeStage: DbStage | null;
  /** On a day with several rounds, the one the field is on (`domain/current-round.ts`); null on any other day. */
  roundOfTheDay: DbStage | null;
  /** That day's rounds, in play order; empty on any other day. Which of them is a PLAYER's is `meFor`'s to say. */
  dayRounds: DbStage[];
  /** One player's part in one round (`RoundPart`), whichever table the round is kept in. */
  partOf: (stageId: string, playerId: string) => RoundPart;
  /** Who plays this round is still to be decided: its cut not made, or its qualifiers not known. Never once its field is out. */
  fieldWaits: (stageId: string) => boolean;
  /** Matches for the active Round Robin stage only. */
  rrMatches: StartedMatch[];
  domainPlayers: Player[];
  /** The figure that parts two players level on the table a round left, where the club parts them on the lower index. */
  lowerIndexAfter: LowerIndexAfter;
  /** Everybody entered, by id: also one who is in no table now, disqualified since or waitlisted. */
  domainById: ReadonlyMap<string, Player>;
  domainMatches: DomainMatch[];
  /** Final standings after the full Round Robin sequence, chaining carried points stage to stage. */
  overall: RankedPlayer[];
  groupStandings: GroupStanding[];
  /**
   * What the match table owes its reader about a match that came in as a Final
   * result (QS3): each hole step not used on a tied group, and the per-hole
   * points a Final result does not carry. One sentence each, said under the
   * table; empty when there is nothing to say.
   */
  standingsNotes: string[];
  /**
   * How the EVENT is stored — `event.format`, "match" or "stroke".
   *
   * IT DECIDES NOTHING ABOUT THE RESULT (14 Dec 2026). Which rounds make the
   * total is `overallRounds`, which table decides is `decidedBy`, and both are
   * asked of the rounds: an event stored as match play that held a medal and
   * then a match named nobody where the medal's winner should have been named.
   * What is left for it is an event completed before that rule
   * (`publishedOnCards`) and a tournament with no round to ask.
   * `the-overall-is-asked-in-one-place.test.ts` lists every reader.
   */
  isStroke: boolean;
  /**
   * The round every board shows.
   *
   * The console leaderboard, the player's board, `/live` and `services/me`
   * each wrote `state.activeStage ?? state.stages[0] ?? null` for themselves —
   * the same expression four times, which is four chances for one of them to
   * come to disagree about which round is on screen.
   */
  boardStage: DbStage | null;
  /**
   * Whether THAT ROUND is scored in strokes.
   *
   * THE DEFECT THIS EXISTS FOR. Every board read `isStroke` — the EVENT's
   * format — to decide whether to print a score or a win-loss-halved record,
   * and whether to head the column with strokes or "match points". But a round
   * carries its own format and `setStageFormat` changes it without touching
   * the event's, so the two disagree by design.
   *
   * Which meant a stroke-play round inside a match-format event showed a
   * player who had just shot 75 a row reading `0-0-0` under "Ranked by match
   * points" — and, worse, the reverse: a match-play bracket inside an event
   * whose format says stroke, because the qualifier came first. That is the
   * second half of an ordinary club championship, and the app got it wrong.
   * Found by walking the player app on 2026-09-11.
   *
   * Derived from the round's TYPE **and** its format, and the second half was
   * missing at first. The reasoning for type-only is in `roundIsStroke` and it
   * is genuinely half right — the type is what makes a Four-Ball bracket match
   * play and a Four-Ball medal not, which no format string can tell you. What
   * it misses is the other direction: a **Round Robin set to Stroke Play** is
   * head-to-head by type and a medal in fact, it was the only way to run one
   * before `Stroke Play Round` existed, and those rows are still here. Judging
   * them on the type alone printed an empty record cell where a 72 should be,
   * on every board at once, and it was live for a day.
   *
   * Falls back to the event's answer when there is no round at all, which is
   * the only honest answer then and is exactly what every reader did before.
   */
  boardIsStroke: boolean;
  /**
   * How far along the rounds that decide the bracket are, 0 to 1 — or null
   * when nothing feeds it, as in a straight knockout seeded from entry.
   *
   * The same distinction as `boardIsStroke` directly above, applied to a
   * different question. `bracket-visibility.ts` asks its caller for a fraction
   * "in the feeder's own unit"; the dashboard chose that unit from
   * `event.format`, so a round robin inside a stroke-format event reported 0
   * with every match decided and the draw never appeared. Each feeder answers
   * in its own unit now. See the derivation for the measurements.
   */
  bracketFeederProgress: number | null;
  /**
   * How far along the round on the board is, in the unit THAT round keeps its
   * results in — cards returned for a medal, fixtures decided for a match.
   *
   * One sentence, written once. The dashboard and Reports each held their own
   * copy of it and each chose the unit from `event.format`, so a mixed
   * tournament counted the wrong things and named them wrongly too. `unit`
   * says which, so a screen never works it out from the format again.
   */
  /**
   * The round on the board, in three counts rather than one.
   *
   * `done` is kept as an alias of `certified` while readers are moved over.
   * See `roundProgress` for why "in" is not one of these words.
   */
  boardProgress: {
    /** Somebody is out on the course. */
    started: number;
    /** The card has been RETURNED — certified, or approved since. */
    certified: number;
    /** The committee has accepted it. Only now is it a result. */
    approved: number;
    /**
     * Started, not returned, and DISPUTED — so not out on the course.
     *
     * `started - certified` was printed as "still out on the course", and a
     * disputed card is inside that difference: on the look-at-screens fixture
     * a player who had finished eighteen holes and was disputing his card was
     * counted as still playing. Separate so the dashboard can say both.
     */
    disputed: number;
    total: number;
    pct: number;
    /**
     * "sides" is a third unit, not a synonym for cards.
     *
     * A four-ball of eight sides holds sixteen team cards, so "16 cards in"
     * would be a true sentence about rows and a false one about the round.
     * What a club counts on a team day is sides, and the word has to travel
     * with the number or a screen re-derives it from the event's format —
     * which is the mistake `boardProgress` exists to have made once.
     *
     * "ties" is the fourth, and it is a KNOCKOUT. A bracket stage files
     * neither a card nor a fixture — its results are `BracketWinner` rows — so
     * counting either answers 0 of 0 for a draw most of the way through. What
     * a club counts there is ties decided out of ties that can be played.
     */
    unit: "cards" | "matches" | "sides" | "ties" | "manual";
    /**
     * Cards with EVERY hole of the round on them that nobody has certified —
     * finished golf, waiting on a signature. Cards only; absent elsewhere.
     *
     * They sat inside `started - certified`, which the dashboard prints as
     * "still out on the course". Found 2026-09-26: a newcomer typed in all
     * eight of a Stableford's cards, the leaderboard ranked all eight on
     * eighteen holes, and the dashboard said "8 still out on the course".
     * Nobody was; the cards were waiting to be certified or accepted — which
     * Score entry's approval panel already said ("8 cards need attention").
     */
    unreturned?: number;
  };
  /**
   * The first round the field has not started, in play order — or null once
   * every round has something on it.
   *
   * A third question from `boardStage` (the newest results) and `activeStage`
   * (the match-points chain). A tee sheet is drawn for a round nobody has
   * played yet, and `/foursomes` had no way to ask for one.
   */
  nextUnplayedRound: DbStage | null;
  /**
   * A stroke cut with every card in and the round it is taken out of still
   * open — the organizer's one step left is to mark that round finished. See
   * `roundReadyForCut`. Names are what the organizer reads ("Round 1").
   */
  cutReady: {
    feederId: string;
    feederName: string;
    nextId: string;
    nextName: string;
    /** The round's field with no card at all — they miss the cut when it is made. */
    noCard: string[];
    /** The same players, by id: whether a percentage cut counts them is worked out from these (`cutIfTheyStarted`). */
    noCardIds: string[];
    /** The round is finished already, and the cut set after that has not been made: it is owed, and may be held (H7 F6). */
    owed: boolean;
  } | null;
  strokeStandings: StrokeStanding[];
  /**
   * The same field ordered and placed on another basis — gross or net — by the
   * board's own sort and countback, for a prize named for one. See `orderOn`.
   */
  strokeStandingsOn: (basis: "gross" | "net") => StrokeStanding[];
  /** Whether a player's card for one round has no gross or net to print (`hasAStrokeTotal`). */
  noStrokeTotalIn: (playerId: string, stageId: string) => boolean;
  /**
   * The one figure `strokeStandings` is ordered on — the board's own
   * `rankingBasis`. A reader that PRINTS a total beside the board's places
   * prints it on this, or the column it prints cannot be read down
   * (`standingsThroughRound`). It is also the basis every "level" is asked
   * on, a tie at the cut included (`cutTiesUndecided`).
   */
  strokeRankingBasis: RankingBasis;
  /**
   * WHICH STEP OF THE COUNTBACK put `aheadId` above `behindId` on the board —
   * "back 9", "last 3" — read off the same cards, on the same basis and over
   * the same round the board's own sort read (`cbCard`), so a report cannot
   * name a step the board did not use. Null when they are not level on the
   * score, or the countback did not separate them.
   */
  countbackBetween: (aheadId: string, behindId: string) => string | null;
  /**
   * THE PLAYERS WHO STARTED, as a stroke cut counts them (FV5, 8 Dec 2026): a
   * hole on a card of the first round of the cut's phase (the first round these
   * standings count, or the round the last made cut fed), withdrawn or
   * disqualified since included, a player an earlier cut left out excluded.
   * Handed to `cutLineRows`, so a percentage cut is taken of them.
   */
  cutStarters: CutCandidate[];
  /**
   * Players withdrawn after they began, as WD rows — NOT part of the field,
   * so not in `strokeStandings`. Only the printed sheet adds them.
   */
  withdrawnStandings: StrokeStanding[];
  /**
   * Players withdrawn BEFORE they teed off, once the tournament was launched —
   * DNS rows, no figures and no place. Only the results sheet adds them
   * (`resultsSheetRows`); the live boards do not.
   */
  didNotStartStandings: StrokeStanding[];
  /**
   * What `strokeStandings` measures, and which rounds went into it.
   *
   * The board used to total every card in the event and label the column with
   * whatever the active round happened to measure — so a hand-scored round, a
   * gross round and a Stableford round could all be summed and presented as
   * one number. These say what is actually being shown, so a screen can name
   * it rather than assume.
   */
  strokeUnit: StandingsUnit;
  /**
   * THE SAME UNIT, SAID SO A READER KNOWS WHICH COMPETITION THIS IS.
   *
   * `strokeUnit` is "strokes" for a gross round and "strokes" for a net one,
   * and that is correct where it is used — `carryUnitsCompatible` asks whether
   * two rounds may be added together, and gross strokes and net strokes are
   * the same unit, so they may. Changing it would silently split a board.
   *
   * It is wrong on a SCREEN. Both boards print "Ranked by {unit}" over a table
   * that shows a net column and a to-par column, and the reader is left to
   * guess which of the two numbers put the players in that order. On Demo Cup
   * — a gross competition — the board reads "Ranked by strokes" with nets
   * running 55, 66, 65, 64, 68 down the page, which looks like a mistake and
   * is not one.
   *
   * It matters more since the countback was corrected to run on the basis and
   * nothing else: the rule that now settles a tie is stated nowhere on the
   * screen the tie appears on. Display only; nothing branches on it.
   */
  strokeUnitLabel: string;
  /**
   * WHY THIS TABLE HAS NO PLACES, in the words shown where it would be, or null: a round in it was scored off a card with no stroke
   * index (`boardWaitsWords`). Nobody in it is ranked then. A screen asks `boardWaitsFor`, which speaks for every kind of board.
   */
  boardWaits?: string | null;
  /**
   * WHY THE SAME FIELD HAS NO PLACES ON NET, or null: what a prize for the best net says, whatever this table is ranked on. A gross medal
   * needs no stroke index for its own places, and off a card with none, or with no card at all, its net order was the gross one (golf
   * ruling, 24 Dec 2026, item 3, and B2 of the second addendum).
   */
  netWaits?: string | null;
  strokeRounds: DbStage[];
  /** `strokeRounds` less any rained off (`roundsOfTheCompetition`): what decides whether a round is a leg of a total. */
  competitionRounds: DbStage[];
  /** How a tie is counted back on this event's board (`countbackRoundsOver`), for the rules sheet to say. */
  countbackRounds: CountbackRounds;
  /**
   * Playing handicap for a player on a given round, allowance and hole count
   * already applied. Exposed so the weekly league view prices a card through
   * the identical function these totals used, rather than rebuilding the tee
   * maps and drifting.
   */
  strokeHandicapFor: (playerId: string, stageId: string) => number;
  /**
   * The same figure with what it was priced from — the course handicap before
   * rounding, its source, the allowance and the strokes for the pars — for a
   * card whose net says how it was reached. `strokeHandicapFor` is this one's
   * `.playing`; both are built from one context (`strokeHandicapPartsResolver`).
   */
  strokeHandicapPartsFor: (playerId: string, stageId: string) => HandicapParts;
  /**
   * The same, for a match that names its OWN tees.
   *
   * A league with no fixed venue records where a pair played at scoring time,
   * and `Match.teeId` records what they played it off. That is a fact about
   * one pairing — the other matches in the round are elsewhere — so it cannot
   * be answered by `strokeHandicapFor`, which only knows a round.
   *
   * Falls through to the round for every match that names nothing, which is
   * almost all of them, so a caller can use this wherever it has a match id
   * without having to know whether this one is special.
   */
  matchHandicapFor: (playerId: string, matchId: string) => number;
  /**
   * The card a given round is scored against — round venue, then event, with
   * the played nine already applied and its stroke indexes re-ranked 1..9.
   *
   * Exposed for the same reason as `strokeHandicapFor` directly above, and it
   * should have been exposed at the same time. The weekly league view reused
   * the handicap and rebuilt the COURSE by hand from `resolveCourse(event)`,
   * under a comment saying not to do exactly that — so a nine-hole week, or a
   * week at the second venue, was priced with a handicap for the nine played
   * and pars and stroke indexes for all eighteen. A player owed 9 strokes over
   * nine got 5, because only holes whose 18-hole index was <= 9 drew one.
   */
  strokeCourseFor: (stageId: string) => { pars: number[]; holeDifficulty: number[]; name?: string };
  /**
   * THE STROKE INDEX A MATCH'S TOUGHEST HOLES ARE RANKED ON — the card it was
   * played on (match venue, then its round's, then the tournament's, on the
   * nine it was played over), from `countbackCardsFor` (J26). What the
   * standings, the week view and the head-to-head record decide a halved
   * match on, so the three cannot disagree and none reads the tournament's
   * card for an away match.
   */
  countbackCardFor: (m: { id: string }) => number[];
  /**
   * HOW MANY PLAYERS THIS ROUND'S CARDS ARE OWED BY — an individual stroke
   * round's field, the denominator of its "Cards in N/M" — or null for a round
   * counted in another unit (sides, matches, ties, or scored by hand).
   *
   * For the money (2026-10-08). A pot asked only whether the cards that EXIST
   * were complete, so a field teeing off in two waves settled the morning's
   * skins with the afternoon still in the clubhouse: Ann, birdie on the 1st,
   * read "You're owed $70.00" and seven "Mark settled" buttons, four of them
   * against players who had not hit a shot. Asked of the same `roundProgress`
   * the boards count with, so the money is final exactly when the board says
   * every card is in.
   */
  roundFieldSize: (stageId: string) => number | null;
  /**
   * Whether the cut into this round has been made: `cutField(stageId, "made")`
   * is not null.
   */
  cutMade: (stageId: string) => boolean;
  /**
   * WHO IS IN A ROUND A CUT WAS MADE INTO (`cutFieldOf`, the one answer), from
   * the rows already loaded; null where no cut decides it. "made" or "recorded":
   * see `CutMoment`.
   */
  cutField: (stageId: string, moment: CutMoment) => ReadonlySet<string> | null;
  /**
   * Holes this player has on ONE round's card (2026-10-08).
   *
   * A stroke row's `thru` is the whole aggregate — 27 for a player nine holes
   * into round 2 — and the public board asked it "has everybody played the
   * round's eighteen?". So a 36-hole championship read "Final · these scores
   * no longer change" as soon as everybody had played ONE round, over a
   * player still on the 10th of the second.
   */
  roundThru: (playerId: string, stageId: string) => number;
  /**
   * Who is OUT of this round under weekly sign-up — empty for a tournament
   * without it (2026-10-08). Read by the card count and the standings rows,
   * so every board says what the public one already did.
   */
  outOn: (stageId: string) => ReadonlySet<string>;
  /**
   * WHICH ROUNDS MAKE THE OVERALL, on what basis, and which stand alone (`overallRounds`). The table above is the overall's
   * unless `tableIs` says otherwise: "round" is one round's own, "board" the rounds scored as the board's round is (a
   * board on a round of matches, an event published before the rule, a cut read in its feeder's unit), and "so-far" the
   * played rounds' own total while no round of the overall has a card: it names nobody as leading or winning.
   */
  overallRounds: OverallRounds<DbStage>;
  tableIs: "overall" | "round" | "board" | "so-far";
  /** The rounds somebody has a hole on a card for. A card the cut gave out blank is not one. */
  roundsPlayed: ReadonlySet<string>;
  /** "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result.", or "" where every round is scored one way. */
  totalNote: string;
  /**
   * The overall's own table, or the played rounds' own until it has a card; null where no round ranks players alone.
   * A play-off the committee recorded is already in its places (`settleFirstPlaces`): `firstPlaces` is each first place
   * somebody was level for, for the Make results final box and the words, and never a second thing to read them by.
   */
  overallTable: () => { table: StrokeTable; tableIs: "overall" | "so-far"; firstPlaces: FirstPlace[] } | null;
  /**
   * The same event as its rounds left it, on a state with the final read into its table (`resultView`): what the flights are
   * placed on, and what the final was played from. Absent on every other state.
   */
  beforeTheFinal?: EventState;
  /** The table stands and nobody has a place on it: its final has still to be won, or named nobody (`titleMatch`). Set by `resultView` and `afterItsFinal`. */
  nobodyIsFirst?: true;
  /** The board is on a round by that round's id (`withBoardRound`), and not on where it opens or on "Overall". Absent on every other state. */
  roundPicked?: true;
  /** Each flight's own final, on a state whose board shows their table (`flightFinals`). Absent where no flight has one. */
  flightFinals?: ReadonlyMap<string, FlightFinal>;
  /**
   * THE TABLE THE CUT IS TAKEN ON AND ITS ROUND, where the line lit on the board is read off another round's cards than the
   * table shows (`cutShownElsewhere`). Null for a cut off the match table, and where there is none.
   */
  cutOn: { table: StrokeTable; round: DbStage } | null;
  /** `boardProgress` of any round, for a screen that shows another than the board's. */
  progressOf: (round: DbStage) => EventState["boardProgress"];
  /** The sides a team round waits for, each in or not, as `boardProgress` counts them. A side that owes nothing is not here. */
  sidesOwed: (round: DbStage) => SideOwed[];
  /** One round's own table, in its own unit and on its own basis. */
  tableOfRound: (stageId: string) => StrokeTable | null;
  advancingCount: number;
  /**
   * Who the BOARD lights: the cut the active round decides when there is one,
   * otherwise the knockout's line (`qualifierIds`), otherwise nobody.
   */
  advancingIds: Set<string>;
  /**
   * THE KNOCKOUT'S LINE, as it stands — who would be in the draw (J31 review,
   * 2026-11-07). It was `advancingIds` whenever a bracket existed; now the
   * board lights a pending cut first, so the panels LABELLED by the knockout's
   * rule ("Top 8 overall", the qualification card and `/bracket`'s panel) read
   * this and keep saying what their label says. Empty without a knockout.
   */
  qualifierIds: Set<string>;
  /**
   * Whether this round decides who goes on at all — a knockout fed by it, or
   * a cut into the next round (2026-10-09). Without one nobody is "advancing",
   * so `advancingIds` is empty for EVERY player, and the standings export read
   * "Eliminated" against the winner of an ordinary medal. Read it before
   * saying Advancing or Eliminated.
   */
  qualifying: boolean;
  /**
   * TIES FOR THE LAST PLACE AT THE BOARD'S CUT THAT THE COMMITTEE HAS STILL TO
   * SETTLE — a play-off, or a draw after countback (2026-10-23; a round robin's
   * cut too since J31, `roundRobinCutOutcome`, after the first result). Empty
   * under "ties go through", and wherever the line falls in a gap. Nobody in
   * one is in `advancingIds`, and nobody in one may be told they are out: the
   * board marks them `tiedAtCut`, and the cut cannot be made until they are
   * settled (`strokeCutOutcome`, `strokeCutJudged`).
   */
  cutTiesUndecided: CutTie[];
  /**
   * The cut the board's round decides HAS BEEN MADE (`cutField`), so `advancingIds`
   * is who it sent through and are still in the field: no more a forecast, and
   * nothing at the line is still to be decided (H7 F9).
   */
  cutLineIsFinal: boolean;
  /**
   * Whether the line the board lights is drawn across the whole field or in each flight: the cut's own setting where the
   * round decides a cut, else the knockout's (`event.qualifyMode`). The notes read the knockout's for both, so a cut of two
   * a flight told a club that the third in Gold and the second in Silver were tied for the last place.
   */
  cutLineScope: "overall" | "perFlight";
  /**
   * How many results are waiting for a sign-off, across the whole tournament.
   *
   * The total; `reviewing` beside it says what it is made of, because "36" on
   * its own was being read as thirty-six scorecards when it was thirty-six
   * match results. See `domain/review-queue.ts`.
   */
  pendingConfirmations: number;
  /** The same queue, split by source, for the line under the number. */
  reviewing: ReviewQueue;
  /**
   * How much golf has been played, from both sources, over the WHOLE
   * tournament — the lifecycle's evidence that a status is out of date.
   *
   * Deliberately not `matchProgress`, which the lifecycle warning used to read
   * and which counts the active stage's matches alone: a pure stroke-play
   * tournament has none, so it was never warned however many cards were in.
   * Assembled beside `reviewing` because it is the same two arrays and the
   * same whole-tournament scope. See `domain/lifecycle-state.ts#resultsIn`.
   */
  resultsIn: number;
  overallCutoff: number | null;
  /** Whether the knockout's field comes from a round's CARDS (a medal or a Stableford) rather than match points. */
  qualifiesOnCards: boolean;
  /** The order the qualifiers were taken in, on the qualifying round's own scoring: `strokeStandings` unless the rounds differ. */
  qualifyingStandings: StrokeStanding[];
  /** The same of a round robin: its table, whole and by flight, after the last one that made the draw. Not `overall`, which is the board's. */
  qualifyingOverall: RankedPlayer[];
  qualifyingGroups: GroupStanding[];
  /**
   * Staff's words where the draw holds fewer than the number because players were cut (`drawIsShortWords`): overall, or one
   * a flight; or one sentence alone, cut or no cut, where the round it is drawn from has no stroke index (`nobodyDrawnWords`). Empty
   * otherwise where no cut was made before the knockout, or nobody is short. Optional only for hand-built test states.
   */
  drawIsShort?: string[];
  /**
   * The card is why: the round the draw is made from has no stroke index, in the board's words for it (`boardWaitsWords`), and
   * `drawIsShort` is those and what the draw does meanwhile. Null where the card is not why. Optional as above.
   */
  drawWaitsForItsCard?: string | null;
  /** A cut was made into a round before the knockout (`aCutWasMadeBeforeTheKnockout`). Optional only for hand-built test states. */
  cutMadeBeforeTheKnockout?: boolean;
  /** The qualifying line in the qualifier's own unit — see where it is computed. Null before anybody qualifies. */
  qualifyingCutoff: { kind: "pts" | "stableford" | "toPar"; value: number } | null;
  /**
   * The draw, and what the club calls each half of it. The labels are
   * optional only so hand-built test states stay valid; `loadEventState`
   * always sets them, from the same `drawBrackets` call that split the field.
   */
  brackets: {
    winners: BracketView;
    consolation: BracketView;
    mainLabel?: string;
    secondLabel?: string;
    /**
     * EVERY draw, top flight first — set only for a knockout in several flights
     * (`bracketMode: "flights"` with a stored plan), where there may be more
     * than two. `winners` and `consolation` are then its first and second, so a
     * reader that knows only those two still shows the top of the draw rather
     * than nothing; a reader that must see every flight goes through
     * `bracketDraws`, which returns this list when it is there.
     */
    draws?: { label: string; view: BracketView }[];
  };
  /**
   * The organizer's division of a knockout into flights, when there is one,
   * held against today's field: who has entered since and is in no flight, and
   * who is in a flight and has since left the field (they stay in the draw and
   * are beaten by walkover). Null for every other arrangement, and for
   * "several flights" chosen but not yet divided.
   */
  flights?: {
    plan: FlightPlan;
    unplaced: Player[];
    departedIds: string[];
    /**
     * Who a cut made again after the division took out, flight by flight, as the cut now stands (G4, `cutMadeAgainWords`):
     * the stored mark (`FlightBracket.cutOut`) and anybody the read drops, less anybody who has made the cut again since.
     * Optional only for hand-built test states.
     */
    cutOut?: { flight: string; ids: string[] }[];
    /** The draw has been published (`drawIsPublished`), so a cut made again is said as a correction of a draw the players have seen. */
    published?: boolean;
  } | null;
  /**
   * The draw has been fixed, by being published or by its first recorded result, so who qualified is
   * no longer a live question — see `drawnIds` in `loadEventState`. Optional
   * only for hand-built test states.
   */
  drawFrozen?: boolean;
  /**
   * What rounds scored by hand are to the knockout draw (ruling, 20 Dec 2026): the id of the one that decides it, where no round
   * scored in the app is left to, or null; and whether one was left out because another decides. Optional only for hand-built
   * test states.
   */
  scoredByHand?: { decides: string | null; notCounted: boolean };
  /**
   * Whether the qualifying race can still change anything.
   *
   * False while a screen may honestly describe a live cut. True once the
   * knockout has a decided tie, or every feeder round has been closed — see
   * where it is built for why it takes two answers rather than one.
   */
  qualifyingSettled: boolean;
  qualifiers: Player[];
}

// The club's steps for a level match, read where their rule is (`domain/match-tiebreak.ts`).
export { parseMatchTiebreakers };

/** Every stage of type "Round Robin", in play order. */
export function roundRobinStages(stages: DbStage[]): DbStage[] {
  return stages.filter((s) => s.type === "Round Robin");
}

/**
 * Every round the field actually plays, in play order.
 *
 * Distinct from roundRobinStages, which is specifically the match-points
 * chain. A medal round is played and scored but produces no match points, so
 * it belongs here and not there — score entry and the hole count follow this
 * list, while the chained standings follow the other one.
 */
export function playingStages(stages: DbStage[]): DbStage[] {
  return stages.filter((s) => isPlayingRound(s.type));
}

/** The points a round hands the next one: its share of the table, to the hundredth (`carriedInto`), in the same unit only. */
function carriedBetween(stage: DbStage, next: DbStage | undefined, table: RankedPlayer[]): Record<string, number> {
  if (!next || !carryUnitsCompatible(stage, next)) return {};
  return carriedInto(
    Object.fromEntries(table.map((rp) => [rp.player.id, rp.stats.totalPoints])),
    next.carryForwardEnabled,
    next.carryForwardPct,
  );
}

/**
 * Chain standings through a sequence of Round Robin stages: each stage scores
 * only its own matches, carrying the previous stage's totalPoints forward
 * (scaled by that stage's carry %) when carryForwardEnabled. Returns one
 * ranking per stage, in order — the same math loadEventState uses for the
 * tournament's final standings, reused here so a cut line entering a later
 * stage reads the identical ranking the leaderboard shows.
 */
export function chainRoundStandings(
  rrStages: DbStage[],
  /** Each with the hole it is read from (`withMatchStarts`): the row alone does not say where its group went off. */
  matches: StartedMatch[],
  domainPlayers: Player[],
  scoring: ScoringRules,
  /**
   * EACH MATCH'S OWN CARD for the "toughest N holes" steps — `countbackCardsFor`
   * (course-resolution.ts), never the tournament's one card (J26). Required,
   * and a function of the match, so no caller can hand every match one card.
   */
  countbackCard: (m: { id: string }) => number[],
  /** How an all-square match is decided, in order. */
  matchTiebreakers: MatchTiebreakKey[],
  /** What parts two players level where the club parts them on the lower handicap index: `lowerIndexAfter`, the one answer. */
  lowerIndex: LowerIndexAfter,
): RankedPlayer[][] {
  let carried: Record<string, number> = {};
  const perStage: RankedPlayer[][] = [];
  for (let i = 0; i < rrStages.length; i += 1) {
    const stage = rrStages[i];
    // A result in dispute is held off the standings (`onBoard`, domain/board-hold.ts).
    const stageMatches = matches.filter((m) => m.stageId === stage.id).map(onBoard).map(toDomainMatch);
    const carryIn = i > 0 && stage.carryForwardEnabled ? carried : {};
    const players = domainPlayers.map((p) => ({ ...p, handicap: lowerIndex(p.id, stage) }));
    const overall = computeStandings(players, stageMatches, scoring, carryIn, countbackCard, matchTiebreakers);
    perStage.push(overall);
    const next = rrStages[i + 1];
    // Points carry only between rounds counted in the same unit. Rounded to the hundredth by the one rule
    // (`carriedInto`): 80% of 6 was 4.800000000000001, and two players level on 6.8 were placed apart. Across a
    // format boundary the survivors still advance (the cut is taken elsewhere),
    // but their match points are not scaled into a stroke round's totals — that
    // would be a meaningless number, and chainIssues surfaces the warning.
    carried = carriedBetween(stage, next, overall);
  }
  return perStage;
}

/** Cards come out of the database with strokes as a JSON string; unparseable
 *  ones are dropped rather than guessed at.
 *
 *  `finished` rides through untouched. A `Scorecard` row never sets it — a
 *  round that is open can still gain holes — and a match card sets it when its
 *  match is over. See `matchStrokeCards`. */
export function parseStrokeCards(
  rows: Array<{ playerId: string; stageId: string; strokes: string; pickUpMarks?: string | null; finished?: boolean }>,
): StrokeCard[] {
  const out: StrokeCard[] = [];
  for (const r of rows) {
    try {
      const strokes = JSON.parse(r.strokes) as (number | null)[];
      out.push({
        playerId: r.playerId,
        stageId: r.stageId,
        strokes,
        // What the scorer said of each hole: a pick-up scores as one whatever its figure (`aggregateStroke`).
        marks: storedPickUpMarks(r.pickUpMarks, strokes.length),
        finished: r.finished,
      });
    } catch {
      // A corrupt card is skipped, not treated as a round of zeros.
    }
  }
  return out;
}

/**
 * Price a card the way its own round says it should be priced.
 *
 * The round's setup decides whether it is nine holes or eighteen and what
 * allowance applies — not whichever round happened to come first in the
 * tournament. Exported so the weekly league view resolves handicaps through
 * exactly this function rather than a second copy of the rule.
 */
export function strokeHandicapResolver(ctx: {
  stageById: Map<string, DbStage>;
  /**
   * The Course Handicap each player is on FOR THAT ROUND — its tees, its hole
   * count.
   *
   * Keyed by stage because the tees are, and they had not been: two event-wide
   * maps priced every round off the tournament's one set, so a round played
   * from another was scored off a slope and course rating it was never played
   * on. A round with no entry here falls through to the event-wide pair below,
   * which is exactly the behaviour every tournament had before this existed.
   */
  courseHcpByStage?: Map<string, CourseHandicaps>;
  /**
   * `CourseHandicaps`, not a plain map, and that is the point: the allowance
   * below is taken of each player's UNROUNDED figure (Rule 6.2a), which a map of
   * whole numbers cannot give. The compiler refuses a caller that hands over a
   * copy that has lost them.
   */
  courseHcp9: CourseHandicaps;
  courseHcp18: CourseHandicaps;
  fallback: Map<string, number>;
  /**
   * What this round says about this player, if anything — a committee's
   * override, or the value frozen when the round's first card came in.
   *
   * Optional, and absent means exactly what happened before: the roster's
   * handicap, converted for the tee, read live. So adding this changed no
   * score anywhere until something started supplying it.
   *
   * It resolves at COURSE handicap level, not Playing Handicap, so the round's
   * allowance still applies on top. A committee overriding a player's handicap
   * is saying what he plays off, not switching off the format's 95%. Keeping
   * both in the same unit is also what stops this becoming the kind of bug
   * where one screen prices a card off an index and another off a Course
   * Handicap — the audit found exactly that, five shots apart on one screen.
   *
   * The allowance itself is a ROUND setting and is already protected by
   * `isSetupLocked` once a tournament is live. A second lock for the same job
   * would be a second reader of one rule.
   */
  roundHandicapFor?: (playerId: string, stageId: string) => RoundHandicapRow | null;
}): (playerId: string, stageId: string) => number {
  const parts = strokeHandicapPartsResolver(ctx);
  return (playerId, stageId) => parts(playerId, stageId).playing;
}

/**
 * THE SAME FIGURE WITH ITS PARTS — what the round was priced from, for the
 * card's net to say how its playing handicap was worked out (2026-10-24,
 * "every figure explains itself"). `strokeHandicapResolver` is this one's
 * `.playing`, so the number on the board and the parts in the sentence are one
 * calculation (`playingHandicapPartsInRound`).
 */
export function strokeHandicapPartsResolver(
  ctx: Parameters<typeof strokeHandicapResolver>[0],
): (playerId: string, stageId: string) => HandicapParts {
  return (playerId, stageId) => {
    const stage = ctx.stageById.get(stageId);
    // This round's own map first — its tees and its hole count. The pair
    // below is the event-wide answer and stays as the fallback, so a caller
    // that supplies no per-stage maps behaves exactly as it did.
    const byRound =
      ctx.courseHcpByStage?.get(stageId) ?? (stage?.holes === 9 ? ctx.courseHcp9 : ctx.courseHcp18);
    // One reader for the rule — `playingHandicapPartsInRound` — so the board,
    // the screen that shows the number, the freeze that writes it and a
    // match's stored result cannot disagree.
    const p = playingHandicapPartsInRound(stage, ctx.roundHandicapFor?.(playerId, stageId) ?? null, {
      whole: byRound.get(playerId) ?? ctx.fallback.get(playerId) ?? 0,
      exact: byRound.exact(playerId) ?? ctx.fallback.get(playerId) ?? 0,
      parStrokes: byRound.parStrokes(playerId),
    });
    return {
      courseExact: p.resolved.exact,
      source: p.resolved.source,
      allowance: p.allowance,
      parStrokes: p.parStrokes,
      playing: p.playing,
    };
  };
}

const NOBODY: ReadonlySet<string> = new Set();

/** One stroke table: rounds added together on one basis, its places, and everything read beside them. Never mixed with another's. */
export type StrokeTable = Pick<
  EventState,
  | "strokeStandings"
  | "strokeStandingsOn"
  | "noStrokeTotalIn"
  | "strokeRankingBasis"
  | "countbackBetween"
  | "cutStarters"
  | "withdrawnStandings"
  | "didNotStartStandings"
  | "strokeUnit"
  | "strokeUnitLabel"
  | "boardWaits"
  | "netWaits"
  | "strokeRounds"
  | "competitionRounds"
  | "countbackRounds"
  | "roundThru"
>;

/**
 * MEMOISED PER REQUEST, exactly as `clubEventsFor` is and for the same reason
 * — see its comment, which describes this situation in its own words: a
 * LAYOUT and a PAGE both needing one load, and one render not paying twice.
 *
 * The sidebar needs to say WHICH round its five round-scoped screens are
 * about, and the only honest source is `currentPlayedRoundIndex` below, which
 * every board already reads. Without this the console layout would either
 * call this a second time on the 13 pages that already call it — and outright
 * on the other 13 — or invent a cheaper rule of its own, which would be a
 * second reader of a question that already has an answer and would disagree
 * with the boards on exactly the tournaments where the answer is interesting.
 *
 * `cache` from React, not `unstable_cache`: no revalidation, no tag, no
 * persistence between requests. It dedupes within one render and outside a
 * render — which is where the audit suite calls this — it is simply the
 * function, so nothing about the tests changes.
 *
 * The exported NAME is unchanged, so none of the 21 caller files under
 * `src/app` needed touching.
 */
/**
 * The draws a knockout's progress is counted over: every flight where the
 * field is divided into flights, and otherwise the two draws the state has
 * always carried (a second draw nobody is in counts for nothing).
 */
function everyDraw(b: EventState["brackets"]): BracketView[] {
  return b.draws ? b.draws.map((d) => d.view) : [b.winners, b.consolation];
}

export const loadEventState = cache(loadEventStateUncached);

/**
 * THE STROKE STANDING AS IT STOOD AFTER `roundId`, in THAT round's own unit and basis: what a final seeded from the
 * standings is drawn off (`singleMatchFor`).
 *
 * `loadEventState` ranks in the unit of the round on the BOARD, and the board moves to the final the day it is dated
 * for, or as soon as its match is made. Its unit is match points, the medal was then no longer one of the rounds added
 * up, and the final it had qualified read "only 0 players have a score so far" on the morning it was to be played.
 * The countback read the final's own empty card where the two shared a unit. A standing that has been played to does
 * not change because another round has come up.
 */
export const standingAfterRound = cache((eventId: string, roundId: string) =>
  loadEventStateUncached(eventId, roundId, prisma, { unitOfThatRound: true }),
);

/**
 * `throughStageId` ranks the stroke standings on the rounds UP TO AND
 * INCLUDING that one — what a cut out of it is taken on, whatever has already
 * been played after it. Every screen omits it; only the stroke-play cut
 * (`applyStrokeCut`) passes it.
 *
 * `db`: the transaction to read on, for the cut made under the event's lock. Every screen omits it and asks the
 * request-cached `loadEventState`; a transaction asks THIS, uncached, because its second look must see its own writes.
 *
 * `unitOfThatRound`: rank in `throughStageId`'s unit and basis, not the board round's. `standingAfterRound` and the cut
 * (`strokeCutOutcomeOf`) ask it: both read a round that has been played, whatever the board shows today.
 *
 * `stillIn`: players who have left the field but are ranked as if they had not, because a cut being made AGAIN holds the
 * place they won in it (`madeTheCutAndLeft`), or a published knockout draw does (`whoQualifiedNow`).
 *
 * `whoQualified`: read who qualified for the knockout on the scores, not the draw written down, and count a result in
 * dispute as it stands: somebody saying a score is wrong has changed nobody's. Only `whoQualifiedNow` asks it.
 *
 * `asFinished`: read `throughStageId` as the committee marking it finished would leave it, where a card with a hole
 * missing holds no place. A cut is made by that press, so what is said of it before the press is worked out after it.
 */
export async function loadEventStateUncached(
  eventId: string,
  throughStageId?: string,
  db: LockDb = prisma,
  { unitOfThatRound = false, stillIn = new Set(), asFinished = false, whoQualified = false }: { unitOfThatRound?: boolean; stillIn?: ReadonlySet<string>; asFinished?: boolean; whoQualified?: boolean } = {},
): Promise<EventState | null> {
  /**
   * The event, with the club course it points at.
   *
   * `courseRef` is what makes every screen fed by this state resolve its card
   * by the id the organizer picked rather than by the name beside it. One
   * join, loaded once per request, and the resolution functions stay pure.
   */
  const stored = await db.event.findUnique({
    where: { id: eventId },
    include: COURSE_REF,
  });
  if (!stored) return null;
  const event = whoQualified ? { ...stored, bracketDraw: "" } : stored;

  const [accounts, entered, groups, roundsAsStored, storedMatches, bracketWinners, storedCards, matchCards, teamCards, teamSides, venues, tees, roundHandicaps] = await Promise.all([
    db.account.findMany({ where: { eventId }, orderBy: { name: "asc" } }),
    db.player.findMany({ where: { eventId }, orderBy: { seed: "asc" } }),
    /**
     * FLIGHTS. `state.groups` is what every screen means by "the flights" —
     * the Flights screen renders one card per row, the leaderboard groups by
     * them, the tee sheet divides by them — and a carrier is not one.
     *
     * Filtered here rather than at each of those screens because that is where
     * the data is built: a reader written later is correct without knowing the
     * rule exists. Same shape as `standingRows` returning `[]` on its first
     * line for a manual format. Before this, `/grouping` showed a play-off's
     * carrier as a flight card reading "avg hcp 0 — No players assigned."
     */
    db.group.findMany({ where: { eventId, isCarrier: false }, orderBy: { position: "asc" } }),
    // With what each round's cleared cards left on it (`Stage.cleared`), asked for by name in this one read of the rounds: an ordinary
    // read is not handed it. It goes on apart (`clearedByRound`), and the rows themselves are as every reader has always had them.
    db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, omit: { cleared: false } }),
    /**
     * Ordered, and it has to be.
     *
     * This had no orderBy at all, so Postgres returned heap order — and an
     * UPDATE rewrites a row to the end of it. Every score entered, and every
     * card approved, physically moved that match and reshuffled the draw
     * underneath the organizer: approve one and it jumps to the top of the
     * picker, which is how this was noticed. The same defect as the standings
     * comparator, in a different disguise — a list whose order depended on
     * something that was never meant to carry meaning.
     *
     * Round then flight is how the draw reads on paper; id last so two
     * matches in the same flight and round can never swap places between two
     * loads of the same page.
     */
    db.match.findMany({
      where: { eventId },
      orderBy: [{ round: "asc" }, { groupId: "asc" }, { id: "asc" }],
    }),
    db.bracketWinner.findMany({ where: { eventId } }),
    // With each card's write number, which Score entry says it has seen (`domain/save-order.ts`): an ordinary read is not handed it.
    db.scorecard.findMany({ where: { eventId }, omit: { writeNo: false } }),
    /**
     * The strokes recorded for match play.
     *
     * Written by `saveMatchScorecard` since net match play was added, and read
     * by exactly one screen until now — so a match-play event held real cards
     * and every board in the app showed it as having none. `matchStrokeCards`
     * resolves `(matchId, slot)` to `(playerId, stageId)` and the ordinary
     * stroke aggregation takes it from there.
     */
    db.matchScorecard.findMany({ where: { eventId } }),
    /**
     * THE CARDS A TEAM ROUND ACTUALLY FILES, which nothing in this file read.
     *
     * A side playing one ball files a `TeamScorecard` with a blank `playerId`;
     * a four-ball files one per player against the same team. The individual
     * `Scorecard` table stays EMPTY for the whole round — measured on the
     * seeded club, 0 against 16, 8 and 8 team cards on three completed rounds
     * — so a counter reading `scorecards` answers zero for a round that is
     * over. See `roundProgress` for the three readers that were taking it.
     */
    db.teamScorecard.findMany({
      where: { eventId },
      select: { id: true, stageId: true, teamId: true, playerId: true, strokes: true, pickedUp: true },
    }),
    /**
     * The sides themselves, because they are the denominator.
     *
     * Counting distinct teams among the CARDS would make every team round
     * read "all in" from its first card — a side that has not started has no
     * row to be counted. A side with no round of its own plays every round
     * that has no sides of its own: `sidesOfRound`, the one answer, says which.
     * Its players too, because a hole is complete on as many balls as count.
     */
    db.team.findMany({
      where: { eventId },
      select: { id: true, stageId: true, name: true, clubGroupId: true, members: { select: { playerId: true, player: { select: { status: true } } } } },
    }),
    // The tournament's venues, so a round played at another club is scored
    // against that club's card rather than the first round's.
    db.course.findMany({ where: { ...playedOnBy(eventId) } }),
    // Tees carry the Course Rating and Slope that turn a Handicap Index into
    // the strokes a player actually receives here.
    db.tee.findMany({ where: { course: playedOnBy(eventId) }, include: TEE_CARD, orderBy: [{ position: "asc" }] }),
    // What each round says a player plays off — a committee's override, or the
    // value frozen when that round's first card came in. Rows exist only where
    // there is something to say; no row means the roster handicap, read live.
    db.roundHandicap.findMany({ where: { eventId } }),
  ]);
  const scorecards = whoQualified ? storedCards.map((c) => (heldFromBoard(c.status) ? { ...c, status: "certified" } : c)) : storedCards;
  const matchRows = whoQualified ? storedMatches.map((m) => (heldFromBoard(m.scoreStatus) ? { ...m, scoreStatus: "pending" } : m)) : storedMatches;
  // Every match with the hole it is read from, here where the data is built, so no reader below can forget the start.
  const clearedByRound: Record<string, string> = {};
  const storedStages = roundsAsStored.map((round) => {
    const { cleared, ...row } = round;
    clearedByRound[round.id] = cleared;
    // A round as every other read gives it: its type lists the column, and the row holds none (`KEPT_FROM_READS`, db.ts).
    return row as DbStage;
  });
  const matches = await withMatchStarts(eventId, event, storedStages, matchRows, db);

  const stages = asFinished ? storedStages.map((s) => (s.id === throughStageId && !s.closedAt ? { ...s, closedAt: new Date() } : s)) : storedStages;
  const scoring = scoringFrom(event);
  // Resolved once. Applied at read time rather than stored on the match, so
  // changing the rule re-decides every affected match instead of leaving old
  // results frozen under whatever was in force when the card was entered.
  const matchTiebreakers = parseMatchTiebreakers(event.matchTiebreakers);
  const players = entered.map((p) => (stillIn.has(p.id) ? { ...p, status: "confirmed" } : p));
  const confirmed = players.filter((p) => p.status === "confirmed");

  /**
   * WHO IS OUT OF A LEAGUE WEEK, read once for every counter and every row
   * (2026-10-08).
   *
   * Only the public board asked (`withAttendance` in live-board.ts), so on a
   * league night with an opt-out the board read "All in", Dan "not playing
   * this week", while Reports, the dashboard and Today said "3 of 4 cards in —
   * these standings will change" — waiting on a card nobody was coming to
   * return — and the player's own board called Dan "not started". The answer
   * is the same `resolveAttendance` the public board uses, here at the sink.
   * A tournament without weekly sign-up asks no question and nobody is out.
   */
  const attendanceMode = settingsOf(event).attendanceMode as AttendanceMode;
  const attendanceRows = tracksPerRound(attendanceMode)
    ? await db.roundAttendance.findMany({
        where: { eventId },
        select: { stageId: true, playerId: true, status: true, decidedBy: true },
      })
    : [];
  const outByStage = new Map<string, Set<string>>();
  const outOn = (stageId: string): Set<string> => {
    if (!tracksPerRound(attendanceMode)) return new Set();
    const cached = outByStage.get(stageId);
    if (cached) return cached;
    const resolved = resolveAttendance(
      attendanceMode,
      confirmed.map((p) => p.id),
      attendanceRows.filter((r) => r.stageId === stageId),
    );
    const out = new Set(resolved.rows.filter((r) => r.status === "out").map((r) => r.playerId));
    outByStage.set(stageId, out);
    return out;
  };
  const venuesById = new Map(venues.map((c) => [c.id, c]));

  /**
   * EVERY CARD THIS TOURNAMENT HAS, WHICHEVER TABLE IT IS IN — built once,
   * because "which tables hold cards" is a fact about the schema and not about
   * the question being asked of them.
   *
   * Two readers below ask a question of the shape "has anybody played": the
   * round the tournament is ON when there are no dates to go by, and
   * `resultsIn`, which is the evidence route into "Play" for a club that never
   * pressed Launch. Both were handed `scorecards` alone, and a side playing one
   * ball files a `TeamScorecard` — so a team day sat on Round 1, in Draft, with
   * its whole field out on the course.
   *
   * SPELT ONCE ON PURPOSE. Fixing the two call sites left the same spread
   * written twice, and a third reader added later would have spelt it
   * `scorecards` and been wrong in exactly the way the first two were. This is
   * the same sink shape as `standingRows` returning `[]` on its first line for
   * a manual format: state the rule where the data is built and a caller
   * written later cannot forget it.
   *
   * `actions/tournament.ts`'s `hasPlayingHistory` had this right long before
   * any of the four readers did — it puts `TeamScorecard` and `TeamMember` in
   * the same `Promise.all` as `Scorecard`. It is deliberately NOT shared with
   * this: it guards a DELETE and also counts memberships and stakes, so it
   * answers a wider question that happens to agree today, and collapsing two
   * questions that currently agree is how one function ends up subtly wrong for
   * both. The pointer is the part that was missing, not the abstraction.
   */
  const playedCards = [...scorecards, ...teamCards];

  // Every handicap below this line is a Course Handicap, not an Index.
  // Resolved once, here, because converting at each consuming site means one
  // missed site silently reinstates the original bug with no visible symptom.
  // With no rated tees the map is the raw indexes, which is exactly how the
  // app behaved before ratings existed.
  const activeHoles = holesPlayed(playingStages(stages)[0]?.holes);
  // `teeRatingsOf`: the CARD's par (the GP-1a ruling), the course each set is at, so a stored `Player.teeId` from
  // another venue is judged, and whose card it is rated for, which the ladies' default reads. It was a copy of that
  // function here; the sets it is handed are the roster's, and each round's and match's own below.
  const teeRatings = teeRatingsOf(teesForRoster(tees, event));
  // The tournament choice, falling back to first-by-position; none where it keeps no set (the Handicap Index, `rosterTeeId`).
  const defaultTeeId = rosterTeeId(tees, event);
  // Both conversions, so every consumer takes the one its own round calls
  // for. One map keyed to the first round's hole count meant a tournament
  // mixing an 18-hole round with a 9-hole one converted every handicap on
  // the first round's setting, whichever card it was scoring.
  // One policy for both hole counts: the tees a player is held to cannot
  // depend on whether the round happens to be nine or eighteen.
  const teePolicy = event?.teePolicy ?? "own";
  /**
   * The tees each player's FLIGHT plays from, from the groups already in hand.
   *
   * Under the `flight` policy this is the whole answer, and it used to be
   * absent everywhere — so a club championship off three sets scored the entire
   * field off the round's default one. No extra query here: `groups` and the
   * players' `groupId` are both already loaded.
   */
  const flightTeeOf = new Map(groups.map((g) => [g.id, g.teeId]));
  /**
   * Players WITHDRAWN after they had begun — strokes on a card in this event.
   * They are out of the field and keep their results (`removeSignup`), so they
   * are priced here as well: their row on the sheet reads WD over the figures
   * they returned, and a net figure needs the handicap they played off. The
   * maps are only ever looked up by id, so an extra entry changes nobody else.
   */
  // And DISQUALIFIED players, the same way: out of the field, results kept on
  // the record, DQ on the sheet (2026-10-08 — see actions/disqualify.ts).
  const leftField = (p: { status: string }) => hasLeftTheField(p.status);
  const withdrawnIds = new Set(players.filter(leftField).map((p) => p.id));
  const withdrawnPlayed = players.filter(
    (p) => leftField(p) && scorecards.some((c) => c.playerId === p.id && hasAnyHole(c.strokes)),
  );
  // EVERYBODY who left is priced, a card or not (14 Dec 2026): one who played only matches was in no map, so his match read his
  // raw Index, or no strokes at all, once he was withdrawn or disqualified.
  const withFlightTee = [...confirmed, ...players.filter(leftField)].map((p) => ({
    ...p,
    flightTeeId: p.groupId ? flightTeeOf.get(p.groupId) ?? null : null,
  }));
  /**
   * THE FIELD, for the lowest par being played (Rule 6.2b): everyone confirmed,
   * which is who every other reader of a round counts (`confirmedField`). The
   * withdrawn are priced above and are not in it, or a board would find a
   * different lowest par from the skins pot beside it.
   */
  const fieldForPar = withFlightTee.filter((p) => !withdrawnIds.has(p.id));
  const courseHcp18 = courseHandicapMap(withFlightTee, teeRatings, defaultTeeId, 18, teePolicy, fieldForPar);
  const courseHcp9 = courseHandicapMap(withFlightTee, teeRatings, defaultTeeId, 9, teePolicy, fieldForPar);
  const courseHcp = activeHoles === 9 ? courseHcp9 : courseHcp18;
  /**
   * THE SAME ARITHMETIC, ONCE PER ROUND, because the tees are a per-round
   * answer and these two maps are an event-wide one.
   *
   * `defaultTeeId` above is a single value for the whole tournament, so a
   * round played from a different set — a member-guest whose second day is at
   * another club, a medal off the whites when the roster sits on the blues —
   * was priced off the tournament's set whatever the round said. Now each
   * round resolves its own through `teeForPlay`, which walks round then event
   * and falls back to the first set ON THAT ROUND'S COURSE rather than the
   * first across every venue.
   *
   * Cheap: it is pure arithmetic over the confirmed field, and a tournament
   * has rounds in single figures. Built eagerly rather than lazily so the
   * resolver below stays a plain lookup.
   *
   * The event-wide maps above STAY, for a card whose round says nothing (the
   * `fallback` of the resolver below).
   */
  const courseHcpByStage = new Map<string, CourseHandicaps>();
  for (const s of stages) {
    // Only the sets at the round's course, on the card it is scored on: `teesForRound`, as every other reader of it.
    const at: PlayedAt = { stage: s, event };
    const here = teesForRound(tees, at, [s.teeId, event?.defaultTeeId]);
    const stageChain: TeeChain = { stageTeeId: s.teeId, eventDefaultTeeId: event?.defaultTeeId };
    const stageTee = teeForPlay(here, stageChain, courseIdPlayed(at));
    courseHcpByStage.set(
      s.id,
      courseHandicapMap(
        withFlightTee, teeRatingsOf(here), stageTee, holesPlayed(s.holes), teePolicy, fieldForPar,
        chosenTeeFor(here, stageChain, courseIdPlayed(at)),
      ),
    );
  }
  /**
   * AND PER MATCH, for the matches that name their own set OR their own course.
   *
   * The course too (Fable's review of #1159): a match moved to another course
   * with no set named fell to its ROUND's map, whose set is resolved against the
   * round's course — so a match at the away course was priced off the home
   * White, 20 where the away Gold gives 17. It priced right only while a stale
   * `Match.teeId` kept it in this map by accident; `setMatchCourse` now clears
   * that, as `teeAfterVenue` says. `services/handicaps.ts` already walked the
   * match's own course for its reader, so the two now agree.
   *
   * Otherwise only those. In a league with no fixed venue a pair says where they played
   * at scoring time and, since `Match.teeId` exists, off which tees — and that
   * is a fact about one pairing, not about the round the other nine matches
   * are also in. A match that names nothing is not in this map at all and
   * resolves through its round exactly as before, so the common case costs
   * nothing.
   *
   * Built eagerly like the per-round maps, and bounded by the same thing: a
   * match has to have had a set or a venue chosen ON it to appear here, which is a
   * deliberate act by a scorer rather than something every row acquires.
   */
  const courseHcpByMatch = new Map<string, CourseHandicaps>();
  // With each Best Ball player's side figure (S7, PE M1): the board's rule, so every reader of this state agrees.
  const roundHandicapBy = await eventRoundHandicapRows(eventId, stages, roundHandicaps, db);
  /** The course a round is played on, which a match naming that course and no tees of its own is played at too (n7). */
  const roundCourseOf = (stageId: string) => courseIdPlayed({ stage: stages.find((s) => s.id === stageId) ?? null, event });
  /** A player's row as ONE MATCH reads it: worked again from the index the round froze, where the match is elsewhere. */
  const rowInMatch = (m: { stageId: string } & MatchPlace, playerId: string) =>
    rowForMatch(roundHandicapBy.get(roundHandicapKey(m.stageId, playerId)), m, roundCourseOf(m.stageId)) ?? null;
  for (const m of matches) {
    if (!m.teeId && !m.courseId) continue;
    const stage = stages.find((s) => s.id === m.stageId);
    const at: PlayedAt = { match: m, stage: stage ?? null, event };
    const here = teesForRound(tees, at, [m.teeId, stage?.teeId, event?.defaultTeeId]);
    // The match's chain is written out in the `teeForPlay` call, as every pricer of a match writes it: that is how the sweep of
    // them (`a-match-elsewhere-is-priced-one-way.test.ts`) finds this one and holds it to `playersInMatch`.
    const matchTee = teeForPlay(here, { matchTeeId: m.teeId, stageTeeId: stage?.teeId, eventDefaultTeeId: event?.defaultTeeId }, courseIdPlayed(at));
    courseHcpByMatch.set(
      m.id,
      courseHandicapMap(
        playersInMatch(withFlightTee, (id) => roundHandicapBy.get(roundHandicapKey(m.stageId, id)), m, roundCourseOf(m.stageId)).players,
        teeRatingsOf(here), matchTee, holesPlayed(stage?.holes), teePolicy, fieldForPar,
        chosenTeeFor(here, { matchTeeId: m.teeId, stageTeeId: stage?.teeId, eventDefaultTeeId: event?.defaultTeeId }, courseIdPlayed(at)),
      ),
    );
  }
  /**
   * WHAT PARTS TWO PLAYERS LEVEL ON THE LOWER HANDICAP INDEX (`domain/lower-index.ts`), which is deliberately the player's
   * and not the round's: a committee giving a member two extra shots for an afternoon has not changed how good he is. The
   * round's own number is applied where a card is priced, in `handicapFor` below.
   */
  // A tournament completed before the day keeps the order it published: what each player played off, in whole strokes.
  const lowerIndex: LowerIndexAfter =
    event && completedBefore(event, LOWER_INDEX_FROM)
      ? (id) => courseHcp.get(id) ?? players.find((p) => p.id === id)?.handicap ?? NO_FIGURE
      : lowerIndexAfter(stages, roundHandicaps, players);
  const waitlist = players.filter((p) => p.status === "waitlisted");

  // Standings chain through every Round Robin stage in order: each stage scores
  // its own matches, and — when the next stage has "carry forward" enabled —
  // feeds its totalPoints (scaled by that stage's carry %) in as the next
  // stage's starting points. The final stage's numbers are the tournament's
  // standings; a single Round Robin stage behaves exactly as before.
  const rrStages = roundRobinStages(stages);
  /**
   * EACH MATCH'S OWN CARD for its toughest-holes countback (J26) — the venue
   * it was played on, not the tournament's. `countbackCardsFor` is the one
   * answer; the week view and the head-to-head record read it off this state.
   */
  const countbackCardFor = countbackCardsFor(event, stages, matches, (id) => venuesById.get(id) ?? null);

  /** `cutFieldOf` on this event's rows: one answer for the board, the money and the player app.
   *  ABOVE `playRounds`, because the round of the day is worked out by asking it (`cutMadeInto`, below). */
  const cutFields = new Map<string, ReadonlySet<string> | null>();
  const cutField = (stageId: string, moment: CutMoment): ReadonlySet<string> | null => {
    const key = `${moment} ${stageId}`;
    if (!cutFields.has(key)) cutFields.set(key, cutFieldOf(stages, scorecards, { matches, sides: teamSides }, stageId, moment));
    return cutFields.get(key) ?? null;
  };

  const playRounds = playingStages(stages);
  // A dated stroke-play league is read off the calendar; an undated one is read
  // off its cards. The old fallback here was "the last playing round", which is
  // right for a single-round event and wrong for every other one — on the
  // morning of Round 1 it named Round 2, and every screen that reads this
  // number believed it.
  // …and off the CLUB's calendar: on the server's, a Saturday round stopped
  // being the current one at 8pm in New York, with groups still out.
  const timeZone = db === prisma ? await zoneOfOrganization(event.organizationId) : await zoneOfEventOn(db, eventId);
  /** The cut into a round is made by closing the round before, or by drawing this one off a round robin's table. */
  const cutWaitsInto = (s: DbStage | undefined): boolean =>
    !!s?.cutEnabled &&
    !seededFromQualifiers(s.type) &&
    cutFeederOf(playRounds, s.id) !== null &&
    !cutMadeInto(s) &&
    !matches.some((m) => m.stageId === s.id);
  /**
   * Whether a round is finished, for a day that holds several (`roundIsFinished`). A round of matches is counted in its
   * matches, its sides' too: `roundProgress` counts a side's round in side cards, and a cup session kept by tapping has none.
   */
  const finished = (index: number): boolean => {
    const s = playRounds[index];
    const own = matches.filter((m) => m.stageId === s.id);
    const progress = roundProgress(s);
    return roundIsFinished({
      closed: s.closedAt != null || event.status === "completed",
      ...(roundIsStroke(s.type, s.format)
        ? { cardsIn: cardsIn({ ...progress, unit: "cards" }, isMatch(event.shape)), owed: progress.total }
        : { cardsIn: own.filter((m) => matchIsDone(m, m.startHole)).length, owed: isKnockoutRound(s.type) ? 0 : own.length }),
      cutWaits: cutWaitsInto(playRounds[index + 1]),
    });
  };
  /** Whether more than half the round's field is out on it, counted in what `finished` counts it in. */
  const underWay = (s: DbStage): boolean => {
    if (roundIsStroke(s.type, s.format)) return roundIsUnderWay(roundProgress(s));
    const own = matches.filter((m) => m.stageId === s.id);
    return roundIsUnderWay({ started: own.filter((m) => matchSettled(m)).length, total: own.length });
  };
  const datedIdx = currentDatedRoundIndex(playRounds, event.startOn, clubDay(timeZone), (i) => ({
    finished: finished(i),
    underWay: underWay(playRounds[i]),
  }));
  const playedIdx = datedIdx >= 0 ? datedIdx : currentPlayedRoundIndex(playRounds, playedCards, matches);
  /** Completed before the rule began: the table and the board stay on the round they were read out on. */
  const asPublished = completedBefore(event, ROUND_ROBIN_MOVES_ON_FROM);
  const dayRoundRobin = drawnRoundRobinOfItsDay(
    playRounds.map((s) => ({ playedOn: s.playedOn, drawn: rrStages.includes(s) && matches.some((m) => m.stageId === s.id) })),
    event.startOn,
    clubToday(timeZone),
  );
  const activeRrIdx = asPublished
    ? roundIndexAsPublished(rrStages, matches)
    : currentRoundIndex(rrStages, matches, playRounds[dayRoundRobin]?.id ?? null, clubToday(timeZone));
  /**
   * WITH NO GROUP MATCHES DRAWN ANYWHERE, the round being played is the
   * calendar's or the cards' answer, not the LAST round robin (2026-10-16).
   * A draft of two round robins and a knockout headed every round tool in the
   * sidebar "Round 2 · Match Play" before a match existed. `currentRoundIndex`
   * is -1 only in that state; once any round robin has matches it decides, and
   * past the last one it still answers the last.
   */
  const chainStage = rrStages[activeRrIdx] ?? null;
  /**
   * ON A DAY WITH SEVERAL ROUNDS, the day's answer comes first, whatever the rounds are: the chain knows round robins only,
   * so a medal played before one was never its answer at all. Once the whole day is finished the chain may be past it, as
   * it always could.
   */
  const onTheDay = roundsOfTheDay(playRounds, event.startOn, clubToday(timeZone)).map((i) => playRounds[i]);
  const dayRounds = onTheDay.length > 1 ? onTheDay : [];
  const dayStage = dayRounds.length > 0 ? playRounds[datedIdx] : null;
  const dayIsOver = !!dayStage && finished(datedIdx) && !!chainStage && chainStage.position > dayStage.position;
  const activeStage =
    (dayIsOver ? null : dayStage) ?? chainStage ?? playRounds[playedIdx] ?? rrStages[rrStages.length - 1] ?? null;
  // The chain runs up to the round being played, not past it. Running it to
  // the end left `overall` holding the last round's standings, which is why a
  // played Round 1 showed as zeroes while Round 2 was nominally current.
  const dayRrIdx = dayStage && activeStage === dayStage ? rrStages.indexOf(dayStage) : -1;
  const chainTo = dayRrIdx >= 0 ? dayRrIdx : activeRrIdx >= 0 ? activeRrIdx : rrStages.length - 1;
  /**
   * THE FLIGHTS A STANDING IS OF (`flightsAsOf`, H7 F3 and F10): the round's own, where a round drawn since has put the
   * survivors in new ones and everybody else in none. `confirmed` keeps today's, for the screens that set flights up.
   * The table here is the one the chain runs to, whichever round is picked, so it has Round 1's flights only until Round 2 is the active one.
   */
  const flightIds = new Set(groups.map((g) => g.id));
  const fieldAsOf = (position: number, field: DbPlayer[]): DbPlayer[] => {
    const then = flightsAsOf(rrStages, matches, flightIds, position);
    return then.size > 0 ? field.map((p) => ({ ...p, groupId: then.get(p.id) ?? p.groupId })) : field;
  };
  const tableRound = rrStages[chainTo] ?? activeStage ?? { id: "", position: 0 };
  const tableField = fieldAsOf(tableRound.position, confirmed);
  const onTheTableAfter = (round: { id: string; position: number }, field: DbPlayer[]) => field.map((p) => toDomainPlayer(p, lowerIndex(p.id, round)));
  const domainPlayers = onTheTableAfter(tableRound, tableField);

  /** THE MATCH TABLE AFTER ONE OF THE ROUND ROBINS, chained through those before it; before any of them (-1), everybody on nothing. */
  const chainedTo = (last: number, round: { id: string; position: number }, tableField: DbPlayer[]) => {
    let carried: Record<string, number> = {};
    let overall: RankedPlayer[] = computeStandings(onTheTableAfter(round, tableField), [], scoring);
    let groupStandings: GroupStanding[] = groups.map((g) => {
      const gp = onTheTableAfter(round, tableField.filter((p) => p.groupId === g.id));
      const ranked = computeStandings(gp, [], scoring);
      return { group: g, ranked, cutoff: groupCutoff(ranked, event.qualifyPerGroup) };
    });
    let activeDomainMatches: DomainMatch[] = [];

    for (let i = 0; i <= last; i += 1) {
      const stage = rrStages[i];
      // A result in dispute is held off the standings (`onBoard`, domain/board-hold.ts).
      const stageMatches = matches.filter((m) => m.stageId === stage.id).map(onBoard).map(toDomainMatch);
      const carryIn = i > 0 && stage.carryForwardEnabled ? carried : {};

      overall = computeStandings(onTheTableAfter(stage, tableField), stageMatches, scoring, carryIn, countbackCardFor, matchTiebreakers);
      groupStandings = groups.map((g) => {
        const gp = onTheTableAfter(stage, tableField.filter((p) => p.groupId === g.id));
        const ranked = computeStandings(gp, stageMatches, scoring, carryIn, countbackCardFor, matchTiebreakers);
        return { group: g, ranked, cutoff: groupCutoff(ranked, event.qualifyPerGroup) };
      });
      activeDomainMatches = stageMatches;

      const next = rrStages[i + 1];
      // Same rule as chainRoundStandings: carry points only when the two rounds
      // measure the same thing. Incompatible formats reset to zero here, the cut
      // having already carried the advancement.
      carried = carriedBetween(stage, next, overall);
    }
    return { overall, groupStandings, activeDomainMatches };
  };
  const boardChain = chainedTo(chainTo, tableRound, tableField);
  const { overall, groupStandings, activeDomainMatches } = boardChain;

  const rrMatches = activeStage ? matches.filter((m) => m.stageId === activeStage.id) : [];
  const domainMatches = activeDomainMatches;
  const movedByTheStart = playOrderCorrected(event, domainMatches);
  const standingsNotes = matchTableNotes(
    [overall, ...groupStandings.map((g) => g.ranked)],
    domainMatches,
    scoring,
    (id) => players.find((p) => p.id === id)?.name ?? "",
  );

  // Stroke-play standings (from submitted scorecards), used when the event format is stroke.
  // Par and stroke index are now resolved per round by `courseFor` below —
  // the event's card is only the fallback for a round that names no venue.
  const isStroke = event.format === "stroke";
  /**
   * The round the boards show, and whether IT is scored in strokes — see the
   * two fields on `EventState` for the defect this closes, and why the answer
   * needs the round's format as well as its type.
   *
   * Computed here, once, beside the event's own answer: four screens wrote
   * this stage expression for themselves and then all four asked the wrong
   * question about it.
   */
  /**
   * No `?? stages[0]` any more, and that is a consequence of removing the
   * "Qualification Stage" rather than a shortcut. Every remaining type is a
   * PLAYING round, so `playRounds` holds every stage, and
   * `currentPlayedRoundIndex` returns -1 only for an empty list — which means
   * `activeStage` is non-null whenever the tournament has any stage at all.
   * The fallback existed for the one type the field never played.
   */
  /**
   * THE ROUND THE FIELD HAS MOST RECENTLY PLAYED, which is not always
   * `activeStage`.
   *
   * `activeStage` is `rrStages[...] ?? rrStages[last] ?? playRounds[playedIdx]`,
   * and the second fallback beats the third UNCONDITIONALLY. So an event
   * holding any Round Robin at all can never put a medal round on the board:
   * the group phase wins even after the field has finished a Stroke Play Round
   * with every card in.
   *
   * Measured on 2026-09-12 on a league of three weeks — a match night, a legacy
   * medal and a Stroke Play Round, cards in on both medals:
   *
   *   playRounds  = Week 1, Week 2, Week 3
   *   activeStage = Week 1          <- what every board showed
   *   last played = Week 3
   *
   * That predates `boardStage` — the four boards each wrote
   * `activeStage ?? stages[0]` and had the same answer — but centralising it
   * made it one line to fix instead of five.
   *
   * ONLY A LATER ROUND WINS, deliberately. `activeStage` is also the
   * match-points chain's position and it has a rule of its own worth keeping:
   * `currentRoundIndex` prefers the round still IN PROGRESS, so a week whose
   * matches are drawn but unplayed is current, while `currentPlayedRoundIndex`
   * would fall back to the week before. Taking the later of the two keeps that
   * for a plain league — nothing moves unless the field has genuinely gone
   * past the chain — and lets a medal round reach the board, which is the
   * defect.
   *
   * BETWEEN TWO ROUND ROBINS THE CHAIN ALONE ANSWERS (18 Dec 2026): the board, the table, Score entry and What's next name
   * one round. A pair who played their Round 2 match early took the board to Round 2 over Round 1's table, with half of
   * Round 1 still out. A round robin set to a medal keeps cards, no match, and is not the chain's to answer for.
   */
  const playedStage = playRounds[playedIdx] ?? null;
  const orderOf = (s: DbStage | null) => (s ? playRounds.findIndex((r) => r.id === s.id) : -1);
  const ofMatches = (s: DbStage | null) => !!s && rrStages.includes(s) && !roundIsStroke(s.type, s.format);
  const chainAnswers = !asPublished && ofMatches(activeStage) && ofMatches(playedStage);
  const lastPlayed = !chainAnswers && orderOf(playedStage) > orderOf(activeStage) ? playedStage : activeStage;
  /**
   * PAST A CLOSED ROUND ONCE THE NEXT ONE IS READY TO PLAY (2026-10-09).
   *
   * Walked on a 120-player championship the morning after the cut: Round 1
   * closed, 40 Round 2 cards handed out by the cut, the Round 2 sheet
   * published — and the console still said Round 1 everywhere. The sidebar
   * read "Round 1 · Stroke play", the dashboard "Round 1 tee sheet · 30
   * groups" and "Cards in 118/119", and Score entry opened on a closed round,
   * while every player's phone (`meFor`) said "Playing now · Round 2". Same
   * tournament, two answers to "which round are we on".
   *
   * The board stays on a closed round until the next one is PREPARED — the
   * cut has given it cards, or its draw is out — because between the two a
   * closed round's result is the newest thing there is to read. After that the
   * committee is running the next round, and so is everybody else.
   */
  const prepared = (s: DbStage) =>
    s.teeSheetPublished || scorecards.some((c) => c.stageId === s.id) || matches.some((m) => m.stageId === s.id);
  const nextReady =
    lastPlayed?.closedAt && event.status !== "completed"
      ? playRounds.slice(orderOf(lastPlayed) + 1).find((s) => s.closedAt == null)
      : undefined;
  const boardStage = nextReady && prepared(nextReady) ? nextReady : lastPlayed;
  const boardIsStroke = boardStage ? roundIsStroke(boardStage.type, boardStage.format) : isStroke;

  /**
   * HOW FAR ALONG THE ROUNDS THAT DECIDE THE BRACKET ARE.
   *
   * `bracket-visibility.ts` is explicit that its caller "passes counts in the
   * feeder's own unit, so a stroke qualifier can pass cards returned and a
   * round robin can pass matches" — and its one caller, the dashboard, chose
   * that unit from `event.format`. One value for a whole tournament, picking
   * the unit for rounds that each carry their own.
   *
   * Measured on 2026-09-12 rather than argued about, and it is wrong in both
   * directions with the feeder FULLY PLAYED:
   *
   *   round robin inside a stroke-format event  cards 0/4 -> 0    -> HIDDEN
   *   medal qualifier inside a match event      matches 0/0 -> null -> SET
   *
   * The first is the one an organizer feels: the group phase is over, every
   * match decided, and the knockout draw is not on the dashboard at all. The
   * second is the one that misleads — `null` means "nothing feeds this", so
   * the draw reads "Set" whether or not the qualifier has been played.
   *
   * So ask each feeder in ITS unit and add them up. The two units are not the
   * same thing, and summing them is deliberate rather than sloppy: the rule
   * downstream only ever asks "what fraction of what has to happen has", and
   * for a mixed run-up the honest answer is all of it over all of it.
   *
   * Computed here because the dashboard had no business deciding it. Same
   * shape as `boardIsStroke` directly above, and for the same reason: a rule
   * enforced where the data is built cannot be forgotten by a caller.
   */
  /**
   * ONE ROUND'S PROGRESS, in the unit that round keeps its results in.
   *
   * Written once because three readers need it and every one of them used to
   * choose the unit for itself: the bracket's feeders below, the "Current
   * round" card on the dashboard, and the cards-in/matches-complete pair on
   * the dashboard and Reports. All three chose it from `event.format` and all
   * three were wrong in a mixed tournament.
   *
   * A MEDAL is measured against the FIELD, not against the cards that happen
   * to exist — otherwise one card in reads 100%. A MATCH round is measured
   * against its own fixtures, because a round robin's size is the draw rather
   * than the entry list.
   */
  /**
   * THREE COUNTS, BECAUSE "IN" AND "APPROVED" ARE DIFFERENT FACTS.
   *
   * This returned one number, `done`, measured as `hasAnyHole` — literally
   * "somebody typed a digit" — and three readers then described it as
   * finished: the dashboard's "scorecards in" and "matches complete",
   * `snapshotStanding`'s "This round is all in", and the bracket feeder.
   *
   * The schema has said otherwise all along. `Scorecard.status` models Rule
   * 3.3b in four states, and its own comments are explicit about what they
   * mean:
   *
   *     entered    written down. Not yet claimed to be right by anyone.
   *     certified  the marker and player say the scores are correct.
   *                "This is the card being returned."
   *     approved   the committee has accepted it.
   *                "Only now is it a result."
   *     disputed   someone has said it is wrong.
   *
   * None of that was read here, so a DISPUTED card counted toward "cards in"
   * exactly as an approved one did. That is not a labelling problem; it is
   * the counter answering a different question from the one the schema
   * carefully defines, and `card-approval.ts` already refuses to rubber-stamp
   * the very rows this was silently counting as done.
   *
   * THE RULES' OWN WORDS, rather than an invented middle term. "Cards in"
   * sounds precise and is not: it is the question this counter was getting
   * wrong. `certified` and `approved` are the two things a club actually
   * distinguishes, they are what the column already stores, and they are what
   * `card-approval.ts` refuses to collapse when it declines to rubber-stamp a
   * blanket approval.
   *
   *     started    somebody is out on the course
   *     certified  the card has been RETURNED
   *     approved   the committee has accepted it — now it is a result
   *
   * Approved implies certified, because a committee cannot accept a card that
   * was never handed in; `certified` is therefore the count of cards returned
   * whatever has happened to them since.
   *
   * MATCHES GET THE SAME THREE so a screen can show either unit without
   * knowing which it has — started is a hole played, certified is the match
   * DECIDED (`matchIsOver`, not `matchSettled`, which one hole satisfies), and
   * approved is `scoreStatus: "confirmed"`, the same committee step under a
   * different column name.
   *
   * `done` is kept as an alias of `certified` so every existing reader keeps
   * compiling while they are moved over one at a time.
   */
  // All four are function declarations, not consts, because `finished` asks them above, before the standings are worked out:
  // whatever they read must be declared above `playRounds`.
  function cutMadeInto(s: { id: string }): boolean {
    return cutField(s.id, "made") !== null;
  }
  /** One side's card for a round, off the cards it filed. The count of the round and one player's part of it both ask. */
  function cardOfSide(s: DbStage, t: (typeof teamSides)[number]) {
    return sideCardState(
      s,
      t.members.map((m) => ({ playerId: m.playerId, left: hasLeftTheField(m.player.status) })),
      teamCards.filter((c) => c.stageId === s.id && c.teamId === t.id).map((c) => ({ playerId: c.playerId, strokes: parseHoles(c.strokes) })),
    );
  }
  /** The sides a team round waits for, and whether each is in. `roundProgress` counts them, and a week's own page (`sidesOwed`). */
  function sidesOwed(s: DbStage): SideOwed[] {
    const drawn = isHeadToHead(s.type) ? matches.filter((m) => m.stageId === s.id && m.teamAId !== "" && m.teamBId !== "") : [];
    return sidesOfRound(teamSides, s.id).flatMap((t): SideOwed[] => {
      const card = cardOfSide(s, t);
      const own = drawn.filter((m) => m.teamAId === t.id || m.teamBId === t.id);
      const unopposed = drawn.length > 0 && own.length === 0 && t.clubGroupId !== null && card.begun === 0;
      const inField = t.members.length === 0 ? card.begun > 0 : t.members.some((m) => !hasLeftTheField(m.player.status));
      if (!inField || unopposed) return [];
      return [
        {
          teamId: t.id,
          name: t.name,
          holes: card.begun,
          begun: card.begun > 0 || own.some((m) => matchIsDone(m, m.startHole) || matchSettled(m)),
          cardIn: card.cardIn || (own.length > 0 && own.every((m) => matchIsDone(m, m.startHole))),
        },
      ];
    });
  }
  function roundProgress(s: DbStage) {
    /**
     * A TEAM ROUND FILES ITS CARDS SOMEWHERE ELSE, and is counted in SIDES.
     *
     * Foursomes and Greensomes are "Stroke Play Round" and are not head to
     * head, so this fell through to the branch below and counted `Scorecard`
     * rows — of which a team round has NONE. Every team round therefore read
     * `started: 0, certified: 0` however complete it was, with `total` counting
     * the players in the field rather than the sides in the draw.
     *
     * Three readers took that zero, and each turned it into a different false
     * sentence. `/reports` printed "Nothing returned for this round yet" over
     * eight finished sides. `nextUnplayedRound` offers "the first round nobody
     * has started" to the tee-sheet screen, so a played team round stayed the
     * next one to draw for ever. And the bracket feeder loop divides `started`
     * by `total`, so a knockout fed by a team round could never reach the
     * progress that makes its draw read "Set".
     *
     * THE UNIT IS THE SIDE, not the card and not the player. A shared-ball
     * side files one card with a blank `playerId`; a four-ball side files one
     * per player. Counting rows would say 16 for the same eight sides, and
     * counting the field would say 16 for a round only eight things can return.
     *
     * RETURNED means the side's holes are all accounted for, because
     * `TeamScorecard` has no status column — there is no marker's signature on
     * a side's card to read, so the honest reading of "returned" is "there is
     * nothing left to write down". `approved` is 0 for the same reason: no
     * committee step exists here, and inventing one would put a number on a
     * screen that no action in the app can ever change. A side has STARTED on
     * any ball; its card is in when every hole holds the balls its score is
     * made of (`sideCardState`, the team board's own answer): one in a
     * four-ball, two where the committee counts two. Counted on any ball, a
     * best-two side a ball short at the 18th put FINAL on the public board
     * while the round line said it was still on the course (12 Dec 2026).
     *
     * THE SIDES ARE THE ROUND'S AS THE BOARD FIELDS THEM (`sidesOfRound`). It
     * took only the sides that named the round, so a tournament whose sides
     * play every round read 0 of 0 and never reached Final. And a side nobody
     * is left on owes the round nothing, as a withdrawn player's card does not;
     * nor does a side with nobody on it and no card.
     *
     * AND WHERE THE SIDES MEET IN MATCHES, A SIDE IS IN WHEN ITS MATCH IS OVER
     * (H8, F2). A four-ball won 5&4 stops at the 14th and its card never fills,
     * so a finished league week read "8 of 12 in" for ever; one kept by tapping
     * holds no card at all and read none. A match conceded, or one a pair did
     * not turn up for, is over too (`matchIsDone`). A league pair with no match
     * in a week already drawn has nothing to hand in: its win, if it has one,
     * is its opponents' not being there.
     */
    if (needsTeams(s.format)) {
      const counts = sidesOwed(s);
      return {
        started: counts.filter((side) => side.begun).length,
        certified: counts.filter((side) => side.cardIn).length,
        approved: 0,
        disputed: 0,
        total: counts.length,
      };
    }
    /**
     * A NASSAU IS PLAYED AS MATCHES AND STORED AS MATCHES, whatever its stage
     * type says.
     *
     * Its type is "Stroke Play Round" — the round is eighteen holes of
     * stroke-play scoring — but a Nassau is three bets between two players and
     * `Match` rows are what it writes. `roundIsStroke` looks at the type, so it
     * answered "cards" and this counted a table the round never fills: 0 of the
     * field, for ever, over a night every pair had finished.
     *
     * Measured on the seeded club's Festival of Formats: its Nassau round holds
     * 0 `Scorecard` rows against 8 `Match` rows.
     *
     * `boardKind` is the reader that already knows this — `week-view.ts` asks
     * it the same question to decide whether a league night has been played —
     * and the answer did not travel to the counter. Same shape as the four
     * `TeamScorecard` readers and the knockout: the rule existed, in a file one
     * import away, and nothing pointed at it from here.
     */
    if (boardKind(s.format) === "nassau") {
      const own = matches.filter((m) => m.stageId === s.id);
      return {
        started: own.filter((m) => matchSettled(m)).length,
        certified: own.filter((m) => storedMatchIsOver(m, m.startHole)).length,
        approved: own.filter((m) => m.scoreStatus === "confirmed").length,
        disputed: own.filter((m) => m.scoreStatus === "disputed" && !storedMatchIsOver(m, m.startHole)).length,
        total: own.length,
      };
    }
    if (roundIsStroke(s.type, s.format)) {
      /**
       * Not a WITHDRAWN player's card (2026-10-08). It is as far as it will
       * ever get, so it is neither "still out on the course" — which the
       * dashboard printed for a player who had gone home at the turn — nor a
       * card the round is waiting for.
       */
      const own = scorecards.filter((c) => c.stageId === s.id && !withdrawnIds.has(c.playerId));
      // A cut round whose cut has been APPLIED belongs to the survivors, who
      // each hold a card for it (`applyStrokeCut`) — so its field is those
      // cards, less anybody who has since withdrawn or been disqualified. The
      // rule's arithmetic (`fieldEnteringRound`) is the answer only before the
      // cut is made; after it, "top 16 and ties" may be 17, and a survivor who
      // leaves is one fewer card owed. (An uncut round counts the confirmed
      // field, which a departure has already left.)
      const cutApplied = cutMadeInto(s);
      const roundHoles = holesPlayed(s.holes);
      const full = (strokes: string) => {
        try {
          const arr = JSON.parse(strokes) as (number | null)[];
          return Array.isArray(arr) && filledHoles(arr, roundHoles) >= roundHoles;
        } catch {
          return false;
        }
      };
      return {
        started: own.filter((c) => hasAnyHole(c.strokes)).length,
        certified: own.filter((c) => c.status === "certified" || c.status === "approved").length,
        // Finished and unsigned — see `unreturned` on the type.
        unreturned: own.filter((c) => c.status === "entered" && full(c.strokes)).length,
        approved: own.filter((c) => c.status === "approved").length,
        // Among the STARTED only, since the dashboard subtracts it from them.
        disputed: own.filter((c) => c.status === "disputed" && hasAnyHole(c.strokes)).length,
        /**
         * THE FIELD OF THIS ROUND, not the entry list of the tournament.
         *
         * A medal is measured against the field rather than against the cards
         * that happen to exist — otherwise one card in reads 100%, which is
         * the rule this line was written for and it still holds. What it got
         * wrong is WHICH field: a cut shrinks it, and after one the entry list
         * is a denominator nobody in the round belongs to.
         *
         * Read off the seeded club's Club Championship, cut to 16 of 28: a
         * COMPLETED championship where all sixteen survivors had handed in a
         * card said "Cards in 16/28 · 57% submitted". The twelve missing cards
         * belonged to players who had been cut the day before.
         */
        // Less anybody out of this league week with no card for it — they owe
        // the round nothing (see `outOn`). One who played anyway is counted.
        total: cutApplied
          ? own.length
          : Math.max(
              0,
              fieldEnteringRound(playRounds, playRounds.findIndex((r) => r.id === s.id), {
                total: confirmed.length,
                flights: groups.map((g) => confirmed.filter((p) => p.groupId === g.id).length),
              }) - [...outOn(s.id)].filter((id) => !own.some((c) => c.playerId === id)).length,
            ),
      };
    }
    const own = matches.filter((m) => m.stageId === s.id);
    return {
      started: own.filter((m) => matchSettled(m)).length,
      certified: own.filter((m) => storedMatchIsOver(m, m.startHole)).length,
      approved: own.filter((m) => m.scoreStatus === "confirmed").length,
      // Only among the unfinished: `certified` above already counts a match
      // that is over whatever its status, so counting an over-and-disputed
      // one here too would subtract it twice from "still being played".
      disputed: own.filter((m) => m.scoreStatus === "disputed" && !storedMatchIsOver(m, m.startHole)).length,
      total: own.length,
    };
  }

  const bracketIdx = stages.findIndex((s) => isKnockoutRound(s.type));
  const feeders = bracketIdx >= 0 ? stages.slice(0, bracketIdx) : [];
  let feederDone = 0;
  let feederTotal = 0;
  for (const f of feeders) {
    /**
     * STARTED, because the bracket is asking a different question.
     *
     * `bracketVisibility` wants to know whether the thing that DECIDES the
     * draw has got far enough to mean something — "has the field been out",
     * not "have the cards come in". Those are different questions and this is
     * the one it has always asked.
     *
     * Using `certified` here would hold the draw at "Provisional" for ever on
     * one player who picks up on the 17th and never returns a full card: the
     * qualifier could not reach 1, and `feederProgress >= 1` is what makes the
     * draw read "Set". A screen that never goes firm is a worse answer than a
     * screen that goes firm slightly early.
     */
    const p = roundProgress(f);
    feederDone += p.started;
    feederTotal += p.total;
  }
  // Null still means "nothing feeds it", which the rule reads as "show the
  // draw" — right for a straight knockout, and now reached only when there
  // genuinely is no feeder rather than when the unit was the wrong one.
  const bracketFeederProgress =
    bracketIdx < 0 || feeders.length === 0 ? null : feederTotal <= 0 ? null : Math.min(1, feederDone / feederTotal);

  /**
   * THE ROUND ON THE BOARD, counted the same way.
   *
   * The dashboard and Reports each wrote this pair for themselves —
   * `strokeStandings.filter(thru > 0).length` against the field, or
   * `matchProgress` — and chose between them on the EVENT's format. Two copies
   * of one sentence, in two files, both asking the wrong question.
   *
   * `unit` so a screen can name what it is counting without working it out
   * again from the format. "7/33 scorecards in" and "12/24 matches complete"
   * are the same fact about two kinds of round.
   */
  const progressOfCards = (boardStage: DbStage | null, boardIsStroke: boolean) => {
  const bp = boardStage
    ? roundProgress(boardStage)
    : { started: 0, certified: 0, approved: 0, disputed: 0, total: 0 };
  return {
    started: bp.started,
    certified: bp.certified,
    approved: bp.approved,
    disputed: bp.disputed,
    unreturned: bp.unreturned ?? 0,
    total: bp.total,
    /**
     * The bar measures CERTIFIED, which is what the number beside it says.
     *
     * It measured "somebody typed a digit" and was labelled "in", so a round
     * where every player had written one hole down read 100%.
     */
    pct: bp.total > 0 ? Math.round((bp.certified / bp.total) * 100) : 0,
    unit: (boardStage && needsTeams(boardStage.format)
      ? "sides"
      : // A Nassau's stage type says stroke play and its results are matches,
        // so the word has to come from the same reader the count does.
        boardStage && boardKind(boardStage.format) === "nassau"
        ? "matches"
        : boardStage && !boardIsStroke
          ? "matches"
          : "cards") as "cards" | "matches" | "sides" | "ties",
  };
  };

  /**
   * THE ROUND NOBODY HAS STARTED, which is what a tee sheet is drawn FOR.
   *
   * `boardStage` is the round with the newest results and `activeStage` is the
   * match-points chain's position; neither is "the one to draw next", and
   * `/foursomes` had no third answer to reach for. Its own note says the
   * screen exists so "next week's sheet could be drawn ahead", and it opened
   * on `activeStage` — which on the Demo Cup is Round 1, with Rounds 1 and 2
   * behind the field.
   *
   * The FIRST round with nothing on it, in play order, so a tournament part
   * way through offers the next one rather than the last. Counted through
   * `roundProgress`, which already knows that a medal's results are cards and
   * a match round's are fixtures — a round robin drawn but unplayed has
   * `done: 0` and is correctly still the next one to draw.
   *
   * Null once every round has something on it. That is a real state — the
   * tournament is over, there is nothing left to draw — and callers fall back
   * to the round on the board, which is the one somebody reopening a finished
   * sheet wants.
   */
  /**
   * STARTED, not certified — the distinction the three counts exist for.
   *
   * "Nothing on it" means nobody has written anything down. A round where
   * cards are entered but not yet certified HAS something on it: those players
   * are out on the course, and offering their round as the next one to draw
   * would hand an organizer a sheet for a round already being played.
   *
   * This read `done`, which until 2026-09-17 was `hasAnyHole` and is now
   * `certified`. Both answers are wrong for this question in opposite
   * directions, which is why the alias was a bad idea and is gone.
   */
  const nextUnplayedRound = playRounds.find((s) => roundProgress(s).started === 0) ?? null;

  const stageById = new Map(stages.map((s) => [s.id, s]));
  /** For `matchHandicapFor`, which needs a match's round before it can price it. */
  const matchById = new Map(matches.map((m) => [m.id, m]));

  /**
   * Playing Handicap, not Course Handicap: the format's allowance — 95% for an
   * individual medal or Stableford under WHS Appendix C, or whatever the
   * committee set on the round — applied to the strokes this card receives.
   *
   * Shared with the weekly view via strokeHandicapResolver so a league night
   * and the event totals can never price the same card differently.
   */
  const handicapCtx: Parameters<typeof strokeHandicapResolver>[0] = {
    stageById,
    courseHcpByStage,
    courseHcp9,
    courseHcp18,
    fallback: courseHcp,
    // One lookup, built once, so every board in this event reads the same row.
    // A round with no row resolves exactly as it did before this existed.
    roundHandicapFor: (playerId, stageId) => roundHandicapBy.get(roundHandicapKey(stageId, playerId)) ?? null,
  };
  const handicapFor = strokeHandicapResolver(handicapCtx);
  // The same figure with its parts, off the same context — `handicapFor` is
  // this one's `.playing` (see `strokeHandicapResolver`).
  const handicapPartsFor = strokeHandicapPartsResolver(handicapCtx);

  /**
   * The course each round is played on, walking round → event.
   *
   * `Stage.courseId` has existed as long as the venue library and nothing in
   * production ever read it — `courseForRound` had zero callers — so every
   * round of a two-course tournament was scored against round one's par and
   * stroke index. Resolved once per round rather than per card.
   */
  const roundCards = new Map<string, { pars: number[]; holeDifficulty: number[]; name: string }>();
  const courseFor = (stageId: string) => {
    const cached = roundCards.get(stageId);
    if (cached) return cached;
    const stage = stageById.get(stageId);
    const roundCourse = stage?.courseId ? venuesById.get(stage.courseId) ?? null : null;
    // The one chain (`roundCard`): the round's venue, then the tournament's
    // course, narrowed to the nine actually played — nine holes of an
    // eighteen-hole card carry stroke indexes scattered through 1..18, and
    // allocating off those gives the wrong holes.
    const applied = roundCard(stage, event, roundCourse);
    const value = { pars: applied.pars, holeDifficulty: applied.strokeIndex, name: courseCalled(event, roundCourse) };
    roundCards.set(stageId, value);
    return value;
  };

  /**
   * Which rounds this board may add together.
   *
   * Every card in the event used to be summed into one column and labelled
   * with whatever the ACTIVE round happened to measure. Three different
   * tournaments were wrong in three ways at once: a hand-scored round was
   * ranked the moment it shared an event with a scored one; a gross round was
   * ranked by net; and two rounds measuring different things were added
   * together and presented as a total.
   *
   * The rule is the one the match-play carry already uses — rounds add up when
   * they measure the same unit — plus the one the weekly view already applies:
   * a hand-scored round has cards and adding them up produces a ranking the
   * club never played for.
   */
  /**
   * THE ROUND ON THE BOARD SETS THE UNIT, not the match-points chain's round.
   *
   * This read `activeStage`, which for any event holding a Round Robin is a
   * Round Robin — so `carryUnitsCompatible` measured every other round against
   * MATCH PLAY, and a Stroke Play Round in the same tournament was filtered
   * out of `strokeRounds` entirely. Its cards were then counted nowhere.
   *
   * Read off the Demo Cup on 2026-09-12, read-only:
   *
   *   strokeRounds = Round Robin | Single Match Stage | Bracket Stage
   *   strokeUnit   = "match points"
   *   cards on the medal round = 7, of which 0 were in strokeRounds
   *
   * The RULE below is right and unchanged — rounds add up when they measure
   * the same unit, and a hand-scored round is never added at all. It was the
   * choice of WHICH round sets the unit that was wrong, and it is the same
   * wrong question `boardIsStroke` exists for.
   *
   * AND THE BOARD'S ROUND IS NOT THE ANSWER EITHER where the rounds are scored
   * in different ways (ruling 1, 13 Dec 2026): the board moves by itself, so a
   * medal week coming up emptied three Stableford weeks out of a season.
   * `overallRounds` decides which rounds are added and on what basis, from the
   * rounds as they are set up, and each round's own table is this same function
   * over that one round. The rounds and the basis are handed in, so nothing in
   * here can choose them a second time.
   */
  const throughPosition = throughStageId ? stages.find((s) => s.id === throughStageId)?.position : undefined;
  const boardRules = boardRulesFor(event);
  const strokeTableOf = ({
    unitOf,
    rounds: strokeRounds,
    gross: grossBasis,
    inFlight,
    otherLegs = [],
    cuts = [],
  }: {
    /** The round whose unit the table is in. */
    unitOf: DbStage | null;
    /** The rounds added together. */
    rounds: DbStage[];
    gross: boolean;
    /** The round being played now, whose unplayed holes are charged to nobody yet (`chargedHoles`). */
    inFlight: DbStage | null;
    /**
     * Rounds of the same competition that are NOT in this table, where it is read part-way: "after Round 1" of a 36-hole
     * medal, or one leg's own sheet. A leg has no winner to break a tie for (Rule 3.3a), so level players share the place
     * as they did on the board that night. The table after round one parted them on countback, under a line that said Tied.
     */
    otherLegs?: DbStage[];
    /** The cut into these rounds, where they are scored another way than the rounds before, and any cut after it: its round, and the table it was taken on. */
    cuts?: { into: DbStage; table: () => StrokeTable }[];
  }): StrokeTable => {
  const strokeRoundIds = new Set(strokeRounds.map((s) => s.id));
  const strokeUnit: StandingsUnit = unitOf ? standingsUnit(unitOf.format, unitOf.scoringBasis) : "strokes";

  /**
   * Every card the field has returned, whichever table it lives in.
   *
   * A stroke round writes `Scorecard`; a match round writes `MatchScorecard`
   * keyed by slot. They are the same fact — a player's gross strokes, hole by
   * hole — so they are added up by the same function, with the same allowance
   * and the same countback. Writing a second copy of that arithmetic for match
   * play is precisely how two screens come to disagree about one player's net
   * score.
   *
   * Team cards are not here: `TeamScorecard` holds a SIDE's card, and in a
   * shared-ball format there is one card for two people. Crediting it to either
   * of them would put a round on the board that neither played.
   */
  // A match in dispute takes its cards off the board with it (`heldFromBoard`).
  const joinedMatchCards = matchStrokeCards(matchCards, matches.filter((m) => !heldFromBoard(m.scoreStatus))).filter((c) =>
    strokeRoundIds.has(c.stageId),
  );
  const strokeAgg = aggregateStroke(
    parseStrokeCards([
      // One round, counted once. A player can hold rows in BOTH tables for one
      // round — a pairings stage scored as a medal writes `Scorecard` while its
      // matches exist, and changing a round's Format leaves the old rows behind
      // because only `clearRoundScores` ever deletes a card. Summing them
      // doubles a gross and reports 36 holes owed for an eighteen-hole round.
      // See `withoutSupersededStrokeCards` for why the match cards win.
      ...withoutSupersededStrokeCards(
        // A card held in dispute is not ranked (`cardsOnBoard`); the review
        // queue below still counts it, from `scorecards` itself.
        cardsOnBoard(scorecards.filter((c) => strokeRoundIds.has(c.stageId))),
        joinedMatchCards,
      ),
      ...joinedMatchCards,
    ]),
    {
      courseFor,
      handicapFor,
      holeStrokesReceived,
      /**
       * The table each ROUND is scored on.
       *
       * This passed the standard table for everything and then ranked on the
       * result whenever the unit said "modified Stableford points". The two
       * tables order a field differently — six birdies and three doubles is
       * 36 standard and +3 modified; one birdie and seventeen pars is 37 and
       * +2 — so the leaderboard, which used the right table, and the honours
       * board, the cut, the season table and the play-off seeding, which read
       * these standings, named different winners for the same round.
       */
      stablefordPointsForHole: stablefordTableFor(
        (stageId) => stageById.get(stageId)?.format,
        stablefordPointsForHole,
        modifiedStablefordForHole,
      ),
      allocationHoles,
      // A pick-up, and a blank on a closed Modified round, score as a hole not holed out (`Unholed`, Golf Pro, 8 Dec 2026).
      unholed: (stageId) => {
        const s = stageById.get(stageId);
        return { table: pointsTableOf(s?.scoringBasis, s?.format), closed: !!s && skinsRoundClosed(s, event) };
      },
    },
  );
  // Stableford ranks by points descending (higher is better). Everything else
  // ranks by strokes ascending — GROSS strokes for a gross round, which is the
  // whole of that round's point: a scratch competition ranked by net is a
  // different competition, and the board was silently running it.
  const stableford = strokeUnit === "Stableford points" || strokeUnit === "modified Stableford points";
  /**
   * The one thing this competition is decided by, named once.
   *
   * Everything that orders, ties or separates a stroke row reads this — the
   * sort, the shared-rank pass and the countback's per-hole basis — so none of
   * them can come to disagree about which number is the competition. They did:
   * the countback was corrected to the basis and the sort feeding it kept a
   * cross-basis secondary. See `scoreOnBasis`.
   */
  const rankingBasis: RankingBasis = stableford ? "stableford" : grossBasis ? "gross" : "net";
  /**
   * The board's own caption, named once and stored on the state, so every
   * reader that asks "net or gross" reads the same word. `unitIsNet` turns it
   * into the boolean `toParOnBasis` wants — the same step `standingRows` takes
   * from `state.strokeUnitLabel`, done here too so the leader highlight and the
   * dashboard flight card cannot reach a different answer.
   */
  const strokeUnitLabel =
    strokeUnit === "strokes" ? `${grossBasis ? "gross" : "net"} strokes` : strokeUnit;
  const boardIsNet = unitIsNet(strokeUnitLabel);
  /**
   * The card a countback reads, and how long it is.
   *
   * The LAST stroke round, because "the last nine" means the closing nine of
   * the round just played rather than the tail of a two-day total — and
   * because concatenating rounds would make the answer depend on the order
   * the cards were queried in, which is the defect this replaces.
   *
   * On the basis the competition was played on. A net comp separated on gross
   * hands the prize to exactly the low handicapper a countback exists to stop.
   *
   * The last round that COUNTED: one rained off is not a round of the competition (`roundsOfTheCompetition`). An event
   * completed before the line keeps the places it was published on (`boardRulesFor`).
   */
  const playedIn = (roundId: string) => [...strokeAgg.values()].some((a) => (a.holesPlayedByStage.get(roundId) ?? 0) > 0);
  const competitionRounds = roundsOfTheCompetition(
    strokeRounds.map((s) => ({ stage: s, over: s.closedAt != null || event.status === "completed", played: playedIn(s.id) })),
    boardRules,
  ).map((r) => r.stage);
  // Those legs, less any rained off: with one still to count, or counted elsewhere, no card here is the last round's.
  const legsElsewhere = roundsOfTheCompetition(
    otherLegs.map((s) => ({ stage: s, over: s.closedAt != null || event.status === "completed", played: scorecards.some((c) => c.stageId === s.id && hasAnyHole(c.strokes)) })),
    boardRules,
  ).filter((r) => r.played || !r.over).map((r) => r.stage);
  const lastStrokeRound = legsElsewhere[legsElsewhere.length - 1] ?? competitionRounds[competitionRounds.length - 1] ?? null;
  const lastRoundHoles = holesPlayed(lastStrokeRound?.holes);
  /**
   * On the basis the competition was RANKED on, which for a points
   * competition is points.
   *
   * This read net strokes for Stableford too. Points are capped — nothing
   * worse than a net double bogey scores at all — so two cards level on
   * points can be several net strokes apart, and separating them on strokes
   * decides a Stableford competition by a measure it does not use. The
   * player who blobbed the 17th and 18th is behind on net strokes and level
   * on points, which is the whole point of the format.
   *
   * And on a NET basis, the handicap comes off in fractions of the playing
   * handicap (Committee Procedures 5A(6)) for an event created from
   * 2026-11-09; one created before keeps hole-by-hole net
   * (`netCountbackMethodFor`). `countbackCardOn` is the one place it is built.
   */
  const netCountback = netCountbackMethodFor(event.createdAt);
  const cbCard = (playerId: string, basis: RankingBasis) => {
    const perStage = strokeAgg.get(playerId)?.holesByStage;
    const card = lastStrokeRound ? perStage?.get(lastStrokeRound.id) : undefined;
    if (!card) return noCardToCountBack(playerId, lastRoundHoles);
    return countbackCardOn(playerId, card, basis, netCountback);
  };
  // Points run the other way: most wins. See countbackCompare's `higherWins`.
  // The decision with its working (`countbackDecision`, the domain's
  // `countbackBetween`), so the place a board prints and the sentence saying
  // what decided it are one call.
  // The last round's score is compared first only where the board sums more than one stroke round
  // (`CountbackRounds`): one round's score is the total the two are already level on.
  const cbRounds: CountbackRounds = countbackRoundsOver(competitionRounds.length, boardRules);
  // And a hole with no points on it is a pick-up worth 0 only once the cards are in: the last round closed or the
  // event completed. While the round is open the same blank may be a hole not yet played (`CountbackOn`, 9 Dec).
  // Only a round somebody PLAYED has cards to be in: a last round rained off is nobody's zero.
  const lastRoundPlayed = lastStrokeRound !== null && playedIn(lastStrokeRound.id);
  const cardsReturned = lastRoundPlayed && (lastStrokeRound?.closedAt != null || event.status === "completed");
  const cbOn = (basis: RankingBasis) =>
    countbackOnBoard({ basis, modified: strokeUnit === "modified Stableford points", cardsReturned, rules: boardRules });
  const cbDecide = (a: ReturnType<typeof cbCard>, b: ReturnType<typeof cbCard>, basis: RankingBasis) =>
    countbackDecision(a, b, lastRoundHoles, cbRounds, cbOn(basis));

  /**
   * THE HOLES A PLAYER IS MEASURED OVER — which is NOT the holes they played.
   *
   * `scoreOnBasis` ranks a points board on `points - levelPoints`, and
   * `levelPoints` was `2 * thru`: what a level round scores over the holes this
   * player has played. That is exactly right for a round IN FLIGHT and exactly
   * wrong for a round that is over, because the two produce the same number out
   * of opposite facts — "has not played those holes YET" and "did not turn up".
   *
   * Its own docstring says the term "collapses to a constant once everybody has
   * finished, so a completed round ranks exactly as it always did". True of ONE
   * round. Across a season it is false, and nothing noticed: a player who plays
   * three weeks of four is normalised over three weeks, so the board ranks on
   * points PER HOLE. No club has ever run a league that way.
   *
   * MEASURED on the seeded club's Thursday Evening League, 2026-09-22, four
   * weeks in, on the console board a committee reads:
   *
   *     1  Greta      135 pts  thru 54   (+27 vs level)
   *     2  Kwame      170 pts  thru 72   (+26)
   *     3  Hattie     133 pts  thru 54   (+25)
   *     8  Bernadette 149 pts  thru 72    (+5)
   *
   * Ordered perfectly on a figure the board does not print, under a caption
   * saying it ranks on Stableford points, headed "Greta Lindqvist leads on 135
   * Stableford pts" while three players have more. And the league's own week
   * view — same league, same night — ranked Kwame first on 170. Two screens,
   * one question, different leaders.
   *
   * So a SETTLED round is charged at its full value to everyone, played or not,
   * and only the round still in flight is charged at holes played. A missed
   * week then costs what it costs at every golf club: the points it was worth.
   * Everybody carries the same settled term, so the order collapses to the
   * points total — which is what the caption has always claimed and what the
   * week view has always shown.
   *
   * ONLY A POINTS BOARD READS THIS, via `levelPoints`. That is what makes the
   * per-round hole count safe to take off the stage: a round robin files three
   * cards against one stage and would be undercounted here, and a round robin
   * is match play, so `carryUnitsCompatible` has already kept it out of the
   * rounds a Stableford board counts.
   *
   * A player who joined the league late is charged for the weeks before they
   * arrived, which is deliberate and is how a league table works — you cannot
   * win it by entering in week six. A club that wants best-N-of-M wants a
   * different competition, recorded in `docs/deferred-register.md`.
   */
  /**
   * A SEASON RANKS ON THE TOTAL; only a single live round normalises.
   *
   * `levelPoints` subtracts a level score so a player thru 9 is not buried on a
   * smaller Stableford total than one thru 18 — exactly right for a ONE-DAY
   * board, where everybody ranked is on the same live round. Across a SEASON it
   * is wrong: the "active round" here is `boardStage`, the most recent PLAYED
   * week, and charging it at holes-played while every other week is charged full
   * (see `chargedHoles`) hands a 36-point gift to whoever SKIPPED that one week,
   * floating them above higher-scoring members. Measured on the seeded Thursday
   * Evening League, 2026-09-23: Priyanka on 87 (skipped the board week) ranked
   * 11th, above Rafe on 112 (played it) at 13th, and Dilip 105 tied Lena 69 at
   * 15th on `points − levelPoints` — a board no club would recognise.
   *
   * The week view (`standingsWithMovement`) ranks the season on the RAW total
   * and is the screen a club sends its members; the two readers must agree. So
   * with more than one stroke round, take NO round as in flight: every round is
   * charged full, `levelPoints` is the same constant for everyone, and the order
   * collapses to the points total — which is what the caption claims and what
   * the week view shows. A single round keeps the live-board normalisation.
   *
   * The switch is STRUCTURAL — how many stroke rounds — never inferred from a
   * date, in keeping with Ajay's rule below that "over" is an organizer closing
   * a round, never the calendar. It moves only ordinary multi-round Stableford
   * boards: gross and net carry `levelPoints = 0`, modified Stableford a zero
   * multiplier, and a single round is unchanged.
   */
  const isSeason = strokeRounds.length > 1;
  /**
   * AND A ROUND THE COMMITTEE HAS CLOSED IS NOT IN FLIGHT (15 Nov 2026). The
   * live normalisation compares players who are different distances round; in
   * a closed round nobody is still out, and a hole not played scores no points
   * (Rule 21.1c). Left "in flight", twelve pars for 24 points read level with
   * eighteen for 36 and above eighteen for 34: points per hole played, which is
   * not the competition (Rule 21.1a, the most points wins). Closed, every card
   * is charged the whole round and the order is the points
   * (`a-short-card-is-judged-by-its-own-format.audit.test.ts`).
   */
  const activeRoundId = isSeason || inFlight?.closedAt ? null : (inFlight?.id ?? null);
  const levelRounds = strokeRounds.map((s) => ({ id: s.id, holes: holesPlayed(s.holes) }));
  const levelHoles = (a: StrokeAgg): number => chargedHoles(a, levelRounds, activeRoundId);

  /**
   * A PLAYER WHO MISSED A CLOSED ROUND HOLDS NO POSITION — on a STROKE board.
   *
   * `parThru` is par for the holes a player actually played, so an aggregate
   * measures them over their own rounds and nobody else's: one round at +4
   * out-ranked two rounds at +6, which is the defect recorded in
   * `docs/deferred-register.md` and the reason `Stage.closedAt` now exists.
   *
   * POINTS AND STROKES NEED DIFFERENT TREATMENT, which is why this is gated
   * (`noReturnRound`). A missed week costs a SEASON player the points it was
   * worth and they stay on the table — `chargedHoles` does that, and unranking
   * them would be wrong, because a season ranks everybody who turned up at
   * all. A Stableford the Committee made ONE COMPETITION is another thing
   * (`everyRoundCounts`, B152-c, Rule 21.1: the winner completes ALL rounds): no card
   * at all for a closed round holds no total and no place, a short card stays
   * ranked. Strokes
   * cannot express the same thing: charging par with no strokes against it
   * would read as 72 under par, so the honest answer is the standard one — a
   * player who has not completed the competition is shown without a place,
   * exactly as a card that stopped short already is (Rule 3.2a(3)).
   *
   * CLOSED, NOT MERELY PAST. Ajay's call on 2026-09-23, and it is the safe
   * one: the round is over when the organizer says so, never inferred. Every
   * stored round is open until somebody closes one, so this changes nothing
   * for an existing tournament and cannot unrank a field because a round
   * exists that nobody has played yet — which is the failure "not the active
   * round" would have produced here, and why `chargedHoles` above keeps its
   * own looser test rather than sharing this one.
   *
   * AND ONLY A ROUND OF THE COMPETITION (ruling 5, 12 Dec 2026). Completing closes a round nobody played and says
   * "results will be decided on the rounds played"; it then took the place of every player in a 36-hole medal, for a
   * second round none of them could have played. A round the Committee cancelled is missed by nobody.
   */
  const closedRoundIds = competitionRounds.filter((s) => s.closedAt).map((s) => s.id);
  /**
   * The first closed round this player did not COMPLETE, or null: no card for
   * it, or a card with holes missing (15 Nov 2026, G2). In stroke play every
   * hole must be holed out (Rule 3.3c), and a closed round is one no more holes
   * are coming for, so twelve holes of it are no more a round's score than
   * none. Asking only "are the holes zero" ranked a player four under "thru
   * 30" first among cards of 36
   * (`a-short-card-in-a-closed-round-holds-no-place.audit.test.ts`).
   *
   * Against ONE round's length, though a round robin files several cards
   * under one round: fewer holes than a single card owes is short whatever
   * else is true, and a match that stopped early is `stoppedShort`'s to judge.
   *
   * ONLY A ROUND OF INDIVIDUAL STROKE PLAY OWES EVERY HOLE (`holesToComplete`,
   * the one answer). A four-ball partner who picked up has completed the round
   * (Rule 23.2b), and the first cut of this asked eighteen holes of them too:
   * closing a four-ball round took the place of every partner with a blank
   * hole (`a-short-card-is-judged-by-its-own-format.audit.test.ts`).
   */
  const holesOwedIn = new Map(strokeRounds.map((s) => [s.id, holesToComplete(s)]));
  // The decision is `noReturnRound` (domain/stroke-agg.ts), so the matrix holds it and no screen can decide it again.
  const closedWithHolesOwed = closedRoundIds.map((id) => ({ id, holesOwed: holesOwedIn.get(id) ?? 1 }));
  const missedClosedRoundId = (a: StrokeAgg): string | null =>
    noReturnRound(a, closedWithHolesOwed, { stableford, everyRoundCounts: everyRoundCounts(event) });
  const missedAClosedRound = (a: StrokeAgg): boolean => missedClosedRoundId(a) !== null;
  /**
   * The closed round to NAME, whatever the board ranks on (2026-10-08, grid
   * cell T49). A LEAGUE's points board keeps the missed-week player ranked —
   * the missing points already cost them — so `missedClosedRoundId` is null
   * for it (a one-competition Stableford with no card is unranked, B152-c). But a
   * player with no card at all for the only closed round still read "not
   * started" under FINAL. The words are not the ranking: this only ever
   * surfaces where the row is unranked or has nothing on it, or a league's.
   */
  const closedRoundNotPlayed = (a: StrokeAgg): string | null =>
    closedRoundIds.find((id) => (a.holesPlayedByStage.get(id) ?? 0) === 0) ?? null;
  const nameOfRound = (id: string): string => {
    const st = stages.find((s) => s.id === id);
    // The description only where it is a name — see `roundKicker`. Every round
    // carries its type's blurb as a description, so this captioned a missed
    // cut "didn't play The field plays the round and returns cards; …".
    return roundKicker(st?.description, roundLabel(stages, id) || "a round");
  };

  // At the sink, as money and a round scored by hand are, so that no screen, print, season or cut can show a place off it.
  const offNoIndex = rankingBasis === "gross" ? undefined : strokeRounds.find((s) => playedIn(s.id) && scoredOffNoIndex(event, s, courseFor(s.id)));
  const boardWaits = offNoIndex ? boardWaitsWords({ round: nameOfRound(offNoIndex.id), course: courseFor(offNoIndex.id).name, points: stableford, over: isFinished(event.status) }) : null;
  /**
   * BEST NET, AND WHICH ROUNDS IT ASKS. Where the board itself ranks net, best net IS the board's own order, so it waits with the board
   * and for the same rounds: a gross round in the total is let off, its places needing no index. On any other board, gross or points,
   * best net is an order of its own and asks every round in the total, a gross one too. It waits there with no card at all as it does
   * with pars and no index (golf ruling, 24 Dec 2026, B2): on neither can anybody say where the strokes fall.
   */
  const netWaitsOver = (s: DbStage) => {
    const card = courseFor(s.id);
    const why = noStrokesFrom(event, card);
    return why && noNetOrderWords({ course: card.name, why });
  };
  const offNoNet = rankingBasis === "net" ? offNoIndex : strokeRounds.find((s) => playedIn(s.id) && noStrokesFrom(event, courseFor(s.id)));
  const netWaits = offNoNet ? netWaitsOver(offNoNet) : null;
  const waitsOn = (basis: RankingBasis): boolean => (basis === "gross" ? false : (basis === "net" ? netWaits : boardWaits) !== null);

  /**
   * WHO AN APPLIED CUT LEFT OUT, by the round they were cut after.
   *
   * The same field `strokeCutField` answers for the player app, read off rows
   * already loaded: a round with a cut, out of a CLOSED individual stroke
   * round, belongs to the players holding a card for it — `applyStrokeCut`
   * gives every survivor one and nobody else. A round with no cards yet has
   * not had its cut applied, so it says nothing about anybody.
   *
   * Only a round INSIDE these standings: ranked through round 1 — the round
   * picker on round 1, or `applyStrokeCut` ranking the feeder to RE-MAKE the
   * cut after a correction — nobody has missed anything yet. Without that the
   * cut fed on itself, and a player a corrected score lifted above the line
   * stayed out because the last cut had left them out.
   */
  const cutAfter = new Map<string, string>();
  for (const round of playRounds) {
    const field = strokeRoundIds.has(round.id) ? cutField(round.id, "made") : null;
    if (!field) continue;
    // The round the cut was taken out of, which need not be the one beside it (`cutFeederOf`).
    const feeder = cutFeederOf(playRounds, round.id)!.feeder;
    for (const p of confirmed) {
      if (!field.has(p.id) && !cutAfter.has(p.id)) cutAfter.set(p.id, nameOfRound(feeder.id));
    }
  }

  /**
   * WHO STARTED, AS A STROKE CUT COUNTS THEM (FV5, the Golf Pro's rulings of
   * 8 Dec 2026). A percentage cut is taken of the players who teed off in the
   * first round of its PHASE — the first round these standings count, or, once
   * a cut has been made, the round it was made into (RULING second-cut) — not of
   * the cards that came back, and never of the original field. So a cut after
   * 36 holes is sized on who started round 1, and a second cut after 54 on who
   * made the first and started round 3. A no-return started; so did a player
   * withdrawn or disqualified after teeing off (`withdrawnPlayed` holds the ones
   * with a hole on a card); a player with no hole on that round's card never
   * did, even holding a card the cut gave them. A player an earlier cut left
   * out is no longer in this cut's field (`cutAfter`, and for a player who has
   * since left the field, no card for a round a cut was made into).
   */
  // Started = a hole entered; the committee's NR mark (RULING started-mark) is to be added to this test.
  const firstStrokeRound = [...strokeRounds].reverse().find((r) => cutMadeInto(r)) ?? strokeRounds[0];
  const madeCutFields = playRounds
    .filter((r, i) => i > 0 && strokeRoundIds.has(r.id))
    .flatMap((r) => cutField(r.id, "made") ?? []);
  const teedOffFirst = new Set(
    firstStrokeRound
      ? [...scorecards, ...joinedMatchCards]
          .filter((c) => c.stageId === firstStrokeRound.id && hasAnyHole(c.strokes))
          .map((c) => c.playerId)
      : [],
  );
  // The last round these add up says which flights the stroke standings are read by.
  const cardsPosition = throughPosition ?? strokeRounds[strokeRounds.length - 1]?.position ?? activeStage?.position ?? 0;
  const cutStarters: CutCandidate[] = fieldAsOf(cardsPosition, [...confirmed, ...withdrawnPlayed])
    .filter((p) => teedOffFirst.has(p.id) && !cutAfter.has(p.id) && madeCutFields.every((f) => f.has(p.id)))
    .map((p) => ({ id: p.id, groupId: p.groupId ?? null }));

  // A player's Stableford cards as a gross prize reads them (`hasAStrokeTotal`, Rule 3.3c): a pick-up has points and no
  // strokes. Only the rounds a pick-up is offered on, and only the cards the board reads.
  const strokeTotalCards = new Map<string, Array<StrokeCardForTotal & { stageId: string }>>();
  for (const c of cardsOnBoard(scorecards)) {
    const round = strokeRoundIds.has(c.stageId) ? stageById.get(c.stageId) : undefined;
    if (!round || !offersPickUp(round.scoringBasis, round.format)) continue;
    const holes = holesPlayed(round.holes);
    const strokes = JSON.parse(c.strokes) as (number | null)[];
    const pickedUp = saidPickedUp(strokes, storedPickUpMarks(c.pickUpMarks, holes), pointsTableOf(round.scoringBasis, round.format));
    const over = round.closedAt != null || event.status === "completed";
    strokeTotalCards.set(c.playerId, [...(strokeTotalCards.get(c.playerId) ?? []), { stageId: round.id, strokes, pickedUp, holes, over }]);
  }
  const noStrokeTotal = (playerId: string) => !hasAStrokeTotal(strokeTotalCards.get(playerId) ?? [], boardRules);
  const noStrokeTotalIn = (playerId: string, stageId: string) =>
    !hasAStrokeTotal((strokeTotalCards.get(playerId) ?? []).filter((c) => c.stageId === stageId), boardRules);

  const standingOf = (p: (typeof confirmed)[number]): StrokeStanding => {
      const a = strokeAgg.get(p.id) ?? emptyAgg();
      const net = netOf(a);
      // No card behind the round means no par, and `parThru` sums to nought
      // — which makes to-par read back as the gross score. See `parKnown`
      // on the leaderboard row for the board that printed "+71" for a 71.
      const parKnown = a.parThru > 0;
      const toPar = a.gross - a.parThru;
      return {
        player: p,
        gross: a.gross,
        net,
        toPar,
        parKnown,
        // The basis-aware figure every "show me the standing" reader prints —
        // net to-par on a net board — resolved once here at the sink so the
        // leader highlight and the flight card cannot print gross over a net
        // board, which is exactly what they did by reading `toPar` raw.
        toParShown: toParOnBasis({ toPar, gross: a.gross, net, parKnown }, boardIsNet),
        points: a.points,
        thru: a.thru,
        parThru: a.parThru,
        /**
         * What a LEVEL round scores over the holes this player has played.
         *
         * Ordinary Stableford pays 2 for a net par, so level is 2 a hole.
         * MODIFIED Stableford pays 0 for a par and goes negative below it, so
         * level is 0 — and `rankingBasis` is "stableford" for both, which is
         * why this is computed here, where `strokeUnit` still distinguishes
         * them, rather than guessed at inside `scoreOnBasis`.
         *
         * Zero for a strokes competition, where the points column is not the
         * one being ranked and subtracting from it would mean nothing.
         */
        levelPoints: stableford
          ? (strokeUnit === "modified Stableford points" ? 0 : 2) * levelHoles(a)
          : 0,
        holesOwed: a.holesOwed,
        ranked: isRanked(a) && !missedAClosedRound(a) && !cutAfter.has(p.id),
        rank: 0,
        ...(noStrokeTotal(p.id) ? { noStrokeTotal: true } : {}),
        // Whether or not they played anything at all: a player with no card
        // for a closed round did not play it, and a FINAL board read "not
        // started" over them (grid cell T48, 2026-10-08).
        missedRound: closedRoundNotPlayed(a) ? nameOfRound(closedRoundNotPlayed(a)!) : "",
        missedCut: cutAfter.get(p.id) ?? "",
      };
  };

  /**
   * THE PLAYERS WHO WITHDREW, as a results sheet lists them: WD, beneath
   * everybody, over the figures they returned and without a place
   * (2026-10-08). A withdrawal keeps its results — `removeSignup` says so in
   * the audit line — and every board then dropped the player entirely, round
   * 1 score and all, because the sheet was built from the confirmed field.
   *
   * Kept OUT of `strokeStandings` on purpose: the cut, the foursome draw, the
   * next stage's seeding and the dashboard's cut preview all read that list as
   * "the field", and a player who has left it must not be drawn, seeded or
   * counted. Only the sheet itself (`standingRows`) adds them.
   */
  // WD, then DQ — a disqualification is the last line of a results sheet.
  const withdrawnStandings: StrokeStanding[] = withdrawnPlayed
    .map((p) => ({
      ...standingOf(p),
      ranked: false,
      rank: 0,
      missedCut: "",
      withdrew: p.status === "withdrawn",
      disqualified: p.status === "disqualified",
    }))
    .sort((x, y) => Number(!!x.disqualified) - Number(!!y.disqualified) || compareOnBasis(x, y, rankingBasis));

  /**
   * THE PLAYERS WHO DID NOT START (day-of field changes, PR B): withdrawn, with
   * no hole on any card, in a tournament that has been launched — on the
   * morning, out of a draw that was made. A scoring office lists them DNS
   * beneath WD and above DQ, with no figures and no place. "WD" and "DNS" are
   * not Rules terms; they are the office's codes for withdrew after starting
   * and did not start, and the Golf Pro confirmed this usage (PR B). Before
   * launch a withdrawal is not a non-starter, so nothing is listed then. In
   * name order: there is no score to order them by.
   */
  const launchedEvent = !!event && isLaunched(event.status);
  const didNotStartStandings: StrokeStanding[] = launchedEvent
    ? players
        .filter((p) => p.status === "withdrawn" && !withdrawnPlayed.some((w) => w.id === p.id))
        .map((p) => ({ ...standingOf(p), ranked: false, rank: 0, missedCut: "", missedRound: "", didNotStart: true }))
        .sort((x, y) => x.player.name.localeCompare(y.player.name))
    : [];

  /**
   * THE FIELD IN ORDER ON ONE BASIS, with its places: the board's own sort and
   * rank pass, handed the basis rather than reading it. The board is this on
   * `rankingBasis`; a prize named for gross or for net asks it on that basis
   * (`strokeStandingsOn`), so a tie for Best gross in a net medal is broken by
   * countback on the gross cards — the board's ladder, not a second one.
   *
   * On gross or net in a Stableford event, a card with a pick-up has no figure to place (`hasAStrokeTotal`): it is listed
   * beneath the field, without a place, and keeps its place on the points.
   */
  const cardsField = fieldAsOf(cardsPosition, confirmed);
  const orderOn = (basis: RankingBasis): StrokeStanding[] => {
  const byFigure: StrokeStanding[] = cardsField
    .map(standingOf)
    .map((s) => (waitsOn(basis) || (basis !== "stableford" && s.noStrokeTotal) ? { ...s, ranked: false } : s))
    .sort((x, y) => {
      // Unranked rows go to the bottom, together — a player who returned no
      // card and a player whose card stopped short are both on the sheet
      // without a position, and neither may sit between two ranked players.
      const started = (y.ranked ? 1 : 0) - (x.ranked ? 1 : 0);
      if (started !== 0) return started;
      if (!x.ranked) {
        /**
         * THE MISSED CUT, BY SCORE — and still without a place.
         *
         * Every unranked row stayed in sign-up order, so a finished
         * championship's missed-cut block read +20, +15, +19, +23, +15, +14
         * (the seeded Club Championship, 2026-09-26). A results sheet lists
         * the players who missed the cut in score order, beneath the field
         * that made it; this does the same, on the board's own basis. Nobody
         * here is given a rank — that is the #577/#643 rule and it holds.
         * Rows with no score to order by (never started, a card cut short)
         * stay after them, as they entered.
         */
        // A score to order by, not merely a missed round: since 2026-10-08 a
        // player with NO card at all carries `missedRound` too (it is what the
        // board says of them), and with nothing to compare they sorted first.
        const xMissed = (x.missedRound || x.missedCut) && x.thru > 0 ? 1 : 0;
        const yMissed = (y.missedRound || y.missedCut) && y.thru > 0 ? 1 : 0;
        if (xMissed !== yMissed) return yMissed - xMissed;
        if (xMissed) return compareOnBasis(x, y, basis);
        return 0;
      }
      // The figure only. Level on it is the countback's to part, below, WHATEVER the basis: Stableford once stopped
      // here, and players on 36 points each were listed in the order they signed up under ranks that said otherwise.
      return compareOnBasis(x, y, basis);
    })
    .map((s) => ({ ...s, rank: 0 }));

  /**
   * A tie the countback cannot break stays a tie: everybody still level shares the position and the next player is
   * numbered past all of them, T1, T1, then 3rd. That is what a results sheet prints, and what tells a committee it
   * has a play-off to run.
   *
   * The order of the level rows AND their places are one answer, `placesOnCountback` (11 Dec 2026). They were a sort
   * on the countback and then a comparison of neighbours, and a card the countback cannot read (a player still out)
   * is level with everybody, so the two disagreed and the entry order decided who led.
   *
   * The ladder is read off the LAST round's card, which is what "the last nine" means to a committee.
   */
  const cards = new Map(byFigure.map((s) => [s.player.id, cbCard(s.player.id, basis)]));
  const decide = (x: StrokeStanding, y: StrokeStanding) => cbDecide(cards.get(x.player.id)!, cards.get(y.player.id)!, basis);
  const placed = placesOnCountback(
    byFigure.filter((s) => s.ranked),
    // Level on the basis this competition is decided by, through the reader the sort uses. It was gross AND net, so
    // two players level on gross in a gross competition and apart on net were declared not tied. See `scoreOnBasis`.
    (x, y) => levelOnBasis(x, y, basis),
    (x, y) => decide(x, y).order,
    boardRules,
  );
  for (const { row: s, place, above } of placed) {
    s.rank = place;
    if (!above) continue;
    // The decision that gave the place, with its working, on both rows: what the board says decided a tie is this
    // decision and no other.
    const decision = decide(above, s);
    // The round the countback read, named where the board holds more than one.
    const round = strokeRounds.length > 1 && lastStrokeRound ? nameOfRound(lastStrokeRound.id) : "";
    const wholeRound = decision.decidedBy?.holes === lastRoundHoles;
    above.tiedWith = [...(above.tiedWith ?? []), { name: s.player.name, decision, round, wholeRound }];
    s.tiedWith = [...(s.tiedWith ?? []), { name: above.player.name, decision: fromTheOtherSide(decision), round, wholeRound }];
  }
  // No position for a player who is on the sheet without one: nobody who returned nothing, and nobody whose card
  // stopped short. Zero rather than a number, so a reader that forgets to check cannot present a place never awarded.
  return [...placed.map((p) => p.row), ...byFigure.filter((s) => !s.ranked)];
  };
  /**
   * THOSE WHO MISSED THE CUT INTO A FINAL SCORED ANOTHER WAY, behind every player who made it and in their order at the cut
   * (13 Dec 2026). The final alone ranks the qualifiers, so there is no one figure to place the others on: the place is
   * the line's and the score printed is the one they had at it. Level at the cut is level here. After a second cut, who
   * missed that one made the first: ahead of everybody who did not, on the score they had when they were cut.
   *
   * While the final is still open every qualifier is ahead of them, card or no card; once it is over, every one with a place.
   */
  const behindTheCut = (rows: StrokeStanding[]): StrokeStanding[] => {
    const made = cuts
      .filter((c) => cutMadeInto(c.into))
      .map((c) => ({ ...c, through: cutField(c.into.id, "made") ?? NOBODY }));
    if (made.length === 0) return rows;
    const { through } = made[made.length - 1];
    const rowOf = new Map(rows.map((r) => [r.player.id, r]));
    const over = event.status === "completed" || strokeRounds.every((s) => s.closedAt != null);
    const inIt = rows.filter((r) => through.has(r.player.id));
    // A final that is over with nobody placed in it has no winner, and nobody who missed the cut moves up to be one.
    if (over && !inIt.some((r) => r.ranked)) return rows;
    const ahead = inIt.filter((r) => !over || r.ranked);
    const placed: StrokeStanding[] = [];
    for (const [i, cut] of [...made.entries()].reverse()) {
      const at = cut.table();
      const before = ahead.length + placed.length;
      const out = at.strokeStandings.filter(
        (s) => s.ranked && !cut.through.has(s.player.id) && made.slice(0, i).every((c) => c.through.has(s.player.id)) && rowOf.has(s.player.id),
      );
      for (const s of out) {
        const value = valueOnBasis(at.strokeRankingBasis, s);
        const figure = at.strokeRankingBasis === "stableford" ? `${value} ${value === 1 ? "point" : "points"}` : `${at.strokeRankingBasis} ${value}`;
        placed.push({ ...rowOf.get(s.player.id)!, ranked: true, rank: before + 1 + out.filter((o) => o.rank < s.rank).length, cutScore: figure });
      }
    }
    const ids = new Set(placed.map((s) => s.player.id));
    return [...ahead, ...placed, ...rows.filter((r) => !ids.has(r.player.id) && !ahead.includes(r))];
  };
  const strokeStandings = boardWaits ? orderOn(rankingBasis) : behindTheCut(orderOn(rankingBasis));
  const strokeOrders = new Map<RankingBasis, StrokeStanding[]>([[rankingBasis, strokeStandings]]);
  const strokeStandingsOn = (basis: "gross" | "net"): StrokeStanding[] => {
    let rows = strokeOrders.get(basis);
    if (!rows) {
      rows = orderOn(basis);
      strokeOrders.set(basis, rows);
    }
    return rows;
  };
  const countbackBetween = (aheadId: string, behindId: string): string | null => {
    const a = strokeStandings.find((s) => s.player.id === aheadId);
    const b = strokeStandings.find((s) => s.player.id === behindId);
    if (!a || !b || !a.ranked || !b.ranked || !levelOnBasis(a, b, rankingBasis)) return null;
    const step = countbackStep(cbCard(aheadId, rankingBasis), cbCard(behindId, rankingBasis), lastRoundHoles, cbRounds, cbOn(rankingBasis));
    return step && step.compare < 0 ? countbackStepWords(step.holes, lastRoundHoles) : null;
  };
  return {
    strokeStandings,
    strokeStandingsOn,
    noStrokeTotalIn,
    strokeRankingBasis: rankingBasis,
    countbackBetween,
    cutStarters,
    withdrawnStandings,
    didNotStartStandings,
    strokeUnit,
    strokeUnitLabel,
    boardWaits,
    netWaits,
    strokeRounds,
    competitionRounds,
    countbackRounds: cbRounds,
    roundThru: (playerId: string, stageId: string) => strokeAgg.get(playerId)?.holesPlayedByStage.get(stageId) ?? 0,
  };
  };

  const within = (s: DbStage) => throughPosition === undefined || s.position <= throughPosition;
  /** The rounds scored in `round`'s unit, added up in it and on its basis: what a cut out of it is taken on. */
  const tableInTheUnitOf = (round: DbStage | null, until: (s: DbStage) => boolean = within, gross = round?.scoringBasis === "gross"): StrokeTable =>
    strokeTableOf({
      unitOf: round,
      rounds: playRounds.filter((s) => !isManualFormat(s.format) && (!round || carryUnitsCompatible(s, round)) && until(s)),
      gross,
      inFlight: round,
    });

  // A hole on a card, whichever table it is in. A card given out blank by a cut is not a round played.
  const roundsPlayed = new Set<string>([
    ...playedCards.filter((c) => hasAnyHole(c.strokes)).map((c) => c.stageId),
    ...matchStrokeCards(matchCards, matches).filter((c) => hasAnyHole(c.strokes)).map((c) => c.stageId),
  ]);
  /**
   * Which rounds make the overall, asked of the rounds and never of how the event is stored (14 Dec 2026). Whether that
   * total or the match points decide the event is `decidedBy`'s.
   */
  const overAndPlayed = (s: DbStage) => ({
    over: s.closedAt != null || event.status === "completed",
    played: roundsPlayed.has(s.id),
  });
  const overallOf: OverallRounds<DbStage> = overallRounds(stages, boardRules, overAndPlayed);
  const isASeason = event.standingsOver === "season" || keepsASeason(event);
  /** The counting rounds beside these, where the rounds are legs of one competition; none in a season, whose weeks are each their own. */
  const legsBeside = (rounds: DbStage[]): DbStage[] => {
    const counting = overallOf.counting;
    if (rounds.length === 0 || roundStandsAlone(rounds[0].id, counting.map((s) => s.id), event)) return [];
    return counting.filter((s) => !rounds.some((r) => r.id === s.id));
  };
  /** What a cut out of `feeder` is taken on: the rounds scored as it is, up to and including it (`strokeCutOutcomeOf`). */
  const cutTableOf = (feeder: DbStage): StrokeTable => tableInTheUnitOf(feeder, (s) => s.position <= feeder.position);
  const hasACard = (t: StrokeTable | null) => !!t && t.strokeStandings.some((s) => s.thru > 0);
  /**
   * FIRST PLACE, WHERE A PLAY-OFF DECIDED IT (ruling 1, 14 Dec 2026): read into the overall's places here, where its table
   * is made, so no screen has to know. A knockout is decided by its draw and a casual round has no committee.
   */
  const recordedPlayoffs = readPlayoffs(event.firstPlacePlayoffs);
  const settleFirst = (table: StrokeTable): { table: StrokeTable; firstPlaces: FirstPlace[] } => {
    if (isMatch(event.shape) || hasKnockoutStage(stages)) return { table, firstPlaces: [] };
    const basis = table.strokeRankingBasis;
    const { rows, places } = settleFirstPlaces<StrokeStanding>({
      rows: table.strokeStandings,
      who: (s) => ({ id: s.player.id, name: s.player.name, groupId: s.player.groupId }),
      holds: (s) => s.ranked && !s.cutScore,
      level: (a, b) => levelOnBasis(a, b, basis),
      score: (s) => figureOnBasis(basis, s),
      flights: groups.length > 1 ? groups.map((g, i) => ({ id: g.id, label: flightLabel(g.name, i) })) : [],
      roundIds: table.competitionRounds.map((s) => s.id),
      facts: recordedPlayoffs,
    });
    if (!places.some((p) => p.playoff)) return { table, firstPlaces: places };
    const won = places.find((p) => p.groupId === "")?.playoff?.winner.id;
    return {
      firstPlaces: places,
      table: {
        ...table,
        strokeStandings: rows,
        strokeStandingsOn: (on) => (on === basis ? rows : table.strokeStandingsOn(on)),
        // Nobody is ahead of the winner of a play-off, or behind him, on countback.
        countbackBetween: (ahead, behind) => (won && (ahead === won || behind === won) ? null : table.countbackBetween(ahead, behind)),
      },
    };
  };
  let overallMade: ReturnType<EventState["overallTable"]> = null;
  const overallTable = (): ReturnType<EventState["overallTable"]> => {
    const total = (o: OverallRounds<DbStage>): StrokeTable =>
      strokeTableOf({
        unitOf: o.lead,
        rounds: o.counting.filter(within),
        gross: o.basis === "gross",
        inFlight: boardStage,
        otherLegs: o === overallOf ? legsBeside(o.counting.filter(within)) : [],
        cuts: o.cuts.map(({ into, feeder }) => ({ into, table: () => cutTableOf(feeder) })),
      });
    if (!overallOf.lead) return null;
    if (!overallMade) {
      const own = total(overallOf);
      // Never an empty table (13 Dec): until a round of the total has a card, what has been played.
      const soFar = overallOf.soFar && !hasACard(own) ? total(overallOf.soFar) : null;
      overallMade = soFar && hasACard(soFar) ? { table: soFar, tableIs: "so-far", firstPlaces: [] } : { ...settleFirst(own), tableIs: "overall" };
    }
    return overallMade;
  };
  const ownTables = new Map<string, StrokeTable>();
  /** ONE ROUND'S OWN TABLE, in its own unit and on its own basis, whatever the total is. Null for a round with no such table. */
  const tableOfRound = (stageId: string): StrokeTable | null => {
    const round = playRounds.find((s) => s.id === stageId);
    if (!round || isManualFormat(round.format)) return null;
    let made = ownTables.get(stageId);
    if (!made) {
      made = strokeTableOf({
        unitOf: round,
        rounds: [round],
        gross: round.scoringBasis === "gross",
        inFlight: round,
        otherLegs: overallOf.counting.some((s) => s.id === round.id) ? legsBeside([round]) : [],
      });
      // The one round the total is made of is the total, and its play-off with it.
      const counting = overallOf.counting.filter((s) => within(s) && !overallOf.rainedOff.includes(s));
      if (counting.length === 1 && counting[0].id === round.id) made = settleFirst(made).table;
      ownTables.set(stageId, made);
    }
    return made;
  };
  /**
   * THE TABLE THIS STATE IS READ ON: the overall, wherever the board's round is one scored on cards. Three exceptions.
   * `unitOfThatRound` asks one round's unit by name. A board on a round of matches reads what it always did. And while
   * no round of the overall has a card yet, a round that stands alone and is being played is all there is to show.
   */
  const askedFor = unitOfThatRound ? playRounds.find((s) => s.id === throughStageId) : undefined;
  const { table, tableIs } = ((): { table: StrokeTable; tableIs: EventState["tableIs"] } => {
    const total = askedFor || !boardIsStroke ? null : overallTable();
    if (!total) return { table: tableInTheUnitOf(askedFor ?? boardStage ?? playRounds[playRounds.length - 1] ?? null), tableIs: "board" };
    const own = boardStage && overallOf.differ && ranksPlayersAlone(boardStage) && within(boardStage) ? tableOfRound(boardStage.id) : null;
    return own && !hasACard(total.table) && hasACard(own) ? { table: own, tableIs: "round" } : total;
  })();

  /**
   * WHICH COMPETITION QUALIFIES THE DRAW — the round before the bracket, in
   * its own unit (2026-10-08).
   *
   * A match-play draw fed by a stroke-play qualifier takes its field from the
   * qualifying CARDS: that is a club championship, 36 holes of qualifying and
   * then the knockout. This asked the EVENT's format instead, so a match-format
   * event read its match-points table — nobody had played a match, the table
   * was its zero initialiser, and the top N by SEED were drawn while the
   * qualifying cards sat unread (`docs/deferred-register.md`, measured
   * 2026-09-12 and left as a product question; decided as the golf answer).
   *
   * The qualifier is the LAST round the field plays before the bracket — a
   * single match is two players and not a qualifier (`isStructuralStage`).
   * With no bracket, or nothing before it, the event's format decides as it
   * always has. A final seeded from the standings asks the same function.
   *
   * ON WHAT WAS PLAYED BEFORE THE KNOCKOUT, AND ON NOTHING ELSE (ruling, 20 Dec 2026). The order was read off the table
   * the BOARD stood on, and the board moves by itself: on the knockout's own day, or once its tee sheet was out, it stood
   * on the knockout, which has no cards, so nobody had qualified and the draw the players held was emptied. A round played
   * after the knockout and the knockout's own play-off cards moved it as well. So the table is made here, from the rounds
   * up to the qualifier: all of them added together where they are scored one way, the last in its own unit where not.
   *
   * A round closed with no card in it was cancelled and seeds nobody; with every one of them cancelled the last is kept,
   * and nobody has qualified. While a round is still open with no card, the rounds already played give the order so far.
   *
   * A ROUND SCORED BY HAND IS LEFT OUT WHERE ANOTHER IS LEFT (ruling, 20 Dec 2026). The app holds nothing for it to be an
   * order of. After a medal it stood as the last round, everybody was level on nought, and the draw waited for good. Where
   * rounds scored by hand are all there is, the last of them decides, on handicap.
   */
  const qualifyingRounds = roundsOfTheCompetition(
    feeders
      .filter((s) => !isStructuralStage(s.type))
      .map((s) => {
        const { over, played } = overAndPlayed(s);
        // A round scored by hand keeps no result here, so it is never taken for one nobody played.
        return { round: s, over, played: played || isManualFormat(s.format) || matches.some((m) => m.stageId === s.id && matchSettled(m)) };
      }),
    boardRules,
  );
  const scoredHere = boardRules === "corrected" ? qualifyingRounds.filter((r) => !isManualFormat(r.round.format)) : [];
  const deciding = scoredHere.length > 0 ? scoredHere : qualifyingRounds;
  const begunQualifying = boardRules === "corrected" ? deciding.filter((r) => r.played) : [];
  const madeOf = (begunQualifying.length > 0 ? begunQualifying : deciding).map((r) => r.round);
  const qualifier = qualifyingRoundOf(madeOf);
  const qualifiesOnCards = qualifier?.onCards ?? isStroke;
  const qualifyingTable = ((): StrokeTable => {
    // Nothing before the knockout: nobody has a score to be drawn on, so the order is the order of entry, whatever is played after it.
    if (bracketIdx === 0 && qualifiesOnCards) return tableInTheUnitOf(stages[0], () => false);
    if (!qualifier?.onCards) return table;
    const madeTheDraw = (s: DbStage) => madeOf.includes(s) && within(s);
    // The overall itself, where every round of it is one of these.
    if (!overallOf.differ && table === overallTable()?.table && overallOf.counting.every(madeTheDraw)) return table;
    // Gross where the qualifier is; one set to both takes the basis of the rounds it is added to, never of one played later.
    const bases = madeOf.filter((s) => carryUnitsCompatible(s, qualifier.round)).map((s) => s.scoringBasis).filter((b) => b !== "both");
    return tableInTheUnitOf(qualifier.round, madeTheDraw, qualifier.round.scoringBasis === "gross" || (bases.length > 0 && bases.every((b) => b === "gross")));
  })();
  /**
   * WHO MAY BE DRAWN, ASKED BEFORE ANYTHING IS READ OFF THE ORDER (the Golf Professional's ruling of 20 Dec 2026, section 2;
   * `whoMayBeDrawn`, the one answer): only a player who made every cut made before the knockout. The order, the number, who
   * is level for the last place and each flight's draw all read these lists, so none of them can take somebody who was cut.
   * The table above leaves out a player cut into one of its own rounds; a cut into a round scored by hand, or into the round
   * after a round robin, was asked by nobody, and a cut by flight or one withdrawal drew somebody who had been cut.
   */
  const cutMadeIntoRound = (id: string) => cutField(id, "made");
  const mayBeDrawn = whoMayBeDrawn(confirmed.map((p) => p.id), stages, cutMadeIntoRound);
  const cutMadeBeforeTheKnockout = aCutWasMadeBeforeTheKnockout(stages, cutMadeIntoRound);
  const qualifyingOrder = qualifyingTable.strokeStandings.filter((s) => mayBeDrawn.has(s.player.id));
  // And its match table: after the last round robin that made the draw, whichever one the board stands on.
  const qualifiedAt = qualifier?.round.position ?? -1;
  const qualifyingRr = bracketIdx < 0 ? chainTo : rrStages.filter((s) => s.position <= qualifiedAt).length - 1;
  const qualifyingRound = rrStages[qualifyingRr] ?? stages[bracketIdx] ?? tableRound;
  const qualifyingChain = qualifyingRr === chainTo ? boardChain : chainedTo(qualifyingRr, qualifyingRound, fieldAsOf(qualifyingRound.position, confirmed));
  // With no result to rank on, a table that qualifies is in handicap order, then entry: never the club's tie-breakers.
  const onHandicap =
    boardRules === "corrected" && bracketIdx > 0 && !qualifiesOnCards && !qualifyingChain.overall.some((rp) => rp.stats.played > 0);
  const inQualifyingOrder = (all: RankedPlayer[]): RankedPlayer[] => {
    const rows = all.filter((rp) => mayBeDrawn.has(rp.player.id));
    return onHandicap ? byHandicapThenEntry(rows, (id) => lowerIndex(id, qualifier?.round ?? qualifyingRound)) : rows;
  };
  const qualifyingOverall = inQualifyingOrder(qualifyingChain.overall);
  const qualifyingGroups = qualifyingChain.groupStandings.map((gs) => ({ ...gs, ranked: inQualifyingOrder(gs.ranked) }));
  const scoredByHand: EventState["scoredByHand"] = {
    decides: boardRules === "corrected" && bracketIdx > 0 && qualifier && isManualFormat(qualifier.round.format) ? qualifier.round.id : null,
    notCounted: scoredHere.length > 0 && qualifiedByHand(stages),
  };

  // Qualification: format-aware — top N by net (stroke) or points (match), per flight or overall.
  let qualifierIds: Set<string>;
  // Each line of the knockout, and how many who made the cut can still be drawn into it (`drawIsShortWords`).
  let drawLines: DrawLine[] = [];
  // Drawn on cards nobody can be ranked off, for want of a stroke index: the board's sentence for that round. Matches are not ranked on cards.
  const cardWaits = qualifiesOnCards ? qualifyingTable.boardWaits : null;
  if (qualifiesOnCards) {
    // Ranked, not merely started. A card that stopped short holds no position,
    // and a player with no position cannot take a qualifying place off somebody
    // who has one — which is exactly how a board and an engine come to disagree
    // about who advances.
    const scored = qualifyingOrder.filter((s) => s.ranked && !s.cutScore);
    if (event.qualifyMode === "overall") {
      qualifierIds = new Set(scored.slice(0, event.qualifyOverall).map((s) => s.player.id));
      drawLines = [{ flight: null, places: event.qualifyOverall, left: scored.length }];
    } else {
      qualifierIds = new Set<string>();
      for (const [i, g] of groups.entries()) {
        const ofTheFlight = scored.filter((s) => s.player.groupId === g.id);
        ofTheFlight.slice(0, event.qualifyPerGroup).forEach((s) => qualifierIds.add(s.player.id));
        drawLines.push({ flight: flightLabel(g.name, i), places: event.qualifyPerGroup, left: ofTheFlight.length });
      }
    }
  } else {
    /**
     * The same rule the stroke path above applies, on the match side.
     *
     * `qualifyingOverall` and `qualifyingGroups` are built from EVERY confirmed
     * player against only the qualifying round's matches, so a player eliminated by an
     * earlier cut — still confirmed, still attached to their flight — appears
     * on 0 points with a hole differential of 0. Zero SORTS ABOVE a survivor
     * who played and lost, whose differential is negative. So the eliminated
     * player was seeded into the knockout and the survivor was left out, and
     * the lit rows on the leaderboard said so all the way.
     *
     * The match-side test for holding a position is `stats.played`, which is
     * what `series.ts` and `single-match.ts` already use; `ranked` exists only
     * on a stroke standing.
     *
     * The fallback is the point of the `anyPlayed` check, and not optional. A
     * pure knockout has no qualifying round at all, so nobody has played
     * anything and `overall` is still its zero-point initialiser — filtering
     * there would draw an EMPTY bracket for a perfectly ordinary event. When
     * nothing has been contested, `onHandicap` above is the order.
     * `generateCutRound` guards the same edge the same way.
     */
    const anyPlayed = qualifyingOverall.some((rp) => rp.stats.played > 0);
    const stillIn = (list: RankedPlayer[]) =>
      anyPlayed ? list.filter((rp) => rp.stats.played > 0) : list;
    qualifierIds =
      event.qualifyMode === "overall"
        ? new Set(stillIn(qualifyingOverall).slice(0, event.qualifyOverall).map((rp) => rp.player.id))
        : new Set(
            qualifyingGroups.flatMap((gs) =>
              stillIn(gs.ranked).slice(0, event.qualifyPerGroup).map((rp) => rp.player.id),
            ),
          );
    drawLines =
      event.qualifyMode === "overall"
        ? [{ flight: null, places: event.qualifyOverall, left: stillIn(qualifyingOverall).length }]
        : qualifyingGroups.map((gs) => ({ flight: flightLabel(gs.group.name, groups.findIndex((g) => g.id === gs.group.id)), places: event.qualifyPerGroup, left: stillIn(gs.ranked).length }));
  }

  /**
   * A KNOCKOUT WITH NOTHING BEFORE IT: EVERY ENTRANT IS IN THE DRAW.
   *
   * The qualification cut above ranks a field on a round played BEFORE the
   * bracket. When the bracket is the tournament's first round there is no such
   * round, and applying the cut anyway kept entrants out of the draw by seed
   * order alone. Found 2026-09-26 setting up a club knockout from scratch as a
   * newcomer: eight members entered, a bracket as the only round, and the
   * defaults a knockout is created with — top 2 per flight — drew nobody before
   * flights existed and would have drawn four of the eight after. A club
   * match-play knockout puts every entrant in the draw, with byes where the
   * numbers do not make a power of two; qualification is for a draw fed by a
   * qualifying round, which is what the seeded Summer Knockout is (round robin,
   * then the top eight).
   *
   * Only the FIRST round: a bracket after a round robin or a medal is
   * qualified into exactly as before. `bracketIdx` and its `feeders` are the
   * reading `bracketVisibility` already takes of the same question.
   */
  if (bracketIdx === 0) {
    qualifierIds = new Set(confirmed.map((p) => p.id));
  }

  // Which players the standings highlight as advancing — the lit rows on the
  // dashboard flight standings and on the live leaderboard everyone watches.
  //
  // A knockout advances into a bracket, so its qualifiers are the event-level
  // qualification set (qualifyPerGroup / qualifyOverall) that seeds it. A
  // tournament that cuts round to round has no such stage: who advances is the
  // survivors of the ACTIVE round's own cut, so the lit rows match the number
  // set in Round setup rather than the qualifyPerGroup default (2/flight = 8
  // across four flights, which highlighted the wrong players on every board).
  // With neither a knockout nor a round cut, nobody is advancing yet.
  const hasKnockout = hasKnockoutStage(stages);
  let advancingIds: Set<string>;
  // See `EventState.cutTiesUndecided`; set only by a stroke cut or a round robin's cut below.
  let cutTiesUndecided: CutTie[] = [];
  // See `EventState.cutOn`: the knockout's line off the qualifier's cards, until a cut still to be made says otherwise.
  let cutOn: EventState["cutOn"] = qualifiesOnCards && qualifier ? { table: qualifyingTable, round: qualifier.round } : null;
  const activePlayIdx = activeStage ? playRounds.findIndex((s) => s.id === activeStage.id) : -1;
  // `roundHasSomethingToCutOn` over the round's own rows — every place a score
  // can live, as the draw (`roundRobinCutFrom`) reads them.
  const feederHasSomethingToCutOn = (stageId: string) => {
    const own = matches.filter((m) => m.stageId === stageId);
    const ownIds = new Set(own.map((m) => m.id));
    return roundHasSomethingToCutOn({
      matches: own,
      cards: [
        ...scorecards.filter((c) => c.stageId === stageId),
        ...teamCards.filter((c) => c.stageId === stageId),
        ...matchCards.filter((c) => ownIds.has(c.matchId)),
      ],
    });
  };
  // The cut the active round DECIDES and the round it feeds (`currentRoundCutOf`
  // → `cutDecidedBy`), the answer the rules sheet prints — past a medal too.
  const cut = currentRoundCutOf(playRounds, activePlayIdx);
  const cutRule = cut?.rule ?? null;
  const whoTheCutSent = cut ? cutField(cut.next.id, "made") : null;
  // Where the rounds differ a cut on cards is taken on its feeder's own unit (`strokeCutOutcomeOf`), not the overall's.
  const cutTakenOn = (): StrokeTable => (overallOf.differ && !askedFor ? cutTableOf(playRounds[activePlayIdx]) : table);
  // Whether anybody CAN advance — see `EventState.qualifying`.
  const qualifying = hasKnockout || !!cutRule;
  {
    /**
     * A CUT THE ACTIVE ROUND DECIDES IS LIT FIRST, KNOCKOUT OR NOT (J31 review,
     * 2026-11-07). This read `hasKnockout` first and lit the knockout's line
     * (`qualifierIds`) whenever a bracket stood anywhere in the tournament. For
     * round robin → round robin with a cut → main draw and plate — the shape
     * the guide advertises — Round 1's board lit the knockout's top N off Round
     * 1's table and marked no tie, while drawing Round 2 refused for a tie at
     * ITS line. The next thing to happen to the field is the cut, so the board
     * shows the cut; the knockout's line is shown once no cut is pending, and
     * the knockout-labelled panels read `qualifierIds` themselves.
     */
    if (!cut || !cutRule) {
      advancingIds = hasKnockout ? qualifierIds : new Set<string>();
    } else if (whoTheCutSent) {
      /**
       * ONCE THE CUT IS MADE THE BOARD LIGHTS WHO IT SENT THROUGH, worked out
       * again by nobody (H7 F9). It ranked the players still in the field, so a
       * qualifier who withdrew lit the next player on the list as going through,
       * who was in no round; and a cut to the top 40% was taken a second time, of
       * the players the first had left.
       */
      advancingIds = new Set(confirmed.filter((p) => whoTheCutSent.has(p.id)).map((p) => p.id));
      cutOn = cut.kind === "card" ? { table: cutTakenOn(), round: playRounds[activePlayIdx] } : null;
    } else {
      // A cut on a CARD is lit off the stroke standings, a cut on a TABLE off
      // the chained standings — asked of `cut.kind` alone, never of the
      // tournament's Scoring (`event.format`), which neither engine reads
      // (`strokeCutOutcomeOf`, `roundRobinCutFrom`). `one-reading-of-a-cut.test.ts`
      // refuses `isStroke` / `event.format` in this block.
      //
      // Restricted to the players who actually CONTESTED the round being cut
      // out of, which is the same rule generateCutRound applies. Without it the
      // board answered a different question from the engine and the two
      // disagreed on screen: a percent cut sized itself against the whole
      // original field (28 rather than the 24 still in, lighting 19 rows where
      // the engine would schedule 16), and players eliminated a round earlier
      // sat at zero points with a zero hole differential — which ranks ABOVE a
      // survivor who played and lost — so the board highlighted them as
      // advancing while the player actually in the next round was not lit.
      //
      // Filtered rather than re-ranked on purpose. `overall` is already in
      // finishing order, and re-sorting a different population through an
      // intransitive comparator (head-to-head decides nothing between players
      // who never met) can reorder players relative to each other.
      const contestedIds = new Set(
        rrMatches.flatMap((m) => [m.playerAId, m.playerBId]).filter(Boolean),
      );
      const stillIn = contestedIds.size
        ? overall.filter((rp) => contestedIds.has(rp.player.id))
        : overall;
      /**
       * A STROKE CUT IS LIT THE WAY IT IS MADE: top N AND TIES (2026-10-04).
       *
       * `applyStrokeCut` sends everyone level on the last place through — Ajay's
       * rule of 2026-09-26 — but this lit exactly N, so the board drew its line
       * THROUGH the tie and then flagged it: "Tied for the last place — play-off
       * to decide" beside two players the cut was about to send through
       * together. Same ranking as the cut, same function. A cut into anything
       * else — a round robin's pairings, a bracket's slots — keeps exactly N
       * and its play-off note.
       *
       * AND THE TIE IS SETTLED THE WAY THIS CUT SAYS (2026-10-23): everybody
       * level goes through, or nobody in the tie is lit until the committee
       * records the play-off or the draw — `strokeCutOutcome`, the one answer
       * `applyStrokeCut` makes the cut with. Never a provisional pick.
       */
      // The round the cut feeds; a stroke cut is the round just played's cards
      // (`cut.kind`, from `cutFeederOf` — both rounds individual stroke play).
      //
      // WHATEVER THE TOURNAMENT'S SCORING SAYS (J31, 2026-11-07): this was
      // `isStroke && cut.kind === "card"`, so medal → medal → round robin left
      // at "Match play" — a mixed tournament, correct under either setting —
      // lit the front of an empty match table (entry order) while
      // `applyStrokeCut` cut on the cards.
      const nextRound = cut.next;
      if (cut.kind === "card") {
        const taken = cutTakenOn();
        cutOn = { table: taken, round: playRounds[activePlayIdx] };
        const outcome = strokeCutOutcome(
          cutLineRows(taken.strokeStandings, taken.strokeRankingBasis, taken.cutStarters),
          cutRule,
          cutTieRuleOf(nextRound.cutTies),
          cutTieDecisionsOf(nextRound.cutTieDecisions),
        );
        advancingIds = outcome.through;
        cutTiesUndecided = outcome.undecided;
      } else if (!feederHasSomethingToCutOn(playRounds[activePlayIdx].id)) {
        /**
         * A ROUND ROBIN'S CUT BEFORE ANY RESULT LIGHTS NOBODY (J31, 2026-11-07).
         * Nothing entered in the round the cut is taken out of: the draw refuses
         * to cut ("no results"), so nobody is lit, under either Scoring. This lit
         * the front of the list under "Match play" — entry order, as if it were
         * a result — and nobody under "Stroke play". Asked through
         * `roundHasSomethingToCutOn`, the draw's own predicate (J31 review): the
         * table's reading lit a round drawn but unplayed off its carried points,
         * and stayed dark over a match with only halves entered.
         */
        advancingIds = new Set<string>();
        cutOn = null;
      } else {
        cutOn = null;
        /**
         * A ROUND ROBIN'S CUT IS LIT THE WAY IT IS MADE (J31, 2026-11-06):
         * `roundRobinCutOutcome`, which `generateCutRound` draws the next round
         * with. Everybody level on points goes through, or nobody in the tie is
         * lit until the committee records the play-off or the draw — never the
         * front of the list, which past the tie-breaks is entry order.
         *
         * Only once something has been played: before that the whole table is
         * level on nought, and a tie of the whole field is nobody's play-off.
         *
         * And only where the cut is taken out of THIS table — the round robin
         * the board holds — which `cutDecidedBy` guarantees: it is the cut
         * whose feeder (`cutFeederOf`, the function the tie card and
         * `settleCutTie` ask) is the active round.
         *
         * WHATEVER THE TOURNAMENT'S SCORING SAYS (round train-1107-3): this was
         * `!isStroke && …`, so a tournament of round robins left at "Stroke
         * play" — or a round robin feeding a medal, which `scoringMismatch`
         * calls correct under either setting — lit nobody and marked no tie,
         * while the draw, which never reads `event.format`, refused for the
         * tie. `cut.kind` is the one reading of what a cut is taken on.
         */
        const outcome = roundRobinCutOutcome(stillIn, nextRound);
        advancingIds = outcome.through;
        cutTiesUndecided = outcome.undecided;
      }
    }
  }
  const advancingCount = advancingIds.size;

  /**
   * The organizer's review queue — BOTH sources, over the WHOLE tournament.
   *
   * It was `rrMatches`: the active stage's matches and nothing else. See
   * `domain/review-queue.ts` for the three faults that came out of that, all
   * of them read off the demo tournament — a stroke round's certified cards
   * counted as zero, thirty-six match results labelled "scores", and a number
   * quietly about a different round than the card printed beside it.
   */
  const autoConfirm = allowsAutoConfirm(settingsOf(event));
  const staffApproves = !autoConfirm;
  // Assembled here, counted once the draw exists below — a knockout report is
  // only waiting while the draw still holds its tie (`openTieReport`).
  /**
   * BOTH SIDES AGREE (2026-11-04): a result still pending that carries
   * signatures is one the end-of-round check asked about. Asked only of those
   * rows — the ordinary pending result has none — so this costs nothing on a
   * tournament that does not use the check.
   */
  const signed = matches.filter((m) => m.scoreStatus === "pending" && m.attestedBy !== "[]" && m.attestedBy !== "");
  const agreedIds = new Set<string>();
  if (signed.length > 0) {
    const rule = endCheckRule(settingsOf(event).attestBy);
    for (const m of signed) if (sidesAgree(await matchSidesOf(m, db), m, rule)) agreedIds.add(m.id);
  }
  const reviewInput = {
    matches: matches.map((m) => {
      let holes: HoleResultArr;
      try {
        holes = JSON.parse(m.holes) as HoleResultArr;
      } catch {
        // Unreadable holes cannot be a finished match, so it is not in a queue
        // anybody can clear — the same reading the card approval takes.
        return { complete: false, status: "disputed", unreadable: true };
      }
      return {
        // `matchIsOver`: a stored "[]" is complete to `resolveMatch` and is
        // no result anybody can sign off.
        complete: matchIsOver(holes, m.startHole),
        status: effectiveScoreStatus(m, autoConfirm),
        agreed: agreedIds.has(m.id),
      };
    }),
    cards: scorecards,
    staffApproves,
  };
  /**
   * The same two arrays, asked a different and much looser question.
   *
   * `matchSettled` rather than `resolveMatch(...).complete`, which is the
   * opposite of the call the review queue two lines up makes — and both are
   * right. A queue may only hold FINISHED matches, because a match one hole
   * old is not a result anybody can sign off. The lifecycle is asking whether
   * anybody is out on the course at all, and one hole answers that.
   */
  const played = resultsIn({
    matches: matches.map((m) => ({ played: matchSettled(m) })),
    /**
     * TEAM CARDS ARE CARDS. A side's round is golf that has been played, and
     * this number is what the lifecycle bar and the journey card mean by "play
     * has started" — the evidence route into Play for a club that never
     * pressed Launch. Counting only the individual table left a team day
     * sitting in Draft on every screen with the field out on the course.
     *
     * Through `playedCards`, which is where that rule is stated. See its note.
     */
    cards: playedCards,
  });
  // Seeded in the qualifier's own order — the same answer as who qualified.
  const liveQualifiers = qualifiesOnCards
    ? qualifyingOrder.filter((s) => qualifierIds.has(s.player.id)).map((s) => toDomainPlayer(s.player, lowerIndex(s.player.id, tableRound)))
    : qualifyingOverall.filter((rp) => qualifierIds.has(rp.player.id)).map((rp) => rp.player);

  /**
   * The draw, once it has been made.
   *
   * Everything above recomputes who qualifies from the standings as they stand
   * RIGHT NOW, which is correct up until the moment somebody plays a knockout
   * match — and catastrophic one moment later. A withdrawal, or a round-robin
   * score corrected after the quarter-finals, reshuffled every pairing beneath
   * the results already recorded: a played quarter-final read as unplayed (its
   * stored winner no longer matched either name in the slot, so `claimedWinner`
   * discarded it) AND vanished from the draw, so it could not be entered again.
   * Meanwhile a winner who happened to survive the reshuffle sat in a slot
   * against an opponent they had never played.
   *
   * `event.bracketDraw` is written when the draw is PUBLISHED to the players
   * (`drawIsPublished`; `keepPublishedDraw` writes it), or by the first recorded
   * result if that comes first. From then on the draw is what it was on the day.
   * Players are looked up in the FULL field rather than the confirmed one on
   * purpose: a player who withdraws after the draw stays in it and is beaten by
   * walkover, which is what the Rules expect and what the sheet on the
   * noticeboard already says. A player whose row is gone keeps his place by name, so
   * that nobody else's tie moves up into it.
   */
  const drawnIds = parseBracketDraw(event.bracketDraw);
  const domainById = new Map(
    players.map((p) => [p.id, toDomainPlayer(p, lowerIndex(p.id, tableRound))] as const),
  );
  const inTheDraw = (id: string): Player => domainById.get(id) ?? { id, name: "Withdrawn player", handicap: NO_FIGURE, seed: 0 };
  // Somebody the Committee let into a straight knockout after it was drawn (a
  // correction, before any result) goes in at the foot, which moves nobody.
  const letIn =
    drawnIds && bracketIdx === 0 && bracketWinners.length === 0 ? liveQualifiers.filter((p) => !drawnIds.includes(p.id)) : [];
  const qualifiers = drawnIds ? [...drawnIds.map(inTheDraw), ...letIn] : liveQualifiers;

  const advTotals = qualifyingOverall
    .filter((rp) => qualifierIds.has(rp.player.id))
    .map((rp) => rp.stats.totalPoints);
  const overallCutoff = advTotals.length ? Math.min(...advTotals) : null;
  /**
   * THE QUALIFYING LINE IN THE QUALIFIER'S OWN UNIT (2026-10-10).
   *
   * `overallCutoff` is match points, read off `qualifyingOverall` — which a stroke-play
   * qualifier never fills. Walked on a club's Matchplay Championship (120 in a
   * medal, the top 64 into the knockout): the dashboard read "Cutoff line ≈ 0
   * pts" and the bracket's qualification table listed the field in handicap
   * order on 0 points apiece, while the draw beside it was seeded correctly off
   * the cards. So: on cards, the worst score that got through, on the board's
   * own figure — points on a Stableford, to-par otherwise.
   */
  const qualifyingCutoff: EventState["qualifyingCutoff"] = (() => {
    if (!qualifiesOnCards) return overallCutoff === null ? null : { kind: "pts", value: overallCutoff };
    const through = qualifyingOrder.filter((s) => qualifierIds.has(s.player.id) && s.ranked);
    if (through.length === 0) return null;
    return isStablefordRound(qualifier?.round.scoringBasis, qualifier?.round.format)
      ? { kind: "stableford", value: Math.min(...through.map((s) => s.points)) }
      : { kind: "toPar", value: Math.max(...through.map((s) => s.toParShown)) };
  })();
  const winnersMap: Record<string, string> = {};
  for (const bw of bracketWinners) winnersMap[bw.key] = bw.winnerId;

  // How the knockout is arranged is the organizer's decision. A plate is built
  // in two passes because its second bracket is filled by results rather than
  // by seeding: the main bracket has to exist before anyone has lost in it.
  const mode: BracketMode = isBracketMode(event.bracketMode) ? event.bracketMode : "split";
  /**
   * SEVERAL FLIGHTS: one draw per flight, from the plan the organizer made.
   *
   * Not a slice of `qualifiers`: the plan is kept whole (`parseFlightPlan`),
   * so somebody the organizer moved to another flight is still there on the
   * next read. Players are looked up in the FULL field, as a frozen single draw
   * does, so a player who withdraws after the division stays in their flight.
   * Each flight's ties are keyed by its own word (`flightKind`), the first two
   * being the words a two-flight draw has always used.
   *
   * Chosen but not yet divided, there is no draw at all: one empty bracket,
   * and the screen offers the ways to divide the field.
   *
   * Until the draw stands, players who have left may leave a flight with one, or
   * with nobody (`planWithoutLeavers`); from then on every place is kept, and a
   * round opened again takes nothing back. The record is asked whether the draw was
   * ever published only where it decides anything: somebody in a flight has left, and
   * the draw is not out now.
   */
  const storedPlan = mode === "flights" ? parseFlightPlan(event.bracketDraw) : null;
  const inTheField = new Set(confirmed.map((p) => p.id));
  const somebodyHasLeft = !!storedPlan?.brackets.some((b) => b.playerIds.some((id) => !inTheField.has(id)));
  const drawStands = bracketWinners.length > 0 || drawIsPublished(event, stages) || (somebodyHasLeft && (await drawWasEverPublished(db, event.id, event, stages)));
  const flightPlan = storedPlan && !drawStands ? planWithoutLeavers(storedPlan, confirmed.map((p) => p.id)) : storedPlan;
  const firstDraw = drawBrackets(mode === "flights" ? [] : qualifiers, mode);
  /**
   * A DIVISION FOLLOWS THE CUT AS IT NOW STANDS (the Golf Professional's ruling G4, 22 Dec 2026). Somebody a cut made again
   * leaves out never qualified, so he is out of his flight at once, published or not, and nobody has a walkover against him.
   * Only where no tie of that flight has a result or a report waiting (Q3: a tie reported is a tie played): after one, the
   * draw stands. Closing a round makes the cut and takes him out of the division written down as well
   * (`divisionFollowsTheCut`); this is the same answer on the read.
   */
  // Knockout results players have reported and nobody has settled yet.
  const tieReports = await db.bracketReport.findMany({
    where: { eventId: event.id },
    select: { key: true, winnerId: true },
  });
  const asTheCutStands = flightPlan
    ? flightsAsTheCutStands(flightPlan.brackets, [...bracketWinners, ...tieReports].map((w) => w.key), stages, cutMadeIntoRound)
    : [];
  const flightPlayers = (ids: string[], i: number): string[] => asTheCutStands[i] ?? ids;
  const flightDraws = flightPlan
    ? flightPlan.brackets.map((b, i) => ({
        label: b.name,
        view: buildBracket(
          flightKind(i),
          // Before it is published or played a division closes up over somebody removed; after, nobody moves.
          drawStands ? flightPlayers(b.playerIds, i).map(inTheDraw) : flightPlayers(b.playerIds, i).map((id) => domainById.get(id)).filter((p): p is Player => !!p),
          winnersMap,
        ),
      }))
    : null;
  /**
   * THE FLIGHTS THAT HOLD SOMEBODY (ruling of 24 Dec 2026). One whose players were all cut, or whose last was moved out, has gone
   * from the draw, and the next is the first. Its number stays in the plan, because the results of the flights after it are
   * filed under theirs (`flightKind`), so it is left out here and nowhere earlier.
   */
  const held = flightDraws?.filter((d) => playersInDraw(d.view) > 0) ?? [];
  const shownDraws = flightDraws && held.length > 0 ? held : flightDraws;
  /**
   * Staff are told why the draw holds fewer than the number, only where a cut was made before the knockout (ruling, 20 Dec 2026). Where
   * the card is why, that is said, once, cut or no cut, and no line of the number: nobody has missed anything (rulings, 24 Dec 2026). A
   * draw already made is kept and still holds its players, so it is not said of that one that nobody can be drawn.
   */
  const drawHoldsPlayers = mode === "flights" ? held.length > 0 : qualifiers.length > 0;
  const shortForTheCut = cutMadeBeforeTheKnockout ? drawIsShortWords(drawLines) : [];
  const whyShort = cardWaits ? [nobodyDrawnWords(cardWaits, drawHoldsPlayers)] : shortForTheCut;
  const drawIsShort = bracketIdx > 0 ? whyShort : [];
  const mainBracket = shownDraws ? shownDraws[0].view : buildBracket("winners", firstDraw.main, winnersMap);
  const secondField =
    mode === "plate"
      ? plateField(mainBracket, new Map(qualifiers.map((p) => [p.id, p])))
      : firstDraw.second;
  // A title won by a player since disqualified is nobody's to show, unless it was published before the rule.
  const ruledOut = new Set(knockoutPlacesRuleFor(event) === "from-the-draw" ? players.filter((p) => p.status === "disqualified").map((p) => p.id) : []);
  for (const d of flightDraws ?? []) d.view = vacateTitle(d.view, ruledOut);
  /**
   * ONE PLAYER SO FAR IS NOT A FLIGHT OF ONE (24 Dec 2026). Until it is written down, a draw is cut from whoever holds a qualifying place
   * at the moment: three cards in of eight, and Flight B holds one. While a round before the knockout is open (or, with none before it, until
   * the launch), or two are level for its last place, somebody may still be drawn with her, and the view says so (`waitsForPlayers`). A
   * division into flights is written down, so it never waits.
   */
  const drawMayStillGrow =
    mode !== "flights" && drawnIds === null && bracketWinners.length === 0 &&
    (drawTakesMorePlayers(event, stages) ||
      (bracketIdx > 0 && !scoredByHand?.decides &&
        levelAtEachLine({ event, groups, qualifiesOnCards, qualifyingStandings: qualifyingOrder, qualifyingOverall, qualifyingGroups }).some((l) => l.length > 1)));
  const waiting = (view: BracketView): BracketView => (drawMayStillGrow && lonePlayerIn(view) ? { ...view, waitsForPlayers: true } : view);
  const brackets: EventState["brackets"] = {
    winners: shownDraws?.[0]?.view ?? waiting(vacateTitle(mainBracket, ruledOut)),
    consolation: shownDraws?.[1]?.view ?? waiting(vacateTitle(buildBracket("consolation", secondField, winnersMap), ruledOut)),
    mainLabel: shownDraws ? shownDraws[0].label : firstDraw.mainLabel,
    secondLabel: shownDraws ? (shownDraws[1]?.label ?? "") : firstDraw.secondLabel,
    ...(shownDraws ? { draws: shownDraws } : {}),
  };
  const flights: EventState["flights"] = flightPlan
    ? (() => {
        // Somebody the cut now leaves out has not "left the field and stays in it": he is out of his flight (G4).
        const asDrawn = { ...flightPlan, brackets: flightPlan.brackets.map((b, i) => ({ ...b, playerIds: flightPlayers(b.playerIds, i) })) };
        const against = planAgainstField(asDrawn, qualifiers.map((p) => p.id));
        const unplacedIds = new Set(against.unplaced);
        // Who a cut made again took out (G4): the write's mark and the read's drop, while the cut as it stands still leaves them out.
        const missedACut = (id: string) => whoMayBeDrawn([id], stages, cutMadeIntoRound).size === 0;
        const cutOut = flightPlan.brackets
          .map((b, i) => {
            const now = new Set(flightPlayers(b.playerIds, i));
            const ids = [...new Set([...(b.cutOut ?? []), ...b.playerIds.filter((id) => !now.has(id))])].filter((id) => !now.has(id) && missedACut(id));
            return { flight: flightLabel(b.name, i), ids };
          })
          .filter((f) => f.ids.length > 0);
        return {
          plan: flightPlan,
          unplaced: qualifiers.filter((p) => unplacedIds.has(p.id)),
          departedIds: against.departed,
          cutOut,
          published: drawIsPublished(event, stages),
        };
      })()
    : null;

  // Of the reports read above, those still open on this draw.
  const drawList = bracketDraws(brackets);
  // A casual round puts nothing up for review — see `reviewsScores`.
  const reviewing = reviewsScores(event.shape)
    ? reviewQueue({
        ...reviewInput,
        knockoutReports: tieReports.filter((r) => openTieReport(drawList, r) !== null).length,
      })
    : reviewQueue({ matches: [], cards: [], staffApproves, knockoutReports: 0 });
  const pendingConfirmations = reviewing.total;

  /**
   * AND THE ONE ROUND WHOSE PROGRESS IS NOT IN EITHER TABLE ABOVE.
   *
   * A bracket stage files no `Scorecard` rows and no `Match` rows — a
   * knockout's results are `BracketWinner` rows keyed by slot — so the counter
   * built further up answers 0 of 0 for one however far through the draw a
   * club is. The dashboard printed "Matches complete 0/0 · 0% of round robin"
   * over a knockout with five ties decided and its final drawn.
   *
   * HERE RATHER THAN IN THE SCREEN, and that is the whole point of this
   * commit. #512 fixed the dashboard tile by counting the bracket in the page,
   * which left `/reports` printing the same 0/0 and `snapshotStanding` saying
   * "Nothing returned for this round yet" over a bracket most of the way
   * through. A rule living in one screen is a rule the next screen does not
   * inherit — which is exactly how `roundProgress` came to have four readers
   * of one absence.
   *
   * It sits at the bottom of the function because it needs `brackets`, which
   * cannot be built until the standings that seed it exist. Nothing between
   * that point and here reads `boardProgress`, so the cost of the late
   * assembly is one rename.
   */
  const bracketBoard = boardStage && isKnockoutRound(boardStage.type);
  const ties = bracketBoard ? knockoutProgress(...everyDraw(brackets)) : null;

  /**
   * WHETHER THE QUALIFYING RACE CAN STILL CHANGE ANYTHING.
   *
   * Read off the seeded club's Summer Knockout on 2026-09-22, whose bracket
   * was at the semi-finals — five ties decided, an announcement about the
   * SECOND semi-final — while two screens still described a live race:
   *
   *     dashboard    Cutoff line ≈ 10.5 pts · updates live with scores
   *     leaderboard  🎯 Nkechi Obioma holds the final qualifying spot
   *
   * The first is the worse of the two. "Holds the final qualifying spot" is at
   * least TRUE about a settled fact stated oddly; "updates live with scores"
   * is a promise about FUTURE behaviour, and it is false — that cutoff cannot
   * move however many scores come in.
   *
   * TWO WAYS TO BE SETTLED, because one of them has to work on data nobody
   * has touched:
   *
   *   - the knockout has a decided tie. Somebody has played their way out of
   *     the draw, so the qualifying it was seeded from is history. This is
   *     what catches every tournament already stored, none of which has ever
   *     had a round closed;
   *   - every round that feeds the qualifying is CLOSED. The organizer has
   *     said so, which is the signal `Stage.closedAt` exists for and the one
   *     that works before a bracket has been played at all.
   *
   * HERE RATHER THAN IN EITHER SCREEN, for the reason the note above this one
   * gives: two readers of one question is how `roundProgress` came to have
   * four readers of one absence. The dashboard note and `computeHighlights`
   * both print what they are handed.
   */
  // The rounds before the knockout, where it has any: one played after it feeds nobody into it.
  const feederRounds = playRounds.filter((s) => !isKnockoutRound(s.type) && (feeders.length === 0 || feeders.includes(s)));
  /**
   * ASKED OF THE DRAW ITSELF, NOT OF `ties`.
   *
   * `ties` is null unless the BOARD happens to be showing a knockout, because
   * its job is to count the round on screen. Reading it here made "has anybody
   * played out of the draw" depend on which tab an organizer was looking at —
   * a presentation value used as a verdict, which is its own recorded class of
   * defect. Caught by the cell below asserting the after-state, which is why
   * that fixture asserts before AND after rather than only the interesting one.
   */
  const knockoutStarted = knockoutProgress(...everyDraw(brackets)).decided > 0;
  const qualifyingSettled =
    knockoutStarted || (feederRounds.length > 0 && feederRounds.every((s) => s.closedAt !== null));
  /**
   * AND A ROUND THE APP DOES NOT SCORE COUNTS NOTHING, BY DEFINITION.
   *
   * `isManualFormat` is the format whose own entry says "no engine computes
   * this. That is the point" — a club records the result themselves. There are
   * no cards to come in, so counting the field as a denominator produces
   * "Cards in 0/16 · 0% submitted" over a round that will read 0 for ever,
   * with `/reports` printing "Nothing returned for this round yet" two inches
   * above its own notice explaining that nothing is expected.
   *
   * Zeroes with a unit that says why, rather than a fraction of a field that
   * owes nothing. The screens then say "scored by hand" instead of counting.
   */
  const handScored = !!boardStage && isManualFormat(boardStage.format);
  const boardProgress = handScored
    ? {
        started: 0,
        certified: 0,
        approved: 0,
        disputed: 0,
        total: 0,
        pct: 0,
        unit: "manual" as const,
      }
    : ties
      ? {
          // A tie is either decided or not: there are no holes here to be part
          // way through, and no committee step to be waiting on.
          started: ties.decided,
          certified: ties.decided,
          approved: ties.decided,
          disputed: 0,
          total: ties.total,
          pct: ties.total > 0 ? Math.round((ties.decided / ties.total) * 100) : 0,
          unit: "ties" as const,
        }
      : progressOfCards(boardStage, boardIsStroke);

  // Counted over the cards `strokeCutJudged` judges — the field's, less anybody
  // who has left it — so the prompt appears exactly when closing the round would
  // be allowed. A player with no card is not waited on: they miss the cut, and
  // the prompt counts them against the field `roundProgress` reads for "Cards in".
  const cutCards = (r: { id: string }) => scorecards.filter((c) => c.stageId === r.id && !withdrawnIds.has(c.playerId));
  const readyCut = roundReadyForCut(playRounds, (r) => cutProgress(cutCards(r), staffApproves));
  /**
   * WHO HAS NO CARD, by name — the organizer is about to send them home. The
   * round's field is its cut survivors once a cut has been made into it, else
   * the confirmed field less anybody out on that league week.
   *
   * And NOT while most of the field is still out: with three cards approved at
   * nine in the morning every one of them is "final" and 117 players have no
   * card yet, which is a field on the course, not a field of no-shows. So the
   * prompt waits until the cardless are a handful — at most three, or a tenth
   * of the field — and then names them, which is the committee's cue to check
   * rather than an assumption made for it.
   */
  const noCardIn = (r: DbStage): Player[] => {
    const own = cutCards(r);
    const made = cutField(r.id, "made");
    const field = confirmed.filter((p) => !made || made.has(p.id));
    const out = outOn(r.id);
    const played = new Set(own.filter((c) => hasAnyHole(c.strokes)).map((c) => c.playerId));
    return field.filter((p) => !played.has(p.id) && !out.has(p.id));
  };
  const cardless = readyCut ? noCardIn(readyCut.feeder) : [];
  // A round the committee has finished is over, however many never played it: its owed cut is asked for at once.
  const owed = !!readyCut?.feeder.closedAt;
  const cutReady =
    readyCut && (owed || cardless.length <= Math.max(3, Math.ceil(confirmed.length / 10)))
      ? {
          feederId: readyCut.feeder.id,
          feederName: roundKicker(readyCut.feeder.description, roundLabel(stages, readyCut.feeder.id) || "This round"),
          nextId: readyCut.next.id,
          nextName: roundKicker(readyCut.next.description, roundLabel(stages, readyCut.next.id) || "the next round"),
          noCard: cardless.map((p) => p.name),
          noCardIds: cardless.map((p) => p.id),
          owed,
        }
      : null;

  return {
    event,
    today: clubToday(timeZone),
    timeZone,
    scoring,
    accounts,
    players,
    confirmed,

    waitlist,
    groups,
    sideNames: teamSides.map((t) => t.name),
    stages,
    matches,
    // `storedCards`, never `scorecards`: a "who qualified" reading rewrites the status in those.
    scoreRows: { cards: storedCards, sideCards: teamCards, matchCards },
    clearedByRound,
    mayHavePlayoffHoles: playoffHolesCanBe(event.leaguePoints, teamSides),
    /**
     * Every table a round's result can live in, ONE rule — `roundsWithResultsFrom`,
     * which the state machine's reader (`tournamentFactsFor`'s `hasResult`) calls
     * too, so the two cannot drift. `playedCards`, not `scorecards`: a side
     * playing one ball files a `TeamScorecard` (2026-10-31; see the rule's note).
     */
    roundsWithResults: roundsWithResultsFrom({
      stages,
      cards: playedCards,
      matchCards,
      matches,
      bracketWinners: bracketWinners.length,
    }),
    rrStages,
    playRounds,
    activeStage,
    roundOfTheDay: dayStage,
    dayRounds,
    partOf: (stageId: string, playerId: string): RoundPart => {
      const s = playRounds.find((r) => r.id === stageId);
      if (!s) return { his: false, begun: false, done: false };
      const on = (t: (typeof teamSides)[number]) => t.members.some((m) => m.playerId === playerId);
      // Not drawn yet, or a lineup not announced: nobody knows he is not in it.
      const unknown: RoundPart = { his: true, begun: false, done: false };
      const part = ((): RoundPart => {
        if (isKnockoutRound(s.type)) {
          const tie = myTie(bracketDraws(brackets), playerId);
          return tie ? { his: true, begun: false, done: tie.state !== "to-play" } : { ...unknown, his: drawnDraws(brackets).length === 0 };
        }
        if (!roundIsStroke(s.type, s.format) || boardKind(s.format) === "nassau") {
          const drawn = lineupHidden(s) ? [] : matches.filter((m) => m.stageId === s.id);
          const sides = new Set(teamSides.filter(on).map((t) => t.id));
          const own = drawn.filter((m) => m.playerAId === playerId || m.playerBId === playerId || sides.has(m.teamAId) || sides.has(m.teamBId));
          return {
            his: drawn.length === 0 || own.length > 0,
            begun: own.some((m) => matchSettled(m)),
            done: own.length > 0 && own.every((m) => matchIsDone(m, m.startHole)),
          };
        }
        if (needsTeams(s.format)) {
          const sides = sidesOfRound(teamSides, s.id);
          const side = sides.find(on);
          if (!side) return { ...unknown, his: sides.length === 0 };
          // WHERE EACH PARTNER KEEPS A CARD his part is his own: a score or a pick-up on every hole. The side's card is in on
          // one ball of a four-ball, so his partner's eighteenth had sent him to the next round with a hole still to write down.
          if (!oneCardPerSide(s.format, s.scoreInput, s.scoringBasis)) {
            const own = teamCards.find((c) => c.stageId === s.id && c.teamId === side.id && c.playerId === playerId);
            const strokes = parseHoles(own?.strokes ?? "[]");
            const picks: unknown[] = parseHoles(own?.pickedUp ?? "[]");
            const answered = Array.from({ length: holesPlayed(s.holes) }, (_, h) => typeof strokes[h] === "number" || picks[h] === true);
            return { his: true, begun: answered.some(Boolean), done: answered.every(Boolean) };
          }
          const card = cardOfSide(s, side);
          return { his: true, begun: card.begun > 0, done: card.cardIn };
        }
        const card = scorecards.find((c) => c.stageId === s.id && c.playerId === playerId);
        // The cut as he was TOLD it: Round 1 opened again for a correction does not put a player who missed it into Round 2.
        const field = cutField(s.id, "recorded");
        const begun = !!card && hasAnyHole(card.strokes);
        return {
          his: !field || field.has(playerId),
          begun,
          done: begun && (card.status === "certified" || card.status === "approved" || cardIsFinished(card.strokes, holesPlayed(s.holes))),
        };
      })();
      return !part.begun && outOn(s.id).has(playerId) ? { ...part, his: false } : part;
    },
    fieldWaits: (stageId: string): boolean => {
      const i = playRounds.findIndex((r) => r.id === stageId);
      const s = playRounds[i];
      if (!s || underWay(s)) return false;
      // A knockout's field is its qualifiers: known when the round before is finished, or once its draw is fixed.
      const qualifiersWait = seededFromQualifiers(s.type) && i > 0 && !finished(i - 1) && bracketWinners.length === 0 && drawnIds === null;
      // The cut as it was TOLD: Round 1 opened again for a correction does not take anybody off the Round 2 card he is on.
      return (cutWaitsInto(s) && cutField(s.id, "recorded") === null) || qualifiersWait;
    },
    rrMatches,
    domainPlayers,
    lowerIndexAfter: lowerIndex,
    domainById,
    domainMatches,
    overall,
    groupStandings,
    standingsNotes: movedByTheStart ? [movedByTheStart, ...standingsNotes] : standingsNotes,
    isStroke,
    boardStage,
    boardIsStroke,
    bracketFeederProgress,
    boardProgress,
    nextUnplayedRound,
    cutReady,
    ...table,
    tableIs,
    overallRounds: overallOf,
    roundsPlayed,
    totalNote: [totalNote(stages, overallOf, isASeason), recordedPlayoffs.length ? playoffNote(overallTable()?.firstPlaces ?? []) : ""].filter(Boolean).join(" "),
    cutOn,
    progressOf: (round: DbStage) =>
      boardStage?.id === round.id ? boardProgress : progressOfCards(round, roundIsStroke(round.type, round.format)),
    sidesOwed,
    overallTable,
    tableOfRound,
    strokeHandicapFor: handicapFor,
    strokeHandicapPartsFor: handicapPartsFor,
    /**
     * The round's answer unless this match named its own set.
     *
     * One reader for both, so the screen that prices a match and the screen
     * that prices its round cannot disagree about which tees were played. The
     * per-round allowance and any committee override still apply on top,
     * exactly as they do in `strokeHandicapResolver` — a match choosing its
     * own tees is saying WHERE it was played, not opting out of the round's
     * arithmetic.
     */
    matchHandicapFor: (playerId: string, matchId: string) => {
      const m = matchById.get(matchId);
      if (!m) return 0;
      // A match is priced as a match, whatever the round was left on: then the round's own map, priced so.
      const round = stageById.get(m.stageId);
      const pricing = matchPricing(round, event);
      const own = courseHcpByMatch.get(matchId) ?? (pricing === round ? undefined : courseHcpByStage.get(m.stageId));
      if (!own) return handicapFor(playerId, m.stageId);
      // The pars of the tees THIS match was played from, since it named its own.
      return playingHandicapInRound(pricing, rowInMatch(m, playerId), {
        whole: own.get(playerId) ?? courseHcp.get(playerId) ?? 0,
        exact: own.exact(playerId) ?? courseHcp.exact(playerId) ?? 0,
        parStrokes: own.parStrokes(playerId),
      });
    },
    strokeCourseFor: courseFor,
    countbackCardFor,
    roundFieldSize: (stageId: string) => {
      const s = stages.find((x) => x.id === stageId);
      if (!s || isManualFormat(s.format) || needsTeams(s.format) || boardKind(s.format) === "nassau") return null;
      if (!roundIsStroke(s.type, s.format)) return null;
      return roundProgress(s).total;
    },
    cutMade: (stageId: string) => {
      const s = playRounds.find((r) => r.id === stageId);
      return !!s && cutMadeInto(s);
    },
    cutField,
    // A round outside the table has its own: "how far is he round" is asked of the round being played, counted or not.
    roundThru: (playerId: string, stageId: string) =>
      (table.strokeRounds.some((s) => s.id === stageId) ? table : tableOfRound(stageId))?.roundThru(playerId, stageId) ?? 0,
    outOn,
    advancingCount,
    advancingIds,
    qualifierIds: hasKnockout ? qualifierIds : new Set<string>(),
    qualifying,
    cutTiesUndecided,
    cutLineIsFinal: whoTheCutSent !== null,
    cutLineScope: cutRule?.scope ?? (event.qualifyMode === "overall" ? "overall" : "perFlight"),
    pendingConfirmations,
    reviewing,
    resultsIn: played,
    overallCutoff,
    qualifiesOnCards,
    qualifyingCutoff,
    qualifyingStandings: qualifyingOrder,
    qualifyingOverall,
    qualifyingGroups,
    drawIsShort,
    drawWaitsForItsCard: bracketIdx > 0 ? cardWaits : null,
    cutMadeBeforeTheKnockout,
    scoredByHand,
    brackets,
    flights,
    // One bracket is frozen when its draw is written down: published, or its first result. A division into
    // flights is written down when it is made, and is fixed from the first result in any of its flights.
    drawFrozen: flightPlan ? bracketWinners.length > 0 : drawnIds !== null,
    qualifyingSettled,
    qualifiers,
  };
}

/**
 * `matchProgress` WAS HERE, and is gone as of 2026-09-20 on Ajay's call.
 *
 * It counted the settled matches on the ACTIVE stage and returned done/total
 * and a percentage, as a "dashboard stat helper". Nothing in the application
 * read it by then. Its readers left one at a time as each was found to be
 * asking the wrong question, and the reasons are worth keeping because they
 * are the same reason three times:
 *
 *   - the lifecycle warning read it and counted only the active stage, so a
 *     pure stroke tournament — which has no matches at all — was never warned
 *     however many cards were in. It reads `state.resultsIn` now, which counts
 *     both sources over the whole tournament;
 *   - the dashboard tile read it and showed "0/0 · 0% of round robin" over a
 *     knockout, whose results are `BracketWinner` rows rather than `Match`
 *     rows, and over a team round, whose cards are `TeamScorecard`. It reads
 *     `boardProgress` now, which knows what a round files its result in;
 *   - `/reports` never read it and printed its own thing.
 *
 * The rule it reported on is alive and is `matchSettled`, directly above the
 * bottom of this file's match section. What died is the wrapper — and a
 * wrapper with no reader is worse than absent, because it reads as the
 * app's answer to "how far through is this round" when nothing consults it.
 *
 * `match-cards.audit.test.ts` was its last caller and now asks `matchSettled`
 * itself, which is the rule it was always testing.
 */

const pointedAt = (round: DbStage) => ({
  activeStage: round,
  boardStage: round,
  boardIsStroke: roundIsStroke(round.type, round.format),
});

/** Whether the event adds its weeks up into a season. */
const addsUpASeason = (event: EventState["event"]): boolean => event.standingsOver === "season" || keepsASeason(event);

/** A medal night in a season its matches decide: it earns no match points, so its own table is its result. */
const aloneAmongMatches = (state: EventState, round: DbStage): boolean =>
  ranksPlayersAlone(round) && addsUpASeason(state.event) && decidedBy(state) === "matches";

/** A round with a result of its own, not in what decides the event: the board opens on it in play (`ownRoundInPlay`) and says so (`ownResultHeading`). */
const standsAlone = (state: EventState, round: DbStage): boolean =>
  state.overallRounds.alone.some((s) => s.id === round.id) || aloneAmongMatches(state, round);

/** The board is on a round beside a team cup, by that round: the one in play, or one picked. Its own table, and not the cup's (`defaultBoardIs`). */
export const onARoundBesideTheCup = (state: EventState): boolean =>
  state.roundPicked === true && isBesideACup(state.stages, state.boardStage?.type);

/**
 * THE ROUND BEING PLAYED, WHERE IT IS NOT WHAT THE BOARD WOULD OPEN ON: the board, the TV and the phone's Board tab open on it
 * (ruling A2, 13 Dec 2026). Begun, not closed, the event not over, and scored in a way the total is not, or played
 * beside a team cup (a side's round too, whose cards are its sides'). With none, they open on the cup or the total.
 * The rounds that lead to a cut are not one: their own total is what is being played for.
 */
function ownRoundInPlay(state: EventState): DbStage | null {
  const round = state.boardStage;
  if (!round || round.closedAt != null || state.event.status === "completed") return null;
  if (isBesideACup(state.stages, round.type)) return state.roundsPlayed?.has(round.id) || state.roundsWithResults?.has(round.id) ? round : null;
  return state.overallRounds?.lead && state.roundsPlayed?.has(round.id) && standsAlone(state, round) ? round : null;
}

/** The last session played of a team cup that also holds rounds on cards, where the board is on one of those; null without one. */
function cupBesideCards(state: EventState): DbStage | null {
  if (!state.overallRounds?.lead || state.boardStage?.type === "Team Session") return null;
  return playingStages(state.stages).filter((s) => s.type === "Team Session" && state.roundsWithResults.has(s.id)).at(-1) ?? null;
}

/** The state read on another table. `roundThru` stays the state's: it answers for every round, counted or not. */
const onTable = (state: EventState, table: StrokeTable, tableIs: EventState["tableIs"]): EventState => ({
  ...state,
  ...table,
  roundThru: state.roundThru,
  tableIs,
});

/**
 * Build format-aware standings rows for the leaderboard/dashboard tables.
 *
 * REFUSES A HAND-SCORED ROUND, rather than trusting the caller to ask first.
 *
 * `isManualFormat` was a guard every result path had to remember to call, and
 * CLAUDE.md names it as the example of why that shape does not hold: "a guard
 * you must remember to call is a guard that will be forgotten". It was. Six of
 * the seven callers asked `boardKind` or `usesStandardBoard` before calling
 * this; `services/me.ts` did not, so the PLAYER'S OWN screen showed a rank and
 * a "T2" for a round the leaderboard explicitly refuses to score.
 *
 * The comment above that call read "the same standingRows the leaderboard
 * renders — never a second calculation, which is how two screens come to
 * disagree about who is winning". Which was the exact outcome: the leaderboard
 * returns a ManualRoundBoard and never reaches this function, so for a manual
 * round the two screens disagreed, and the one contradicting the organizer was
 * the one the player looks at.
 *
 * So the check moves here, where it cannot be skipped. Every existing caller
 * already avoids reaching this for a manual round, so none of them change
 * behaviour; what changes is that a caller ADDED LATER is correct without
 * knowing this rule exists.
 *
 * Deliberately only manual. Team and engine rounds are also not this board's
 * business, but every caller returns early for those and refusing them here
 * would be a behaviour change dressed as a guard. Manual is the one the
 * docstring on `isManualFormat` calls out: a round the app does not score must
 * never reach a scoring path at all.
 */
/**
 * THE SAME STATE, LOOKING AT ANOTHER ROUND — for the console leaderboard's
 * round picker (Ajay, 2026-09-26; see `leaderboardRounds`).
 *
 * A DISPLAY VIEW, and only that. The standings themselves are computed when
 * the state is loaded, across every round, and nothing here recomputes them;
 * what a board reads to decide WHICH board to draw is the round pointer —
 * `boardStage`, `boardIsStroke`, and `activeStage`, which `standingRows` checks
 * on its first line for a manual format. That check is why this exists: with a
 * hand-scored LAST round the pointer sat on it, and the tournament's whole
 * stroke board returned [] behind it.
 *
 * Returns the state untouched for an id that is not one of its playing rounds,
 * so a hand-edited `?round=` cannot point the board at a cut or at nothing.
 */
export function withBoardRound(state: EventState, stageId: string | undefined): EventState {
  if (stageId === OVERALL_VIEW) return resultView(state);
  const picked = stageId ? state.stages.find((s) => s.id === stageId && isPlayingRound(s.type)) : undefined;
  // Nothing picked: the round being played, where it stands alone or beside a cup; then the cup; or the overall.
  if (!picked) {
    const playing = ownRoundInPlay(state);
    if (playing) return withBoardRound(state, playing.id);
    const cup = cupBesideCards(state);
    if (cup) return withBoardRound(state, cup.id);
    // Off a round that is not in the total, and on to the table that decides the event, as the report has it.
    return state.overallRounds?.lead && state.boardIsStroke ? resultView(state) : afterItsFinal(state);
  }
  const view: EventState = { ...state, ...pointedAt(picked), roundPicked: true, ...(state.progressOf ? { boardProgress: state.progressOf(picked) } : {}) };
  if (!state.overallRounds?.lead || !ranksPlayersAlone(picked)) return view;
  /**
   * A ROUND IS READ IN ITS OWN UNIT (ruling 1, 13 Dec 2026). Where the rounds are scored in different ways, picking Round 1
   * showed the places and points of day two under Round 1's name. Where they are all scored one way the board is the total
   * whichever is picked, as it always was.
   *
   * BESIDE A TEAM CUP, two medals are one competition of 36 holes, as they are on the prize list, on Today and in the report: "Overall"
   * is the cup there, so the medals' total is shown on either of them, under a line that names both (`ownResultHeading`).
   */
  const oneOfSeveral = isBesideACup(state.stages, picked.type) && addedTogetherWith(state.overallRounds, picked).length > 1;
  if (aloneAmongMatches(view, picked) || (state.overallRounds.opensEachRound && !oneOfSeveral)) {
    const own = state.tableOfRound(picked.id);
    return own ? onTable(view, own, "round") : view;
  }
  const total = state.overallTable();
  return total ? onTable(view, total.table, total.tableIs) : view;
}

/**
 * THE OVERALL, whatever round the board is on: what the champion, the places, the season's points, the report and the
 * prize list are read from (ruling 1). The board may be on a scramble, a skins night or a medal that stands alone; none of
 * them decides the event. Pointed at the last round of the table somebody has played, so what is said beside it ("all in",
 * "18 of 24 cards in", the round's length) is said of a round that is in it.
 *
 * The state itself where it already is that, which is every event whose rounds are scored one way, and a board on a round
 * of matches, whose table is match points.
 */
export function overallView(state: EventState): EventState {
  return state.overallRounds?.lead && state.boardIsStroke ? onTheOverall(state) : state;
}

/** The total of the cards, whichever round the board is on: also a match night's, in a season its medals decide. The state itself where there is none. */
export function onTheOverall(state: EventState): EventState {
  const o = state.overallRounds;
  const shown = state.overallTable();
  if (!shown || !o.lead) return state;
  const rounds = shown.tableIs === "so-far" ? o.soFar!.counting : o.counting;
  if (state.tableIs === shown.tableIs && rounds.some((s) => s.id === state.boardStage?.id)) return state;
  const round = [...rounds].reverse().find((s) => state.roundsPlayed.has(s.id)) ?? o.lead;
  return onTable({ ...state, ...pointedAt(round), boardProgress: state.progressOf(round) }, shown.table, shown.tableIs);
}

/**
 * WHO HOLDS A PLACE ON MATCH POINTS, AND WHICH: the board, the report, the prize list, the flights, the honours board and the
 * season ask this one function (14 Dec 2026). A player who met nobody holds none and takes no number: on nothing he sorts above
 * one who lost every match, so the board said 12th where the season said 4th. One who brought points forward and missed the
 * last round keeps his place on them, as a league's leader does who misses the last night; one a cut left out does not.
 * Players level stay level (`rankPlayers`).
 */
export function matchPlaces(state: EventState, table: readonly RankedPlayer[] = state.overall): Map<string, number> {
  const onCarried = (r: RankedPlayer) => r.stats.played === 0 && r.stats.totalPoints - r.stats.points > 1e-6;
  let met: ReadonlySet<string> = new Set();
  let cut: ReadonlySet<string> | null = null;
  if (table.some(onCarried)) {
    met = new Set(state.matches.filter((m) => matchIsDone(m, m.startHole)).flatMap((m) => [m.playerAId, m.playerBId]));
    const last = [...state.rrStages].reverse().find((s) => state.matches.some((m) => m.stageId === s.id));
    cut = last ? state.cutField(last.id, "made") : null;
  }
  const places = new Map<string, number>();
  let above: RankedPlayer | null = null;
  for (const r of table) {
    if (r.stats.played === 0 && !(onCarried(r) && met.has(r.player.id) && (!cut || cut.has(r.player.id)))) continue;
    places.set(r.player.id, above && above.rank === r.rank ? places.get(above.player.id)! : places.size + 1);
    above = r;
  }
  return places;
}

const roundsPlayedIn = (state: EventState) => playingStages(state.stages).filter((s) => state.roundsWithResults.has(s.id));

/**
 * WHAT DECIDES AN EVENT (14 Dec 2026), asked by the honours board, the season, the final report, its share card, the prize
 * list and a member's own season, so that all of them name one first place. Asked of the ROUNDS played: the honours board
 * read `Event.format` and the report the last round, and they named two winners of a medal followed by matches, and of
 * matches followed by a medal. How the event is stored says nothing here: the same rounds have the same winner.
 *
 *   "table"    the table the board's round is in: a medal's total, a round of singles matches its match points, a knockout
 *              its draw, a league of clubs its points
 *   "overall"  the board is on matches that stand alone beside rounds that rank players alone: pairs' matches, which are in
 *              no table of players, a match for third place, or a match night in a season mostly of card weeks. The total of
 *              those rounds decides
 *   "matches"  singles matches were the last round to place players, and the board is on one that places nobody in the event (a
 *              scramble, skins, a round scored by hand), or on a medal night in a season mostly of matches. Their points decide
 *   "sides"    every round played is the sides', scored one way: their total, or the one round's places (`sidesFinish`)
 *   "final"    a single match for first place, over, after the last round that places players (`titleMatch`): its winner is
 *              first, the player he beat second and the rest as those rounds left them
 *   "nothing"  the rounds make no total (a gross scramble and a net four-ball, pairs' matches beside a scramble, or a round
 *              scored by hand beside a scramble, where its cards were kept): each round has its own result and nobody is
 *              named for the tournament. Or that final has still to be won
 *
 * A season goes by the way most of the nights set up are scored, played or not; level, by the first night's
 * (`setUpOnMatchPoints`). An event completed
 * before the line keeps the table it was published on (`boardRulesFor`).
 */
export type DecidedBy = "table" | "overall" | "matches" | "sides" | "final" | "nothing";
/** A round that gives each player a place of his own: on his card, or in the table of match points. */
const placesPlayers = (s: DbStage): boolean => ranksPlayersAlone(s) || isSingles(s);
const lastThatPlaces = (played: readonly DbStage[]): DbStage | undefined => [...played].reverse().find(placesPlayers);

/**
 * WHETHER THESE ROUNDS ARE DECIDED ON MATCH POINTS OR ON CARDS: the last of them that places players says so, and in a season
 * the way most of its nights are scored does; level, the first night, as its total of cards does (`overallRounds`).
 */
function matchesDecide(rounds: readonly DbStage[], season: boolean): boolean {
  const places = rounds.filter(placesPlayers);
  if (places.length === 0) return false;
  if (!season) return isSingles(places[places.length - 1]);
  const nights = places.filter(isSingles).length;
  return nights * 2 === places.length ? isSingles(places[0]) : nights * 2 > places.length;
}

/**
 * WHETHER THE ROUNDS SET UP ARE DECIDED ON MATCH POINTS, played or not: the one answer for what decides a season, its table
 * under each week, the medal night that stands alone in one, and every notice of a total of cards. "Most" counts the nights
 * set up (Rules Expert, 13 Dec 2026), as the total of cards does (`overallRounds`): asked of the nights played, a season of
 * matches that began with a medal had its first two weeks' table on cards and its third on points. A round over with no
 * result is left out (`roundsOfTheCompetition`).
 */
export function setUpOnMatchPoints(state: EventState): boolean {
  const over = state.event.status === "completed";
  const setUp = playingStages(state.stages).map((round) => ({ round, over: over || round.closedAt != null, played: state.roundsWithResults.has(round.id) }));
  return matchesDecide(roundsOfTheCompetition(setUp, boardRulesFor(state.event)).map((r) => r.round), addsUpASeason(state.event));
}

/**
 * WHETHER A TOTAL OF THE CARDS IS, OR WILL BE, THE RESULT: what may be said of which rounds it is over, on Rounds
 * (`roundNotices`), under a board (`totalNoteOf`) and on the week sheet. Not where a knockout's draw, match points or a team
 * cup decide.
 */
export const cardsMakeTheResult = (state: EventState): boolean =>
  !hasKnockoutStage(state.stages) && !state.stages.some((s) => s.type === "Team Session") && !setUpOnMatchPoints(state);

/**
 * THE ONE PLACE THE STORED FORMAT STILL ANSWERS: an event completed before the line was published on the table its format
 * named, and keeps it. Null for every other event, which is asked of its rounds.
 */
export const publishedOnCards = (state: Pick<EventState, "event" | "isStroke">): boolean | null =>
  boardRulesFor(state.event) === "as-published" ? state.isStroke : null;

/**
 * Whether the table after this round is the total of the cards or the match points, for the week sheet. In a tournament, what
 * decides the rounds played so far (`matchesDecide`), or those set up while none is. In a season, what decides the season
 * (`setUpOnMatchPoints`), from the first night of that kind: until then the other kind's table is all there is. Where no round
 * places a player, an event with a round robin has its table of match points.
 */
export function tableAfterIsCards(state: EventState, round: Pick<DbStage, "position">): boolean {
  const published = publishedOnCards(state);
  if (published !== null) return published;
  const rounds = playingStages(state.stages);
  if (!rounds.some(placesPlayers)) return state.rrStages.length === 0;
  const upToHere = rounds.filter((s) => s.position <= round.position);
  const soFar = upToHere.filter((s) => state.roundsWithResults.has(s.id));
  if (addsUpASeason(state.event)) {
    const singles = new Set(upToHere.filter(isSingles).map((s) => s.id));
    const met = state.matches.some((m) => singles.has(m.stageId) && matchIsDone(m, m.startHole));
    const carded = soFar.some(ranksPlayersAlone);
    return setUpOnMatchPoints(state) ? carded && !met : carded || !met;
  }
  return !matchesDecide([soFar, upToHere, rounds].find((list) => list.some(placesPlayers))!, false);
}

/** One match for a first place: who won it, or that it is halved or still to be won, and the first place it left to a play-off. */
interface FinalStands extends FinalResult {
  /** The two in it, the winner first where there is one; "" for each until they are known. */
  winnerId: string;
  loserId: string;
  /** Who lost it, outright or in a play-off the committee recorded, whoever has lost his place since; "" where nobody has. */
  beatenId: string;
  stageId: string;
  /** Halved, the place the two share, with the play-off where the committee recorded one (`firstPlacesOf` lists it); null otherwise. */
  firstPlace: FirstPlace | null;
}

/** THE FINAL: where it stands, who won it, and the table the rounds before it left. */
export interface TitleMatch extends FinalStands {
  before: EventState;
}

/** ONE FLIGHT'S OWN FINAL, read the same way (`flightFinals`). */
export interface FlightFinal extends TitleMatch {
  groupId: string;
  label: string;
}

/** The table a final after `placing` is played from, the state pointed at its round; null where those rounds have none. */
function tableBefore(state: EventState, placing: DbStage): EventState | null {
  const there = { ...state, ...pointedAt(placing), boardProgress: state.progressOf(placing) };
  if (isSingles(placing)) return there;
  if (!state.overallRounds?.lead) return null;
  const total = onTheOverall(state);
  return total.tableIs === "so-far" ? null : total;
}

/** The place each player holds on a state's own table, cards or match points. */
export const placesHeld = (state: EventState): Map<string, number> =>
  state.boardIsStroke ? new Map(state.strokeStandings.filter((s) => s.ranked).map((s) => [s.player.id, s.rank])) : matchPlaces(state);

/**
 * WHO LEADS SO FAR, for the tee sheet's "leaders last" and its pairing by position: the places on the table that decides the
 * event, asked of its rounds; before a hole of a match round, the cards' total. Empty while nobody holds a place.
 */
export function leadersSoFar(state: EventState): { playerId: string; position: number }[] {
  const places = [resultView(state), onTheOverall(state)].map(placesHeld).find((held) => held.size > 0);
  return [...(places ?? [])].map(([playerId, position]) => ({ playerId, position }));
}

/** One flight's places on a state's own table, by the rule every flight is numbered by (`placesWithin`); 0 is none. */
function flightOnTheTable(state: EventState, groupId: string): { id: string; rank: number }[] {
  if (state.boardIsStroke) {
    return placesWithin(state.strokeStandings.filter((s) => s.player.groupId === groupId)).map((s) => ({ id: s.player.id, rank: s.ranked ? s.rank : 0 }));
  }
  const ranked = state.groupStandings.find((gs) => gs.group.id === groupId)?.ranked ?? [];
  const places = matchPlaces(state, ranked);
  return ranked.map((r) => ({ id: r.player.id, rank: places.get(r.player.id) ?? 0 }));
}

interface AfterTheRounds {
  /** The table the last round that places players left. */
  before: EventState;
  rounds: DbStage[];
  /** The single matches after it that may be for a first place, the last of them first. */
  after: DbStage[];
  completed: boolean;
}

/** The single matches a first place may turn on, the tournament's or a flight's, and the table they are played from. Null where none can (`titleMatch`). */
function afterTheRounds(state: EventState): AfterTheRounds | null {
  if (hasKnockoutStage(state.stages) || isLeaguePointsSystem(state.event.leaguePoints) || addsUpASeason(state.event)) return null;
  if (boardRulesFor(state.event) === "as-published") return null;
  const played = roundsPlayedIn(state);
  const placing = lastThatPlaces(played);
  if (!placing || played.some((s) => s.type === "Team Session")) return null;
  const rounds = playingStages(state.stages);
  const after = rounds.filter((s) => s.position > placing.position && singleMatchIs(s) !== "no").reverse();
  const before = after.length > 0 ? tableBefore(state, placing) : null;
  return before ? { before, rounds, after, completed: state.event.status === "completed" } : null;
}

interface SingleMatchAt {
  match: ReturnType<typeof toDomainMatch> | null;
  /** The two in it, or the two the committee named for it; empty until they are known. */
  pair: string[];
  outcome: ReturnType<typeof decidedOutcome>;
}

/**
 * One of those matches, or null while it does not count: it counts from the moment it is drawn, or the rounds before it are
 * all marked finished, and one with no hole played in an event made final was never played.
 * All square, it is halved: the round robins' countback is theirs, and a single match goes on to extra holes.
 */
function singleMatchAt(state: EventState, { rounds, completed }: AfterTheRounds, stage: DbStage): SingleMatchAt | null {
  const row = state.matches.find((m) => m.stageId === stage.id && m.playerAId && m.playerBId);
  const match = row ? toDomainMatch(onBoard(row)) : null;
  const begun = !!row && !!match && (heldFromBoard(row.scoreStatus) || !!match.forfeitedBy || match.holes.some((h) => h !== null));
  const due = !!row || rounds.every((s) => s.position >= stage.position || s.closedAt != null);
  if (completed ? !begun : !due) return null;
  return { match, pair: match ? [match.playerAId, match.playerBId] : parseNamedPair(stage.singleMatchRule), outcome: match ? decidedOutcome(match) : null };
}

/**
 * HOW A MATCH FOR A FIRST PLACE STANDS, the tournament's (`groupId` "") or a flight's. `held`: the places on the table it was
 * played from. Halved, the two share it, until the committee says who won the play-off (`settleHalvedFinal`): then he won.
 */
function howItStands(
  state: EventState,
  stage: DbStage,
  { match, pair, outcome }: SingleMatchAt,
  held: ReadonlyMap<string, number>,
  { groupId, label, completed }: { groupId: string; label: string; completed: boolean },
): FinalStands {
  const person = (id: string) => ({ id, name: state.players.find((p) => p.id === id)?.name ?? "" });
  const open = { how: "", completed, stageId: stage.id, firstPlace: null, beatenId: "" };
  if (!match || !outcome) return { ...open, is: "to-play", names: pair.map((id) => person(id).name), winnerId: "", loserId: "" };
  const between = (a: string, b: string) => ({ ...open, names: [person(a).name, person(b).name], winnerId: a, loserId: b });
  const place =
    outcome === "H"
      ? settleHalvedFinal({ groupId, label, two: [person(match.playerAId), person(match.playerBId)], score: HALVED_THE_FINAL, stageId: stage.id, stored: state.event.firstPlacePlayoffs })
      : null;
  const playoff = place?.playoff ?? null;
  const bWon = outcome === "B" || playoff?.winner.id === match.playerBId;
  const [winnerId, loserId] = bWon ? [match.playerBId, match.playerAId] : [match.playerAId, match.playerBId];
  const over = { ...between(winnerId, loserId), beatenId: place && !playoff ? "" : loserId };
  // Whoever won it must hold a place, his beaten opponent need not; where the two share it, both must.
  if (!held.has(winnerId) || (place && !playoff && !held.has(loserId))) return { ...over, is: "vacant" };
  if (!place) {
    const how = match.forfeitedBy === loserId ? "by concession" : resolveMatch(match.holes, match.startHole).resultText.replace("UP", "up");
    return { ...over, is: "won", how };
  }
  return playoff ? { ...over, is: "won", how: inAPlayoff(playoff.endedAt), firstPlace: place } : { ...over, is: "halved", firstPlace: place };
}

/** Whether the event has two flights or more: with one, its first place is the tournament's. */
const inFlights = (state: EventState): boolean => (state.groups?.length ?? 0) > 1;

/**
 * How many stood ahead of each of these two, among the players who hold a place and the two themselves: on their cards, or on
 * match points. The table keeps no place for one disqualified since, and on match points no row, so he is put back into it.
 * One with no figure there has no entry; nor has a player a cut left out, whose figure is another table's.
 */
function aheadOfEach(before: EventState, held: ReadonlyMap<string, number>, pair: readonly string[]): ReadonlyMap<string, number> {
  const counted = (id: string) => held.has(id) || pair.includes(id);
  if (before.boardIsStroke) {
    const rows = [...before.strokeStandings, ...before.withdrawnStandings].filter((s) => counted(s.player.id) && !s.cutScore);
    const ahead = (his: StrokeStanding) => rows.filter((s) => compareOnBasis(s, his, before.strokeRankingBasis) < 0).length;
    return new Map(rows.filter((s) => pair.includes(s.player.id)).map((s) => [s.player.id, ahead(s)]));
  }
  const listed = new Set(before.domainPlayers.map((p) => p.id));
  const putBack = pair.filter((id) => !listed.has(id)).flatMap((id) => before.domainById.get(id) ?? []);
  const chained = chainRoundStandings(before.rrStages, before.matches, [...before.domainPlayers, ...putBack], before.scoring, before.countbackCardFor, parseMatchTiebreakers(before.event.matchTiebreakers), before.lowerIndexAfter);
  const table = chained[before.rrStages.findIndex((s) => s.id === before.boardStage?.id)] ?? [];
  const rows = table.filter((r) => counted(r.player.id) && (r.stats.played > 0 || r.stats.totalPoints > 0));
  return new Map(rows.filter((r) => pair.includes(r.player.id)).map((r) => [r.player.id, rows.filter((o) => o.rank < r.rank).length]));
}

/**
 * Whether these two stood first and second on a table: one of them first, and the other behind nobody else. Places run 1, 2, 2,
 * so two level for second play for second, and the leader is not in their match.
 *
 * One disqualified since has no place, and those below him moved up, so where he stood is counted (`aheadOfEach`): second is
 * behind one player at most. With both of them out, they were the first two, and nobody moves up into a final he did not play.
 */
function stoodFirstAndSecond(before: EventState, held: ReadonlyMap<string, number>, pair: readonly string[]): boolean {
  if (pair.length < 2) return false;
  const out = pair.filter((id) => before.players.some((p) => p.id === id && p.status === "disqualified"));
  if (out.length === 0) return pair.some((id) => held.get(id) === 1) && pair.every((id) => (held.get(id) ?? 3) <= 2);
  const ahead = aheadOfEach(before, held, pair);
  const behindOneAtMost = pair.every((id) => (ahead.get(id) ?? 2) < 2);
  return behindOneAtMost && pair.some((id) => (out.length === 1 ? held.get(id) === 1 : ahead.get(id) === 0));
}

/** The flight these two stood first and second in, on the table their match was played from; null where there is none. */
function flightOfThePair(before: EventState, pair: readonly string[]): { id: string; label: string; held: ReadonlyMap<string, number> } | null {
  if (!inFlights(before) || pair.length < 2) return null;
  for (const [i, group] of before.groups.entries()) {
    const held = new Map(flightOnTheTable(before, group.id).flatMap((r) => (r.rank > 0 ? [[r.id, r.rank] as const] : [])));
    const ofThisFlight = pair.every((id) => held.has(id) || before.players.some((p) => p.id === id && p.groupId === group.id));
    if (ofThisFlight && stoodFirstAndSecond(before, held, pair)) return { id: group.id, label: flightLabel(group.name, i), held };
  }
  return null;
}

/**
 * THE MATCH FOR THE TITLE (14 Dec 2026), or null where none decides the event: the last single match for first place
 * (`singleMatchIs`) after the last round that places players. One reader, so the champion, the season, the report, its share
 * card, the honours board, the prize list and every board's note say one thing of it.
 *
 * It counts from the moment it is drawn, or the rounds before it are all marked finished: until then they are still being
 * played for, and their leader leads. One with no hole played in an event made final was never played, and the rounds before
 * it decide, as they do for a knockout given up. Begun and not over, or its result in dispute, nobody is first.
 *
 * Null for a season, which is its weeks added up; a knockout, a team cup and a league with a points table of its own, which
 * each have a result of their own; and an event completed before the line, which keeps the table it was published on.
 */
export function titleMatch(given: EventState): TitleMatch | null {
  const state = given.beforeTheFinal ?? given;
  const after = afterTheRounds(state);
  if (!after) return null;
  const { before, completed } = after;
  const places = placesHeld(before);

  let unsaid: TitleMatch | null = null;
  for (const stage of after.after) {
    const at = singleMatchAt(state, after, stage);
    if (!at) continue;
    const is = singleMatchIs(stage);
    const { pair, outcome } = at;
    if (is === "asks" && !stoodFirstAndSecond(before, places, pair)) {
      // Two players the committee named, not the first two. It changes nothing, unless the leader of the rounds lost it.
      const flight = flightOfThePair(before, pair);
      // Halved, whoever lost the play-off for his flight lost it.
      const stands = flight && outcome === "H" ? howItStands(state, stage, at, flight.held, { groupId: flight.id, label: flight.label, completed }) : null;
      const beaten = outcome === "A" ? pair[1] : outcome === "B" ? pair[0] : (stands?.beatenId ?? "");
      if (beaten && places.get(beaten) === 1) {
        const names = [state.players.find((p) => p.id === beaten)?.name ?? ""];
        unsaid ??= { is: "unsaid", names, how: "", completed, winnerId: "", loserId: "", beatenId: beaten, stageId: stage.id, firstPlace: null, flight: flight?.label, before };
      }
      continue;
    }
    // A semi-final's winner is not the champion, and the final it leads to is not here.
    const open = is === "leads-to-one" ? { match: null, pair: [], outcome: null } : at;
    return { ...howItStands(state, stage, open, places, { groupId: "", label: "", completed }), before };
  }
  return unsaid;
}

const NO_FLIGHT_FINALS: ReadonlyMap<string, FlightFinal> = new Map();

/**
 * EACH FLIGHT'S OWN FINAL (14 Dec 2026), by the flight's id: a match the committee named between the two who stood first and
 * second in one flight, read as the tournament's own is. A club with three flights runs three, and the prize list, the report
 * and the boards went on naming the leader of the medal in each, the player who had lost his final among them.
 *
 * The first two of the tournament may be of one flight. Their match is the tournament's final; it is that flight's as well only
 * where another flight has one, and otherwise the flight's prize stays the rounds'.
 */
export function flightFinals(given: EventState): ReadonlyMap<string, FlightFinal> {
  const state = given.beforeTheFinal ?? given;
  const after = inFlights(state) ? afterTheRounds(state) : null;
  if (!after) return NO_FLIGHT_FINALS;
  const { before, completed } = after;
  const title = titleMatch(state);
  const overall = title?.is === "unsaid" ? null : title;
  const found = new Map<string, FlightFinal>();
  for (const stage of after.after) {
    const at = singleMatchIs(stage) === "asks" ? singleMatchAt(state, after, stage) : null;
    const flight = at && flightOfThePair(before, at.pair);
    if (!at || !flight || found.has(flight.id)) continue;
    const { id: groupId, label, held } = flight;
    // One match for both is settled once: a play-off said for the tournament is the flight's.
    const stands = overall?.stageId === stage.id ? overall : howItStands(state, stage, at, held, { groupId, label, completed });
    found.set(groupId, { ...stands, before, groupId, label });
  }
  if (found.size === 0 || (found.size === 1 && [...found.values()][0].stageId === overall?.stageId)) return NO_FLIGHT_FINALS;
  return new Map(state.groups.flatMap((g) => (found.has(g.id) ? [[g.id, found.get(g.id)!] as const] : [])));
}

/**
 * WHAT THE PLAY-OFFS OF ONE ROUND CAME TO, for the side game on its matches (`matchEndingOf`, 25 Dec 2026): who lost one the
 * committee recorded, read through the one reader of a final (`titleMatch`, `flightFinals`), and which level matches nobody plays
 * off, because a step of the club's before the sudden death has parted them or left them halved.
 *
 * Any other play-off is entered as a Final result, so its match is won on its card and nothing is asked here. Nothing is read:
 * all of it is worked out from the state in hand. Asked only where a round has a side game on the match.
 */
export function playOffsOf(state: EventState, stage: DbStage): PlayOffsOfRound {
  const finals = [titleMatch(state), ...(state.flightFinals ?? flightFinals(state)).values()];
  const steps = levelMatchSteps(stage.type, parseMatchTiebreakers(state.event.matchTiebreakers));
  const mayBeCountedBack = steps.includes("sudden-death") ? state.matches.filter((m) => m.stageId === stage.id) : [];
  const countedBack = mayBeCountedBack.filter((m) => breakMatchTie(holesIn(m.holes), state.countbackCardFor(m), steps, readResultOnly(m) !== null).decidedBy !== "sudden-death");
  return {
    beatenIds: finals.flatMap((f) => (f?.stageId === stage.id && f.beatenId ? [f.beatenId] : [])),
    countedBack: new Set(countedBack.map((m) => m.id)),
  };
}

/** The state whose table the flights are placed on: the rounds' before any final, whatever round the board is on. */
export const flightTable = (given: EventState, finals: ReadonlyMap<string, FlightFinal> = given.flightFinals ?? flightFinals(given)): EventState =>
  [...finals.values()][0]?.before ?? given.beforeTheFinal ?? given;

/**
 * A FLIGHT'S PLACES: as the rounds left them, or as its own final did, its winner first and the player he beat second. Nobody
 * has one while that final has still to be won. A final for the tournament's first place moves nobody in a flight.
 */
export function flightPlacesOf(given: EventState, groupId: string, finals: ReadonlyMap<string, FlightFinal> = given.flightFinals ?? flightFinals(given)): { id: string; rank: number }[] {
  const final = finals.get(groupId);
  const rows = flightOnTheTable(flightTable(given, finals), groupId);
  if (!final) return rows;
  const { is, winnerId, loserId } = final;
  if (is !== "won" && is !== "halved") return rows.map((r) => ({ ...r, rank: 0 }));
  return withTheFinal({ rows, who: (r) => r.id, holds: (r) => r.rank > 0, winnerId, loserId, halved: is === "halved" });
}

/** The rounds' table with the final read into it. Flights, and the prizes for the best score, stay as the rounds left them. */
function afterTheFinal({ before, is, winnerId, loserId }: TitleMatch): EventState {
  const held = placesHeld(before);
  const read = <R extends { rank: number; player: { id: string } }>(rows: readonly R[]): R[] =>
    withTheFinal({ rows, who: (r) => r.player.id, holds: (r) => held.has(r.player.id), winnerId, loserId, halved: is === "halved" });
  if (!before.boardIsStroke) return { ...before, beforeTheFinal: before, overall: read(before.overall) };
  const inIt = (id: string) => id === winnerId || id === loserId;
  const names = before.strokeStandings.filter((s) => inIt(s.player.id)).map((s) => s.player.name);
  return {
    ...before,
    beforeTheFinal: before,
    // Neither is ahead of anybody on countback any more: what is said of a tie is said between the others.
    strokeStandings: read(before.strokeStandings).map((s) => ({ ...s, tiedWith: inIt(s.player.id) ? undefined : s.tiedWith?.filter((t) => !names.includes(t.name)) })),
    countbackBetween: (ahead, behind) => (inIt(ahead) || inIt(behind) ? null : before.countbackBetween(ahead, behind)),
  };
}

/**
 * A board on a final that is over, or on the round it was played from, shows the table it decided, its winner first. A final
 * given up before a hole was played never becomes the board's round. Any other board is where it was.
 *
 * While one has still to be won the board stays on its round, and where nobody is first it gives nobody a place
 * (`nobodyIsFirst`), as the report does: the sentence under it says why.
 */
export function afterItsFinal(state: EventState): EventState {
  if (state.beforeTheFinal) return state;
  const title = titleMatch(state);
  const finals = flightFinals(state);
  const played = title ?? [...finals.values()][0];
  if (!played) return state;
  const on = state.boardStage;
  if (on?.type !== "Single Match Stage" && on?.id !== played.before.boardStage?.id) return state;
  const decided = title?.is === "won" || title?.is === "halved";
  if (decided || ![title, ...finals.values()].some((m) => m?.is === "to-play")) return resultView(state);
  return { ...state, ...(title ? { nobodyIsFirst: true } : {}), ...(finals.size > 0 ? { flightFinals: finals } : {}) };
}

export function decidedBy(state: EventState): DecidedBy {
  const round = state.boardStage;
  if (!round || hasKnockoutStage(state.stages) || isLeaguePointsSystem(state.event.leaguePoints)) return "table";
  const played = roundsPlayedIn(state);
  const published = boardRulesFor(state.event) === "as-published";
  const lead = !!state.overallRounds?.lead;
  const cup = played.some((s) => s.type === "Team Session");
  const anyMatches = played.some((s) => !roundIsStroke(s.type, s.format));
  const title = titleMatch(state);
  if (title) return title.is === "won" || title.is === "halved" ? "final" : "nothing";
  // Match points hold each player's own matches, and never a pair's or a single match's.
  const onMatchPoints = (addsUpASeason(state.event) ? setUpOnMatchPoints(state) : matchesDecide(played, false)) && matchPlaces(state).size > 0;

  if (!state.boardIsStroke) {
    const besideCards = played.some((s) => s.id === round.id) && played.some((s) => roundIsStroke(s.type, s.format));
    if (published || cup || !besideCards || onMatchPoints) return "table";
    return lead ? "overall" : "nothing";
  }
  if (onMatchPoints && !published) return "matches";
  if (lead || ranksPlayersAlone(round)) return "table";
  const ofSides = boardKindOf(state) === "team";
  const others = played.filter((s) => boardKindForRound(s.format, s.type) !== "team");
  if (ofSides && others.length === 0 && new Set(played.map((s) => weekBasis(s.scoringBasis, s.format))).size <= 1) return "sides";
  if (published) return "table";
  if (cup && anyMatches) return "matches";
  return ofSides ? "nothing" : "table";
}

/** Said under the board and in place of the report's winner, where nobody won the tournament (`decidedBy`). */
export const noTotalOfRounds = (event: EventState["event"]): string =>
  addsUpASeason(event)
    ? "No season total: the weeks are scored in different ways. Each week has its own result."
    : "No total: the rounds are scored in different ways. Each round has its own result.";

/**
 * THE EVENT'S RESULT, on the table that decides it (`decidedBy`). What a reader asks for by name (`OVERALL_VIEW`), and what
 * the report, the honours board, the season and the prize list read. A board nobody asked a round of opens where it did.
 */
export function resultView(state: EventState): EventState {
  if (state.beforeTheFinal) return state;
  const view = overallView(state);
  const by = decidedBy(view);
  const title = by === "final" || by === "nothing" ? titleMatch(view) : null;
  const finals = flightFinals(view);
  const withFlights = (on: EventState): EventState => (finals.size > 0 ? { ...on, flightFinals: finals } : on);
  // Not over yet, the table it is played from: nobody is first on it (`decidedBy`), and it is the one to show.
  if (title) return withFlights(by === "final" ? afterTheFinal(title) : { ...title.before, nobodyIsFirst: true });
  if (by === "overall") return withFlights(onTheOverall(view));
  if (by !== "matches") return withFlights(view);
  const matches = roundsPlayedIn(view).filter((s) => !roundIsStroke(s.type, s.format)).reverse();
  // The last round of singles: its board is the table of match points. A team cup has none, and its own board.
  const round = matches.find((s) => s.type === "Round Robin" && boardKindForRound(s.format, s.type) !== "team-match") ?? matches[0];
  return withFlights({ ...view, ...pointedAt(round), boardProgress: view.progressOf(round) });
}

/**
 * "Round 4, Medal (net). Own result, not in the total." over a round that stands alone, or "not in the cup."; "" over every other board.
 * Beside a cup it names every round in the table shown: "Rounds 2 and 3, Medal (net). Own result, not in the cup."
 */
export function ownResultHeading(state: EventState): string {
  const o = state.overallRounds;
  const round = state.boardStage;
  if (round && onARoundBesideTheCup(state)) {
    const summed = o && state.tableIs === "overall" && ranksPlayersAlone(round) ? addedTogetherWith(o, round) : [];
    return summed.length > 1 ? ownTotalHeading(state.stages, summed, o.basis) : ownRoundHeading(state.stages, round, "cup");
  }
  if (!o?.lead || !round || shownRoundOf(state) === OVERALL_VIEW || !standsAlone(state, round)) return "";
  return ownRoundHeading(state.stages, round, "total");
}

/**
 * WHETHER THE CUT'S LINE IS ON THE TABLE BEING SHOWN. Where the rounds are scored in different ways the line is read off the
 * feeder round's own table, and the board may be showing the total or another round: its rows are then lit by nobody's line,
 * and the words say which round the line is after.
 */
function cutShownElsewhere(state: EventState): EventState["cutOn"] {
  const on = state.boardIsStroke ? (state.cutOn ?? null) : null;
  if (!on || on.table.strokeStandings === state.strokeStandings) return null;
  const played = (rounds: readonly DbStage[]) => rounds.filter((s) => state.roundsPlayed?.has(s.id)).map((s) => s.id).join();
  const same = on.table.strokeRankingBasis === state.strokeRankingBasis && played(on.table.strokeRounds) === played(state.strokeRounds);
  return same ? null : on;
}
/** Who the board lights as going through: nobody where the line is on another table. */
export const litAsAdvancing = (state: EventState): ReadonlySet<string> => (cutShownElsewhere(state) ? NOBODY : state.advancingIds);

/**
 * WHETHER "OVERALL" IS A TABLE OF MATCH POINTS BESIDE ROUNDS ON CARDS: a season its matches decide that also holds a medal night.
 * The round picker offers it (`leaderboardRounds`), so that the season is one press away from the medal (ruling A2), and stands
 * on it (`shownRoundOf`). Not before a match has been won, nor where the result has a board of its own: a knockout, a team cup,
 * a league with its own points, or pairs' matches on the board.
 */
export function overallIsMatchPoints(state: EventState): boolean {
  if (!state.overallRounds?.lead || !addsUpASeason(state.event) || !matchesAndCards(state.stages)) return false;
  if (isLeaguePointsSystem(state.event.leaguePoints) || !setUpOnMatchPoints(state) || matchPlaces(state).size === 0) return false;
  const { boardStage } = resultView(state);
  return !!boardStage && isSingles(boardStage);
}

/**
 * What the round picker stands on: the total, where it can be picked, or the round the board shows. Every match night of a
 * season shows the same table of points, so that one is "Overall" unless the night was picked by name.
 */
export function shownRoundOf(state: EventState): string {
  const round = state.boardStage;
  if (round && onARoundBesideTheCup(state)) return round.id;
  const total = (state.tableIs === "overall" || state.tableIs === "so-far") && overallHasItsOwnTable(state.overallRounds);
  if (total && round && ranksPlayersAlone(round)) return OVERALL_VIEW;
  if (round && isSingles(round) && !state.roundPicked && overallIsMatchPoints(state)) return OVERALL_VIEW;
  return round?.id ?? "";
}

/**
 * WHICH BOARD TO DRAW, the unit asked of the TABLE and not of the round on the board: a Modified Stableford season on its
 * medal night is still a Modified Stableford table. A round with a board of its own (a side's, skins, a Nassau, by hand)
 * keeps it.
 */
export function boardKindOf(state: EventState): BoardKind {
  const kind = boardKindForRound(state.boardStage?.format, state.boardStage?.type);
  if (!state.boardIsStroke || (kind !== "standard" && kind !== "modified-stableford")) return kind;
  return state.strokeUnit === "modified Stableford points" ? "modified-stableford" : "standard";
}

/** Whether the board's table is ranked on points. The unit's word, never the board round's format beside another round's points. */
export function boardIsStableford(state: EventState): boolean {
  if (!state.boardIsStroke) return isStablefordRound(state.boardStage?.scoringBasis, state.boardStage?.format);
  return state.strokeRankingBasis === "stableford";
}

/** Why this card has no strokes to give, or null: also in a tournament whose result was published before that was asked (`BOARDS_NEED_AN_INDEX_FROM`). */
function noStrokesFrom(event: CompletedOn, card: { pars: number[]; holeDifficulty: number[] }): WhyNoStrokes | null {
  return completedBefore(event, BOARDS_NEED_AN_INDEX_FROM) ? null : whyNoStrokes({ pars: card.pars, strokeIndex: card.holeDifficulty });
}

/** A round that gives strokes, on a card with its pars and no stroke index. A round with no card at all is told so by other words. */
function scoredOffNoIndex(event: CompletedOn, round: { scoringBasis: string | null; format: string | null }, card: { pars: number[]; holeDifficulty: number[] }): boolean {
  return givesStrokes(round.scoringBasis, round.format) && noStrokesFrom(event, card) === "no-index";
}

/** A round as these sentences name it. */
const nameOfRound = (state: EventState, round: DbStage) => roundKicker(round.description, roundLabel(state.stages, round.id) || "This round");

/** A round whose scores are in and cannot be worked out, or null. A round of matches, a Nassau and one scored by hand rank no scores. */
export function waitingRound(state: EventState, round: DbStage): WaitingRound | null {
  const kind = boardKindForRound(round.format, round.type);
  const ofScores = kind === "team" || kind === "skins" || ((kind === "standard" || kind === "modified-stableford") && roundIsStroke(round.type, round.format));
  if (!ofScores || !state.roundsWithResults?.has(round.id)) return null;
  const card = state.strokeCourseFor(round.id);
  if (!scoredOffNoIndex(state.event, round, card)) return null;
  return { round: nameOfRound(state, round), course: card.name ?? "", points: isStablefordRound(round.scoringBasis, round.format) };
}

/**
 * THE ROUNDS WITH RESULTS WHERE NET SKINS CANNOT BE WORKED OUT: the card has no stroke index, or there is no card (golf ruling, 24 Dec
 * 2026, A3 and A4). For Complete, which is asked of a live tournament. Whether a round has such a game on it is the caller's to read.
 */
export function roundsGivingNoStrokes(state: EventState): (NetSkinsNotWorkedOut & { stageId: string })[] {
  return playingStages(state.stages).flatMap((s) => {
    if (!state.roundsWithResults?.has(s.id)) return [];
    const card = state.strokeCourseFor(s.id);
    const why = whyNoStrokes({ pars: card.pars, strokeIndex: card.holeDifficulty });
    return why ? [{ stageId: s.id, round: nameOfRound(state, s), course: card.name ?? "", why, itsBoardWaits: waitingRound(state, s) !== null }] : [];
  });
}

/** ONE ROUND'S OWN WORDS, or null where its scores can be worked out. */
export function roundWaitsFor(state: EventState, round: DbStage): string | null {
  const waits = waitingRound(state, round);
  return waits && boardWaitsWords({ ...waits, over: isFinished(state.event.status) });
}

/**
 * WHAT MAKE RESULTS FINAL ASKS ABOUT: every round that waits, and whether the tournament's own places are read off one of them. A
 * knockout's are its draw's and a cup's are its points', so nobody is told there that no one has a place.
 */
export function notWorkedOutIn(state: EventState): BoardsNotWorkedOut {
  const rounds = playingStages(state.stages).flatMap((s) => waitingRound(state, s) ?? []);
  if (rounds.length === 0 || hasKnockoutStage(state.stages)) return { rounds, nobodyIsPlaced: false };
  const result = resultView(state);
  // A total of the sides' rounds is none while one of them waits (`eventPairTotals`), whichever round the board is on.
  return { rounds, nobodyIsPlaced: boardWaitsFor(result) !== null || decidedBy(result) === "sides" };
}

/**
 * WHAT STANDS IN PLACE OF THE BOARD, or null where the board is drawn: a Stableford or net round scored off a card with no stroke index
 * (golf ruling, 24 Dec 2026). The one answer every board, print, television and export asks, whatever kind of board it is: a table of
 * cards says it of itself (`boardWaits`), and a side's or a skins board is asked of its round.
 */
export function boardWaitsFor(state: EventState): string | null {
  if (!state.boardStage || !state.boardIsStroke) return null;
  const kind = boardKindOf(state);
  return kind === "standard" || kind === "modified-stableford" ? (state.boardWaits ?? null) : roundWaitsFor(state, state.boardStage);
}

/** The board's rows: the field, then WD, then DQ. Every board and screen reads this one. */
export function standingRows(state: EventState): StandingRow[] {
  return boardRows(state, false);
}

/**
 * THE RESULTS SHEET'S ROWS (day-of field changes, PR B): the board's, with a
 * DNS line for each player withdrawn before teeing off, beneath WD and above DQ
 * (`didNotStartStandings`). Read by the ORGANIZER's Leaderboard and by Reports,
 * whose table is the printed results sheet and whose rows are the CSV. The live
 * boards — the public one and a player's — keep `standingRows`: a player who
 * never started has nothing to show there, and the calm board stays calm.
 */
export function resultsSheetRows(state: EventState): StandingRow[] {
  return boardRows(state, true);
}

function boardRows(state: EventState, withDidNotStart: boolean): StandingRow[] {
  if (isManualFormat(state.activeStage?.format ?? "")) return [];
  // Nor a row off a card with no stroke index: what stands in its place is `boardWaitsFor`'s.
  if (state.boardIsStroke && state.boardWaits) return [];

  /**
   * THE ROW CARRIES THE TO-PAR OF THE FIGURE THE BOARD IS RANKED ON.
   *
   * `strokeStandings` returns `gross - par`, and for a long time two readers
   * of THESE ROWS disagreed about what to do with it. Both boards are built
   * from this one function — the console's through `LeaderboardTable`, the
   * public share link's through `PlayerLeaderboard` — and:
   *
   *   toParCell    printed `row.toPar` raw          → the GROSS to-par
   *   rankedScore  subtracted the handicap strokes  → the NET to-par
   *
   * Two helpers in one file answering one question differently, so the same
   * round read two ways. Measured on the seeded club's April Medal,
   * 2026-09-22, ranked by net strokes:
   *
   *                    gross  net    /live   console
   *     Marnie            81   53      -18      +10
   *     Hattie            80   61      -10       +9
   *     Nkechi            70   63       -8       -1
   *     Priyanka          91   65       -6      +20
   *
   * The console column cannot be read downward at all. CLAUDE.md records this
   * defect being found on the public board and fixed (#557); the fix went into
   * `rankedScore`, which the console board does not use.
   *
   * SO THE RULE MOVES TO THE ROW. `rankedScore` no longer subtracts, every
   * reader prints what it is given, and a screen written later is right
   * without knowing the rule exists — the shape CLAUDE.md asks for and the
   * same one `standingRows` already uses to return `[]` for a manual format.
   *
   * `state.strokeUnitLabel` is the string the public board already passes as
   * its caption, so this is one step from the board's own words rather than a
   * second opinion about the basis.
   */
  // With nobody first the table keeps its order and gives no places: its leader's "1" said he had won.
  const nobody = !!state.nobodyIsFirst;
  const byRounds = state.beforeTheFinal || nobody ? placesHeld(state.beforeTheFinal ?? state) : null;
  const finals = state.flightFinals;
  const inFlight = finals ? new Map([...finals.keys()].flatMap((g) => flightPlacesOf(state, g, finals).map((r) => [r.id, r.rank] as const))) : null;
  const before = (id: string) => ({
    ...(byRounds ? { rankBeforeFinal: byRounds.get(id) ?? 0 } : {}),
    ...(inFlight?.has(id) ? { flightPlace: inFlight.get(id)! } : {}),
  });
  const netBoard = unitIsNet(state.strokeUnitLabel);
  const asRanked = (r: { toPar: number; gross: number; net: number; parKnown?: boolean }) =>
    toParOnBasis(r, netBoard);

  // Off the rows themselves, whose players stand in the flights that standing is of (`flightsAsOf`), not in today's.
  const listed: { id: string; groupId?: string | null }[] = (state.boardIsStroke ? state.strokeStandings : state.overall).map((r) => r.player);
  const flightByPlayer = new Map(
    state.groups.flatMap((g, i) => listed.filter((p) => p.groupId === g.id).map((p) => [p.id, flightLabel(g.name, i)] as const)),
  );
  // A casual round keeps its players in one group so the round has somewhere
  // to hang its tee and its code. That group is plumbing, not a flight: the
  // round never shows the word anywhere else, and "Flight 1" beside every name
  // on the host's own board was tournament furniture on a game between friends.
  const casual = isMatch(state.event.shape);
  const flight = (id: string) => (casual ? undefined : flightByPlayer.get(id)) ?? "—";

  /**
   * Positions the cut line runs through, worked out once for every reader.
   *
   * The board and the exported CSV are built from these same rows, so finding
   * the tie here is what stops one of them saying "Advancing" while the other
   * says two players are level. It is the same fault this file keeps finding:
   * one rule, one reader.
   */
  /**
   * FROM THE RANKING THIS EVENT IS ACTUALLY DECIDED ON.
   *
   * This read `strokeStandings` unconditionally, which is the wrong list for
   * a match-play event: the ranking there is match points, held in
   * `state.overall`, and the stroke rows are whatever cards happen to exist —
   * usually none at all. So `tiedAtCut` was never set on a match-play board,
   * and the "Tied for the last place — play-off to decide" note that
   * LeaderboardTable and Reports already render could not fire on the format
   * where two players level on points is the ordinary case.
   */
  const lit = litAsAdvancing(state);
  const rankedForCut = state.boardIsStroke
    ? state.strokeStandings.map((s) => ({
        id: s.player.id,
        rank: s.rank,
        ranked: s.ranked,
        advancing: lit.has(s.player.id),
        groupId: s.player.groupId,
      }))
    : state.overall.map((r) => ({
        id: r.player.id,
        rank: r.rank,
        // A match-play row always holds a position — see the branch below.
        ranked: true,
        advancing: state.advancingIds.has(r.player.id),
        groupId: r.player.groupId,
      }));
  // Once the cut is made there is nothing to play off: whoever is level with the last of them was settled, or went through too.
  const tied = new Set(
    (state.cutLineIsFinal ? [] : cutLineTies(
      rankedForCut,
      state.cutLineScope,
    )).flatMap((t) => t.playerIds),
  );
  // AND A STROKE CUT'S TIE THE COMMITTEE HAS STILL TO SETTLE (2026-10-23).
  // Nobody in it is lit, so the shared-place reading above cannot see it: the
  // play-off is for players level on the SCORE, whom the board's countback may
  // have given different places. And a round robin's cut's (J31): a play-off is
  // for players level on POINTS, whom the table's tie-breaks may have placed.
  const tieBy = new Map<string, "playoff" | "draw">();
  for (const t of cutShownElsewhere(state) ? [] : state.cutTiesUndecided) {
    for (const id of t.playerIds) {
      tied.add(id);
      tieBy.set(id, t.by);
    }
  }

  // Out of the league week on the board — "not playing this week" rather than
  // "not started". Set only where somebody is out, so a tournament without
  // weekly sign-up keeps `absent` undefined on every row (see live-board.ts).
  const outHere = state.boardStage && state.outOn ? state.outOn(state.boardStage.id) : new Set<string>();
  if (state.boardIsStroke) {
    // The field, then anybody who withdrew after beginning — WD, at the foot —
    // then, on the results sheet only, who withdrew before teeing off (DNS),
    // and the disqualified last of all.
    const left = state.withdrawnStandings ?? [];
    const sheet = [
      ...state.strokeStandings,
      ...left.filter((s) => !s.disqualified),
      ...(withDidNotStart ? (state.didNotStartStandings ?? []) : []),
      ...left.filter((s) => s.disqualified),
    ];
    return sheet.map((s) => ({
      // Out, and no card THIS week (the aggregate `thru` counts earlier weeks).
      ...(outHere.size > 0
        ? { absent: outHere.has(s.player.id) && state.roundThru(s.player.id, state.boardStage!.id) === 0 }
        : {}),
      id: s.player.id,
      rank: nobody ? 0 : s.rank,
      ...before(s.player.id),
      ranked: s.ranked,
      // A stroke round's result IS the card, so holes returned is the answer.
      // A place behind a cut is on the sheet too, with the score they had at it.
      started: s.thru > 0 || !!s.cutScore,
      ...(s.cutScore ? { cutScore: s.cutScore } : {}),
      name: s.player.name,
      flight: flight(s.player.id),
      advancing: lit.has(s.player.id),
      tiedAtCut: tied.has(s.player.id),
      cutTieBy: tieBy.get(s.player.id) ?? ("" as const),
      record: "",
      diff: "",
      pts: "",
      played: 0,
      wins: 0,
      ties: 0,
      losses: 0,
      gross: s.gross,
      net: s.net,
      ...(s.noStrokeTotal ? { noStrokeTotal: true } : {}),
      toPar: asRanked(s),
      parKnown: s.parKnown,
      // What the printed figure was worked from, and what decided a tie — for
      // the board's "how was this worked out" (`figure-working.ts`).
      parThru: s.parThru,
      ...(s.tiedWith ? { tiedWith: s.tiedWith } : {}),
      ...(s.flightPlayoff ? { flightPlayoff: s.flightPlayoff } : {}),
      points: s.points,
      thru: s.thru,
      holesOwed: s.holesOwed,
      // Today's round, where there is more than one — see `roundThru`.
      ...(state.boardStage && state.playRounds.length > 1 && state.strokeRounds.some((r) => r.id === state.boardStage!.id)
        ? { roundThru: state.roundThru(s.player.id, state.boardStage.id), roundHoles: holesPlayed(state.boardStage.holes) }
        : {}),
      missedRound: s.missedRound ?? "",
      missedCut: s.missedCut ?? "",
      withdrew: !!s.withdrew,
      disqualified: !!s.disqualified,
      ...(s.didNotStart ? { didNotStart: true } : {}),
    }));
  }
  /**
   * The stroke columns of a match-play row.
   *
   * These were `gross: 0, net: 0, toPar: 0, thru: 0` for every match-play row
   * in the app, which is why a to-par board in a match-play event was a column
   * of zeros — the cards were in `MatchScorecard` and nothing joined them. They
   * now carry whatever the player actually returned, which is nothing at all
   * when the round was recorded hole-by-hole rather than as a card. A match
   * player's POSITION is still their match points: `rank` comes from the
   * chained standings above and this changes none of it.
   */
  const strokeBy = new Map(state.strokeStandings.map((s) => [s.player.id, s]));
  const places = matchPlaces(state);
  // One completed before the line keeps the numbers it was published with.
  const asPublished = boardRulesFor(state.event) === "as-published";
  const holds = (r: RankedPlayer) => places.has(r.player.id);
  const listedRows = asPublished ? state.overall : [...state.overall.filter(holds), ...state.overall.filter((r) => !holds(r))];
  return listedRows.map((r) => {
    const s = strokeBy.get(r.player.id);
    return {
      id: r.player.id,
      rank: nobody ? 0 : asPublished ? r.rank : (places.get(r.player.id) ?? 0),
      ...before(r.player.id),
      // A match-play row is ranked on points, and it always has been. The
      // stroke columns beside it may be blank or short without costing anybody
      // their place in the standings.
      ranked: true,
      /**
       * MATCHES played, not holes on a card.
       *
       * `ranked` is unconditionally true here, so it cannot distinguish a
       * player 3-0-0 from one who has not teed off — and `thru` is zero for
       * both, because a match-play result lives on the match. Reading `thru`
       * as "has started" told the flight leader they had no position. Or a place
       * kept on points brought forward (`matchPlaces`).
       */
      started: holds(r),
      name: r.player.name,
      flight: flight(r.player.id),
      advancing: state.advancingIds.has(r.player.id),
      // Same flag the stroke rows carry, now that it is computed from the
      // ranking a match-play event is decided on.
      tiedAtCut: tied.has(r.player.id),
      // A round robin's cut waiting on a tie says how it will be settled (J31);
      // a knockout's line has no rule of its own yet (J30), so it says nothing.
      cutTieBy: tieBy.get(r.player.id) ?? ("" as const),
      record: fmtRecord(r.stats),
      diff: fmtDiff(r.stats),
      pts: fmtPts(r.stats.totalPoints),
      played: r.stats.played,
      wins: r.stats.wins,
      ties: r.stats.ties,
      losses: r.stats.losses,
      gross: s?.gross ?? 0,
      net: s?.net ?? 0,
      toPar: s ? asRanked(s) : 0,
      // A match-play row with no stroke card has no par either, so the to-par
      // column reads "—" rather than the zero it used to print.
      parKnown: s?.parKnown ?? false,
      // Same field the stroke row carries for "how was this worked out";
      // nought with no stroke card, which `boardNetWorking` reads as nothing to explain.
      parThru: s?.parThru ?? 0,
      points: s?.points ?? 0,
      thru: s?.thru ?? 0,
      holesOwed: s?.holesOwed ?? 0,
      // Same shape as a stroke row: `thru` above is the stroke aggregate, so
      // today's share of it comes from the same place.
      ...(state.boardStage && state.playRounds.length > 1
        ? { roundThru: state.roundThru(r.player.id, state.boardStage.id), roundHoles: holesPlayed(state.boardStage.holes) }
        : {}),
      // A match row always holds a position, so it never missed a closed
      // round — set rather than absent, so both branches have one shape.
      missedRound: "",
      missedCut: "",
      withdrew: false,
      disqualified: false,
    };
  });
}

export interface Highlight {
  icon: string;
  title: string;
  text: string;
  /**
   * What this highlight is ABOUT, for callers that want one of them rather
   * than the panel.
   *
   * Only `"cut"` so far, and it exists because the boards that players and
   * spectators read draw a CUT LINE with nothing explaining it. On a match
   * board separated by a tiebreaker, the two people on either side of that
   * line have the same points — and the one who was cut, who most needs the
   * sentence, was the one person who could not see it: `computeHighlights` is
   * rendered on the organizer's console and nowhere else.
   *
   * Tagged rather than selected by title, so the words can be reworded without
   * silently unhooking the boards from them.
   */
  kind?: "cut";
}

/**
 * Data-driven "Tournament Highlights" for the live leaderboard.
 *
 * ONCE THE DRAW IS FIXED, THE CUT IS NOT A QUESTION. Every cut-line note is a
 * question about who goes through — "a play-off or your published countback
 * decides who goes through — the app has not" — and after the first knockout
 * result the draw is frozen (`event.bracketDraw`) and has answered it. The
 * seeded Summer Knockout printed that sentence to its players on 2026-09-26
 * directly above a draw with both named players already in it.
 *
 * NOR ONCE THE CUT IS MADE (H7 F9): a play-off recorded and the cut made, the
 * board of the round it was taken on still said "the app has not".
 */
export function computeHighlights(state: EventState): Highlight[] {
  const all = highlightsOf(state);
  return state.drawFrozen || state.cutLineIsFinal ? all.filter((h) => h.kind !== "cut") : all;
}

/**
 * The Leader / Winner card, for one name or a shared first place (2026-11-07).
 *
 * It read the top ROW of the board, and the top row of a tie is only first in
 * the list: once three level players beating each other in a circle share 1st,
 * "Ann won on 6 pts" named the earliest entry the champion over a board that
 * prints 1, 1, 1. A shared first names nobody — `suggestChampion` already
 * refuses a champion while `leaders.length > 1`, and the committee settles a
 * single title (a play-off, or its published method).
 */
function sharedLead(names: string[], done: boolean, figure: string): Highlight {
  if (names.length <= 1) {
    return { icon: "🏆", title: done ? "Winner" : "Leader", text: `${names[0] ?? "—"} ${done ? "won" : "leads"} ${figure}.` };
  }
  return done
    ? { icon: "🏆", title: "Level for first", text: `${listNames(names)} share first place ${figure}. Nothing separates them, so the committee decides the title.` }
    : { icon: "🏆", title: "Leaders", text: `${listNames(names)} share the lead ${figure}.` };
}

function highlightsOf(state: EventState): Highlight[] {
  const out: Highlight[] = [];
  const fmt = (n: number) => (Math.round(n * 100) / 100).toString();
  // Where a final decides the event, the card is the final's: how it was won, or that nobody is first until it is.
  const title = titleMatch(state);
  const final: Highlight | null = title ? { icon: "🏆", title: title.is === "halved" ? "Level for first" : title.is === "won" ? "Winner" : "The final", text: finalNote(title) } : null;

  if (state.boardIsStroke) {
    // Only players who hold a position. A leader is the top of a ranking, and a
    // card that stopped short is not in one.
    const onShow = state.strokeStandings.filter((s) => s.ranked && !s.cutScore);
    if (!onShow.length && !state.cutOn) return out;
    const lead = onShow[0];
    if (final) out.push(final);
    else if (lead && state.tableIs !== "so-far") {
    const stableford = boardIsStableford(state);
    // A COMPLETED tournament has a winner, not a leader (2026-10-09, grid
    // cell T59): "leads at -2" over a board headed Final.
    const done = state.event.status === "completed";
    const verb = done ? "won" : "leads";
    const leaderTitle = done ? "Winner" : "Leader";
    // Everybody on the leader's place: more than one is a shared lead, and a
    // completed board with a shared first names no winner (`sharedLead`).
    const level = onShow.filter((s) => s.rank === lead.rank).map((s) => s.player.name);
    if (stableford) {
      /**
       * The points AND the holes they came off, because one without the other
       * is not a claim about a lead.
       *
       * "Greta Lindqvist leads on 135 Stableford pts" was printed over a board
       * on which three players had more than 135 — true about Greta, false
       * about the word "leads", and the first sentence a committee reads. The
       * ranking was honest and the sentence quoted a different number from the
       * one it ranked on; `chargedHoles` has since made the two agree, and
       * naming the holes keeps the sentence legible while a round is in flight,
       * when they still legitimately differ.
       */
      const thru = lead.thru > 0 ? ` from ${lead.thru} holes` : "";
      out.push(
        level.length > 1
          ? sharedLead(level, done, `on ${lead.points} Stableford pts${thru}`)
          : { icon: "🏆", title: leaderTitle, text: `${lead.player.name} ${verb} on ${lead.points} Stableford pts${thru}.` },
      );
    } else {
      /**
       * On the board's own basis, and GROSS only where there is no par.
       *
       * `toParShown` is net to-par on a net board — the figure the board and
       * `/live` print — so this sentence no longer announces "leads at +10"
       * over a board reading −18. It reads `toParShown`, never `toPar`, which
       * is `gross - parThru` and was the gross wearing a plus sign on a net
       * medal.
       *
       * `parKnown` still falls back to the gross total, because a round with no
       * course card behind it has no par to be under — the board beside it was
       * taught to print "—" for exactly that. See `parKnown` and `toParShown`.
       */
      const par = !lead.parKnown
        ? `${lead.gross}`
        : lead.toParShown === 0
          ? "level par"
          : lead.toParShown > 0
            ? `+${lead.toParShown}`
            : `${lead.toParShown}`;
      /**
       * And the TOTAL in brackets on the same basis. It always said "(net …)",
       * so a 36-hole GROSS championship read "leads at −3 (net 125)" over a
       * board of gross totals — a figure the competition is not played on
       * (walked on the seeded championship, 2026-09-28). Net board → the net
       * total; gross board → the gross one, and nothing where the gross is
       * already the headline figure because there is no par.
       */
      const netBoard = unitIsNet(state.strokeUnitLabel);
      const total = netBoard ? ` (net ${lead.net})` : lead.parKnown ? ` (${lead.gross})` : "";
      out.push(
        level.length > 1
          ? sharedLead(level, done, `at ${par}${total}`)
          : { icon: "🏆", title: leaderTitle, text: `${lead.player.name} ${verb} at ${par}${total}.` },
      );
    }
    }
    /**
     * THE CUT, OFF THE TABLE IT IS TAKEN ON (13 Dec 2026). With a medal between two Stableford rounds and the cut on the
     * medal, this read "holds the final qualifying spot at 30 pts" off the points table, over a line drawn on net 71. The
     * round is named where the board is showing another table.
     */
    const elsewhere = cutShownElsewhere(state);
    const line = elsewhere?.table ?? state;
    const after = elsewhere ? `Cut after ${roundWithItsWay(state.stages, elsewhere.round)}: ` : "";
    const scored = line.strokeStandings.filter((s) => s.ranked && !s.cutScore);
    if (!scored.length) return out;
    const stableford = line.strokeRankingBasis === "stableford";
    // Only while it is a watch — see the match-play branch below, and
    // `qualifyingSettled` for why the two ways of being settled differ.
    const advancing = scored.filter((s) => state.advancingIds.has(s.player.id));
    // AND ONLY ONCE THERE IS A LINE (2026-10-09): while everybody with a score
    // is inside the places, the last of them is not on a cut line — two cards
    // into a 120-player field cut to 40 named the 2nd as holding "the final
    // qualifying spot". Somebody has to be outside it for there to be one.
    const lineDrawn = scored.length > advancing.length;
    /**
     * A STROKE CUT'S TIE THE COMMITTEE HAS STILL TO SETTLE (2026-10-23) is the
     * whole story at the line: nobody "holds the final spot", and nobody level
     * on the score is "outside" by any number of shots — they are in a play-off
     * or a draw. Read by players and the public board too (`cutLineNote`), so it
     * is said to everybody: what decides it, and that nobody in it is out.
     */
    const undecided = state.cutTiesUndecided;
    if (undecided.length > 0) {
      const nameOf = (id: string) => scored.find((s) => s.player.id === id)?.player.name ?? "—";
      const t = undecided[0];
      const names = t.playerIds.map(nameOf);
      const list = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
      out.push({
        icon: "⚖️",
        title: "Tied for the last place",
        kind: "cut" as const,
        text: `${after}${list} are level for ${t.places === 1 ? "the last place" : `the last ${t.places} places`}${
          undecided.length > 1 ? `, and ${undecided.length - 1} more flight(s) are tied too` : ""
        }. ${t.by === "playoff" ? "A play-off decides who goes through" : "They are level on countback too, so the committee draws lots"}, and it has not been recorded yet — nobody in the tie has missed the cut.`,
      });
      return out;
    }
    const lastIn = state.qualifyingSettled || state.cutLineIsFinal || !lineDrawn ? undefined : advancing[advancing.length - 1];
    /**
     * ON THE BOARD'S OWN BASIS, like the Leader line above (2026-09-28). This
     * always quoted the net, so a GROSS championship read "holds the final
     * qualifying spot at net 68" over a board ranked on gross 72 — found by the
     * championship e2e spec, 2026-10-04. The bubble below measured on net too.
     */
    const netScored = unitIsNet(line.strokeUnitLabel);
    const lineScore = (s: (typeof scored)[number]) => (stableford ? s.points : netScored ? s.net : s.gross);
    const lineWords = (v: number) => (stableford ? `${v} pts` : netScored ? `net ${v}` : `${v}`);
    if (lastIn) {
      /**
       * A LINE MANY PLAYERS SHARE IS NAMED AS THE LINE (2026-10-09). Top N AND
       * TIES puts everybody level on the last score through, so naming one of
       * them — "Quilla Coldwell holds the final qualifying spot at 88", over
       * twelve players on 88 in a 120-player field — read as if she alone
       * stood on the bubble.
       */
      const onLine = advancing.filter((s) => lineScore(s) === lineScore(lastIn)).length;
      out.push({
        icon: "🎯",
        title: "Qualification watch",
        text:
          onLine > 1
            ? `${after}The cut is at ${lineWords(lineScore(lastIn))} — ${onLine} players are level on it, and the ties go through.`
            : `${after}${lastIn.player.name} holds the final qualifying spot at ${lineWords(lineScore(lastIn))}.`,
      });
    }
    // Measured against the line that applies: each flight's own bubble under a
    // per-flight cut, the whole field under an overall one. Comparing a flight
    // qualifier against the overall list reported them "outside" by a negative
    // number of shots even while they were safe in their flight. Stableford
    // ranks by points (higher better); every other basis by net (lower better).
    const bubble = qualificationBubble(
      scored.map((s) => ({
        id: s.player.id,
        score: stableford ? s.points : netScored ? s.net : s.gross,
        groupId: s.player.groupId,
        advancing: state.advancingIds.has(s.player.id),
      })),
      state.cutLineScope,
      stableford,
    );
    /**
     * A gap of nothing is not a gap. It is a tie for the last place.
     *
     * This said "X is 0 points outside qualification", which is not a sentence
     * about anything — the player is not outside by a margin, they are level
     * with the player who got in and were separated by seed order. The
     * organizer has a decision to make and the card that told them about it
     * was reporting a distance of zero.
     */
    const tiedAtLine = cutLineTies(
      scored.map((s) => ({
        id: s.player.id,
        rank: s.rank,
        ranked: s.ranked,
        advancing: state.advancingIds.has(s.player.id),
        groupId: s.player.groupId,
      })),
      state.cutLineScope,
    );
    if (tiedAtLine.length > 0) {
      const nameOf = (id: string) => scored.find((s) => s.player.id === id)?.player.name ?? "—";
      const names = tiedAtLine[0].playerIds.map(nameOf);
      out.push({
        icon: "⚖️",
        title: "Tied for the last place",
        kind: "cut" as const,
        // A shared PLACE, said as golf says it — "tied for 2nd". It read "are
        // level on 2", which is a place printed as if it were a score.
        text: `${after}${names.join(" and ")} are tied for ${placeOrdinal(tiedAtLine[0].rank)}${
          tiedAtLine.length > 1 ? `, and ${tiedAtLine.length - 1} more flight(s) are tied too` : ""
        }. A play-off or your published countback decides who goes through — the app has not.`,
      });
    } else if (bubble) {
      const outName = scored.find((s) => s.player.id === bubble.firstOut.id)!.player.name;
      const inName = scored.find((s) => s.player.id === bubble.lastIn.id)?.player.name ?? "the last qualifier";
      const unit = stableford ? "points" : "shots";
      /**
       * THE SAME THREE SHAPES THE MATCH BRANCH USES.
       *
       * `tiedAtLine` above catches a SHARED place. It does not catch the other
       * way of being level: two players on the same score, separated by the
       * countback the club published. That fell through to here and printed
       * "0 shots outside qualification" — the exact sentence the note above
       * `tiedAtLine` calls "not a sentence about anything".
       *
       * I fixed this on the match branch and left the mirror hole here, which
       * is precisely the fault `standingRows`' shape guard was written for.
       * The decision is shared now; the words stay per-format, because a
       * stroke board is separated by a countback and a match board by the
       * tiebreaker chain.
       */
      out.push(
        cutLineShape(bubble.gap, false) === "level-on-score"
          ? {
              icon: "⚖️",
              title: "Level at the cut",
        kind: "cut" as const,
              text: `${after}${outName} is level with ${inName} on ${bubble.firstOut.score} ${unit}. Your countback put ${inName} through.`,
            }
          : {
              icon: "🚨",
              title: "Bubble watch",
        kind: "cut" as const,
              // "1 shots" was the board's grammar, and the first player out is
              // rarely alone — everybody on that score is the same distance away.
              text: (() => {
                const level = scored.filter(
                  (s) => !state.advancingIds.has(s.player.id) && lineScore(s) === bubble.firstOut.score,
                ).length;
                const who = level > 1 ? `${outName} and ${level - 1} ${level - 1 === 1 ? "other" : "others"} are` : `${outName} is`;
                const u = bubble.gap === 1 ? unit.replace(/s$/, "") : unit;
                return `${after}${who} ${bubble.gap} ${u} outside qualification.`;
              })(),
            },
      );
    }
    return out;
  }

  const leader = state.overall[0];
  if (final) out.push(final);
  else if (leader && leader.stats.played > 0) {
    // A completed tournament has a winner — the stroke branch's rule (T59).
    const done = state.event.status === "completed";
    // A SHARED FIRST PLACE NAMES NOBODY (2026-11-07): the top row of a tie is
    // only first in the list. `sharedLead` says so, as `suggestChampion` does.
    const level = state.overall.filter((r) => r.rank === leader.rank).map((r) => r.player.name);
    out.push(sharedLead(level, done, `on ${fmt(leader.stats.totalPoints)} pts`));
  }

  // Longest current win streak across the field.
  // Each match counted as the table counted it (`decidedOutcome`): a forfeit
  // is a win, the all-square countback decides a halve, and a match not over —
  // a result held in dispute among them, which `onBoard` blanks to no holes —
  // neither extends a streak nor breaks one. `resolveMatch([]).complete` read
  // a held result as a halve and ended the streak of the player who won it.
  const tiebreak = {
    sequence: parseMatchTiebreakers(state.event.matchTiebreakers),
    strokeIndex: state.countbackCardFor,
  };
  let best = { name: "", n: 0 };
  for (const rp of state.overall) {
    const ms = state.domainMatches
      .filter((m) => m.playerAId === rp.player.id || m.playerBId === rp.player.id)
      .sort((a, b) => a.round - b.round);
    let streak = 0;
    for (const m of ms) {
      const outcome = decidedOutcome(m, tiebreak);
      if (outcome === null) continue;
      const isA = m.playerAId === rp.player.id;
      const won = (outcome === "A" && isA) || (outcome === "B" && !isA);
      streak = won ? streak + 1 : 0;
    }
    if (streak > best.n) best = { name: rp.player.name, n: streak };
  }
  if (best.n >= 2) {
    out.push({ icon: "🔥", title: "Hot streak", text: `${best.name} has won ${best.n} matches in a row.` });
  }

  // Qualification bubble — a WATCH, so only while there is something to
  // watch. Once the knockout is under way nobody is on a bubble: the
  // qualifiers are in the draw and half of them are out of it again.
  const advancing = state.overall.filter((rp) => state.advancingIds.has(rp.player.id));
  const lastIn = state.qualifyingSettled || state.cutLineIsFinal ? undefined : advancing[advancing.length - 1];
  if (lastIn) {
    out.push({ icon: "🎯", title: "Qualification watch", text: `${lastIn.player.name} holds the final qualifying spot on ${fmt(lastIn.stats.totalPoints)} pts.` });
  }
  // Against the applicable line: the player's own flight under a per-flight
  // cut, the whole field under an overall one. The overall comparison put a
  // safe flight qualifier "behind" a stronger player in a deeper flight and
  // reported a negative points gap — telling someone who was through that they
  // were outside.
  const bubble = qualificationBubble(
    state.overall.map((rp) => ({
      id: rp.player.id,
      score: rp.stats.totalPoints,
      groupId: rp.player.groupId,
      advancing: state.advancingIds.has(rp.player.id),
    })),
    state.cutLineScope,
    true,
  );
  if (bubble) {
    const outName = state.overall.find((rp) => rp.player.id === bubble.firstOut.id)!.player.name;
    /**
     * The player "Qualification watch" just named, not `bubble.lastIn`.
     *
     * `qualificationBubble` picks the advancing player with the worst SCORE,
     * and when two of them are level on it — which is the whole case this
     * branch exists for — it keeps whichever it happened to see first. The
     * card directly above uses rank order and named the other one, so the two
     * sentences contradicted each other about who holds the final spot while
     * both were describing the same tie.
     */
    const inName = lastIn?.player.name ?? "the last qualifier";
    /**
     * A GAP OF NOTHING IS NOT A GAP.
     *
     * "Grace Okafor is 0 pts outside qualification" was on the demo board, and
     * it is not a sentence about anything: she is not outside by a margin, she
     * is LEVEL with the player who got in, and a tiebreaker decided between
     * them. The stroke branch has said so since the day somebody noticed —
     * this one still printed the zero, because that fix sits inside
     * `if (state.isStroke)` and match play never reached it.
     *
     * Two shapes, and the difference matters to an organizer:
     *
     *   - the ranking SHARED a place, so nothing separated them at all and the
     *     committee has a decision to make. `tiedAtCut` says so, and the
     *     leaderboard and Reports already carry it.
     *   - the ranking separated them, but on points they are level — the
     *     tiebreakers this club configured did the work. Nothing to decide,
     *     but "0 pts outside" tells them none of it.
     */
    /**
     * Computed here from the same reader `standingRows` uses, rather than
     * threaded in: both answer "does the cut line run through a shared place",
     * and two implementations of that is how a board and an insight card come
     * to disagree about one tournament.
     */
    const sharedAtLine = new Set(
      cutLineTies(
        state.overall.map((rp) => ({
          id: rp.player.id,
          rank: rp.rank,
          ranked: true,
          advancing: state.advancingIds.has(rp.player.id),
          groupId: rp.player.groupId,
        })),
        state.cutLineScope,
      ).flatMap((t) => t.playerIds),
    );
    const sharedPlace = sharedAtLine.has(bubble.firstOut.id) && sharedAtLine.has(bubble.lastIn.id);
    // Through the shared decision, so this branch and the stroke one cannot
    // come to disagree about what "level at the cut" means. The words stay
    // here: a match board is separated by the tiebreaker chain, a stroke board
    // by a countback.
    const shape = cutLineShape(bubble.gap, sharedPlace);
    out.push(
      shape === "shared-place"
        ? {
            icon: "⚖️",
            title: "Tied for the last place",
        kind: "cut" as const,
            text: `${outName} and ${inName} are level on ${fmt(bubble.firstOut.score)} pts and nothing separates them. A play-off or your published countback decides who goes through — the app has not.`,
          }
        : shape === "level-on-score"
          ? {
              icon: "⚖️",
              title: "Level on points at the cut",
        kind: "cut" as const,
              text: `${outName} is level with ${inName} on ${fmt(bubble.firstOut.score)} pts. Your tiebreakers put ${inName} through.`,
            }
          : { icon: "🚨", title: "Bubble watch", kind: "cut" as const, text: `${outName} is ${fmt(bubble.gap)} pts outside qualification.` },
    );
  }

  return out;
}

/**
 * The one sentence that explains the CUT LINE, for the boards that draw one.
 *
 * `PlayerLeaderboard` draws a cut line and said nothing about it, and it is the
 * board on the player's own Board tab AND the public share link — both of the
 * screens a player or a spectator reads a standing from. The explanation
 * existed only inside `computeHighlights`, which is rendered on the
 * organizer's console and nowhere else.
 *
 * On Demo Cup that means four players level on 10.5 points with the line
 * through the middle of them: the console says "Grace Okafor is level with Tom
 * Halloran on 10.5 pts. Your tiebreakers put Tom Halloran through", and Grace,
 * looking at her own board, was shown a line and no reason.
 *
 * Derived from `computeHighlights` rather than reimplemented, so the two can
 * never come to disagree about who is on the bubble — the failure this
 * codebase keeps finding, and the reason `cutLineShape` is shared in the first
 * place.
 */
export function cutLineNote(state: EventState): string | null {
  const cut = computeHighlights(state).find((h) => h.kind === "cut");
  return cut ? cut.text : null;
}

export function expectedRrTotal(state: EventState): number {
  return state.groups.reduce((acc, g) => {
    const n = state.confirmed.filter((p) => p.groupId === g.id).length;
    return acc + roundRobinMatchCount(n);
  }, 0);
}

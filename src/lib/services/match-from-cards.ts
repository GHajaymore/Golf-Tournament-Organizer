/**
 * A MATCH'S RESULT, WORKED OUT FROM ITS CARDS — one place, whoever sent them.
 *
 * These lived inside `src/app/actions/tournament.ts`, unexported, because a
 * `"use server"` export is a public endpoint and they take a match row on
 * trust. They moved here on 2026-10-19, unchanged, so the round-code card
 * (`savePlayMatchCard` in `actions/play.ts`) can store a match kept on stroke
 * cards through the SAME arithmetic as the console — a second copy is how two
 * writers of one result come to disagree. This module is not `"use server"`,
 * so nothing here is callable from a browser; every caller checks who is
 * asking before it gets here.
 */
import type { Match as MatchRow, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { COURSE_REF, cardForMatch, courseForMatch, matchPlayCard } from "@/lib/services/course-resolution";
import { playedOnBy } from "@/lib/services/courses";
import { courseIdPlayed, roundCourseHandicaps, flightTeeByPlayer, confirmedField, FIELD_PLAYER, TEE_CARD } from "@/lib/services/handicaps";
import { roundHandicapRows, type RoundHandicapRows } from "@/lib/services/round-handicap";
import { playersInMatch, roundHandicapExactOf, roundParStrokesOf } from "@/lib/domain/round-handicap";
import { matchPricing, playingHandicapInRound } from "@/lib/round-allowance";
import { effectiveCountBest } from "@/lib/services/teams";
import { matchSideBalls } from "@/lib/services/match-side-balls";
import { hasLeftTheField } from "@/lib/domain/left-the-field";
import { holesPlayed } from "@/lib/domain/handicap";
import { matchHolesOffTheLow } from "@/lib/domain/team";
import { deriveNetHoles, type HoleResult } from "@/lib/domain";
import { matchIsOver, storedMatchIsOver } from "@/lib/domain/match";
import { asDrawn, drawnAsSeen, sidesOf, STAMPED } from "@/lib/domain/drawn-as-seen";
import { disputeEnded } from "@/lib/domain/course-put-right";
import { readResultOnly, workedFromCardsColumn } from "@/lib/domain/result-only";
import { isNetBasis } from "@/lib/domain/match-entry";
import { needsStrokeIndex } from "@/lib/domain/card-trust";
import { parseHoleArray } from "@/lib/courses";
import { keepsConcession, needsItsWholeSide } from "@/lib/domain/cup-lineup";
import { ROW_HELD, keptUnder } from "@/lib/domain/entry-under";
import { asRead, standsKey } from "@/lib/domain/match-started-from";
import { keptOnceWorked } from "@/lib/services/match-started-from";
import { matchStartsFor } from "@/lib/services/match-start";
import { concessionTerms, overTheConcession, recordConcession } from "@/lib/services/concession-kept";
import { NOBODYS_PRESS, type WhosePress } from "@/lib/domain/concession-stands";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { MATCH_KEPT_COMPLETED, matchKeptClosed } from "@/lib/domain/course-after-scores-words";
import { leagueOf } from "@/lib/domain/league-of";
import { roundOrWeekLabel } from "@/lib/domain/round-label";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { IN_ORDER, matchInOrder, overThePresses, stampsOfTheClub, stillInOrder } from "@/lib/services/save-order";
import type { MatchOfTheSheet } from "@/lib/domain/match-start";
import { KNOCKOUT_STAGE_TYPES } from "@/lib/stage-types";

/**
 * What takes a concession off: `{ forfeitedBy: "" }`, and nothing in a cup,
 * where it is the organizer's and outlives whatever the players save. Spread
 * into the write of a typed RESULT (`applyMatchResult`, `savePlayMatchResult`,
 * a file of results), which ends a concession; a hole or a stroke card asks `overTheConcession`,
 * which keeps it beneath a card the committee has won. Who did not turn up goes with it (`Match.absentSide`, a league's
 * reason for the result it had): the pair turned up after all, and the match has a result of its own.
 */
export async function clearsConcession(matchId: string): Promise<{ forfeitedBy?: string; absentSide?: string }> {
  const m = await prisma.match.findUnique({ where: { id: matchId }, select: { stage: { select: { type: true } } } });
  return keepsConcession(m?.stage?.type ?? "") ? {} : { forfeitedBy: "", absentSide: "" };
}

/** The cards are in and no result can be worked from them: no course card, or one with no stroke index. Words for a person. */
class NoResultFromTheseCards extends Error {}

/** WHERE A MATCH WAS PLAYED, as its row says it. Empty follows the round. */
export interface PlayedAt {
  courseId: string | null;
  teeId: string | null;
  nine: string;
  /** The app wrote the course there once it was played (`Match.courseKept`): its strokes are the round's frozen ones. */
  courseKept: boolean;
}
const PLAYED_AT = { courseId: true, teeId: true, nine: true, courseKept: true } as const;
/** A match's own venue, read off its row: the one copy, so no reader of it leaves a field behind. */
const playedAt = ({ courseId, teeId, nine, courseKept }: PlayedAt): PlayedAt => ({ courseId, teeId, nine, courseKept });

/**
 * A ROUND AS IT WOULD BE, for a course being chosen before anything is written (`domain/course-put-right.ts`): the course, which
 * may not be on the tournament yet, and what each player would play off there. Left out, everything is read as it is stored.
 */
interface RoundAsIf {
  courseId: string;
  rows: RoundHandicapRows;
}
/** The courses a match's cards and tees are read from: the tournament's own, and one being chosen. */
const playedOnIts = (eventId: string, as?: RoundAsIf): Prisma.CourseWhereInput => (as ? { OR: [playedOnBy(eventId), { id: as.courseId }] } : playedOnBy(eventId));

/**
 * A FILE OF CARDS CHANGES A MATCH ONLY WHERE IT SCORES ONE (QA's gate on #1777, 13 Dec 2026). With a blank row, or one
 * side's card and not the other's, no hole has a winner, and the match was stored blank: a Final result, the tapped holes,
 * the sign-off and a concession went with nobody told. `onlyIfScored`, which only the importer gives: where the cards
 * decide no hole, the match row is not touched, and the answer is false. Every other save is as it was.
 */
type WorkedOver = {
  onlyIfScored?: boolean;
  /** The match the save was let write over, as `ruleOnTheCard` read it. */
  over?: string;
};
/** Who saved the card a result is worked from, and whose concession their page had drawn (`WhosePress`): nobody's, where a course was put right. */
export type CardSavedBy = { name: string; playerId: string } & WhosePress;
const judgedBy = (opts: WorkedOver): Set<string> | null => (opts.onlyIfScored ? null : new Set(opts.over === undefined ? [] : [opts.over]));

/** The words a net match is refused with on a card that has pars and no stroke index. */
const NO_INDEX_NET_WORDS =
  "This round is scored Net, and this course card has no stroke index. Add the stroke index from the club's scorecard before entering scores.";

/**
 * A MATCH'S HOLE RESULTS, DERIVED FROM ITS TWO PLAYERS' CARDS — net of their
 * handicaps where the round is.
 *
 * This was the second half of `saveMatchScorecard`, and the only code that
 * could turn a card into a match result. A file of cards imported into a
 * match-play round therefore could not: it wrote `Scorecard` rows — the table
 * a stroke round files in — which no match reads, and the night's matches
 * stayed unplayed under a message saying the cards were in (sweep 1, b14,
 * 2026-10-10). The import files its cards on the fixture and calls this, so
 * a typed card and an imported one are the same result by construction.
 *
 * Not exported: a `"use server"` export is a public endpoint, and this takes
 * a match row on trust.
 */
export async function deriveMatchFromItsCards(
  eventId: string,
  match: MatchRow,
  enteredBy: CardSavedBy,
  opts: WorkedOver = {},
): Promise<boolean> {
  let stored = false;
  const judged = judgedBy(opts);
  await untilTheCardsStandStill(() => singlesCardsAndVenue(match.id), async () => {
    const at = (await prisma.match.findUnique({ where: { id: match.id }, select: PLAYED_AT })) ?? match;
    const holes = await singlesHolesAt(eventId, match, at);
    if (leavesTheMatchAlone(opts, stored, holes)) return;
    if (await storeFromCards(eventId, match, holes, enteredBy, judged)) stored = true;
  });
  return stored;
}

/** A match's own venue and its round's, which the course of a round already scored can be chosen for meanwhile. */
const ITS_VENUE = { ...PLAYED_AT, stage: { select: { courseId: true, teeId: true } } } as const;

/** What a singles result is worked from: both cards, and where it was played, which a correction can move meanwhile. */
async function singlesCardsAndVenue(matchId: string): Promise<string> {
  const [cards, at] = await Promise.all([
    prisma.matchScorecard.findMany({ where: { matchId }, orderBy: { slot: "asc" }, select: { slot: true, strokes: true } }),
    prisma.match.findUnique({ where: { id: matchId }, select: ITS_VENUE }),
  ]);
  return JSON.stringify([cards, at]);
}

/**
 * THE ONE WRITE OF A RESULT WORKED FROM ITS CARDS: the holes, who saved the card, and nothing signed for another scoreline.
 *
 * A concession stands unless the committee's own card is won, and is kept beneath that one (`overTheConcession`): one stroke waiting
 * on a phone undid it, and the match read Live again. One recorded while this was worked is read again, never written over.
 *
 * Nor is anything entered, put back, signed off or disputed while these cards were worked (`judged`, `keptOnceWorked`): it
 * stands, and the answer is false. An entry these cards went over stays kept under them. The write lands only on the row that
 * was read, what it keeps included, and the question is asked again on every try.
 *
 * AND ONLY ON THE PAIR WHOSE CARDS THEY WERE (n13, 23 Dec 2026). Drawn again meanwhile, those cards went with the old pair,
 * so there is nothing to store on the new one, and nothing to say: whoever saved the card has had their own answer. So the
 * answer is true: no result stands over these cards for him to be told of.
 */
async function storeFromCards(
  eventId: string,
  match: Omit<MatchOfTheSheet, "holes"> & { id: string },
  holes: HoleResult[],
  enteredBy: CardSavedBy,
  /** The matches this save may write over, by `standsKey`; null for a file of cards, which replaces what is there. */
  judged: Set<string> | null,
): Promise<boolean> {
  const terms = await concessionTerms(match.id);
  const { startHole } = (await matchStartsFor(eventId))({ ...match, holes: "" }, holes);
  const seen = sidesOf({ teamAId: match.teamAId ?? "", teamBId: match.teamBId ?? "", playerAId: match.playerAId ?? "", playerBId: match.playerBId ?? "" });
  const worked = workedFromCards(holes, enteredBy);
  const sides = { id: match.id, teamAId: match.teamAId ?? "", teamBId: match.teamBId ?? "" };
  for (let i = 0; i < 8; i += 1) {
    const row = await prisma.match.findFirst({
      where: { id: match.id, eventId },
      select: { ...ROW_HELD, scoredAt: true, teamAId: true, teamBId: true, playerAId: true, playerBId: true, ...IN_ORDER },
    });
    if (!row) break;
    if (!drawnAsSeen({ now: sidesOf(row), seen, slotted: true, drawnAgain: false })) return true;
    // A file of cards replaces what is there and keeps none of it: it names no match, and nobody is there to take a score off.
    const under = judged ? await keptOnceWorked(sides, row, judged, worked.holes, holes.length) : "";
    if (under === null) return false;
    const wrote = { ...worked, ...overTheConcession(terms, { row, holes, startHole, entryUnder: under, by: enteredBy.by, drew: enteredBy.drew }) };
    const { count } = await prisma.match.updateMany({
      where: { id: match.id, eventId, ...asDrawn(seen, row), ...asRead(row), ...stillInOrder(row) },
      data: { ...wrote, ...stampsOfTheClub(matchInOrder(row, holes.length), holes, "worked"), ...STAMPED },
    });
    if (count > 0) {
      await recordConcession(eventId, { ...row, id: match.id, stageId: match.stageId }, wrote, enteredBy.name);
      // Its own result: a card that landed meanwhile is worked over it.
      judged?.add(standsKey(worked));
      return true;
    }
  }
  throw new Error("This match is being changed by somebody else. Try again in a moment.");
}

/** The columns a result worked from cards is made of, but for the concession and the day it was scored (`overTheConcession`). */
function workedFromCards(holes: HoleResult[], enteredBy: { name: string; playerId: string }) {
  return {
    holes: JSON.stringify(holes),
    // Holes these cards made say so, finished or not, or the next stroke could take them for something somebody entered.
    resultOnly: isBlank(holes) ? "" : workedFromCardsColumn(holes),
    scoreStatus: "pending",
    confirmedById: null,
    confirmedBy: "",
    // Who wrote it, and no signature carried over from a different scoreline.
    enteredBy: enteredBy.name,
    enteredById: enteredBy.playerId,
    attestedBy: "[]",
  } satisfies Prisma.MatchUncheckedUpdateManyInput;
}

function leavesTheMatchAlone(opts: WorkedOver, stored: boolean, holes: readonly HoleResult[]): boolean {
  return opts.onlyIfScored === true && !stored && isBlank(holes);
}

/**
 * THE RESULT IS WORKED FROM THE CARDS AS THEY STAND WHEN IT IS STORED (N-F1b, 12 Dec 2026).
 *
 * Both sides save the 18th in the same second. Each save stores its own card, reads both and stores the result; the one
 * that read before the other's card landed could store last, and the match stayed decided without a score that was in.
 * So the cards are read again AFTER the result is stored, and where one has moved the result is worked again. A stale
 * result is always followed by its own second look, which then finds the newer card, whoever stored last. No lock: a
 * lock on the event would hold up every card save in the round. The limit only stops a card that never stands still,
 * and the save that moved it last does this look of its own.
 */
export async function untilTheCardsStandStill(cards: () => Promise<string>, derive: () => Promise<void>): Promise<void> {
  let before = await cards();
  for (let i = 0; i < 5; i += 1) {
    await derive();
    const now = await cards();
    if (now === before) return;
    before = now;
  }
}

/** Who won each hole of a singles match, from its two saved cards, were it played at `at`. Reads only; throws in words where it cannot be worked. */
async function singlesHolesAt(eventId: string, row: MatchRow, at: PlayedAt, as?: RoundAsIf): Promise<HoleResult[]> {
  const match = { ...row, ...playedAt(at) };
  const matchId = match.id;
  const [cardA, cardB, playerA, playerB, event, stage] = await Promise.all([
    prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId, slot: "A" } } }),
    prisma.matchScorecard.findUnique({ where: { matchId_slot: { matchId, slot: "B" } } }),
    prisma.player.findUnique({ where: { id: match.playerAId } }),
    prisma.player.findUnique({ where: { id: match.playerBId } }),
    prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF }),
    prisma.stage.findUnique({ where: { id: match.stageId } }),
  ]);
  /**
   * The card THIS MATCH was played on: match → round → event.
   *
   * This resolved the EVENT's card and nothing else, so `Match.courseId` and
   * `Stage.courseId` were both ignored — a match played at another venue, or a
   * round moved to one, was scored against a course nobody played, and the
   * per-hole winners derived from it were STORED. Meanwhile `/live` read the
   * same match through `courseForMatch` and showed the right answer, so the
   * board and the record disagreed with no way to tell which was which.
   *
   * `resolveCourse` also never fails: it falls back to a demo preset. That is
   * right for a screen, which would otherwise crash, and wrong here, because a
   * fabricated par and stroke index decided who won each hole and the result
   * was written down. `courseForMatch` returns null when there is genuinely no
   * card, and the net path below refuses rather than inventing one.
   */
  const [matchVenue, stageVenue] = await Promise.all([
    match.courseId ? prisma.course.findUnique({ where: { id: match.courseId } }) : null,
    stage?.courseId ? prisma.course.findUnique({ where: { id: stage.courseId } }) : null,
  ]);
  // The event ROW, never its fields copied out: the copy left `courses` behind, so a tournament whose one course is in its
  // list and not chosen on it was refused here ("there is no course card") while every other reader played it there.
  const resolved = event ? courseForMatch(matchVenue, stageVenue, event) : null;
  // Handicap strokes only apply when the round is scored Net — a Gross round
  // uses the same card, decided scratch (lower strokes wins the hole).
  //
  // Through `isNetBasis`, which `resolveMatchEntry` already uses, so the two
  // paths into a match result cannot disagree about what the round is. The
  // hand-rolled `=== "net"` here said GROSS for a "both" round while the
  // resolver said net.
  const netMode = isNetBasis(stage?.scoringBasis ?? "");
  const strokesA = cardA ? (JSON.parse(cardA.strokes) as (number | null)[]) : [];
  const strokesB = cardB ? (JSON.parse(cardB.strokes) as (number | null)[]) : [];
  // Net match play allocates off Course Handicaps, not roster Indexes. Two
  // players on the same index but different tees are owed different strokes,
  // and deriveNetHoles works from the difference between them.
  const holeCount = holesPlayed(stage?.holes);
  const netTees = await prisma.tee.findMany({
    where: { course: playedOnIts(eventId, as) },
    include: TEE_CARD,
    orderBy: [{ position: "asc" }],
  });
  // Net match play under the `flight` policy: each side plays off their own
  // flight's tees, which this never asked for.
  const netFlightTee = await flightTeeByPlayer(eventId);
  /**
   * MATCH, THEN ROUND, THEN EVENT — and the venue scoping with it.
   *
   * This asked `roundTeeId(netTees, event?.defaultTeeId)`, which is the EVENT's
   * configured set and nothing else. Two rungs were missing above it: this
   * match's own set, which `nameMatchVenue` collects from the scorer, and this
   * round's. So the venue resolution directly above — which walks match → round
   * → event, and whose comment describes the exact damage — was reading one
   * chain while the HANDICAPS were read off another.
   *
   * It is the worse half of that pair, because the per-hole winners derived from
   * these strokes are STORED. The comment this replaces says so itself: "the
   * match result was decided by a handicap no screen was showing". That was true
   * of the tee POSITION fallback it fixed and stayed true of the venue.
   */
  //
  // What this ROUND says they play off, which is not always what the roster
  // says. This path converts its own handicaps rather than going through the
  // board's resolver, so without it a net match is the one round
  // type that ignores an override — silently, and after the organizer has been
  // shown a control that appeared to work. Read as THIS MATCH reads it (`playersInMatch`): the first card in the round froze
  // everybody at the round's course, and a match played at another is worked from the index, not from that figure.
  const netRound = as?.rows ?? (await roundHandicapRows(eventId, match.stageId));
  const priced = playersInMatch(
    [playerA, playerB]
      .filter((x): x is NonNullable<typeof x> => !!x)
      .map((p) => ({ id: p.id, handicap: p.handicap, handicapType: p.handicapType, teeId: p.teeId, gender: p.gender })),
    (id) => netRound.get(id),
    match,
    courseIdPlayed({ stage: stage ?? null, event: event ?? null }),
  );
  const netHcp = roundCourseHandicaps({
    tees: netTees,
    players: priced.players,
    // The lowest par being played is the field's, not this pair's (Rule 6.2b).
    field: await confirmedField(eventId),
    flightTeeOf: netFlightTee,
    match,
    stage,
    event,
    holes: holeCount,
  });
  // And the PLAYING handicap, as the screens show it (`matchHandicapFor`): the
  // allowance, and the strokes for tees of a higher par (Rule 6.2b). This took
  // the round's figure alone, so a player shown a stroke for the pars had her
  // win stored as a half.
  const pricing = matchPricing(stage, event);
  const netFor = (p: { id: string; handicap: number } | null) =>
    p
      ? playingHandicapInRound(pricing, priced.rowOf(p.id), {
          whole: netHcp.get(p.id) ?? p.handicap,
          exact: netHcp.exact(p.id) ?? p.handicap,
          parStrokes: netHcp.parStrokes(p.id),
        })
      : 0;
  /**
   * A net match cannot be scored without a card, and must not pretend to be.
   *
   * Handicap strokes are allocated by stroke index. With no card there is no
   * index, so every hole was decided scratch — and then stored as the NET
   * result. The organizer sees a settled match, correctly formatted, decided
   * by a rule the round is not being played under.
   *
   * Gross match play is untouched: it needs no par and no stroke index, and a
   * community league with no fixed venue is exactly the case the app supports.
   */
  if (netMode && !resolved) {
    throw new NoResultFromTheseCards(
      "This round is scored Net, and there is no course card to allocate strokes from. Set the round's course before entering scores.",
    );
  }
  // A card with pars and no stroke index (an import without one) cannot place a stroke: say so rather than score gross as net.
  if (netMode && resolved && needsStrokeIndex(resolved.strokeIndex)) {
    throw new NoResultFromTheseCards(NO_INDEX_NET_WORDS);
  }
  // The card the MATCH is actually played on: its own nine when it has one,
  // otherwise the round's, with the stroke indexes re-ranked 1..9. Passing the
  // full eighteen allocated strokes off the wrong holes AND sized the match at
  // eighteen holes, so a nine-hole match could never be closed out.
  const course = resolved ?? { name: "", pars: [], yards: [], strokeIndex: [] };
  const roundCard = cardForMatch(course, match, stage);
  return deriveNetHoles(
    strokesA,
    strokesB,
    netMode ? netFor(playerA) : 0,
    netMode ? netFor(playerB) : 0,
    roundCard.strokeIndex,
    holeCount,
  );
}

/**
 * Rebuild a team match's hole results from the two sides' cards.
 *
 * `enteredBy` is WHO SAVED THE CARD that changed the result — REQUIRED, as on
 * `deriveMatchFromItsCards` (2026-11-05, sprint 2 part B). This wrote neither
 * an author nor cleared the signatures, so a four-ball derived from its cards
 * had no `enteredById`: the end-of-round check could not tell the scorer from
 * the other side (`attestMatch` keeps the author from confirming their own
 * result), and a signature given for an earlier scoreline stood on a new one.
 */
export async function recomputeTeamMatch(
  eventId: string,
  match: { id: string; stageId: string; teamAId: string; teamBId: string },
  formatName: string,
  holeCount: number,
  enteredBy: CardSavedBy,
  opts: WorkedOver = {},
): Promise<boolean> {
  let stored = false;
  const judged = judgedBy(opts);
  await untilTheCardsStandStill(() => sideCardsAndVenue(match.id), async () => {
    /**
     * AND THE FIXTURE'S OWN VENUE, because a team match can name one.
     *
     * `nameMatchVenue` serves team matches deliberately — its player check reads
     * the TEAM columns for exactly that reason — so a four-ball that played
     * somewhere else has it on the row. The `match` argument is a narrow object
     * built by several callers and widening it would put this question to all of
     * them; one read here asks it once, on a path that already writes.
     */
    const at = await prisma.match.findUnique({ where: { id: match.id }, select: PLAYED_AT });
    const holes = await sidesHolesAt(eventId, match, at, formatName, holeCount);
    if (!holes || leavesTheMatchAlone(opts, stored, holes)) return;
    if (await storeFromCards(eventId, match, holes, enteredBy, judged)) stored = true;
  });
  return stored;
}

/** What a match between sides is worked from: every side card, and where it was played. */
async function sideCardsAndVenue(matchId: string): Promise<string> {
  const [cards, at] = await Promise.all([
    prisma.teamScorecard.findMany({ where: { matchId }, orderBy: { id: "asc" }, select: { id: true, strokes: true, pickedUp: true } }),
    prisma.match.findUnique({ where: { id: matchId }, select: ITS_VENUE }),
  ]);
  return JSON.stringify([cards, at]);
}

/** Who won each hole of a match between sides, from the saved cards, were it played at `matchVenue`. Reads only; null for no tournament. */
async function sidesHolesAt(
  eventId: string,
  match: { id: string; stageId: string; teamAId: string; teamBId: string },
  matchVenue: PlayedAt | null,
  formatName: string,
  holeCount: number,
  as?: RoundAsIf,
): Promise<HoleResult[] | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, include: COURSE_REF });
  if (!event) return null;
  // The round's own handicap settings, not just the format's defaults. This
  // used to score off `format.allowance` and an unoverridden side handicap,
  // which meant a committee that set its own allowance saw it honoured on the
  // leaderboard and ignored here — the same round settled two ways.
  //
  // `holes` and `nine` are selected for the same reason: which nine a round is
  // played over decides both the pars and where a stroke lands, and this path
  // was reading the front nine of the raw card whatever the round said.
  const stage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: {
      handicapAllowance: true,
      allowanceWeights: true,
      countBest: true,
      holes: true,
      nine: true,
      // And WHERE it was played. The three fields above were added because
      // the round's own settings decide how a side is scored; the venue is
      // one of those settings and was the one still missing, so this path
      // could not have read the right card even if it had asked for it.
      courseId: true,
      // And off WHICH SET, which is the same settings list one column along:
      // the venue decided which card was read and the tees decide what the
      // side plays off it. Reading the card from the round and the rating from
      // the tournament is two chains for one act.
      teeId: true,
      // A cup session keeps an organizer's concession through a card save.
      type: true,
      // Whether each side returned one card — see `oneCardPerSide`.
      scoreInput: true,
      scoringBasis: true,
    },
  });
  /**
   * The card this match was played on, for the same reason the net import needs it.
   *
   * This scored a team match off `resolveCourse(event)` — the tournament's
   * venue — so a side playing a round somewhere else received its strokes on
   * the holes that are hardest at HOME. The comment above already establishes
   * the principle for the allowance and the nine ("the round's own handicap
   * settings, not just the format's defaults"); the venue belongs with them.
   *
   * And the MATCH's own, where it names one (13 Dec 2026): this read the fixture's tees for what each side plays off and
   * the round's card for the holes those strokes fall on. `matchPlayCard` is the one answer, the league's and the desk's.
   */
  const roundVenue = stage?.courseId
    ? await prisma.course.findFirst({
        where: { id: stage.courseId, ...playedOnBy(eventId) },
      })
    : null;
  const ownVenue = matchVenue?.courseId
    ? await prisma.course.findFirst({ where: { id: matchVenue.courseId, ...playedOnIts(eventId, as) } })
    : null;
  const course = matchPlayCard({ match: ownVenue, round: roundVenue }, matchVenue, stage, event);
  // A net team match needs the stroke index to place a stroke; a card with pars only scores gross.
  if (isNetBasis(stage?.scoringBasis ?? "") && needsStrokeIndex(course.strokeIndex)) {
    throw new NoResultFromTheseCards(NO_INDEX_NET_WORDS);
  }
  // The format this match is scored under, which may be the tournament's where
  // the round names none — so the round, with that format, and priced as a match: one left on points is still won hole by hole.
  const teamPricing = stage ? matchPricing({ ...stage, format: formatName }, event) : null;

  /**
   * What each player on a side plays off in this round.
   *
   * Course Handicaps, and the round's own numbers on top of them. This scored
   * off `Player.handicap` — the roster INDEX, unconverted — while the Teams
   * screen priced the identical side through `teamsForStage`, which converts
   * for the tees. So a club that rates its tees saw one side handicap on
   * screen and was scored by another: the 2026-08-12 audit's defect exactly,
   * in the one place it had not been looked for. Both read the same rule now.
   */
  const teeRows = await prisma.tee.findMany({
    where: { course: playedOnIts(eventId, as) },
    include: TEE_CARD,
    orderBy: [{ position: "asc" }],
  });
  const teamRound = as?.rows ?? (await roundHandicapRows(eventId, match.stageId));
  // One field for BOTH sides. Each side's handicaps are worked out from its own
  // members below, and the strokes for tees of a higher par (Rule 6.2b) are a
  // difference from the lowest par the field is playing — which two maps of
  // two players each would otherwise each find for themselves.
  const teamField = await confirmedField(eventId);

  const sideCard = async (teamId: string) => {
    const [cards, members] = await Promise.all([
      prisma.teamScorecard.findMany({ where: { stageId: match.stageId, matchId: match.id, teamId } }),
      prisma.teamMember.findMany({
        where: { teamId },
        include: {
          // And who has left the field: a side is priced off the partners who play.
          player: { select: { ...FIELD_PLAYER, status: true } },
        },
      }),
    ]);
    const teamFlightTee = await flightTeeByPlayer(eventId);
    // Match, then round, then event, venue-scoped — the same chain as the net
    // match path above, and the same reason: what this writes down is a result.
    // Each partner as this match reads them: at the index the round froze, where it is played at a course of its own.
    const priced = playersInMatch(members.map((m) => m.player), (id) => teamRound.get(id), matchVenue, courseIdPlayed({ stage: stage ?? null, event: event ?? null }));
    const teamHcp = roundCourseHandicaps({
      tees: teeRows,
      players: priced.players,
      field: teamField,
      flightTeeOf: teamFlightTee,
      match: matchVenue,
      stage,
      event,
      holes: holeCount,
    });
    // Before rounding: both uses below take an allowance of it (Rule 6.2a).
    const playsOffExact = (p: { id: string; handicap: number }) =>
      roundHandicapExactOf(priced.rowOf(p.id), teamHcp.get(p.id) ?? p.handicap, teamHcp.exact(p.id) ?? p.handicap);
    /**
     * THE SIDE AS BALLS, because this is a MATCH.
     *
     * This built a `TeamCard` per side with full allowances and compared the
     * two net better balls. That is the net-medal method; a match is played
     * off the lowest handicap in it. See `matchHolesOffTheLow`, which carries
     * the measurement of how far the two diverge and why it lands on the
     * hardest holes.
     *
     * A shared ball is ONE ball at the side's own playing handicap, which is
     * the same figure `singleBallTeamCard` scores it on — so foursomes match
     * play comes off the low side rather than the low player, correctly.
     *
     * Of the partners who PLAY. This handed every member's figure to
     * `sidePlayingHandicap`, withdrawn or not, while the Teams screen and the
     * league table priced the same side off `partnersWhoPlay`: a scramble of
     * three with one partner withdrawn was a three (30/20/10) in the stored
     * match and a two (35/15) on the screen beside it (2026-11-04).
     *
     * And WHO HAS LEFT, on every ball (FA1d): a withdrawn or disqualified
     * partner's blank is not a score still to come, so the side plays on with
     * the partners who remain (`MatchBall.leftTheField`). A shared card has
     * left only when every partner has.
     *
     * Built by `matchSideBalls`, the same function the league table builds its
     * sides with (FA1b), so the same cards are the same match in both.
     */
    const byId = new Map(members.map((m) => [m.playerId, m]));
    return matchSideBalls(
      {
        format: formatName,
        handicapAllowance: stage?.handicapAllowance ?? 0,
        allowanceWeights: stage?.allowanceWeights,
        scoreInput: stage?.scoreInput,
        scoringBasis: teamPricing?.scoringBasis,
      },
      cards,
      members.map((m) => ({
        playerId: m.playerId,
        exact: playsOffExact(m.player),
        withdrawn: hasLeftTheField(m.player.status),
        parStrokes: roundParStrokesOf(priced.rowOf(m.playerId), teamHcp.parStrokes(m.playerId)),
      })),
      // One player's ball: the round's pricing of their converted figures.
      (id) => {
        const m = byId.get(id);
        if (!m) return 0;
        return playingHandicapInRound(teamPricing, priced.rowOf(m.player.id), {
          whole: teamHcp.get(m.player.id) ?? m.player.handicap,
          exact: teamHcp.exact(m.player.id) ?? m.player.handicap,
          parStrokes: teamHcp.parStrokes(m.player.id),
        });
      },
    );
  };

  const [a, b] = await Promise.all([sideCard(match.teamAId), sideCard(match.teamBId)]);
  return matchHolesOffTheLow(
    a,
    b,
    course.strokeIndex,
    course.pars.length,
    effectiveCountBest(formatName, stage?.countBest ?? 0),
  );
}

/** Said when the cards are in and the course chosen cannot score them. */
export const CARDS_NEED_A_FULL_CARD =
  "This match has its cards in and the round is scored Net, so it can only be moved to a course with a full card, stroke index included. Nothing was changed.";
const MOVED_MEANWHILE = "This match changed while you were saving. Reload the screen and choose the course again.";

export const holesOf = (stored: string): HoleResult[] => {
  try {
    const v: unknown = JSON.parse(stored || "[]");
    return Array.isArray(v) ? v.map((h) => (h === "A" || h === "B" || h === "H" ? h : null)) : [];
  } catch {
    return [];
  }
};
function isBlank(h: readonly HoleResult[]): boolean {
  return h.every((x) => x === null);
}
const same = (a: readonly HoleResult[], b: readonly HoleResult[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const comesOutDifferent = (next: readonly HoleResult[], stored: readonly HoleResult[]) => !same(next, stored) && !(isBlank(next) && isBlank(stored));

/**
 * CORRECT WHERE A MATCH WAS PLAYED, AND WORK IT AGAIN (F5, 13 Dec 2026) — the one writer of a match's own venue.
 *
 * The course decides the stroke index and the tees, so it decides who won each hole. Both doors wrote the course and left
 * the result as worked on the old card until somebody happened to save a card again: the dots had moved, the winner had not.
 *
 * ONLY A RESULT THAT CAME FROM THE CARDS is worked again. It did when the match holds stroke cards, is not a Final result,
 * and what is stored is what those cards give where it was played until now (or nothing yet, the case of cards saved before
 * a net match had a course). Anything else somebody tapped, typed or ruled, and it stays as given; only the venue moves.
 *
 * The new holes are worked BEFORE anything is written. Where the new course cannot score the cards the move is refused
 * and the match stays whole. Where the holes come out the same, the signatures on them stand. A concession stays, with its
 * day, though the card worked there is won: a course is nobody's score (`scoreOverConcession`).
 *
 * An entry kept under these cards is kept through the move: it was about who won, and this is about where. What the row says was
 * written in its place is the new holes (`asStored`, which every door that works a match again from its cards asks).
 *
 * Writes over the row it read and no other: a hole saved, or a result signed, in between is read again, not lost. And only
 * while the tournament is still open, and for a PLAYER his round too, asked with the event locked: a tournament completed
 * since the door asked keeps its result (Rule 20.2e). The working out stays outside the lock, so nothing waits for it.
 *
 * A COURSE THE APP ONLY KEPT BECOMES ONE SOMEBODY NAMED when this gives the match another course or other tees: it is then worked
 * from the index the round froze, at those. Saying again what the row already says is no such decision, and keeps its strokes.
 */
export async function moveMatchTo(
  eventId: string,
  matchId: string,
  asked: Omit<PlayedAt, "courseKept">,
  enteredBy: { name: string; playerId: string },
  /** A player pressed. Said by the caller: `playerId` may be "" for one. */
  byAPlayer: boolean,
): Promise<{ ok: true; holes?: HoleResult[]; disputeEnded?: boolean } | { ok: false; error: string }> {
  for (let i = 0; i < 5; i += 1) {
    const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
    if (!match) return { ok: false, error: "Match not found." };
    const to: PlayedAt = { ...asked, courseKept: match.courseKept && asked.courseId === match.courseId && asked.teeId === match.teeId };
    const { sides, stage, work } = await workedWith(eventId, match);
    const read = () => (sides ? sideCardsAndVenue(matchId) : singlesCardsAndVenue(matchId));
    const cards = await read();

    const stored = holesOf(match.holes);
    let next: HoleResult[] | null = null;
    if (await cameFromItsCards(match, sides !== null, work)) {
      // A course with no card of its own reads as the next one up the chain, and the strokes would fall on the old holes.
      const ownCard = !isNetBasis(stage?.scoringBasis ?? "") || (await canPlaceAStroke(to.courseId));
      next = ownCard ? await work(to) : null;
      // Nothing to lose where nothing was worked: the venue moves, and the next card saved says what is missing.
      if (!next && !isBlank(stored)) return { ok: false, error: CARDS_NEED_A_FULL_CARD };
    }
    const changed = next !== null && comesOutDifferent(next, stored);
    const worked = next && changed ? await asStored(eventId, match, next, enteredBy) : null;
    const wrote = await refusedIfBusy(
      () =>
        prisma.$transaction(
          async (tx: Prisma.TransactionClient): Promise<{ ok: true; count: number } | { ok: false; error: string } | { ok: false; closed: true }> => {
            await lockEventFirst(tx, eventId);
            if (await refuseScoreWriteIfCompleted(eventId, "change where a match was played", tx)) return { ok: false, error: MATCH_KEPT_COMPLETED };
            if (byAPlayer) {
              const round = await tx.stage.findUnique({ where: { id: match.stageId }, select: { closedAt: true } });
              if (round?.closedAt) return { ok: false, closed: true };
            }
            const count = await overThePresses(
              tx,
              (tx) => tx.match.findFirst({ where: { id: matchId, eventId, ...asRead(match), courseId: match.courseId }, select: IN_ORDER }),
              async (tx, row, still) => {
                const now = await tx.match.updateMany({
                  where: { id: matchId, eventId, ...asRead(match), courseId: match.courseId, ...still },
                  data: { ...to, ...(worked ?? {}), ...(worked && next ? stampsOfTheClub(matchInOrder(row, next.length), next, "worked") : {}), ...STAMPED },
                });
                return now.count;
              },
            );
            return { ok: true, count };
          },
          { maxWait: 5_000, timeout: 15_000 },
        ),
      EVENT_BUSY_REFUSAL,
    );
    if (!wrote.ok) return "closed" in wrote ? { ok: false, error: matchKeptClosed(await roundCalled(eventId, match.stageId)) } : wrote;
    if (wrote.count === 0) continue;
    if (worked) await recordConcession(eventId, match, worked, enteredBy.name, true);
    // A card that landed while this was worked out was not in it: the same second look a card's own save takes.
    const landed = JSON.stringify(JSON.parse(cards)[0]) !== JSON.stringify(JSON.parse(await read())[0]);
    if (landed && next) {
      // Over the row just written here, whose sign-off stands where the holes came out the same.
      const opts = { over: standsKey({ ...match, ...worked }) };
      const by = { ...enteredBy, ...NOBODYS_PRESS };
      if (sides) await recomputeTeamMatch(eventId, sides, stage?.format ?? "", holesPlayed(stage?.holes), by, opts);
      else await deriveMatchFromItsCards(eventId, match, by, opts);
      const now = await prisma.match.findUnique({ where: { id: matchId }, select: { holes: true } });
      return { ok: true, holes: holesOf(now?.holes ?? "") };
    }
    if (!next || !worked) return { ok: true };
    return { ok: true, holes: next, ...(disputeEnded(match.scoreStatus, worked.scoreStatus) ? { disputeEnded: true } : {}) };
  }
  return { ok: false, error: MOVED_MEANWHILE };
}

/** The round as its own tournament names it, for the words of a refusal: "Round 2", or a league's "Week 3". Read once the lock is let go. */
async function roundCalled(eventId: string, stageId: string): Promise<string> {
  const stages = await prisma.stage.findMany({ where: { eventId }, select: { id: true, type: true, position: true } });
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { playKind: true, leaguePoints: true, attendanceMode: true } });
  return roundOrWeekLabel(stages, stageId, event !== null && leagueOf(event)) || "This round";
}

/**
 * Are this match's cards in, with a result worked from them that this course could not give? `moveMatchTo`'s own refusal, for a door that
 * writes something before it gets there: it puts the course on the tournament first, and "Nothing was changed" has to be true.
 */
export async function cardsCannotBeScoredAt(eventId: string, matchId: string, courseId: string): Promise<string | null> {
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  if (!match || isBlank(holesOf(match.holes))) return null;
  const { sides, stage, work } = await workedWith(eventId, match);
  if (!isNetBasis(stage?.scoringBasis ?? "") || (await canPlaceAStroke(courseId))) return null;
  return (await cameFromItsCards(match, sides !== null, work)) ? CARDS_NEED_A_FULL_CARD : null;
}

/** How this match is worked from its cards: its two sides (or null, one player against one), its round, and who won each hole at `at`. */
async function workedWith(eventId: string, match: MatchRow) {
  const { teamAId, teamBId } = match;
  const sides = teamAId && teamBId ? { id: match.id, stageId: match.stageId, teamAId, teamBId } : null;
  const stage = await prisma.stage.findUnique({ where: { id: match.stageId }, select: { format: true, holes: true, scoringBasis: true } });
  const work = (at: PlayedAt, as?: RoundAsIf): Promise<HoleResult[] | null> =>
    ifItCanBeWorked(() =>
      sides ? sidesHolesAt(eventId, sides, at, stage?.format ?? "", holesPlayed(stage?.holes), as) : singlesHolesAt(eventId, match, at, as),
    );
  return { sides, stage, work };
}

/** What choosing a round's course would do to one of its matches. */
export interface MatchAtTheChosenCourse {
  /** The holes as they would be, and the columns that store them; null where its result does not move. */
  next: { holes: HoleResult[]; data: Awaited<ReturnType<typeof asStored>> } | null;
  /** The cards this was worked from, for `workAgainIfItsCardsMoved`. Null for a match with none. */
  cards: string | null;
}

/**
 * ONE MATCH OF A ROUND SCORED WITH NO COURSE, AS IT COMES OUT AT THE ONE BEING CHOSEN (the golf ruling of 19 Dec 2026). Reads only.
 *
 * ONLY A RESULT THAT CAME FROM ITS CARDS moves, as at every other door (`moveMatchTo`). With no course chosen the holes were decided
 * on the strokes the round froze and some course's stroke index: whichever of the tournament's the app read that day. So the
 * cards are worked on each of them at those strokes, and a result that is none of those was tapped, typed or ruled, and stays.
 *
 * A match that names its own course is worked there, as it always was, and moves only where the figures under it do.
 */
export async function matchAtTheChosenCourse(
  eventId: string,
  match: MatchRow,
  chosen: { courseId: string; teeId: string | null; venues: readonly string[]; rows: RoundHandicapRows },
): Promise<MatchAtTheChosenCourse> {
  const { sides, work } = await workedWith(eventId, match);
  if (readResultOnly(match) || !(await hasCards(match.id, sides !== null))) return { next: null, cards: null };
  const cards = await (sides ? sideCardsAndVenue(match.id) : singlesCardsAndVenue(match.id));
  const stays = { next: null, cards };

  const own = match.courseId !== null && chosen.venues.includes(match.courseId);
  const stored = holesOf(match.holes);
  if (isBlank(stored)) {
    if (match.forfeitedBy) return stays;
  } else {
    // As its row has it first: sides on no course at all were worked on the app's own stand-in card (`matchPlayCard`).
    const readThere = own ? [] : [...new Set([chosen.courseId, ...chosen.venues])].map((courseId) => ({ courseId, teeId: null, nine: match.nine, courseKept: true }));
    const asItWas: RoundAsIf = { courseId: chosen.courseId, rows: await roundHandicapRows(eventId, match.stageId) };
    let fromCards = false;
    for (const at of [playedAt(match), ...readThere]) {
      const holes = await work(at, asItWas);
      fromCards = holes !== null && same(holes, stored);
      if (fromCards) break;
    }
    if (!fromCards) return stays;
  }
  const at: PlayedAt = own ? { ...playedAt(match), courseKept: false } : { courseId: chosen.courseId, teeId: chosen.teeId, nine: match.nine, courseKept: false };
  const next = await work(at, { courseId: chosen.courseId, rows: chosen.rows });
  if (!next || !comesOutDifferent(next, stored)) return stays;
  // The cards are the ones already in, so whoever entered them still did.
  const data = await asStored(eventId, match, next, { name: match.enteredBy, playerId: match.enteredById });
  return { next: { holes: next, data }, cards };
}

/** A card saved while that was being worked out was not in it. Asked once the course is written: the match is worked from its cards again. */
export async function workAgainIfItsCardsMoved(eventId: string, matchId: string, cards: string): Promise<void> {
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  if (!match) return;
  const { sides, stage } = await workedWith(eventId, match);
  const now = await (sides ? sideCardsAndVenue(matchId) : singlesCardsAndVenue(matchId));
  if (JSON.stringify(JSON.parse(now)[0]) === JSON.stringify(JSON.parse(cards)[0])) return;
  const enteredBy = { name: match.enteredBy, playerId: match.enteredById, ...NOBODYS_PRESS };
  // Over the row as it stands, whose sign-off was let stand where the holes came out the same (as in `moveMatchTo`).
  const opts = { over: standsKey(match) };
  if (sides) await recomputeTeamMatch(eventId, sides, stage?.format ?? "", holesPlayed(stage?.holes), enteredBy, opts);
  else await deriveMatchFromItsCards(eventId, match, enteredBy, opts);
}

/** Whether the stored result came from the cards, the one answer for every door that works one again: see `moveMatchTo`. */
async function cameFromItsCards(match: MatchRow, sides: boolean, work: (at: PlayedAt) => Promise<HoleResult[] | null>): Promise<boolean> {
  if (readResultOnly(match) || !(await hasCards(match.id, sides))) return false;
  const stored = holesOf(match.holes);
  if (isBlank(stored)) return !match.forfeitedBy;
  const before = await work(playedAt(match));
  return before !== null && same(before, stored);
}

/**
 * The columns of a result worked again: what a card's own save stores, and a concession as the new holes leave it. A course change
 * ends none and sets none aside: nobody entered a score (`NOBODYS_PRESS`), so one on the row stands though the card is won now, and
 * one beneath a card no longer won decides the match again.
 *
 * A RESULT IN DISPUTE STAYS IN DISPUTE (19 Dec 2026). A card's own save puts it back to pending, and a player's is refused over a
 * dispute for that reason (`mayWriteMatch`). Here nobody ruled on the match: a course was chosen or its card corrected, so the
 * committee still settles it (Confirm, Reopen, or a corrected score).
 *
 * WHILE THERE IS A RESULT TO SETTLE (20 Dec 2026). What was disputed was a finished match. One no longer over is under way (the golf
 * ruling of 19 Dec, point 5): the players play on or one side concedes, and a dispute left on it refused their next hole. One
 * conceded is over whatever its holes say.
 *
 * AN ENTRY KEPT UNDER THESE CARDS STAYS KEPT (`domain/entry-under.ts`), at every door that comes here: a match moved, a round given
 * the course it was played on, a course's card corrected. Each is about where it was played and none about who won, so taking the
 * scores off still brings the entry back. What the row says was written in its place is the new holes.
 */
async function asStored(eventId: string, match: MatchRow, next: HoleResult[], enteredBy: { name: string; playerId: string }) {
  const { startHole } = (await matchStartsFor(eventId))({ ...match, holes: "" }, next);
  const kept = keptUnder(match);
  const under = kept ? JSON.stringify({ ...kept, over: JSON.stringify(next) }) : "";
  const conceded = overTheConcession(await concessionTerms(match.id), { row: match, holes: next, startHole, entryUnder: under, ...NOBODYS_PRESS });
  const over = (conceded.forfeitedBy ?? match.forfeitedBy) !== "" || matchIsOver(next, startHole);
  const dispute = over && match.scoreStatus === "disputed" ? { scoreStatus: match.scoreStatus } : {};
  return { ...workedFromCards(next, enteredBy), ...dispute, ...conceded };
}

/** A match whose result came from its cards, and the holes it held when that was asked. */
export interface ScoredFromCards {
  eventId: string;
  stageId: string;
  matchId: string;
  holes: string;
}

/**
 * THE MATCHES A COURSE'S CARD MAY DECIDE, whose result came from their cards (H13-2, 18 Dec 2026). Asked BEFORE the card is
 * changed: afterwards the old result cannot be told from one somebody tapped. Every match of a tournament that uses the
 * course anywhere is asked. One played on another card comes out the same when it is worked again, and is left alone.
 *
 * NOT A COMPLETED TOURNAMENT: its results are final until it is reopened, as for every other writer of a score. Those that
 * hold matches with cards are answered by id, so whoever changed the card is told their results did not move.
 */
export async function scoredFromCardsOn(courseId: string, organizationId: string): Promise<{ matches: ScoredFromCards[]; completed: string[] }> {
  const usesIt = [{ courseId }, { courses: { some: { courseId } } }, { stages: { some: { courseId } } }, { matches: { some: { courseId } } }];
  const matches = await prisma.match.findMany({
    where: { event: { organizationId, OR: usesIt }, OR: [{ matchScorecards: { some: {} } }, { teamAId: { not: "" } }] },
    orderBy: { id: "asc" },
  });
  const isOver = new Map<string, boolean>();
  for (const { eventId } of matches) if (!isOver.has(eventId)) isOver.set(eventId, (await refuseScoreWriteIfCompleted(eventId)) !== null);
  const found: ScoredFromCards[] = [];
  const completed = new Set<string>();
  for (const match of matches) {
    if (isOver.get(match.eventId)) {
      const sided = match.teamAId !== "" && match.teamBId !== "";
      if (!completed.has(match.eventId) && !readResultOnly(match) && (await hasCards(match.id, sided))) completed.add(match.eventId);
      continue;
    }
    const { sides, work } = await workedWith(match.eventId, match);
    if (await cameFromItsCards(match, sides !== null, work)) found.push({ eventId: match.eventId, stageId: match.stageId, matchId: match.id, holes: match.holes });
  }
  return { matches: found, completed: [...completed] };
}

/**
 * THE MATCHES A PLAYER LEAVING THE FIELD, OR PUT `back` IN IT, MAY DECIDE (2 Jan 2027). Asked BEFORE his status is written, as above.
 * Only where each partner plays his own ball, so his blank is a hole lost, or open again. Never a closed round, a knockout or a
 * concession; as he leaves, never a match already over; and put back, never a cup match a later session has been played on.
 */
export async function hisMatchesFromCards(eventId: string, playerId: string, back: boolean): Promise<ScoredFromCards[]> {
  const his = (await prisma.teamMember.findMany({ where: { playerId }, select: { teamId: true } })).map((m) => m.teamId);
  if (his.length === 0) return [];
  const matches = await prisma.match.findMany({
    where: { eventId, forfeitedBy: "", OR: [{ teamAId: { in: his } }, { teamBId: { in: his } }], stage: { closedAt: null, type: { notIn: [...KNOCKOUT_STAGE_TYPES] } } },
    orderBy: { id: "asc" },
    include: { stage: { select: { position: true, type: true } } },
  });
  if (matches.length === 0) return [];
  const startOf = await matchStartsFor(eventId);
  const found: ScoredFromCards[] = [];
  for (const match of matches) {
    const { sides, stage, work } = await workedWith(eventId, match);
    const over = storedMatchIsOver(match, startOf(match).startHole);
    if (!sides || needsItsWholeSide(stage?.format ?? "") || (over && (!back || (await playedOnSince(eventId, match.stage))))) continue;
    if (await cameFromItsCards(match, true, work)) found.push({ eventId, stageId: match.stageId, matchId: match.id, holes: match.holes });
  }
  return found;
}

/** A cup result stays as recorded once a later session has a hole in. A league week is never asked: its table is worked from the cards. */
async function playedOnSince(eventId: string, round: { position: number; type: string }): Promise<boolean> {
  if (!keepsConcession(round.type)) return false;
  const later = await prisma.match.findMany({ where: { eventId, stage: { type: round.type, position: { gt: round.position } } }, select: { holes: true } });
  return later.some((m) => !isBlank(holesOf(m.holes)));
}

/**
 * WORK ONE OF THEM AGAIN, its course's card having been corrected. Answers whether the result changed, and ended a dispute. The same holes
 * again keep their signatures; a result somebody has changed since is theirs; one the new card cannot score stays.
 * `completed` where the tournament was completed after the card was saved: its results are final, and the match keeps its own.
 */
export async function workAgainOnTheNewCard(
  was: ScoredFromCards,
): Promise<false | { disputeEnded: boolean; completed?: undefined } | { completed: true; disputeEnded?: undefined }> {
  const { eventId, matchId: id, holes } = was;
  for (let i = 0; i < 5; i += 1) {
    const match = await prisma.match.findFirst({ where: { id, eventId, holes } });
    if (!match) return false;
    const { work } = await workedWith(eventId, match);
    const next = await work(playedAt(match));
    if (!next || !comesOutDifferent(next, holesOf(holes))) return false;
    // The cards are the ones already in, so whoever entered them still did.
    const worked = await asStored(eventId, match, next, { name: match.enteredBy, playerId: match.enteredById });
    const count = await prisma.$transaction(
      async (tx: Prisma.TransactionClient): Promise<number | "completed"> => {
        await lockEventFirst(tx, eventId);
        if (await refuseScoreWriteIfCompleted(eventId, "correct a card", tx)) return "completed";
        return overThePresses(
          tx,
          (tx) => tx.match.findFirst({ where: { id, eventId, ...asRead(match), courseId: match.courseId }, select: IN_ORDER }),
          async (tx, row, still) => {
            const written = await tx.match.updateMany({
              where: { id, eventId, ...asRead(match), courseId: match.courseId, ...still },
              data: { ...worked, ...stampsOfTheClub(matchInOrder(row, next.length), next, "worked"), ...STAMPED },
            });
            return written.count;
          },
        );
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
    if (count === "completed") return { completed: true };
    if (count > 0) await recordConcession(eventId, match, worked, undefined, true);
    if (count > 0) return { disputeEnded: disputeEnded(match.scoreStatus, worked.scoreStatus) };
  }
  throw new Error("A match played on this course is being changed by somebody else. The card is saved; open that match and save its card again.");
}

/** Whether a named course's own card can place a stroke. None named follows the round, whose card is asked when the match is worked. */
async function canPlaceAStroke(courseId: string | null): Promise<boolean> {
  if (!courseId) return true;
  const course = await prisma.course.findUnique({ where: { id: courseId }, select: { strokeIndex: true } });
  const index = parseHoleArray(course?.strokeIndex ?? "");
  return index !== null && !needsStrokeIndex(index);
}

/** Whether any stroke card of this match is saved. */
async function hasCards(matchId: string, sides: boolean): Promise<boolean> {
  return (sides ? await prisma.teamScorecard.count({ where: { matchId } }) : await prisma.matchScorecard.count({ where: { matchId } })) > 0;
}

/** The holes, or null where these cards cannot be worked there. A fault of any other kind is not swallowed. */
async function ifItCanBeWorked(work: () => Promise<HoleResult[] | null>): Promise<HoleResult[] | null> {
  try {
    const holes = await work();
    return holes && holes.length > 0 ? holes : null;
  } catch (e) {
    if (e instanceof NoResultFromTheseCards) return null;
    throw e;
  }
}

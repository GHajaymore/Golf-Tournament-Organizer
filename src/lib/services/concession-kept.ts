import "server-only";
import { prisma } from "@/lib/db";
import {
  CONCESSION_STANDS,
  cardsInOverConcessionWords,
  concessionBeneathWords,
  concessionMoved,
  concessionOnRecord,
  concessionStandsWords,
  concessionStoodOver,
  scoreOverConcession,
  type ConcessionRow,
  type LineReader,
  type OverTheConcession,
} from "@/lib/domain/concession-kept";
import { lostByAbsence, type WhosePress } from "@/lib/domain/concession-stands";
import { keepsConcession } from "@/lib/domain/cup-lineup";
import { concessionAlone, concessionUnder, withoutConcession } from "@/lib/domain/entry-under";
import { sideThatConceded } from "@/lib/domain/match";
import type { MatchOfTheSheet } from "@/lib/domain/match-start";
import { holesIn } from "@/lib/domain/match-started-from";
import { levelMatchPlaysOn, parseMatchTiebreakers } from "@/lib/domain/match-tiebreak";
import { readResultOnly } from "@/lib/domain/result-only";
import { lateChangeWords, lateChanges } from "@/lib/domain/scores-after-a-concession";
import type { HoleResult } from "@/lib/domain/types";
import { logAudit } from "@/lib/services/action-shared";
import { matchStartsFor } from "@/lib/services/match-start";
import { ninesAskedFor } from "@/lib/services/nines-asked";
import { onTheRecordOnce } from "@/lib/services/on-the-record";
import { matchSideNames } from "@/lib/services/side-names";
import { effectiveScoreStatus } from "@/lib/services/tournament";
import { allowsAutoConfirm, cleanSettings } from "@/lib/tournament-settings";
import { reviewsScores } from "@/lib/tournament-shape";
import type { LockDb } from "@/lib/services/tournament-facts";

/**
 * A CONCESSION KEPT BENEATH A WON CARD, ASKED OF THE DATABASE. The rule, and why, is `domain/concession-kept.ts`; here are the two
 * facts it needs that a match's row does not hold, the presses that must leave one standing, and the history.
 */
export interface ConcessionTerms {
  /** A team cup: a concession there is the organizer's, and no score takes it off. */
  cup: boolean;
  /** A result left a day approves itself: players approve here, and there is a committee (`settledRefusal` asks the same two). */
  clock: boolean;
}
type EventAsked = { shape: string; scoreApproval: string };

export const concessionTermsOf = (stageType: string | undefined, event: EventAsked | null | undefined): ConcessionTerms => ({
  cup: keepsConcession(stageType ?? ""),
  clock: !!event && reviewsScores(event.shape) && allowsAutoConfirm(cleanSettings(event)),
});

/** One read, at every door that saves a hole or a stroke. */
export async function concessionTerms(matchId: string, db: LockDb = prisma): Promise<ConcessionTerms> {
  const match = await db.match.findUnique({
    where: { id: matchId },
    select: { stage: { select: { type: true } }, event: { select: { shape: true, scoreApproval: true } } },
  });
  return concessionTermsOf(match?.stage?.type, match?.event);
}

type Signed = { scoreStatus: string; scoredAt: Date | null };
/** Approved by a person or by the clock: what was kept beneath this result has ended. */
const isApproved = (row: Signed, terms: ConcessionTerms): boolean => ["confirmed", "auto-confirmed"].includes(effectiveScoreStatus(row, terms.clock));

/**
 * `scoreOverConcession`, for a row as a door read it. Spread it into the write, after everything else the door puts there. `by` and
 * `drew` are the door's own to say (`WhosePress`): who pressed, and whose concession the page they pressed on had drawn.
 */
export const overTheConcession = (
  terms: ConcessionTerms,
  input: { row: ConcessionRow & Signed; holes: HoleResult[]; startHole: number; entryUnder: string } & WhosePress,
): OverTheConcession =>
  scoreOverConcession({ ...input, cup: terms.cup, approved: concessionUnder(input.row) !== "" && isApproved(input.row, terms), now: new Date() });

/**
 * `Match.under` as it may still be read: without the concession where the clock has approved the result since. Asked by a press that
 * dates the match again, or keeps it under new scores: a day later nothing on the row would say it had been approved. One read, and
 * only where a concession is kept.
 */
export async function underStillKept(matchId: string, row: ConcessionRow & Signed, db: LockDb = prisma): Promise<string> {
  if (concessionUnder(row) === "") return row.under;
  return isApproved(row, await concessionTerms(matchId, db)) ? withoutConcession(row.under) : row.under;
}

/**
 * Whether a concession is kept beneath this match's won card and has not ended: what `concessionStands` is told, so a player's result
 * and a file's end none. Nothing is read where none is kept.
 */
export const concessionBeneath = async (matchId: string, row: ConcessionRow & Signed, db: LockDb = prisma): Promise<boolean> =>
  concessionUnder(row) !== "" && !isApproved(row, await concessionTerms(matchId, db));

/**
 * What a press that judges a result, and does not approve it, leaves in `under`: the concession alone. A dispute, a reopening, and a
 * signature with others still to come end the entry kept under the scores and not the concession beneath them.
 */
export const concessionThroughAPress = async (matchId: string, row: ConcessionRow & Signed): Promise<string> =>
  concessionAlone({ ...row, under: await underStillKept(matchId, row) });

/**
 * The line on both sides' cards and at the desk, or null: a concession kept beneath a won card (`concessionBeneathWords`), or one that
 * stands over a card the side that conceded has won (`concessionStandsWords`). Neither in a cup. Nothing is read for it.
 */
export const concessionLine = (
  terms: ConcessionTerms,
  match: Parameters<typeof concessionBeneathWords>[0] & Signed,
  startHole: number,
  names: { a: string; b: string },
  reader: LineReader,
): string | null => {
  if (terms.cup) return null;
  if (match.forfeitedBy) return concessionStandsWords(match, startHole, names, reader);
  return concessionUnder(match) === "" || isApproved(match, terms) ? null : concessionBeneathWords(match, startHole, names);
};

/** What a file of stroke cards is told of one match, once its cards are in (`cardsInOverConcessionWords`): nothing for nearly every one. */
export async function cardsInOverConcession(eventId: string, matchId: string): Promise<string | null> {
  const match = await prisma.match.findFirst({ where: { id: matchId, eventId } });
  if (!match || match.forfeitedBy === "" || (await concessionTerms(matchId)).cup) return null;
  const { startHole } = (await matchStartsFor(eventId))(match);
  return cardsInOverConcessionWords(match, startHole, await matchSideNames(match));
}

type RowOver = MatchOfTheSheet & { id: string; forfeitedBy: string; absentSide: string; resultOnly: string; scoredAt: Date | null };
type Wrote = { holes: string; forfeitedBy?: string; absentSide?: string; under?: string; resultOnly?: string };

/**
 * The history's line, once a write that set a concession aside, brought one back, or left one standing over a card the side that
 * conceded has now won has landed. Nothing for any other write. Never the last in a cup, where the scores are stored beside it.
 *
 * And what scores sent over a concession that stands did to a Nassau (`recordLateScores`), in a cup too. Not where the match was only
 * given another course (`movedCourse`): its holes came out otherwise, and nobody sent a score.
 */
export async function recordConcession(eventId: string, was: RowOver, wrote: Wrote, actor?: string, movedCourse = false): Promise<void> {
  const moved = concessionMoved(was, wrote) !== null;
  if (!moved && was.forfeitedBy === "") return;
  const startOf = await matchStartsFor(eventId);
  const now = startOf({ ...was, holes: wrote.holes }).startHole;
  const line = moved ? concessionOnRecord(was, wrote, now) : concessionStoodOver(was, wrote, { was: startOf(was).startHole, now });
  const beside = line?.action === CONCESSION_STANDS && (await concessionTerms(was.id)).cup;
  if (line && !beside) await logAudit(eventId, line.action, line.detail, { matchId: was.id, actor });
  if (!moved && !movedCourse) await recordLateScores(eventId, was, wrote, { was: startOf(was).startHole, now }, actor);
}

/**
 * Recent changes, once for each thing they did (F2, 25 Dec 2026): scores sent over a concession that stands gave the side that conceded
 * a nine, or made the card level in a round that goes to extra holes. Said only where a Nassau reads the match, and never of a pair
 * that did not turn up, whose holes are not read. Nothing is asked of the database for a save that did neither.
 *
 * NEVER THROWN: the score is stored by then, and the prizes and the draw still follow it.
 */
async function recordLateScores(eventId: string, was: RowOver, wrote: Wrote, starts: { was: number; now: number }, actor?: string): Promise<void> {
  const gave = sideThatConceded(was);
  if (gave === null || lostByAbsence(was) || (wrote.forfeitedBy ?? was.forfeitedBy) !== was.forfeitedBy) return;
  const now = { holes: wrote.holes, resultOnly: wrote.resultOnly ?? was.resultOnly };
  const changes = lateChanges(
    { holes: holesIn(was.holes), startHole: starts.was, resultOnly: readResultOnly(was) },
    { holes: holesIn(now.holes), startHole: starts.now, resultOnly: readResultOnly(now) },
    gave,
  );
  if (changes.length === 0) return;
  try {
    if (!(await ninesAskedFor({ eventId, stageId: was.stageId, holes: now.holes }))) return;
    const playsOn = changes.some((c) => c.leg === "level") && (await levelPlaysOnIn(was.stageId));
    const names = await matchSideNames({ eventId, playerAId: was.playerAId ?? "", playerBId: was.playerBId ?? "", teamAId: was.teamAId ?? "", teamBId: was.teamBId ?? "" });
    const action = "match.late-scores";
    for (const change of changes) {
      if (change.leg === "level" && !playsOn) continue;
      await onTheRecordOnce({ id: was.id, eventId, scoredAt: was.scoredAt }, action, lateChangeWords(change, names, gave), actor);
    }
  } catch (err) {
    console.error("scores were saved over a concession and Recent changes has no line of what they did to a Nassau", err);
  }
}

async function levelPlaysOnIn(stageId: string): Promise<boolean> {
  const round = await prisma.stage.findUnique({ where: { id: stageId }, select: { type: true, event: { select: { matchTiebreakers: true } } } });
  return !!round && levelMatchPlaysOn(round.type, parseMatchTiebreakers(round.event.matchTiebreakers));
}

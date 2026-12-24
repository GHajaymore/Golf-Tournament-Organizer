import "server-only";
import { prisma } from "@/lib/db";
import { concessionBeneathWords, concessionMoved, concessionOnRecord, scoreOverConcession, type ConcessionRow, type OverTheConcession } from "@/lib/domain/concession-kept";
import { keepsConcession } from "@/lib/domain/cup-lineup";
import { concessionAlone, concessionUnder, withoutConcession } from "@/lib/domain/entry-under";
import type { MatchOfTheSheet } from "@/lib/domain/match-start";
import type { HoleResult } from "@/lib/domain/types";
import { logAudit } from "@/lib/services/action-shared";
import { matchStartsFor } from "@/lib/services/match-start";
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

/** `scoreOverConcession`, for a row as a door read it. Spread it into the write, after everything else the door puts there. */
export const overTheConcession = (
  terms: ConcessionTerms,
  input: { row: ConcessionRow & Signed; holes: HoleResult[]; startHole: number; entryUnder: string },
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
 * What a press that judges a result, and does not approve it, leaves in `under`: the concession alone. A dispute, a reopening, and a
 * signature with others still to come end the entry kept under the scores and not the concession beneath them.
 */
export const concessionThroughAPress = async (matchId: string, row: ConcessionRow & Signed): Promise<string> =>
  concessionAlone({ ...row, under: await underStillKept(matchId, row) });

/** The line on both sides' cards and at the desk (`concessionBeneathWords`), or null. Nothing is read for it. */
export const concessionLine = (
  terms: ConcessionTerms,
  match: Parameters<typeof concessionBeneathWords>[0] & Signed,
  startHole: number,
  names: { a: string; b: string },
): string | null => (terms.cup || concessionUnder(match) === "" || isApproved(match, terms) ? null : concessionBeneathWords(match, startHole, names));

/** The history's line, once a write that set a concession aside or brought one back has landed. Nothing for any other write. */
export async function recordConcession(
  eventId: string,
  was: MatchOfTheSheet & { id: string; forfeitedBy: string },
  wrote: { holes: string; forfeitedBy?: string; absentSide?: string; under?: string },
  actor?: string,
): Promise<void> {
  if (concessionMoved(was, wrote) === null) return;
  const { startHole } = (await matchStartsFor(eventId))({ ...was, holes: wrote.holes });
  const line = concessionOnRecord(was, wrote, startHole);
  if (line) await logAudit(eventId, line.action, line.detail, { matchId: was.id, actor });
}

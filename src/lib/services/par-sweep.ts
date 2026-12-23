import "server-only";
import { prisma } from "../db";
import { purgeEvents } from "./purge";
import { golfBeganOn, closesAtFrom, holesEntered, parDeletionBegins, PLANS_THAT_DELETE } from "../domain/close-terms";

/**
 * A PAR TOURNAMENT CLOSES ON ITS OWN — the half of the Par terms that holds
 * whether or not anybody presses Complete (Ajay, 2026-09-29).
 *
 * The SECOND scheduled delete in the product, after `round-sweep.ts`, and
 * built the way that one explains: the thing that decides a row may be
 * destroyed is a column (`closesAt`), set once, and the delete repeats every
 * condition inside its own statement so nothing that changed in between — an
 * upgrade, a hold, a club found to predate the terms — can be run over.
 *
 * Two steps, run in this order by the daily cron:
 *   1. `stampParClocks` — the first time golf is SEEN on a Par tournament,
 *      write `closesAt`, fourteen days on. Once: it never touches a stamped row,
 *      so a score entered every week buys nothing.
 *   2. `sweepClosedPar` — delete what is due.
 */

/** Never touch more than this in one pass. */
const SWEEP_LIMIT = 200;

/**
 * The tournaments held to the Par terms — the same rule `wipesOnClose` states.
 *
 * NEVER ONE IN A LAPSED CLUB'S ARCHIVE (`archivedAt`, Ajay 2026-10-21). Its
 * club reads as Par from the day it lapsed, but those tournaments were never
 * Par's: the stamp below would have dated a season-long league's 14 days from
 * its first round, months ago, and the delete would have taken it the next
 * morning. The archive has its own twelve months (`services/club-archive.ts`).
 * In the WHERE, so the stamp and the delete both repeat it.
 */
const onParTerms = {
  shape: { not: "match" },
  archivedAt: null,
  organization: { subscription: { planTermsApply: true, plan: { in: PLANS_THAT_DELETE } } },
};

/** Has anything been played? Any card, any match hole or forfeit, any tie won or reported. */
async function resultRecorded(eventId: string): Promise<boolean> {
  const [cards, teamCards, matches, ties, reports] = await Promise.all([
    prisma.scorecard.findMany({ where: { eventId }, select: { strokes: true } }),
    prisma.teamScorecard.findMany({ where: { eventId }, select: { strokes: true } }),
    prisma.match.findMany({ where: { eventId }, select: { holes: true, forfeitedBy: true } }),
    prisma.bracketWinner.count({ where: { eventId } }),
    // A knockout result a player reported, even before anybody approves it.
    prisma.bracketReport.count({ where: { eventId } }),
  ]);
  return (
    ties > 0 ||
    reports > 0 ||
    cards.some((c) => holesEntered(c.strokes)) ||
    teamCards.some((c) => holesEntered(c.strokes)) ||
    matches.some((m) => holesEntered(m.holes) || m.forfeitedBy !== "")
  );
}

export async function stampParClocks(now: Date = new Date()): Promise<number> {
  const open = await prisma.event.findMany({
    where: { ...onParTerms, closesAt: null, status: { not: "completed" } },
    select: { id: true, stages: { select: { playedOn: true } }, organization: { select: { timeZone: true } } },
    take: SWEEP_LIMIT,
  });
  let stamped = 0;
  for (const e of open) {
    const seen = (await resultRecorded(e.id)) ? now : null;
    // The fourteen days are the CLUB's (P1, 22 Dec 2026): its day the golf began, and its midnight fourteen days on.
    const zone = e.organization?.timeZone ?? "";
    const began = golfBeganOn(
      e.stages.map((s) => s.playedOn),
      seen,
      zone,
      now,
    );
    if (!began) continue;
    // `closesAt: null` in the WHERE, so two overlapping passes cannot stamp
    // twice and a stamped clock is never moved.
    const r = await prisma.event.updateMany({
      where: { id: e.id, closesAt: null },
      data: { closesAt: closesAtFrom(began, zone) },
    });
    stamped += r.count;
  }
  return stamped;
}

export interface ParSweepResult {
  deleted: number;
  more: boolean;
}

export async function sweepClosedPar(now: Date = new Date()): Promise<ParSweepResult> {
  // Every condition, repeated in the delete itself for each row.
  const due = {
    ...onParTerms,
    closesAt: { not: null, lte: now },
    OR: [{ retainUntil: null }, { retainUntil: { lte: now } }],
  };
  const rows = await prisma.event.findMany({
    where: due,
    select: { id: true, closesAt: true, organization: { select: { timeZone: true } } },
    orderBy: { closesAt: "asc" },
    take: SWEEP_LIMIT + 1,
  });
  let deleted = 0;
  for (const r of rows.slice(0, SWEEP_LIMIT)) {
    /**
     * AND ONLY ONCE THE CLUB'S DELETION DAY HAS BEGUN (P1, 22 Dec 2026): the day the club was told, read by the one
     * rule that names it (`parDeletionBegins`). A clock stamped before the cure, mid-day, is never taken during the
     * club's day it fell in. Only ever keeps a row the WHERE above would have taken.
     */
    if (!r.closesAt || parDeletionBegins(r.closesAt, r.organization?.timeZone ?? "").getTime() > now.getTime()) continue;
    deleted += await purgeEvents({ id: r.id, ...due });
  }
  return { deleted, more: rows.length > SWEEP_LIMIT };
}

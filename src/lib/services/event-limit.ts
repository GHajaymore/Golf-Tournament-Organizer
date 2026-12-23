import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { limitCheck } from "../plans";
import { isFinished, isLaunched } from "../domain/lifecycle-state";
import { runsOverWeeks, type LongEventFacts } from "../domain/runs-over-weeks";
import { activeEvents, eventAllowanceFor, type EventAllowance } from "./limits";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "./round-cards";

/**
 * "ONE TOURNAMENT AT A TIME", ASKED WHERE A TOURNAMENT STARTS TO COUNT (ruling 6, 14 Dec 2026).
 *
 * A knockout or a league does not count (`runsOverWeeks`), so the plan's limit is asked in two places and no others:
 *
 *   `createWithinLimit`     a new tournament or a copy, when what is being made counts
 *   `longEventRefusal`      a long event's own change that would leave it one that counts: published with no bracket in it, its
 *                           last bracket gone once it is published, its league table off, its weekly sign-up off, or its rounds
 *                           deleted or moved to within a week (`changeWithinLimit` is the same question with the transaction
 *                           round it)
 *
 * Nothing else asks it, so a club over its limit for any reason can still score, finish and close what it has, and an event
 * that counts already is never asked again.
 *
 * TWO PRESSES AT ONCE: the count and the write are one transaction that holds the CLUB'S TURN, an advisory lock on the club,
 * so the second press counts what the first one made. Lock order, everywhere: the Event row first (`lockEventFirst`), then the
 * club's turn. A create has no row to lock and takes the turn alone. What the plan allows is read BEFORE the transaction: a
 * transaction stays on its own connection.
 */
type Answer<T> = { ok: true; value: T } | { ok: false; error: string };
type Write<T> = (db: Prisma.TransactionClient) => Promise<T>;

const TURN = { maxWait: 5_000, timeout: 15_000 } as const;

/** Said when another tournament of the club is being made, or started, this instant. */
const CLUB_BUSY_REFUSAL = "Another tournament of this club is being made right now. Try again in a moment.";

/** Takes the club's turn and counts. The plan's own sentence where one more would pass it, else null. */
async function overTheLimit(tx: Prisma.TransactionClient, allowance: EventAllowance): Promise<string | null> {
  const turn = `plan-limit:${allowance.organizationId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${turn}))`;
  const counted = await activeEvents(allowance.organizationId, tx);
  const asked = limitCheck(allowance.plan, "activeEvents", counted.length, allowance.overrides);
  return asked.allowed ? null : (asked.reason ?? "That would exceed your plan.");
}

/**
 * MAKE A TOURNAMENT, or refuse it in the plan's words with nothing made. A knockout or a league is never asked. `write` makes
 * the event AND its rounds on the client it is handed: what a knockout is depends on its rounds, so they land together.
 */
export async function createWithinLimit<T>(organizationId: string, making: LongEventFacts, write: Write<T>): Promise<Answer<T>> {
  const allowance = runsOverWeeks(making) ? null : await eventAllowanceFor(organizationId);
  if (!allowance) return { ok: true, value: await write(prisma) };
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Answer<T>> => {
        await tx.$executeRaw`SET LOCAL lock_timeout = '10s'`;
        const refusal = await overTheLimit(tx, allowance);
        if (refusal) return { ok: false, error: refusal };
        return { ok: true, value: await write(tx) };
      }, TURN),
    CLUB_BUSY_REFUSAL,
  );
}

/** One round, as the question reads it. */
type Round = { id: string; type: string; playedOn: string };

/** What a press would leave on the event. Left out, it stays as it is. `rounds` is worked out from the rounds there are NOW. */
export interface LongEventChange {
  leaguePoints?: string;
  attendanceMode?: string;
  /** The press that publishes it to players. */
  published?: true;
  rounds?: (now: Round[]) => Round[];
}

/** Publish's own words, where the event in the way of its one place is another one (ruling 14, 14 Dec 2026). */
export const NO_BRACKET_YET = "This knockout has no bracket yet. Add it, or finish your other tournament first.";

/** The allowance of the club whose event this is, read before the transaction that asks `longEventRefusal`. */
export async function allowanceOfEvent(eventId: string): Promise<EventAllowance | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  return event ? eventAllowanceFor(event.organizationId) : null;
}

/**
 * WOULD THIS CHANGE MAKE A LONG EVENT ONE THAT COUNTS, WITH NO ROOM FOR IT? The plan's sentence, or null. The caller holds the
 * event's lock (`lockEventFirst`) and has written nothing yet. A casual round (`match`) is no tournament and is never asked.
 */
export async function longEventRefusal(
  tx: Prisma.TransactionClient,
  allowance: EventAllowance | null,
  eventId: string,
  change: LongEventChange,
): Promise<string | null> {
  if (!allowance) return null;
  const now = await tx.event.findUnique({
    where: { id: eventId },
    select: { status: true, shape: true, leaguePoints: true, attendanceMode: true, stages: { select: { id: true, type: true, playedOn: true } } },
  });
  if (!now || now.shape === "match") return null;
  // A completed event never counts, whatever it is turned into.
  if (isFinished(now.status)) return null;
  const published = isLaunched(now.status);
  if (!runsOverWeeks({ ...now, published, rounds: now.stages })) return null;
  const left: LongEventFacts = {
    shape: now.shape,
    leaguePoints: change.leaguePoints ?? now.leaguePoints,
    attendanceMode: change.attendanceMode ?? now.attendanceMode,
    published: change.published ?? published,
    rounds: change.rounds ? change.rounds(now.stages) : now.stages,
  };
  if (runsOverWeeks(left)) return null;
  return overTheLimit(tx, allowance);
}

/**
 * ONE CHANGE TO AN EVENT, with the question above asked first, under the same locks. Refused, nothing is written. Where the
 * club has no limit to ask, the write is the transaction it always was and no lock is taken here; a write that takes the Event
 * lock itself (a change of tee policy, F-R6) is given the lock's limits and a busy lock is told in words.
 */
export async function changeWithinLimit<T>(eventId: string, change: LongEventChange, write: Write<T>): Promise<Answer<T>> {
  const allowance = await allowanceOfEvent(eventId);
  if (!allowance) {
    return refusedIfBusy(async (): Promise<Answer<T>> => ({ ok: true, value: await prisma.$transaction(async (tx) => write(tx), TURN) }), EVENT_BUSY_REFUSAL);
  }
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<Answer<T>> => {
        await lockEventFirst(tx, eventId);
        const refusal = await longEventRefusal(tx, allowance, eventId, change);
        if (refusal) return { ok: false, error: refusal };
        return { ok: true, value: await write(tx) };
      }, TURN),
    EVENT_BUSY_REFUSAL,
  );
}

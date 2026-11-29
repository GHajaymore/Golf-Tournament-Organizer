import "server-only";
import { prisma } from "../db";
import { clubToday, clubWallClock } from "../domain/club-clock";
import { fieldChangeAllowed, fieldFactsOf, lateEntryRound, type FieldChange, type FieldFacts, type FieldVerdict, type LastTeeTime } from "../domain/field-change";
import { roundDayOf } from "../domain/round-dates";
import { lastTeeTime, parseTeeSheet } from "../domain/tee-sheet";
import type { TournamentFacts } from "../domain/tournament-status";
import { zoneOfEvent } from "./club-clock";
import { tournamentFactsFor } from "./tournament-facts";
import { isPlayingRound } from "../stage-types";
import { roundLabel } from "../domain/round-label";

/**
 * THE SERVER'S DOOR TO THE ONE FIELD RULE (`domain/field-change.ts`).
 *
 * Every action that changes who is in the field asks this — `addSignup`,
 * `addMembersToEvent`, `removeSignup`, `removeSignups`, `approveSignup`,
 * `reinstateWithdrawn`, `placeInFlight`, `movePlayerToGroup`, `updateSignup`
 * and `importCsvSignups`, and the waiting list's own promotion
 * (`promoteFromWaitlist`, J12) — so a refusal has one spelling and the four lock
 * spellings those actions used (inline, `assertUnlocked`, `lockedRefusal`, the
 * confirmed-draw check) are gone from them. RETURNED, never thrown (state
 * machine J10): the person pressing is told something, and a production build
 * blanks a thrown message anyway.
 *
 * Here and not in `action-shared.ts`, where the design put it: the facts reader
 * builds the tournament's whole state (the event state, a cup's board), and
 * `action-shared` is the small module the services themselves import
 * (`waitlist`, `stroke-cut`, `group-keeping`) — putting the heavy reader inside
 * the light one would hand each of them the whole state builder and an import
 * cycle waiting to happen. The facts are the state machine's own
 * (`tournamentFactsFor`), told
 * the club's day, never the server's.
 */
export async function fieldFactsFor(eventId: string): Promise<FieldFacts | null> {
  // ONE instant, read in the club's zone for both the day and the wall clock,
  // so "today" and "now" cannot straddle midnight between two reads.
  const zone = await zoneOfEvent(eventId);
  const at = new Date();
  const facts = await tournamentFactsFor(eventId, clubToday(zone, at));
  if (!facts) return null;
  return fieldFactsOf(facts, { lastTee: await lastTeeFor(facts), now: clubWallClock(zone, at) });
}

/**
 * THE LAST PUBLISHED STARTING TIME OF THE ROUND A LATE ENTRANT WOULD START IN
 * (`lateEntryRound`), or null. Only a PUBLISHED sheet counts — a draft is the
 * organizer's, not a time anybody has been given (Rule 5.3a). The round's day
 * is its own `playedOn`, or the tournament's first day for the first round
 * when the round was never dated on its own.
 */
async function lastTeeFor(facts: TournamentFacts): Promise<LastTeeTime | null> {
  const round = lateEntryRound(facts);
  if (!round) return null;
  const stage = await prisma.stage.findUnique({
    where: { id: round.id },
    select: { teeSheet: true, teeSheetPublished: true, playedOn: true },
  });
  if (!stage?.teeSheetPublished) return null;
  const sheet = parseTeeSheet(stage.teeSheet ?? "");
  const time = sheet ? lastTeeTime(sheet) : null;
  const day = roundDayOf(stage.playedOn, facts.startOn);
  // The round's own label, the same one `playedRound` is read by, so the two compare.
  return time && day ? { round: round.label, day, time } : null;
}

/**
 * THE CLOSED PLAYING ROUNDS EACH OF THESE PLAYERS HOLDS NO CARD IN (B152-b, B152-c QA W2): the rounds he missed, by player,
 * labelled as the window labels them ("Round 1"). One reader for the audit line and for the question on Entries, so the
 * record and the screen name the same rounds. "A card" is a card with a score on it, as the board counts one.
 */
export async function closedRoundsMissedBy(eventId: string, playerIds: readonly string[]): Promise<Map<string, string[]>> {
  const [stages, cards] = await Promise.all([
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, position: true, closedAt: true } }),
    prisma.scorecard.findMany({ where: { eventId, playerId: { in: [...playerIds] } }, select: { playerId: true, stageId: true, strokes: true } }),
  ]);
  const played = new Map<string, Set<string>>();
  for (const c of cards) {
    if (!/[1-9]/.test(c.strokes)) continue;
    const set = played.get(c.playerId) ?? new Set<string>();
    set.add(c.stageId);
    played.set(c.playerId, set);
  }
  const closed = stages.filter((st) => isPlayingRound(st.type) && st.closedAt);
  return new Map(
    playerIds.map((id) => [id, closed.filter((st) => !played.get(id)?.has(st.id)).map((st) => roundLabel(stages, st.id) || "a round")]),
  );
}

/** The refusal in a sentence, or null when the change may be made. */
export async function fieldRefusal(eventId: string, change: FieldChange): Promise<string | null> {
  const v = await fieldVerdictFor(eventId, change);
  return v.ok ? null : v.says;
}

/**
 * THE WHOLE VERDICT — the refusal, or the change taken with what it leaves to
 * say (the unplaced flag, a round robin's matches drawn; J12, PR 7a). For an
 * action that tells the person pressing more than yes or no (`addSignup`).
 */
export async function fieldVerdictFor(eventId: string, change: FieldChange): Promise<FieldVerdict> {
  const facts = await fieldFactsFor(eventId);
  if (!facts) return { ok: false, scope: "field", says: "This tournament could not be found.", wayOut: { says: "Choose a tournament", href: "/" } };
  return fieldChangeAllowed(facts, change);
}

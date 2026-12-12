import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import { isLaunched } from "../domain/lifecycle-state";
import {
  tournamentStatus,
  setupFlowOf,
  playRefusalOf,
  locksFor,
  scopeLockOf,
  lockRefusalWords,
  addRoundLockOf,
  completionLockOf,
  type CorrectionFacts,
  type LockBy,
  type LockReader,
  type LockScope,
  type ScopeLock,
  type TournamentFacts,
  type TournamentStatus,
} from "../domain/tournament-status";
import type { SetupFlow } from "../domain/setup-flow";
import { lockFactsFor, readLockFacts, setupSideFactsFor, tournamentFactsFor, type LockDb } from "./tournament-facts";
import { todayForEvent } from "./club-clock";
import { getSession } from "../auth";

/**
 * WHAT A SCREEN ASKS OF A TOURNAMENT (state machine PR 3): its facts, read
 * once, and the machine's one answer about them — the step, the chip, the setup
 * steps, the one next action and its refusal, the locks and the warnings.
 *
 * Request-cached, so the layout's context bar and the dashboard beneath it ask
 * once between them. `today` is the club's day (`state.today`,
 * `todayForEvent`), never the server's — required, so the compiler lists every
 * caller the day the rule grows.
 */
export const tournamentStatusFor = cache(
  async (eventId: string, today: string): Promise<{ facts: TournamentFacts; status: TournamentStatus } | null> => {
    const facts = await tournamentFactsFor(eventId, today);
    return facts ? { facts, status: tournamentStatus(facts) } : null;
  },
);

/**
 * WHAT AN ACTION ASKS OF A TOURNAMENT (PR 4) — the same answer the screen
 * drew, on the club's own day. `launchTournament` and `setEventStatus` refuse
 * exactly what the dashboard's button refuses, in the same words, because they
 * read the same `refusals`.
 */
export async function tournamentStatusNow(eventId: string): Promise<{ facts: TournamentFacts; status: TournamentStatus } | null> {
  return tournamentStatusFor(eventId, await todayForEvent(eventId));
}

/**
 * MAY A SCORE BE ENTERED HERE — the machine's play refusal (`refusals.play`,
 * through `playRefusalOf`), for every door into scoring: the console's score
 * entry, the five round-code saves, keeping a group's card and a reported tie.
 *
 * It replaces `playRefusalFor`, which counted its own four tables for "has
 * anybody played" and so differed from the machine's `hasResult` on a forfeit,
 * a match card and a winner recorded with no knockout round (D2).
 *
 * COSTS ONE READ ONCE LAUNCHED, which is every save on the course: a launched
 * tournament is never refused, so the rounds are not read for one. Before
 * launch — the rare case — the rounds come from the facts' own batch.
 *
 * WHAT THAT RARE CASE COSTS, said plainly: a tournament under way but never
 * launched (the D2 population — play let through because it had begun) pays
 * the WHOLE setup-side batch (`readCore`: about fourteen grouped queries, the
 * card check and, with a round off a handicap, the tee read) on EVERY save,
 * where `playRefusalFor` paid four `findFirst`s. Accepted rather than given a
 * narrower read of its own, because a second read of "has anybody played" is
 * exactly the copy D2 was; the population only shrinks (every tournament
 * begun since the gate must launch before its first score), and launching it
 * takes every save back to the one read above. If a club ever plays a whole
 * day unlaunched and the saves slow, the fix is to launch it, or to give
 * `readCore` a rounds-only mode — not a private rule here.
 */
export async function playRefusedBecause(eventId: string): Promise<string | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { status: true } });
  if (!event) return null;
  if (isLaunched(event.status)) return playRefusalOf({ status: event.status, rounds: [] });
  const facts = await setupSideFactsFor(eventId);
  return facts ? playRefusalOf(facts) : null;
}

/**
 * THE SETUP RAIL for a set-up screen — the machine's setup steps drawn as the
 * rail, its footer and the checklist read them (`setupFlowOf`). It replaces
 * `setupFlowFor`, which drew the rail from the setup flow's own rules, so a
 * medal with no flights sat at "Now: Flights" while Launch worked (D1).
 *
 * Null for a casual round, which has nothing to set up, and for a tournament
 * that does not exist.
 */
export async function setupRailFor(eventId: string): Promise<SetupFlow | null> {
  const facts = await setupSideFactsFor(eventId);
  return facts ? setupFlowOf(facts) : null;
}

/**
 * THE LOCK ON ONE SCOPE, as the machine states it (`locksFor`, PR 5a) — for a
 * screen's `ScopeLockBanner` and for the action behind it. Read NARROWLY since
 * PR 5b (`lockFactsFor`: the row, the rounds' kinds, and results only where a
 * lock turns on them), because a server action is its own request and the
 * screen's cached batch is not there to share; the banner reads the same
 * narrow facts, so the banner and the refusal are one answer.
 */
export async function scopeLockFor(eventId: string, scope: LockScope): Promise<ScopeLock | null> {
  const facts = await lockFactsFor(eventId);
  return facts ? scopeLockOf(locksFor(facts), scope) : null;
}

/** A refused structural change: the sentence, and the lock it came from for the screen to draw. */
export interface LockRefusal {
  ok: false;
  error: string;
  lock: ScopeLock;
}

/** Who is pressing, for the refusal's words: the Organizer, or anybody else. */
async function readerNow(): Promise<LockReader> {
  const session = await getSession();
  return session?.role === "admin" ? "organizer" : "staff";
}

/**
 * REFUSE A CHANGE TO A LOCKED SCOPE — RETURNED, NEVER THROWN (J10, PR 5a; every
 * remaining site in PR 5b).
 *
 * It replaces `assertUnlocked`, now deleted. That THREW, and a throw inside a
 * transition is "This screen didn't load" — in production Next blanks a thrown
 * message anyway — so a press on a screen drawn before the lock (another tab
 * launched the tournament) took the whole screen down. This RETURNS
 * `{ ok: false, error, lock }`: the reason and the way out in words
 * (`lockRefusalWords`, which knows whether the presser can take that way out),
 * and the lock itself, so the screen can catch up with it (`useAction`).
 *
 * `what` finishes the way out — "… Make a committee correction to change teams."
 *
 * `except`: the locks this press is the WAY OUT of, and so must not be refused
 * by. Confirming or reopening the draw and renaming a flight ask the flights
 * scope `except: ["draw"]` — a confirmed draw locks moving a player, not the
 * button that reopens it.
 */
export async function refuseIfLocked(
  eventId: string,
  scope: LockScope,
  what: string,
  opts: { except?: readonly LockBy[] } = {},
): Promise<LockRefusal | null> {
  const lock = await scopeLockFor(eventId, scope);
  if (!lock || opts.except?.includes(lock.by)) return null;
  return { ok: false, error: lockRefusalWords(lock, what, await readerNow()), lock };
}

/** The scope's lock for a screen, read COMPLETION-ONLY (`completionLockOf`): what a live league's draw control draws. */
export async function completionLockFor(eventId: string, scope: LockScope): Promise<ScopeLock | null> {
  const facts = await lockFactsFor(eventId);
  return facts ? completionLockOf(locksFor(facts), scope) : null;
}

/**
 * REFUSE WORK ON A COMPLETED TOURNAMENT ONLY (B115) — returned, never thrown, in the words `refuseIfLocked` uses.
 * For what a live tournament does all season: drawing a league week asks `sides` here and is never refused by launch.
 */
export async function refuseIfCompleted(
  eventId: string,
  scope: LockScope,
  what: string,
  /**
   * ASKED ON A TRANSACTION (B124): the re-check a write makes inside its own transaction, after the event row is locked,
   * when the tournament may have been completed since the first look. Read fresh on that client, never from the
   * request's cache (which would repeat the first answer). The same rule and the same words either way.
   */
  db?: LockDb,
): Promise<LockRefusal | null> {
  let lock: ScopeLock | null;
  if (db) {
    const facts = await readLockFacts(eventId, db);
    lock = facts ? completionLockOf(locksFor(facts), scope) : null;
  } else {
    lock = await completionLockFor(eventId, scope);
  }
  return lock ? { ok: false, error: lockRefusalWords(lock, what, await readerNow()), lock } : null;
}

/**
 * NO SCORE WRITE ON A COMPLETED TOURNAMENT (WA-7, the Golf Pro's ruling on Rule 20.2e): the ONE check every writer of a
 * score asks — the stroke card sink (`writeScorecard`), the match taps, result and card, a side's card, and both imports.
 * The sentence, or null while the tournament is live; Reopen is the way out. A caller RETURNS or THROWS it as its own
 * shape does, so the refusal is said where the press was.
 *
 * It is the ONE check for every RESULT writer, not only a stroke: a knockout's winner and margin, a report's approval, a
 * dispute, a reopen, an approval, a disqualification (Rule 20.2e: the result is final, Reopen is the way back). `what` is
 * the press in words ("record a tie's result") and defaults to the card. `every-score-writer-asks-the-completed-lock`
 * enumerates the writers from source. The money LEDGER never asks it (`docs/claude/lock-scopes.md`).
 */
export async function refuseScoreWriteIfCompleted(eventId: string, what: string = "correct a card", /** Asked again under the Event lock, on that transaction. */ db?: LockDb): Promise<string | null> {
  return (await refuseIfCompleted(eventId, "rounds", what, db))?.error ?? null;
}

/**
 * ADDING A ROUND asks one rule for both doors — the round card's Add and the
 * described tournament (`applySetupProposal`) — and that rule refuses only a
 * completed tournament (TD ruling, 5a review; `addRoundLockOf`).
 */
export async function refuseIfAddingARoundIsLocked(eventId: string): Promise<LockRefusal | null> {
  const facts = await lockFactsFor(eventId);
  const lock = facts ? addRoundLockOf(locksFor(facts)) : null;
  return lock ? { ok: false, error: lockRefusalWords(lock, "add a round", await readerNow()), lock } : null;
}

/**
 * WHAT A SCREEN'S BANNER DRAWS (PR 5b): the locks on the scopes its controls
 * ask, in that order, and the committee correction if one is open on any of
 * them — so the banner can say the scope is open for a correction, and offer
 * Done. Null facts (no tournament) draws nothing.
 */
export async function screenLocksFor(
  eventId: string,
  scopes: readonly LockScope[],
): Promise<{ locks: ScopeLock[]; correction: CorrectionFacts | null }> {
  const facts = await lockFactsFor(eventId);
  if (!facts) return { locks: [], correction: null };
  const all = locksFor(facts);
  const locks = scopes.map((s) => scopeLockOf(all, s)).filter((l): l is ScopeLock => l !== null);
  const correction = facts.correction && scopes.includes(facts.correction.scope) ? facts.correction : null;
  return { locks, correction };
}


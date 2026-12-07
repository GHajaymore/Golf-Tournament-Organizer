import "server-only";
import { prisma } from "../db";
import { clubToday } from "../domain/club-clock";
import { cardsNotFinal, cutsMadeAfter } from "../domain/cut-ready";
import {
  acrossRounds,
  handicapMoves,
  recomputedLine,
  rescoreWords,
  roundChangeAllowed,
  roundChangeFactsOf,
  roundRefusals,
  type PricedPlayer,
  type RoundChangeAsk,
  type RoundChangeRound,
  type RoundVerdict,
} from "../domain/round-change";
import type { TournamentFacts } from "../domain/tournament-status";
import { logAudit } from "./action-shared";
import { zoneOfEvent } from "./club-clock";
import { enteredCardCount } from "./round-cards";
import { freezeRoundHandicaps, roundHandicapsFor } from "./round-handicap";
import { roundsWithResultIn, tournamentFactsFor } from "./tournament-facts";
import { refuseIfCompleted } from "./tournament-status";
import { effectiveScoreStatus } from "./tournament";
import { storedMatchIsOver } from "../domain/match";
import { reviewsScores } from "../tournament-shape";
import { allowsAutoConfirm, cleanSettings, SIGN_OFF_CARDS_IN_REFUSAL, signOffWaitingRefusal, type SignOffDoor } from "../tournament-settings";

/**
 * THE SERVER'S DOOR TO THE ONE ROUNDS-AND-FORMAT RULE (`domain/round-change.ts`,
 * J12, state machine PR 7b).
 *
 * Every action that changes a round's allowance, split, basis, tees, format,
 * existence or day asks this — `setStageAllowance`, `setStageAllowanceWeights`,
 * `setStageScoringBasis`, `setStageCourse`, `setEventDefaultTee`,
 * `setFlightTee`, `setPlayerTee`, `setStageFormat`, `setStageHoles`, `removeStage`,
 * `setStagePlayedOn`, `setStageDeadline` and `dateUndatedRounds` — in place of
 * the setup lock, so a refusal has one spelling and is RETURNED, never thrown
 * (state machine J10).
 *
 * AND IT DOES THE "RECOMPUTE AND LOG" (panel item 10) for the allowance, split
 * and basis through the resolvers the board already prices with, never a second
 * copy: the round's playing handicaps are read before and after through
 * `roundHandicapsFor` (the same `playingHandicapPartsInRound` every card is
 * scored off), which takes the allowance of the FROZEN exact Course Handicap —
 * no current index is read for a frozen player — and what moved goes in Recent
 * changes. A tee or course change after play is REFUSED, never re-frozen
 * (option C, 8 Nov: the index a round was frozen with is not stored).
 *
 * The facts are the state machine's own (`tournamentFactsFor`), told the club's
 * day, never the server's.
 */
export async function roundsFactsFor(eventId: string): Promise<(Pick<TournamentFacts, "status" | "rounds"> & { cutsMade: Set<string> }) | null> {
  const [facts, stages] = await Promise.all([
    tournamentFactsFor(eventId, clubToday(await zoneOfEvent(eventId))),
    // The rounds a cut has been made out of — `cutsMadeAfter`, the one answer (`cutHasBeenMade`).
    prisma.stage.findMany({ where: { eventId }, select: { id: true, position: true, type: true, format: true, cutEnabled: true, cutMadeAt: true, closedAt: true } }),
  ]);
  return facts ? { status: facts.status, rounds: facts.rounds, cutsMade: cutsMadeAfter(stages) } : null;
}

const NOT_FOUND = "That round isn’t in this tournament.";

/** A refusal, as every one of these actions returns it. */
export interface RoundRefusal {
  ok: false;
  error: string;
}

/** The server asking before it re-scores: how many cards, and the confirm's words. */
export interface RoundAsk {
  ok: false;
  needsConfirm: true;
  cards: number;
  says: string;
}

/** A term change about to be made after play: the round, its playing handicaps before, and its cards. */
export interface Rescore {
  stageId: string;
  label: string;
  cards: number;
  /** Null where a side shares one ball and only the side has a playing handicap (`RoundHandicapView.playing`). */
  before: PricedPlayer[] | null;
}

/** The round's verdict on one change, with the round it judged. */
export async function roundVerdictFor(eventId: string, stageId: string, ask: RoundChangeAsk): Promise<{ verdict: RoundVerdict; round: RoundChangeRound } | null> {
  const facts = await roundsFactsFor(eventId);
  const one = facts ? roundChangeFactsOf(facts, String(stageId), facts.cutsMade) : null;
  return one ? { verdict: roundChangeAllowed(one, ask), round: one.round } : null;
}

/**
 * EVERY ROUND'S REFUSAL OF ONE CHANGE, read once (`roundRefusals`): what a
 * screen draws a control from BEFORE it is pressed — Score entry's Tees and
 * Played at — so it is never offered and then refused. The action reads its
 * own round out of the same map (`roundRefusal`), so the two cannot disagree.
 */
export async function roundRefusalsFor(eventId: string, ask: RoundChangeAsk): Promise<Map<string, string>> {
  const facts = await roundsFactsFor(eventId);
  return facts ? roundRefusals(facts, ask, facts.cutsMade) : new Map();
}

/** The refusal in a sentence, or null when the change may be made (or the round is not this tournament's — the action says that itself). */
export async function roundRefusal(eventId: string, stageId: string, ask: RoundChangeAsk): Promise<string | null> {
  return (await roundRefusalsFor(eventId, ask)).get(String(stageId)) ?? null;
}

/**
 * A change that reaches every round (`acrossRounds`): its refusal in a
 * sentence, or null. The action asks it (`setEventDefaultTee`, `setFlightTee`,
 * `setPlayerTee`), and Tournament details draws Played from with it before it
 * is pressed.
 */
export async function acrossRoundsRefusal(eventId: string, ask: Extract<RoundChangeAsk, { kind: "field-tees" | "day" }>): Promise<string | null> {
  const facts = await roundsFactsFor(eventId);
  if (!facts) return null;
  const v = acrossRounds(facts, ask, facts.cutsMade);
  return v.ok ? null : v.says;
}

export interface SignOffState {
  /** The refusal and its kind (the tournament is completed, a round has cards in it, or results wait), or null while the setting may change. */
  door: SignOffDoor | null;
  /** Open (not shut) and at least one round already has cards: a change applies from the next card only. */
  between: boolean;
}

/**
 * MAY WHO SIGNS OFF A RESULT CHANGE NOW (Golf Product Lead, 7 Dec 2026): the ONE reader both the action
 * (`saveTournamentSettings`) and the screen (Players & scoring, drawn shut) ask, so a control is never offered and then refused.
 * Read fresh from the rows, never from the client.
 *
 *   completed  the tournament is final; Reopen is the way (`refuseIfCompleted`, the rounds scope read completion-only).
 *   cards      a round that is NOT closed has a result in it (`roundsWithResultIn`, the one rule for "has a card come in":
 *              a drawn match nobody has played is not a card).
 *   waiting    a result anywhere in the event waits for a signature: a finished match still pending (`effectiveScoreStatus`,
 *              as the review queue reads it) or a card not yet final (`cardsNotFinal`, as the cut and the close read it).
 *
 * Free before the first card, and between rounds once every round with cards is closed and nothing waits. A signed-off
 * result is never read, so never touched. Not a lock scope (docs/claude/lock-scopes.md): it follows the open round and the
 * waiting list, which no scope names, and a committee correction is not the way out.
 */
export async function signOffSettingsState(eventId: string): Promise<SignOffState> {
  const done = await refuseIfCompleted(eventId, "rounds", "change who signs off a result");
  if (done) return { door: { why: "completed", says: done.error }, between: false };

  const [event, stages, withResult] = await Promise.all([
    prisma.event.findUnique({ where: { id: eventId } }),
    prisma.stage.findMany({ where: { eventId }, select: { id: true, closedAt: true } }),
    roundsWithResultIn(eventId),
  ]);
  if (!event) return { door: null, between: false };
  if (stages.some((s) => s.closedAt === null && withResult.has(s.id))) {
    return { door: { why: "cards", says: SIGN_OFF_CARDS_IN_REFUSAL }, between: false };
  }

  // A casual round puts nothing up for review (`reviewsScores`), so nothing in one waits on a signature.
  if (reviewsScores(event.shape)) {
    const autoConfirm = allowsAutoConfirm(cleanSettings(event));
    const [matches, cards, field] = await Promise.all([
      prisma.match.findMany({ where: { eventId, scoreStatus: "pending" }, select: { holes: true, forfeitedBy: true, scoreStatus: true, scoredAt: true } }),
      prisma.scorecard.findMany({ where: { eventId }, select: { playerId: true, status: true, strokes: true } }),
      prisma.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } }),
    ]);
    const inField = new Set(field.map((p) => p.id));
    const waitingMatches = matches.filter((m) => storedMatchIsOver(m) && effectiveScoreStatus(m, autoConfirm) === "pending").length;
    const waitingCards = cardsNotFinal(cards.filter((c) => inField.has(c.playerId)), !autoConfirm).pending.length;
    const waiting = waitingMatches + waitingCards;
    if (waiting > 0) return { door: { why: "waiting", says: signOffWaitingRefusal(waiting) }, between: false };
  }
  return { door: null, between: withResult.size > 0 };
}

/** The refusal in a sentence, or null while it may change. */
export async function signOffSettingsRefusal(eventId: string): Promise<string | null> {
  return (await signOffSettingsState(eventId)).door?.says ?? null;
}

/**
 * BEFORE A TERM OF ONE ROUND IS CHANGED (its allowance, split or basis):
 * refused in words; or, after scores and not yet confirmed, ASKED — with
 * the Golf Pro's sentence and the count of cards; or taken, carrying what the
 * recompute will need. Asked only when the value actually changes: re-saving
 * the same figure re-scores nothing, and a question on a no-op teaches an
 * organizer to click through the one that matters.
 */
export async function beforeTermChange(
  eventId: string,
  stageId: string,
  ask: Extract<RoundChangeAsk, { kind: "allowance" }>,
  opts: { changed: boolean; force: boolean },
): Promise<{ refused: RoundRefusal } | { asked: RoundAsk } | { go: Rescore | null }> {
  if (!opts.changed) return { go: null };
  const r = await roundVerdictFor(eventId, stageId, ask);
  if (!r) return { refused: { ok: false, error: NOT_FOUND } };
  if (!r.verdict.ok) return { refused: { ok: false, error: r.verdict.says } };
  if (r.verdict.warn !== "rescore") return { go: null };
  const cards = await enteredCardCount(eventId, stageId);
  if (!opts.force) return { asked: { ok: false, needsConfirm: true, cards, says: rescoreWords([r.round.label], cards) } };
  return { go: { stageId, label: r.round.label, cards, before: await pricedRound(eventId, stageId) } };
}

/**
 * EVERY PLAYER'S PLAYING HANDICAP IN THE ROUND, as the round's handicap list
 * prices it (`roundHandicapsFor`) — frozen first, so a scored round is read off
 * what its cards are being priced off: `freezeRoundHandicaps` writes only where
 * nothing is frozen yet (a player confirmed since the first card, exactly as the
 * next card write would), and the list prefers the frozen exact figure to
 * everything. Null for a round whose side shares one ball: only the side has a
 * playing handicap there.
 */
async function pricedRound(eventId: string, stageId: string): Promise<PricedPlayer[] | null> {
  await freezeRoundHandicaps(eventId, stageId);
  const views = await roundHandicapsFor(eventId, stageId);
  if (views.some((v) => v.playing === null)) return null;
  return views.map((v) => ({ playerId: v.playerId, figure: v.playing ?? v.handicap }));
}

/**
 * AFTER THE TERM IS CHANGED: read the round again through the same resolver,
 * and write what moved in Recent changes. Nothing to do for a change that was
 * not made after play. Nothing is thawed or re-frozen here.
 */
export async function afterTermChange(eventId: string, rescore: Rescore | null, what: string): Promise<void> {
  if (!rescore) return;
  const after = await pricedRound(eventId, rescore.stageId);
  const moves = rescore.before && after ? handicapMoves(rescore.before, after) : null;
  await logAudit(eventId, "round.recomputed", recomputedLine(what, [rescore.label], rescore.cards, moves));
}

import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { loadEventState, loadEventStateUncached, settingsOf, standingAfterRound } from "./tournament";
import type { LockDb } from "./tournament-facts";
import { allowsAutoConfirm } from "../tournament-settings";
import {
  cardsTakenOutAsk, cardsThatStay, cutAgainst, cutBlockers, cutBlockedSentence, cutIsMadeByTheDraw, cutNotMadeWords, cutRuleOf, cutFeederOf, cutsToMakeAgain, finishFirstWords,
  hasAnyStroke, nobodyToCutWords, nothingToCutOn, roundsToFinishFirst, shortCardsAsk, shortForTheCut, type CountedRound,
} from "../domain/cut-ready";
import { holesToComplete } from "../domain/completed-round";
import { holeReturned, returnedRound } from "../domain/stroke-agg";
import { cutFieldOf, type CutMoment } from "../domain/cut-field";
import { everyRoundCounts } from "../domain/league-of";
import {
  strokeCutOutcome,
  cutLineRows,
  cutTieRuleOf,
  cutTieDecisionsOf,
  type CutRule,
  type CutOutcome,
  type CutTie,
} from "../domain/cut";
import { isPlayingRound, isIndividualStrokeRound } from "../stage-types";
import { holesPlayed } from "../domain/handicap";
import { cardKey } from "../domain/save-order";
import { blankCardFrom, cardsLeaveTheirNumber, nobodyWroteOn } from "./save-order";
import { logAudit } from "./action-shared";
import { roundLabel, roundKicker } from "../domain/round-label";
import { divisionFollowsTheCut, madeTheCutAndLeft, roundsDrawn } from "./cut-record";

/**
 * THE STROKE-PLAY CUT, APPLIED — Ajay's decisions of 2026-09-26.
 *
 * A cut was configurable on a stroke round ("cuts to top 16", printed on the
 * rules sheet) and never applied: `generateCutRound` builds a round only from a
 * round-robin feeder. So in a 36-hole championship every player cut after
 * round 1 was offered a round 2 card, and entering one put them back on the
 * board. Found walking the seeded Club Championship as a player who missed the
 * cut: Today offered "Start my card" for round 2.
 *
 * Two decisions: the cut is applied when the round it is taken out of is
 * closed ("This round is finished"), and players level on the last place ALL go
 * through ("top 16 and ties") — since 2026-10-23 the default of three, the
 * organizer choosing per cut between that, a play-off and a countback
 * (`strokeCutOutcome`). A tie the chosen rule leaves to the committee holds the
 * cut until it is recorded (`strokeCutJudged`).
 *
 * NOT by completing the tournament, which this comment used to claim and the
 * code never did. Ajay confirmed on 2026-10-05 that it should not: a cut is
 * made between rounds, by the committee, after every card is approved — and
 * since that day closing the round is refused until they are
 * (`strokeCutJudged`), with the dashboard asking for it once they are
 * (`roundReadyForCut`).
 *
 * Applied the way the round-robin path already does it: every survivor gets an
 * empty, playable card for the next round, and nobody else does — so the field
 * of the round is exactly who the cut let through. Re-closing after a
 * correction re-applies it: new survivors get a card, and an EMPTY card left
 * with a player who no longer survives is removed. A card with strokes on it
 * is not — that player was told they had made it and played on it, and taking
 * their round away is the committee's to deal with. A player who made it and has
 * since withdrawn keeps their place, card and all (`madeTheCutAndLeft`, 12 Dec 2026).
 *
 * The FIRST cut into a round is different (2026-10-14): nobody has been told
 * they made anything, so a card somebody started before the round before was
 * closed is taken out with the rest, its holes written to Recent changes.
 * `Stage.cutMadeAt` records the first cut, which is how the two are told apart.
 */

type StageRow = {
  id: string;
  position: number;
  type: string;
  format: string;
  holes: number;
  description: string;
  cutEnabled: boolean;
  cutScope: string;
  cutMode: string;
  cutCount: number;
  cutPercent: number;
  cutMadeAt: Date | null;
  cutTies: string;
  cutTieDecisions: string;
  closedAt: Date | null;
};

const STAGE_SELECT = {
  id: true,
  position: true,
  type: true,
  format: true,
  holes: true,
  description: true,
  cutEnabled: true,
  cutScope: true,
  cutMode: true,
  cutCount: true,
  cutPercent: true,
  cutMadeAt: true,
  cutTies: true,
  cutTieDecisions: true,
  closedAt: true,
} as const;

/**
 * What a player calls a round: the organizer's own name for it, else the
 * number from `roundLabel` — the one count in the app, which does not count a
 * cut as a round. Never `position + 1` (see `round-number-source.test.ts`).
 */
function nameOf(all: readonly StageRow[], s: StageRow): string {
  // `roundKicker`: the description only where it reads as a NAME. Every round
  // is added carrying its type's blurb as its description, so "the organizer's
  // own name, else the number" was always the blurb — "didn't play The field
  // plays the round and returns cards; …" under every missed cut (2026-10-04).
  return roundKicker(s.description, roundLabel(all, s.id) || "the round before");
}

/** A round whose scores are individual stroke cards — the only kind this cuts. */
const individualStroke = (s: StageRow): boolean => isIndividualStrokeRound(s);

/** Shared with the dashboard's preview of the cut — see `cutRuleOf`. */
const ruleOf = (next: StageRow): CutRule => cutRuleOf(next);

/** A stroke cut, worked out: who goes through, between which rounds, on what state. */
interface StrokeCutOutcome {
  outcome: CutOutcome;
  feeder: StageRow;
  next: StageRow;
  all: StageRow[];
  state: NonNullable<Awaited<ReturnType<typeof loadEventState>>>;
  /** Everybody's name, by id, for the sentences. */
  names: Map<string, string>;
}

/** The playing round after `feeder`, if its field is decided by a stroke cut out of it. */
async function cutRoundAfter(
  eventId: string,
  feederId: string,
  db: LockDb,
): Promise<{ feeder: StageRow; next: StageRow; all: StageRow[] } | null> {
  const all = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: STAGE_SELECT });
  const rounds = all.filter((s) => isPlayingRound(s.type));
  const i = rounds.findIndex((s) => s.id === feederId);
  const feeder = rounds[i];
  const next = rounds[i + 1];
  if (!feeder || !next || !next.cutEnabled) return null;
  if (!individualStroke(feeder) || !individualStroke(next)) return null;
  return { feeder, next, all };
}

/**
 * WHY THE CUT OUT OF `feederId` CANNOT BE MADE YET, or null when it can (or
 * when there is no cut to make).
 *
 * Ajay, 2026-10-05: "Cut can't be final unless organizer approve all cards and
 * approve the Cut." Closing the round IS approving the cut — it is the act that
 * makes it — so `setRoundClosed` asks this first and refuses to close while any
 * card in the round is not yet a result: awaiting the committee's approval, not
 * returned, or disputed. Refused rather than closed-without-a-cut, because a
 * closed feeder is what `strokeCutField` reads as "the cut has been made", and
 * a round closed with no cut applied would hand the next round an empty field.
 *
 * Here, beside `applyStrokeCut`, so the rule lives where the cut is made and a
 * second door into closing a round cannot forget it.
 *
 * Asked on `db`, the transaction that closes the round under the event's lock, so
 * the cards it judges are the cards the round is closed on.
 *
 * With the refusal: whether a tie is all that holds it, an earlier round to finish first, what has to be asked, and the cut.
 */
export interface StrokeCutJudged {
  refusal: string | null;
  tied: boolean;
  /** The first of the earlier rounds the refusal names, for the link beside it. */
  finishFirst: { id: string; name: string } | null;
  made: StrokeCutOutcome | null;
  /**
   * What making this cut for the first time would do that nobody has been told, in words, or "": the press that makes it asks
   * this first. A cut made again was answered the first time.
   */
  ask: string;
}

/** The refusal, and the cut it was judged on where the judging got that far: one read of the tournament for both. */
export async function strokeCutJudged(eventId: string, feederId: string, db: LockDb = prisma): Promise<StrokeCutJudged> {
  const none = { refusal: null, tied: false, finishFirst: null, made: null, ask: "" };
  const pair = await cutRoundAfter(eventId, feederId, db);
  if (!pair) return none;
  const event = await db.event.findUnique({ where: { id: eventId } });
  if (!event) return none;
  const staffApproves = !allowsAutoConfirm(settingsOf(event));
  /**
   * ONLY THE FIELD'S CARDS (2026-10-09). A disqualified or withdrawn player's
   * card stays on the record but is nobody's result: walked on a 120-player
   * championship, a player DQ'd for not holding out kept the cut waiting on
   * "1 card needs your approval" — her twelve holes — while the dashboard,
   * counting the confirmed field through `roundProgress`, said 117 of 119
   * were in. Same field as the dashboard now, so the two cannot disagree.
   */
  const field = new Set(
    (await db.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } })).map((p) => p.id),
  );
  const cards = (
    await db.scorecard.findMany({
      where: { eventId, stageId: feederId },
      select: { status: true, strokes: true, playerId: true },
    })
  ).filter((c) => field.has(c.playerId));
  const blockers = cutBlockers(cards, staffApproves);
  const finished = !!pair.feeder.closedAt;
  const feederName = nameOf(pair.all, pair.feeder);
  if (blockers.total > 0) return { ...none, refusal: cutBlockedSentence(blockers, feederName, finished) };
  /**
   * AND A TIE FOR THE LAST PLACE THE COMMITTEE HAS NOT SETTLED (2026-10-23).
   * Under a play-off, or a countback that could not separate them, the cut
   * waits for the committee to record who went through — refused rather than
   * made with a pick, so nobody in the tie is ever told they are out.
   */
  const read = await strokeCutRead(eventId, pair, db);
  if (!read) return none;
  const { made, state } = read;
  const name = (s: { id: string }) => nameOf(pair.all, pair.all.find((r) => r.id === s.id)!);
  const counted = state.strokeRounds.slice(0, state.strokeRounds.findIndex((r) => r.id === feederId) + 1);
  const scored = await db.scorecard.findMany({
    where: { eventId, stageId: { in: counted.map((r) => r.id) }, playerId: { in: [...field] } },
    select: { stageId: true, playerId: true, strokes: true },
  });
  const played = (id: string) => scored.some((c) => c.stageId === id && hasAnyStroke(c.strokes));
  // Before the tie, which is worked out on the same rounds (H7 F2, F5): a round of the total still open is finished first.
  const toMakeAgain = cutsToMakeAgain(pair.all);
  const earlier = roundsToFinishFirst(counted, feederId, {
    played,
    missingOneCosts: state.strokeRankingBasis !== "stableford" || everyRoundCounts(event),
    cutToMakeAgain: toMakeAgain,
  });
  if (earlier.length > 0) {
    const says = finishFirstWords(earlier.map(name), feederName, !earlier.some((r) => toMakeAgain.has(r.id)));
    return { ...none, refusal: says, finishFirst: { id: earlier[0].id, name: name(earlier[0]) }, made };
  }
  // Nor off scores nobody could be given strokes for: the reason is the card's, and not a round somebody has to finish.
  if (state.boardWaits) return { ...none, refusal: state.boardWaits };
  if (made && made.outcome.undecided.length > 0) {
    return { ...none, refusal: cutTieRefusal(made.outcome.undecided, made.names, feederName, finished), tied: true, made };
  }
  // A round that was stopped, and is counted all the same (`shortForTheCut`): the app cannot tell, so it names who it costs.
  // Closed as it is stored: the state reads the round being finished as closed already.
  const shut = (id: string) => pair.all.some((r) => r.id === id && r.closedAt);
  const rounds: CountedRound[] = counted.map((r) => ({ id: r.id, name: name(r), closed: shut(r.id), played: played(r.id) }));
  const on = rounds[rounds.length - 1];
  const holesIn = (roundId: string, playerId: string) => {
    const card = scored.find((c) => c.stageId === roundId && c.playerId === playerId);
    return card ? (JSON.parse(card.strokes) as unknown[]).filter(holeReturned).length : 0;
  };
  const owed = new Map(counted.map((r) => [r.id, holesToComplete(r)]));
  const short = shortForTheCut(rounds, state.strokeStandings.filter((s) => !s.ranked && !s.missedCut).map((s) => s.player.id), {
    started: (r, p) => holesIn(r, p) > 0,
    returned: (r, p) => returnedRound(holesIn(r, p), owed.get(r) ?? 1, { stableford: state.strokeRankingBasis === "stableford" }),
  });
  if (!made) {
    // Nobody to place. With no score anywhere there is nothing to say but that the cut waits (`strokeCutNotMade`).
    const round = [...rounds].sort((a, b) => short.filter((s) => s.round.id === b.id).length - short.filter((s) => s.round.id === a.id).length)[0];
    if (short.length === 0) return none;
    return { ...none, refusal: nobodyToCutWords(round, on, nameOf(pair.all, pair.next)), finishFirst: { id: round.id, name: round.name } };
  }
  if (pair.next.cutMadeAt) return { ...none, made };
  const named = (id: string) => made.names.get(id) ?? "A player";
  // A first cut takes out every card of a player it leaves out, scored or not (`applyStrokeCut`): the scored ones are asked about.
  const held = await db.scorecard.findMany({ where: { eventId, stageId: pair.next.id }, select: { playerId: true, strokes: true } });
  const takenOut = cardsTakenOutAsk(cutAgainst(made.outcome, held).stay.map(named), nameOf(pair.all, pair.next));
  return { ...none, made, ask: [shortCardsAsk(short.map((s) => ({ name: named(s.playerId), round: s.round })), on), takenOut].filter(Boolean).join(" ") };
}

/** "Ann", "Ann and Bob", "Ann, Bob and Cy". */
export function listOf(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** What the organizer is told when a cut waits on a tie — said where they pressed. */
export function cutTieRefusal(undecided: readonly CutTie[], names: ReadonlyMap<string, string>, feederName: string, alreadyClosed: boolean): string {
  const t = undecided[0];
  const who = listOf(t.playerIds.map((id) => names.get(id) ?? "A player"));
  const places = t.places === 1 ? "the last place" : `the last ${t.places} places`;
  const how =
    t.by === "playoff"
      ? "This cut settles a tie by play-off: record who won it on the dashboard's cut card"
      : "This cut settles a tie by countback, and theirs cannot be separated: record the draw by lot on the dashboard's cut card";
  const more = undecided.length > 1 ? ` (and ${undecided.length - 1} more flight${undecided.length === 2 ? " is" : "s are"} tied)` : "";
  return `${who} are level for ${places}${more}. ${how}, then ${alreadyClosed ? "approve the cut there" : `mark ${feederName} finished`}.`;
}

/**
 * WHO GOES THROUGH THE CUT OUT OF `feederId` — `strokeCutOutcome` on the field
 * ranked as of that round, under the next round's tie rule and the decisions the
 * committee has recorded. The one door the cut, its refusal, the dashboard's
 * preview and the tie card all go through. Null when there is no stroke cut, or
 * nothing has been returned to cut on. Read on `db`, uncached, where the cut is
 * being made: the second look must see the round that transaction just closed.
 */
export async function strokeCutOutcomeOf(eventId: string, feederId: string, db: LockDb = prisma): Promise<StrokeCutOutcome | null> {
  const pair = await cutRoundAfter(eventId, feederId, db);
  return pair ? ((await strokeCutRead(eventId, pair, db))?.made ?? null) : null;
}

/** The same with the standings it was read on, which are there when nobody has a place in them (`made` is then null). */
async function strokeCutRead(
  eventId: string,
  pair: { feeder: StageRow; next: StageRow; all: StageRow[] },
  db: LockDb,
): Promise<{ made: StrokeCutOutcome | null; state: StrokeCutOutcome["state"] } | null> {
  // Ranked on the rounds up to and including the feeder only — a round 2 card
  // somebody started early must not move who made a cut out of round 1.
  // A cut made AGAIN still counts whoever made it and has since left the field: their place is theirs (`madeTheCutAndLeft`).
  const left = await madeTheCutAndLeft(db, eventId, pair.next);
  // AS IF THE ROUND WERE FINISHED (12 Dec 2026): marking it finished makes the cut, and an unfinished card then holds no
  // place. Read while it was open, the preview sent through a player twelve holes in, and the press then left them out.
  const state =
    db === prisma && left.size === 0 && pair.feeder.closedAt
      ? await standingAfterRound(eventId, pair.feeder.id)
      : await loadEventStateUncached(eventId, pair.feeder.id, db, { unitOfThatRound: true, stillIn: left, asFinished: true });
  if (!state) return null;
  // Everybody who started (FV5): a percentage cut is sized on them, and the
  // places are filled from the ranked cards.
  const rows = cutLineRows(state.strokeStandings, state.strokeRankingBasis, state.cutStarters);
  // Nothing returned to cut on is no ranked card — a starter's row at rank 0
  // is not a result.
  if (!rows.some((r) => r.rank > 0)) return { made: null, state };
  const outcome = strokeCutOutcome(rows, ruleOf(pair.next), cutTieRuleOf(pair.next.cutTies), cutTieDecisionsOf(pair.next.cutTieDecisions));
  const names = new Map(state.players.map((p) => [p.id, p.name]));
  return { made: { outcome, ...pair, state, names }, state };
}

/**
 * A PERCENTAGE CUT IS TAKEN OF THE PLAYERS WHO STARTED, AND A PLAYER WITH NO CARD MAY HAVE TEED OFF (N-NRMARK, the Golf
 * Pro's ruling started-mark, 8 Dec 2026). Nothing written down is read as not having started, so before the cut is made
 * the committee is shown who that is, the number the cut is taken of, and what both figures would be had they started:
 * the same cut worked out again with them in the count, never a second percentage. Null for a cut to a number of
 * players, which nobody's starting changes, and where everybody with no card is in the count already (they played the
 * first round of this stretch, and it is a later card that is missing).
 */
export function cutIfTheyStarted(made: StrokeCutOutcome, noCardIds: readonly string[]): CutNotStarted | null {
  const rule = ruleOf(made.next);
  if (rule.mode !== "percent") return null;
  const starters = made.state.cutStarters;
  const counted = new Set(starters.map((s) => s.id));
  const absent = made.state.players.filter((p) => noCardIds.includes(p.id) && !counted.has(p.id));
  if (absent.length === 0) return null;
  const rows = cutLineRows(made.state.strokeStandings, made.state.strokeRankingBasis, [
    ...starters,
    ...absent.map((p) => ({ id: p.id, groupId: p.groupId ?? null })),
  ]);
  const had = strokeCutOutcome(rows, rule, cutTieRuleOf(made.next.cutTies), cutTieDecisionsOf(made.next.cutTieDecisions));
  return { names: absent.map((p) => p.name), starters: starters.length, ifStarted: { starters: starters.length + absent.length, through: had.through.size } };
}

/** Who is counted as not having started, and the cut's figures without them and with them. */
export interface CutNotStarted {
  names: string[];
  starters: number;
  ifStarted: { starters: number; through: number };
}

/** A cut that was made: how many go through, and the lines for the record, written once the transaction has committed. */
export interface StrokeCutMade {
  through: number;
  said: string[];
  /** Who is in the round with scores and was not sent there by the cut, in words for the person who pressed; "" for nobody. */
  stays: string;
}

/** The record of a cut (Recent changes), written AFTER its transaction: `logAudit` is on the shared connection. */
export async function recordStrokeCut(eventId: string, made: StrokeCutMade | null): Promise<void> {
  for (const line of made?.said ?? []) await logAudit(eventId, "cut-applied", line);
}

/**
 * Apply the cut out of `feederId` into the round after it, if there is one.
 * Returns how many go through, or null when there is no stroke cut to apply.
 *
 * ON THE CALLER'S TRANSACTION, WHOSE FIRST STATEMENT WAS `lockEventFirst` (T1, 11 Dec 2026). A clear of the round takes
 * the same lock, so it happens before this reads the cards or waits and is refused by the cut it then sees. Read and
 * written outside it, a cut could be made on cards a colleague was clearing. The lines for the record come back to be
 * written by `recordStrokeCut`.
 */
export async function applyStrokeCut(tx: Prisma.TransactionClient, eventId: string, feederId: string): Promise<StrokeCutMade | null> {
  // The same refusal `setRoundClosed` asks first. Never reached through that
  // door; here so a cut can never be made on cards that are not results, nor
  // through a tie nobody has settled.
  const { refusal, made } = await strokeCutJudged(eventId, feederId, tx);
  // Nothing returned yet: a cut taken on nothing would advance nobody, which
  // is worse than leaving the round open to all. Refuse quietly — the board
  // still shows the cut line, and closing again once cards are in applies it.
  if (refusal || !made) return null;
  const { state, outcome, feeder, next, all } = made;
  const through = outcome.through;
  const holeCount = holesPlayed(next.holes);
  const emptyStrokes = JSON.stringify(new Array(holeCount).fill(null));

  // The next round's cards are held before they are read: a hole saved on one is an UPDATE, which waits for no Event lock, and a
  // card taken out below must leave the number it had when it was taken (A082). After the Event, as a Clear of the round holds them.
  await tx.$queryRaw`SELECT id FROM "Scorecard" WHERE "eventId" = ${eventId} AND "stageId" = ${next.id} ORDER BY id FOR UPDATE`;
  const existing = await tx.scorecard.findMany({
    where: { eventId, stageId: next.id },
    select: { id: true, playerId: true, strokes: true, pickUpMarks: true, writeNo: true },
  });
  const hasStrokes = (json: string) => {
    try {
      return (JSON.parse(json) as unknown[]).some((v) => typeof v === "number" && v > 0);
    } catch {
      return false;
    }
  };
  /** The holes on a card, in order, to the last one scored: "5 – 4" for a gap. */
  const holesOf = (json: string): string[] => {
    try {
      const row = (JSON.parse(json) as unknown[]).map((v) => (typeof v === "number" && v > 0 ? String(v) : "–"));
      const last = row.map((v) => v !== "–").lastIndexOf(true);
      return row.slice(0, last + 1);
    } catch {
      return [];
    }
  };
  const holding = new Set(existing.map((c) => c.playerId));
  /**
   * THE FIRST CUT INTO A ROUND TAKES OUT EVERY CARD OF A PLAYER IT LEAVES OUT —
   * scored or not (2026-10-14).
   *
   * Before any cut the round is everybody's, so a player can start a card in it
   * while the round before is still open; and a card with holes on it was never
   * removed. So anybody who teed off before round 1 was closed came through
   * whatever the cut said: measured, a 75 against a cut to the top two stayed
   * in round 2, ranked, not marked as having missed it.
   *
   * A cut RE-MADE after a correction keeps the rule it had: a card with holes on
   * it stays. That player was told they had made it and played on it, and
   * taking their round away is the committee's call, not a side effect of
   * fixing a typo in round 1. `cutMadeAt` is what tells the two apart.
   */
  const first = next.cutMadeAt == null;
  const setAside = first ? existing.filter((c) => !through.has(c.playerId) && hasStrokes(c.strokes)) : [];

  // One statement for them all: the event's lock is held while this runs, and a field can send sixty through.
  const toGive = [...through].filter((id) => !holding.has(id));
  const stale = existing.filter((c) => !through.has(c.playerId) && (first || !hasStrokes(c.strokes)));
  /**
   * A CARD THE CUT TAKES OUT LEAVES ITS NUMBER ON THE ROUND, AND A BLANK CARD GIVEN STARTS FROM THE ONE ITS PLAYER'S LAST LEFT
   * (A082, serious row 49, 24 Dec 2026). The player can come back: a card corrected in the round before and the cut made again
   * lets them through, and the committee can enter them again. The card they are then given is another card. Begun at nothing,
   * it took a save made on the first one, before the cut, that was still on its way.
   * A blank card nobody wrote on leaves nothing (25 Dec 2026): taken out and given again, it is the card it was.
   */
  const left = await cardsLeaveTheirNumber(
    tx,
    next.id,
    stale.map((c) => ({ key: cardKey({ playerId: c.playerId }), writeNo: c.writeNo, blank: nobodyWroteOn({ strokes: c.strokes, marks: c.pickUpMarks }) })),
  );
  if (toGive.length > 0) {
    const from = (playerId: string) => blankCardFrom(left, cardKey({ playerId }), holeCount);
    await tx.scorecard.createMany({ data: toGive.map((playerId) => ({ eventId, stageId: next.id, playerId, strokes: emptyStrokes, writeNo: from(playerId).writeNo, sends: from(playerId).sends })) });
  }
  if (stale.length > 0) await tx.scorecard.deleteMany({ where: { id: { in: stale.map((c) => c.id) } } });
  if (first) await tx.stage.update({ where: { id: next.id }, data: { cutMadeAt: new Date() } });
  // A knockout already divided into flights loses at once anybody this cut, as it now stands, leaves out (G4).
  await divisionFollowsTheCut(tx, eventId);

  const said: string[] = [];
  // Each card taken out with holes on it, by name, with the holes: the record
  // the committee reads in Recent changes, and all it needs to put them back.
  for (const c of setAside) {
    const name = state.players.find((p) => p.id === c.playerId)?.name ?? "A player";
    const holes = holesOf(c.strokes);
    const played = holes.filter((h) => h !== "–").length;
    said.push(
      `${name}'s ${nameOf(all, next)} card was taken out: they did not make the cut. It held ${played} ${played === 1 ? "hole" : "holes"} (${holes.join(" ")}), entered before this cut was made. To put them back in, enter it again in Score entry.`,
    );
  }

  const rule = ruleOf(next);
  const tieRule = cutTieRuleOf(next.cutTies);
  const wording = rule.mode === "percent" ? `top ${rule.percent}%` : `top ${rule.count}`;
  // How the line was settled, in the record: "and ties", or who won the
  // play-off or the draw, by name, so Recent changes answers "why him?".
  const settled = outcome.decided
    .map(
      (d) =>
        ` ${listOf(d.through.map((id) => made.names.get(id) ?? "A player"))} went through on the ${d.by === "playoff" ? "play-off" : "draw"} for ${d.places === 1 ? "the last place" : `the last ${d.places} places`}, of ${listOf(d.playerIds.map((id) => made.names.get(id) ?? "A player"))}.`,
    )
    .join("");
  said.push(
    `${nameOf(all, feeder)} closed: ${wording}${tieRule === "ties" ? " and ties" : ""} go through — ${through.size} into ${nameOf(all, next)}.${settled}`,
  );
  // A cut made again leaves a card with scores on it, and says whose (H7 F7).
  const stays = first ? "" : cardsThatStay(cutAgainst(outcome, existing).stay.map((id) => made.names.get(id) ?? "A player"), nameOf(all, next));
  if (stays) said.push(stays);
  return { through: through.size, said, stays };
}

/** A cut owed and made, or owed and held, with what holds it in words, and whether Home asks for it (`roundReadyForCut`). */
export type CutOwed = { cut: StrokeCutMade } | { cut: null; why: string; onHome: boolean };

/**
 * THE CUT A REMOVED ROUND LEFT OWING (15 Nov 2026, G3). A cut is found by
 * position and made by the press that closes the round before it. Remove the
 * round between (Round 2 of three, rained off with no score) and the cut into
 * Round 3 is now after Round 1; if the committee had already closed Round 1
 * that press is in the past, nothing else makes a cut, and all twenty were
 * offered Round 3 under a rules sheet saying "top 8"
 * (`a-cut-after-a-removed-round-is-still-made.audit.test.ts`).
 *
 * The same cut is left owing through a second door: the committee closes
 * Round 1 and only then, by a committee correction, sets the cut on the round
 * after it (`setStageCut`).
 *
 * So ONE function, asked by both doors once their change is written: where
 * `stageId` is cut into, its cut has never been made, and the round the cut
 * is taken on (`cutFeederOf`, the one reading of which round that is) is
 * closed, the cut is made as closing that round would have made it. Through
 * `applyStrokeCut`, so on the same cards, the same tie rule and the same
 * refusal: a cut it would not make at a close (a card not approved, a tie the
 * committee must settle) it does not make here either. A cut already made is
 * left as it was told to the field.
 *
 * AND WHAT HOLDS IT IS HANDED BACK (H7 F6): it answered nothing for a refusal, so the press said done while the whole
 * field stayed in. Null now means only that no cut is owed.
 *
 * Both doors hand it the transaction their own change is written in, the event
 * locked first, so "the round before is closed" is asked of the round as it stands:
 * a colleague re-opening it at that moment is waited for, and no cut is made.
 */
export async function applyCutOwedInto(tx: Prisma.TransactionClient, eventId: string, stageId: string): Promise<CutOwed | null> {
  const all = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: STAGE_SELECT });
  const next = all.find((s) => s.id === stageId);
  if (!next || !next.cutEnabled || next.cutMadeAt) return null;
  const from = cutFeederOf(all, next.id);
  if (!from || from.kind !== "card" || !from.feeder.closedAt) return null;
  const { refusal, ask } = await strokeCutJudged(eventId, from.feeder.id, tx);
  // What the cut would do that nobody has been told is asked on the cut card, whose press makes it; neither door here can ask.
  const cut = refusal || ask ? null : await applyStrokeCut(tx, eventId, from.feeder.id);
  if (cut) return { cut };
  const into = nameOf(all, next);
  const why = refusal ?? (ask || nothingToCutOn(nameOf(all, from.feeder)));
  // A round finished already is not asked about on Home, so the way to its cut is said here.
  const reopen = next.closedAt ? ` ${into} is finished: to make the cut, untick “This round is finished” on ${into}, and Home asks for it.` : "";
  return { cut: null, why: cutNotMadeWords(into, why) + reopen, onHome: !next.closedAt };
}

/**
 * THE ROUND IS FINISHED AND THE CUT OUT OF IT WAS NOT MADE, because nobody has a score in it: what the press says, or "" where
 * there is no such cut (review of #1780, item 2: it answered a plain "done", and the whole field stayed in the next round).
 *
 * A cut made BEFORE and left standing on nothing is let go: Round 1 was finished with nine holes in it, the cut sent two
 * players on, and the committee then cleared the round because it would not count. Its cut would have gone on deciding who
 * plays. Kept where somebody has a score in the next round: they were told they were in it, and played (`forgetTableCutsFrom`
 * does the same for a round robin).
 */
export async function strokeCutNotMade(tx: Prisma.TransactionClient, eventId: string, feederId: string): Promise<string> {
  const pair = await cutRoundAfter(eventId, feederId, tx);
  if (!pair) return "";
  const into = nameOf(pair.all, pair.next);
  if (pair.next.cutMadeAt) {
    const cards = await tx.scorecard.findMany({ where: { eventId, stageId: pair.next.id }, select: { strokes: true } });
    if (cards.some((c) => hasAnyStroke(c.strokes))) {
      return `Nobody has a score in ${nameOf(pair.all, pair.feeder)} any more. ${into} has scores, so the cut into it stands as it was made.`;
    }
    await tx.stage.update({ where: { id: pair.next.id }, data: { cutMadeAt: null } });
  }
  const says = cutNotMadeWords(into, nothingToCutOn(nameOf(pair.all, pair.feeder)));
  return says;
}

/**
 * A CUT TURNED OFF AND ON AGAIN STANDS AS IT WAS MADE: who has a card with scores and was not sent through by it, in words,
 * or "" (H7 F7). While it was off the round was everybody's, so a player it had left out could start a card.
 */
export async function staysInTheCutAsMade(tx: Prisma.TransactionClient, eventId: string, stageId: string): Promise<string> {
  const all = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: STAGE_SELECT });
  const next = all.find((s) => s.id === stageId);
  const from = next?.cutEnabled && next.cutMadeAt ? cutFeederOf(all, next.id) : null;
  if (!next || from?.kind !== "card" || !from.feeder.closedAt) return "";
  const made = await strokeCutOutcomeOf(eventId, from.feeder.id, tx);
  return made ? staysOverThisCut(eventId, made, tx) : "";
}

/** Who holds a card with scores in the round and would not be sent there by this cut, made before and worked out again (`cardsThatStay`). */
export async function staysOverThisCut(eventId: string, made: StrokeCutOutcome, db: LockDb = prisma): Promise<string> {
  if (!made.next.cutMadeAt) return "";
  const cards = await db.scorecard.findMany({ where: { eventId, stageId: made.next.id }, select: { playerId: true, strokes: true } });
  return cardsThatStay(cutAgainst(made.outcome, cards).stay.map((id) => made.names.get(id) ?? "A player"), nameOf(made.all, made.next));
}

/**
 * The first door: `removeStage`, once the round is gone, with the position it
 * held. The round that followed it is the one whose cut may now be owing.
 */
export async function applyCutLeftOwing(tx: Prisma.TransactionClient, eventId: string, removedPosition: number): Promise<CutOwed | null> {
  const next = await tx.stage.findMany({
    where: { eventId, position: { gt: removedPosition } },
    orderBy: { position: "asc" },
    select: { id: true, type: true },
  });
  const after = next.find((s) => isPlayingRound(s.type));
  return after ? applyCutOwedInto(tx, eventId, after.id) : null;
}

/**
 * Who may play `stageId`, when its field was decided by a cut that has been made, whether on the cards of the round before
 * or on a round robin's table, or null when the round is open to the whole field: `cutFieldOf` on this event's rows. A round
 * of matches with a cut is played by who was drawn into it.
 */
export async function strokeCutField(eventId: string, stageId: string, db: LockDb = prisma): Promise<Set<string> | null> {
  return cutFieldIn(db, eventId, stageId, "made");
}

/**
 * The same as the players were TOLD it, also while the round before is open for a correction: what every door asks that
 * lets a player start a card, tells them a tee time or names them as a partner (H7 F4, F7; `CutMoment`).
 */
export async function toldCutField(eventId: string, stageId: string, db: LockDb = prisma): Promise<Set<string> | null> {
  return cutFieldIn(db, eventId, stageId, "recorded");
}

async function cutFieldIn(db: LockDb, eventId: string, stageId: string, moment: CutMoment): Promise<Set<string> | null> {
  const [stages, cards] = await Promise.all([
    db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: STAGE_SELECT }),
    db.scorecard.findMany({ where: { eventId, stageId }, select: { stageId: true, playerId: true } }),
  ]);
  // The matches are read only where a draw is what makes the cut.
  const drawn = await roundsDrawn(db, cutIsMadeByTheDraw(stages, stageId) ? [eventId] : []);
  return cutFieldOf(stages, cards, drawn, stageId, moment);
}

/** What a player the cut left out is told at every door that writes a card. */
export const MISSED_THE_CUT_REFUSAL = "Only the players who made the cut have a card for this round.";

/** The name a player reads for the round the cut was taken out of. */
export async function cutFeederName(eventId: string, stageId: string): Promise<string> {
  const all = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: STAGE_SELECT });
  const line = cutFeederOf(all, stageId);
  return line ? nameOf(all, line.feeder) : "the round before";
}

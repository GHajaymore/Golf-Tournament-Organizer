import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { disqualifiedInDrawWords, drawnWithoutWords, type DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import { drawAskedWords, drawIsPublished, drawStillHolds, parseBracketDraw, serializeBracketDraw, type DrawAsked } from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { bracketDraws, myTie, tieByKey } from "@/lib/domain/my-tie";
import { drawRoundWords, laterTieHold, thirdPlaceFrom, type TieHold } from "@/lib/domain/knockout-ties";
import { matchHasBegun } from "@/lib/domain/single-match";
import { resolveThirdPlace, THIRD_PLACE_IN_FLIGHTS } from "@/lib/domain/third-place";
import { roundWordsFor } from "./action-shared";
import { levelForTheLastPlace } from "./bracket-view";
import { lockRoundRows } from "./round-cards";
import { isKnockoutRound, isPlayingRound, isStraightKnockout } from "@/lib/stage-types";
import { loadEventState, loadEventStateUncached } from "./tournament";

type EventState = NonNullable<Awaited<ReturnType<typeof loadEventState>>>;

/**
 * WHY THIS TIE'S RESULT IS HELD, asked of the tournament as it stands, or null.
 * `laterTieHold` given every fact it needs, read ONE way for every door that
 * changes or takes back a knockout result: the bracket's tap (`setBracketWinner`)
 * and Undo / Change result (`undoTieResult`). The draw's later ties, a plate drawn
 * from the first round's losers, and the play-off for third (a stored match).
 */
export function resultHeldBecause(state: EventState, key: string): TieHold | null {
  return laterTieHold(bracketDraws(state.brackets), key, {
    plate: state.event.bracketMode === "plate",
    thirdPlace: thirdPlaceFrom(state.matches, !!state.brackets.draws, state.matchCards),
  });
}

/**
 * THE SAME QUESTION, ASKED AGAIN WITH THE PLAY-OFF FOR THIRD HELD STILL: the two doors ask `resultHeldBecause` of the
 * tournament as the press found it, and a player's first stroke on the play-off can land between that and the write. Asked
 * inside the press's own transaction, the Event locked first, once the play-off's match and cards are locked: a save in
 * flight is waited for and then seen, and one that comes after finds the match as this press leaves it. No play-off made,
 * nothing to ask.
 */
export async function heldByThePlayoffNow(eventId: string, key: string, tx: Prisma.TransactionClient): Promise<TieHold | null> {
  const playoff = await tx.match.findFirst({ where: { eventId, round: 0 }, select: { stageId: true } });
  if (!playoff) return null;
  await lockRoundRows(tx, eventId, playoff.stageId);
  const state = await loadEventStateUncached(eventId, undefined, tx);
  const held = state ? resultHeldBecause(state, key) : null;
  return held;
}

/** A tie named as every sentence and audit line names it: "Flight 2 · Semi-finals", or "" when it is not in the draw. */
export function tieRoundWords(state: EventState, key: string): string {
  const tie = tieByKey(bracketDraws(state.brackets), key);
  return tie ? drawRoundWords(tie.draw, tie.round) : "";
}

/**
 * THE DRAW, WRITTEN DOWN WHEN IT IS PUBLISHED TO THE PLAYERS (ruling 14, 12 Dec
 * 2026; `drawIsPublished` says when). It was written down at the first result, so
 * one withdrawal in a published knockout with nothing played yet drew everybody
 * again: a field of eight went out reading "Ann v Hal" and came in reading "Ann v
 * Gil". The man who withdraws keeps his place, and his tie is a walkover.
 *
 * Called by every act that can publish a draw (launching, closing a round,
 * leaving flights) and, for a tournament already under way, before and after
 * somebody leaves the field. Does nothing to a draw already written down, to one
 * with a result in it, to a division into flights (the organizer wrote that down),
 * or while two are level for the last qualifying place: until that is settled
 * nobody can say who is in it.
 *
 * RE-OPENING A ROUND TAKES NOTHING DOWN (G1, 13 Dec 2026). It wiped the draw, so the close had nothing to compare with
 * and drew from the field as it stood: one withdrawal, a round re-opened and closed with no card changed, and somebody
 * had a new opponent. The players go on seeing the draw they were told while the round is open, and the close asks.
 *
 * `again` is for an act that may have changed who is in it: a round closed, the
 * line or the tie-breakers corrected, a card in a closed round. With
 * nothing played the draw is made again from the field as it stands, but only where who
 * qualified, or their order, has changed (`stillWhoQualified`): somebody leaving
 * the field is not such a change, and gives nobody a new opponent at the next save.
 *
 * `closing` is the Committee closing a round, and only that (G1 addendum, 13 Dec 2026): somebody disqualified since has no
 * score in it (Rule 1.3c), so he is no longer ranked as if he were here and the next player comes in. On any other press
 * he is, as one who withdrew always is: the app cannot know why he was disqualified, and a draw that is out moves only on
 * a press made to move it. What the Committee is told of the two answers is `disqualifiedInDraw`.
 */
export async function keepPublishedDraw(eventId: string, opts: { again?: boolean; closing?: boolean; db?: Prisma.TransactionClient } = {}): Promise<DrawAsked> {
  const db = opts.db ?? prisma;
  const event = await db.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });
  if (!event || event.bracketMode === "flights" || (event.bracketDraw && !opts.again)) return "unasked";
  const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } });
  if (!drawIsPublished(event, stages)) return "unasked";
  // A straight knockout has nothing before it to change who is in it: once written down, it stands.
  if (event.bracketDraw && isStraightKnockout(stages)) return "unasked";
  const drawn = parseBracketDraw(event.bracketDraw);
  const played = (await db.bracketWinner.count({ where: { eventId } })) > 0;
  if (drawn && (await stillWhoQualified(eventId, drawn, db, !!opts.closing))) return "stands";
  if (played) return drawn ? "held" : "unasked";
  if (event.bracketDraw) await db.event.update({ where: { id: eventId }, data: { bracketDraw: "" } });
  const state = await loadEventStateUncached(eventId, undefined, db);
  if (!state || state.qualifiers.length === 0) return "unasked";
  if (levelForTheLastPlace(state).some((g) => g.length > 1)) return "level";
  await db.event.update({ where: { id: eventId }, data: { bracketDraw: serializeBracketDraw(state.qualifiers.map((p) => p.id)) } });
  return drawn ? "drawn" : "published";
}

/**
 * A ROUND IS CLOSED, AND THE DRAW IS ASKED (`keepPublishedDraw`, `closing`): what the organizer is told. Who has gone since
 * and whose tie is still open where it stands; and, where it was made again because somebody was disqualified, who is in it
 * for him. A draw made for the first time says nothing, and neither does one not made yet.
 */
export async function closingAsksTheDraw(eventId: string): Promise<string> {
  const before = parseBracketDraw((await prisma.event.findUnique({ where: { id: eventId }, select: { bracketDraw: true } }))?.bracketDraw ?? "");
  const asked = await keepPublishedDraw(eventId, { again: true, closing: true });
  if (asked === "published" || asked === "unasked" || (asked === "level" && !before)) return "";
  const state = await loadEventStateUncached(eventId);
  if (!state) return "";
  if (asked === "level") return drawAskedWords(asked, []);
  if (asked === "drawn" && before) {
    const now = state.qualifiers.map((p) => p.id);
    const named = (ids: string[]) => ids.map((id) => state.players.find((p) => p.id === id)?.name ?? "somebody no longer in the field");
    const out = before.filter((id) => !now.includes(id));
    const ruledOut = out.some((id) => state.players.find((p) => p.id === id)?.status === "disqualified");
    return ruledOut ? drawnWithoutWords(named(now.filter((id) => !before.includes(id))), named(out)) : drawAskedWords(asked, []);
  }
  const draws = bracketDraws(state.brackets);
  const here = new Set(state.confirmed.map((p) => p.id));
  return drawAskedWords(
    asked,
    state.players.flatMap((p) => {
      if (p.status === "confirmed") return [];
      const tie = myTie(draws, p.id);
      // Both gone from one tie is nobody's walkover: the Committee decides it.
      return tie?.state === "to-play" && here.has(tie.opponentId ?? "") ? [{ name: p.name, disqualified: p.status === "disqualified", opponent: tie.opponent }] : [];
    }),
  );
}

/**
 * WHETHER THE DRAW WRITTEN DOWN IS STILL WHO QUALIFIED, on the scores as they are now (`drawStillHolds`). Asked of the
 * qualifying itself, top N or by flight, with those in the draw who have since left ranked as if they had not: compared
 * with the field as it stands, every withdrawal would read as a change. Two level for the last place is a change too:
 * until that is settled nobody can say who qualified. On the close, somebody disqualified is not among those: he has no score.
 */
async function stillWhoQualified(eventId: string, drawn: string[], db: Prisma.TransactionClient, closing: boolean): Promise<boolean> {
  const gone = await db.player.findMany({
    where: { eventId, id: { in: drawn }, status: { notIn: closing ? ["confirmed", "disqualified"] : ["confirmed"] } },
    select: { id: true },
  });
  const left = new Set(gone.map((p) => p.id));
  const state = await loadEventStateUncached(eventId, undefined, db, { stillIn: left, whoQualified: true });
  if (!state) return false;
  const undecided = levelForTheLastPlace(state).some((g) => g.length > 1);
  return !undecided && drawStillHolds(drawn, state.qualifiers.map((p) => p.id), left);
}

/**
 * EVERY DISQUALIFIED PLAYER STILL WAITING TO PLAY IN A DRAW THAT QUALIFYING MADE, with what the Committee is told of it
 * (`disqualifiedInDrawWords`): beside the Disqualify press and on the Bracket, one answer. Nothing for a straight knockout,
 * flights the organizer made, or a draw nobody has seen: there his tie is a walkover and there is no round to close again.
 * Nothing on a completed tournament either: its rounds are closed and final, and Reopen brings the advice back with them.
 */
export async function disqualifiedInDraw(eventId: string): Promise<DisqualifiedInDraw[]> {
  const out = await prisma.player.findMany({ where: { eventId, status: "disqualified" }, select: { id: true } });
  if (out.length === 0) return [];
  const state = await loadEventStateUncached(eventId);
  const drawn = state ? parseBracketDraw(state.event.bracketDraw) : null;
  if (!state || !drawn || state.event.status === "completed" || state.event.bracketMode === "flights" || isStraightKnockout(state.stages)) return [];
  const at = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const before = state.stages.slice(0, Math.max(at, 0)).filter((s) => isPlayingRound(s.type));
  // The round to open: one that is open already, or the last of them, which is the one that published the draw.
  const round = before.find((s) => !s.closedAt) ?? before[before.length - 1];
  if (!round) return [];
  const draws = bracketDraws(state.brackets);
  const rows = out.flatMap((p) => {
    const tie = drawn.includes(p.id) ? myTie(draws, p.id) : null;
    return tie?.state === "to-play" && (tie.opponent || tie.waitingOn) ? [{ id: p.id, tie }] : [];
  });
  if (rows.length === 0) return [];
  const here = new Set(state.confirmed.map((p) => p.id));
  const tiePlayed = (await prisma.bracketWinner.count({ where: { eventId } })) > 0;
  // Who would be drawn were the round closed now: the field as it stands, read off the scores and not the draw.
  const again = tiePlayed ? null : await loadEventStateUncached(eventId, undefined, prisma, { whoQualified: true });
  const next = again && levelForTheLastPlace(again).some((g) => g.length > 1) ? "level" : (again?.qualifiers ?? []).filter((p) => !drawn.includes(p.id)).map((p) => p.name);
  const name = await roundWordsFor(eventId, round.id);
  const open = !round.closedAt;
  return rows.map(({ id, tie }) => ({
    playerId: id,
    said: disqualifiedInDrawWords({
      name: state.players.find((p) => p.id === id)?.name ?? "",
      opponent: !tie.opponentId ? "" : here.has(tie.opponentId) ? tie.opponent : null,
      tiePlayed,
      round: { name, open },
      next,
    }),
    round: tiePlayed ? null : { stageId: round.id, name, open },
  }));
}

/**
 * A SCORE CORRECTED IN A ROUND ALREADY CLOSED (PE review, 12 Dec 2026): who qualified may have changed, so the draw is
 * asked again, and is made again only where it has (`keepPublishedDraw`). Called by every press that changes a result,
 * after the write (`a-corrected-card-asks-the-draw-again.test.ts`). A round still open has published nothing, and closing it asks.
 *
 * Never on a DISPUTE: somebody saying a score is wrong has changed nobody's score, and a player's press must not give
 * anybody a new opponent. The Committee settling it is what asks, by correcting the score or letting it stand.
 */
export async function drawAgainIfClosed(eventId: string, stageId: string): Promise<void> {
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { closedAt: true } });
  if (stage?.closedAt) await keepPublishedDraw(eventId, { again: true });
}

/**
 * TAKE A KNOCKOUT RESULT BACK — the one delete of a `BracketWinner`, shared by
 * the bracket's tap (`setBracketWinner`, tapping the winner again) and Undo /
 * Change result on Score entry (`undoTieResult`). Not a server action: it
 * trusts its caller to have asked who may, and `resultHeldBecause` whether it may.
 *
 * Answers whether there was a result to take back. Runs on the client it is given: the caller takes the awards given on
 * the result back in the same transaction (`takeBackAwardsWith`).
 */
export async function clearTieResult(eventId: string, key: string, db: Prisma.TransactionClient): Promise<boolean> {
  const gone = await db.bracketWinner.deleteMany({ where: { eventId, key } });
  if (gone.count === 0) return false;
  /**
   * Clearing the last result re-opens the draw.
   *
   * Without this a frozen draw would be a one-way door: an organizer who
   * recorded a result by mistake, undid it, and then fixed the qualifying
   * scores would be stuck with a bracket seeded from the wrong standings and
   * no way in the UI to say so. A bracket with no results has not started,
   * so there is no draw to protect. Unless it has been published: then it is the
   * draw the players hold, and taking a result back gives nobody a new opponent,
   * the round before it re-opened meanwhile or not (G1).
   */
  const remaining = await db.bracketWinner.count({ where: { eventId } });
  if (remaining === 0) {
    // A FLAT draw is what the first result wrote down, and is what this
    // re-opens. A division into flights was made by the organizer before any
    // result and is not a by-product of one: clearing the last result leaves
    // it exactly as they arranged it.
    const kept = await db.event.findUnique({ where: { id: eventId }, select: { status: true, bracketDraw: true } });
    const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true } });
    const closedBefore = await roundsOnceClosed(eventId, db);
    const told = stages.map((s) => ({ type: s.type, closedAt: s.closedAt ?? closedBefore.get(s.id) ?? null }));
    if (kept && !parseFlightPlan(kept.bracketDraw) && !drawIsPublished(kept, told)) {
      await db.event.update({ where: { id: eventId }, data: { bracketDraw: "" } });
    }
  }
  return true;
}

/** The rounds the record says were closed at some time, and when last marked, by id: a re-opened one had published its draw. */
async function roundsOnceClosed(eventId: string, db: Prisma.TransactionClient): Promise<Map<string, Date>> {
  const lines = await db.auditLog.findMany({ where: { eventId, action: "round-closed", matchId: { not: null } }, select: { matchId: true, createdAt: true } });
  return new Map(lines.map((l) => [l.matchId ?? "", l.createdAt]));
}

/**
 * A PLAY-OFF FOR THIRD WITH NOTHING ON IT FOLLOWS THE SEMI-FINALS (review of
 * #1143, F1). It is made from the two beaten semi-finalists and stored as a match
 * outside the draw, so a semi-final changed after it was made left it between the
 * wrong players, and `createThirdPlaceMatch` refuses a second one. Called after
 * every change to a knockout result, in the same transaction:
 *
 *   - begun (`matchHasBegun`)             untouched: the change was refused
 *                                         (`heldByThePlayoffNow`), and what is on it
 *                                         belongs to the two who played it;
 *   - the semi-finals still have losers   made again between them;
 *   - a semi-final has no result now      taken down, to be made again on Rounds
 *                                         when both are played;
 *   - the knockout is in flights          taken down: each flight's beaten two share third.
 *
 * MADE AGAIN IS A NEW MATCH, never new names on the old one (20 Dec 2026). A phone that opened the old one still shows the
 * player who has gone out of it, and a save names only the match and a side: on the same row his strokes, his concession or
 * his sign-off would land on whoever took his place. On a row that is gone it is refused. Where it is played goes with it.
 *
 * Answers the line for the record, "" when nothing moved: the caller writes it once this has committed.
 */
export async function syncThirdPlace(eventId: string, tx: Prisma.TransactionClient): Promise<string> {
  const playoff = await tx.match.findFirst({
    where: { eventId, round: 0 },
    select: {
      id: true, stageId: true, groupId: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true, scoreStatus: true,
      courseId: true, teeId: true, nine: true, matchScorecards: { select: { strokes: true } },
    },
  });
  if (!playoff || matchHasBegun(playoff, playoff.matchScorecards)) return "";
  const state = await loadEventStateUncached(eventId, undefined, tx);
  const inFlights = !!state?.brackets.draws;
  const pairing = state && !inFlights ? resolveThirdPlace(state.brackets.winners).pairing : null;
  const a = pairing?.a;
  const b = pairing?.b;
  const same = !!a && !!b && [playoff.playerAId, playoff.playerBId].sort().join("|") === [a.playerId, b.playerId].sort().join("|");
  if (same) return "";
  await tx.match.deleteMany({ where: { id: playoff.id, eventId } });
  if (inFlights) return `Took down the play-off for third. ${THIRD_PLACE_IN_FLIGHTS}`;
  if (!a?.playerId || !b?.playerId) return "Took down the play-off for third: a semi-final has no result now. Make it again on Rounds once both are played";
  const { stageId, groupId, holes, courseId, teeId, nine } = playoff;
  await tx.match.create({ data: { eventId, stageId, groupId, round: 0, playerAId: a.playerId, playerBId: b.playerId, holes, courseId, teeId, nine } });
  return `The play-off for third is now ${a.name} v ${b.name}, after a semi-final was changed`;
}

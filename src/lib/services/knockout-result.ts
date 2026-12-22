import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { disqualifiedInDrawWords, drawnWithoutWords, type DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import {
  DRAW_MADE_WORDS,
  drawAskedWords,
  drawIsPublished,
  drawMadeWith,
  drawnByHandicapWords,
  drawStillHolds,
  parseBracketDraw,
  sameSetting,
  serializeBracketDraw,
  settingInUse,
  type DrawAsked,
} from "@/lib/domain/bracket";
import { parseFlightPlan } from "@/lib/domain/bracket-flights";
import { bracketDraws, myTie, tieByKey } from "@/lib/domain/my-tie";
import { drawRoundWords, laterTieHold, thirdPlaceFrom, type TieHold } from "@/lib/domain/knockout-ties";
import { resolveThirdPlace, THIRD_PLACE_IN_FLIGHTS } from "@/lib/domain/third-place";
import { qualifyingPlayed } from "@/lib/domain/draw-seeding";
import { inNoFlightRefusal } from "@/lib/domain/who-may-be-drawn";
import { logAudit, roundWordsFor } from "./action-shared";
import { levelForTheLastPlace, roundInTheDrawsWords } from "./bracket-view";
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
    thirdPlace: thirdPlaceFrom(state.matches, !!state.brackets.draws),
  });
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
 * qualified, or their order, has changed (`whoQualifiedNow`): somebody leaving
 * the field is not such a change, and gives nobody a new opponent at the next save.
 *
 * `closing` is the Committee closing a round, and only that (G1 addendum, 13 Dec 2026): somebody disqualified since has no
 * score in it (Rule 1.3c), so he is no longer ranked as if he were here and the next player comes in. On any other press
 * he is, as one who withdrew always is: the app cannot know why he was disqualified, and a draw that is out moves only on
 * a press made to move it. What the Committee is told of the two answers is `disqualifiedInDraw`.
 *
 * NEVER TAKEN DOWN BEFORE THERE IS ANOTHER TO PUT UP (ruling, 20 Dec 2026). It was emptied first and worked out afterwards,
 * so a round closed again with no card in it left the players with no draw and nobody told. Asked in this order: nothing
 * has changed, a tie has a result, fewer than two hold a qualifying place, two are level. Only the last of these empties it.
 *
 * A ROUND SCORED BY HAND HOLDS ITS PLACES (ruling, 20 Dec 2026). The app has no score for it and never will, so "kept, and
 * checked again as scores go in" would leave a draw of sixteen beside a line that says eight for good. It is drawn again.
 *
 * AND NOTHING BUT A PRESS MADE TO MOVE IT MOVES IT (rulings, 20 Dec 2026). Its order is the handicaps', which go on changing: a new
 * index, strokes given, a tie-breaker or a late entry is never a reason to draw again, at any close. It is drawn again by
 * `newSetting`, the press that changed who goes through; by a close after somebody in it was disqualified; and by a close that
 * finds another setting in use than the one the draw was made with, changed while the round was open. So the draw is stored with
 * its setting (`drawMadeWith`). One stored before it was is held to its count alone. A close writes down the setting in use.
 */
export async function keepPublishedDraw(eventId: string, opts: AskedHow = {}, db: Prisma.TransactionClient = prisma): Promise<DrawAsked> {
  // Two corrections saved together both ask: one that finds the draw moved since it read it, reads it all again.
  for (let tries = 0; tries < 5; tries += 1) {
    const asked = await askTheDraw(eventId, opts, db);
    if (asked) return asked;
  }
  return "unasked";
}

/** Which press asks: see `keepPublishedDraw`. */
interface AskedHow {
  again?: boolean;
  closing?: boolean;
  newSetting?: boolean;
}

/** The tournament as `askTheDraw` read it: what its write asks again. */
interface EventAsRead {
  bracketDraw: string;
  qualifyMode: string;
  qualifyOverall: number;
  qualifyPerGroup: number;
}

/**
 * Writes the draw where nothing it was made on has moved since it was read, and answers whether it did. Asked in the write itself:
 * a tie's first result saved meanwhile belongs to the draw it was saved in, and a new number wants a draw of its own.
 */
async function writeTheDraw(db: Prisma.TransactionClient, eventId: string, read: EventAsRead, bracketDraw: string): Promise<boolean> {
  if (bracketDraw === read.bracketDraw) return true;
  const { qualifyMode, qualifyOverall, qualifyPerGroup } = read;
  const asRead = { id: eventId, bracketDraw: read.bracketDraw, qualifyMode, qualifyOverall, qualifyPerGroup, bracketWinners: { none: {} } };
  const { count } = await db.event.updateMany({ where: asRead, data: { bracketDraw } });
  return count > 0;
}

/** One reading of it: the answer, or null where the draw, a tie's first result or who goes through was saved meanwhile, and nothing was written here. */
async function askTheDraw(eventId: string, opts: AskedHow, db: Prisma.TransactionClient): Promise<DrawAsked | null> {
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { status: true, bracketMode: true, bracketDraw: true, qualifyMode: true, qualifyOverall: true, qualifyPerGroup: true },
  });
  if (!event || event.bracketMode === "flights" || (event.bracketDraw && !opts.again)) return "unasked";
  const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } });
  if (!drawIsPublished(event, stages)) return "unasked";
  // A straight knockout has nothing before it to change who is in it: once written down, it stands.
  if (event.bracketDraw && isStraightKnockout(stages)) return "unasked";
  const drawn = parseBracketDraw(event.bracketDraw);
  const played = (await db.bracketWinner.count({ where: { eventId } })) > 0;
  const inUse = settingInUse(event);
  const now = drawn ? await whoQualifiedNow(eventId, drawn, db, !!opts.closing) : null;
  if (drawn && now) {
    const madeWith = drawMadeWith(event.bracketDraw);
    const anotherSetting = madeWith ? !sameSetting(madeWith, inUse) : drawn.length !== now.qualified.length;
    const toMoveIt = !!opts.newSetting || (!!opts.closing && (now.ruledOut || anotherSetting));
    if (now.holds || (now.byHand && !toMoveIt)) {
      const writesItDown = now.byHand && !played && (!!opts.newSetting || !!opts.closing);
      return !writesItDown || (await writeTheDraw(db, eventId, event, serializeBracketDraw(drawn, inUse))) ? "stands" : null;
    }
  }
  if (played) return drawn ? "held" : "unasked";
  // Read off the scores, the draw written down left where it is.
  const state = await loadEventStateUncached(eventId, undefined, db, { whoQualified: true });
  if (!state) return "unasked";
  // With no score before the knockout, its qualifiers go by handicap and then by entry, and nobody in it holds a place: unless
  // a round was scored by hand. Every round before the knockout is closed here (`drawIsPublished`), that one with them.
  const byHand = !!state.scoredByHand?.decides;
  const held = qualifyingPlayed(state.stages, state.roundsWithResults) || byHand;
  const holders = held ? state.qualifiers.length : 0;
  if (drawn && holders < 2) return "kept";
  if (state.qualifiers.length === 0) return "unasked";
  if (levelForTheLastPlace(state).some((g) => g.length > 1)) return (await writeTheDraw(db, eventId, event, "")) ? "level" : null;
  const drawing = serializeBracketDraw(state.qualifiers.map((p) => p.id), byHand ? inUse : null);
  return (await writeTheDraw(db, eventId, event, drawing)) ? (drawn ? "drawn" : "published") : null;
}

/**
 * THE DRAW IS NOT PUBLISHED WHILE SOMEBODY WHO MADE THE CUT IS IN NO FLIGHT (the Golf Professional's ruling G4, 22 Dec 2026).
 * A cut made again after the field was divided lets in a player nobody has seeded: putting him in, or dividing the field again,
 * is the organizer's, so the close that would publish the draw is refused, in words, until he has a place. A draw already out
 * is not held: the close that publishes it again is the Committee correcting it. Asked by the close before it writes, on its
 * own transaction; "" where it may go on.
 */
export async function closingLeavesSomebodyInNoFlight(tx: Prisma.TransactionClient, eventId: string, closingId: string): Promise<string> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });
  if (!event || event.bracketMode !== "flights" || !parseFlightPlan(event.bracketDraw)) return "";
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true } });
  const asClosed = stages.map((s) => (s.id === closingId && !s.closedAt ? { ...s, closedAt: new Date() } : s));
  if (drawIsPublished(event, stages) || !drawIsPublished(event, asClosed)) return "";
  const state = await loadEventStateUncached(eventId, undefined, tx);
  const unplaced = state?.cutMadeBeforeTheKnockout ? (state.flights?.unplaced ?? []) : [];
  const refused = unplaced.length > 0 ? inNoFlightRefusal(unplaced.map((p) => p.name)) : "";
  return refused;
}

/**
 * A ROUND IS CLOSED, AND THE DRAW IS ASKED (`keepPublishedDraw`, `closing`): what the organizer is told. Who has gone since
 * and whose tie is still open where it stands; and, where it was made again because somebody was disqualified, who is in it
 * for him. A draw made for the first time says nothing, and neither does one not made yet.
 */
export async function closingAsksTheDraw(eventId: string): Promise<string> {
  const before = await drawWrittenDown(eventId);
  const asked = await keepPublishedDraw(eventId, { again: true, closing: true });
  return asked === "published" ? "" : whatTheDrawAnswered(eventId, asked, before);
}

/** The seeds as they are written down now, or null with no draw. */
async function drawWrittenDown(eventId: string): Promise<string[] | null> {
  return parseBracketDraw((await prisma.event.findUnique({ where: { id: eventId }, select: { bracketDraw: true } }))?.bracketDraw ?? "");
}

/**
 * The answer in words, for the close, for a correction and for a press that changed who goes through: one wording of them all.
 * `before` is the draw as it was written down. A draw still waiting is news to the press that tried to settle it, and to no other.
 */
export async function whatTheDrawAnswered(eventId: string, asked: DrawAsked, before: string[] | null, newSetting = false, db: Prisma.TransactionClient = prisma): Promise<string> {
  if (asked === "published") return DRAW_MADE_WORDS;
  if (asked === "unasked" || (asked === "level" && !before && !newSetting)) return "";
  const waits = asked === "level" ? drawAskedWords(asked, []) : "";
  if (waits) return waits;
  const state = await loadEventStateUncached(eventId, undefined, db);
  if (!state) return "";
  const byHand = state.scoredByHand?.decides ?? null;
  const again = byHand ? drawnByHandicapWords(roundInTheDrawsWords(state, byHand)) : drawAskedWords("drawn", []);
  // The number moved it, and the number is what is said: who went out with it is not.
  if (asked === "drawn" && newSetting) return again;
  if (asked === "drawn" && before) {
    const now = state.qualifiers.map((p) => p.id);
    const named = (ids: string[]) => ids.map((id) => state.players.find((p) => p.id === id)?.name ?? "somebody no longer in the field");
    const out = before.filter((id) => !now.includes(id));
    const ruledOut = out.some((id) => state.players.find((p) => p.id === id)?.status === "disqualified");
    return ruledOut ? drawnWithoutWords(named(now.filter((id) => !before.includes(id))), named(out)) : again;
  }
  const draws = bracketDraws(state.brackets);
  const here = new Set(state.confirmed.map((p) => p.id));
  const said = drawAskedWords(
    asked,
    state.players.flatMap((p) => {
      if (p.status === "confirmed") return [];
      const tie = myTie(draws, p.id);
      // Both gone from one tie is nobody's walkover: the Committee decides it.
      return tie?.state === "to-play" && here.has(tie.opponentId ?? "") ? [{ name: p.name, disqualified: p.status === "disqualified", opponent: tie.opponent }] : [];
    }),
  );
  return said;
}

/**
 * WHO QUALIFIED NOW, AND WHETHER THE DRAW WRITTEN DOWN IS STILL THEM, on the scores as they are (`drawStillHolds`). Asked of the
 * qualifying itself, top N or by flight, with those in the draw who have since left ranked as if they had not: compared
 * with the field as it stands, every withdrawal would read as a change. Two level for the last place is a change too:
 * until that is settled nobody can say who qualified. On the close, somebody disqualified is not among those: he has no score.
 */
async function whoQualifiedNow(eventId: string, drawn: string[], db: Prisma.TransactionClient, closing: boolean): Promise<WhoQualifiedNow | null> {
  const gone = await db.player.findMany({ where: { eventId, id: { in: drawn }, status: { not: "confirmed" } }, select: { id: true, status: true } });
  const left = new Set(gone.filter((p) => !closing || p.status !== "disqualified").map((p) => p.id));
  const state = await loadEventStateUncached(eventId, undefined, db, { stillIn: left, whoQualified: true });
  if (!state) return null;
  const qualified = state.qualifiers.map((p) => p.id);
  const undecided = levelForTheLastPlace(state).some((g) => g.length > 1);
  const holds = !undecided && drawStillHolds(drawn, qualified, left);
  return { qualified, holds, byHand: !!state.scoredByHand?.decides, ruledOut: gone.some((p) => p.status === "disqualified") };
}

interface WhoQualifiedNow {
  /** In order, with those in the draw who have left ranked as if they had not. */
  qualified: string[];
  /** The draw is those players, in that order, and nobody is level for the last place. */
  holds: boolean;
  /** A round scored by hand decides, so the order is the handicaps' (`EventState.scoredByHand`). */
  byHand: boolean;
  /** Somebody in the draw has been disqualified. */
  ruledOut: boolean;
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
 *
 * Answers what the Committee is told, "" where nothing changed, and puts it on the record as closing a round does, here
 * and not at each press: the answer was dropped, and a draw made again under the players was told to nobody (20 Dec 2026).
 * For the staff to read: a press that a player can make does not hand it on.
 */
export async function drawAgainIfClosed(eventId: string, stageId: string): Promise<string> {
  const stage = await prisma.stage.findFirst({ where: { id: stageId, eventId }, select: { closedAt: true } });
  if (!stage?.closedAt) return "";
  const before = await drawWrittenDown(eventId);
  const asked = await keepPublishedDraw(eventId, { again: true });
  // It stands: who qualified is who is drawn, so this correction is no news of the draw.
  const said = asked === "stands" ? "" : await whatTheDrawAnswered(eventId, asked, before);
  if (said) await logAudit(eventId, "round-closed", said, { matchId: stageId });
  return said;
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
 * A PLAY-OFF FOR THIRD THAT HAS NOT BEEN PLAYED FOLLOWS THE SEMI-FINALS (review of
 * #1143, F1). It is made from the two beaten semi-finalists and stored as a match
 * outside the draw, so a semi-final changed after it was made left it between the
 * wrong players, and `createThirdPlaceMatch` refuses a second one. Called after
 * every change to a knockout result:
 *
 *   - played (a hole in, or conceded)  untouched: `laterTieHold` refused the change;
 *   - the semi-finals still have losers  its two sides drawn again from them;
 *   - a semi-final has no result now      taken down, to be made again on Rounds
 *                                         when both are played;
 *   - the knockout is in flights         taken down: each flight's beaten two share third.
 *
 * Each move is on the record. Answers what it did, for the caller's sentence.
 */
export async function syncThirdPlace(eventId: string): Promise<"none" | "kept" | "redrawn" | "removed"> {
  const playoff = await prisma.match.findFirst({
    where: { eventId, round: 0 },
    select: { id: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true },
  });
  if (!playoff) return "none";
  if (thirdPlaceFrom([{ round: 0, ...playoff }], false)?.played) return "kept";
  const state = await loadEventState(eventId);
  if (state?.brackets.draws) {
    await prisma.match.deleteMany({ where: { id: playoff.id, eventId } });
    await logAudit(eventId, "third-place", `Took down the play-off for third. ${THIRD_PLACE_IN_FLIGHTS}`);
    return "removed";
  }
  const pairing = state ? resolveThirdPlace(state.brackets.winners).pairing : null;
  if (!pairing?.a.playerId || !pairing.b.playerId) {
    await prisma.match.deleteMany({ where: { id: playoff.id, eventId } });
    await logAudit(eventId, "third-place", "Took down the play-off for third: a semi-final has no result now. Make it again on Rounds once both are played");
    return "removed";
  }
  const same = [playoff.playerAId, playoff.playerBId].sort().join("|") === [pairing.a.playerId, pairing.b.playerId].sort().join("|");
  if (same) return "kept";
  await prisma.match.updateMany({ where: { id: playoff.id, eventId }, data: { playerAId: pairing.a.playerId, playerBId: pairing.b.playerId } });
  await logAudit(eventId, "third-place", `The play-off for third is now ${pairing.a.name} v ${pairing.b.name}, after a semi-final was changed`);
  return "redrawn";
}

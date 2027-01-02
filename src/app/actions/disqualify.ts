"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { boardChanged } from "@/lib/services/board-refresh";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { disqualifiedInDraw, keepPublishedDraw } from "@/lib/services/knockout-result";
import { keepDefaultStakes, whoPlayed } from "@/lib/services/playing-history";
import { leftInLineup } from "@/lib/services/cup-lineup";
import { workedAgainWithout } from "@/lib/services/left-the-field";
import { hisMatchesFromCards } from "@/lib/services/match-from-cards";
import { takeBackAwardsWith } from "@/lib/services/confirm-again";
import { PLAYER_DISQUALIFIED, PLAYER_REINSTATED, skinsAgainWords } from "@/lib/domain/confirm-again";
import { loadEventStateUncached } from "@/lib/services/tournament";
import { lonePlayerIn } from "@/lib/domain/bracket";
import { bracketDraws, myTie } from "@/lib/domain/my-tie";
import type { DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import { KNOCKOUT_STAGE_TYPES } from "@/lib/stage-types";

/**
 * DISQUALIFICATION — the committee's ruling (2026-10-08).
 *
 * In stroke play a disqualified player has no score for the competition (Rule
 * 3.3b(3), and the many breaches whose penalty is DQ). The app had only
 * "withdrawn", so a committee could not record the ruling at all, and the only
 * way to take somebody off the board was to say they had gone home.
 *
 * A DQ'd player leaves the field exactly as a withdrawal does — every field
 * reader is built from `status === "confirmed"` — and appears at the foot of
 * the sheet as DQ, beneath any WD, with no place. Their returned cards are
 * kept: the record stays, the result does not.
 *
 * Staff only, and deliberately NOT behind the setup lock: a ruling is made
 * while the tournament is live, which is exactly when the lock is on. A reason
 * is required and goes into the audit line, because "why was I disqualified?"
 * is the first question and the committee must be able to answer it.
 * Reinstating undoes a ruling made in error.
 *
 * IN A KNOCKOUT (12 Dec 2026) he keeps his place on the draw sheet and holds no
 * place in the result (`finishingPositions`, `vacateTitle`). His open tie is a
 * walkover (Rule 3.2a(3)), and recording it is the Committee's: the app says which
 * tie, and gives nobody a tie or a title by itself. Disqualified for his QUALIFYING
 * card he never qualified, and the Committee says so by closing that round again
 * (`disqualifiedInDraw`); this press moves nobody.
 */
async function requireStaffEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

const REASON_MAX = 200;

export async function disqualifyPlayer(
  playerId: string,
  reason: string,
): Promise<{ ok: true; said?: string; inDraw?: DisqualifiedInDraw } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  // A disqualification takes the result off every board, so after the close it goes through Reopen, on the record.
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "disqualify a player");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const why = typeof reason === "string" ? reason.trim().slice(0, REASON_MAX) : "";
  if (!why) return { ok: false, error: "Give the reason — it goes on the record." };
  // Looked up WITHIN this tournament, so an id from another one finds nothing.
  const player = await prisma.player.findFirst({ where: { id: String(playerId), eventId } });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };
  if (player.status !== "confirmed") return { ok: false, error: `${player.name} isn't in the field.` };
  const his = await hisMatchesFromCards(eventId, player.id, false);
  // Prizes and a champion named with him in the order are confirmed again without him, and so is what was measured if HE won it.
  const back = await takeBackAwardsWith(
    eventId,
    PLAYER_DISQUALIFIED,
    async (tx) => {
      // A published draw is written down first, as for a withdrawal: his tie is a walkover, and no other tie moves.
      await keepPublishedDraw(tx, eventId);
      // Asked again under the lock: withdrawn, or disqualified, by somebody else while this waited.
      const out = await tx.player.updateMany({ where: { id: player.id, eventId, status: "confirmed" }, data: { status: "disqualified" } });
      if (out.count === 0) return { ok: false, error: `${player.name} isn't in the field.` };
      // Being disqualified is not a refund: what he was in by playing is written down as taken.
      await keepDefaultStakes(eventId, player.id, tx);
    },
    { disqualified: player.id },
  );
  if (!back.ok) return back;
  await workedAgainWithout(eventId, his, `${player.name} was disqualified`);

  await logAudit(eventId, "disqualified", `${player.name} was disqualified: ${why}`);
  // The skins need nobody: every hole is worked again without his card (`roundStrokes`). The record says it happened.
  if (await inSkinsHePlayed(eventId, player.id)) await logAudit(eventId, "skins.worked-again", skinsAgainWords(player.name));
  boardChanged(eventId);
  revalidatePath("/", "layout");
  // In a draw qualifying made, the two answers and the way to the second (G1 addendum); in any other, what his tie is now.
  const inDraw = (await disqualifiedInDraw(eventId)).find((d) => d.playerId === player.id);
  if (inDraw) return { ok: true, inDraw };
  // And in a team cup, the matches he leaves and what the Committee may do: the app concedes none of them (H10 F5).
  const said = [await knockoutWords(eventId, player), ...(await leftInLineup(eventId, player))].filter(Boolean).join(" ");
  return said ? { ok: true, said } : { ok: true };
}

/** Whether he has a stake in a skins game on a round he returned a score in. */
async function inSkinsHePlayed(eventId: string, playerId: string): Promise<boolean> {
  const pots = await prisma.skinsPot.findMany({ where: { eventId, entrants: { some: { playerId, confirmed: true } } }, select: { stageId: true } });
  if (pots.length === 0) return false;
  const played = await whoPlayed(eventId);
  return pots.some((p) => played.get(p.stageId)?.has(playerId));
}

/** What the Committee has to do next about his knockout, or "" where he has no tie open and no title. */
async function knockoutWords(eventId: string, player: { id: string; name: string }): Promise<string> {
  if ((await prisma.stage.count({ where: { eventId, type: { in: [...KNOCKOUT_STAGE_TYPES] } } })) === 0) return "";
  const state = await loadEventStateUncached(eventId);
  if (!state) return "";
  const draws = bracketDraws(state.brackets);
  const vacated = draws.find((d) => d.view.titleVacant && d.view.rounds[d.view.rounds.length - 1]?.matches[0]?.winnerId === player.id);
  // The only player of a flight was recorded as its winner without a match (24 Dec 2026): there was no Final to have won.
  if (vacated) return `${lonePlayerIn(vacated.view) ? "" : `${player.name} had won the Final. `}The title is the Committee's to give.`;
  const tie = myTie(draws, player.id);
  if (tie?.state !== "to-play" || (!tie.opponent && !tie.waitingOn)) return "";
  return tie.opponent
    ? `${player.name}'s tie with ${tie.opponent} is a walkover. Record it on the Bracket: ${tie.opponent} goes through.`
    : `${player.name}'s next tie is a walkover. Record it on the Bracket once his opponent is known.`;
}

export async function reinstatePlayer(playerId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const eventId = await requireStaffEvent();
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "reinstate a player");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const player = await prisma.player.findFirst({ where: { id: String(playerId), eventId } });
  if (!player) return { ok: false, error: "That player isn't in this tournament." };
  if (player.status !== "disqualified") return { ok: false, error: `${player.name} isn't disqualified.` };
  const his = await hisMatchesFromCards(eventId, player.id, true);
  // His card is back in the order, so what was given without him is confirmed again: a contest his disqualification emptied
  // and the committee gave to somebody else too. Nothing is given back to him by the app.
  const back = await takeBackAwardsWith(
    eventId,
    PLAYER_REINSTATED,
    async (tx) => {
      const back = await tx.player.updateMany({ where: { id: player.id, eventId, status: "disqualified" }, data: { status: "confirmed" } });
      if (back.count === 0) return { ok: false, error: `${player.name} isn't disqualified.` };
    },
    { reinstated: player.id },
  );
  if (!back.ok) return back;
  await workedAgainWithout(eventId, his, `${player.name} was reinstated`);

  await logAudit(eventId, "reinstated", `${player.name} was reinstated — the disqualification was withdrawn.`, { matchId: player.id });
  boardChanged(eventId);
  revalidatePath("/", "layout");
  return { ok: true };
}

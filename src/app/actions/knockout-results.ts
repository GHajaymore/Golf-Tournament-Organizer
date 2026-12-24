"use server";
import { revalidatePath } from "next/cache";
import { sessionOnScreen } from "@/lib/services/shown-event";
import { assertEventWritable, archiveRefusalOf } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { boardChanged } from "@/lib/services/board-refresh";
import { refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { loadEventState, loadEventStateUncached } from "@/lib/services/tournament";
import { checkTheOwedDraw, clearTieResult, loneStands, recordLoneWinnerUnderLock, resultHeldBecause, syncThirdPlace, tieAsSeenUnderLock, tieRoundWords } from "@/lib/services/knockout-result";
import { loneFlightsOf } from "@/lib/services/lone-flights";
import { takeBackAwardsWith } from "@/lib/services/confirm-again";
import { TIE_TAKEN_BACK } from "@/lib/domain/confirm-again";
import { outOfDateWords } from "@/lib/domain/card-write";
import { asThePageShowed, cleanSeen, cleanShowed, NOTHING_TO_TAKE_BACK } from "@/lib/domain/drawn-as-seen";
import { winTakenBack, wonWithoutAMatch } from "@/lib/domain/flight-of-one";
import { bracketDraws, tieByKey, marginWords } from "@/lib/domain/my-tie";
import { resultLine, tieStillHolds } from "@/lib/domain/knockout-play-by";

/** Organizer or Assistant Organizer, of a tournament that may still be written. */
async function requireStaffEvent(): Promise<string> {
  const session = await sessionOnScreen();
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin" && session.role !== "assistant") {
    throw new Error("Only an organizer or assistant can do that");
  }
  await assertEventWritable(session.eventId);
  return session.eventId;
}

/**
 * UNDO, AND CHANGE RESULT, ON A KNOCKOUT TIE (simplicity review, cut 3, 2026-11-14).
 *
 * Takes a recorded result off a tie, so the tie is waiting on a result again and
 * its winner leaves the tie it went on to. "Change result" on Score entry is this
 * and then the tie's two name buttons, which record through `recordTieResult`, the
 * one write of a knockout result from a list: there is no second write path.
 *
 * Like `recordTieResult` it is sent the tie's key AND its two players, so it
 * takes back the result of the tie the secretary was looking at, or nothing.
 * And it is sent the winner that page showed (`showed`, 24 Dec 2026): a colleague's
 * change since stands, and the refusal says whose result it is (`asThePageShowed`).
 * Refused, in words for the place the press was, when the winner has already
 * played on (`laterTieRefusal`, the same rule the bracket's tap asks): the later
 * result is named, and taking that back first is the way out.
 *
 * Staff only. Every Undo is on the record: who (the audit line's actor), when
 * (its time) and what (the round, both players, the result taken back).
 */
export async function undoTieResult(input: { key: string; players: string[]; showed?: string }): Promise<{ ok: boolean; error?: string; said?: string; heldBy?: string; undoes?: number }> {
  let eventId: string;
  try {
    eventId = await requireStaffEvent();
  } catch (e) {
    const archived = archiveRefusalOf(e);
    if (archived) return { ok: false, error: archived };
    throw e;
  }
  const { key, players } = input ?? ({} as typeof input);
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "take back a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string" || !Array.isArray(players) || players.length !== 2) {
    return { ok: false, error: "Choose the tie to take back." };
  }
  const sides = cleanSeen(players);
  const showed = cleanShowed(input.showed);
  if (sides === null || sides === "bad" || showed === null) return { ok: false, error: outOfDateWords("press") };
  const state = await loadEventState(eventId);
  if (!state) return { ok: false, error: "That tournament isn't available." };
  const draws = bracketDraws(state.brackets);
  const tie = tieByKey(draws, key);
  const m = tie?.match;
  if (!tie || !m) return { ok: false, error: "That tie isn't in the draw any more. Reload to see the draw as it is." };
  if (!tieStillHolds(m, players)) {
    return { ok: false, error: "The draw has changed: that place now holds a different tie. Reload to see the draw as it is." };
  }

  // A prize won on that result is confirmed again (U1). The tie is asked again under the event's lock, as the draw's own
  // take-back asks it: the draw may have changed, and another result been recorded at this place, since it was read. So what the
  // record says was taken back is read there, and so is whether a later result rests on it (`resultHeldBecause`).
  const found: { was: string; held?: { heldBy: string; undoes: number } } = { was: "" };
  const back = await takeBackAwardsWith(eventId, TIE_TAKEN_BACK, async (tx) => {
    const asSeen = await tieAsSeenUnderLock(tx, { eventId, key, seen: sides, pressed: { press: "take back", showed } });
    if (!asSeen.ok) {
      if (asSeen.heldBy) found.held = { heldBy: asSeen.heldBy, undoes: asSeen.undoes ?? 0 };
      return { ok: false, error: asSeen.error };
    }
    found.was = `${resultLine(tieRoundWords(asSeen.state, key), asSeen.tie.match)}${marginWords(asSeen.margin)}`;
    if (!(await clearTieResult(eventId, key, tx))) return { ok: false, error: NOTHING_TO_TAKE_BACK };
  });
  if (!back.ok) return { ...back, ...found.held };
  const { was } = found;
  await logAudit(eventId, "knockout.undo", `${was}: taken back on Score entry`);
  // A play-off for third not yet played follows the semi-finals it is made from.
  await syncThirdPlace(eventId);
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return { ok: true, said: was };
}

/**
 * "CHECK THE DRAW" ON THE BRACKET (Golf Product Lead, 23 Dec 2026): the draw is asked against the scores as they stand, as a
 * corrected card asks it. It offers no choice and is not a redraw. Staff only, and refused on a completed tournament, whose
 * Bracket does not offer it. Refused as busy, nothing is drawn again: the line and its button stay where they are.
 */
export async function checkTheDraw(): Promise<{ ok: boolean; error?: string; said?: string }> {
  let eventId: string;
  try {
    eventId = await requireStaffEvent();
  } catch (e) {
    const archived = archiveRefusalOf(e);
    if (archived) return { ok: false, error: archived };
    throw e;
  }
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "check the draw");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const checked = await checkTheOwedDraw(eventId);
  if (!checked.ok) return checked;
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return checked;
}

/**
 * THE ONLY PLAYER OF A FLIGHT IS RECORDED AS ITS WINNER, WITHOUT A MATCH (ruling of 24 Dec 2026). The app never does it by itself: it is
 * the Committee's to say. Sent the one tie of her flight and her id, off the note that names her (`LoneFlightNote`), and everything is
 * asked again under the event's lock (`recordLoneWinnerUnderLock`): a flight that holds anybody else, a plate, a player who has
 * left, a round open again and a completed tournament are all refused in words. Two staff pressing at once record her once, and both
 * are told yes: the press is offered only where nobody is recorded, so that is what its page showed (`asThePageShowed`).
 * `draw`: that this press found the draw owed a check and made it again, with her still alone in it (`TieRecorded`).
 *
 * Staff only, and on the record as every result is.
 */
export async function recordWinnerWithoutAMatch(key: string, playerId: string): Promise<{ ok: boolean; error?: string; said?: string; draw?: string }> {
  let eventId: string;
  try {
    eventId = await requireStaffEvent();
  } catch (e) {
    const archived = archiveRefusalOf(e);
    if (archived) return { ok: false, error: archived };
    throw e;
  }
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "record a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string" || typeof playerId !== "string" || !key || !playerId) return { ok: false, error: "Choose who won the tie." };
  const written = await recordLoneWinnerUnderLock({ eventId, key, playerId });
  if (!written.ok) return { ok: false, error: written.error };
  const said = wonWithoutAMatch(written.flight, written.player);
  // A colleague had recorded her: it is so already, and one line says it.
  if (written.does === "record") await logAudit(eventId, "knockout.result", said);
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return written.draw ? { ok: true, said, draw: written.draw } : { ok: true, said };
}

/**
 * AND THAT RECORD IS TAKEN BACK (ruling of 24 Dec 2026): her flight has no winner again and, with no other result in, the flights may
 * be changed. Only a win recorded without a match: a tie two players played is taken back where it was recorded (`undoTieResult`).
 * Hers may be taken back after she has left the tournament too. A prize or the title won on it is confirmed again, as after any
 * result (`takeBackAwardsWith`), and everything is asked on that transaction, behind the event's lock.
 *
 * `playerId` is whom its page showed as recorded, for the press is offered nowhere else: with somebody else recorded in that flight
 * by now, hers stands and the presser is told (`asThePageShowed`).
 */
export async function takeBackWinnerWithoutAMatch(key: string, playerId: string): Promise<{ ok: boolean; error?: string; said?: string }> {
  let eventId: string;
  try {
    eventId = await requireStaffEvent();
  } catch (e) {
    const archived = archiveRefusalOf(e);
    if (archived) return { ok: false, error: archived };
    throw e;
  }
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "take back a tie's result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if (typeof key !== "string" || typeof playerId !== "string" || !key || !playerId) return { ok: false, error: "Choose the tie to take back." };
  let said = "";
  const back = await takeBackAwardsWith(eventId, TIE_TAKEN_BACK, async (tx) => {
    const closedNow = await refuseScoreWriteIfCompleted(eventId, "take back a tie's result", tx);
    if (closedNow) return { ok: false, error: closedNow };
    const state = await loadEventStateUncached(eventId, undefined, tx);
    const lone = state ? loneFlightsOf(state).find((f) => f.lone.key === key)?.lone : undefined;
    const asked = asThePageShowed(loneStands(lone), { press: "take back", showed: playerId });
    if (!asked.ok) return { ok: false, error: asked.error };
    if (!state || !lone) return { ok: false, error: NOTHING_TO_TAKE_BACK };
    const held = resultHeldBecause(state, key);
    if (held) return { ok: false, error: held.said };
    if (!(await clearTieResult(eventId, key, tx))) return { ok: false, error: NOTHING_TO_TAKE_BACK };
    said = winTakenBack(lone.flight, lone.player);
  });
  if (!back.ok) return back;
  await logAudit(eventId, "knockout.undo", said);
  revalidatePath("/", "layout");
  boardChanged(eventId);
  return { ok: true, said };
}

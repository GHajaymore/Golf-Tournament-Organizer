"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { sessionOrRefusal } from "@/lib/services/shown-event";
import { archiveRefusalOf, assertEventWritable } from "@/lib/services/club-archive";
import { logAudit } from "@/lib/services/action-shared";
import { boardChanged } from "@/lib/services/board-refresh";
import { refuseScoreWriteIfCompleted, tournamentStatusNow } from "@/lib/services/tournament-status";
import { tournamentStatusUnderLock } from "@/lib/services/tournament-facts";
import { todayForEvent } from "@/lib/services/club-clock";
import { loadEventStateUncached } from "@/lib/services/tournament";
import { firstPlacesOf } from "@/lib/services/side-finish";
import { EVENT_BUSY_REFUSAL, lockEventFirst, refusedIfBusy } from "@/lib/services/round-cards";
import { actorName, takeBackPrizesOf } from "@/lib/services/confirm-again";
import { PLAYOFF_RECORDED, PLAYOFF_TAKEN_BACK } from "@/lib/domain/confirm-again";
import {
  answerPlayoffs,
  playersIn,
  playoffRecordedDetail,
  playoffTakenBackDetail,
  readPlayoffs,
  storePlayoffs,
  type PlayoffAnswer,
  type PlayoffChange,
} from "@/lib/domain/first-place";

/**
 * A PLAY-OFF DECIDED IT (ruling 1, 14 Dec 2026): the committee says it once, in the Make results final box, for the
 * tournament's first place and for each flight's. `domain/first-place.ts` holds the rule; this is its only writer.
 *
 * Two sides of a four-ball or a scramble are answered the same way, a side by its players (`firstPlacesOf`).
 *
 * The organizer's, as making the results final is. From play over until they are final: after that it goes through Reopen,
 * as every result does (Rule 20.2e). Only a player who is level for that first place on the score is accepted, worked out
 * here and never taken from the caller, and what is kept is who was level, so a card corrected afterwards drops it.
 */
async function adminEventOrRefusal(): Promise<{ eventId: string } | { refused: string }> {
  const press = await sessionOrRefusal();
  if ("refused" in press) return press;
  const { session } = press;
  if (!session) throw new Error("Not authenticated");
  if (session.role !== "admin") return { refused: "Only an organizer can say who won the play-off." };
  try {
    await assertEventWritable(session.eventId);
  } catch (e) {
    const refused = archiveRefusalOf(e);
    if (refused) return { refused };
    throw e;
  }
  return { eventId: session.eventId };
}

/** The payload as it came: a `"use server"` export is a public endpoint. Null where it is not a list of answers. */
function answersFrom(input: unknown): PlayoffAnswer[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > 100) return null;
  const answers = input.map((entry): PlayoffAnswer | null => {
    const a = (entry ?? {}) as Record<string, unknown>;
    if (typeof a.groupId !== "string" || typeof a.winnerId !== "string") return null;
    return { groupId: a.groupId, winnerId: a.winnerId, endedAt: typeof a.endedAt === "string" ? a.endedAt : "" };
  });
  return answers.every((a): a is PlayoffAnswer => a !== null) ? answers : null;
}

const NOT_YET = "Say who won the play-off once play is over: close every round first.";

/** `answers`: one for each first place being answered, `winnerId` "" for "use countback". */
export async function settleFirstPlace(answers: PlayoffAnswer[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await adminEventOrRefusal();
  if ("refused" in gate) return { ok: false, error: gate.refused };
  const { eventId } = gate;
  const said = answersFrom(answers);
  if (!said) return { ok: false, error: "Choose who won the play-off." };
  const resultsClosed = await refuseScoreWriteIfCompleted(eventId, "say who won a play-off");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  if ((await tournamentStatusNow(eventId))?.status.step !== "play-over") return { ok: false, error: NOT_YET };
  const state = await loadEventStateUncached(eventId);
  if (!state) return { ok: false, error: "That tournament isn't available." };
  const places = await firstPlacesOf(state);
  const actor = await actorName();
  const today = await todayForEvent(eventId);

  const run = () =>
    prisma.$transaction(
      async (tx): Promise<{ ok: true; changes: PlayoffChange[] } | { ok: false; error: string }> => {
        await lockEventFirst(tx, eventId);
        // Asked again under the lock: the results made final, a round opened to be corrected, or another flight answered, while
        // this waited.
        const closedNow = await refuseScoreWriteIfCompleted(eventId, "say who won a play-off", tx);
        if (closedNow) return { ok: false, error: closedNow };
        if ((await tournamentStatusUnderLock(tx, eventId, today))?.status.step !== "play-over") return { ok: false, error: NOT_YET };
        const event = await tx.event.findUnique({ where: { id: eventId }, select: { firstPlacePlayoffs: true } });
        const answered = answerPlayoffs(places, readPlayoffs(event?.firstPlacePlayoffs), said);
        if (!answered.ok) return answered;
        await tx.event.update({ where: { id: eventId }, data: { firstPlacePlayoffs: storePlayoffs(answered.facts) } });
        // A prize given to one of the players who were level was given on the countback: it is confirmed again. No other moves.
        for (const c of answered.changes) {
          if (c.moved) await takeBackPrizesOf(tx, eventId, c.place.level.flatMap((p) => playersIn(p.id)), c.winner ? PLAYOFF_RECORDED : PLAYOFF_TAKEN_BACK, actor);
        }
        return { ok: true, changes: answered.changes };
      },
      { maxWait: 5_000, timeout: 15_000 },
    );
  const done = await refusedIfBusy(run, EVENT_BUSY_REFUSAL);
  if (!done.ok) return done;

  for (const { place, winner, was } of done.changes) {
    if (winner) await logAudit(eventId, "first-place.play-off", playoffRecordedDetail(place, winner.name));
    else if (was) await logAudit(eventId, "first-place.countback", playoffTakenBackDetail(place, was));
  }
  boardChanged(eventId);
  revalidatePath("/", "layout");
  return { ok: true };
}

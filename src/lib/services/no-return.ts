import "server-only";
import { prisma } from "../db";
import { isIndividualStrokeRound } from "../stage-types";
import { holesPlayed } from "../domain/handicap";
import { hasLeftTheField } from "../domain/left-the-field";
import { noReturnRefusal } from "../domain/started";
import { strokeCutField } from "./stroke-cut";
import { logAudit, roundWordsFor } from "./action-shared";

/**
 * THE NR MARK, WRITTEN (the Golf Pro's ruling "started-mark", 8 Dec 2026).
 *
 * The committee marks a player's card for one round "NR": they started and no
 * card came back. Before a percentage cut is made the mark counts the player as
 * a starter (`startedTheRound`); after it is made it is a record and never
 * moves the cut — nothing here calls `applyStrokeCut`, and neither the
 * survivors' rows nor `Stage.cutMadeAt` is written.
 *
 * NOT A DOOR. This is a service; the role-checked server action that calls it
 * (staff of the event, `refuseScoreWriteIfCompleted`, `boardChanged`) arrives
 * with its first screen. The caller passes who and when.
 *
 * TWO RULES THAT KEEP THE MADE CUT WHERE IT IS:
 * - A card row is how the app records who made a cut (`strokeCutField` reads
 *   "holds a card for the round"). So a mark that would CREATE a row in a round
 *   a cut was made into, for a player the cut left out, is refused: it would
 *   put them back in the field.
 * - Undo never deletes a row, even one the mark created. A blank row with no
 *   mark reads "did not start" everywhere, and deleting a survivor's row would
 *   cut them.
 */

type Result = { ok: true; changed: boolean } | { ok: false; error: string };

/** Who set the mark: `email` is stored on the card (as `approvedBy` is), `name` is the audit line's actor. */
export interface MarkedBy {
  email: string;
  name: string;
}

async function roundAndPlayer(eventId: string, stageId: string, playerId: string) {
  const stage = await prisma.stage.findFirst({
    where: { id: stageId, eventId },
    select: { id: true, type: true, format: true, holes: true },
  });
  if (!stage || !isIndividualStrokeRound(stage)) return { error: "That round isn't in this tournament." } as const;
  const player = await prisma.player.findFirst({
    where: { id: playerId, eventId },
    select: { id: true, name: true, status: true },
  });
  // Confirmed, or out of the field since (ruling 5: NR then WD is a starter). Never pending or waitlisted.
  if (!player || !(player.status === "confirmed" || hasLeftTheField(player.status))) {
    return { error: "That player isn't in this tournament's field." } as const;
  }
  return { stage, player } as const;
}

export async function markNoReturn(eventId: string, stageId: string, playerId: string, by: MarkedBy, at: Date): Promise<Result> {
  const found = await roundAndPlayer(eventId, stageId, playerId);
  if ("error" in found) return { ok: false, error: found.error as string };
  const { stage, player } = found;
  const round = await roundWordsFor(eventId, stageId);

  // A cut has been made into this round and left this player out: there is no card to mark.
  const field = await strokeCutField(eventId, stageId);
  if (field && !field.has(playerId)) {
    return { ok: false, error: `${player.name} did not make the cut into ${round}, so there is no card to mark.` };
  }

  const holes = holesPlayed(stage.holes);
  const outcome = await prisma.$transaction(async (tx): Promise<Result> => {
    const card = await tx.scorecard.findFirst({
      where: { eventId, stageId, playerId },
      select: { id: true, status: true, strokes: true, noReturnAt: true },
    });
    const refused = noReturnRefusal(card, holes);
    if (refused) return { ok: false, error: refused };
    if (card?.noReturnAt) return { ok: true, changed: false };
    if (card) {
      // The holes stay as they are (ruling 2): only the mark is written.
      await tx.scorecard.update({ where: { id: card.id }, data: { noReturnAt: at, noReturnBy: by.email } });
    } else {
      // The blank card `applyStrokeCut` writes for a survivor, carrying the mark.
      await tx.scorecard.create({
        data: {
          eventId,
          stageId,
          playerId,
          strokes: JSON.stringify(new Array(holes).fill(null)),
          status: "entered",
          noReturnAt: at,
          noReturnBy: by.email,
        },
      });
    }
    return { ok: true, changed: true };
  });
  if (outcome.ok && outcome.changed) {
    await logAudit(eventId, "card.no-return", `${playerId}'s ${round} card marked NR: started, no card returned`, { actor: by.name });
  }
  return outcome;
}

export async function clearNoReturn(eventId: string, stageId: string, playerId: string, by: MarkedBy): Promise<Result> {
  const found = await roundAndPlayer(eventId, stageId, playerId);
  if ("error" in found) return { ok: false, error: found.error as string };
  const card = await prisma.scorecard.findFirst({
    where: { eventId, stageId, playerId },
    select: { id: true, noReturnAt: true },
  });
  if (!card?.noReturnAt) return { ok: true, changed: false };
  // Never a delete: the row may be a survivor's, and without the mark a blank row reads "did not start".
  await prisma.scorecard.update({ where: { id: card.id }, data: { noReturnAt: null, noReturnBy: null } });
  await logAudit(eventId, "card.no-return.undo", `${playerId}'s ${await roundWordsFor(eventId, stageId)} card: the NR mark was taken off`, {
    actor: by.name,
  });
  return { ok: true, changed: true };
}

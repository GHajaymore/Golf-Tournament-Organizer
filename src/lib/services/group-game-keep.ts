import "server-only";
import type { Prisma } from "@prisma/client";
import { groupGameToKeep } from "../domain/pot-audience";
import { DERIVED_LABEL, isDerivedKind } from "../domain/derived-games";

/**
 * A CHANGE TO THE TEE SHEET KEEPS EVERY GROUP'S OPT-OUT GAME WITH ITS PEOPLE
 * (money finding A2.5, 8 Dec 2026).
 *
 * A group's opt-out game has no rows for the players in it: they are in because
 * they are in the group, read live from the sheet by the group's name
 * (`potAudience`). A redraw that removed or re-peopled that name entered the
 * whole field, or four other players, and charged them the stake.
 *
 * So, in the same transaction as the sheet write, every such game whose people
 * the change would move (`groupGameToKeep`) is written down as the list it
 * always was: each player who was in it by silence gets the row opt-out
 * counted them as having ("in, and counted as paid"), any row already there
 * (unpaid, or out) is left exactly as it is, and the game becomes a NAMED list
 * (opt-in), so its membership is the rows and no longer the group's name. The
 * same people are in it, owing the same, before and after the change.
 *
 * Only the pots decided per player (`isDerivedKind`). A Nassau or a match game
 * is between the match's sides and has no membership to keep.
 *
 * Each game kept is a line in Recent changes, by count so no name is stored;
 * returns how many were kept.
 */
export async function keepGroupGamesWithTheirPlayers(
  tx: Prisma.TransactionClient,
  eventId: string,
  stageId: string,
  beforeJson: string,
  afterJson: string,
  actor: string,
): Promise<number> {
  const games = await tx.sideGame.findMany({
    where: { eventId, stageId, entryMode: "opt-out", NOT: { groupKey: "" } },
    select: { id: true, kind: true, groupKey: true, entrants: { select: { playerId: true } } },
  });
  if (games.length === 0) return 0;
  const field = (await tx.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } })).map((p) => p.id);

  let kept = 0;
  for (const game of games) {
    if (!isDerivedKind(game.kind)) continue;
    const keep = groupGameToKeep(game.groupKey, beforeJson, afterJson, field);
    if (!keep) continue;
    const recorded = new Set(game.entrants.map((e) => e.playerId));
    const silent = keep.filter((id) => !recorded.has(id));
    if (silent.length > 0) {
      await tx.sideGameEntry.createMany({
        data: silent.map((playerId) => ({ sideGameId: game.id, playerId, confirmed: true, excluded: false })),
        skipDuplicates: true,
      });
    }
    await tx.sideGame.update({ where: { id: game.id }, data: { entryMode: "opt-in" } });
    await tx.auditLog.create({
      data: {
        eventId,
        actor: actor || "system",
        action: "sidegame.kept",
        detail: `${game.groupKey}'s ${DERIVED_LABEL[game.kind].toLowerCase()} kept its ${keep.length} player${keep.length === 1 ? "" : "s"} through the tee sheet change.`,
      },
    });
    kept++;
  }
  return kept;
}

import "server-only";
import type { Prisma } from "@prisma/client";
import { groupGameToKeep } from "../domain/pot-audience";
import { DERIVED_LABEL, isDerivedKind } from "../domain/derived-games";

/**
 * A CHANGE TO THE TEE SHEET KEEPS EVERY GROUP'S OPT-OUT GAME WITH ITS PEOPLE
 * (money finding A2.5; Golf Pro rulings, 8 Dec 2026).
 *
 * A group's opt-out game has no rows for the players in it: they are in because
 * they are in the group, read live from the sheet by the group's name
 * (`potAudience`). A redraw that removed or re-peopled that name entered the
 * whole field, or four other players, and charged them the stake.
 *
 * So, before the sheet changes, every such game whose people the change would
 * move (`groupGameToKeep`) has them written down as its `offeredTo`. Nothing
 * else is touched: the game stays opt-out, no row is written, and nobody is
 * recorded as having paid. The kept people stay in BY SILENCE, so the opt-out
 * rule still holds for them ("you pay for a round you played": a no-show owes
 * nothing), and a stake somebody really recorded stands as it did (ruling 3).
 * A player the redraw puts into the group is offered the game and is in only
 * once ticked In (ruling 2, `potDoorAudience`).
 *
 * Once written down it is never rewritten: a later redraw cannot move the game
 * either. Only the pots decided per player (`isDerivedKind`); a Nassau or a
 * match game is between the match's sides and has no membership to keep.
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
  const games = (
    await tx.sideGame.findMany({
      where: { eventId, stageId, entryMode: "opt-out", NOT: { groupKey: "" } },
      select: { id: true, kind: true, groupKey: true, offeredTo: true },
    })
  ).filter((g) => (g.offeredTo ?? []).length === 0 && isDerivedKind(g.kind));
  if (games.length === 0) return 0;
  const field = (await tx.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } })).map((p) => p.id);

  let kept = 0;
  for (const game of games) {
    if (!isDerivedKind(game.kind)) continue;
    const keep = groupGameToKeep(game.groupKey, beforeJson, afterJson, field);
    if (!keep || keep.length === 0) continue;
    await tx.sideGame.update({ where: { id: game.id }, data: { offeredTo: keep } });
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

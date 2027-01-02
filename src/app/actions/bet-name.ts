"use server";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { agreedPeopleUnder, requirePotAccess, AD_HOC_NAME_MAX } from "@/lib/services/game-access";
import { logAudit } from "@/lib/services/action-shared";
import { oneId } from "@/lib/domain/one-id";
import { groupOfGame } from "@/lib/domain/pot-audience";

/**
 * Renaming a side bet.
 *
 * The name is not a label on a bet — it IS the bet's key. Every game hangs off
 * `(round, kind, name)`, the settle-up groups by it, and `potAudience` reads it
 * to decide who a pot may charge. So this is not a text edit; it re-points
 * money, and it is written that way.
 *
 * It exists because the alternative was worse. There is no rename today, so
 * fixing a typo means deleting and recreating — and both entry tables are
 * `onDelete: Cascade`, so that destroys the entrant rows INCLUDING `confirmed`:
 * the record of who actually handed over cash. Asking four people who has paid
 * and re-ticking them from memory is not a way to fix a spelling, in an app
 * whose whole job is to record money.
 *
 * Allowed after the round has settled, deliberately. The money re-derives from
 * the cards, so a rename moves no figure; refusing it would freeze a typo in
 * place exactly when everybody is looking at it. Every rename is audited.
 *
 * Records money. Never moves it.
 */

export interface RenameResult {
  ok: boolean;
  error?: string;
}

export async function renameBet(
  stageId: string,
  fromKeyInput: string,
  toKeyInput: string,
): Promise<RenameResult> {
  stageId = oneId(stageId) ?? "";
  const from = (fromKeyInput ?? "").trim();
  const to = (toKeyInput ?? "").trim();

  /**
   * The FIELD's game has no name to change.
   *
   * An empty key is the tournament's own pot, and its identity is "the club's"
   * rather than anything somebody typed. Letting it be renamed would turn the
   * field's money into a named bet that `potAudience` then resolves against a
   * tee sheet — the club's pot quietly becoming one fourball's.
   */
  if (!from) return { ok: false, error: "The club's own pot doesn't have a name to change." };
  if (!to) return { ok: false, error: "Give it a name." };
  if (to.length > AD_HOC_NAME_MAX) {
    return { ok: false, error: `Keep the name under ${AD_HOC_NAME_MAX} characters` };
  }

  /**
   * EVERY game under the old name moves together.
   *
   * A crew running skins and a birdie pot as one bet settles as one bet. Moving
   * the row somebody happened to be looking at would split their money into two
   * labels and leave half of it under a name nobody recognises. So every one of them has to be his to run.
   */
  const [pots, games] = await Promise.all([
    prisma.skinsPot.findMany({ where: { stageId, groupKey: from }, select: { net: true, scope: true } }),
    prisma.sideGame.findMany({ where: { stageId, groupKey: from }, select: { kind: true } }),
  ]);

  /**
   * BOTH names are checked, and that is the point.
   *
   * The old one says this bet is yours to change. The new one says you are
   * allowed to be called that — without it, rename is a way to acquire an
   * identity you could not have created: point your bet at "Group 1" and
   * `potAudience` resolves its audience to that fourball, which in opt-out
   * mode enters them and charges them the stake.
   */
  const mine = await requirePotAccess(stageId, from, { games: [...pots, ...games], changes: null });
  if (!mine.ok) return { ok: false, error: mine.error };

  const target = await requirePotAccess(stageId, to, { games: [], changes: null });
  if (!target.ok) return { ok: false, error: target.error };

  const eventId = mine.eventId;

  // Asked before "the same name is nothing to do": a rename whose answer was lost may have been kept, and
  // the old name put back over it is then not stored, so it is not a yes.
  if (pots.length + games.length === 0) {
    return { ok: false, error: `No game on this round is called ${from} now. Reload the page to see its name.` };
  }
  if (from === to) return { ok: true };

  /**
   * AND THE NEW NAME MUST BE FREE — of every game, not just this kind.
   *
   * The unique keys would not always stop this: a skins pot moving onto a name
   * that only has a birdie pot violates nothing, and the two would silently
   * become one crew's money under one label. The name is the identity, so any
   * existing use of it is a merge.
   */
  const [potsThere, gamesThere] = await Promise.all([
    prisma.skinsPot.count({ where: { stageId, groupKey: to } }),
    prisma.sideGame.count({ where: { stageId, groupKey: to } }),
  ]);
  if (potsThere + gamesThere > 0) {
    return { ok: false, error: `There is already a game called ${to} on this round.` };
  }

  // A group's game keeps its people under the new name, so the rename moves no figure. A pot ticked in by name has them already.
  const stage = await prisma.stage.findUnique({ where: { id: stageId }, select: { teeSheet: true } });
  const group = groupOfGame({ groupKey: from, agreedWith: [] }, stage?.teeSheet ?? "") ?? [];
  // A group's game is for the group playing it, and its name says which group: a game that goes by the sheet keeps the name while a name put down by somebody outside the group is on it. The desk may.
  const outside = { confirmed: false, playerId: { notIn: [...group] } };
  const asks = mine.isStaff || group.length === 0 ? 0
    : ((await agreedPeopleUnder(eventId, stageId, from)).sets > 0 ? 0 : await prisma.skinsEntry.count({ where: { ...outside, pot: { stageId, groupKey: from } } })) +
      (await prisma.sideGameEntry.count({ where: { ...outside, excluded: false, sideGame: { stageId, groupKey: from, agreedWith: { isEmpty: true } } } }));
  if (asks > 0) return { ok: false, error: "Somebody who is not in this group now has asked to join this game, so only the organizer can rename it. They can take their own name off it first." };

  // One transaction: a rename that moved the skins and not the birdie pot
  // would leave one crew's money under two names, which is the failure this
  // whole action exists to prevent.
  await prisma.$transaction([
    prisma.skinsPot.updateMany({ where: { stageId, groupKey: from }, data: { groupKey: to } }),
    prisma.sideGame.updateMany({
      where: { stageId, groupKey: from, agreedWith: { isEmpty: true }, OR: [{ entryMode: "opt-out" }, { kind: { in: ["nassau", "match"] } }] },
      data: { agreedWith: [...group] },
    }),
    prisma.sideGame.updateMany({ where: { stageId, groupKey: from }, data: { groupKey: to } }),
  ]);

  await logAudit(eventId, "bet.rename", `${from} is now ${to} (${pots.length + games.length} game(s))`);

  revalidatePath("/", "layout");
  return { ok: true };
}

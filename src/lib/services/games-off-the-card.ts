import "server-only";
import { DERIVED_LABEL, type DerivedKind } from "../domain/derived-games";
import { potAudience } from "../domain/pot-audience";
import { isPotEntryMode, potMembership, type PotDecision, type PotEntryMode } from "../domain/pot-entry";
import { isSkinsScope, skinsGameLabel } from "../domain/skins-pot";
import { SOMETHING_TO_PLAY_FOR, type LockDb } from "./tournament-facts";

/** The side games worked off a course's card: par says what is a birdie, and the stroke index which holes a player has a stroke on. */
const WORKED_OFF_THE_CARD = ["birdies", "eagles", "low-net"] as const satisfies readonly DerivedKind[];

/**
 * The games whose money moves with the card in each of these rounds, the club's and each group's, by the names the money screens give
 * them: one of those kinds, or net skins. The rest (low gross, twos, gross skins, and the bets on a match, read off its stored holes)
 * pay the same at any course. So does a game with nothing to play for or nobody in it, which is left out; who has only asked is in.
 */
export async function gamesOffTheCard(db: LockDb, eventId: string, stageIds: string[]): Promise<Map<string, string[]>> {
  const found = new Map<string, string[]>();
  if (stageIds.length === 0) return found;
  const where = { eventId, stageId: { in: stageIds }, ...SOMETHING_TO_PLAY_FOR };
  const orderBy = { createdAt: "asc" } as const;
  const stages = await db.stage.findMany({ where: { eventId, id: { in: stageIds } }, select: { id: true, holes: true, teeSheet: true } });
  const players = await db.player.findMany({ where: { eventId }, select: { id: true, status: true } });
  const everybody = players.map((p) => p.id);
  const field = players.filter((p) => p.status === "confirmed").map((p) => p.id);
  const add = (game: { stageId: string; groupKey: string; agreedWith: readonly string[] }, label: string, mode: PotEntryMode, decisions: readonly PotDecision[]) => {
    const audience = potAudience(game, stages.find((s) => s.id === game.stageId)?.teeSheet ?? "", field);
    const { entrants, pending } = potMembership(mode, audience, decisions, everybody);
    if (entrants.length + pending.length === 0) return;
    found.set(game.stageId, [...(found.get(game.stageId) ?? []), game.groupKey ? `${game.groupKey} — ${label}` : label]);
  };
  for (const kind of WORKED_OFF_THE_CARD) {
    const games = await db.sideGame.findMany({
      where: { ...where, kind },
      orderBy,
      select: { stageId: true, groupKey: true, agreedWith: true, entryMode: true, entrants: { select: { playerId: true, confirmed: true, excluded: true } } },
    });
    for (const g of games) add(g, DERIVED_LABEL[kind], isPotEntryMode(g.entryMode) ? g.entryMode : "opt-in", g.entrants);
  }
  const netSkins = await db.skinsPot.findMany({
    where: { ...where, net: true },
    orderBy,
    select: { stageId: true, groupKey: true, scope: true, entrants: { select: { playerId: true, confirmed: true } } },
  });
  for (const pot of netSkins) {
    const label = skinsGameLabel(true, isSkinsScope(pot.scope) ? pot.scope : "full", stages.find((s) => s.id === pot.stageId)?.holes ?? 18);
    // A skins pot is ticked in by name: nobody is agreed on it but the people with a stake (`groupOfGame`).
    add({ ...pot, agreedWith: [] }, label, "opt-in", pot.entrants.map((e) => ({ ...e, excluded: false })));
  }
  return found;
}

/**
 * OF THE ROUNDS A PRESS WOULD GIVE A CARD TO, THE ONE IN THE WAY, or null. A round whose own results are worked out from a card is first
 * (`results`): `games` is null. Gross match play keeps its results whatever the card is, but not the money of a game worked off it, so
 * the first of those with such a game is next, with its games. With neither, nothing anybody has seen changes and the press is saved.
 * Every door that can give a closed round a card asks this, and the games are read only where it comes down to them.
 */
export async function whatACardWouldChange<R extends { stageId: string; results: boolean }>(
  db: LockDb,
  eventId: string,
  rounds: readonly R[],
): Promise<{ round: R; games: string[] | null } | null> {
  const worked = rounds.find((r) => r.results);
  if (worked) return { round: worked, games: null };
  const paid = await gamesOffTheCard(db, eventId, rounds.map((r) => r.stageId));
  for (const round of rounds) {
    const games = paid.get(round.stageId);
    if (games) return { round, games };
  }
  return null;
}

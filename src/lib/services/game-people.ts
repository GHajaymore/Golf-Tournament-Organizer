import "server-only";
import { prisma } from "../db";
import { getSession } from "@/lib/auth";
import { parseTeeSheet } from "../domain/tee-sheet";
import { potAudience } from "../domain/pot-audience";
import { groupGamesMovedTo } from "../domain/group-games-door";
import { isMatch } from "../tournament-shape";
import { screensShownForAction } from "./screens-shown";
import { NOT_IN_THIS_GAME, START_NEEDS_YOU, notAskedYet, type WhereToChange } from "../domain/game-press";

/** Somebody's identical write landed first on the same unique key (Prisma's P2002): read again, never retried in a loop. */
export const isUniqueViolation = (e: unknown): boolean => !!e && typeof e === "object" && (e as { code?: string }).code === "P2002";

/**
 * WHERE THIS PERSON HAS A GAME'S BOX, as a link (Golf, "Stake on Money" 1; the design, section 5). Asked of `relocate` through
 * `groupGamesMovedTo`, never written again: a tournament's staff with Winners & money shown keep the groups' games there; a player,
 * other staff and a casual round are sent to Side games. Read from the request on the server, never from anything the press sent.
 */
export async function whereToChange(eventId: string, stageId: string): Promise<WhereToChange> {
  const session = await getSession();
  const sideGames: WhereToChange = { says: "Side games", href: `/group-games?round=${encodeURIComponent(stageId)}` };
  if (!session) return sideGames;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { shape: true } });
  const to = groupGamesMovedTo(session.viewRole, isMatch(event?.shape), await screensShownForAction(session), stageId);
  return to ? { says: "Winners & money", href: to } : sideGames;
}

/**
 * WHO MAY BE NAMED IN A PLAYERS' GAME, ONE RULE (piece D: the Principal Engineer's "one press" design, 1.5 and A1). It was written
 * twice, in `setSideGameEntrants` and `setSkinsEntrants`; a start that carries its people is a third reader, so the rule lives here
 * and all three ask it.
 *
 * The consent rule, per KIND OF STORE (Golf, "Piece D: four more" 1): on a name that is no tee-sheet group, a PLAYER may name only
 * himself and people who already hold a row of their own under that name in the same store, put down by `requestSideGameEntry` /
 * `requestSkinsEntry`, which only ever write their caller. A row on skins is a word about skins, never about a side game. Staff may
 * name anybody in the game's audience.
 */
export type GameStore = "side" | "skins";

/**
 * The consent rule's refusal, in the players doors' words, or null. `ids`: the people to be named, already narrowed to this event.
 * Asked only of a player, on a name the round's tee sheet does not hold.
 */
export async function consentRefusal(store: GameStore, stageId: string, groupKey: string, presserId: string | null, ids: readonly string[]): Promise<string | null> {
  const asked =
    store === "side"
      ? await prisma.sideGame.findMany({ where: { stageId, groupKey }, select: { entrants: { select: { playerId: true } } } })
      : await prisma.skinsPot.findMany({ where: { stageId, groupKey }, select: { entrants: { select: { playerId: true } } } });
  const consented = new Set(asked.flatMap((g) => g.entrants.map((e) => e.playerId)));
  if (presserId) consented.add(presserId);
  const uninvited = ids.filter((id) => !consented.has(id));
  return uninvited.length > 0 ? notAskedYet(uninvited.length) : null;
}

/**
 * THE PEOPLE A START NAMES (the design, A1), asked in this order, each after the name has been found to be his, so a made-up id is
 * answered before anything is said of who holds a row under the name:
 *
 *   1. every id is a confirmed player of this event, inside the game's audience          everybody   `NOT_IN_THIS_GAME`
 *   2. the list holds the presser himself                                                 a player    `START_NEEDS_YOU`
 *   3. everybody else already holds a row under the name, in this store (consent)         a player    the players doors' sentence
 *
 * Staff are asked 1 only: the two-tick floor is the form's, not the door's.
 */
export async function whoMayBeNamed(p: {
  eventId: string;
  stageId: string;
  groupKey: string;
  store: GameStore;
  isStaff: boolean;
  playerId: string | null;
  ids: readonly string[];
}): Promise<string | null> {
  const [stage, field] = await Promise.all([
    prisma.stage.findUnique({ where: { id: p.stageId }, select: { teeSheet: true } }),
    prisma.player.findMany({ where: { eventId: p.eventId, status: "confirmed" }, select: { id: true } }),
  ]);
  const teeSheet = stage?.teeSheet ?? "";
  const audience = new Set(potAudience({ groupKey: p.groupKey, agreedWith: [] }, teeSheet, field.map((f) => f.id)));
  if (p.ids.some((id) => !audience.has(id))) return NOT_IN_THIS_GAME;
  if (p.isStaff) return null;
  if (!p.playerId || !p.ids.includes(p.playerId)) return START_NEEDS_YOU;
  const onSheet = parseTeeSheet(teeSheet)?.groups.some((g) => g.name === p.groupKey);
  if (!p.groupKey || onSheet) return null;
  return consentRefusal(p.store, p.stageId, p.groupKey, p.playerId, p.ids);
}

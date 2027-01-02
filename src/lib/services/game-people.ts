import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { getSession } from "@/lib/auth";
import { parseTeeSheet } from "../domain/tee-sheet";
import { potAudience } from "../domain/pot-audience";
import { groupGamesMovedTo } from "../domain/group-games-door";
import { isMatch } from "../tournament-shape";
import { screensShownForAction } from "./screens-shown";
import { myPlayerIds } from "./me";
import { NOT_IN_THIS_GAME, NO_STAKE_FROM_OUTSIDE_THE_FIELD, START_NEEDS_YOU, notAskedYet, type WhereToChange } from "../domain/game-press";
import { GAME_HAS_STARTED } from "../domain/pot-entry";
import { gameHasStarted } from "./playing-history";
import { agreedPeopleUnder } from "./game-access";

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
 * A STAKE IS TAKEN ONLY FROM A PLAYER WHO IS IN THE FIELD (Golf Product Lead, 28 Dec 2026). The one reader the three "the cash is in"
 * doors ask (a side game, a skins game, a contest) before a name is marked as paid: this player is a confirmed player of this event,
 * or the sentence. A paid stake is kept for somebody who leaves afterwards (`potMembership`), so the moment it is taken is the
 * moment to ask. Never asked when a stake is handed back: that is the record of money returned, and it stays open for anybody.
 *
 * One player, or the names a tick list brings in (the contest's): one read either way, on the caller's transaction where it has
 * one. Nobody to ask of is no refusal.
 */
export async function stakeFromTheFieldRefusal(
  eventId: string,
  playerId: string | readonly string[],
  db: Pick<Prisma.TransactionClient, "player"> = prisma,
): Promise<string | null> {
  const ids = [...new Set(typeof playerId === "string" ? [playerId] : playerId)];
  if (ids.length === 0) return null;
  const inTheField = await db.player.count({ where: { id: { in: ids }, eventId, status: "confirmed" } });
  return inTheField === ids.length ? null : NO_STAKE_FROM_OUTSIDE_THE_FIELD;
}

/**
 * WHO MAY BE NAMED IN A PLAYERS' GAME, ONE RULE (piece D: the Principal Engineer's "one press" design, 1.5 and A1). It was written
 * twice, in `setSideGameEntrants` and `setSkinsEntrants`; a start that carries its people is a third reader, so the rule lives here
 * and all three ask it.
 *
 * The consent rule, per KIND OF STORE (Golf, "Piece D: four more" 1): on a name that is no tee-sheet group, a PLAYER may name only
 * himself and people who have given their own word, put down by `requestSideGameEntry` / `requestSkinsEntry`, which only ever write
 * their caller. A row on skins is a word about skins, never about a side game. Staff may name anybody in the game's audience.
 *
 * A PERSON'S WORD IS FOR THE GAME THEY GAVE IT ON (Golf Product Lead, 28 Dec 2026). It is one of two things: a row of their own
 * on THIS game (their name put down, or their stake in it), or a stake of theirs already PAID, in the same store, in a game under
 * the name that the presser has paid into too. A name put down on one game says nothing of another game under the same name, and "I am out" is a word about nothing.
 */
export type GameStore = "side" | "skins";

/**
 * The consent rule's refusal, in the players doors' words, or null. `gameId`: the row of the game being written, REQUIRED, and
 * null at a start (no game stands yet, so only a paid stake under the name speaks). `ids`: the people to be named, already
 * narrowed to this event. Asked only of a player, on a name the round's tee sheet does not hold, or one agreed between more
 * than one set of people.
 */
export async function consentRefusal(
  store: GameStore,
  stageId: string,
  groupKey: string,
  gameId: string | null,
  presserId: string | null,
  ids: readonly string[],
): Promise<string | null> {
  const games: { id: string; entrants: { playerId: string; confirmed: boolean; excluded: boolean }[] }[] =
    store === "side"
      ? await prisma.sideGame.findMany({
          where: { stageId, groupKey },
          select: { id: true, entrants: { select: { playerId: true, confirmed: true, excluded: true } } },
        })
      : (
          await prisma.skinsPot.findMany({ where: { stageId, groupKey }, select: { id: true, entrants: { select: { playerId: true, confirmed: true } } } })
        ).map((pot) => ({ id: pot.id, entrants: pot.entrants.map((e) => ({ ...e, excluded: false })) }));
  const consented = new Set(
    games.flatMap((g) =>
      g.entrants
        // "I am out" is never a word for a game.
        .filter((e) => !e.excluded)
        // A name put down counts on the game it was put down on; a paid stake counts from any game the presser has paid into.
        .filter((e) => (gameId !== null && g.id === gameId) || (e.confirmed && g.entrants.some((p) => p.confirmed && p.playerId === presserId)))
        .map((e) => e.playerId),
    ),
  );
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
 *   3. everybody else has a stake paid under the name, in this store (consent)            a player    the players doors' sentence
 *
 * Staff are asked 1 only: the two-tick floor is the form's, not the door's.
 *
 * "The presser himself" is ANY entry at his own address (`myPlayerIds`): a parent and a child entered under one address are one
 * sign-in, and whichever of the two the form names, the person pressing is in the game.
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
  // One name is one set of people: a game started under it is between those its games were agreed between, else the sheet's group. The desk names either.
  const among = (agreedWith: readonly string[]) => potAudience({ groupKey: p.groupKey, agreedWith }, teeSheet, field.map((f) => f.id));
  const agreed = await agreedPeopleUnder(p.eventId, p.stageId, p.groupKey);
  const audience = new Set([...among(agreed.people), ...(p.isStaff ? among([]) : [])]);
  if (p.ids.some((id) => !audience.has(id))) return NOT_IN_THIS_GAME;
  if (p.isStaff) return null;
  const session = await getSession();
  const mine = await myPlayerIds(p.eventId, session?.email ?? "");
  if (!p.playerId || !p.ids.some((id) => mine.has(id))) return START_NEEDS_YOU;
  const others = p.ids.filter((id) => !mine.has(id));
  if (await gameHasStarted(p.eventId, p.stageId, others)) return GAME_HAS_STARTED;
  const onSheet = parseTeeSheet(teeSheet)?.groups.some((g) => g.name === p.groupKey);
  // Two agreements under one name are two sets of people: neither speaks for the other.
  if (!p.groupKey || (onSheet && agreed.sets <= 1)) return null;
  // A start: no game stands yet, so nobody's name is down on it. His own entries need nobody's word; anybody else with a score is the desk's to tick in.
  return consentRefusal(p.store, p.stageId, p.groupKey, null, p.playerId, others);
}

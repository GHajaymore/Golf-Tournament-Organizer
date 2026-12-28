import "server-only";
import { prisma } from "../db";
import { canSeeLeaderboard } from "../tournament-settings";
import { settingsOf } from "./tournament";
import { isMatch } from "../tournament-shape";
import { ranksTheBoard } from "../domain/derived-games";
import { seesPot } from "../domain/pot-audience";
import { myPlayerIds } from "./me";
import { moneyFor, roundMoneyFor, type MoneyView, type PlayerLens, type RoundMoneyView } from "./expenses";

/**
 * THE MONEY A SCREEN SHOWS, and the only door to it: the viewer is a required argument, so a screen cannot read the whole
 * record and forget to ask who is looking (`a-private-board-is-private-everywhere.test.ts` refuses one that does).
 *
 *   staff          every pot by group, every balance, every winner: they settle the day.
 *   a player       the field's pots, his own group's and any game he is in; his own who-owes-whom; and, while the organizer
 *                  keeps the standings from players, no pot the standings settle.
 *   a casual round the whole of it to everybody in it: they are one group, with no organizer keeping anything from them.
 *
 * Nothing is worked out here. `expenses.ts` does the arithmetic once, for everybody, and this says which of it is shown.
 */
export interface MoneyViewer {
  email: string;
  name?: string;
  /** What they ARE, which is what the actions will accept from them. */
  role: "admin" | "assistant" | "player";
  /** Who they are looking AS: an organizer previewing the player's side is shown what a player is. */
  viewRole: "admin" | "assistant" | "player";
}

async function eventOf(eventId: string) {
  return prisma.event.findUnique({ where: { id: eventId } });
}

/** What this viewer is shown of the money; nothing to say (undefined) is the whole record. */
export async function playerLensFor(viewer: MoneyViewer, eventId: string): Promise<PlayerLens | undefined> {
  if (viewer.viewRole !== "player") return undefined;
  const event = await eventOf(eventId);
  if (!event || isMatch(event.shape)) return undefined;
  return { held: !canSeeLeaderboard(settingsOf(event), viewer.viewRole) };
}

/** The tournament's ledger, as this viewer is shown it. */
export async function moneyShownTo(viewer: MoneyViewer, eventId: string): Promise<MoneyView> {
  return moneyFor(eventId, viewer.email, {
    name: viewer.name,
    isStaff: viewer.role === "admin" || viewer.role === "assistant",
    lens: await playerLensFor(viewer, eventId),
  });
}

/** What the pots paid round by round, as this viewer is shown it. */
export async function roundMoneyShownTo(viewer: MoneyViewer, eventId: string): Promise<RoundMoneyView> {
  return roundMoneyFor(eventId, viewer.email, await playerLensFor(viewer, eventId));
}

/**
 * The games a screen may name to this viewer, as a question asked of each one (`seesPot`). Staff and a casual round are shown
 * every game. `mine` is every entry this person holds here, read once.
 *
 * `agreedWith` is REQUIRED of every game asked about, so no screen can judge a group's game by the sheet as it is now: a side
 * game hands its own (`SideGame.agreedWith`), a skins game the people who agreed a game under its name (`agreedUnderTheName`).
 */
export async function gamesShownTo(
  viewer: MoneyViewer,
  eventId: string,
  teeSheetJson: string,
  fieldIds: string[],
): Promise<{
  lens: PlayerLens | undefined;
  mine: ReadonlySet<string>;
  shows: (game: { groupKey: string; entryMode: string; entrantIds: string[]; agreedWith: readonly string[] }) => boolean;
}> {
  const lens = await playerLensFor(viewer, eventId);
  const mine = lens ? await myPlayerIds(eventId, viewer.email) : new Set<string>();
  return {
    lens,
    mine,
    shows: (game) => !lens || seesPot({ ...game, teeSheetJson, fieldIds, mine: [...mine] }),
  };
}

/** Said to the staff, beside the pots, while players are not shown who won them. */
export const POTS_HELD_FROM_PLAYERS = "Players can't see who won these pots until you publish the standings.";

/** Whether this event has a pot its players are not shown the winner of (`POTS_HELD_FROM_PLAYERS`). */
export async function potsHeldFromPlayers(eventId: string): Promise<boolean> {
  const event = await eventOf(eventId);
  if (!event || isMatch(event.shape) || canSeeLeaderboard(settingsOf(event), "player")) return false;
  const pots = await prisma.sideGame.findMany({
    where: { eventId, buyInCents: { gt: 0 } },
    select: { kind: true, groupKey: true },
  });
  return pots.some(ranksTheBoard);
}

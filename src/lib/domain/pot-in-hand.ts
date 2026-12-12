import type { Net } from "./expenses";
import { potCents } from "./money";
import type { PotEntryMode } from "./pot-entry";

/**
 * A TICKED STAKE IS CASH IN THE POT, AND THE ORGANIZER HOLDS IT (ruled 12 Dec 2026).
 *
 * "Who paid in" records money the organizer has been handed. The settle-up used to read only who won and who lost, so a
 * player who had handed over $10 and lost it was told to pay the winner $10 as well, and nothing said who held the $40.
 * The pot is therefore a party to the settle-up: a ticked stake is a payment made to it, and it pays the winners. The app
 * records this. It never moves money.
 *
 * ONLY WHERE SOMEBODY TICKED. A casual round and a group's own game are written in for everybody as the game is agreed, and
 * an everyone-in pot has no tick to read, so nobody has said where that cash is: there the players settle with each other.
 */
export const THE_POT = "the-pot";
/** What a person reads where a player's name would be. */
export const THE_POT_NAME = "The organizer, from the pot";

export function stakesInHand(pot: {
  /** "" for the field's own pot; a group's game is between its players. */
  groupKey: string;
  entryMode: PotEntryMode;
  casual: boolean;
  /** False for a tournament completed before the correction: it keeps the settle-up it published. */
  corrected: boolean;
  stakeCents: number;
  /** Everybody ticked as paid in. */
  ticked: readonly string[];
}): Net[] {
  if (!pot.corrected || pot.casual || pot.groupKey !== "" || pot.entryMode !== "opt-in") return [];
  if (pot.stakeCents <= 0 || pot.ticked.length === 0) return [];
  return [
    ...pot.ticked.map((playerId) => ({ playerId, netCents: pot.stakeCents })),
    { playerId: THE_POT, netCents: -potCents(pot.stakeCents, pot.ticked.length) },
  ];
}

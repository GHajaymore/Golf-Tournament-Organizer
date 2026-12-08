import { combinedBalances, type Net } from "./expenses";
import { settle, type Transfer } from "./money";

/**
 * A STAKE THE ORGANIZER HOLDS IS ALREADY PAID (money finding A1, 8 Dec 2026).
 *
 * A pot's entrant is somebody whose stake is in it: `potMembership`'s `entrants` are "stakes actually in the pot", and a
 * ticked entry means "the organizer has the cash" (`domain/pot-entry.ts`). Somebody still owing the stake is `pending` and
 * is never charged. So by the time a pot settles, every stake it charged has ALREADY changed hands, to whoever holds the
 * pot.
 *
 * Each pot's RESULT is still a player's won less their stake (Bea, out of a $10 skins game she lost, is -$10: that is the
 * game's answer and the round's payout sheet says it). But the settle-up asks a different question, what is LEFT to hand
 * over, and fed the results straight to `settle()` it asked a held stake for a second time: three players each hand the
 * organizer $10, Ann wins every skin, and the list said Bea pays Ann $10 and Cat pays Ann $10. Bea was out $20 for a $10
 * stake, and the $30 the organizer holds was never on the list at all.
 *
 * The answer is the one the cash gives: the holder is a PARTY to the ledger. A held stake is a payment already made, from
 * the player to the holder, folded in exactly as a recorded settle-up is: the player +stake, the holder -stake. Bea's
 * standing is then nought, and the one handover left is the holder paying Ann the $30 he holds.
 *
 * ONE function says it (`heldStakeNets`), and every settle-up over a pot asks it through `settleWithHeldStakes` or adds
 * its nets in beside the result (`gameNets`), at exactly the place the pot's result is added, so a pot not yet final holds
 * no stake on the list either (final only, `docs/claude/money.md`). `held-stakes-are-counted-in-one-place.test.ts`
 * refuses a second copy. A Nassau and "the match" hold no stake (nobody collects for a bet between two sides), so they
 * never ask.
 *
 * TourneyHQ works money out and records it. It never moves it: the holder is a line on a list, not an account.
 */

/** The holder's id on the ledger. Never a player's (a player's id is a cuid), and never stored as one. */
export const STAKE_HOLDER_ID = "stake-holder";

/** What the list calls the holder. */
export const STAKE_HOLDER_NAME = "The organizer (stakes held)";

export function isStakeHolder(id: string): boolean {
  return id === STAKE_HOLDER_ID;
}

/**
 * The stakes a settled pot holds, as payments already made: each entrant +stake, the holder -stake for each. Sums to
 * nought. Nothing for a free pot or an empty one.
 */
export function heldStakeNets(pot: { stakeCents: number; entrantIds: readonly string[] }): Net[] {
  const stake = Number.isFinite(pot.stakeCents) ? Math.max(0, Math.round(pot.stakeCents)) : 0;
  const entrants = [...new Set(pot.entrantIds.filter((id) => !!id && !isStakeHolder(id)))];
  if (stake === 0 || entrants.length === 0) return [];
  return [
    ...entrants.map((playerId) => ({ playerId, netCents: stake })),
    { playerId: STAKE_HOLDER_ID, netCents: -stake * entrants.length },
  ];
}

/** Who hands what to whom over ONE settled pot: its result plus the stakes it holds. The pot card's list. */
export function settleWithHeldStakes(
  result: readonly Net[],
  pot: { stakeCents: number; entrantIds: readonly string[] },
): Transfer[] {
  return settle(combinedBalances([...result], heldStakeNets(pot)));
}

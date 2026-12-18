import { combinedBalances, type Net } from "./expenses";
import { settle, type Transfer } from "./money";
import type { PartyKind } from "./who-pays-whom";

/**
 * A STAKE THE ORGANIZER HOLDS IS ALREADY PAID (money finding A1, 8 Dec 2026).
 *
 * A pot's entrant is somebody whose stake is in it: `potMembership`'s `entrants` are "stakes actually in the pot", and a
 * ticked entry means "the organizer has the cash" (`domain/pot-entry.ts`). Somebody still owing the stake is `pending` and
 * is never charged. So by the time a club's pot settles, every stake it charged has ALREADY changed hands, to whoever
 * holds the pot.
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
 * WHO HOLDS A STAKE (`stakesAreHeld`). A pot the CLUB runs for its field: the organizer ticks a stake when the cash is in
 * hand. Not a casual round, whose players set their games up between themselves with nobody collecting (R12; starting a
 * casual game puts every player in at once, so the tick there says "in", not "paid to somebody"), and not a group's own
 * game inside a club's event (a fourball's skins, settled on the 18th green among the four). Those settle between the
 * players, as they always have: "Cat pays Bea $10".
 *
 * ONE function says it (`heldStakeNets`), with every fact it needs REQUIRED, and every settle-up over a pot asks it
 * through `settleWithHeldStakes` or adds its nets in beside the result (`gameNets`), at exactly the place the pot's result
 * is added, so a pot not yet final holds no stake on the list either (final only, `docs/claude/money.md`).
 * `held-stakes-are-counted-in-one-place.test.ts` refuses a second copy. A Nassau and "the match" hold no stake (nobody
 * collects for a bet between two sides), so they never ask.
 *
 * TourneyHQ works money out and records it. It never moves it: the holder is a line on a list, not an account.
 */

/** The holder's id on the ledger. Never a player's (a player's id is a cuid), and never stored as one. */
export const STAKE_HOLDER_ID = "stake-holder";

/**
 * What the list calls the holder: the pot itself, so "The pot (stakes held) pays Ann $30" reads the same at a club in any
 * country (no "organizer" written by hand) and whoever holds the cash pays from it.
 */
export const STAKE_HOLDER_NAME = "The pot (stakes held)";

export function isStakeHolder(id: string): boolean {
  return id === STAKE_HOLDER_ID;
}

/**
 * THE POT IS A PARTY TO THE HANDOVERS AND NEVER A PERSON (F-g, the Principal Engineer's ruling, 8 Dec 2026).
 *
 * Once a stake is held, the holder is one more party in the ONE netting (`settle()` over the standing), so the tin pays
 * the winners and empties exactly: never a second, separate settle-up. But it is not somebody in the field. It is never
 * a row in a list of people, never counted among who owes, never in a report's standing, and a payment is never recorded
 * TO it (a stake goes in by the tick, `recordSettlement`). These two functions are the only place that answer "is this end
 * of a line the pot", so every reader is right without knowing the rule:
 *
 * - `partyKindOf`: which kind of party an id on the ledger is. Every handover's `fromKind` / `toKind` is stamped by it.
 * - `peopleAndPot`: the standing split into the people (exactly the field's rows) and what the pot still has to pay out
 *   (its net, negated; `null` when no stake is held in the event at all). The people sum to exactly that figure.
 *
 * `moneyFor` is the one caller of `peopleAndPot` (`held-stakes-are-counted-in-one-place.test.ts`).
 */
export function partyKindOf(id: string): PartyKind {
  return isStakeHolder(id) ? "pot" : "player";
}

/**
 * MAY THE POT BE RECORDED AS PAYING THIS PLAYER THIS MUCH (F-g, Security F1, 8 Dec 2026)? Only when the list as it stands
 * holds a line from the pot to that player, and never more than that line. Otherwise a record of the pot paying somebody
 * it owes nothing would make a pot appear where no stake is held, or turn the pot into a creditor ("Bea pays the pot"), a
 * line nobody can ever mark paid. `lines` is the ledger's own netting (`moneyFor(...).transfers`), never the caller's.
 */
export function potMayPay(
  lines: ReadonlyArray<{ fromPlayerId: string; toPlayerId: string; cents: number }>,
  toPlayerId: string,
  cents: number,
): boolean {
  const line = lines.find((t) => partyKindOf(t.fromPlayerId) === "pot" && t.toPlayerId === toPlayerId);
  return line !== undefined && cents > 0 && cents <= line.cents;
}

export function peopleAndPot<N extends { playerId: string; netCents: number }>(
  nets: readonly N[],
): { people: N[]; potToPayOutCents: number | null } {
  const people: N[] = [];
  let pot: number | null = null;
  for (const n of nets) {
    if (partyKindOf(n.playerId) === "pot") pot = (pot ?? 0) - n.netCents;
    else people.push(n);
  }
  return { people, potToPayOutCents: pot };
}

/** Does somebody hold this pot's stakes before play? The club's field pot: yes. A casual round or a group's own game: no. */
export function stakesAreHeld(pot: { casual: boolean; groupKey: string }): boolean {
  return !pot.casual && pot.groupKey.trim() === "";
}

/** A settled pot, as the held-stakes rule needs it. Every field required. */
export interface HeldPot {
  stakeCents: number;
  entrantIds: readonly string[];
  /** The event is a casual round (`isMatch(event.shape)`). */
  casual: boolean;
  /** The group whose own game this is; "" for the field's. A contest is always the field's. */
  groupKey: string;
}

/**
 * The stakes a settled pot holds, as payments already made: each entrant +stake, the holder -stake for each. Sums to
 * nought. Nothing for a free pot, an empty one, or a pot whose stakes nobody holds (`stakesAreHeld`).
 */
export function heldStakeNets(pot: HeldPot): Net[] {
  if (!stakesAreHeld(pot)) return [];
  const stake = Number.isFinite(pot.stakeCents) ? Math.max(0, Math.round(pot.stakeCents)) : 0;
  const entrants = [...new Set(pot.entrantIds.filter((id) => !!id && !isStakeHolder(id)))];
  if (stake === 0 || entrants.length === 0) return [];
  return [
    ...entrants.map((playerId) => ({ playerId, netCents: stake })),
    { playerId: STAKE_HOLDER_ID, netCents: -stake * entrants.length },
  ];
}

/** Who hands what to whom over ONE settled pot: its result plus the stakes it holds. The pot card's list. */
export function settleWithHeldStakes(result: readonly Net[], pot: HeldPot): Transfer[] {
  return settle(combinedBalances([...result], heldStakeNets(pot)));
}

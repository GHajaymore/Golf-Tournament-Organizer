import { THE_POT } from "./pot-in-hand";

/**
 * A RECORDED PAYMENT THAT TURNS ROUND WHILE A GAME WAITS (Golf Product Lead, 24 Dec 2026, ruling 1: "B, narrowly"; row M12).
 *
 * zz-Bea paid zz-Ann the $10 a game said she owed, and recorded it. The game then went back to "not final" (a card
 * corrected, a round reopened), so the list read "zz-Ann owes zz-Bea $10.00": hand back money she will probably be owed
 * again at the close. Two payments where none was needed, and a wrong second press is recorded as a real payment.
 *
 * NOT ONE FIGURE IS WORKED OUT DIFFERENTLY. Every payment still counts, against shared costs and games alike, and the
 * list is made by `settle` exactly as before (`domain/money.ts`): nothing is left out of the sum, so nobody can be called
 * square who is not. This file is asked AFTER the list is made, and says only how much of a line the app does not ASK for
 * yet. TourneyHQ records money and never moves it.
 *
 * A line waits only where all three are true, and only up to the third:
 *   1. a game with money in it is not final;
 *   2. the payer and the payee of the line both have a stake in such a game, the same one;
 *   3. the line runs back along payments the payee has recorded to the payer: up to their total, less any the other way.
 * Anything over that on the same line is asked today, with its press. A line to or from the pot never waits, and nor does
 * a line to a third person: `settle` chooses the pairs, so a debt it routes elsewhere is asked as it always was. That is
 * safe, not perfect (the ruling's own doubt).
 */

/** A payment: a line of the settle-up still to be made, or one already recorded. Whole cents. */
export interface Payment {
  fromPlayerId: string;
  toPlayerId: string;
  cents: number;
}

export interface WaitingFacts {
  /** Each game with money in it that is not final: who has a stake in it. None: nothing waits. */
  gamesWaiting: readonly (readonly string[])[];
  /** Every payment recorded in the tournament. */
  paid: readonly Payment[];
}

/** How many cents of this line wait for a game: 0 to the whole line. */
export function waitingPart(line: Payment, facts: WaitingFacts): number {
  const { fromPlayerId: payer, toPlayerId: payee } = line;
  if (payer === THE_POT || payee === THE_POT) return 0;
  if (!facts.gamesWaiting.some((stakes) => stakes.includes(payer) && stakes.includes(payee))) return 0;
  const recorded = (from: string, to: string) =>
    facts.paid.filter((p) => p.fromPlayerId === from && p.toPlayerId === to).reduce((sum, p) => sum + p.cents, 0);
  const runsBack = recorded(payee, payer) - recorded(payer, payee);
  return Math.max(0, Math.min(line.cents, runsBack));
}

/** A person's figure as it is asked now: what stands, less the part that waits, never past nought. */
export function askedNow(netCents: number, waitsCents: number): number {
  const asked = Math.max(0, Math.abs(netCents) - Math.max(0, waitsCents));
  return netCents < 0 && asked > 0 ? -asked : asked;
}

/** Under a line of the settle-up none of which is asked yet. No press beside it. */
export const LINE_WAITS = "Waits for a game that is not final yet.";

/** Under what is asked, where part of it waits. `amount` is the part that waits, written in the club's money. */
export function moreWaits(amount: string): string {
  return `${amount} more waits for a game that is not final yet.`;
}

/** Beside a person's figure in Where everybody stands. */
export function waitsForAGame(amount: string): string {
  return `${amount} waits for a game`;
}

/** Said to the one who would be asked to hand it back, in place of "You owe". */
export function paidYouAndWaits(payee: string, amount: string): string {
  return `${payee} has paid you ${amount}, and a game you are both in is not final yet. Nothing to hand back now. It is worked out when the game is final.`;
}

/** Said to the one who paid, in place of "You're owed". */
export function youPaidAndWaits(payer: string, amount: string): string {
  return `You have paid ${payer} ${amount}, and a game you are both in is not final yet. It is counted when the game is final.`;
}

/**
 * What the door answers a press on an amount that waits (a second phone, or a page opened before the game went back).
 * `asked`: what of the line may be recorded now, or "" where the whole line waits.
 */
export function waitingRefusal(from: string, to: string, waits: string, asked: string): string {
  const said = `Not recorded. ${waits} from ${from} to ${to} waits for a game that is not final yet. It is worked out when the game is final.`;
  return asked ? `${said} ${asked} can be recorded now.` : said;
}

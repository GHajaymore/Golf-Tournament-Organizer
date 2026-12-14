import { cleanIsoDate, playingRoundDays } from "./round-dates";

/**
 * WHICH ROUND OF A DAY IS BEING PLAYED (F-SAMEDAY-36, 13 Dec 2026).
 *
 * A 36-hole day has two rounds under one date, and the app took the last one dated today: at breakfast, with nothing
 * scored, My card, Today, the console and Score entry all opened on Round 2, and Round 1's scores went on Round 2's
 * card. Rounds are played in their order, so the round being played is the FIRST of the day that is not finished,
 * whatever its format, and the last only once every one is finished. What is on a later round's card moves nothing: it is
 * most likely a score in the wrong place.
 *
 * NO DIRECTIVE and no clock: the caller is told the club's day. `currentDatedRoundIndex` (services/tournament.ts) is the
 * one caller, and every screen reads its answer as `state.boardStage` / `state.activeStage`;
 * `the-current-round-is-asked-in-one-place.test.ts` refuses a second.
 */

/**
 * THE ROUNDS PLAYED ON THE LAST DAY OF PLAY THAT HAS COME, by position, in play order. Empty when no round's own day has
 * come, so a tournament nobody dated, and one still ahead, are asked the rules they always were.
 *
 * The first round may have no day of its own: it is played on the event's first day (`playingRoundDays`). That day is
 * lent to it here only to put it beside a round dated the same; it never makes an undated tournament a dated one.
 */
export function roundsOfTheDay(
  rounds: readonly { playedOn: string }[],
  /** The event's first day, or "". */
  startOn: string,
  /** The club's day, yyyy-mm-dd. */
  today: string,
): number[] {
  let day = "";
  for (const r of rounds) {
    const own = cleanIsoDate(r.playedOn);
    if (own && own <= today) day = own;
  }
  if (!day) return [];
  const days = playingRoundDays(rounds.map((r, i) => ({ id: String(i), playedOn: r.playedOn })), startOn);
  return rounds.flatMap((_, i) => (days.get(String(i)) === day ? [i] : []));
}

/**
 * IS THIS ROUND FINISHED, SO THE NEXT ONE OF THE DAY MAY BEGIN? The committee has closed it (or the tournament), or
 * every card it is owed has come in: returned, which is signed (Rule 3.3b), as `cardsIn` counts them; for a round of
 * matches, every match over.
 *
 * A ROUND THAT DECIDES WHO PLAYS THE NEXT ONE IS NOT FINISHED UNTIL THAT IS DECIDED. With every card in and the cut not
 * made, nobody knows whose round the next one is, and the step left to the committee is on this one.
 *
 * Nothing owed is not everything in: a round robin nobody has drawn, and a knockout, whose results are its draw, are
 * finished when they are closed.
 */
export function roundIsFinished(round: {
  closed: boolean;
  /** Cards returned, sides in, or matches over. */
  cardsIn: number;
  /** How many the round is owed: its own field's, after any cut into it, less anybody out. */
  owed: number;
  /** The next round's field is cut from this one, and the cut has not been made. */
  cutWaits: boolean;
}): boolean {
  return round.closed || (!round.cutWaits && round.owed > 0 && round.cardsIn >= round.owed);
}

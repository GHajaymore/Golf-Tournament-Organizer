import { cleanIsoDate, playingRoundDays } from "./round-dates";

/**
 * WHICH ROUND OF A DAY IS BEING PLAYED (F-SAMEDAY-36, 13 Dec 2026).
 *
 * A 36-hole day has two rounds under one date, and the app took the last one dated today: at breakfast, with nothing
 * scored, My card, Today, the console and Score entry all opened on Round 2, and Round 1's scores went on Round 2's
 * card. Rounds are played in their order, so the day starts on its first round, whatever its format.
 *
 * TWO QUESTIONS, KEPT APART (the review of #1785). The DESK, the public board and the standings follow the FIELD
 * (`roundTheFieldIsOn`): on to the next round when every card is in, when the round is closed, or when more than half the
 * field is out on the next one, so a no-show holds nobody. A PLAYER follows his OWN card, match or tee time
 * (`ownRoundOfTheDay`): nobody's default waits for somebody else's card. And a press beats both (`my-card-round.ts`).
 *
 * NO DIRECTIVE and no clock: the caller is told the club's day and time. `currentDatedRoundIndex` (services/tournament.ts)
 * asks the first, and every screen reads its answer as `state.boardStage` / `state.activeStage`; `services/me.ts` asks the
 * second. `the-current-round-is-asked-in-one-place.test.ts` refuses another.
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
 * THE DRAWN ROUND ROBIN WHOSE OWN DAY CAME LAST, by position, or -1. Its day releases the round before it, though a match of
 * that one is still out (the ruling of 18 Dec 2026): on league night the members turn up to play this week's matches.
 *
 * - Not drawn, its day releases nothing: there is nothing to enter there.
 * - A day it shares with another round is the field rule's to decide (`roundTheFieldIsOn`), so it answers -1.
 * - A later round that is no round robin, or is not drawn, leaves it as it was: once its day has come it never goes back.
 */
export function drawnRoundRobinOfItsDay(
  /** Every playing round in play order; `drawn` is a round robin with matches. */
  rounds: readonly { playedOn: string; drawn: boolean }[],
  /** The event's first day, or "": lent to the first round, as `roundsOfTheDay` lends it. */
  startOn: string,
  /** The club's day, yyyy-mm-dd. */
  today: string,
): number {
  const days = [...playingRoundDays(rounds.map((r, i) => ({ id: String(i), playedOn: r.playedOn })), startOn).values()];
  let at = -1;
  rounds.forEach((r, i) => {
    if (r.drawn && days[i] && days[i] <= today && (at < 0 || days[i] >= days[at])) at = i;
  });
  return at >= 0 && days.filter((d) => d === days[at]).length === 1 ? at : -1;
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

/**
 * IS THE FIELD OUT ON THIS ROUND? More than half of it has a score: cards, sides or matches, in the round's own unit.
 *
 * Not the first score, which is as likely one in the wrong place; and not the first tee time, which cannot tell a slow
 * group on the 16th from somebody who never came. At exactly half, the last groups of the round before may still be out.
 */
export function roundIsUnderWay(round: { started: number; total: number }): boolean {
  return round.total > 0 && round.started * 2 > round.total;
}

/**
 * THE ROUND THE FIELD IS ON, among the day's rounds in play order: from the LAST that is under way (else the first), the
 * first not finished; the last of the day once all are. So one missing card holds the club on Round 1 only until Round 2 is
 * under way, and a cut made on paper does not hold it either.
 */
export function roundTheFieldIsOn(day: readonly number[], round: (index: number) => { finished: boolean; underWay: boolean }): number {
  // One round a day is most days, and asks nothing of the cards.
  if (day.length < 2) return day[0] ?? -1;
  const at = day.map(round);
  const from = Math.max(0, at.map((r) => r.underWay).lastIndexOf(true));
  const open = at.findIndex((r, i) => i >= from && !r.finished);
  return day[open >= 0 ? open : day.length - 1];
}

/** One player's part in a round, whatever the round is kept on: his card, his side's card, his matches, his tie. */
export type RoundPart = {
  /** He plays in it. False once it is drawn without him, its cut has left him out, or he has said he is not playing. */
  his: boolean;
  /** Something of it is written down. */
  begun: boolean;
  /** All of it is in: his card full (his own, where partners each keep one), his side's one card in, every match of his over. */
  done: boolean;
};

/**
 * THE ROUND OF THE DAY THIS PLAYER IS ON, by place among the day's rounds, or -1 where none is his to play.
 *
 * It starts from the last round he has begun (a card begun is where he is, whatever the board or the clock says), else his
 * first. A score on a later round before anybody has played an earlier one is a score in the wrong place, and is not a
 * round begun. From there it goes past a round when his part of it is in, or when he has nothing on it and either his own time on the next
 * round's published sheet has come or the field is already out on it. It never goes into a round whose field is not settled
 * yet, and it never takes him off a card or a match still in play: a slow group stays on the 16th.
 */
export function ownRoundOfTheDay(
  rounds: readonly (RoundPart & {
    open: boolean;
    /** Who plays it is still to be decided: its cut, or the draw its qualifiers go into. */
    waits: boolean;
    /** His group's time on the round's PUBLISHED sheet has come, by the club's clock. */
    timeCome: boolean;
    /** It is the day's first, or somebody has a score on one before it (or that one is closed). */
    reached: boolean;
  })[],
  /** The round the field is on, by place among the day's. */
  field: number,
): number {
  const his = rounds.flatMap((r, i) => (r.open && r.his ? [i] : []));
  if (his.length === 0) return -1;
  let at = Math.max(0, his.map((i) => rounds[i].begun && rounds[i].reached && !rounds[i].waits).lastIndexOf(true));
  while (at + 1 < his.length) {
    const here = rounds[his[at]];
    const next = rounds[his[at + 1]];
    const gone = here.done || (!here.begun && (next.timeCome || field >= his[at + 1]));
    if (next.waits || !gone) break;
    at += 1;
  }
  return his[at];
}

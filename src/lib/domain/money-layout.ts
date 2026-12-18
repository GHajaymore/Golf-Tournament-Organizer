/**
 * Whether a round's money can be shown yet.
 *
 * Final only, never live. A skins pot mid-round is money that can still move:
 * a player looking at £40 on the 14th who finishes with nothing has been told
 * something the app had no business claiming, and he will remember it. The
 * carry is the whole character of skins — one hole can take the lot — so a
 * running position is not an early view of the answer, it is a different
 * number that happens to look like one.
 *
 * A round is final when every hole that will be played has been returned. An
 * abandoned round never reaches that, which is correct: its pot has not been
 * won and should not be reported as if it had.
 *
 * ── This file used to also hold `moneyLayoutFor` ──────────────────────────
 *
 * It answered "does this screen have a ledger?" from the org KIND. That is a
 * second implementation of a rule `resolveMoneyMode` already owns, and it
 * disagreed the moment a club set one tournament to split: the override was
 * honoured by the tab and overruled by the layout, so the organizer got a
 * money screen with no ledger on it. `me/money/page.tsx` was fixed to stop
 * asking it, which left the function dead — imported by nothing but its own
 * test, and still wrong.
 *
 * Removed on 2026-08-18 rather than left lying about. Dead code that encodes a
 * superseded rule is not inert: the next person to need "should this screen
 * show a ledger?" finds a function with exactly that name and reintroduces the
 * bug. One rule, one reader — `resolveMoneyMode` for the ledger and the kitty,
 * `moneyScreenApplies` for whether the screen exists at all.
 */
/**
 * EVERY SIDE GAME, AND WHEN ITS AMOUNT MAY BE REPORTED (2026-10-23).
 *
 * The question is never "has the event happened" — it is "CAN THE AMOUNT STILL
 * CHANGE" (CLAUDE.md, "Money: what may be reported while a round is live"):
 *
 *   when-the-round-is-final   the amount is a share RELATIVE to everybody else's
 *                             card, so any hole still to play can move it. A skin
 *                             carries into the next hole; a birdie on the 3rd is a
 *                             fifth of the pot once four more are made; low gross
 *                             and low net mid-round are whoever is furthest round.
 *   as-each-bet-is-decided    a wager between two sides on a match or a segment
 *                             of one. A front nine that is over, or a match closed
 *                             out 3&2, cannot be re-decided by holes still to come,
 *                             so it pays the moment it is decided — withholding it
 *                             would hide a settled result.
 *   when-a-winner-is-named    nobody's card records who was nearest the pin: the
 *                             committee names the winner. A name is NEEDED but
 *                             not ENOUGH: until the round is closed (or the
 *                             tournament Completed) the name is only who is
 *                             leading. In a casual round, which has no Close,
 *                             every card in is the close. `contestMoneyIsFinal`
 *                             says when it pays.
 *
 * `gameNets` asks this of every game it settles, and `saveSideGame` offers no
 * kind that is not here, so a game added later has to say which it is.
 */
export const SIDE_GAME_PAYS = {
  skins: "when-the-round-is-final",
  "low-gross": "when-the-round-is-final",
  "low-net": "when-the-round-is-final",
  birdies: "when-the-round-is-final",
  eagles: "when-the-round-is-final",
  twos: "when-the-round-is-final",
  nassau: "as-each-bet-is-decided",
  match: "as-each-bet-is-decided",
  contest: "when-a-winner-is-named",
} as const;

export type SideGameKind = keyof typeof SIDE_GAME_PAYS;
export type WhenItPays = (typeof SIDE_GAME_PAYS)[SideGameKind];

/** The games a round's cards (or its matches) settle: every kind but a contest and skins, which have their own tables. */
export const CARD_SIDE_GAMES = ["low-gross", "low-net", "birdies", "eagles", "twos", "nassau", "match"] as const;

export function isSideGameKind(kind: string): kind is SideGameKind {
  return Object.prototype.hasOwnProperty.call(SIDE_GAME_PAYS, kind);
}

/** When this game's amount may be reported, or null for a kind the app does not know (which pays nothing). */
export function paysWhen(kind: string): WhenItPays | null {
  return isSideGameKind(kind) ? SIDE_GAME_PAYS[kind] : null;
}

/**
 * WHETHER A NAMED CONTEST'S MONEY IS FINAL (Golf Pro R13, 8 Dec 2026; finding
 * contest-live-8dec). The one rule; every sink asks it, through
 * `contestFinalityFor` in services/expenses.ts.
 *
 * A closest to the pin can change until the LAST group has played the hole
 * (the afternoon wave beats the morning's leader), and the committee can
 * still change a name it ticked. So a ticked winner is only who is LEADING:
 *
 *   no winner named              never final (closing a round names nobody)
 *   the tournament Completed     final: the result is official
 *   a contest on ONE round       final once THAT round is closed
 *   a contest on the whole event final only at Completed (stageId ""), however
 *                                many rounds are closed
 *   a CASUAL round               final once every card is in (Golf Product Lead,
 *                                8 Dec 2026): no press at all
 *
 * THE CASUAL ROUND (`shape: "match"`). It has no Close control and no
 * committee, so under the tournament's rule its contest would never be final
 * and its money would never show. One round, two to eight players, no waves:
 * once every card is in nobody is still on the course to beat the leader, and
 * the host naming the winner is the result (a later rename is a correction,
 * as a corrected card already moves low gross). So the moment the last hole
 * is entered, or the winner is named after it, the amount shows. "Every card
 * in" is the round's own reading, `roundMoneyFinality(...).final`, the one the
 * casual round's other side games already wait for. A tournament never reads
 * `everyCardIn`: its contests keep R13.
 *
 * Before final a screen says "Leading: <name>" and reports NO amount owed or
 * won. Every argument is required, so a caller cannot forget one.
 */
export function contestMoneyIsFinal(input: {
  /** The round the contest belongs to, or "" for a contest across the whole event. */
  stageId: string;
  /** That round has been closed by the organizer. Ignored for an event-wide contest. */
  roundClosed: boolean;
  /** The tournament is Completed. */
  eventCompleted: boolean;
  /** Who the committee has named. */
  winnerIds: readonly string[];
  /** A casual round (`isMatch(event.shape)`): no Close, no committee. */
  casualRound: boolean;
  /**
   * Every card the contest's round is owed is in (`roundMoneyFinality(...).final`);
   * for a contest across the whole event, every round's. Read for a casual round only.
   */
  everyCardIn: boolean;
}): boolean {
  if (input.winnerIds.filter(Boolean).length === 0) return false;
  if (input.eventCompleted) return true;
  if (input.casualRound) return input.everyCardIn;
  if (!input.stageId) return false;
  return input.roundClosed;
}

export function roundMoneyIsFinal(input: {
  /** Holes with a returned score, across the pot's entrants. */
  holesReturned: number;
  /** Holes the round is played over. */
  holeCount: number;
  /** The organizer has closed the round. */
  roundComplete: boolean;
}): boolean {
  if (input.holeCount <= 0) return false;
  if (input.roundComplete) return true;
  return input.holesReturned >= input.holeCount;
}

/**
 * THE LINE UNDER A NAMED CONTEST'S WINNER ON THE ORGANIZER'S CARD (R13; the
 * second read's M1, 8 Dec 2026). The card the committee names the winner on
 * is a money screen too: it printed "$30.00 to the winner." the moment a name
 * was ticked on a round still open, while every other screen said "Leading".
 *
 * `final` is `contestFinalityFor(eventId)` for this contest, the reader the
 * ledger (`gameNets`) pays by, so the card and the settle-up cannot disagree.
 * Before final the line names no amount, won or owed. The pot itself stays in
 * the card's header, as it does before anybody is named: that money is on the
 * table, and the player's own line shows it beside "Leading" the same way.
 */
export function contestWinnerLine(input: {
  /** `contestFinalityFor(eventId)({ stageId, winnerIds })`. */
  final: boolean;
  /** The contest runs across the whole event (stageId ""), so it is final only at Completed. */
  eventWide: boolean;
  /** How many the committee has named; more than one is a tie. */
  winnerCount: number;
  /** The pot, already written in the club's money. Shown only once final. */
  pot: string;
}): string {
  if (input.winnerCount <= 0) return "Still open — nobody is charged or paid until it's won.";
  if (!input.final) {
    const when = input.eventWide ? "you complete the tournament" : "you close this round";
    return input.winnerCount === 1
      ? `Leading — no amount is won until ${when}.`
      : `Leading, tied ${input.winnerCount} ways — no amount is won until ${when}.`;
  }
  return input.winnerCount === 1 ? `${input.pot} to the winner.` : `${input.pot} split ${input.winnerCount} ways.`;
}

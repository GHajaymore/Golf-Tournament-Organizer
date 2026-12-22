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
 *   when-it-is-over           nobody's card records who was nearest the pin: the
 *                             committee names the winner, and the round closing
 *                             is what makes the name, or the lack of one, the
 *                             result. `contestState` is that rule.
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
  contest: "when-it-is-over",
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
 * WHERE A NAMED CONTEST STANDS: closest to the pin, long drive, the evening's poker (11 Dec 2026; Golf Pro R13).
 *
 * No card decides one. A named winner can be beaten until the last group has played the hole, so before it is over the
 * name is only who is LEADING and no amount is owed. And one nobody won is ordinary: no ball on the green. It used to
 * wait for a name for ever, and the settle-up with it.
 *
 * No Rule of Golf says where the stakes go when nobody wins: it is the Committee's to state in the Terms of the
 * Competition (Committee Procedures, 5A). The term here is said on the game's own card from the day it is set up
 * (`contestLine`): IF NOBODY WINS IT, EVERY STAKE GOES BACK, and it is decided when the game is over.
 *
 *   the game is over   a contest on one round: that round closed, or the tournament completed
 *                      a contest across the whole tournament (stageId ""): the tournament completed
 *   over, named        won           the pot is paid
 *   over, nobody named nobody-won    every stake goes back: settled, and it holds nothing up
 *   not over, named    leading       no amount, and the settle-up waits
 *   not over, nobody   open          no amount, and the settle-up waits
 *   its winner taken back by his disqualification, and nobody named since
 *                      confirm-again no amount, and the settle-up waits, the round closed or not (G3, 13 Dec 2026): nobody
 *                                    has said that nobody won it. Completing says that, as it does for any other.
 *
 * A winner can still be named after the close (the ledger side never locks), and the money follows. A CASUAL round has
 * no Close, so its caller (`contestStatesFor`) passes "every card is in" as the round closing.
 */
export type ContestState = "open" | "leading" | "won" | "nobody-won" | "confirm-again";

export function contestState(input: {
  /** The round it belongs to, or "" for one across the whole tournament. */
  stageId: string;
  /** That round has been closed. Never asked of a contest across the whole tournament. */
  roundClosed: boolean;
  /** The tournament is completed. */
  eventCompleted: boolean;
  /** Who the committee has named. */
  winnerIds: readonly string[];
  /** Its winner was taken back, and nobody has answered since (`contestsToConfirmAgain`). REQUIRED: his pot is not "nobody won". */
  takenBack: boolean;
}): ContestState {
  const named = input.winnerIds.some(Boolean);
  if (!named && input.takenBack && !input.eventCompleted) return "confirm-again";
  const over = input.eventCompleted || (input.stageId !== "" && input.roundClosed);
  if (over) return named ? "won" : "nobody-won";
  return named ? "leading" : "open";
}

/** Whether a contest's money can still change. The settle-up waits for every staked one that can. */
export function contestIsSettled(state: ContestState): boolean {
  return state === "won" || state === "nobody-won";
}

/** The line under a contest's winners on the organizer's card: where it stands, and the rule for when nobody wins it. */
export function contestLine(input: {
  state: ContestState;
  /** Across the whole tournament, so it is over when the tournament is completed. */
  eventWide: boolean;
  winnerCount: number;
  /** The pot, written in the club's money, or "" for a game with no stake in it. Shown only once it is won. */
  pot: string;
}): string {
  const { state, winnerCount, pot } = input;
  const close = input.eventWide ? "you complete the tournament" : "you close this round";
  if (state === "won") {
    if (!pot) return winnerCount === 1 ? "Won." : `Shared ${winnerCount} ways.`;
    return winnerCount === 1 ? `${pot} to the winner.` : `${pot} split ${winnerCount} ways.`;
  }
  if (state === "nobody-won") {
    return pot ? "Nobody won it, so every stake goes back. If somebody did, name them above." : "Nobody won it. If somebody did, name them above.";
  }
  if (state === "confirm-again") return pot ? "Nobody is charged or paid until you do." : "";
  const rule = pot ? " If nobody wins it, every stake goes back." : "";
  if (state === "open") return `Still open until ${close}.${pot ? " Nobody is charged or paid before then." : ""}${rule}`;
  return `${winnerCount === 1 ? "Leading" : `Leading, tied ${winnerCount} ways`}. It is final when ${close}${pot ? ", and the pot is paid then" : ""}.`;
}

/** What a settle-up is still waiting for: its contests by name, or that a game of it is open, or "" when it is the last word. */
export function stillToSettle(names: readonly string[], aGameWaits: boolean): string {
  if (names.length === 0) return aGameWaits ? "A game with money in it is not final yet. What everybody owes can change until then." : "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Still to be decided: ${list}. What everybody owes can change until then.`;
}

/** Said to a player in place of who won the pots the standings settle, while the organizer keeps them (14 Dec 2026). */
export const BOARD_POTS_WAIT = "Low gross and low net are announced when the organizer publishes the results.";

/** Said over his settle-up while any of them waits: the figure under it is right and is not the last word. "" when none does. */
export function potsWaitForResults(pots: number): string {
  return pots > 0 ? `Not final. ${pots} ${pots === 1 ? "pot waits" : "pots wait"} for the results.` : "";
}

/** Said where the payments would be: worked out over the games, a payment would name who is up in them. */
export const PAYEES_WAIT = "Who you settle with is worked out when the organizer publishes the results.";

/**
 * A CARD ONLY WRITTEN DOWN HOLDS THE ROUND'S MONEY (Golf Pro, walk A, 6 Dec 2026, WA-2b; Golf Product Lead, 22 Dec 2026,
 * Q2 and Q3). ONE finality rule for all round money, a skins pot's and every other pot's: before the round is closed,
 * "every hole is in" counts a card only once it is RETURNED (`certified` by the marker and the player, Rule 3.3b(2), or
 * `approved` by the committee). An `entered` card can still be changed by its player, so a figure paid from it can still
 * change: final only, never live. A card typed at the desk is no different (Q3): until it is returned it holds the money.
 *
 * The close, or completing the tournament, releases it whatever the card's status: the caller asks that first, as it
 * always has. A CASUAL round is exempt (Ajay, 4 and 7 Oct 2026: "no certification for casual card"): nobody signs one
 * (`signsCards`), so there every hole in is final, as before. Both REQUIRED, so no reader of a card can leave either out.
 */
export function cardHoldsTheMoney(input: {
  /** The card is returned (`PlayerStrokes.returned`). */
  returned: boolean;
  /** The round's cards are signed at all (`signsCards(event.shape)`): false on a casual round. */
  cardsSigned: boolean;
}): boolean {
  return input.cardsSigned && !input.returned;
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

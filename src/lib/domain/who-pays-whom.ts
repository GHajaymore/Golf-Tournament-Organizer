import type { MoneyMode } from "./money-mode";

/**
 * WHO PAYS WHOM: the pure half (golf money Phase 1, PR 2).
 *
 * Three things live here and nowhere else, so every surface that draws the list asks the same question and writes the
 * same sentence:
 *
 * 1. WHO MAY READ WHOSE MONEY (rulings R9 and R12). In "Costs handled outside the app" and "Tournament kitty" a member
 *    of a club did not agree to have the field read what each of them owes, so a player there receives their OWN figure
 *    and nothing naming anybody else. Split shared costs and a casual round are the groups that chose to settle from the
 *    app, so everybody there reads everybody. Staff always read the whole list. The rule is "the people in the list are
 *    the people who chose to settle from the app", written as the three answers it gives.
 * 2. THE STATE OF THE LIST (ruling R1): nothing, waiting, so far, complete, which rounds are still to come, and which
 *    staked contests wait with nobody named (Golf Pro, 8 Dec 2026, ruling b).
 * 3. THE WORDS: the one sentence that stands above the list (the Golf Pro's words of record, S15) and the waiting line.
 *
 * No database, no clock, and no amount is worked out here: the figures arrive already worked out by `moneyFor` and
 * `roundMoneyFor` (through `gameNets`, which holds final-only at the sink). This file only decides what a viewer
 * RECEIVES of them, which is why it is applied on the server: a client component takes its whole prop, so a line
 * hidden in the browser has already been sent.
 *
 * TourneyHQ works money out and records it. It never moves it.
 */

export type WhoPaysWhomState = "nothing" | "waiting" | "so-far" | "complete";

/**
 * Who stands at each end of a handover. Only a player today; the pot and the kitty join as parties in Phase 2
 * ("collected before play", S13.1), and they are added as a kind here rather than as a new shape every surface reads.
 */
export type PartyKind = "player";

export interface PersonFigure {
  playerId: string;
  name: string;
  netCents: number;
}

export interface Handover {
  fromKind: PartyKind;
  fromPlayerId: string;
  fromName: string;
  toKind: PartyKind;
  toPlayerId: string;
  toName: string;
  cents: number;
  /** Whether THIS viewer may press Mark paid on it: staff, or a party to it. */
  mayMarkPaid: boolean;
}

/**
 * R9 and R12, in one place: does this viewer read other people's money?
 *
 * Every argument is required. A default would be the "safe by omission" shape that let three screens decide this for
 * themselves in three spellings.
 */
export function seesEveryonesMoney(args: { isStaff: boolean; mode: MoneyMode; casual: boolean }): boolean {
  if (args.isStaff) return true;
  // R12: a casual round's players set its games up between themselves; there is no shop and no field to protect.
  if (args.casual) return true;
  // Split shared costs: the group chose a shared book. Not a club's default, not a kitty (R9).
  return args.mode === "split";
}

/** Whether a viewer may record a payment on this line: staff, or one of the two people it names. */
export function mayMarkPaid(t: { fromPlayerId: string; toPlayerId: string }, viewer: { playerId: string; isStaff: boolean }): boolean {
  if (viewer.isStaff) return true;
  return viewer.playerId !== "" && (t.fromPlayerId === viewer.playerId || t.toPlayerId === viewer.playerId);
}

/**
 * One staked contest as the list reads it. `final` is `contestFinalityFor(eventId)`'s answer (`moneyFor`'s
 * `contests[].final`), the reader `gameNets` pays by; `winnerNamed` is whether the committee has named anybody (the same
 * `won` rows). `winnerNamed` decides only the WORDS, never whether the contest is final: that is `final`'s alone.
 */
export interface ContestForTheList {
  /** What the waiting line calls it: `contestLabelForTheList`. */
  label: string;
  final: boolean;
  winnerNamed: boolean;
}

/** "Closest to the pin (hole 3)"; just the name for a contest on no one hole. */
export function contestLabelForTheList(name: string, hole: number): string {
  return hole > 0 ? `${name} (hole ${hole})` : name;
}

/**
 * Where the list has got to (R1: shown per finished round, with what is left said in one line).
 *
 * `rounds` are the playing rounds in order. A round counts only when it holds a staked game; a round played with one
 * ball per side can never pay a per-player pot, so it is never "still to come" (the reading `RoundMoney` keeps). A round
 * is final by `roundFinalForTheList` (its cards, and each staked contest on it by the one rule). `outingContests` are the
 * staked contests hung off the whole event rather than a round (`Contest.stageId` ""): they are never named as "still to
 * come", but the list is not complete while one is not final (`outingContestsOpen`).
 *
 * A STAKED CONTEST NOBODY HAS WON HOLDS THE LIST (Golf Pro, 8 Dec 2026, ruling b: HOLD). "Nobody won" is a result the
 * committee declares; "nobody named yet" is all the software can see, so the contest stays open, Completed or not, and
 * the list says which contest it waits on (`noWinnerYet`) rather than a round "still to come" once the golf is over: a
 * round whose cards are final and which waits only on contests with nobody named is not "still to come"; those contests
 * are named instead. An outing contest is named once no round is still to come (before then nobody has been named
 * because nobody has played). What becomes of an unwon stake is the club's money policy, not decided here.
 *
 * Money the figures already carry while a round is in play (a Nassau's finished segments; never a contest, which pays
 * only once final under R13, `contestMoneyIsFinal`) moves a list from waiting to so-far; the round it was played on is
 * still named as to come.
 *
 * - nothing: no staked game, no cost and no paid record (`anything` false);
 * - complete: every round holding a staked game is final and no outing contest is open;
 * - waiting: no such round is final and there is no cost, no paid record and no handover yet;
 * - so-far: otherwise (some money is known and something is still to finish).
 *
 * Derived from facts, never summed.
 */
export function listState(args: {
  anything: boolean;
  rounds: ReadonlyArray<{
    label: string;
    sharedBall: boolean;
    staked: boolean;
    /** `roundMoneyFor`'s `final` for the round's pools. */
    cardsFinal: boolean;
    stakedContests: ReadonlyArray<ContestForTheList>;
  }>;
  outingContests: ReadonlyArray<ContestForTheList>;
  costs: number;
  paid: number;
  handovers: number;
}): { state: WhoPaysWhomState; waitingFor: string[]; noWinnerYet: string[] } {
  const counted = args.rounds.filter((r) => r.staked && !r.sharedBall);
  const open = counted.filter((r) => !roundFinalForTheList(r));
  const nobodyNamed = (cs: ReadonlyArray<ContestForTheList>) => cs.filter((c) => !c.final && !c.winnerNamed);
  // Still to come: its cards are out, or a contest on it has a winner named and waits on the committee's close.
  const waitingFor = open
    .filter((r) => !r.cardsFinal || r.stakedContests.some((c) => !c.final && c.winnerNamed))
    .map((r) => r.label);
  const noWinnerYet = [
    ...open.filter((r) => r.cardsFinal).flatMap((r) => nobodyNamed(r.stakedContests)),
    ...(waitingFor.length === 0 ? nobodyNamed(args.outingContests) : []),
  ].map((c) => c.label);
  if (!args.anything) return { state: "nothing", waitingFor: [], noWinnerYet: [] };
  if (open.length === 0 && outingContestsOpen(args.outingContests) === 0) return { state: "complete", waitingFor: [], noWinnerYet: [] };
  const finished = counted.length - open.length;
  if (finished === 0 && args.costs === 0 && args.paid === 0 && args.handovers === 0) return { state: "waiting", waitingFor, noWinnerYet };
  return { state: "so-far", waitingFor, noWinnerYet };
}

/**
 * IS A ROUND FINISHED FOR THE LIST. Its pools are final when `roundMoneyFor` says so (`cardsFinal`). Each staked contest
 * on it is final when THE ONE RULE says so: `contestMoneyIsFinal` (money-layout.ts), asked through
 * `contestFinalityFor(eventId)`, the reader `gameNets` pays by, and handed in here as each contest's `final` (`moneyFor`'s
 * `contests[].final`). This function holds no finality rule of its own: in a tournament that answer is R13 (the round
 * closed by the committee, or the tournament Completed, AND a winner named: every card in is not enough), and in a casual
 * round it is the casual close (every card in AND a winner named; Golf Product Lead, 8 Dec 2026). So the list can never
 * call a round "still to come" beside handovers the figures already hold as final (QA F1, 8 Dec 2026: it once asked a
 * second, closed-round-only copy of R13, and a casual round, which has no Close, read "Round 1 is still to come." for
 * ever). A staked contest on the whole event is counted by `outingContestsOpen`, not here. A contest with nobody named is
 * never final (`contestMoneyIsFinal`), so a round holding one is not final for the list, closed or Completed.
 */
export function roundFinalForTheList(r: {
  cardsFinal: boolean;
  /** One per staked contest on this round, each with `contestFinalityFor(eventId)`'s answer for it. */
  stakedContests: ReadonlyArray<{ final: boolean }>;
}): boolean {
  if (!r.cardsFinal) return false;
  return r.stakedContests.every((c) => c.final);
}

/**
 * The staked contests on the whole event still open, each by its own finality (`contests[].final`, the one rule, which
 * in a tournament is Completed AND a winner named, and in a casual round every card in AND a winner named). No test of
 * its own (QA FU-F1a, 8 Dec 2026): it once read "the tournament is Completed" alone, so an outing contest nobody had won
 * read `complete` while the figures held it as not final, and naming the winner afterwards moved money on a list that
 * had said complete.
 */
export function outingContestsOpen(stakedOutingContests: ReadonlyArray<{ final: boolean }>): number {
  return stakedOutingContests.filter((c) => !c.final).length;
}

/**
 * WHETHER A STAKED CONTEST STILL HOLDS THE SETTLE-UP, for the two readers that still read `moneyFor` themselves (the
 * casual round's `casualMoney` and the report's settle-up; both move onto `whoPaysWhom` later). It holds no finality rule:
 * each contest's `final` is `moneyFor`'s `contests[].final`, i.e. `contestFinalityFor` and `contestMoneyIsFinal`, the
 * answer the list reads. A contest with a stake that is not final holds the money whether a winner is named or not (Golf
 * Pro, 8 Dec 2026, ruling b: a staked contest nobody has won is NOT final, so the settle-up is not final; naming the winner
 * moves every figure). Both readers once asked `decided && !final`, so a contest with nobody named held nothing back and
 * a casual round with every card in printed final handovers that moved when the winner was named (Fable read, PR #1629).
 * A contest with no stake carries no money and holds nothing, as on the list.
 */
export function aStakedContestIsOpen(contests: ReadonlyArray<{ buyInCents: number; final: boolean }>): boolean {
  return contests.some((c) => c.buyInCents > 0 && !c.final);
}

/** Whether the handovers may be shown in this state: only once some money is known. */
export function handoversShownIn(state: WhoPaysWhomState): boolean {
  return state === "so-far" || state === "complete";
}

/**
 * WHAT A VIEWER RECEIVES of the worked-out figures.
 *
 * A viewer who reads everybody receives the whole thing, unchanged (the same objects, so nothing can drift from what
 * `moneyFor` answered). Anybody else receives only what names them: their own figure, their own paid records, their own
 * row on each round and on the outing, and NO handover at all, not even one paying them (S13.1 item 3: a player there
 * is never shown a line telling anybody to pay another player). A viewer outside the field receives nothing of anybody.
 */
export function receivedBy<
  P extends { fromPlayerId: string; toPlayerId: string },
  R extends { standing: PersonFigure[] },
>(
  full: { people: PersonFigure[]; handovers: Handover[]; paid: P[]; rounds: R[]; outingStanding: PersonFigure[] },
  viewer: { playerId: string; seesEveryone: boolean },
): { people: PersonFigure[]; handovers: Handover[]; paid: P[]; rounds: R[]; outingStanding: PersonFigure[] } {
  if (viewer.seesEveryone) return full;
  const me = viewer.playerId;
  const own = (rows: PersonFigure[]) => (me ? rows.filter((r) => r.playerId === me) : []);
  return {
    people: own(full.people),
    handovers: [],
    paid: me ? full.paid.filter((s) => s.fromPlayerId === me || s.toPlayerId === me) : [],
    rounds: full.rounds.map((r) => ({ ...r, standing: own(r.standing) })),
    outingStanding: own(full.outingStanding),
  };
}

/**
 * Who might have collected the entry money, in the outfit's own word (S15.1): "the club", "the society", "the league",
 * "the association"; "the organizers" for a casual round and for somebody running their own golf, who have no club.
 */
export function collectorWords(args: { casual: boolean; orgKind: string; orgNoun: string }): string {
  if (args.casual || args.orgKind === "personal") return "the organizers";
  const noun = args.orgNoun.trim();
  return noun ? `the ${noun}` : "the organizers";
}

/**
 * THE ONE SENTENCE above the list, wherever it is drawn: the list, the copy, the print and the player's view
 * (S13.1 item 2 as amended by the Golf Pro's words of record, S15). Cash first, exactly in his order; only the word for
 * who collected comes from the outfit (`collectorWords`).
 */
export function settleUpSentence(collector: string): string {
  return `This list shows who pays whom. If ${collector} already collected the entry money, pay the winners from that cash and ignore the lines between players.`;
}

/** "Round 3 is still to come." for the rounds a so-far list is waiting on (R1); "" when none is. */
export function stillToComeLine(waitingFor: readonly string[]): string {
  if (waitingFor.length === 0) return "";
  return `${andList(waitingFor)} ${waitingFor.length === 1 ? "is" : "are"} still to come.`;
}

/** "No winner named yet for Closest to the pin (hole 3)." for the staked contests the list waits on with nobody named. */
export function noWinnerYetLine(contests: readonly string[]): string {
  if (contests.length === 0) return "";
  return `No winner named yet for ${andList(contests)}.`;
}

/**
 * THE STAKED CONTESTS NOBODY HAS NAMED A WINNER FOR, by `contestLabelForTheList`, for the two readers that still read
 * `moneyFor` themselves (the casual round and the report). The same cut the list's `noWinnerYet` makes (`!final` and no
 * winner named); a contest with no stake holds nothing. No finality rule here: `final` is `contests[].final`.
 */
export function unnamedStakedContestLabels(
  contests: ReadonlyArray<{ name: string; hole: number; buyInCents: number; final: boolean; winners: readonly string[] }>,
): string[] {
  return contests.filter((c) => c.buyInCents > 0 && !c.final && c.winners.length === 0).map((c) => contestLabelForTheList(c.name, c.hole));
}

/**
 * WHY A CASUAL ROUND'S MONEY IS NOT SHOWN once every card is in but a side game still has nobody named (8 Dec 2026, Fable
 * C-words): not "when every card is in", which is already true, but the side game still to be decided. Names it, no amount.
 */
export function casualMoneyWaitsOnSideGames(contests: readonly string[]): string {
  if (contests.length === 0) return "";
  return `Who pays whom shows here once every side game has its winner. ${noWinnerYetLine(contests)}`;
}

/** The same reason on the report, for a side game with nobody named: "" when none is. */
export function reportMoneyWaitsOnSideGames(contests: readonly string[]): string {
  if (contests.length === 0) return "";
  return `Side games settle once every side game has its winner. ${noWinnerYetLine(contests)}`;
}

/**
 * THE WAITING LINE under the list, in one place. A so-far list says which rounds are still to come (R1) and which contests
 * have nobody named; a waiting list says only the contests, because "nothing has finished" needs no line but a list
 * waiting after the golf is over must say why. A complete or empty list says nothing.
 */
export function waitingLine(state: WhoPaysWhomState, waitingFor: readonly string[], noWinnerYet: readonly string[]): string {
  if (state === "so-far") return [stillToComeLine(waitingFor), noWinnerYetLine(noWinnerYet)].filter(Boolean).join(" ");
  if (state === "waiting") return noWinnerYetLine(noWinnerYet);
  return "";
}

function andList(names: readonly string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

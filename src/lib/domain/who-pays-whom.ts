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
 * 2. THE STATE OF THE LIST (ruling R1): nothing, waiting, so far, complete, and which rounds are still to come.
 * 3. THE WORDS: the one sentence that stands above the list (the Golf Pro's words of record, S15) and the "still to
 *    come" line.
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
 * Who stands at each end of a handover: a player, or the pot that holds the stakes ticked in (money finding A1). The pot
 * is a PARTY to the handovers and never a PERSON (F-g): it pays the winners, a payment is never made to it, and it is in
 * no list of people. The kind is stamped by `partyKindOf` (`domain/held-stakes.ts`), never written by hand. The kitty
 * joins as a kind here in Phase 2 rather than as a new shape every surface reads.
 */
export type PartyKind = "player" | "pot";

export interface PersonFigure {
  playerId: string;
  name: string;
  netCents: number;
}

/** What the pot still has to pay out of the stakes it holds, on its own line: never a row among the people. */
export interface PotFigure {
  name: string;
  toPayOutCents: number;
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

/**
 * Whether a viewer may record a payment on this line: staff, or one of the two people it names. A line from the pot
 * names one person, the player it pays, because no viewer's `playerId` is the pot's (D4).
 */
export function mayMarkPaid(t: { fromPlayerId: string; toPlayerId: string }, viewer: { playerId: string; isStaff: boolean }): boolean {
  if (viewer.isStaff) return true;
  return viewer.playerId !== "" && (t.fromPlayerId === viewer.playerId || t.toPlayerId === viewer.playerId);
}

/**
 * Where the list has got to (R1: shown per finished round, with what is left said in one line).
 *
 * `rounds` are the playing rounds in order. A round counts only when it holds a staked game; a round played with one
 * ball per side can never pay a per-player pot, so it is never "still to come" (the reading `RoundMoney` keeps). Each
 * round's `final` is `roundFinalForTheList`'s answer. `outingOpen` counts the staked contests hung off the whole event
 * rather than a round (`Contest.stageId` ""): they are never named as "still to come", but the list is not complete
 * while one is open.
 *
 * Money the figures already carry while a round is in play (a Nassau's finished segments; never a contest, which pays
 * only once final under R13, `contestMoneyIsFinal`) moves a list from waiting to so-far; the round it was played on is
 * still named as to come.
 *
 * - nothing: no staked game, no cost and no paid record (`anything` false);
 * - complete: no round holding a staked game is still to finish and no outing contest is open;
 * - waiting: no such round has finished and there is no cost, no paid record and no handover yet;
 * - so-far: otherwise (some money is known and something is still to finish).
 *
 * Derived from facts, never summed.
 */
export function listState(args: {
  anything: boolean;
  rounds: ReadonlyArray<{ label: string; final: boolean; sharedBall: boolean; staked: boolean }>;
  outingOpen: number;
  costs: number;
  paid: number;
  handovers: number;
}): { state: WhoPaysWhomState; waitingFor: string[] } {
  const counted = args.rounds.filter((r) => r.staked && !r.sharedBall);
  const waitingFor = counted.filter((r) => !r.final).map((r) => r.label);
  if (!args.anything) return { state: "nothing", waitingFor: [] };
  if (waitingFor.length === 0 && args.outingOpen === 0) return { state: "complete", waitingFor };
  const finished = counted.length - waitingFor.length;
  if (finished === 0 && args.costs === 0 && args.paid === 0 && args.handovers === 0) return { state: "waiting", waitingFor };
  return { state: "so-far", waitingFor };
}

/**
 * IS A ROUND FINISHED FOR THE LIST (the Golf Pro's R13, 8 Dec 2026). Its pools are final when `roundMoneyFor` says so
 * (`cardsFinal`). A closest to the pin or a long drive on it is final only when the round is marked closed by the
 * committee (`Stage.closedAt`, or the whole tournament Completed) AND its winner is named: the last group through, or
 * every card in, is not enough, because an afternoon wave can beat a morning leader and the committee can still change
 * a winner. A staked contest on the whole event is final at the tournament's Completed (`outingContestsOpen`).
 */
export function roundFinalForTheList(r: {
  cardsFinal: boolean;
  stakedContests: number;
  contestsDecided: number;
  roundClosed: boolean;
}): boolean {
  if (!r.cardsFinal) return false;
  if (r.stakedContests === 0) return true;
  return r.roundClosed && r.contestsDecided >= r.stakedContests;
}

/** The staked contests on the whole event still open (R13: final at the tournament's Completed). */
export function outingContestsOpen(stakedOutingContests: number, eventCompleted: boolean): number {
  return eventCompleted ? 0 : stakedOutingContests;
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
 * Nor the pot's figure (D5): it is a total of everybody's stakes and results, which is not theirs to read.
 */
export function receivedBy<
  P extends { fromPlayerId: string; toPlayerId: string },
  R extends { standing: PersonFigure[] },
>(
  full: { people: PersonFigure[]; pot: PotFigure | null; handovers: Handover[]; paid: P[]; rounds: R[]; outingStanding: PersonFigure[] },
  viewer: { playerId: string; seesEveryone: boolean },
): { people: PersonFigure[]; pot: PotFigure | null; handovers: Handover[]; paid: P[]; rounds: R[]; outingStanding: PersonFigure[] } {
  if (viewer.seesEveryone) return full;
  const me = viewer.playerId;
  const own = (rows: PersonFigure[]) => (me ? rows.filter((r) => r.playerId === me) : []);
  return {
    people: own(full.people),
    pot: null,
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
 *
 * `held` (REQUIRED) says whether the list holds a pot whose stakes were ticked in. Then the stakes are already folded in
 * and the lines between players are real debts, so "ignore the lines between players" would be wrong: the sentence says
 * the winners are paid from the pot and nobody is asked for a stake again (F-g; proposed words, for the Golf Pro to
 * confirm as words of record).
 */
export function settleUpSentence(collector: string, held: boolean): string {
  if (held) {
    return "This list shows who pays whom. Entry money already paid in is in the pot: winners are paid from it, and nobody is asked for it again.";
  }
  return `This list shows who pays whom. If ${collector} already collected the entry money, pay the winners from that cash and ignore the lines between players.`;
}

/** "Round 3 is still to come." for the rounds a so-far list is waiting on (R1); "" when none is. */
export function stillToComeLine(waitingFor: readonly string[]): string {
  if (waitingFor.length === 0) return "";
  const names =
    waitingFor.length === 1
      ? waitingFor[0]
      : `${waitingFor.slice(0, -1).join(", ")} and ${waitingFor[waitingFor.length - 1]}`;
  return `${names} ${waitingFor.length === 1 ? "is" : "are"} still to come.`;
}

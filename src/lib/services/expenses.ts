import "server-only";
import { cache } from "react";
import { dayAtClubForEvent, typedDayInWordsForEvent } from "./club-clock";
import { moneyBookOf, roundsOfEvent, sidesOfEvent, venuesOfEvent, type MoneyBook } from "./money-book";
import { prisma } from "../db";
import {
  balances,
  canChangeExpense,
  canUndoSettlement,
  combinedBalances,
  paymentNets,
  positionFor,
  shareOf,
  type Expense as DomainExpense,
  type Net,
} from "../domain/expenses";
import { potCents as potCentsOf, settle, type Transfer } from "../domain/money";
import { parseTeeSheet, groupForPlayer } from "../domain/tee-sheet";
import { isPlayingRound } from "../stage-types";
import { resolveMoneyMode, sharedCostsApply, moneyScreenApplies } from "../domain/money-mode";
import { cardHoldsTheMoney, contestIsSettled, contestState, paysWhen, roundMoneyIsFinal, type ContestState } from "../domain/money-layout";
import { sharedBallRound } from "../domain/shared-ball";
import { roundLabel } from "../domain/round-label";
import { potMembership, isPotEntryMode } from "../domain/pot-entry";
import { stakesInHand, THE_POT, THE_POT_NAME } from "../domain/pot-in-hand";
import { agreedUnderTheName, groupOfGame, potAudience, seesPot } from "../domain/pot-audience";
import { contestLedger, contestNets, isContestKind, isDecided, potOf } from "../domain/contests";
import { contestTitle } from "../domain/contest-board";
import { contestsToConfirmAgain } from "./confirm-again";
import { isMatch, signsCards } from "../tournament-shape";
import { saidPickedUp } from "../domain/card-points";
import { pointsTableOf } from "../domain/points-table";
import { storedPickUpMarks } from "../domain/pick-up-mark";
import {
  derivedNets,
  nassauLedger,
  nassauWaits,
  matchBetLedger,
  matchBetWinner,
  playOffMoneyWords,
  aMatchWaitsWords,
  waitsForThePlayOff,
  isDerivedKind,
  ranksTheBoard,
  DERIVED_LABEL,
  DERIVED_HELP,
  type DerivedKind,
} from "../domain/derived-games";
import { skinsPotFor } from "./skins-pot";
import { potsNowOverEighteen } from "./skins-holes";
import { SKINS_OVER_ALL_EIGHTEEN, isSkinsScope, skinsGameLabel } from "@/lib/domain/skins-pot";
import { loadEventState, playOffsOf, type HoleResultArr } from "./tournament";
import { anyNotStarted, playedOn, roundFieldFor } from "./round-field";
import { bothPairsAbsent } from "../domain/absent-pair";
import { heldFromBoard, onBoard } from "../domain/board-hold";
import { BOARDS_NEED_AN_INDEX_FROM, completedBefore, SIDE_GAME_RULES_FROM, type CompletedOn } from "../domain/rule-dates";
import { listCanStillChange, whyNoStrokes, type GameNotWorkedOut } from "../domain/board-without-an-index";
import { cardGrossTotal } from "../domain/card-gross";
import { moneyPeople, whoPlayed } from "./playing-history";
import { onePerson } from "../domain/one-person";
import { waitingPart } from "../domain/settle-waits";
import { matchIsOver } from "../domain/match";
import { legsEndingOf, matchEndingOf } from "../domain/match-ending";
import { nassauIsDecided } from "../domain/nassau";
import { readResultOnly } from "../domain/result-only";
import { roundCard } from "./course-resolution";
import { strokesReceivedOnHolesPlayed } from "../domain";
import { roundStrokes } from "./round-cards";
import { holesPlayed } from "../domain/handicap";
import { canAddExpense, resolveExpenseEntry } from "../domain/expense-entry";
import { hasLeftTheField } from "../domain/left-the-field";

/**
 * The outing's money, gathered in the order somebody actually asks for it.
 *
 * "What do I owe" first, then "what is it made of", then "who do I hand it
 * to". The one number comes from the expense ledger AND the side games
 * together, because that is the only thing this app can do that a general
 * expense splitter cannot.
 *
 * Nothing here re-implements settlement or the split — both come from
 * domain/, which is tested to the cent. This layer is Prisma and names.
 */

export interface ExpenseRow {
  id: string;
  description: string;
  amountCents: number;
  category: string;
  /** The round it is tagged to, or "" for every round. Carried so an edit reopens, and saves, the round it was for. */
  stageId: string;
  /** The day on the bill in the club's words ("Oct 17, 2026"), or "" when nobody gave one. */
  spentOn: string;
  paidBy: string;
  /** The payer's name, or "" when they are no longer in the field. */
  paidByName: string;
  /**
   * Everyone who actually paid, when more than one person did. Empty means
   * `paidBy` covered the whole bill, which is the ordinary case.
   */
  payers: Array<{ playerId: string; name: string; amountCents: number }>;
  createdBy: string;
  /**
   * Whether the person looking at this may change or remove it.
   *
   * Answered here, from the same rule the action enforces, so the screen never
   * offers an Edit that the server refuses.
   */
  canEdit: boolean;
  /** Who shares it, with what each of them owes for this line. */
  shares: Array<{
    playerId: string;
    name: string;
    weight: number;
    /** The exact amount typed for this person, or null when split by weight. */
    exactCents: number | null;
    cents: number;
  }>;
  /** True when this line's payer is a player id nobody in the field matches. */
  unknownPayer: boolean;
}

export interface SettlementRow {
  id: string;
  fromPlayerId: string;
  fromName: string;
  toPlayerId: string;
  toName: string;
  cents: number;
  recordedBy: string;
  settledAt: string;
  /**
   * What the ledger said was owed between these two when this was recorded.
   *
   * Null on rows written before it was captured, and on a payment made when
   * nothing was outstanding. Never zero-for-unknown — see the schema comment.
   */
  owedCents: number | null;
  /** Which generation of the money rules produced `owedCents`. */
  rulesVersion: string;
  /** True/false against `owedCents`; null when the row cannot say. */
  clearedItsDebt: boolean | null;
  /**
   * Whether the person looking may undo it — staff, whoever recorded it, or
   * either party. Answered from the same rule the action enforces.
   */
  canRemove: boolean;
}

export interface MoneyView {
  /** The signed-in player, when they are in this tournament's field. */
  playerId: string;
  /** Their one number: expenses plus side games, plus stakes already paid in, less anything settled. */
  netCents: number;
  /** The parts of it, so the total never has to be taken on faith. */
  expensesCents: number;
  gamesCents: number;
  /** Their stakes the organizer holds on games that are settled (`stakesInHand`). */
  paidInCents: number;
  settledCents: number;
  expenses: ExpenseRow[];
  settlements: SettlementRow[];
  /** The pots the standings settle, waiting until the organizer publishes them. Absent or nought: none does. */
  heldPots?: number;
  /** While they wait, who pays whom is not said: worked out over the games, it would name who is up. */
  payeesHeld?: boolean;
  /** Everyone's standing position, biggest creditor first. A player is handed his own and no other. */
  /**
   * `waitsCents`: how much of the figure is not asked for yet, because it runs back along a recorded payment while a game
   * both are in is not final (`waitingPart`). Absent or nought: all of it is asked. The figure itself never changes.
   */
  standing: Array<{ playerId: string; name: string; netCents: number; waitsCents?: number }>;
  /** Who hands what to whom to make everyone square. `waitsCents` of a line is not asked yet, and takes no press. */
  transfers: Array<Transfer & { fromName: string; toName: string; waitsCents?: number }>;
  /** The field, for the split picker. */
  field: Array<{ id: string; name: string }>;
  /**
   * The rounds a line can be tagged to, and who the signed-in player was out
   * with in each.
   *
   * The ledger stays at OUTING level — one number per person, one settle-up,
   * which is the entire point and is undone the moment money settles per
   * round. What varies is who shares a LINE: a cart fee belongs to the
   * foursome that rode in it, green fees to the round's field, dinner to
   * everybody. Splitting a cart across a 24-player outing is wrong, and
   * making the payer un-tick twenty people is how a feature stops being used.
   */
  rounds: Array<{
    stageId: string;
    label: string;
    /** The signed-in player's tee group in that round, empty when undrawn. */
    groupName: string;
    groupPlayerIds: string[];
  }>;
  /**
   * The side bets, so the games figure can be broken open.
   *
   * A total labelled "side games" that a player cannot expand is a number
   * they have to take on trust, and the one thing an outing's money screen
   * cannot afford is a figure nobody can check.
   */
  contests: Array<{
    id: string;
    name: string;
    kind: string;
    hole: number;
    buyInCents: number;
    potCents: number;
    entrants: number;
    winners: string[];
    /** The organizer keeps the standings: `winners` holds only the reader's own name, if it is his. */
    winnersHeld?: boolean;
    decided: boolean;
    /** Where it stands (`contestState`): named is not won until it is over, and nobody winning it is an answer. */
    state: ContestState;
    /** What this contest did to the signed-in player, in cents. Nothing until it is won. */
    yourCents: number;
    /**
     * Whether they have put their name down, and whether the organizer has
     * taken their money. The two are separate on purpose: a name in the app is
     * an intention, and only cash is a stake.
     */
    youIn: boolean;
    youConfirmed: boolean;
  }>;
  /**
   * The contests with money in them that are not over yet, by name. The list of handovers below is right for everything
   * else and can still change, so whoever draws it says so (`stillToSettle`).
   */
  waitingContests: string[];
  /**
   * A pot or a bet with money in it can still change, a group's own included. With `waitingContests`, the one answer to
   * "is this list of payments the last word", which the report asks before it prints one.
   */
  gamesWait: boolean;
  /**
   * The rounds whose net skins wait for a card with a stroke index (golf ruling, 24 Dec 2026), each in the sentence said over the
   * settle-up: they are among `gamesWait`, and no card returned ends that wait. A player is told of the games he is shown.
   * REQUIRED, so a screen that draws the list has it to say.
   */
  netSkinsWait: string[];
  /**
   * The pots the cards settle, for the player screen.
   *
   * Listed so somebody can put their own name down for the birdie pot without
   * finding the organizer first — and so the "side games" figure above can be
   * broken open into the bets that produced it. A Nassau is excluded: it
   * applies to the match rather than being a pot to join.
   */
  sideGames: Array<{
    id: string;
    kind: string;
    label: string;
    help: string;
    buyInCents: number;
    potCents: number;
    entrants: number;
    youIn: boolean;
    youConfirmed: boolean;
    /**
     * Present when this row is a SKINS pot rather than a derived game.
     *
     * A skins pot is not identified by an id the way a side game is — it is
     * named by (round, gross-or-net, which holes, whose). So a join request
     * has to carry all four, and the client dispatches on this being here.
     * Threading a fake id instead would mean inventing an identity the store
     * does not have.
     */
    skins?: { stageId: string; net: boolean; scope: string; groupKey: string };
    /** Said to somebody in a pot whose round was made eighteen holes: what it is played over now (ruling 10). Until it settles. */
    note?: string;
  }>;
  /**
   * The signed-in player’s side-game money, itemised.
   *
   * What the “rest of your side bets” lump used to be. A player can now see
   * WHICH game and WHICH holes produced it — the thing a general expense
   * splitter can never show, because it never scored the round.
   */
  gameLines: Array<{ label: string; detail: string; cents: number }>;
  /** True when this tournament has any money recorded at all. */
  used: boolean;
  /**
   * Whether THIS viewer may write a new shared cost down.
   *
   * On the view rather than worked out by each screen, because two screens
   * show the same form — the player's `/me/money` and the organizer's ledger
   * on Prizes & payouts — and a rule computed twice is a rule that comes to
   * disagree. `addExpense` re-checks it regardless; this is what decides
   * whether a button is offered, not whether a write is allowed.
   */
  canAddExpense: boolean;
  /** The reader runs the tournament, so may put in a bill for somebody else while not playing themselves. */
  runsIt: boolean;
}

/**
 * Side-game money, as nets: the skins pots and the contests.
 *
 * The skins figures come from `skinsPotFor` — the pot's OWN service, which
 * already resolves the week's winners, the carries and the handicap strokes.
 * Calling it rather than recomputing here is the whole point: a second
 * implementation of the skins arithmetic living inside a money screen is
 * exactly the drift this app has been burned by, and this one would drift
 * about what somebody owes.
 *
 * Contests (closest to the pin, long drive) come from domain/contests, which
 * splits a tied pot to the cent by the same rule everything else uses.
 *
 * Nassau is played inside a match and has no stored stake, so it contributes
 * nothing — better for the screen to be honest about what it knows than to
 * invent a number for a bet the app never recorded.
 */
/** One game, and what it did for one player. */
export interface GameLine {
  playerId: string;
  label: string;
  detail: string;
  cents: number;
}

/**
 * IS THIS ROUND'S MONEY KNOWABLE YET — one definition, both readers.
 *
 * There were two, and they disagreed. The round card above the ledger asked
 * "every card in, or every match OVER, or the organizer closed it"; the derived
 * pots asked only "every card in, or the organizer closed it". So on a
 * match-play round scored as win-and-loss rather than gross cards — which
 * returns no card rows at all — the round card said the round was finished
 * while the pot under it waited for the whole tournament to be marked complete.
 *
 * Found on the seeded Demo Cup 2026-09-15 by reading `/me/money` as a player:
 * Round 1 is a Round Robin with 47 of 48 matches played and NO cards, so
 * `holesReturned` was 0 for it and the screen said "0/18 holes in".
 *
 * The comment that used to sit on the pots' copy defended the omission because
 * `matchSettled` is satisfied by a match with ONE hole on it and is far too
 * loose to release money. That is true, and it is an argument against
 * `matchSettled` rather than against asking the question: `matchIsOver` is the
 * strict reading, it lives beside `resolveMatch`, and the round card had
 * already adopted it. The pots' copy was left behind.
 *
 * Both measures, because a round can finish either way and asking only one is
 * how this went wrong: holes returned across every card table, every match
 * decided, or the organizer closing the tournament.
 */
export interface RoundFinality {
  final: boolean;
  /** Holes with a score on them, across the pot's entrants. */
  holesReturned: number;
  /** True when this round has fixtures and every one of them is over. */
  matchesDone: boolean;
  /** Fixtures in this round, and how many are over — zero on a stroke round. */
  matchesTotal: number;
  matchesOver: number;
  /**
   * Matches entered as a Final result on a round carrying a Nassau whose nines
   * nobody has given yet (QS2). The match is over and counted in
   * `matchesOver`; its nines still WAIT (Golf Pro ruling, 9 Dec 2026), so the
   * Nassau's amount can still change and the round's money is not final while
   * any does — the round closing does not end the wait. Zero on any other round.
   */
  ninesWaiting: number;
  /**
   * Cards in the playing field that are not RETURNED yet (`cardHoldsTheMoney`): only written down, so they can still
   * change. While any is, a round settled by its cards is not final before the close (WA-2b; Q2, 22 Dec 2026). Zero on a
   * casual round, where nobody signs. The screen names the round for what it waits on when every hole is in.
   */
  cardsToReturn: number;
  /**
   * Every hole is in, and the round's money waits only for the committee to CLOSE it: a side's stroke-play card is held,
   * and nobody can return one before then (`PlayerStrokes.bySide`; Golf Product Lead, 24 Dec 2026). For the words only:
   * `cardsToReturn` holds the money, and counts these cards too. False while a card is still to come.
   */
  waitsForTheClose: boolean;
}

/**
 * The rounds that carry a Nassau anybody is playing for — a stake, or "for a
 * pint". One reading, for both callers of `roundMoneyFinality`.
 */
export function nassauStagesIn(
  games: ReadonlyArray<{ kind: string; stageId: string; buyInCents: number; stakeNote: string }>,
): Set<string> {
  return new Set(
    games.filter((g) => g.kind === "nassau" && (g.buyInCents > 0 || g.stakeNote.trim() !== "")).map((g) => g.stageId),
  );
}

export function roundMoneyFinality(input: {
  stageId: string;
  holeCount: number;
  /**
   * `returned` REQUIRED (`PlayerStrokes.returned`): a card only written down holds the money (`cardHoldsTheMoney`).
   * `bySide` REQUIRED (`PlayerStrokes.bySide`): a side's stroke-play card, which only the close returns.
   */
  cards: ReadonlyArray<{ stageId: string; strokes: string; playerId?: string; disputed?: boolean; returned: boolean; bySide: boolean }>;
  /**
   * The round's cards are signed at all (`signsCards(event.shape)`): false on a casual round, where every hole in is final.
   * REQUIRED, so no caller can leave the returned-card rule out, or put it on a round nobody signs.
   */
  cardsSigned: boolean;
  /** `scoreStatus` REQUIRED: a match in dispute is not over for money, and a caller that forgot to say so would pay it. */
  matches: ReadonlyArray<{ stageId: string; holes: string; startHole: number; scoreStatus: string; forfeitedBy?: string | null; resultOnly?: string | null; absentSide?: string | null }>;
  eventCompleted: boolean;
  /**
   * Who is still PLAYING. When given, a withdrawn player's card is left out —
   * otherwise their half-finished round would hold the pot open until the
   * organizer closed the whole tournament, for a player who is never coming
   * back to finish it.
   */
  playingIds?: ReadonlySet<string>;
  /**
   * The round carries a Nassau. Then a match is over, for MONEY, only when
   * all three of its bets are decided — see `nassauIsDecided`: the overall
   * can close 8&6 with the back nine still being played for.
   */
  nassau?: boolean;
  /**
   * HOW MANY COMPLETE CARDS THE ROUND IS OWED — the size of `roundFieldFor`,
   * or null for a round not counted in players' cards (one card for the side,
   * matches with no card kept, by hand). It never settles a round with fixtures
   * (`cardsCanSettle`); `stillToStart` is that round's question.
   *
   * Without it, "every card is complete" was asked only of the cards that
   * EXIST, and a player who has not teed off has none. So a field going out in
   * two waves settled the morning's pots with the afternoon in the clubhouse:
   * found 2026-10-08, a birdie on the 1st reading "You're owed $70.00" with
   * "Mark settled" against four players who had not hit a shot — any of whom
   * could halve that skin. "Can the amount still change": yes, so not final.
   */
  expectedCards?: number | null;
  /**
   * A ROUND WITH FIXTURES STILL OWES A CARD TO A POT (PE review of #1749).
   *
   * A four-ball match is over once ONE ball from each side is in, so with four
   * cards to come and two returned every match is over and the birdie pot can
   * still change. The pots hold themselves (`anyNotStarted` in `gameNets`,
   * asked of each pot's own members); this holds the round's card with them, or
   * it reads "final" over a held pot. Closing the round releases it.
   *
   * Passed by `roundMoneyFor` only. Never from `gameNets`: a private game must
   * not wait for players who are not in it.
   */
  stillToStart?: boolean;
  /**
   * The committee has closed this round ("This round is finished"). The
   * backstop for a card that is never coming — a no-show still in the field —
   * one round wide rather than the whole tournament.
   */
  roundClosed?: boolean;
}): RoundFinality {
  const { stageId, holeCount } = input;

  const forStage = input.cards.filter(
    (c) =>
      c.stageId === stageId &&
      (!input.playingIds || !c.playerId || input.playingIds.has(c.playerId)),
  );
  let holesReturned = 0;
  for (let h = 0; h < holeCount; h += 1) {
    /**
     * EVERY card, not SOME.
     *
     * This was `some`, so a hole counted as returned the moment ANY player had
     * a score on it — and the first player to finish eighteen made the whole
     * round "in". A stroke round's skins then settled with the rest of the
     * field still on the course: the medal-round twin of the match-round
     * defect `cardsCanSettle` below was written for ("an incomplete ROUND
     * paid out on somebody else's card"), fixed there and left here.
     *
     * Every test of it passed one card, which cannot tell the two apart.
     *
     * NOT covered by this loop: a player who has not teed off and so has no
     * card row at all. `roundStrokes` returns rows, not the field. `expectedCards`
     * below covers them, from `roundFieldFor`, on every round where each player
     * keeps a card: an individual round, and a four-ball, best ball or shamble.
     * Only a round that files ONE card for the side (`oneCardPerSide`) has
     * partners who never hold a row, and waiting for those would hold it open
     * for ever. The committee closing the round releases a no-show.
     */
    // A DISPUTED card returns nothing: its strokes can still change, and the
    // money rule asks whether the amount can. It holds the round open until
    // the dispute is settled or the organizer closes the tournament.
    const played = forStage.length > 0 && forStage.every((c) => {
      if (c.disputed) return false;
      try {
        return (JSON.parse(c.strokes) as (number | null)[])[h] != null;
      } catch {
        return false;
      }
    });
    if (played) holesReturned += 1;
  }

  const stageMatches = input.matches.filter((m) => m.stageId === stageId);
  const isOver = (m: { holes: string; startHole: number; scoreStatus: string; forfeitedBy?: string | null; resultOnly?: string | null; absentSide?: string | null }): boolean => {
    // A result in dispute can still change, a concession included: the
    // fixtures' half of the disputed card above (`heldFromBoard`).
    if (heldFromBoard(m.scoreStatus)) return false;
    if (m.forfeitedBy) return true;
    // Neither pair came: nobody will play it, so nothing in it can change.
    if (bothPairsAbsent(m)) return true;
    try {
      const holes = JSON.parse(m.holes) as HoleResultArr;
      // A Final result is over the moment it is entered (QS2): the match result
      // stands at once. Its Nassau nines are asked below, on their own. It is
      // written out from the 1st, whatever tee the group went off.
      if (readResultOnly(m)) return matchIsOver(holes, 1);
      return input.nassau ? nassauIsDecided(holes, m.startHole) : matchIsOver(holes, m.startHole);
    } catch {
      // An unreadable card is not a finished match. Reading it as one would
      // end the round on a parse error.
      return false;
    }
  };
  /**
   * A FINAL RESULT WHOSE NASSAU NINES STILL WAIT (Golf Pro ruling, 9 Dec 2026).
   *
   * The money rule asks "can the amount still change", and here it can: a nine
   * given later moves each player's Nassau total by a whole stake. So the
   * round's money is not final while one waits — at the SINK, so neither
   * caller (`gameNets`'s pots, `roundMoneyFor`'s round line) can forget it.
   * Closing the round does not end the wait (a nine played and not reported
   * is not a walk-in, and the desk can still add it); only a completed
   * tournament, which refuses every score write, does. The Nassau's decided
   * segments still pay as they are decided (`nassauNets`), so the overall is
   * recorded at once and shown as settled so far, and the screen says what
   * the round is waiting on.
   */
  const ninesWaiting = input.nassau
    ? stageMatches.filter((m) => {
        if (m.forfeitedBy) return false;
        const ro = readResultOnly(m);
        if (!ro) return false;
        try {
          return !nassauIsDecided(JSON.parse(m.holes) as HoleResultArr, 1, ro);
        } catch {
          return false;
        }
      }).length
    : 0;
  const matchesOver = stageMatches.filter(isOver).length;
  // Fixtures must EXIST: "every match is over" is vacuously true of a round
  // with none, which would settle a stroke round nobody had started.
  const matchesDone = stageMatches.length > 0 && matchesOver === stageMatches.length;

  /**
   * A ROUND WITH FIXTURES IS DECIDED BY ITS FIXTURES, never by its cards. (A
   * card still owed to a pot can hold it open: see `stillToStart`.)
   *
   * `holesReturned` asks "has the field returned its scores", which is the
   * right question for a medal round and the wrong one for a draw. A match is
   * over when it is won — 5&4 leaves four holes unplayed — so counting holes
   * cannot tell a finished round from one with a pairing still on the course.
   *
   * It became reachable the day `roundStrokes` started reading
   * `MatchScorecard` as well: five finished matches between them cover all
   * eighteen holes, so a round with the sixth still out reported every hole in
   * and settled. `match-cards.audit.test.ts` caught exactly that — "one match
   * still out holds the pot open" — and it is the hazard
   * `docs/scoring-input-model.md` was written about, arriving from the
   * opposite direction to the one it predicted: not a complete match refused
   * for a short card, but an incomplete ROUND paid out on somebody else's.
   *
   * Enforced here rather than by asking callers for the right card list, for
   * the reason the money section of CLAUDE.md gives: `moneyFor` and
   * `roundMoneyFor` both read this, so a third caller written later cannot get
   * it wrong by forgetting. Same shape as `standingRows` returning `[]` on its
   * first line for a manual format.
   */
  const cardsCanSettle = stageMatches.length === 0;

  /**
   * AND THE WHOLE FIELD HAS A CARD — see `expectedCards`. Counted the way the
   * board's "Cards in" is: one complete, undisputed card per player still
   * playing.
   */
  const completeCards = forStage.filter((c) => {
    if (c.disputed) return false;
    try {
      const arr = JSON.parse(c.strokes) as (number | null)[];
      for (let h = 0; h < holeCount; h += 1) if (arr[h] == null) return false;
      return true;
    } catch {
      return false;
    }
  }).length;
  const fieldIn = input.expectedCards == null || completeCards >= input.expectedCards;

  /**
   * AND EVERY CARD IS RETURNED (WA-2b, 6 Dec 2026; Golf Product Lead, 22 Dec 2026, Q2 and Q3). A card only written down
   * can still change, so "every hole is in" does not settle the round until it is signed or approved: the one rule
   * (`cardHoldsTheMoney`), which a casual round is exempt from. The close and completion release it, below, as before.
   * A side's stroke-play card is never returned before then, so its round's money waits for the close itself.
   */
  const toReturn = forStage.filter((c) => cardHoldsTheMoney({ returned: c.returned, cardsSigned: input.cardsSigned }));
  const cardsToReturn = toReturn.length;
  const waitsForTheClose =
    !input.roundClosed && !input.eventCompleted && fieldIn && holesReturned >= holeCount && toReturn.some((c) => c.bySide);

  return {
    holesReturned,
    matchesDone,
    matchesTotal: stageMatches.length,
    matchesOver,
    ninesWaiting,
    cardsToReturn,
    waitsForTheClose,
    final:
      (ninesWaiting === 0 || input.eventCompleted) &&
      roundMoneyIsFinal({
        holesReturned: cardsCanSettle && fieldIn && cardsToReturn === 0 ? holesReturned : 0,
        holeCount,
        roundComplete: (matchesDone && !input.stillToStart) || input.eventCompleted || !!input.roundClosed,
      }),
  };
}

/**
 * Who played the round a contest hangs off, once that round is OVER — closed
 * by the committee, or the tournament completed — and undefined otherwise.
 *
 * A contest has no "every card complete" moment of its own to wait for; the
 * committee closing the round is when it is over (`contestStatesFor`) and
 * when "who played" is settled. Before that an opt-out contest still counts
 * the field, which is the exposure everybody was told about. A contest on the
 * whole outing (no round) has no round to have played in, and keeps the field.
 * The pot screens read this too, so the ledger and the pot cannot disagree.
 *
 * While the round is open a player MARKED OUT of it (a league week they cannot make) is not counted either, unless they
 * have a score in it after all: the list said 6 in and $30 for a pot that settled, rightly, on 5 (H1 13).
 */
export async function playedOnceRoundIsOver(
  eventId: string,
  contests: ReadonlyArray<{ stageId: string }>,
): Promise<(stageId: string) => ReadonlySet<string> | undefined> {
  if (!contests.some((c) => c.stageId)) return () => undefined;
  const [{ event, stages }, cards, played, state] = await Promise.all([
    roundsOfEvent(eventId),
    roundStrokes(eventId),
    whoPlayed(eventId),
    loadEventState(eventId),
  ]);
  const over = new Set(
    stages.filter((s) => s.closedAt != null || event?.status === "completed").map((s) => s.id),
  );
  // Out of an open round, by stage. `roundFieldFor` has the last word on a drawn one: silence is not a mark there.
  const inIt = new Map<string, ReadonlySet<string>>();
  for (const stageId of state ? new Set(contests.map((c) => c.stageId)) : []) {
    const out = !state || !stageId || over.has(stageId) ? null : state.outOn(stageId);
    if (!state || !out || out.size === 0) continue;
    const field = await roundFieldFor(state, eventId, stageId, cards);
    inIt.set(stageId, new Set(state.confirmed.map((p) => p.id).filter((id) => !out.has(id) || field?.has(id) || played.get(stageId)?.has(id))));
  }
  return (stageId) => (stageId && over.has(stageId) ? playersOf(stageId, event, cards, played) : inIt.get(stageId));
}

/**
 * Whose stake an everyone-in CONTEST on this round takes once it is settled: everybody who played it (`whoPlayed`). A match
 * scored hole by hole holds no card, and its players had played. A tournament completed before the correction keeps the
 * pot it published, read off the cards alone.
 */
function playersOf(
  stageId: string,
  event: CompletedOn | null,
  cards: Awaited<ReturnType<typeof roundStrokes>>,
  played: Awaited<ReturnType<typeof whoPlayed>>,
): ReadonlySet<string> {
  if (event && completedBefore(event, SIDE_GAME_RULES_FROM)) return playedOn(stageId, cards);
  return played.get(stageId) ?? new Set();
}

type ContestStates = (contest: { id: string; stageId: string; winnerIds: readonly string[] }) => ContestState;

/** Worked out once a draw: the settle-up and each round's line ask for it. An action works it out afresh. */
const contestStatesThisDraw = cache((eventId: string) => readContestStates(eventId));

/**
 * WHERE EACH CONTEST STANDS, for this tournament: the one reader behind `contestState`. Whatever counts a contest's
 * money, or says whether the settle-up waits for it, asks this first (`money-is-worked-out-in-one-place.test.ts`
 * refuses one that does not).
 *
 * A CASUAL round has no Close and is never completed, so there every card in IS the close: `roundMoneyFinality`, the
 * reading its other games wait for.
 */
export async function contestStatesFor(eventId: string): Promise<ContestStates> {
  return contestStatesThisDraw(eventId);
}

async function readContestStates(eventId: string): Promise<ContestStates> {
  const [{ event, stages }, taken] = await Promise.all([roundsOfEvent(eventId), contestsToConfirmAgain(eventId)]);
  const eventCompleted = event?.status === "completed";
  if (isMatch(event?.shape)) {
    const over = await casualRoundsOver(eventId);
    const all = over.size > 0 && [...over.values()].every(Boolean);
    return ({ id, stageId, winnerIds }) =>
      contestState({ stageId, winnerIds, takenBack: taken.has(id), roundClosed: over.get(stageId) === true, eventCompleted: eventCompleted || (!stageId && all) });
  }
  const closed = new Set(stages.filter((s) => s.closedAt != null).map((s) => s.id));
  return ({ id, stageId, winnerIds }) => contestState({ stageId, winnerIds, takenBack: taken.has(id), roundClosed: closed.has(stageId), eventCompleted });
}

/** Each round of a casual event, and whether every card (or match) in it is in. Only the golf is asked, no pot. */
async function casualRoundsOver(eventId: string): Promise<Map<string, boolean>> {
  const [state, cards] = await Promise.all([loadEventState(eventId), roundStrokes(eventId)]);
  const out = new Map<string, boolean>();
  if (!state) return out;
  for (const stage of state.stages.filter((s) => isPlayingRound(s.type))) {
    const field = await roundFieldFor(state, eventId, stage.id, cards);
    out.set(
      stage.id,
      roundMoneyFinality({
        stageId: stage.id,
        holeCount: holesPlayed(stage.holes),
        cards,
        cardsSigned: signsCards(state.event.shape),
        matches: state.matches,
        eventCompleted: state.event.status === "completed",
        playingIds: new Set(state.confirmed.map((p) => p.id)),
        expectedCards: field?.size ?? null,
        roundClosed: stage.closedAt != null,
      }).final,
    );
  }
  return out;
}

/**
 * WHAT A PLAYER IS SHOWN OF THE MONEY, as against the record the staff settle from. Given by `money-shown.ts`, which is told
 * the viewer and is the only door a screen uses; left out, a reader here answers with the whole record.
 *
 *   held   the organizer keeps the standings from players (`canSeeLeaderboard`). A pot the board settles waits for them
 *          (`ranksTheBoard`), for its winner too: telling him he won is telling him his place. The games on the holes are
 *          his own won and lost, and nobody else's name or amount.
 *
 * With or without it, a player is shown the games offered to him (`seesPot`) and his own who-owes-whom. Every amount is
 * worked out by the same pass either way: this decides only who is shown a figure.
 */
export interface PlayerLens {
  held: boolean;
}

/** The lens `gameNets` is given: which pots it reads, and whether the board's wait. */
interface GameLens {
  held: boolean;
  /** Left out, every pot is read: a settle-up is worked out over all of them. */
  shown?: (pot: { stageId: string; groupKey: string; entryMode: string; entrantIds: string[]; agreedWith?: readonly string[] }) => boolean;
}

interface GameNets {
  nets: Net[];
  /** The pots with money in them that wait for the standings (`GameLens.held`), by id. Empty for the whole record. */
  heldPots: Set<string>;
  /** A game with money in it can still change: what it will pay is not in `nets`. A contest is asked for apart, as it is said apart. */
  waiting: boolean;
  /** Each game that makes `waiting` true: who has a stake in it (`waitingPart`). */
  waitingStakes: string[][];
  /** The net skins with money in them that cannot be worked out while their card is short (`SkinsPotView.notWorkedOut`). */
  notWorkedOut: Array<{ potId: string; stageId: string; groupKey: string; entrantIds: string[]; why: GameNotWorkedOut }>;
  /** The stakes ticked as paid in on these games, and the pot that holds them (`stakesInHand`). Sums to nought. */
  inHand: Net[];
  /**
   * The slices of `nets` a round shows while it is not final: the match and the Nassau, which pay as each bet is decided
   * (`SIDE_GAME_PAYS`), and the pots whose own members have all finished while others are still out.
   */
  settledBets: { nassau: Net[]; match: Net[]; pots: Net[] };
  /** The skins pots and games in `settledBets.pots`, by id: paid, so no longer exposure. */
  settledPots: Set<string>;
  /**
   * What each game paid that the cards or the matches have settled for good, by game: a skins pot, a pot the round's cards divide, and
   * a Nassau or a match bet with nothing in it still to be decided. A game whose amount can still change is not in it.
   */
  settled: Map<string, Net[]>;
  /** By game on the match, how many of each player's matches are still out: their exposure in it (`stakeFor`). */
  matchBetsOut: Map<string, Map<string, number>>;
  lines: GameLine[];
  pots: SidePotOutcome[];
  /** The pots the cards settle that are waiting for a dispute, by game. */
  inDispute: Set<string>;
  /** Anything on these rounds — skins, a pot, a match bet — is being held for one. */
  heldForDispute: boolean;
  /** A match with money on it is level, and its play-off is still to come (`waitsForThePlayOff`): its amount can still change. */
  awaitsPlayOff: boolean;
  /** What is said of each match level on its card (`playOffMoneyWords`), who is in it, and whether it still waits. */
  playOffLines: Array<{ words: string; playerIds: string[]; waits: boolean }>;
}

async function gameNets(
  eventId: string,
  onlyStageId?: string,
  lens?: GameLens,
): Promise<GameNets> {
  const heldPots = new Set<string>();
  /**
   * TWO lists, because a withdrawal separates two questions.
   *
   * `fieldIds` is who an opt-out pot draws its members from — everyone
   * PLAYING, which is what "everyone in the field" means.
   *
   * `stakeholderIds` is everyone with a row in this event whatever their
   * status, and it exists so a stake the organizer has already taken survives
   * its payer withdrawing. `skinsPotFor` has loaded every status for the same
   * reason since it was written: withdrawing is not a refund. Filtering the
   * contest pots on the confirmed field alone dropped a paid stake into no
   * bucket at all.
   */
  const book = await moneyBookOf(eventId);
  const fieldIds = book.players.filter((p) => p.status === "confirmed").map((p) => p.id);
  const stakeholderIds = book.players.map((p) => p.id);
  // Scoped to one round when asked. Every pot type here is already per-stage,
  // so this is a filter rather than a second implementation — the player round
  // view and the outing ledger read the same arithmetic. "" is a round of its
  // own here: the games of the whole tournament.
  const onThisRound = (row: { readonly stageId: string }) => onlyStageId === undefined || row.stageId === onlyStageId;
  const totals = new Map<string, number>();
  const held = book.event;
  const holding = { casual: isMatch(held?.shape), corrected: !!held && !completedBefore(held, SIDE_GAME_RULES_FROM) };
  const inHand: Net[] = [];
  const notWorkedOut: GameNets["notWorkedOut"] = [];
  let waiting = false;
  const waitingStakes: string[][] = [];
  /**
   * The two bets on the match, kept apart for one caller.
   *
   * A Nassau settles per SEGMENT — a finished front nine cannot be re-decided
   * by a back nine nobody has started — and a match that is over cannot be
   * re-decided by a partner's card (see the branches below and
   * `money-layout.ts`). So `roundMoneyFor` can show both on a round still in
   * play or held for a card without leaking a half-played position. Every pot
   * on such a round is withheld, so this is the only settled money that
   * surfaces before the round is final. The match was left out until 11 Dec
   * 2026: won on the 14th, it was hidden with the low-net pot that was waiting
   * for a partner's card (T7).
   */
  const nassauTotals = new Map<string, number>();
  const matchTotals = new Map<string, number>();
  const matchBetsOut = new Map<string, Map<string, number>>();
  const potTotals = new Map<string, number>();
  const settledPots = new Set<string>();
  const settled = new Map<string, Net[]>();
  const inDispute = new Set<string>();
  let heldForDispute = false;
  let awaitsPlayOff = false;
  const playOffLines = new Map<string, { playerIds: string[]; waits: boolean }>();
  // Each card-settled pot's own outcome, as it is added in — see `sidePotStates`.
  const sidePots: SidePotOutcome[] = [];
  /**
   * The itemised half.
   *
   * A player saw their skins money as one lump captioned “the rest of your
   * side bets” — money in their own total that the screen could not account
   * for, which is the fastest way to make a correct number look wrong. The
   * pot service already knows which holes somebody won; it was thrown away
   * one line later.
   */
  const lines: GameLine[] = [];
  const add = (playerId: string, cents: number) => {
    if (!playerId || cents === 0) return;
    totals.set(playerId, (totals.get(playerId) ?? 0) + cents);
  };

  // ── Skins, through the pot's own service ────────────────────────────────
  // Each pot is asked for by ALL that names it. The SCOPE too, since a league
  // night runs four pots on one round and (stageId, net) no longer names one
  // of them. Reading without it asked for the same pot four times and missed
  // three lots of money.
  //
  // AND THE GROUP, for exactly the same reason one scope wider. Without it
  // this enumerated every pot on the round and then re-read the FIELD's one
  // each time: a club running its own skins beside two fourballs had its
  // pot counted three times in the settle-up, and neither fourball's money
  // appeared at all. Four independent passes of the 2026-08-25 audit found
  // this, which is what a rule with many readers looks like from outside.
  for (const pot of book.pots.filter(onThisRound)) {
    if (lens?.shown && !lens.shown({ stageId: pot.stageId, groupKey: pot.groupKey, entryMode: "opt-in", entrantIds: pot.entrants.map((e) => e.playerId) })) continue;
    const view = await skinsPotFor(
      eventId,
      pot.stageId,
      pot.net,
      isSkinsScope(pot.scope) ? pot.scope : "full",
      pot.groupKey,
    );
    /**
     * A HALF-PLAYED POT IS NOT A RESULT, and this is where that is enforced.
     *
     * `skinsPotFor` returns a result whenever anybody is in the pot, however
     * many holes are still to play, and sets `provisional` to say so. Nothing
     * read the flag. `roundMoneyFor` was safe because it gates the whole round
     * on `roundMoneyIsFinal` before asking; `moneyFor` calls this with no
     * stage and no gate, so the outing ledger settled a pot mid-round.
     *
     * On `/me/money` in split mode that put provisional shares into
     * `gamesCents`, `netCents`, `standing`, `gameLines` and the `settle()`
     * transfer list — a list of who hands what to whom — directly beneath a
     * round card correctly saying the round is still being played. Two
     * answers about the same pot, on one screen, one of which the app has no
     * business giving: `money-layout.ts` opens by saying exactly that. "A
     * player looking at £40 on the 14th who finishes with nothing has been
     * told something the app had no business claiming, and he will remember
     * it." The carry is the whole character of skins — one hole can take the
     * lot — so a running position is not an early view of the answer.
     *
     * Refused HERE rather than at each caller, because the caller that had it
     * right and the caller that had it wrong were reading the same function.
     * A third one written later cannot get it wrong by forgetting.
     *
     * What a player still SEES mid-round is their exposure — what they have
     * riding on the pot — through `stakeFor`, which reads membership and never
     * touches a card. That is the honest half and it is unaffected.
     */
    if (view?.result?.provisional) {
      if (view.buyInCents > 0) {
        waiting = true;
        waitingStakes.push(pot.entrants.map((e) => e.playerId));
      }
      if (view.buyInCents > 0 && view.notWorkedOut) {
        notWorkedOut.push({ potId: pot.id, stageId: pot.stageId, groupKey: pot.groupKey, entrantIds: pot.entrants.map((e) => e.playerId), why: view.notWorkedOut });
      }
      if (view.inDispute) heldForDispute = true;
      continue;
    }
    // A pot with nobody in it has no result and no money — `result` is null
    // until somebody is entered, which is not the same as everyone at zero.
    if (view?.result) {
      inHand.push(...stakesInHand({ ...holding, groupKey: pot.groupKey, entryMode: "opt-in", stakeCents: view.buyInCents, ticked: view.entrantIds }));
    }
    if (view?.result) settledPots.add(pot.id);
    if (view?.result) settled.set(pot.id, view.result.shares.map((share) => ({ playerId: share.playerId, netCents: share.netCents })));
    for (const share of view?.result?.shares ?? []) {
      add(share.playerId, share.netCents);
      potTotals.set(share.playerId, (potTotals.get(share.playerId) ?? 0) + share.netCents);
      if (!view) continue;
      // Which holes this player actually took, so the figure can be checked
      // against what they remember of the round rather than believed.
      const won = view.holes.filter((h) => h.playerId === share.playerId).map((h) => h.hole);
      lines.push({
        playerId: share.playerId,
        // The group leads when there is one. Without it a player in both the
        // club's pot and their fourball's sees two identical lines called
        // "Skins (Net)" and cannot tell which money is which — the same
        // failure as the unexplained lump this itemisation replaced.
        label: pot.groupKey
          ? `${pot.groupKey} — ${skinsGameLabel(pot.net, isSkinsScope(pot.scope) ? pot.scope : "full", view.roundHoles)}`
          : skinsGameLabel(pot.net, isSkinsScope(pot.scope) ? pot.scope : "full", view.roundHoles),
        detail: won.length
          ? // `\s+`, not `s+`. Without the backslash this matched runs of the
            // LETTER s and collapsed them to a space, so the line a player
            // reads to check a figure said "won 3 hole : 4, 7, 12". The
            // collapse itself is wanted — the template leaves a double space
            // where the singular branch contributes nothing.
            `won ${won.length === 1 ? "the" : ""} ${won.length === 1 ? "" : won.length + " holes: "}${won.join(", ")}`.replace(/\s+/g, " ").trim()
          : view.notWorkedOut
            ? "can't be worked out, stake back"
            : "no skins won",
        cents: share.netCents,
      });
    }
  }

  // ── Derived pots: low gross, low net, birdies, eagles, Nassau ───────────
  //
  // Worked out from the cards, never from a typed result. The prices come
  // from loadEventState's own resolver, so a net pot and the leaderboard
  // cannot disagree about how many strokes somebody receives.
  //
  // Every game, the club's and each fourball's, WITH its group — the same
  // shape the skins pots read in. This filtered to the field's games and
  // `saveSideGame` refused to create any other, because settling a group's
  // game meant charging the whole field for a fourball's private bet. What
  // was missing was never the arithmetic: it was knowing WHO the pot's
  // audience is, which is resolved per game below.
  const sideGames = book.sideGames.filter(onThisRound);
  if (sideGames.length > 0) {
    const state = await loadEventState(eventId);
    if (state) {
      const stageById = new Map(state.stages.map((s) => [s.id, s]));
      const nameOf = new Map(state.players.map((p) => [p.id, p.name]));
      const sideNamed = (ids: readonly string[]) => ids.map((id) => nameOf.get(id) ?? "Unknown").join(" & ");
      // A tournament completed before the correction keeps the money it published.
      const corrected = !completedBefore(state.event, SIDE_GAME_RULES_FROM);
      /**
       * WHICHEVER TABLE THIS ROUND'S CARDS ARE IN, not just the stroke one.
       *
       * The gate below and the pots beneath it both read this, and both read
       * `prisma.scorecard` alone until 2026-09-09. The note that used to sit
       * on the gate argued the omission was harmless — "a match round returns
       * no Scorecard rows at all … so a derived pot on a match round has
       * nothing to pay either way". That was TRUE when it was written and
       * stopped being true the day a match round could be scored on full
       * gross cards, which is what a casual round with a birdie pot now does
       * by default: `needsCards` forces gross cards precisely so the birdies
       * can be counted, and then nothing counted them.
       *
       * So a £5-a-head birdie pot on a match play round or a four-ball was
       * staked and never settled — the same defect skins had, in the same
       * shape, one file over. `roundStrokes` is the single reader both now
       * ask, so the next pot written cannot inherit it.
       */
      const cards = await roundStrokes(eventId);
      /**
       * The fixtures, for the other half of "is this round finished".
       *
       * A match-play round scored as win-and-loss returns NO card rows, so
       * asking the cards alone reported 0 holes in on a round whose every
       * match was over — and the pot under it waited for the tournament to be
       * closed. `roundMoneyFinality` reads both, the same way the round card
       * above the ledger does. `state.matches`, each with the hole it is read
       * from beside it (`startHole`).
       */
      const finalityMatches = state.matches;
      /**
       * Every course this tournament may be played on, read once.
       *
       * A league rotates venues, and `Stage.courseId` is what the venue
       * library exists for. This path resolved the EVENT's card, so a summer
       * league playing week three at another course settled that week's birdie
       * pot against the home card — counting birdies against the wrong pars
       * and allocating strokes off the wrong stroke index, while the
       * leaderboard beside it read `Stage.courseId` and was right. The skins
       * pot was fixed for this; the derived games are the other half of the
       * same finding.
       */
      const venueById = await venuesOfEvent(eventId);

      /**
       * Is this round's money knowable yet — asked exactly as the round card
       * above the ledger asks it.
       *
       * `roundMoneyFor` computes this per stage and refuses to call `gameNets`
       * at all until it is true. `moneyFor` calls `gameNets` with no stage and
       * no gate, so the derived pots below needed the same answer down here —
       * same domain function, and asking twice on the round path is idempotent
       * rather than a second opinion.
       *
       * One measure of the round card's two is deliberately absent: "every
       * match settled". `matchSettled` is satisfied by a match with ONE hole
       * on it, which is loose enough for "which round are we on" and far too
       * loose to release money. So: holes returned, or the organizer closing
       * the tournament — both of which are properties of the CARDS, and the
       * cards are now read from all three tables.
       *
       * This paragraph used to end differently, and the way it was wrong is
       * worth keeping. It argued the omission was safe because "a match round
       * returns no Scorecard rows at all", which was a true statement about
       * storage doing duty as a claim about money. The moment match play could
       * be scored on gross cards, the gate stayed shut on a round that was
       * finished and the pot under it never paid. A reason that depends on a
       * limitation elsewhere expires when that limitation does, and nothing
       * tells you.
       *
       * Cached per stage: a club can run four derived pots on one round, and
       * the answer is a property of the round, not of the pot.
       */
      const finalByStage = new Map<string, boolean>();
      // Everyone still playing; a withdrawal's half card must not hold a pot.
      const playingIds = new Set(fieldIds);
      // The rounds carrying a Nassau: their pots wait for its last bet too.
      const nassauStages = nassauStagesIn(sideGames);
      // Each round's field, asked once per round — see `roundFieldFor`.
      const fieldByStage = new Map<string, Set<string> | null>();
      for (const stageId of new Set(sideGames.map((g) => g.stageId))) {
        fieldByStage.set(stageId, await roundFieldFor(state, eventId, stageId, cards));
      }
      const roundIsFinal = (stageId: string, holeCount: number): boolean => {
        const cached = finalByStage.get(stageId);
        if (cached !== undefined) return cached;
        const answer = roundMoneyFinality({
          stageId,
          holeCount,
          cards,
          cardsSigned: signsCards(state.event.shape),
          matches: finalityMatches,
          eventCompleted: state.event.status === "completed",
          playingIds,
          nassau: nassauStages.has(stageId),
          roundClosed: stageById.get(stageId)?.closedAt != null,
        }).final;
        finalByStage.set(stageId, answer);
        return answer;
      };

      for (const game of sideGames) {
        const stage = stageById.get(game.stageId);
        if (!stage) continue;
        if (lens?.shown && !lens.shown({ stageId: game.stageId, groupKey: game.groupKey, entryMode: game.entryMode, entrantIds: game.entrants.map((e) => e.playerId), agreedWith: game.agreedWith })) continue;
        // A pot the board settles is the standings, and waits for them whatever the cards say.
        if (lens?.held && ranksTheBoard(game)) {
          if (game.buyInCents > 0) heldPots.add(game.id);
          continue;
        }
        const holes = holesPlayed(stage.holes);
        /**
         * The nine actually played, re-ranked — the same card the board uses.
         *
         * This read the raw eighteen-hole card and took the first `holes` of
         * it, so a nine-hole round allocated strokes against index values
         * scattered through 1..18 and a player owed five received three. It
         * also counted a BACK-nine round against the FRONT nine's pars, which
         * scores a 4 on the par-5 11th as nothing and a 4 on the par-3 13th as
         * a birdie. The board went through `applyNine` and was right, so the
         * settle-up and the leaderboard disagreed about the same round.
         */
        const roundCourse = stage.courseId ? venueById.get(stage.courseId) ?? null : null;
        const course = roundCard(stage, state.event, roundCourse);
        const pars = course.pars;
        // While the round is open a dispute can still move the money; the
        // committee closing it, or the tournament, is the decision that ends one.
        const open = stage.closedAt == null && state.event.status !== "completed";

        /**
         * A BET ON THE MATCH IS BETWEEN ITS SIDES — the Nassau and "the match"
         * alike, so both read the round's matches through this one function.
         *
         * They used to read them separately, and differently. "The match" took
         * a team match's players off the roster; the Nassau kept only matches
         * with a player id on each side, and a pairs match has none — `Match`
         * holds team ids there and leaves the player columns empty. So a
         * Nassau on a four-ball or a foursomes, which the casual-round form
         * offers and `saveSideGame` accepts, recorded its stake and settled
         * nothing, ever (sweep 1, b4, 2026-10-10).
         *
         * A GROUP's bet is the matches inside that fourball, which needs no
         * audience calculation: everyone on both sides has to be in the group,
         * and a match spanning two groups belongs to neither's private bet.
         *
         * A MATCH IN DISPUTE HAS DECIDED NOTHING YET (11 Dec 2026), read as the
         * boards read it (`onBoard`): not started. Its finished front nine is
         * what the two sides disagree about, so it is not fixed either. Paid
         * here, it put "Bea pays Ann $10.00" under a result the board was
         * holding back.
         */
        const sideBets = async <E,>(endingOf: (m: NonNullable<typeof state>["matches"][number]) => E) => {
          // The people the group's bet was agreed between, kept through a redraw (`groupOfGame`).
          const betGroup = groupOfGame(game, stage.teeSheet ?? "");
          const inBet = betGroup ? new Set(betGroup) : null;
          const sideOf = await sidesOfEvent(eventId);
          const bets = state.matches
            .filter((m) => m.stageId === game.stageId)
            .map((m) => ({
              matchId: m.id,
              held: open && heldFromBoard(m.scoreStatus),
              sideA: m.playerAId ? [m.playerAId] : [...(sideOf.get(m.teamAId) ?? [])],
              sideB: m.playerBId ? [m.playerBId] : [...(sideOf.get(m.teamBId) ?? [])],
              holes: (() => {
                try {
                  return JSON.parse((open ? onBoard(m) : m).holes) as HoleResultArr;
                } catch {
                  return [] as HoleResultArr;
                }
              })(),
              startHole: m.startHole,
              // A concession held in dispute is held with its holes (`onBoard`).
              ending: endingOf(open ? onBoard(m) : m),
              // A Final result: its nines are the ones given, or they wait (QS2).
              resultOnly: readResultOnly(m),
              stakeCents: game.buyInCents,
            }))
            .filter((b) => !inBet || [...b.sideA, ...b.sideB].every((id) => inBet.has(id)));
          if (bets.some((b) => b.held)) heldForDispute = true;
          return bets;
        };

        // When this game may pay — `SIDE_GAME_PAYS`, the one table. The two
        // match bets pay as each bet is decided; every pot waits for the round.
        const pays = paysWhen(game.kind);

        if (pays === "as-each-bet-is-decided" && game.kind === "nassau") {
          // Every match in the round, at the same stake — how a club calls one.
          const nassaus = await sideBets((m) => legsEndingOf(m, stage, state.event));
          const nassauPaid = nassauLedger(nassaus);
          if (nassauWaits(nassaus, { roundClosed: !open, completed: state.event.status === "completed" })) {
            waiting = true;
            waitingStakes.push(nassaus.flatMap((b) => [...b.sideA, ...b.sideB]));
          } else settled.set(game.id, nassauPaid);
          for (const n of nassauPaid) {
            add(n.playerId, n.netCents);
            nassauTotals.set(n.playerId, (nassauTotals.get(n.playerId) ?? 0) + n.netCents);
          }
          continue;
        }

        /**
         * THE MATCH ITSELF — "we're playing for a tenner".
         *
         * Beside the Nassau rather than with the pots below, because it is the
         * same shape of thing: a wager between two SIDES settled by the match
         * result, not a pool the cards divide. It reads who won each hole and
         * needs no scorecard at all, which is what lets it ride on a match
         * scored the way match play is actually played.
         *
         * Not gated by `roundIsFinal` either, for the reason money-layout.ts
         * gives about the Nassau: `matchBetNets` pays only a match that
         * `resolveMatch` calls COMPLETE — closeout included, so 3&2 is over
         * with two holes unplayed — and a finished match cannot be re-decided
         * by holes nobody is going to play. Withholding a settled result is
         * the opposite failure and just as wrong.
         */
        if (pays === "as-each-bet-is-decided" && game.kind === "match") {
          const playOffs = playOffsOf(state, stage);
          const bets = await sideBets((m) => matchEndingOf(m, stage, state.event, playOffs));
          const matchPaid = matchBetLedger(bets);
          for (const n of matchPaid) {
            add(n.playerId, n.netCents);
            matchTotals.set(n.playerId, (matchTotals.get(n.playerId) ?? 0) + n.netCents);
          }
          // A closed round's unfinished match pays nobody, and waits for nothing. One level with its play-off still to come waits
          // on a closed round too: the committee says who won it after the close (R4).
          const still = bets.filter((b) => matchBetWinner(b) === null && (open || waitsForThePlayOff(b)));
          if (game.buyInCents > 0 && still.length > 0) {
            waiting = true;
            waitingStakes.push(still.flatMap((b) => [...b.sideA, ...b.sideB]));
          }
          if (still.length === 0) settled.set(game.id, matchPaid);
          for (const b of game.buyInCents > 0 ? bets : []) {
            const waits = waitsForThePlayOff(b);
            if (waits) awaitsPlayOff = true;
            const words = playOffMoneyWords(b, { a: sideNamed(b.sideA), b: sideNamed(b.sideB) });
            if (words) playOffLines.set(words, { playerIds: [...b.sideA, ...b.sideB], waits });
          }
          const out = new Map<string, number>();
          for (const id of still.flatMap((b) => [...b.sideA, ...b.sideB])) out.set(id, (out.get(id) ?? 0) + 1);
          matchBetsOut.set(game.id, out);
          continue;
        }

        if (!isDerivedKind(game.kind) || pays !== "when-the-round-is-final") continue;

        /**
         * A HALF-PLAYED POT IS NOT A RESULT — the derived half of the rule the
         * skins loop above enforces, and for the same reason.
         *
         * `derivedNets` pays out of whatever cards exist at the time and has
         * no `provisional` of its own to read, so through `moneyFor` — which
         * gates nothing — a pot mid-round landed in `gamesCents`, `netCents`,
         * the standing and the `settle()` transfer list. `money-layout.ts`
         * opens with why the app has no business doing that.
         *
         * Each kind was judged on its own rather than assumed to behave alike,
         * and all four are wrong mid-round:
         *
         *   low gross,   meaningless until every card is in. `lowScoreWinners`
         *   low net      compares only the cards with the MOST holes played,
         *                so mid-round the pot goes to whoever is furthest
         *                round — a leader, dressed as a winner.
         *
         *   birdies,     the birdie already made does not un-happen, and that
         *   eagles       is not the question. The pot divides by the counts
         *                RELATIVE to each other, so one birdie on the 3rd
         *                shows a player taking all of it and four more birdies
         *                across the field leaves them with a fifth. The event
         *                is settled; the amount is not, and the amount is what
         *                the ledger claims.
         *
         * The Nassau above is deliberately NOT gated, because it fails neither
         * test: `nassauNets` pays only segments that are COMPLETE, and a front
         * nine that is finished cannot be re-decided by the back — the money
         * on it is fixed the moment the segment ends. Withholding that would
         * be hiding a settled bet, which is the opposite failure.
         *
         * Refused HERE rather than at each caller, as the skins gate is: the
         * caller that had it right and the caller that had it wrong were
         * reading the same function, and a third written later cannot get it
         * wrong by forgetting. What a player still sees mid-round is their
         * exposure, through `stakeFor`, which reads membership and never
         * touches a card.
         */
        const disputed = open ? cards.filter((c) => c.stageId === game.stageId && c.disputed).map((c) => c.playerId) : [];
        // Whose money is in this pot, for a payment between two of them that would turn round while it waits (`waitingPart`).
        const staked = () =>
          potMembership(isPotEntryMode(game.entryMode) ? game.entryMode : "opt-in", potAudience(game, stage.teeSheet ?? "", fieldIds), game.entrants, stakeholderIds).entrants;
        if (!roundIsFinal(game.stageId, holes)) {
          if (game.buyInCents > 0) {
            waiting = true;
            waitingStakes.push(staked());
          }
          if (disputed.length > 0) inDispute.add(game.id);
          continue;
        }
        // Through potMembership, the same as the contests below. Opt-in still
        // means confirmed stakes only — a name put down in the app is an
        // intention and the stake is the cash the organizer took — and opt-out
        // means the field, which carries no rows for the people who never had
        // to say anything.
        // Who this pot is OFFERED to: the field for the club's game, the
        // fourball for a group's. One reader, in domain/pot-audience.ts, and
        // tested there — the rule matters most in opt-out mode, where the
        // audience IS the membership.
        const audience = potAudience(game, stage.teeSheet ?? "", fieldIds);

        const mode = isPotEntryMode(game.entryMode) ? game.entryMode : "opt-in";
        // Who the pot is waiting on — everyone it counts in, played or not.
        const waitingOn = potMembership(mode, audience, game.entrants, stakeholderIds).entrants;
        /**
         * AND EVERY MEMBER ON THE ROUND HAS TEED OFF (2026-10-08).
         *
         * `roundIsFinal` asks whether the cards that EXIST are complete, and a
         * member in the afternoon wave has none yet — so the morning's pot paid
         * out with players still to go who could change it. A member still in
         * the round's field with no score holds the pot; anyone outside the
         * pot cannot change it and is not waited for. The committee closing
         * the round, or the tournament, releases a no-show.
         */
        const roundField = fieldByStage.get(game.stageId) ?? null;
        if (
          roundField &&
          stage.closedAt == null &&
          state.event.status !== "completed" &&
          anyNotStarted(waitingOn.filter((id) => roundField.has(id)), game.stageId, cards, { from: 0, to: holes })
        ) {
          if (game.buyInCents > 0) {
            waiting = true;
            waitingStakes.push(staked());
          }
          continue;
        }
        /**
         * AND NO MEMBER'S CARD IS IN DISPUTE (11 Dec 2026). `roundIsFinal` sees
         * a disputed card only on a round its cards settle, and only for
         * players still in the field. This asks it of the pot itself: anybody
         * whose stake is in, one who has since withdrawn included, since their
         * card still counts in it.
         */
        if (waitingOn.some((id) => disputed.includes(id))) {
          inDispute.add(game.id);
          heldForDispute = true;
          waiting = true;
          waitingStakes.push(staked());
          continue;
        }
        // And who it CHARGES: in an opt-out pot, only those with a card in the
        // round — a late entrant or a no-show owes nothing for it. The cards
        // settle it, so a player who handed none in is not in it.
        const entrantIds = potMembership(
          mode,
          audience,
          game.entrants,
          stakeholderIds,
          playedOn(game.stageId, cards),
        ).entrants;
        /**
         * LOW NET NEEDS NO STROKE INDEX (golf ruling, 24 Dec 2026, item 2). Net stroke play is the gross for the round less the
         * playing handicap (Rule 3.3), wherever the strokes fall. So where the card cannot say, a card with every hole in is given
         * the whole of it, and one short of a hole has no net and cannot win. Counted hole by hole nobody would be given a
         * stroke, and it would be low gross. A tournament completed before the day keeps what it paid.
         */
        const onTheTotal =
          game.kind === "low-net" &&
          !completedBefore(state.event, BOARDS_NEED_AN_INDEX_FROM) &&
          whyNoStrokes({ pars, strokeIndex: course.strokeIndex }) !== null;
        const potCards = cards
          .filter((c) => c.stageId === game.stageId && entrantIds.includes(c.playerId))
          .map((c) => {
            let strokes: (number | null)[] = [];
            try {
              strokes = JSON.parse(c.strokes) as (number | null)[];
            } catch {
              strokes = [];
            }
            // Strokes received over the holes actually played, from the same
            // resolver the board totals with.
            const playing = state.strokeHandicapFor(c.playerId, c.stageId);
            const received = onTheTotal ? playing : strokesReceivedOnHolesPlayed(playing, strokes, course.strokeIndex, holes);
            const pickedUp = corrected
              ? saidPickedUp(strokes, storedPickUpMarks(c.pickUpMarks, holes), pointsTableOf(stage.scoringBasis, stage.format))
              : [];
            return { playerId: c.playerId, strokes, pickedUp, strokesReceived: received };
          })
          .filter((c) => !onTheTotal || cardGrossTotal({ ...c, holes })?.holed === holes);

        const potNets = derivedNets({
          kind: game.kind,
          buyInCents: game.buyInCents,
          entrantIds,
          cards: potCards,
          pars,
        });
        sidePots.push({
          gameId: game.id,
          nets: potNets,
          entrants: entrantIds.length,
          entrantIds,
          potCents: potCentsOf(game.buyInCents, entrantIds.length),
        });
        settledPots.add(game.id);
        settled.set(game.id, potNets);
        for (const n of potNets) {
          add(n.playerId, n.netCents);
          potTotals.set(n.playerId, (potTotals.get(n.playerId) ?? 0) + n.netCents);
        }
        inHand.push(...stakesInHand({ ...holding, groupKey: game.groupKey, entryMode: mode, stakeCents: game.buyInCents, ticked: entrantIds }));
      }
    }
  }

  // ── Contests ────────────────────────────────────────────────────────────
  // Only one that is WON pays. Before it is over a name is who is leading, and one nobody won moves no money but the
  // stakes the organizer holds, which go back.
  const stateOf = await contestStatesFor(eventId);
  const allContests = book.contests.filter(onThisRound);
  const stateIs = (c: (typeof allContests)[number]) =>
    stateOf({ id: c.id, stageId: c.stageId, winnerIds: c.entrants.filter((e) => e.won).map((e) => e.playerId) });
  for (const c of allContests) {
    if (!contestIsSettled(stateIs(c))) continue;
    const entryMode = isPotEntryMode(c.entryMode) ? c.entryMode : "opt-in";
    const ticked = potMembership(entryMode, fieldIds, c.entrants, stakeholderIds).entrants;
    inHand.push(...stakesInHand({ ...holding, groupKey: "", entryMode, stakeCents: c.buyInCents, ticked }));
  }
  const contests = allContests.filter((c) => stateIs(c) === "won");
  const playedForContest = await playedOnceRoundIsOver(eventId, contests);
  for (const n of contestLedger(
    contests.map((c) => ({
      id: c.id,
      kind: isContestKind(c.kind) ? c.kind : "other",
      name: c.name,
      buyInCents: c.buyInCents,
      /**
       * Through potMembership, so an opt-out pot means what it says here too.
       *
       * This read the entry rows directly, which is right for opt-in and
       * silently wrong for opt-out: an everyone-in contest carries no rows for
       * the people who never had to say anything, so the pot came out as the
       * handful who did — and the ledger disagreed with the prizes screen next
       * door about the same contest. One rule, read in both places.
       *
       * A WINNER is still not filtered: somebody put down for the long drive
       * without paying in still won it, and the money still balances.
       */
      entrantIds: potMembership(
        isPotEntryMode(c.entryMode) ? c.entryMode : "opt-in",
        fieldIds,
        c.entrants,
        stakeholderIds,
        playedForContest(c.stageId),
      ).entrants,
      winnerIds: c.entrants.filter((e) => e.won).map((e) => e.playerId),
    })),
  )) {
    add(n.playerId, n.netCents);
  }

  return {
    nets: [...totals.entries()].map(([playerId, netCents]) => ({ playerId, netCents })),
    waiting,
    waitingStakes,
    notWorkedOut,
    inHand,
    settledBets: {
      nassau: [...nassauTotals.entries()].map(([playerId, netCents]) => ({ playerId, netCents })),
      match: [...matchTotals.entries()].map(([playerId, netCents]) => ({ playerId, netCents })),
      pots: [...potTotals.entries()].map(([playerId, netCents]) => ({ playerId, netCents })),
    },
    settledPots,
    settled,
    matchBetsOut,
    lines,
    pots: sidePots,
    inDispute,
    heldForDispute,
    awaitsPlayOff,
    playOffLines: [...playOffLines].map(([words, line]) => ({ words, ...line })),
    heldPots,
  };
}

/**
 * WHAT EVERY SETTLED GAME OF A TOURNAMENT PAID, AS TEXT TO COMPARE: one entry a game, by its id, holding who it paid and who it
 * charged. Asked before a course card is corrected and again after, so the person who pressed can be told how many games came out
 * differently (golf ruling, 18 Dec 2026). Read off `gameNets`, so it is final only: a game that can still change is not in it,
 * and a round still being played says nothing. Empty for a tournament with no game on it. Never asked inside a transaction.
 */
export async function settledGamesOf(eventId: string): Promise<Map<string, string>> {
  if (!(await hasMoneyGames(eventId))) return new Map();
  const { settled } = await gameNets(eventId);
  return new Map(
    [...settled].map(([gameId, nets]) => [
      gameId,
      nets
        .filter((n) => n.netCents !== 0)
        .map((n) => `${n.playerId} ${n.netCents}`)
        .sort()
        .join(", "),
    ]),
  );
}

/**
 * WHAT EACH CARD-SETTLED POT PAID, for the organizer (2026-10-09).
 *
 * Walked as grid cell T59: a Twos pot settled, every player's own Money
 * screen right — and the committee's Prizes screen showed only the stake and
 * who was in. Unless the tournament splits costs in the app (which brings the
 * full ledger), the organizer had no screen naming who made the twos or who
 * is owed what, the very thing they pay out at the bar. Read off `gameNets`,
 * the same pass that pays the players, so the two cannot disagree; a pot that
 * is not final yet is simply absent, and `inDispute` names the ones silent
 * because a card in them is in dispute, so the screen can say so.
 */
export async function sidePotStates(
  eventId: string,
  stageId: string,
): Promise<{ results: Map<string, Net[]>; inDispute: ReadonlySet<string> }> {
  const { pots, inDispute } = await gameNets(eventId, stageId);
  return { results: new Map(pots.map((p) => [p.gameId, p.nets])), inDispute };
}

/**
 * One card-settled pot once it is final: what it paid, and who was IN it.
 *
 * `nets` leaves out anybody whose share came to exactly their stake (a net of
 * nought), and is EMPTY when nobody won and every stake went back — so neither
 * its length nor its absence says who was in the pot. The tournament report
 * read it as both until 2026-10-23: a birdie pot of five with three players
 * taking back exactly their stake read "2 in: a $10 pot", and a pot nobody won
 * was left out of the report altogether.
 */
export interface SidePotOutcome {
  gameId: string;
  nets: Net[];
  /** Everyone the pot charged — the people who put the stake in. */
  entrants: number;
  /** Who they are, so a reader naming who made a two need not guess it from `nets`. */
  entrantIds: string[];
  /** What was in it: `potCents(stake, entrants)`. */
  potCents: number;
}

export async function sidePotOutcomes(eventId: string, stageId: string): Promise<Map<string, SidePotOutcome>> {
  const { pots } = await gameNets(eventId, stageId);
  return new Map(pots.map((p) => [p.gameId, p]));
}

/**
 * The entry belonging to a signed-in address, or none at all.
 *
 * AN EMPTY ADDRESS IDENTIFIES NOBODY, and matching one is the whole point of
 * this function existing rather than an inline `find`. Both readers below
 * compared `p.email === email` directly, so an empty argument matched the
 * FIRST player who also had no email — and reported that player's money as the
 * caller's own.

 * Measured on 2026-09-08 on a three-player casual round: asked for each player
 * in turn, it answered with the first one's id and the first one's £3.75 all
 * three times. The pot itself was right to the penny — +375, -75, -300, summing
 * to zero — and the "yours" figure on top of it named the wrong person twice.
 *
 * It matters now because casual rounds create emailless players ON PURPOSE: a
 * guest is somebody's mate playing once, who needs no account and is not put in
 * the club's roster. A database that used to hold a few blank addresses now
 * fills with them by design.
 *
 * The rule was already here and already applied — six lines above the first
 * caller, `byEmail` filters `(p) => p.email` before keying a map on it. One
 * lookup had the rule and the lookup beneath it did not.
 */
function entryFor<T extends { email: string | null }>(players: T[], email: string): T | undefined {
  const wanted = (email ?? "").trim().toLowerCase();
  if (!wanted) return undefined;
  return players.find((p) => (p.email ?? "").trim().toLowerCase() === wanted);
}

export async function moneyFor(
  eventId: string,
  email: string,
  /**
   * Who is looking, so each row can say whether THEY may change it. Omitted
   * behaves as a plain player, which is the safe direction: a button that is
   * missing is a smaller failure than one that is refused.
   */
  viewer: {
    name?: string;
    isStaff?: boolean;
    /** What a player is shown (`money-shown.ts`). Left out, the whole record. */
    lens?: PlayerLens;
  } = {},
): Promise<MoneyView> {
  const { lens } = viewer;
  // The field an opt-out pot draws on. Confirmed only — "everyone in the
  // field" means everyone PLAYING, and a withdrawn player is not.
  //
  // And, separately, everyone with a row at all: a stake the organizer has
  // taken stays in the pot when its payer withdraws. See `potMembership` —
  // filtering both questions through the confirmed list dropped a paid stake
  // into no bucket at all, and the player who paid it showed as square.
  const book = await moneyBookOf(eventId);
  const moneyFieldIds = book.players.filter((p) => p.status === "confirmed").map((p) => p.id);
  const moneyStakeholderIds = book.players.map((p) => p.id);
  const { stages, contests: contestRows } = book;
  // Every game, the club's and each group's. The label below says which,
  // because a player in both otherwise sees two rows called "Birdie pot"
  // and cannot tell which money is which.
  const sideGameRows = book.sideGames;
  /**
   * The skins pots, so a player can ask into one from their own screen.
   *
   * They were absent, which made "can I join your skins?" unanswerable in
   * the app: the pots existed, the player could not see them, and the only
   * way in was to find somebody already in it and ask them to tick you.
   * Skins is the commonest casual bet there is, so that was the commonest
   * thing the app could not do.
   *
   * Each carries its `groupKey`, because it decides both the label and which
   * pot a join request names. Reading these without it is the fault the
   * 2026-08-25 audit found four times over.
   */
  const skinsRows = book.pots;

  const [storedBills, storedSettlements, entries] = await Promise.all([
    prisma.expense.findMany({
      where: { eventId },
      orderBy: [{ spentOn: "desc" }, { createdAt: "desc" }],
      include: { shares: true, payments: true },
    }),
    prisma.settlement.findMany({ where: { eventId }, orderBy: { settledAt: "desc" } }),
    // Disqualified with withdrawn: both left the field and both can still
    // owe a share of a cost already spent. Anybody else with money on it too.
    moneyPeople(eventId),
  ]);

  // Somebody who withdrew and entered again is ONE person here: everything recorded against the entry they left is read
  // as theirs, so there is one name, one figure and one payment to make.
  const one = onePerson(entries);
  const players = entries.filter((p) => one(p.id) === p.id);
  const asOne = <T extends { playerId: string }>(r: T): T => ({ ...r, playerId: one(r.playerId) });
  const rows = storedBills.map((b) => ({ ...b, paidBy: one(b.paidBy), shares: b.shares.map(asOne), payments: b.payments.map(asOne) }));
  const settlements = storedSettlements.map((s) => ({ ...s, fromPlayerId: one(s.fromPlayerId), toPlayerId: one(s.toPlayerId) }));

  const nameOf = new Map(players.map((p) => [p.id, p.name]));
  /**
   * Email to display name, for the "entered by" line.
   *
   * `Expense.createdBy` holds an EMAIL now — a display name is something a
   * self-registering player chooses, and it was being used to decide who may
   * edit a line. The screen still wants a name, so it is resolved here rather
   * than stored twice. A row from before the change holds a name already and
   * falls through unchanged.
   */
  const byEmail = new Map(
    players.filter((p) => p.email).map((p) => [p.email.toLowerCase(), p.name]),
  );
  const enteredBy = (who: string) => byEmail.get((who ?? "").toLowerCase()) ?? who;
  const me = entryFor(players.filter((p) => p.status === "confirmed"), email) ?? entryFor(players, email);
  const isMine = (ids: readonly string[]) => !!me && ids.some((id) => one(id) === me.id);
  // Whose line or payment it is comes second: the presses ask first whether they are in this event at all (`inTheMoney`).
  const inIt = !!viewer.isStaff || !!me;

  const domain: DomainExpense[] = rows.map((r) => ({
    id: r.id,
    description: r.description,
    amountCents: r.amountCents,
    paidBy: r.paidBy,
    shares: r.shares.map((s) => ({ playerId: s.playerId, weight: s.weight, amountCents: s.amountCents ?? undefined })),
    payments: r.payments.map((p) => ({ playerId: p.playerId, amountCents: p.amountCents })),
  }));

  const expenseNets = balances(domain, players.map((p) => p.id));
  const gamesResult = await gameNets(eventId, undefined, lens && { held: lens.held });
  // The pots whose round was made eighteen holes: said to the people in them until the pot settles.
  const overEighteen = skinsRows.length > 0 ? await potsNowOverEighteen(eventId) : new Set<string>();
  const mine = me ? entries.filter((p) => one(p.id) === me.id).map((p) => p.id) : [];
  const sheetOf = new Map(stages.map((s) => [s.id, s.teeSheet ?? ""]));
  const shows = (pot: { stageId: string; groupKey: string; entryMode: string; entrantIds: string[]; agreedWith?: readonly string[] }) =>
    !lens ||
    // A game handed over with nobody agreed is a skins game: it follows the people who agreed a game under its name.
    seesPot({ ...pot, agreedWith: pot.agreedWith ?? agreedUnderTheName(sideGameRows, pot, moneyFieldIds).people, teeSheetJson: sheetOf.get(pot.stageId) ?? "", fieldIds: moneyFieldIds, mine });

  /**
   * What has already changed hands.
   *
   * A settlement is a payment that happened, so it reduces the debt in one
   * direction and the credit in the other. Folded in as a net rather than
   * hidden, so the standing position is always "what is left", which is the
   * only figure anybody wants to read twice.
   */
  const games = combinedBalances([], gamesResult.nets.map(asOne));
  const gameLines = gamesResult.lines.map(asOne);
  const inHand = gamesResult.inHand.map(asOne);
  // A stake ticked as paid in has been handed over, so it counts as a payment: to the pot, which pays the winners.
  // Named wherever a payment names it, too: the pot it paid from may be open again, or no longer ticked.
  if (inHand.length > 0 || settlements.some((s) => s.fromPlayerId === THE_POT || s.toPlayerId === THE_POT)) nameOf.set(THE_POT, THE_POT_NAME);
  const owedNets = combinedBalances(combinedBalances(expenseNets, games), inHand);
  const settledNets = paymentNets(settlements);
  const standingNets = combinedBalances(owedNets, settledNets);
  const position = me
    ? positionFor(me.id, expenseNets, games)
    : { playerId: "", expensesCents: 0, gamesCents: 0, netCents: 0 };

  const transfers = settle(standingNets).map((t) => ({
    ...t,
    fromName: nameOf.get(t.fromPlayerId) ?? "Somebody no longer in the field",
    toName: nameOf.get(t.toPlayerId) ?? "Somebody no longer in the field",
  }));

  // The day on a bill, written the way every other day on this screen is: it was printed as the
  // database keeps it, "2026-10-17", under "Already settled · Oct 20, 2026" — and on a phone it broke
  // across two lines at the hyphen. Seen in the first capture of the money screens for a reel (2026-10-21).
  const spentOnInWords = await typedDayInWordsForEvent(eventId);
  const expenses: ExpenseRow[] = rows.map((r) => {
    const cents = shareOf({
      id: r.id,
      description: r.description,
      amountCents: r.amountCents,
      paidBy: r.paidBy,
      shares: r.shares.map((s) => ({
        playerId: s.playerId,
        weight: s.weight,
        amountCents: s.amountCents ?? undefined,
      })),
      payments: r.payments.map((p) => ({ playerId: p.playerId, amountCents: p.amountCents })),
    });
    return {
      id: r.id,
      description: r.description,
      amountCents: r.amountCents,
      category: r.category,
      stageId: r.stageId,
      spentOn: spentOnInWords(r.spentOn),
      paidBy: r.paidBy,
      paidByName: nameOf.get(r.paidBy) ?? "",
      /**
       * Everyone who actually put money down.
       *
       * The screen said "Paid by {paidByName}" — ONE name — from the moment a
       * bill could have several payers, so a dinner split across two cards
       * credited both in the arithmetic and named one of them on screen. The
       * number was right and the sentence was wrong, which is the version of
       * this that nobody reports and everybody distrusts.
       *
       * Empty when nobody itemised, which still means `paidBy` covered it.
       */
      payers: r.payments
        .map((p) => ({
          playerId: p.playerId,
          name: nameOf.get(p.playerId) ?? "Not in the field",
          amountCents: p.amountCents,
        }))
        .sort((a, b) => b.amountCents - a.amountCents),
      createdBy: enteredBy(r.createdBy),
      // The same rule the action enforces, asked once here so the screen
      // cannot offer an Edit the server will refuse.
      canEdit: inIt && canChangeExpense(r.createdBy, { name: viewer.name, email, isStaff: viewer.isStaff }),
      unknownPayer: !nameOf.has(r.paidBy),
      shares: r.shares.map((s) => ({
        playerId: s.playerId,
        name: nameOf.get(s.playerId) ?? "Not in the field",
        weight: s.weight,
        // The exact amount somebody typed, when this line was split that way.
        // Carried so an edit can reopen the form in the mode it was saved in.
        exactCents: s.amountCents ?? null,
        cents: cents.get(s.playerId) ?? 0,
      })),
    };
  });

  // Who played each round that is over — the same reading the ledger charges
  // by, so a pot's "N in" and the settle-up beneath it cannot disagree.
  const playedOnceOver = await playedOnceRoundIsOver(eventId, [...contestRows, ...sideGameRows]);
  const contestStateOf = await contestStatesFor(eventId);
  const waitingContests: string[] = [];

  /**
   * THE DAY A HANDOVER WAS RECORDED — the club's day, in the club's words.
   *
   * It was `settledAt.toISOString().slice(0, 10)`: the day by the SERVER's
   * clock, which is UTC, printed as "2026-10-13". Two faults in ten characters.
   * A handover recorded at nine in the evening in New York was dated tomorrow;
   * and it was the one date on either money screen written as a database
   * writes one, beside prizes and rounds written "Oct 13, 2026". Read off the
   * organizer's ledger while writing the first browser test of settling up
   * (2026-10-13). A day belongs to a place (CLAUDE.md, "The club's clock").
   */
  const dayRecorded = await dayAtClubForEvent(eventId);

  // His own line and no other (ruled 14 Dec): everybody's balances are the staff's, who settle the day.
  const his = (...ids: string[]) => !lens || (!!me && ids.includes(me.id));
  // While the standings wait, a payment worked out over the games would name who is up in them.
  const payeesHeld = !!lens?.held && games.some((n) => n.netCents !== 0);

  /** Who is in a contest's pot, what it holds and where it stands: read once, for its row and for what waits on it. */
  const contestStanding = (c: (typeof contestRows)[number]) => {
    /**
     * One read of who is in this pot, used for the figures AND for the
     * player's own two flags below.
     *
     * They used to disagree: the money went through `potMembership` and the
     * player's "am I in this" read whether a ContestEntry row existed. In an
     * opt-out pot the ordinary case is NO row and the player is in, so the
     * button offered "I'm in" to somebody who already was — and it sends the
     * opposite of what it shows, so the tap took them out of a pot they were
     * being charged for.
     */
    const membership = potMembership(
      isPotEntryMode(c.entryMode) ? c.entryMode : "opt-in",
      moneyFieldIds,
      c.entrants,
      moneyStakeholderIds,
      playedOnceOver(c.stageId),
    );
    const shaped = {
      id: c.id,
      kind: isContestKind(c.kind) ? c.kind : ("other" as const),
      name: c.name,
      buyInCents: c.buyInCents,
      /**
       * Through potMembership, like the ledger arithmetic above.
       *
       * The DISPLAY read the rows directly while the settlement had already
       * been taught opt-out, so the same contest read "$5.00 pot, 1 in" in
       * the side-bets list and settled for $165 three inches below it. The
       * pot shown is still only money actually collected — that is what
       * potMembership returns as entrants — so no screen prints a figure
       * larger than the cash on the table.
       */
      entrantIds: membership.entrants,
      winnerIds: c.entrants.filter((e) => e.won).map((e) => e.playerId),
    };
    const standsAt = contestStateOf({ id: c.id, stageId: c.stageId, winnerIds: shaped.winnerIds });
    // Money in it, and not over: what is owed can still change. A free one, or one nobody is in, changes nothing.
    const waits = !contestIsSettled(standsAt) && potOf(shaped) > 0;
    return { membership, shaped, standsAt, waits };
  };
  /**
   * WHAT OF EACH LINE IS NOT ASKED YET (M12; `domain/settle-waits.ts`). The list above is `settle`'s, untouched. A game or
   * a contest with money in it that is not final holds back only a line between two people who both have a stake in it,
   * and only as much of it as runs back along a payment already recorded. Each person as the one person they are.
   */
  const gamesWaiting = [
    ...gamesResult.waitingStakes,
    ...contestRows.map(contestStanding).filter((c) => c.waits).map((c) => c.membership.entrants),
  ].map((stakes) => stakes.map(one));
  // Said only where something waits, so a line or a figure all of which is asked reads exactly as it always has.
  const waitsSaid = (cents: number): { waitsCents?: number } => (cents > 0 ? { waitsCents: cents } : {});
  const asked = transfers.map((t) => ({ ...t, ...waitsSaid(payeesHeld ? 0 : waitingPart(t, { gamesWaiting, paid: settlements })) }));
  const waitsFor = (playerId: string) =>
    asked.filter((t) => t.fromPlayerId === playerId || t.toPlayerId === playerId).reduce((sum, t) => sum + (t.waitsCents ?? 0), 0);

  return {
    heldPots: gamesResult.heldPots.size,
    payeesHeld,
    playerId: me?.id ?? "",
    netCents: me ? standingNets.find((n) => n.playerId === me.id)?.netCents ?? 0 : 0,
    expensesCents: position.expensesCents,
    gamesCents: position.gamesCents,
    paidInCents: me ? inHand.filter((n) => n.playerId === me.id).reduce((sum, n) => sum + n.netCents, 0) : 0,
    settledCents: me ? settledNets.find((n) => n.playerId === me.id)?.netCents ?? 0 : 0,
    expenses,
    settlements: settlements.filter((s) => his(s.fromPlayerId, s.toPlayerId)).map((s) => ({
      id: s.id,
      fromPlayerId: s.fromPlayerId,
      fromName: nameOf.get(s.fromPlayerId) ?? "Unknown",
      toPlayerId: s.toPlayerId,
      toName: nameOf.get(s.toPlayerId) ?? "Unknown",
      cents: s.cents,
      recordedBy: s.recordedBy,
      settledAt: dayRecorded(s.settledAt),
      // Worked out over every pot, so it waits with them (`PlayerLens.held`). The row keeps it, and the staff read it.
      owedCents: lens?.held ? null : s.owedCents,
      rulesVersion: s.rulesVersion,
      /**
       * Whether this payment cleared the debt it was recorded against.
       *
       * Null when the row predates `owedCents` and genuinely cannot say. That
       * is deliberately not folded into `false`: "we don't know" and "it did
       * not settle" are different things to put in front of somebody who is
       * about to ask a friend for money.
       */
      clearedItsDebt: lens?.held || s.owedCents == null ? null : s.cents >= s.owedCents,
      /**
       * Whether the person looking at this may undo it.
       *
       * From the same function the action enforces, so the screen never offers
       * an Undo the server refuses — the same contract as `canEdit` on an
       * expense row above.
       */
      canRemove: inIt && canUndoSettlement(s, {
        name: viewer.name,
        email,
        isStaff: viewer.isStaff,
        playerId: me?.id,
      }),
    })),
    standing: standingNets
      .filter((n) => (nameOf.has(n.playerId) || n.netCents !== 0) && his(n.playerId))
      .map((n) => ({
        playerId: n.playerId,
        name: nameOf.get(n.playerId) ?? "No longer in the field",
        netCents: n.netCents,
        ...waitsSaid(waitsFor(n.playerId)),
      })),
    transfers: payeesHeld ? [] : asked.filter((t) => his(t.fromPlayerId, t.toPlayerId)),
    field: players.map((p) => ({ id: p.id, name: p.name })),
    // Only rounds the field actually plays, and only the signed-in player's
    // own group in each — a picker offering every group in the draw is a list
    // of strangers to scroll past.
    rounds: stages
      .filter((s) => isPlayingRound(s.type))
      .map((s) => {
        const sheet = parseTeeSheet(s.teeSheet);
        const group = sheet && me ? groupForPlayer(sheet, me.id) : null;
        return {
          stageId: s.id,
          label: roundLabel(stages, s.id),
          groupName: group?.name ?? "",
          groupPlayerIds: group?.playerIds.filter((id) => nameOf.has(id)) ?? [],
        };
      }),
    contests: contestRows.map((c) => {
      const { membership, shaped, standsAt, waits } = contestStanding(c);
      if (waits) waitingContests.push(contestTitle({ kind: c.kind, name: c.name, hole: c.hole }));
      return {
        id: c.id,
        name: c.name,
        kind: c.kind,
        hole: c.hole,
        buyInCents: c.buyInCents,
        potCents: potOf(shaped),
        entrants: shaped.entrantIds.length,
        winners: shaped.winnerIds.filter((id) => !lens?.held || isMine([id])).map((id) => nameOf.get(id) ?? "Unknown"),
        winnersHeld: !!lens?.held,
        decided: isDecided(shaped),
        state: standsAt,
        yourCents: me && standsAt === "won" ? contestNets(shaped).map(asOne).filter((n) => n.playerId === me.id).reduce((sum, n) => sum + n.netCents, 0) : 0,
        // Whether the signed-in player is in at all (staked or still to pay),
        // and separately whether their money is in. Both from `membership`, so
        // "am I in this" and "what does this pot hold" cannot disagree.
        youIn: isMine(membership.entrants) || isMine(membership.pending),
        youConfirmed: isMine(membership.entrants),
      };
    }),
    waitingContests,
    gamesWait: gamesResult.waiting,
    netSkinsWait: stages
      .filter((s) => gamesResult.notWorkedOut.some((p) => p.stageId === s.id && shows({ ...p, entryMode: "opt-in" })))
      .map((s) => listCanStillChange(roundLabel(stages, s.id) || "This round")),
    // Nassau is left out: it applies to a match rather than being a pot with
    // a door to join, and offering one would promise something to tap that
    // cannot do anything.
    sideGames: sideGameRows
      .filter((g) => g.kind !== "nassau" && g.buyInCents > 0 && isDerivedKind(g.kind))
      .filter((g) => shows({ stageId: g.stageId, groupKey: g.groupKey, entryMode: g.entryMode, entrantIds: g.entrants.map((e) => e.playerId), agreedWith: g.agreedWith }))
      .map((g) => {
        /**
         * Through `potMembership`, for the same reason the contests above are.
         *
         * This counted `entrants.filter(confirmed)` — rows only. An opt-out
         * derived pot has no rows in the ordinary case, so it read "£0 pot ·
         * 0 in" on the player's money screen while the settlement three inches
         * below it charged the whole fourball a stake each. Same defect the
         * contests list was fixed for; the side-game list was never given it.
         */
        const membership = potMembership(
          isPotEntryMode(g.entryMode) ? g.entryMode : "opt-in",
          moneyFieldIds,
          g.entrants,
          moneyStakeholderIds,
          playedOnceOver(g.stageId),
        );
        const kind = g.kind as DerivedKind;
        return {
          id: g.id,
          kind: g.kind,
          // The group leads when there is one, the way the skins lines read.
          label: g.groupKey ? `${g.groupKey} — ${DERIVED_LABEL[kind]}` : DERIVED_LABEL[kind],
          help: DERIVED_HELP[kind],
          buyInCents: g.buyInCents,
          // The cash collected, never the number of names — `entrants` is
          // what potMembership counts as settled, so this stays true to that.
          potCents: potCentsOf(g.buyInCents, membership.entrants.length),
          entrants: membership.entrants.length,
          youIn: isMine(membership.entrants) || isMine(membership.pending),
          youConfirmed: isMine(membership.entrants),
        };
      })
      /**
       * And the skins pots, in the same list and on the same terms.
       *
       * One list rather than two, because to a player they are the same
       * question — what is running, am I in it, what does it cost. Splitting
       * them by which table they live in would be the app explaining its own
       * schema to somebody standing on a tee.
       *
       * A pot with no buy-in is not offered: there is nothing to join.
       */
      .concat(
        skinsRows
          .filter((p) => p.buyInCents > 0)
          .filter((p) => shows({ stageId: p.stageId, groupKey: p.groupKey, entryMode: "opt-in", entrantIds: p.entrants.map((e) => e.playerId) }))
          .map((p) => {
            const confirmed = p.entrants.filter((e) => e.confirmed);
            const mine = me ? p.entrants.find((e) => one(e.playerId) === me.id) : undefined;
            // On a nine-hole round the stored nine names nothing (`skinsGameLabel`).
            const ofNine = stages.some((s) => s.id === p.stageId && s.holes === 9);
            const holes =
              ofNine ? "" : p.scope === "front" ? " front 9" : p.scope === "back" ? " back 9" : "";
            const what = `Skins — ${p.net ? "net" : "gross"}${holes}`;
            return {
              id: p.id,
              kind: "skins",
              // The group leads when there is one, the way the derived rows do.
              label: p.groupKey ? `${p.groupKey} — ${what}` : what,
              help: "Low score wins the hole. Ties carry to the next one.",
              buyInCents: p.buyInCents,
              // The cash collected, never the number of names.
              potCents: potCentsOf(p.buyInCents, confirmed.length),
              entrants: confirmed.length,
              youIn: !!mine,
              youConfirmed: !!mine?.confirmed,
              ...(mine && overEighteen.has(p.id) && !gamesResult.settledPots.has(p.id) ? { note: SKINS_OVER_ALL_EIGHTEEN } : {}),
              skins: {
                stageId: p.stageId,
                net: p.net,
                scope: p.scope,
                groupKey: p.groupKey,
              },
            };
          }),
      ),
    // Only the signed-in player’s. Somebody else’s itemised winnings are
    // not this screen’s to hand out.
    gameLines: me
      ? gameLines.filter((l) => l.playerId === me.id).map(({ label, detail, cents }) => ({ label, detail, cents }))
      : [],
    used:
      rows.length > 0 ||
      settlements.length > 0 ||
      contestRows.length > 0 ||
      sideGameRows.length > 0,
    // The tournament's own answer, through the one rule both screens and the
    // action read. `viewer.isStaff` defaults to false here, which is the safe
    // direction this function already documents: a missing button is a smaller
    // failure than a refused one.
    runsIt: !!viewer.isStaff,
    canAddExpense: canAddExpense({
      entry: resolveExpenseEntry({ eventEntry: book.event?.expenseEntry }),
      isStaff: !!viewer.isStaff,
      inField: !!me,
    }),
  };
}

/** Whether this address has an entry the money knows: playing, withdrawn after playing, or anybody else with money on it. */
export async function inTheMoney(eventId: string, email: string): Promise<boolean> {
  return !!entryFor(await moneyPeople(eventId), email);
}

/**
 * Whether this tournament has any money game at all — a skins pot, a side
 * game, or a contest.
 *
 * The three pot tables `gameNets` settles from, asked as one question. A
 * fourth pot table added without being added here will make the money tab
 * disappear for the players who staked in it, which is the same shape of bug
 * as reading pot membership three ways.
 *
 * Asked as three existence checks and not of `moneyBookOf`, because it is asked
 * by every player screen for its menu, and all but one of them reads no money.
 */
async function hasMoneyGames(eventId: string): Promise<boolean> {
  const [skins, side, contest] = await Promise.all([
    prisma.skinsPot.findFirst({ where: { eventId }, select: { id: true } }),
    prisma.sideGame.findFirst({ where: { eventId }, select: { id: true } }),
    prisma.contest.findFirst({ where: { eventId }, select: { id: true } }),
  ]);
  return !!(skins || side || contest);
}

/**
 * Whether this tournament shows the money tab at all.
 *
 * TWO questions, and they were being answered as one.
 *
 * "Does this tournament share costs?" is the MODE — the ledger and the kitty,
 * which is what `none` is really turning off. It used to guess from whether
 * anything had been entered yet, and that guess was wrong in both directions:
 * a tournament handling its money outside the app got a settle-up as soon as
 * somebody added one line, and a tournament that intended to use it showed
 * nothing until the first line existed.
 *
 * "Did anyone win the skins?" is a different question, and the answer does not
 * depend on who is running the golf. A club is `none` by default — correctly,
 * the shop takes the entry fee and pays the winner — but a club runs skins and
 * a 2s pot every Saturday, and the app is the thing that works out who won
 * them. That is a RESULT, not a cash book — a stake settled at the bar the same
 * evening, as against a share of the minibus somebody fronted, which is the
 * distinction org-profile draws in `ledger`.
 *
 * Under `none` the whole tab was hidden, so the organizer settled the skins on
 * the prizes screen (which is gated on the round, not the mode, so it always
 * worked) and every player was redirected away from the answer. The money-game
 * calculation was running and nobody it belonged to could see it.
 */
export async function usesExpenses(eventId: string): Promise<boolean> {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { moneyMode: true, organization: { select: { moneyMode: true, kind: true } } },
  });
  if (!event) return false;

  const mode = resolveMoneyMode({
    eventMode: event.moneyMode,
    orgMode: event.organization?.moneyMode,
    orgKind: event.organization?.kind,
  });
  /**
   * The pot query is skipped when the mode alone settles it, which cannot
   * change the answer: `moneyScreenApplies` is an OR, so a true left-hand side
   * makes the right irrelevant. The RULE still lives in one place — this
   * function gathers facts and does not decide.
   *
   * Under a mode that has a ledger or a kitty the tab is offered as soon as the
   * tournament is set up, rather than once somebody has used it, or the first
   * person to need it cannot find it. Under `none` there is nothing standing
   * until a pot exists — no pots, no tab, and no empty screen implying
   * something is missing.
   */
  const hasPots = sharedCostsApply(mode) ? false : await hasMoneyGames(eventId);
  return moneyScreenApplies({ mode, hasPots });
}

export interface RoundMoneyRow {
  stageId: string;
  label: string;
  /** Whether the round's money can be reported yet. */
  final: boolean;
  /**
   * Reported, and not yet official: every card is in but the committee has
   * not closed the round (2026-10-08). The amounts are arithmetic on the
   * cards, so they are shown — and a card corrected before the close moves
   * them, so they say provisional until it. Optional so hand-built rows stay
   * valid; absent reads as official.
   */
  provisional?: boolean;
  /** Holes returned against holes to play, for the "still playing" line. */
  /**
   * Cards in the field only written down, not yet returned (`RoundFinality.cardsToReturn`). With every hole in, the round
   * is named for what it waits on: "(every hole in, cards not returned yet)". Optional so hand-built rows stay valid;
   * absent reads as none.
   */
  cardsToReturn?: number;
  /**
   * Every hole is in and a side's stroke-play card waits for the close (`RoundFinality.waitsForTheClose`), so the round is
   * named "(every hole in, final when the round is closed)". REQUIRED: said wrongly, a club waits for cards nobody can return.
   */
  waitsForTheClose: boolean;
  /** Called final while a staked pot of it that he is shown still waits (`gameNets`' `waiting`). REQUIRED: left out, a waiting pot reads as "no pot changed hands". */
  potWaits: boolean;
  holesReturned: number;
  holeCount: number;
  /**
   * The same progress measured in FIXTURES, for a round that is played as
   * matches. A win-and-loss round returns no cards, so `holesReturned` is
   * zero however much of it has been played — and "0/18 holes in" reads as
   * nobody having teed off. Zero when the round has no fixtures, which is how
   * the reader knows which of the two to print.
   */
  matchesTotal: number;
  matchesOver: number;
  /**
   * Final results on this round whose Nassau nines nobody has given yet
   * (`RoundFinality.ninesWaiting`): while any wait the round is not final, and
   * the screen says it waits on the nines rather than that it is still being
   * played. Optional so hand-built rows stay valid; absent reads as none.
   */
  ninesWaiting?: number;
  /**
   * A match on this round with money on it is level, and its play-off is still to come (R4, 25 Dec 2026): the round is not
   * final, and is not said to be still being played. Optional so hand-built rows stay valid; absent reads as none.
   */
  awaitsPlayOff?: boolean;
  /** What is said of it, one line for each such match, and of one completed with no play-off recorded (`playOffMoneyWords`). */
  playOffLines?: string[];
  /**
   * A ROUND THAT CAN NEVER SETTLE A PER-PLAYER POT, which is not the same as
   * one that has not settled yet.
   *
   * Foursomes, greensomes, a scramble: the side plays one ball, so there is no
   * such thing as what a player went round in and `perPlayerPotRefusal` turns
   * a pot on such a round down at the door. The money view could not see that
   * — `roundStrokes` refuses the side's blank-`playerId` card, correctly, since
   * a strokes list keyed on "" is junk for scoring — so the round showed zero
   * holes returned for ever and the screen counted it as STILL BEING PLAYED.
   *
   * That is what put "a round's pots are worked out once every hole is in"
   * over a finished tournament: the app was waiting on a round it can never
   * pay from. Deliberately NOT fixed by making the round final — a legacy pot
   * on such a round would then settle with no individual scores behind it,
   * which is everybody down a stake and nobody paid.
   */
  sharedBall: boolean;
  /** The signed-in player's net for this round, in cents. Final rounds only. */
  yourCents: number;
  /** Everyone's, biggest winner first — the round's own payout sheet. */
  standing: Array<{ playerId: string; name: string; netCents: number }>;
  /**
   * The player's SETTLED side-game money on a round STILL IN PLAY, or held for a
   * card — the two games that pay as each bet is decided (`SIDE_GAME_PAYS`): a
   * Nassau's finished segments, and a match that is over.
   *
   * A completed front nine of a Nassau is decided the moment the ninth is
   * returned; the back nine and the overall are not, and neither is any pool
   * pot (skins, birdies) whose whole character is that one late hole can move
   * it. So this reports those two alone, and only what is decided —
   * everything else on a live round stays out of the numbers until the round
   * is final. Zero on a final round (the money is in `yourCents` then) and
   * whenever there is nothing settled to show. It is NOT added to the outing
   * total, which is deliberately "the rounds that have finished": this is a
   * preview on a round still out, not a closed result.
   */
  settledSoFarCents: number;
  /** Which of them it came from, so the line on screen names the game. Empty when there is nothing settled. */
  settledSoFarFrom: Array<"match" | "nassau" | "pots">;
  /**
   * Not final, and a card or a match on this round is in dispute: what it is
   * waiting for is the committee, not another score.
   */
  inDispute: boolean;
}

export interface RoundMoneyView {
  playerId: string;
  rounds: RoundMoneyRow[];
  /** The outing total: every round added up. */
  yourTotalCents: number;
  outingStanding: Array<{ playerId: string; name: string; netCents: number }>;
  /** True when at least one round has finished and has money in it. */
  anyFinal: boolean;
  /** The pots the standings settle that wait until the organizer publishes them. Absent or nought: none does. */
  heldPots?: number;
  /**
   * The net skins among the games he is shown that cannot be worked out until their card has its stroke index, once each: their round
   * can be over and they have paid nobody. Optional so hand-built rows stay valid; absent reads as none.
   */
  netSkinsWait?: GameNotWorkedOut[];
  /**
   * Whether this tournament has any money game AT ALL — a skins pot, a side
   * game or a contest.
   *
   * `anyFinal` is false in two unrelated states and the screen could not tell
   * them apart: a round still being played, and a tournament that never had a
   * pot in it. It said "a round's pots are worked out once every hole is in"
   * to both, so a club on shared costs — or a day of team rounds, where a
   * per-player pot is refused outright — was promised a settlement that was
   * never coming. Read off the seeded club on 2026-09-20 over three complete
   * rounds, while the organizer's own Prizes screen correctly said "No pots on
   * this round".
   *
   * The same three tables the money TAB asks (`hasMoneyGames`) to decide
   * whether to exist, so the tab and the panel inside it cannot come to
   * disagree about whether there is a pot.
   */
  anyGame: boolean;
  /**
   * What the signed-in player has riding on rounds that are still in play.
   *
   * A player can be in five games at once — the club's pot, their fourball's
   * skins, a birdie pot, a two-man bet and a closest-to-the-pin — and until
   * this the screen showed five separate rows and no total. The one number
   * somebody wants before they tee off is what it costs if it all goes wrong,
   * and adding up five stakes in your head on the first tee is exactly the
   * sort of arithmetic this app exists to stop doing.
   *
   * Stakes, NOT a running position. See `roundMoneyIsFinal`: a half-played
   * skins pot has a standing that looks like an answer and is not one. This
   * number is knowable the moment the bets are agreed and does not change as
   * holes come in, which is what makes it safe to show while a round is live.
   */
  stake: {
    /** How many games they are in, across every round still in play. */
    games: number;
    /** What those stakes come to, in cents. */
    cents: number;
  };
}

/**
 * What one player has riding on one round.
 *
 * Deliberately reads MEMBERSHIP and nothing else — no scorecard, no match, no
 * winner. It cannot leak a half-played result because it never computes one,
 * which is what lets it run on a round that `roundMoneyIsFinal` says is not
 * ready to report.
 *
 * Who is in comes from `potMembership` and `potAudience`, the same two readers
 * the settlement uses. A second opinion about who is in a pot is how a screen
 * ends up printing "1 in" above a pot that settles for four.
 *
 * `entrants` are stakes already collected and `pending` are people who are in
 * and still owe it. Both count here: what a player is exposed to is what they
 * will owe, not what the organizer has already taken off them.
 */
function stakeFor(
  /**
   * This tournament's pots, games and contests, and no other's. Asked of the
   * database by the round alone, a contest for the whole tournament (it is on no
   * round, so its `stageId` is "") brought in every other tournament's.
   */
  book: Pick<MoneyBook, "pots" | "sideGames" | "contests">,
  /** The round, or "" for the contests of the whole tournament. */
  stageId: string,
  playerId: string,
  fieldIds: string[],
  teeSheetJson: string,
  /**
   * Everyone with a row in the event, whatever their status — see
   * `potMembership`. Passed in rather than queried here so this reads exactly
   * the same two lists the settlement does; a second opinion about who is in a
   * pot is the failure the doc comment above already warns about.
   */
  stakeholderIds: string[],
  /** `contestStatesFor(eventId)`. */
  contestStateOf: Awaited<ReturnType<typeof contestStatesFor>>,
  /** The ledger's own answer for the round: which pots it has paid, and whose match bets are still out. */
  ledger: Pick<GameNets, "settledPots" | "matchBetsOut">,
  /** Who an everyone-in pot still counts (`playedOnceRoundIsOver`). */
  counted: ReadonlySet<string> | undefined,
  /** Only these games: on a round that is over, the pots that wait for the standings, or for a stroke index, are still his stake. */
  only?: ReadonlySet<string>,
): { games: number; cents: number } {
  const staked = (row: { readonly stageId: string; readonly buyInCents: number }) => row.stageId === stageId && row.buyInCents > 0;
  /**
   * The pots he has an ENTRY in, not the round's pots.
   *
   * A skins pot has no entry mode — its membership IS its entrant rows — so
   * "which pots is this player staked in" is a question about entries. Every
   * pot here is its own row, the club's and each group's apart, so none is
   * ever read for another.
   */
  const pots = book.pots.filter((p) => staked(p) && p.entrants.some((e) => e.playerId === playerId));
  const games = book.sideGames.filter(staked);
  const contests = book.contests.filter(staked);

  let count = 0;
  let cents = 0;
  const add = (inIt: boolean, buyInCents: number) => {
    if (!inIt) return;
    count += 1;
    cents += buyInCents;
  };

  /**
   * Every row here is already this player's own, on a pot on this round.
   *
   * Confirmed AND pending, deliberately, exactly as the side games below.
   * `confirmed` is whether somebody has the cash; exposure is what the player
   * will owe. Counting only paid-up rows would show £0 to somebody who has
   * asked into four bets and not paid yet — precisely the person the figure is
   * for.
   */
  for (const p of pots) if (!only || only.has(p.id)) add(!ledger.settledPots.has(p.id), p.buyInCents);

  for (const g of games) {
    if (only && !only.has(g.id)) continue;
    // A Nassau is three bets inside a match rather than a pot with a door, so
    // it has no entrant list to read and its cost depends on who somebody is
    // drawn against. Counting it here would mean inventing a number.
    if (g.kind === "nassau") continue;
    // The match has no door either: everybody in one has the stake on it, once for each match of theirs still out. Asked
    // of the pot's entries, a bet set up the ordinary way counted for nobody (H1 9). A decided one is a result.
    if (g.kind === "match") {
      for (let n = ledger.matchBetsOut.get(g.id)?.get(playerId) ?? 0; n > 0; n -= 1) add(true, g.buyInCents);
      continue;
    }
    // A pot already paid, its own members all in while others are still out.
    if (ledger.settledPots.has(g.id)) continue;
    const audience = potAudience(g, teeSheetJson, fieldIds);
    const who = potMembership(isPotEntryMode(g.entryMode) ? g.entryMode : "opt-in", audience, g.entrants, stakeholderIds, counted);
    add(who.entrants.includes(playerId) || who.pending.includes(playerId), g.buyInCents);
  }

  // Contests have no group key — a closest-to-the-pin is the field's.
  for (const c of only ? [] : contests) {
    /**
     * A SETTLED CONTEST IS NOT STILL TO PLAY. Once it is over its stake is on
     * the settle-up as a result, or has gone back; before that a name is only
     * who is leading, so it is still at stake. Counting a settled one here put
     * the same £3 in "3 games still to play · £10.00 in" and in "Closest to
     * the pin · won by … · -£3.00" on one screen. Same shape as the Nassau
     * above: money the ledger already reports is never exposure as well.
     */
    if (contestIsSettled(contestStateOf({ id: c.id, stageId, winnerIds: c.entrants.filter((e) => e.won).map((e) => e.playerId) }))) continue;
    const who = potMembership(isPotEntryMode(c.entryMode) ? c.entryMode : "opt-in", fieldIds, c.entrants, stakeholderIds, counted);
    add(who.entrants.includes(playerId) || who.pending.includes(playerId), c.buyInCents);
  }

  return { games: count, cents };
}

/**
 * The player's money, round by round, with the outing underneath.
 *
 * Both, because they answer different questions and one cannot stand in for
 * the other. "Did I win the skins on Thursday?" is a round; "what am I owed at
 * the end?" is the outing. A league settles every week and a running season
 * total is meaningless to it; a member-guest settles once and three separate
 * sheets are a nuisance.
 *
 * Final only. A round still being played reports nothing but the fact that it
 * is unfinished — see roundMoneyIsFinal for why a running skins position is
 * not an early view of the answer but a different number that looks like one.
 */
export async function roundMoneyFor(
  eventId: string,
  email: string,
  /** What a player is shown (`money-shown.ts`). Left out, the whole record. */
  lens?: PlayerLens,
): Promise<RoundMoneyView> {
  const state = await loadEventState(eventId);
  /**
   * SOMEBODY WHO LEFT THE FIELD STILL HAS THEIR MONEY (2026-10-08).
   *
   * Walked as grid cell T44: Cat played, paid into the skins and was then
   * disqualified. A disqualified player forfeits the stake — the standard
   * ruling, and what the pot does — so the console's settle-up read "Cat pays
   * Ann $10.00". Cat's own Money screen bounced her to Today, because only
   * CONFIRMED players were looked for, and Ann's listed her as "Unknown". A
   * withdrawn player whose stake was already taken is the same person.
   * Confirmed first, so a member entered twice is read as the live entry.
   */
  const me =
    entryFor(state?.confirmed ?? [], email) ??
    entryFor((state?.players ?? []).filter((p) => hasLeftTheField(p.status)), email);
  const nameOf = new Map((state?.players ?? []).map((p) => [p.id, p.name]));
  // Entered twice is one person to the money, as in the settle-up above.
  const one = onePerson(state?.players ?? []);
  const asOne = (nets: Net[]) => combinedBalances([], nets.map((n) => ({ ...n, playerId: one(n.playerId) })));

  const stages = (state?.stages ?? []).filter((s) => isPlayingRound(s.type));
  /**
   * WHICHEVER TABLE THIS ROUND'S CARDS ARE IN — the same reader `moneyFor`
   * and the derived pots ask, and for the same reason.
   *
   * This was `prisma.scorecard.findMany`, which is only the STROKE table. A
   * four-ball's scores are in `TeamScorecard`, so `roundMoneyFinality` counted
   * ZERO holes returned on a round every side had finished, and the round
   * never read as final.
   *
   * Nothing leaked — `gameNets` refuses a provisional round at the sink. The
   * symptom was SILENCE, which is the same shape the match-play version of
   * this had: an unfinished round is exactly when a player is shown their
   * exposure instead of a result, so `/me/money` reported "0 of 18 holes in"
   * and a stake under a completed four-ball, until somebody closed the whole
   * tournament.
   *
   * The fourth instance of one defect. `roundStrokes` was written on
   * 2026-09-09 to be the single reader so the next one could not inherit it;
   * this caller was simply never converted. See
   * `derived-pot-cards.audit.test.ts` for the first three.
   */
  const cards = await roundStrokes(eventId);
  // Match play returns no scorecards, so a round of it would never look
  // finished on holes alone and its pots would never be reported. A match
  // round is done when every match in it is settled — the same reading
  // currentRoundIndex uses to decide which round a tournament is on.
  const matches = state?.matches ?? [];
  const book = await moneyBookOf(eventId);
  const { sideGames, pots: skinsPots, contests } = book;
  const mine = me ? (state?.players ?? []).filter((p) => one(p.id) === one(me.id)).map((p) => p.id) : [];
  const sheetOf = new Map((state?.stages ?? []).map((s) => [s.id, s.teeSheet ?? ""]));
  const confirmedIds = (state?.confirmed ?? []).map((p) => p.id);
  const shows = (pot: { stageId: string; groupKey: string; entryMode: string; entrantIds: string[]; agreedWith?: readonly string[] }) =>
    // A game handed over with nobody agreed is a skins game: it follows the people who agreed a game under its name.
    seesPot({ ...pot, agreedWith: pot.agreedWith ?? agreedUnderTheName(sideGames, pot, confirmedIds).people, teeSheetJson: sheetOf.get(pot.stageId) ?? "", fieldIds: confirmedIds, mine });
  const gameLens: GameLens | undefined = lens && { held: lens.held, shown: shows };
  const heldPots = new Set<string>();
  const netSkinsWait = new Map<string, GameNotWorkedOut>();
  // While the standings wait, what the games did for him is his and what they did for anybody else is not.
  const his = (playerId: string) => !lens?.held || playerId === me?.id;
  // A round with a Nassau is final only when its last bet is — see
  // `nassauIsDecided`. Read the way `gameNets` reads it.
  const nassauStages = nassauStagesIn(sideGames);
  /**
   * The rounds with money that only the cards can settle: skins, or a pot that
   * pays when the round is final. Only there is a card still owed a reason to
   * hold a round whose matches are over. A four-ball playing for "the match"
   * alone is settled by the match, and its money must not wait for a partner's
   * card that changes nothing.
   */
  const cardPotStages = new Set([
    // The club's or a group's: `gameNets` pays them all into the round's row, so any one of them waiting holds it.
    ...skinsPots.filter((p) => p.buyInCents > 0).map((p) => p.stageId),
    ...sideGames.filter((g) => g.buyInCents > 0 && paysWhen(g.kind) === "when-the-round-is-final").map((g) => g.stageId),
  ]);

  const rounds: RoundMoneyRow[] = [];
  const outingTotals = new Map<string, number>();
  const fieldIds = (state?.confirmed ?? []).map((p) => p.id);
  // Everyone with a row, so a stake already taken from somebody who has since
  // withdrawn still counts as theirs. `state.players` is the whole roster;
  // `state.confirmed` is only who is still playing.
  const stakeholderIds = (state?.players ?? []).map((p) => p.id);
  let stakeGames = 0;
  let stakeCents = 0;
  const contestStateOf = await contestStatesFor(eventId);
  const countedIn = await playedOnceRoundIsOver(eventId, stages.map((s) => ({ stageId: s.id })));

  for (const stage of stages) {
    const holeCount = holesPlayed(stage.holes);
    const field = state ? await roundFieldFor(state, eventId, stage.id, cards) : null;
    /**
     * The SAME reader the derived pots use, because this used to be a second
     * copy of it and the two had drifted. See `roundMoneyFinality`.
     */
    const finality = roundMoneyFinality({
      stageId: stage.id,
      holeCount,
      cards,
      cardsSigned: signsCards(state?.event.shape),
      matches,
      eventCompleted: state?.event.status === "completed",
      playingIds: new Set(fieldIds),
      nassau: nassauStages.has(stage.id),
      // The round's whole field, not just the cards that exist — see the field.
      expectedCards: field?.size ?? null,
      stillToStart: !!field && cardPotStages.has(stage.id) && anyNotStarted(field, stage.id, cards, { from: 0, to: holeCount }),
      roundClosed: stage.closedAt != null,
    });

    // A finished round pays every pot. A round still in play pays only the bets
    // on its matches — a finished Nassau nine and a match that is over cannot
    // change — so `gameNets` is asked for that slice alone (see
    // `settledBets`); the pool pots stay out of the numbers until the round is
    // final. This is the only settled money that surfaces before a round
    // finishes, and it goes on the round's own line rather than into the outing
    // total.
    const gn = await gameNets(eventId, stage.id, gameLens);
    for (const id of gn.heldPots) heldPots.add(id);
    for (const p of gn.notWorkedOut) netSkinsWait.set(`${p.why.why} ${p.why.course}`, p.why);
    const { holesReturned, matchesTotal, matchesOver, ninesWaiting, cardsToReturn, waitsForTheClose } = finality;
    // Nor is the round's card final over a pot held for a dispute, or a match whose play-off is still to come.
    const final = finality.final && !gn.heldForDispute && !gn.awaitsPlayOff;
    const nets = final ? asOne(gn.nets) : [];
    const settled = (["match", "nassau", "pots"] as const)
      .map((game) => ({ game, cents: !final && me ? asOne(gn.settledBets[game]).find((n) => n.playerId === me.id)?.netCents ?? 0 : 0 }))
      .filter((s) => s.cents !== 0);
    const settledSoFarCents = settled.reduce((sum, s) => sum + s.cents, 0);

    // The other side of that rule: a round with no result yet is exactly the
    // round a player wants their exposure for. Stakes only — see `stakeFor`,
    // which reads membership and never touches a card. A Nassau is not in the
    // stake, nor is a match bet once the match is over, so the settled figure
    // above cannot be counted twice here.
    if (!final && me) {
      const s = stakeFor(book, stage.id, me.id, fieldIds, stage.teeSheet ?? "", stakeholderIds, contestStateOf, gn, countedIn(stage.id));
      stakeGames += s.games;
      stakeCents += s.cents;
    }
    // On a round that is over, a pot that waits, for the standings or for its card's stroke index, is still his stake.
    const stillIn = new Set([...gn.heldPots, ...gn.notWorkedOut.map((p) => p.potId)]);
    if (final && me && stillIn.size > 0) {
      const s = stakeFor(book, stage.id, me.id, fieldIds, stage.teeSheet ?? "", stakeholderIds, contestStateOf, gn, countedIn(stage.id), stillIn);
      stakeGames += s.games;
      stakeCents += s.cents;
    }

    for (const n of nets) outingTotals.set(n.playerId, (outingTotals.get(n.playerId) ?? 0) + n.netCents);

    rounds.push({
      stageId: stage.id,
      label: roundLabel(stages, stage.id),
      final,
      potWaits: final && gn.waiting,
      provisional: final && stage.closedAt == null && state?.event.status !== "completed",
      holesReturned,
      holeCount,
      matchesTotal,
      matchesOver,
      ninesWaiting,
      awaitsPlayOff: gn.awaitsPlayOff,
      // While the standings are kept from players, only a match's own players are told that it is level. One that waits holds
      // everybody's round, so the others are told that much: no name, and not that it is level.
      playOffLines: [
        ...new Set(
          gn.playOffLines.flatMap((l) => {
            if (!lens?.held || l.playerIds.some((id) => id === me?.id)) return [l.words];
            return l.waits ? [aMatchWaitsWords(roundLabel(stages, stage.id))] : [];
          }),
        ),
      ],
      cardsToReturn,
      waitsForTheClose,
      sharedBall: sharedBallRound(stage.format),
      settledSoFarCents,
      settledSoFarFrom: settled.map((s) => s.game),
      inDispute:
        !final &&
        (cards.some((c) => c.stageId === stage.id && !!c.disputed) ||
          matches.some((m) => m.stageId === stage.id && heldFromBoard(m.scoreStatus))),
      yourCents: me ? nets.find((n) => n.playerId === me.id)?.netCents ?? 0 : 0,
      standing: nets
        .filter((n) => n.netCents !== 0 && his(n.playerId))
        .map((n) => ({ playerId: n.playerId, name: nameOf.get(n.playerId) ?? "Unknown", netCents: n.netCents }))
        .sort((a, b) => b.netCents - a.netCents),
    });
  }

  // A contest for the whole tournament is on no round, so it was on the settle-up and in no total here (H1 8).
  if (contests.some((c) => c.stageId === "")) {
    const gn = await gameNets(eventId, "", gameLens);
    for (const n of asOne(gn.nets)) outingTotals.set(n.playerId, (outingTotals.get(n.playerId) ?? 0) + n.netCents);
    if (me) {
      const s = stakeFor(book, "", me.id, fieldIds, "", stakeholderIds, contestStateOf, gn, undefined);
      stakeGames += s.games;
      stakeCents += s.cents;
    }
  }

  return {
    playerId: me?.id ?? "",
    rounds,
    yourTotalCents: me ? outingTotals.get(me.id) ?? 0 : 0,
    outingStanding: [...outingTotals.entries()]
      .filter(([playerId, cents]) => cents !== 0 && his(playerId))
      .map(([playerId, netCents]) => ({ playerId, name: nameOf.get(playerId) ?? "Unknown", netCents }))
      .sort((a, b) => b.netCents - a.netCents),
    anyFinal: rounds.some((r) => r.final && r.standing.length > 0),
    heldPots: heldPots.size,
    netSkinsWait: [...netSkinsWait.values()],
    // For a player, whether there is one he is shown: another group's game is not his to be told of.
    anyGame: lens
      ? contests.length > 0 ||
        sideGames.some((g) => shows({ stageId: g.stageId, groupKey: g.groupKey, entryMode: g.entryMode, entrantIds: g.entrants.map((e) => e.playerId), agreedWith: g.agreedWith })) ||
        skinsPots.some((p) => shows({ stageId: p.stageId, groupKey: p.groupKey, entryMode: "opt-in", entrantIds: p.entrants.map((e) => e.playerId) }))
      : skinsPots.length + sideGames.length + contests.length > 0,
    stake: { games: stakeGames, cents: stakeCents },
  };
}

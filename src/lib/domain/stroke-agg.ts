/**
 * Adding up a stroke-play card.
 *
 * This arithmetic used to live inside loadEventState, which totals every card
 * in the event. That is right for a medal played over two days and wrong for a
 * league, where the question is always "what happened THIS week" — and the
 * obvious fix, writing the sum a second time for the weekly view, is how two
 * screens end up disagreeing about a player's net score.
 *
 * So it lives here, taking whichever cards it is given. The event totals pass
 * all of them; the weekly view passes one round's worth. One implementation,
 * so there is nothing to drift.
 *
 * Handicap resolution stays with the caller: which tee a player used and
 * whether a round is nine holes or eighteen are facts about the event, not
 * about addition.
 */
import { blankHolePoints, pickedUpPoints } from "./stroke";
import type { PickUpMark } from "./pick-up-mark";

export interface StrokeCard {
  playerId: string;
  stageId: string;
  /** Per hole; null where nothing has been entered yet. */
  strokes: (number | null)[];
  /** What the scorer said of each hole (`storedPickUpMarks`). Absent: nothing said (a match side's card carries none). */
  marks?: readonly PickUpMark[];
  /**
   * No more holes are coming for this card.
   *
   * Absent (the ordinary stroke-play case) means the round is still open, so a
   * gap is a hole not yet played rather than a hole never played. Match cards
   * set it — a match won 5&4 leaves four holes that will never be returned.
   * See `stoppedShort`.
   */
  finished?: boolean;
}

export interface StrokeAgg {
  gross: number;
  /** Holes actually played, so a partial round still ranks honestly. */
  thru: number;
  /** Par for the holes played — not for the whole course. */
  parThru: number;
  /**
   * Holes the cards counted here cover — the length of each round's card,
   * summed over the cards seen. `thru` against this is "14 of 18".
   *
   * Counted per CARD rather than per round, because a Round Robin stage holds
   * the whole round robin: three matches inside one round is three cards and
   * three eighteens owed.
   */
  holesOwed: number;
  /**
   * Holes this player has played IN EACH ROUND.
   *
   * `thru` is the total and cannot answer the question a multi-round board has
   * to ask: is this player's shortfall a round still in flight, or a round they
   * did not turn up for? Those are the same number and opposite facts — see
   * `chargedHoles` in `tournament.ts`, which is the one reader of this.
   *
   * A plain count rather than a read of `holesByStage`, deliberately: that map
   * is EMPTIED when a round holds two cards for one player (the round-robin
   * sentinel) so the countback refuses to separate on it, and a shortfall
   * inferred from an emptied entry would read as an absence.
   */
  holesPlayedByStage: Map<string, number>;
  /**
   * A card stopped short: FINISHED, with holes that were never played.
   *
   * The 5&4 case, and the one thing that decides whether this player is ranked
   * on a stroke board. Rule 3.2b — a conceded hole has no score, and nothing
   * may invent one for it. Neither "rank on holes played" (14 against somebody
   * else's 18 look comparable and are not) nor net double bogey (right for a
   * handicap record, wrong on a results board) is available here, so the honest
   * answer is to show the card and leave the player unranked.
   *
   * False while a round is merely in progress, which is what keeps an ordinary
   * live leaderboard — "thru 12, −1" — ranking exactly as it always has.
   */
  stoppedShort: boolean;
  strokesReceived: number;
  points: number;
  /**
   * Per-hole scores, kept per round, for the countback.
   *
   * Keyed by stage rather than concatenated, because a countback reads the
   * LAST ROUND'S card — "the last nine" means the closing nine of the round
   * just played, not the tail of a two-day total. Concatenating would also
   * make the answer depend on the order the cards happened to be queried in,
   * which is the defect this whole feature exists to remove.
   *
   * Both bases are carried because the countback must run on whichever one the
   * competition was played on: a net comp separated on gross hands the prize
   * to exactly the low handicapper a countback exists to stop.
   *
   * EMPTIED where a player holds more than one card for the same round — see
   * `aggregateStroke`. A countback reads a card; it cannot read two at once.
   */
  holesByStage: Map<string, { gross: (number | null)[]; net: (number | null)[]; points: (number | null)[] }>;
}

/** Par and stroke index for one round, as that round is actually played. */
export interface RoundCard {
  pars: number[];
  /** Stroke index per hole; 1 is hardest. */
  holeDifficulty: number[];
}

export interface StrokeAggOptions {
  /**
   * The course THIS card's round was played on.
   *
   * Was a single pars/holeDifficulty pair for every card in the event, which
   * is right for a medal at one club and wrong for anything else: a two-course
   * tournament scored round two against round one's par and stroke index, so
   * every net score, every to-par figure and every Stableford point on the
   * second course was computed from the wrong card. `Stage.courseId` existed
   * and `courseForRound` had zero production callers.
   */
  courseFor: (stageId: string) => RoundCard;
  /** Playing handicap for this player on this round, allowance already applied. */
  handicapFor: (playerId: string, stageId: string) => number;
  holeStrokesReceived: (handicap: number, si: number, allocationHoles: number) => number;
  /**
   * The Stableford table, chosen per ROUND.
   *
   * `stageId` is the fourth argument because Modified Stableford is a
   * different table rather than a different reading of the same one, and
   * points accumulate across rounds — so the choice cannot be made once for
   * the whole board. A three-argument function still satisfies this type,
   * which is how the callers that only ever score standard Stableford stay
   * exactly as they were.
   */
  stablefordPointsForHole: (
    strokes: number,
    par: number,
    holeStrokes: number,
    stageId: string,
  ) => number;
  allocationHoles: (holes: number) => number;
  /**
   * HOLES NOT HOLED OUT, per ROUND: the Stableford table it is scored on (null: no points) and whether it is CLOSED.
   * A hole marked picked up is worth `pickedUpPoints` whatever its figure, and on a Modified round that is over a
   * blank on a card with any score is -3 (`blankHolePoints`, Golf Pro, 8 Dec 2026), in the total and the countback.
   * A card that is `finished` is over whatever this says. Absent: every figure is a score and a blank adds nothing.
   */
  unholed?: (stageId: string) => { table: "standard" | "modified" | null; closed: boolean };
}

export const emptyAgg = (): StrokeAgg => ({
  gross: 0,
  thru: 0,
  parThru: 0,
  holesOwed: 0,
  holesPlayedByStage: new Map(),
  stoppedShort: false,
  strokesReceived: 0,
  points: 0,
  holesByStage: new Map(),
});

/**
 * Total the given cards per player.
 *
 * Strokes are allocated per hole actually played rather than by docking a full
 * handicap off a partial gross, so a net score is meaningful through nine as
 * well as through eighteen — which matters most in exactly the case this was
 * extracted for, a league night that gets rained off.
 */
/**
 * One card, keyed by whose it is and which round it belongs to.
 *
 * The separator here was a literal NUL byte, put there by a `perl -0pi` edit
 * and invisible ever since. Two costs. Every tool that sniffs for binary
 * content — grep among them — treated this scoring engine as a binary file and
 * skipped it, so searches of the codebase silently missed it. And the key was
 * one well-meant "strip the control characters" cleanup away from becoming
 * `playerIdstageId`, where two different (player, round) pairs can produce the
 * same string and a round quietly stops being counted twice.
 *
 * The same edit did this to match-cards.ts, where it was caught and fixed. A
 * named separator that cannot appear in a cuid, written down on purpose.
 */
const cardKey = (playerId: string, stageId: string) => `${playerId}|${stageId}`;

export function aggregateStroke(cards: StrokeCard[], opts: StrokeAggOptions): Map<string, StrokeAgg> {
  const out = new Map<string, StrokeAgg>();
  /**
   * How many cards each player has returned for each round.
   *
   * One, for every card that comes out of `Scorecard` — the table is unique on
   * `(stageId, playerId)`. Match cards broke that assumption: a Round Robin
   * stage holds the whole round robin, so a flight of four gives each player
   * three matches, three cards, and one stage. The totals add up correctly (par
   * and strokes received both accumulate per hole played), but the countback
   * cannot: `holesByStage.set` would silently keep whichever card was queried
   * last and separate a tie on it.
   */
  const cardsPerStage = new Map<string, number>();

  for (const card of cards) {
    // Per card, not once for the run: two rounds of the same tournament can be
    // at different clubs, and the allocation is a fact about the card in front
    // of the player.
    const { pars, holeDifficulty } = opts.courseFor(card.stageId);
    const alloc = opts.allocationHoles(holeDifficulty.length);
    const handicap = opts.handicapFor(card.playerId, card.stageId);
    const a = out.get(card.playerId) ?? emptyAgg();

    // This round's card, hole by hole, for the countback. Sized to the round
    // rather than to what was returned, so an unplayed hole stays null and the
    // countback can tell "did not finish" from "finished well".
    const perHole = {
      gross: Array.from({ length: card.strokes.length }, () => null) as (number | null)[],
      net: Array.from({ length: card.strokes.length }, () => null) as (number | null)[],
      /**
       * And POINTS, because a Stableford countback runs on points.
       *
       * Computed on this line already and thrown away, so the countback for a
       * points competition had to borrow the net-strokes card. The two do not
       * agree: points are capped — nothing worse than a net double bogey scores
       * anything — so a player who blobs two holes has the same points as one
       * who bogeyed them and a very different net total. Separating a Stableford
       * tie on net strokes answers a question the competition did not ask.
       */
      points: Array.from({ length: card.strokes.length }, () => null) as (number | null)[],
    };

    const round = opts.unholed?.(card.stageId) ?? { table: null, closed: false };
    let returned = 0;
    card.strokes.forEach((s, i) => {
      if (!holeReturned(s)) return;
      returned += 1;
      a.gross += s;
      a.thru += 1;
      a.parThru += pars[i] ?? 0;
      const holeStrokes = opts.holeStrokesReceived(handicap, holeDifficulty[i] ?? 18, alloc);
      a.strokesReceived += holeStrokes;
      const holePoints =
        round.table && card.marks?.[i] === true
          ? pickedUpPoints(round.table)
          : opts.stablefordPointsForHole(s, pars[i] ?? 0, holeStrokes, card.stageId);
      a.points += holePoints;
      perHole.gross[i] = s;
      perHole.net[i] = s - holeStrokes;
      perHole.points[i] = holePoints;
    });

    // A blank on a card no more holes are coming for (`blankHolePoints`). Not a hole played: `thru` stays.
    const blank = blankHolePoints(round.table, round.closed || card.finished === true, returned > 0);
    for (let i = 0; blank !== null && i < pars.length; i += 1) {
      if (holeReturned(card.strokes[i])) continue;
      a.points += blank;
      perHole.points[i] = blank;
    }

    // The round's own card decides how many holes are owed, not the length of
    // whatever array was stored — a nine-hole round played off an eighteen-hole
    // course is nine.
    a.holesOwed += pars.length;
    // Per ROUND, and accumulated because a round robin files three cards
    // against one stage.
    a.holesPlayedByStage.set(card.stageId, (a.holesPlayedByStage.get(card.stageId) ?? 0) + returned);
    // A finished card with gaps is the 5&4 case: those holes were conceded and
    // will never be played. See StrokeAgg.stoppedShort.
    if (card.finished && returned < pars.length) a.stoppedShort = true;

    const key = cardKey(card.playerId, card.stageId);
    const seen = (cardsPerStage.get(key) ?? 0) + 1;
    cardsPerStage.set(key, seen);
    // The first card for a round is that round's countback card. A second one
    // means the question has no single answer, so the entry is emptied rather
    // than overwritten — `countbackCompare` reads an empty card as "cannot
    // separate", which is the treatment it already gives an incomplete one.
    a.holesByStage.set(card.stageId, seen === 1 ? perHole : { gross: [], net: [], points: [] });

    out.set(card.playerId, a);
  }

  return out;
}

/** Net is gross less the strokes received, rounded once at the end. */
export const netOf = (a: StrokeAgg): number => a.gross - Math.round(a.strokesReceived);

/**
 * Whether this player takes a POSITION on a stroke/to-par board.
 *
 * The one reader of that rule, so a board, a cut and a qualification list can
 * never disagree about who is on the sheet — which they already have once, over
 * who advances.
 *
 * Three states, and the middle one is the reason this is not simply "is the
 * card complete":
 *
 *   - complete card                → ranked.
 *   - incomplete, still in play    → ranked, provisionally. An ordinary live
 *                                    leaderboard reads "thru 12, −1" and always
 *                                    has; nothing here changes it.
 *   - finished but incomplete      → SHOWN, not ranked. The 5&4 card.
 *
 * Note what this does NOT decide: whether the match is settled, whether the
 * round is complete, or whether its pots pay out. Those are a different
 * question with a different answer for the same match — `matchSettled` — and
 * merging the two is the defect `docs/scoring-input-model.md` was written to
 * prevent.
 */
export const isRanked = (a: StrokeAgg): boolean => a.thru > 0 && !a.stoppedShort;

/**
 * THE HOLES A POINTS BOARD MEASURES A PLAYER OVER.
 *
 * A settled round counts in full whether or not the player turned up for it;
 * the round still in flight counts only the holes they have played. Those are
 * the two facts `thru` cannot tell apart, and `levelPoints` — the term
 * `scoreOnBasis` subtracts on a Stableford board — is built from this.
 *
 * With every round settled the answer is the same for everybody, so the board
 * collapses to the plain points total: a league ranked the way every club
 * ranks one, and the way the tournament's own week view already did. With a
 * round in flight it still normalises, so a player thru 9 does not lead on a
 * smaller total. See the note at the call site in `tournament.ts` for the
 * league this was measured on.
 *
 * `holes` is the round's own hole count, nine or eighteen — the caller resolves
 * it, because a round played over a nine is nine whatever course it borrowed.
 */
export function chargedHoles(
  a: Pick<StrokeAgg, "holesPlayedByStage">,
  rounds: { id: string; holes: number }[],
  activeRoundId: string | null,
): number {
  return rounds.reduce(
    (n, r) => n + (r.id === activeRoundId ? (a.holesPlayedByStage.get(r.id) ?? 0) : r.holes),
    0,
  );
}

/**
 * THE FIRST CLOSED ROUND THAT LEAVES A PLAYER WITH NO TOTAL, or null (B152-b: the decision moved here from the standings'
 * closure in `services/tournament.ts`, so the matrix can hold it and nothing else can decide it again).
 *
 * On a STROKE board a player who has not completed a closed round has not completed the competition (Rule 3.3a: the winner
 * completes ALL rounds in the fewest strokes), so he holds no total and no place: no card for it, or a card short of the
 * holes it owes (`holesOwed`, `holesToComplete`). That is every no-return — a late entrant placed for the remaining rounds,
 * a player ill on day one — and never a disqualification. His played rounds still place him in each round's own result.
 *
 * STABLEFORD, ONE COMPETITION ONLY (B152-c, the Golf Pro's Q1 ruling of 29 Nov 2026, amended by the QA ruling of 30 Nov):
 * Rule 21.1 makes Stableford a form of stroke play whose winner completes ALL rounds with the most points, so where the
 * Committee has said the rounds are ONE competition (`everyRoundCounts`, the stored `Event.standingsOver`), a player with
 * NO CARD AT ALL for a closed round holds no total and no place, as in stroke play. A round never started is not a round
 * of zero points: zero belongs to a HOLE that was played and not holed out. A SHORT card stays ranked (each hole without a
 * score is a hole of zero points, Rule 21.1), so the line is "no hole with a score", not "fewer holes than the round owes".
 *
 * A SEASON, OR AN EVENT NEVER ASKED, keeps its table: weeks not played are "not played", the player stays in it and Played
 * tells the story (`chargedHoles`). This reads NOTHING about the event but that answer: never the kind word (`playKind` is
 * copy only, `play-kind.ts`), the league table or the weekly sign-up. A STROKE board is unranked by this for a short card
 * or no card whatever the setting (it always was; strokes cannot be summed over a missed week).
 *
 * REQUIRED options, no default basis: a caller that forgets says which board it is.
 */
export function noReturnRound(
  a: Pick<StrokeAgg, "holesPlayedByStage">,
  closedRounds: readonly { id: string; holesOwed: number }[],
  opts: { stableford: boolean; everyRoundCounts: boolean },
): string | null {
  if (opts.stableford && !opts.everyRoundCounts) return null;
  return closedRounds.find((r) => !returnedRound(a.holesPlayedByStage.get(r.id) ?? 0, r.holesOwed, opts))?.id ?? null;
}

/**
 * DID THE HOLES ON A PLAYER'S CARD RETURN THIS CLOSED ROUND? The one per-round test, asked by `noReturnRound` (the board's
 * sink) and by the words on Entries (`closedRoundsNotReturned`, B161 F-h), so Entries can never tell a stroke player with a
 * short card that he "has a total as usual" while the board holds him no place.
 *
 * `holesReturned` is the holes with a score on his card for the round (`holeReturned`, the count `holesPlayedByStage` keeps);
 * `holesOwed` is the round's own answer (`holesToComplete`).
 *
 *   - STROKE PLAY: every hole the round owes. A short card is no return (Rule 3.3a: the score is the total of every hole;
 *     Rule 3.3c: hole out at each), and no card is none.
 *   - STABLEFORD: any hole with a score. A short card is a return: a hole without a score is a hole of zero points
 *     (Rule 21.1). No card at all is not a round of zero points.
 *
 * Whether NOT returning a round costs the total is `noReturnRound`'s further question (`everyRoundCounts`), not this one's.
 */
export function returnedRound(holesReturned: number, holesOwed: number, opts: { stableford: boolean }): boolean {
  return opts.stableford ? holesReturned > 0 : holesReturned >= holesOwed;
}

/** Whether one hole of a card holds a score: what `aggregateStroke` counts into `holesPlayedByStage`. */
export function holeReturned(stroke: unknown): stroke is number {
  return typeof stroke === "number" && stroke > 0;
}

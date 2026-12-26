/**
 * The side bets the CARDS can settle by themselves.
 *
 * Skins already works this way, and this is the rest of the family: low gross,
 * low net, a birdie pot, an eagle pot, and a Nassau. Nobody types a winner —
 * the scores name one, which is the whole difference between these and a
 * closest-to-the-pin (domain/contests.ts), where no scorecard has ever
 * recorded who was nearest the flag.
 *
 * Pure. Integer cents. Every pot pays out EXACTLY what was put in, split by
 * the one largest-remainder rule in domain/money.ts, so a tie never loses or
 * invents a penny.
 *
 * One convention runs through all of them, taken from the skins pot because a
 * club already understands it there: IF NOBODY WINS, EVERYBODY GETS THEIR
 * STAKE BACK. Inventing a winner would be worse, and keeping the money would
 * be worse still — the app is not a house.
 */

import { potCents, splitExactly } from "./money";
import { cardGrossTotal } from "./card-gross";
import { nassauStillOpen, nassauWithEndings } from "./nassau";
import type { LegsEnding, MatchEnding } from "./match-ending";
import { matchIsOver, resolveMatch } from "./match";
import type { HoleResult } from "./types";
import type { ResultOnly } from "./result-only";

export const DERIVED_KINDS = ["low-gross", "low-net", "birdies", "eagles", "twos"] as const;
export type DerivedKind = (typeof DERIVED_KINDS)[number];

export const DERIVED_LABEL: Record<DerivedKind, string> = {
  "low-gross": "Low gross",
  "low-net": "Low net",
  birdies: "Birdie pot",
  eagles: "Eagle pot",
  twos: "Twos pot",
};

export const DERIVED_HELP: Record<DerivedKind, string> = {
  "low-gross": "Lowest gross score in the pot takes it. A tie splits it. A card with a hole picked up cannot win.",
  "low-net": "Lowest net score, after handicap strokes. A tie splits it. A card with a hole picked up cannot win.",
  birdies: "The pot divides by every birdie made, so two birdies is two shares.",
  eagles: "The same, for eagles. Rarely won, and worth having when it is.",
  twos: "A share for every 2 made on any hole, so two twos is two shares.",
};

export function isDerivedKind(v: string): v is DerivedKind {
  return (DERIVED_KINDS as readonly string[]).includes(v);
}

/**
 * A POT THE STANDINGS SETTLE: low gross and low net over the field are first place by another name. While the organizer keeps
 * the standings from players, what it paid waits with them (`PlayerLens`). A group's own low gross is a game between its
 * members, not the board.
 */
export function ranksTheBoard(game: { kind: string; groupKey: string }): boolean {
  return (game.kind === "low-gross" || game.kind === "low-net") && !game.groupKey.trim();
}

export interface Net {
  playerId: string;
  netCents: number;
}

/** One player's card in a pot, already priced by the caller. */
export interface PotCard {
  playerId: string;
  /** Per hole; null where nothing has been entered. */
  strokes: (number | null)[];
  /**
   * Hole by hole, picked up (`saidPickedUp`). REQUIRED: a card with one has no gross or net total, so it cannot win on
   * one (`cardGrossTotal`, golf ruling 6).
   */
  pickedUp: readonly boolean[];
  /** Handicap strokes received over the holes played, for the net games. */
  strokesReceived: number;
}

export interface DerivedPot {
  kind: DerivedKind;
  /** Stake per entrant, integer cents. */
  buyInCents: number;
  entrantIds: string[];
  cards: PotCard[];
  /** Par per hole, needed by the birdie and eagle pots. */
  pars: number[];
}

/**
 * How many holes this card beat par by `under` or more.
 *
 * Gross birdies, deliberately. A net birdie pot exists at some clubs but means
 * something different, and quietly paying one for the other would be the app
 * settling a bet nobody made. Counted per hole rather than off a total, since
 * a birdie is a hole and not an average.
 */
export function countUnder(card: PotCard, pars: number[], under: number): number {
  let n = 0;
  card.strokes.forEach((s, i) => {
    const par = pars[i];
    if (typeof s !== "number" || s <= 0 || typeof par !== "number") return;
    if (par - s >= under) n += 1;
  });
  return n;
}

/**
 * How many holes this card scored a gross 2 on — the club "twos" sweep
 * (2026-10-08).
 *
 * A two is a score of 2 on ANY hole: almost always a birdie on a par 3, and an
 * eagle on a short par 4 counts exactly the same, which is how the sweep is
 * run. Gross, as birdies are and for the same reason. It was a prize LINE with
 * one winner, under a detail saying "A share for every 2 made" — a promise a
 * single-winner line cannot keep — so it is a pot settled by the cards now,
 * one share per two, the standard way.
 */
export function countTwos(card: Pick<PotCard, "strokes">): number {
  return card.strokes.filter((s) => s === 2).length;
}

/**
 * Who has the lowest score, over the holes they actually returned.
 *
 * A CARD THAT IS NOT FINISHED CANNOT WIN. Comparing a nine-hole total against
 * an eighteen-hole one would hand the pot to whoever walked in early, which is
 * the opposite of what the bet is for. So only cards with the most holes
 * played are eligible — in practice, the players who finished.
 *
 * NOR CAN ONE WITH A HOLE PICKED UP (golf ruling 6, 12 Dec 2026): in Stableford it is written down as net double bogey, a
 * figure and not a score played, and 70 with one in it took the pot from 71 holed out. Its stake stays in.
 */
export function lowScoreWinners(pot: DerivedPot): string[] {
  const entrants = new Set(pot.entrantIds);
  const scored = pot.cards
    .filter((c) => entrants.has(c.playerId))
    .flatMap((c) => {
      const gross = cardGrossTotal({ strokes: c.strokes, pickedUp: c.pickedUp, holes: c.strokes.length });
      if (!gross) return [];
      const score = pot.kind === "low-net" ? gross.total - Math.round(c.strokesReceived) : gross.total;
      return [{ playerId: c.playerId, score, played: gross.holed }];
    });

  if (scored.length === 0) return [];

  const most = Math.max(...scored.map((c) => c.played));
  const eligible = scored.filter((c) => c.played === most);
  const best = Math.min(...eligible.map((c) => c.score));
  return eligible.filter((c) => c.score === best).map((c) => c.playerId).sort();
}

/**
 * What one derived pot does to the money.
 *
 * Every entrant is down their stake; the pot goes back out. Low gross and low
 * net split between whoever tied; a birdie or eagle pot divides by the number
 * MADE, so two birdies is two shares of it — the same rule the skins pot uses
 * for skins won, and the reason a big day pays properly rather than capping at
 * one prize.
 */
export function derivedNets(pot: DerivedPot): Net[] {
  const stake = Math.max(0, Math.round(pot.buyInCents));
  const entrants = [...new Set(pot.entrantIds.filter(Boolean))];
  if (stake === 0 || entrants.length === 0) return [];

  const totals = new Map<string, number>();
  for (const id of entrants) totals.set(id, -stake);
  const inThePot = potCents(stake, entrants.length);

  const pay = (ids: string[], weights: number[]) => {
    const shares = splitExactly(inThePot, weights);
    ids.forEach((id, i) => totals.set(id, (totals.get(id) ?? 0) + shares[i]));
  };

  if (pot.kind === "birdies" || pot.kind === "eagles" || pot.kind === "twos") {
    const under = pot.kind === "eagles" ? 2 : 1;
    const counts = entrants.map((id) => {
      const card = pot.cards.find((c) => c.playerId === id);
      if (!card) return 0;
      return pot.kind === "twos" ? countTwos(card) : countUnder(card, pot.pars, under);
    });
    const made = counts.reduce((a, n) => a + n, 0);
    // Nobody made one: everybody gets their stake back rather than the app
    // choosing a winner or keeping the money.
    if (made === 0) pay(entrants, entrants.map(() => 1));
    else pay(entrants, counts);
  } else {
    const winners = lowScoreWinners(pot);
    if (winners.length === 0) pay(entrants, entrants.map(() => 1));
    else pay(winners, winners.map(() => 1));
  }

  return [...totals.entries()]
    .map(([playerId, netCents]) => ({ playerId, netCents }))
    .filter((n) => n.netCents !== 0)
    .sort((a, b) => b.netCents - a.netCents || a.playerId.localeCompare(b.playerId));
}

/* ── Nassau ────────────────────────────────────────────────────────────────
 *
 * Three bets on one card — front, back and the overall eighteen — each worth
 * the same. Unlike every pot above, a Nassau is between TWO SIDES rather
 * than into a pool, so it pays across the match instead of out of a pot.
 */

export interface NassauBet {
  matchId: string;
  /**
   * Everyone on each side: one id for singles, two for a four-ball or a
   * foursomes. This was a pair of player ids, and the settle-up dropped every
   * match that had none — which is every pairs match, since those hold their
   * sides as teams. A Nassau on a four-ball took the stake and never paid.
   */
  sideA: string[];
  sideB: string[];
  holes: HoleResult[];
  /** Where the group went off, so the holes left to play are counted from there (`matchStartsIn`): REQUIRED. */
  startHole: number;
  /**
   * The match came in as a Final result (`readResultOnly`), with whatever nines
   * its caller gave. Null or absent: `holes` is a card. Its overall pays at
   * once; a nine nobody gave waits, unpaid, and never pays off the card a
   * margin was written out as (QS2).
   */
  resultOnly?: ResultOnly | null;
  /** How the match ended (`legsEndingOf`), but for a play-off, which moves no leg: REQUIRED. */
  ending: LegsEnding;
  /** What each PLAYER has on EACH segment, integer cents. A "$5 Nassau" is 500 here. */
  stakeCents: number;
}

/**
 * One decided bet between two sides, as what each player is up or down.
 *
 * PER PLAYER, NOT PER SIDE. In a four-ball each of the four has the stake on
 * it, so each winner takes one from their opposite number — the side does not
 * win one stake between two. It sums to zero either way.
 *
 * Uneven sides are paid at the SMALLER side's rate. Two against one is not a
 * thing a fourball agrees to, but a side can end up short — somebody
 * withdraws, a fourball plays as a threesome — and the bet still has to sum to
 * zero. Paying every winner a full stake out of fewer losers would invent
 * money, so what each player is down is capped by what the other side put in.
 *
 * So what changes hands is one stake for each player on the SMALLER side
 * (`potCents(stake, smaller)`), and each side shares that same total: the
 * smaller side a full stake each, the larger side the total split by the
 * app's one cent rule (`splitExactly`, largest remainder). When the larger
 * side's share is not whole cents, the odd cents go to its players in PLAYER
 * ID ORDER — the lowest id first — whether that side won (they take the extra
 * cent) or lost (they pay it, the magnitude split and then negated, as a
 * refund is in domain/expenses). Two against one at $10.01, the pair winning:
 * +501, +500, -1001. Rounding each share down on its own lost that cent.
 *
 * The match bet and each segment of a Nassau are both exactly this, which is
 * why it is one function: a Nassau is three match bets on one card.
 */
function sidesPay(a: string[], b: string[], winner: "A" | "B", stake: number): Net[] {
  const changesHands = potCents(stake, Math.min(a.length, b.length));
  const shared = (side: string[], sign: 1 | -1): Net[] => {
    const ids = [...side].sort((x, y) => x.localeCompare(y));
    const parts = splitExactly(changesHands, ids.map(() => 1));
    // `|| 0`: a loser whose share is nothing is 0, not -0.
    return ids.map((playerId, i) => ({ playerId, netCents: sign * parts[i] || 0 }));
  };
  const winners = winner === "A" ? a : b;
  const losers = winner === "A" ? b : a;
  return [...shared(winners, 1), ...shared(losers, -1)];
}

/**
 * What a Nassau owes, once its segments are decided.
 *
 * ONLY COMPLETED SEGMENTS PAY. A front nine that is three holes old has a
 * leader and no result, and paying a lead would be settling a bet still being
 * played — the same reason an undecided contest pays nobody. A halved segment
 * pays nobody either, which is what a halved match means.
 *
 * A CONCESSION loses the match and every segment not yet decided, and a nine walked in on a closed round is halved
 * (`nassauWithEndings`).
 *
 * Nine-hole rounds produce one segment, not three: slicing nine holes into
 * "front" and "overall" would charge the same bet twice under two names.
 */
export function nassauNets(bet: NassauBet): Net[] {
  const stake = Math.max(0, Math.round(bet.stakeCents));
  const a = bet.sideA.filter(Boolean);
  const b = bet.sideB.filter(Boolean);
  if (stake === 0 || a.length === 0 || b.length === 0) return [];

  // A nine that WAITS has no result, so it pays nobody here, and nothing else
  // in the ledger waits on it.
  const outcome = nassauWithEndings(bet.holes, bet.startHole, bet.resultOnly ?? null, bet.ending);
  const totals = new Map<string, number>();
  for (const segment of outcome.segments) {
    const result = segment.result;
    if (!result || !result.complete) continue;
    if (result.winner !== "A" && result.winner !== "B") continue;
    for (const n of sidesPay(a, b, result.winner, stake)) {
      totals.set(n.playerId, (totals.get(n.playerId) ?? 0) + n.netCents);
    }
  }

  return [...totals.entries()]
    .map(([playerId, netCents]) => ({ playerId, netCents }))
    .filter((n) => n.netCents !== 0)
    .sort((x, y) => y.netCents - x.netCents || x.playerId.localeCompare(y.playerId));
}

/** A staked Nassau in the round can still pay something else (`nassauStillOpen`). */
export function nassauWaits(bets: NassauBet[], ended: Parameters<typeof nassauStillOpen>[1]): boolean {
  return bets.some(
    (bet) =>
      bet.stakeCents > 0 &&
      nassauStillOpen(nassauWithEndings(bet.holes, bet.startHole, bet.resultOnly ?? null, bet.ending), ended),
  );
}

/** Every Nassau in a round, as one ledger. */
export function nassauLedger(bets: NassauBet[]): Net[] {
  const totals = new Map<string, number>();
  for (const bet of bets) {
    for (const n of nassauNets(bet)) {
      totals.set(n.playerId, (totals.get(n.playerId) ?? 0) + n.netCents);
    }
  }
  return [...totals.entries()]
    .map(([playerId, netCents]) => ({ playerId, netCents }))
    .filter((n) => n.netCents !== 0)
    .sort((a, b) => b.netCents - a.netCents || a.playerId.localeCompare(b.playerId));
}

/* ── The match itself ──────────────────────────────────────────────────────
 *
 * The commonest bet in golf and the one the app had nowhere to put: "we're
 * playing for a tenner". Everything else here is a POT — everybody pays in and
 * the cards decide who takes it out. This is not: it is one wager between two
 * sides, settled by the match result and nothing else.
 *
 * It is what people actually agree on the first tee, and offering only the
 * Nassau meant a foursome playing for a single stake had to describe it as
 * three bets and divide by three.
 *
 * NOT THE NASSAU'S EIGHTEEN ON ITS OWN (Golf Pro, 25 Dec 2026). This is on the
 * MATCH, and extra holes are the same match carried on (Rule 3.2a(4)), so a
 * play-off, played or conceded, decides it. The Nassau's eighteen is holes 1 to
 * 18 and has no 19th: level there, it is halved whoever wins the play-off.
 */

export interface MatchBet {
  matchId: string;
  /** Everyone on each side. One id for singles, two for a four-ball. */
  sideA: string[];
  sideB: string[];
  holes: HoleResult[];
  /** Where the group went off (`matchStartsIn`): REQUIRED, as in `NassauBet`. */
  startHole: number;
  /** How the match ended, its play-off included (`matchEndingOf`): REQUIRED. */
  ending: MatchEnding;
  /** What each PLAYER has on it, integer cents. A "$10 match" is 1000 here. */
  stakeCents: number;
}

/**
 * What a match bet owes, once the match is over.
 *
 * PER PLAYER, NOT PER SIDE, and that is the whole of the arithmetic. In a
 * four-ball each of the four has a tenner on it, so each winner takes one from
 * their opposite number — the side does not win one stake between two. It
 * sums to zero either way, which is the only thing that makes a settle-up
 * honest, and it is what the players themselves would count out at the bar.
 *
 * ONLY A FINISHED MATCH PAYS. `resolveMatch` owns what finished means,
 * including a closeout — 3&2 is over with two holes unplayed — so a lead is
 * never mistaken for a result. The same rule the Nassau's segments follow, and
 * the same reason: paying a lead is settling a bet still being played.
 *
 * A CONCEDED MATCH IS A FINISHED ONE (Rule 3.2b(1)): the other side won it, and is paid, whatever the card says. One already won
 * on its card cannot be conceded (`concessionRefusal`), so a card the side that conceded has won was won by scores sent AFTER it
 * (Golf's ruling, 24 Dec 2026); and one that is level was conceded in a play-off, or levelled by scores sent after it. Either way
 * the game is paid to the winner every board names. So is a match a pair did not turn up for.
 *
 * A MATCH LEVEL ON ITS CARD goes to whoever won the play-off, and waits while one is still to come. A countback is not golf played
 * and pays nobody.
 *
 * A HALVED MATCH PAYS NOBODY. Everyone keeps their own stake, which is what a
 * halved match means and why this returns nothing rather than zeroes.
 */
export function matchBetNets(bet: MatchBet): Net[] {
  const stake = Math.max(0, Math.round(bet.stakeCents));
  const a = bet.sideA.filter(Boolean);
  const b = bet.sideB.filter(Boolean);
  if (stake === 0 || a.length === 0 || b.length === 0) return [];

  const winner = matchBetWinner(bet);
  if (winner === null || winner === "H") return [];

  // Uneven sides are paid at the smaller side's rate — see `sidesPay`.
  return sidesPay(a, b, winner, stake)
    .filter((n) => n.netCents !== 0)
    .sort((x, y) => y.netCents - x.netCents || x.playerId.localeCompare(y.playerId));
}

type MatchOfABet = Pick<MatchBet, "holes" | "startHole" | "ending">;

const onTheCard = ({ holes, startHole }: MatchOfABet) => (matchIsOver(holes, startHole) ? resolveMatch(holes, startHole).winner : null);

/** Who won the match a bet rides on, or null while it is still being played, its play-off included. */
export function matchBetWinner(bet: MatchOfABet): "A" | "B" | "H" | null {
  const { concededBy, playOff, cardStands } = bet.ending;
  const winner = onTheCard(bet);
  if (concededBy !== null && !(cardStands && winner !== null)) return concededBy === "A" ? "B" : "A";
  if (winner !== "H") return winner;
  if (playOff === "A" || playOff === "B") return playOff;
  return playOff === "to-come" ? null : "H";
}

/** Level on its card, with a play-off still to come: its amount can still change, on a closed round too (R4, 25 Dec 2026). */
export const waitsForThePlayOff = (bet: MatchOfABet): boolean =>
  bet.ending.concededBy === null && bet.ending.playOff === "to-come" && onTheCard(bet) === "H";

/**
 * WHAT A ROUND'S MONEY SAYS OF A MATCH LEVEL ON ITS CARD (Golf Pro's words, R4): that the side game on it waits for the play-off, or,
 * once the tournament is completed without one, that it pays nobody. "" for every other match.
 */
export function playOffMoneyWords(bet: MatchOfABet, names: { a: string; b: string }): string {
  const { concededBy, playOff } = bet.ending;
  if (concededBy !== null || onTheCard(bet) !== "H") return "";
  const match = `${names.a} v ${names.b}`;
  if (playOff === "to-come") return `${match} is level after ${bet.holes.length}. The side game on the match waits for the play-off.`;
  return playOff === "not-recorded" ? `${match} finished level and no play-off was recorded, so the side game on the match pays nobody.` : "";
}

/**
 * The same, for a player outside the match while the organizer keeps the standings from players: the match that waits holds this
 * player's round too, so they are told which round and why. Not that it is level: a final is a round of one match, and the draw names it.
 */
export const aMatchWaitsWords = (round: string): string => `${round}: the side game on a match waits for its result.`;

/** Every match bet in a round, as one ledger. */
export function matchBetLedger(bets: MatchBet[]): Net[] {
  const totals = new Map<string, number>();
  for (const bet of bets) {
    for (const n of matchBetNets(bet)) {
      totals.set(n.playerId, (totals.get(n.playerId) ?? 0) + n.netCents);
    }
  }
  return [...totals.entries()]
    .map(([playerId, netCents]) => ({ playerId, netCents }))
    .filter((n) => n.netCents !== 0)
    .sort((a, b) => b.netCents - a.netCents || a.playerId.localeCompare(b.playerId));
}

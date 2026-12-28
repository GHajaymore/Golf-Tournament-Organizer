import { cardsNotFinal } from "./cut-ready";
import { holesToComplete } from "./completed-round";
import { holesWithAScore } from "./rounds-returned";
import { returnedRound } from "./stroke-agg";
import { isStablefordRound } from "./week-basis";

/**
 * WHICH CARDS A CLOSE CLOSES OVER (the January score release, 28 Dec 2026; Golf rulings of 28 Dec 2026, sheet h, no. 1
 * to 6, and sheet i, part A). One answer, asked by closing a round (`roundCloseFactsFor`) and by Make results final
 * (`withLiveFacts`), so the two can never name different people for the same cards.
 *
 *   short      A card with a hole in and NOT every hole the round owes. In stroke play every hole must be holed out
 *              (Rule 3.3c) and the score is the total of them all (Rule 3.3a), so once the round is closed that card is
 *              no score and its player has no place: said before the press, whatever the card's status. An APPROVED
 *              card can be short: approving says "this is the card he returned", not "it is complete" (ruling 1).
 *              Asked of the board's own per-round test (`returnedRound` of `holesToComplete`), never a count of its
 *              own, so the question names exactly the players the board will hold no place for. By that test alone a
 *              Stableford card is never short (a hole not holed out is 0 points, Rule 21.1), nor is a card in a round
 *              of pairs, sides or matches (one hole is "played it").
 *   unsigned   A card with a hole in that is not final yet (`cardsNotFinal`, the cut's own split): not signed by its
 *              player or, where the committee accepts cards, not yet approved (Rule 3.3b). Less anybody in `short`:
 *              a player is named ONCE, for the hole, never again as unsigned (ruling 2).
 *
 * A DISPUTED card is in neither: both doors refuse it before anything is asked. A card of somebody not in `field` (a
 * withdrawn player's) is nobody's result and is in neither. A card with every hole blank is nobody's card yet.
 * Names come A to Z as shown (`byNameShown`, ruling 5), never in the order the cards were made.
 *
 * Every argument is REQUIRED, so a caller cannot forget one:
 *   `signs`       cards are signed at all (`reviewsScores(shape)`); a casual round gives two empty lists.
 *   `cutFollows`  this close makes the FIRST cut out of this round, so the cut's own sentence (`shortCardsAsk`) names a
 *                 short card. Then `short` is [], and he is still left out of `unsigned`: named once in the whole
 *                 question. It is NOT "the next round has a cut": a cut made again says nothing of him, so there this
 *                 is false and the list names him.
 *
 * Pure. A card that cannot be read holds no hole, as `holesWithAScore` reads it.
 */
export function cardsAtTheClose(a: {
  /** The round's field, as `cardsReturned` is handed it: the confirmed players. */
  field: ReadonlyArray<{ id: string; name: string }>;
  /** The round's own cards, as stored. */
  cards: ReadonlyArray<{ playerId: string; status: string; strokes: string }>;
  round: { type: string; format: string; holes: number | null; scoringBasis: string };
  staffApproves: boolean;
  signs: boolean;
  cutFollows: boolean;
}): { short: string[]; unsigned: string[] } {
  if (!a.signs) return { short: [], unsigned: [] };
  const names = new Map(a.field.map((p) => [p.id, p.name]));
  const cards = a.cards.filter((c) => names.has(c.playerId));
  const split = cardsNotFinal(cards, a.staffApproves);
  const disputed = new Set(split.disputed.map((c) => c.playerId));

  // Holes with a score, by player, counted the way the board counts them (summed, as `closedRoundsNotReturned` sums).
  const holes = new Map<string, number>();
  for (const c of cards) holes.set(c.playerId, (holes.get(c.playerId) ?? 0) + holesWithAScore(c.strokes));
  const owed = holesToComplete(a.round);
  const stableford = isStablefordRound(a.round.scoringBasis, a.round.format);
  const short = new Set<string>();
  for (const [playerId, held] of holes) {
    if (held > 0 && !disputed.has(playerId) && !returnedRound(held, owed, { stableford })) short.add(playerId);
  }

  const unsigned = new Set(split.pending.map((c) => c.playerId).filter((id) => !short.has(id)));
  const shown = (ids: ReadonlySet<string>) => [...ids].map((id) => names.get(id) ?? "A player").sort(byNameShown);
  return { short: a.cutFollows ? [] : shown(short), unsigned: shown(unsigned) };
}

/**
 * NAMES IN THE ORDER A PERSON LOOKS FOR THEM: A to Z as the name is shown (ruling 5 of sheet h, 28 Dec 2026: "she looks
 * for a name in a pile; nobody knows the order cards were made"). One comparer for the close's names, the list of cards
 * returned (`cardsReturned`) and the Check cards list (`reviewCards`), in a FIXED locale so the server, a phone and a
 * test agree whatever language the machine speaks; case and accents do not split two spellings of one name apart.
 */
export function byNameShown(a: string, b: string): number {
  return a.localeCompare(b, "en", { sensitivity: "base" }) || a.localeCompare(b, "en");
}

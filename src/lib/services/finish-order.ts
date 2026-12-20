import "server-only";
import { bracketFinishOrderAll, bracketFinishOrderCombined, knockoutPlacesRuleFor, knockoutProgress } from "../domain/bracket";
import { bracketDraws } from "../domain/my-tie";
import { hasKnockoutStage } from "../stage-types";
import { thirdPlaceCard } from "../domain/knockout-ties";
import { boardRulesFor } from "../domain/board-rules";
import { decidedBy, matchPlaces, publishedOnCards, resultView, type loadEventState } from "./tournament";
import type { FinishingPosition } from "../domain/honours";

type EventState = NonNullable<Awaited<ReturnType<typeof loadEventState>>>;

/**
 * Who won the play-off for third, if one was played and settled.
 *
 * `round: 0` is the marker `createThirdPlaceMatch` uses and nothing else does —
 * a bracket's own rounds are 1-based. The match is stored outside the draw
 * because it is fed by losers rather than winners, which is exactly why the
 * bracket could not report its result on its own.
 *
 * Null for a match that exists but is not finished. A play-off half played is
 * not a placing, and the two semi-finalists genuinely share third until it is
 * settled — the same rule the bracket applies to an unfinished final.
 */
function thirdPlaceWinner(state: EventState): string | null {
  // ONE reader of the play-off: `thirdPlaceCard` is what the console reads too,
  // so the honours board and the season table cannot disagree with the screen.
  // It names a winner only for a DECIDED play-off (`storedMatchIsOver`: a
  // concession counts, an empty or unreadable card does not); a halved one, a
  // forfeit by nobody in the match and one not finished all have no winner, and
  // the two semi-finalists keep sharing third.
  // No strokes are handed over: they say a match has begun, never who won it, and only a decided one is read here.
  const card = thirdPlaceCard(state.matches, () => "", !!state.brackets.draws, []);
  if (!card || card.state !== "decided") return null;
  return card.winnerId || null;
}

/**
 * Whether the places are read off CARDS or off the match points: the table the event's result is on (`resultView`), and never
 * `Event.format`, which says what the event was set up as and not what its last rounds were. One completed before the line
 * keeps the answer its champion was published on (`publishedOnCards`).
 */
export const decidedOnCards = (state: EventState): boolean => publishedOnCards(state) ?? resultView(state).boardIsStroke;

/**
 * The order a finished tournament ended in. One answer, for everybody who asks.
 *
 * There were two readers of this question and they disagreed. The honours board
 * built its own list; the season table built another; and neither could see a
 * knockout at all, because both read the points standings and a knockout has no
 * points. `computeStandings` with no matches gives every player zero and falls
 * back to seed, which is handicap order — so the board proposed the lowest
 * handicap in the field as champion of a competition they may have lost in the
 * first round, and the season table scored everybody in handicap order behind
 * them.
 *
 * The two readers also drifted on a smaller thing: the season table filtered out
 * players who returned nothing and the honours board did not, so a match-play
 * event could propose a champion who never took the tee.
 *
 * Three sources, in the order they answer:
 *
 *   1. A KNOCKOUT is decided by its draw — the one place the result was already
 *      written down and the one place nobody looked. While its Final is still to
 *      play NOBODY has a place (12 Dec 2026): it fell through to the round before
 *      it, so a medal's winner, beaten in the quarter-finals, was champion until
 *      the Final was in. Only a tournament COMPLETED with no tie ever played (the
 *      knockout abandoned) is decided on the rounds before it, as Complete says.
 *      A disqualified player holds no place (Rule 1.3c), and nobody moves up into
 *      the one he had: that, and the title, are the Committee's to give.
 *      `knockoutPlacesRuleFor` keeps a result published before that day.
 *   2. STROKE play ranks on the stroke standings, where `ranked` already means
 *      "holds a position" and a card that stopped short does not. On the event's own
 *      result (`resultView`), never the board round's: a scramble or a medal that stands
 *      alone decides its own day and not the event (ruling 1, 13 Dec 2026).
 *   3. Everything else ranks on the chained round-robin standings, for the
 *      players who hold a place in them, numbered 1..N without a gap where an
 *      absentee was — while KEEPING any tie that `rankPlayers` found, for the
 *      reason below. Who holds one, and which, is `matchPlaces`, the board's.
 *
 * A single match for first place after 2 or 3 is read into that table (`titleMatch`): its winner first, the player he beat
 * second, and the two of them level where it was halved.
 */
export function finishingPositions(state: EventState): FinishingPosition[] {
  // BOTH draws: in split mode (the default) the bottom flight is drawn into the
  // consolation bracket and must be placed below the top flight, or half the
  // field scores zero season points. Plate mode is unchanged — its consolation
  // players are already placed in the winners order and are filtered out. See
  // bracketFinishOrderCombined.
  // SEVERAL FLIGHTS: every one, the Championship flight first and each flight
  // below everybody the flights above it placed. No play-off for third is read:
  // a knockout in flights is a pure knockout, and its beaten semi-finalists share
  // third in their own flight.
  const fromBracket = state.brackets.draws
    ? bracketFinishOrderAll(state.brackets.draws.map((d) => d.view))
    : bracketFinishOrderCombined(state.brackets.winners, state.brackets.consolation, thirdPlaceWinner(state));
  if (hasKnockoutStage(state.stages) && knockoutPlacesRuleFor(state.event) === "from-the-draw") {
    const abandoned = state.event.status === "completed" && knockoutProgress(...bracketDraws(state.brackets).map((d) => d.view)).decided === 0;
    if (!abandoned) {
      const ruledOut = new Set(state.players.filter((p) => p.status === "disqualified").map((p) => p.id));
      return fromBracket.filter((p) => !ruledOut.has(p.playerId));
    }
  }
  if (fromBracket.length > 0) return fromBracket;

  // The rounds make no total, or the final has still to be won, so nobody has a place in the event (`decidedBy`).
  if (decidedBy(state) === "nothing") return [];
  if (decidedOnCards(state)) {
    const result = resultView(state);
    // No round of the total has a card yet: the table is the played rounds' own, and holds no place in the event.
    if (result.tableIs === "so-far") return [];
    return result.strokeStandings
      .filter((s) => s.ranked)
      .map((s) => ({ playerId: s.player.id, name: s.player.name, rank: s.rank }));
  }

  /**
   * Closing the absentee's gap is the whole job here; inventing a winner is not.
   *
   * This mapped `rank: i + 1`, which does both. `rankPlayers` gives two players
   * the SAME rank when the points are level and every configured tiebreaker
   * returns zero — deliberately, and it refuses to consult the seed fallback to
   * separate them because "using it here is exactly what hid the tie". Renumbering
   * the list positionally consulted the sort order instead, which for a level
   * field IS that seed fallback, one step removed.
   *
   * A genuinely halved flight therefore produced a champion: `suggestChampion`
   * looks for `leaders.length > 1` to refuse one, and that branch was unreachable
   * for every non-stroke event because two shared 1s always arrived here as a 1
   * and a 2. It went onto the honours board and into the season table as a
   * permanent record — the exact failure the shared rank was written to prevent.
   *
   * Same shape as `rankPlayers`' own rank pass, so the two cannot drift: a player
   * level with the one above keeps their rank, anyone else takes their position.
   * Absentees are filtered first, so the numbering still closes over them.
   */
  // One completed before the line keeps the season it was published in: only those with a match in the last round.
  const published = boardRulesFor(state.event) === "as-published";
  const { overall } = resultView(state);
  const places = matchPlaces(state, published ? overall.filter((rp) => rp.stats.played > 0) : overall);
  return overall.flatMap((rp) => (places.has(rp.player.id) ? [{ playerId: rp.player.id, name: rp.player.name, rank: places.get(rp.player.id)! }] : []));
}

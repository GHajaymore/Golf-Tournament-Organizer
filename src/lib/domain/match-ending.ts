import { lostByAbsence } from "./concession-stands";
import { matchIsOver, resolveMatch, sideThatConceded } from "./match";
import { holesIn } from "./match-started-from";
import { levelMatchPlaysOn, parseMatchTiebreakers } from "./match-tiebreak";
import { MATCH_ENDINGS_FROM, SIDE_GAME_RULES_FROM, completedBefore, type CompletedOn } from "./rule-dates";
import { skinsRoundClosed } from "./skins";

/**
 * HOW A MATCH ENDED, WHERE IT DID NOT SIMPLY FINISH ON ITS CARD (the Golf Pro's rulings, 25 Dec 2026). The one place an ending is
 * worked out: the settle-up, the Nassau board and the final report all ask it, so one match cannot be won in one of them and halved
 * in another. `a-match-ending-is-worked-out-once.test.ts` refuses a second.
 *
 *   conceded       the match has a winner whenever a concession stands, a level card included (Rule 3.2b): the side game on the
 *                  match follows it. What it does to the legs of a Nassau is `nassauWithEndings`.
 *   did not turn up  the pair lost before a hole was played (Rule 5.3a), so no hole on the card is read, however late one came.
 *   a play-off     extra holes are the same match carried on (Rule 3.2a(4)), so the match goes to whoever won them. A Nassau's
 *                  eighteen is holes 1 to 18 and has no 19th, so it is never told of one: hence two shapes, not one.
 *
 * Every field is REQUIRED, and the app exports no plain ending to start from, so a reader written later cannot leave one out.
 */

/** What a Nassau is told: everything but a play-off, which moves none of its legs. */
export interface LegsEnding {
  /** The side that conceded, withdrew, or did not turn up (`sideThatConceded`), or null. */
  concededBy: "A" | "B" | null;
  /** That side lost by not being there: no hole is read. */
  absent: boolean;
  /** A match level after its last hole goes to extra holes in this round (`levelMatchPlaysOn`). */
  levelPlaysOn: boolean;
  /** The committee has closed the round, or completed the tournament: no more holes are coming. */
  roundClosed: boolean;
}

/**
 * How a play-off stands: the side that won one; `to-come`, where the round goes to extra holes and the tournament is not completed;
 * `not-recorded`, completed without one; or null, where nobody plays off. Asked only of a match level on its card.
 */
export type PlayOff = "A" | "B" | "to-come" | "not-recorded" | null;

/** What the side game on the match is told. */
export interface MatchEnding extends LegsEnding {
  playOff: PlayOff;
}

/** What one round's play-offs came to (`playOffsOf`, services/tournament.ts). */
export interface PlayOffsOfRound {
  /** Who lost one the committee recorded, by player. */
  beatenIds: readonly string[];
  /** The level matches, by id, whose own steps settle them before a play-off is reached. */
  countedBack: ReadonlySet<string>;
}

/** A match as it is stored, with the hole it is read from beside it. Its concession and absence are REQUIRED: a row read without them would be silent. */
type MatchRow = Parameters<typeof sideThatConceded>[0] & { holes: string; startHole: number; forfeitedBy: string | null; absentSide: string | null };
type RoundAsked = { type: string; closedAt: Date | null };
type EventAsked = CompletedOn & { matchTiebreakers: string };

/** Every hole played and nobody ahead. A card nobody has started is not level. */
const levelOnItsCard = (holes: ReturnType<typeof holesIn>, startHole: number): boolean =>
  matchIsOver(holes, startHole) && resolveMatch(holes, startHole).winner === "H";

/**
 * The ending as a Nassau is told it. A round or an event that is not there has no ending to give.
 *
 * A TOURNAMENT COMPLETED BEFORE THE RULE BEGAN KEEPS ITS FIGURES, and this is the only place that asks: before 12 December a
 * concession decided nothing; before `MATCH_ENDINGS_FROM` one on a level card did not, and an absent pair's holes were read. With no
 * concession told of a card that is complete and level, every leg is decided on it, which is exactly what was paid.
 */
export function legsEndingOf(row: MatchRow, round: RoundAsked | null, event: EventAsked | null): LegsEnding {
  if (!round || !event) return { concededBy: null, absent: false, levelPlaysOn: false, roundClosed: false };
  const corrected = !completedBefore(event, SIDE_GAME_RULES_FROM);
  const ruled = !completedBefore(event, MATCH_ENDINGS_FROM);
  const gone = corrected && (ruled || !levelOnItsCard(holesIn(row.holes), row.startHole)) ? sideThatConceded(row) : null;
  return {
    concededBy: gone,
    absent: ruled && gone !== null && lostByAbsence(row),
    levelPlaysOn: levelMatchPlaysOn(round.type, parseMatchTiebreakers(event.matchTiebreakers)),
    roundClosed: corrected && skinsRoundClosed(round, event),
  };
}

/** The ending as the side game on the match is told it: the play-off too. */
export function matchEndingOf(row: MatchRow & { id: string }, round: RoundAsked, event: EventAsked, playOffs: PlayOffsOfRound): MatchEnding {
  const legs = legsEndingOf(row, round, event);
  return { ...legs, playOff: completedBefore(event, MATCH_ENDINGS_FROM) ? null : howItWasPlayedOff(row, legs, event, playOffs) };
}

function howItWasPlayedOff(row: MatchRow & { id: string }, legs: LegsEnding, event: EventAsked, { beatenIds, countedBack }: PlayOffsOfRound): PlayOff {
  if (row.playerBId && beatenIds.includes(row.playerBId)) return "A";
  if (row.playerAId && beatenIds.includes(row.playerAId)) return "B";
  if (!legs.levelPlaysOn || countedBack.has(row.id)) return null;
  return event.status === "completed" ? "not-recorded" : "to-come";
}

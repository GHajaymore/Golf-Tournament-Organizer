/**
 * THE WORDS THE BOARD'S BRACKET SAYS AROUND THE DRAW (R11; the Golf Pro's ruling B150-GP and B150-D3b, 29 Nov). NO DIRECTIVE: pure, so
 * `BracketView` draws them and a unit test reads them, and a staff instruction can never reach a player by a second copy of a sentence.
 *
 * A player reads only the golf: who plays whom, that it is still to be played, who won. Where a result is entered or where set-up
 * went is staff's to know, and is said only to staff.
 */

import { drawnByLot } from "./draw-seeding";
import type { BracketMode } from "./bracket";

/**
 * THE LINE UNDER THE HEADING OF A KNOCKOUT IN FLIGHTS (ruling G3-words, 5 Dec 2026): how the flights were ORDERED, asked of the
 * criterion that divided them. It was asked of "no draw shows seed numbers", which is also true of a flight divided by handicap
 * before the qualifying round has a result, so that flight read "drawn by lot" when its order, and its byes, were its handicaps.
 * A blind draw is a draw by lot; ordering by handicap with the byes to the lowest is a seeded draw.
 *
 *   "random" (Evenly, at random)                    drawn by lot          the one draw by lot (`drawnByLot`)
 *   "handicap", "flights" (by your flights)         seeded on handicap    each flight sorted by handicap (`planFlights`)
 *   "qualifying"                                    seeded on qualifying
 *
 * "" outside flights, where the line is not a flight's.
 */
export function flightHeadingWords(mode: BracketMode, criterion: string | null): string {
  if (mode !== "flights") return "";
  if (drawnByLot(mode, criterion)) return "Each flight is its own knockout, drawn by lot.";
  if (criterion === "qualifying") return "Each flight is its own knockout, seeded on qualifying.";
  return "Each flight is its own knockout, seeded on handicap.";
}

/** Said over a draw made from a qualifying round that is still being played: the names and pairings change with the next card. */
export const PROVISIONAL_WORDS = "Provisional: qualifying is still being played, and this draw changes with every score.";

/**
 * Two or more level for the last qualifying place: the draw cannot say who is through, and the board names neither as through.
 * `groups` is one list of names per place at the line (per flight, or the one overall line).
 */
export function levelAtTheLineWords(groups: readonly (readonly string[])[]): string[] {
  return groups
    .filter((g) => g.length > 1)
    .map(
      (g) =>
        `${g.join(", ")} are level for the last qualifying place. Neither is through until the tie is settled, by a play-off or the club's countback, and the draw below may change.`,
    );
}

/** The players level at the line, from rows in finishing order: nobody unless the row at the line and the one after it share a place. */
export function levelAtTheLine(rows: ReadonlyArray<{ name: string; rank: number | null | undefined }>, places: number): string[] {
  if (places <= 0 || rows.length <= places) return [];
  const last = rows[places - 1];
  const next = rows[places];
  // A rank of 0 is "no place" (nobody handed in a card): two of them are not level, they are both unplaced.
  if (last.rank == null || last.rank <= 0 || last.rank !== next.rank) return [];
  return rows.filter((r) => r.rank === last.rank).map((r) => r.name);
}

/**
 * HOW A FLIGHT'S PLAYERS STAND, AND WHO GETS ITS BYES, for the staff note under a straight knockout in flights. Seeded flights
 * (by handicap, by the club's flights, by qualifying) give their byes to the top seeds. Flights divided "Evenly, at random" are
 * a draw by LOT: the order is the lot's and so are the byes (the golf professional, 2026-10-23,
 * `an-unseeded-draw-gives-byes-by-lot.test.ts`), so the note never says "seeded" or "top seeds" under the heading "drawn by lot"
 * (B150, gate of #1275).
 */
export function flightOrderWords(byLot: boolean): string {
  return byLot
    ? "Inside a flight the order is the lot's, so where a flight does not fill a draw of 4, 8, 16, 32, 64 or 128 the byes fall by lot too."
    : "Inside a flight the players are seeded in order, and where a flight does not fill a draw of 4, 8, 16, 32, 64 or 128 its top seeds get byes.";
}

/**
 * THE RULES-CORRECT SENTENCE FOR STAFF (R11 gate, 30 Nov): the play-off for third is a match, and a match that is level after the
 * last hole is not halved, it goes on a hole at a time until one player wins (Rules of Golf, match play: a tied match is extended).
 * So the result staff enter is a winner, never "halved". Staff only: a player reads the golf, not the procedure, and the unit test
 * pins that this sentence never reaches a player. This is the one place it is written.
 */
export const THIRD_PLACE_LEVEL_WORDS =
  "If the play-off is level after the last hole, it goes on, a hole at a time, until one player wins. Enter that player as the winner.";

export interface ThirdPlaceFacts {
  /** The two beaten semi-finalists, once both semi-finals have a winner. */
  pairing: { a: string; b: string } | null;
  /** The play-off is made as a match. */
  made: boolean;
  /** Its state, winner and margin (" 3&2", or ""), when it is made (`thirdPlaceCard`). */
  card: { state: "to-play" | "under-way" | "decided"; winnerName: string; loserName: string; margin: string } | null;
}

/**
 * The play-off for third, in words. `lines[0]` is the pairing (or who plays off), the rest say where it stands. Staff's lines name the
 * screen to make it on (`makeOn`, the one `/bracket` works out) and the one to enter it on; a player's never do.
 */
export function thirdPlaceWords(f: ThirdPlaceFacts, who: { isStaff: boolean; makeOn: string }): { pairing: string; lines: string[] } {
  const pairing = f.pairing ? `${f.pairing.a} v ${f.pairing.b}` : "The two beaten semi-finalists";
  if (f.card?.state === "decided" && f.card.winnerName) {
    // "[Winner] beat [Loser] [margin]" (the Golf Pro, B150-D3b): the margin carries its own leading space, as a decided tie's does.
    return { pairing: `${f.card.winnerName} beat ${f.card.loserName}${f.card.margin}`, lines: [`Third: ${f.card.winnerName}.`] };
  }
  if (!f.pairing) return { pairing, lines: ["They play off for third once both semi-finals have a winner."] };
  if (!who.isStaff) return { pairing, lines: [f.card?.state === "under-way" ? "Play-off for third, under way." : "Play-off for third, to be played."] };
  if (f.made) return { pairing, lines: ["The play-off is made. Its result goes in on Score entry.", THIRD_PLACE_LEVEL_WORDS] };
  return { pairing, lines: [`Make the play-off on ${who.makeOn}, then enter its result on Score entry.`, THIRD_PLACE_LEVEL_WORDS] };
}

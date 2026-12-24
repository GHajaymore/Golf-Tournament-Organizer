/**
 * THE WORDS THE BOARD'S BRACKET SAYS AROUND THE DRAW (R11; the Golf Pro's ruling B150-GP and B150-D3b, 29 Nov). NO DIRECTIVE: pure, so
 * `BracketView` draws them and a unit test reads them, and a staff instruction can never reach a player by a second copy of a sentence.
 *
 * A player reads only the golf: who plays whom, that it is still to be played, who won. Where a result is entered or where set-up
 * went is staff's to know, and is said only to staff.
 */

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
        // "Neither" is of two; three or more level are "none of them" (the Golf Professional, G1, 22 Dec 2026).
        `${g.join(", ")} are level for the last qualifying place. ${g.length === 2 ? "Neither is" : "None of them is"} through until the tie is settled, by a play-off or the club's countback, and the draw below may change.`,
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

type Placed = { player: { id: string }; rank: number | null };

/**
 * WHO IS LEVEL AT EACH OF THE KNOCKOUT'S LINES, by player id, a list per line: the one overall line, or each flight's. Read off the
 * qualifying order in the unit it was played in. Whether the draw can still move, and whether anything decides it, is the caller's.
 */
export function levelAtEachLine(q: {
  event: { qualifyMode: string; qualifyOverall: number; qualifyPerGroup: number };
  groups: ReadonlyArray<{ id: string }>;
  qualifiesOnCards: boolean;
  qualifyingStandings: ReadonlyArray<{ player: { id: string; groupId: string | null }; rank: number | null }>;
  qualifyingOverall: readonly Placed[];
  qualifyingGroups: ReadonlyArray<{ group: { id: string }; ranked: readonly Placed[] }>;
}): string[][] {
  const named = (s: Placed) => ({ name: s.player.id, rank: s.rank });
  if (q.event.qualifyMode === "overall") {
    return [levelAtTheLine(q.qualifiesOnCards ? q.qualifyingStandings.map(named) : q.qualifyingOverall.map(named), q.event.qualifyOverall)];
  }
  return q.groups.map((g) => {
    const rows = q.qualifiesOnCards
      ? q.qualifyingStandings.filter((s) => s.player.groupId === g.id).map(named)
      : (q.qualifyingGroups.find((gs) => gs.group.id === g.id)?.ranked ?? []).map(named);
    return levelAtTheLine(rows, q.event.qualifyPerGroup);
  });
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
  /** Its state and winner, when it is made (`thirdPlaceCard`). */
  card: { state: "to-play" | "under-way" | "decided"; winnerName: string; loserName: string } | null;
}

/**
 * The play-off for third, in words. `lines[0]` is the pairing (or who plays off), the rest say where it stands. Staff's lines name the
 * screen to make it on (`makeOn`, the one `/bracket` works out) and the one to enter it on; a player's never do.
 */
export function thirdPlaceWords(f: ThirdPlaceFacts, who: { isStaff: boolean; makeOn: string }): { pairing: string; lines: string[] } {
  const pairing = f.pairing ? `${f.pairing.a} v ${f.pairing.b}` : "The two beaten semi-finalists";
  if (f.card?.state === "decided" && f.card.winnerName) {
    return { pairing: `${f.card.winnerName} beat ${f.card.loserName}`, lines: [`Third: ${f.card.winnerName}.`] };
  }
  if (!f.pairing) return { pairing, lines: ["They play off for third once both semi-finals have a winner."] };
  if (!who.isStaff) return { pairing, lines: [f.card?.state === "under-way" ? "Play-off for third, under way." : "Play-off for third, to be played."] };
  if (f.made) return { pairing, lines: ["The play-off is made. Its result goes in on Score entry.", THIRD_PLACE_LEVEL_WORDS] };
  return { pairing, lines: [`Make the play-off on ${who.makeOn}, then enter its result on Score entry.`, THIRD_PLACE_LEVEL_WORDS] };
}

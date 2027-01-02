import { byNameShown } from "./by-name-shown";
import { holesWithAScore } from "./rounds-returned";

/**
 * THE CARDS RETURNED AND THE CARDS NOT (B08), for one individual stroke round, said once.
 *
 * NO DIRECTIVE: the Score entry page (server) asks it, and a test works it from the Rules (3.3b: a card is returned
 * when the marker and the player have signed it; before that it is only written down).
 *
 * A card is RETURNED when it is signed (`certified`) or accepted (`approved`): the same line the secretary's home
 * counts ("Round 1 · 4 of 6 cards in"), so this list and that count cannot disagree. Everybody else in the round's
 * field is NOT returned, and the reason is told in the words a person at a table reads, for a field that is part
 * paper and part phone: a card the secretary is typing from paper and a card a player is keeping on a phone are both
 * "being written" until signed, so neither is claimed to be late.
 *
 *   none       no stroke on any card for them yet
 *   writing    holes are in (from paper or a phone) and nobody has signed
 *   disputed   somebody has said it is wrong; it waits on a ruling
 *
 * A player marked out for the week with NO hole in is not owed a card and is in neither list. Marked out WITH holes in,
 * he played after all and closing counts his holes: he is listed and counted like anybody who played, or the count
 * would say every card is in while the close's question names him (ruling 6(a) of sheet h, 28 Dec 2026; the secretary's
 * home already counts him). After a cut the field handed in is whoever holds a card, so a player the cut left out with
 * no card is never here (sheet i, part A, no. 1).
 *
 * Each list is A to Z as the name is shown (`byNameShown`, ruling 5): she looks for a name in a pile, and nobody knows
 * the order the field was entered in. Holes are counted by the one count (`holesWithAScore`).
 */

export type CardState = "returned" | "none" | "writing" | "disputed";

export interface CardLine {
  id: string;
  name: string;
  state: CardState;
  /** Holes with a stroke on this card. */
  holes: number;
}

export interface CardsReturned {
  returned: CardLine[];
  notReturned: CardLine[];
}

/**
 * IS A CARD WITH THIS STATUS RETURNED (Rule 3.3b; Golf Pro, walk A, 6 Dec 2026, WA-2b): signed by the marker and the
 * player (`certified`) or accepted by the committee (`approved`). An `entered` card is only written down and can still
 * change; a `disputed` one waits on a ruling. The one reading of a stored status, for this list and for the money
 * (`roundStrokes`, which hands it to `cardHoldsTheMoney`).
 */
export function isReturnedStatus(status: string | null | undefined): boolean {
  return status === "certified" || status === "approved";
}

export function cardsReturned(
  field: ReadonlyArray<{ id: string; name: string }>,
  cards: ReadonlyArray<{ playerId: string; status: string; strokes: string }>,
  markedOut: ReadonlySet<string>,
): CardsReturned {
  const byPlayer = new Map(cards.map((c) => [c.playerId, c]));
  const returned: CardLine[] = [];
  const notReturned: CardLine[] = [];
  for (const p of [...field].sort((a, b) => byNameShown(a.name, b.name))) {
    const c = byPlayer.get(p.id);
    const holes = c ? holesWithAScore(c.strokes) : 0;
    // Marked out and no hole in: not owed a card. With a hole in, he played after all.
    if (markedOut.has(p.id) && holes === 0) continue;
    if (c && holes > 0 && isReturnedStatus(c.status)) {
      returned.push({ id: p.id, name: p.name, state: "returned", holes });
    } else if (c && holes > 0) {
      notReturned.push({ id: p.id, name: p.name, state: c.status === "disputed" ? "disputed" : "writing", holes });
    } else {
      notReturned.push({ id: p.id, name: p.name, state: "none", holes: 0 });
    }
  }
  return { returned, notReturned };
}

/**
 * THE SAME TWO LISTS FOR A ROUND PLAYED IN SIDES (Golf's ruling 8, 1 Jan 2027): one side, one card (Rule 23.2b), and it is back when the
 * loader says it is in (`sidesOwed`, the count Home makes), never by its holes; the page that holds the sides adds their names and holes. Nothing stored says a side's card is signed or disputed.
 */
export function sidesReturned(sides: ReadonlyArray<{ teamId: string; name: string; holes: number; cardIn: boolean }>): CardsReturned {
  const lines = [...sides]
    .sort((a, b) => byNameShown(a.name, b.name))
    .map((s): CardLine => ({ id: s.teamId, name: s.name, state: s.cardIn ? "returned" : s.holes > 0 ? "writing" : "none", holes: s.holes }));
  return { returned: lines.filter((l) => l.state === "returned"), notReturned: lines.filter((l) => l.state !== "returned") };
}

/** The one line over both lists: "4 of 6 cards returned". */
export function cardsReturnedLine(r: CardsReturned): string {
  const total = r.returned.length + r.notReturned.length;
  return `${r.returned.length} of ${total} ${total === 1 ? "card" : "cards"} returned`;
}

/** "14 holes in": all there is to say of a side's card, which nobody signs. */
export const holesInWords = (holes: number): string => `${holes} ${holes === 1 ? "hole" : "holes"} in`;

/** What is said beside a player whose card is not back. */
export function notReturnedWords(l: CardLine): string {
  if (l.state === "disputed") return "Disputed: waits on a ruling";
  if (l.state === "writing") return `${holesInWords(l.holes)}, not signed or approved yet`;
  return "No card yet";
}

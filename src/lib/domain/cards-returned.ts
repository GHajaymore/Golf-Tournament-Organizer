import { hasAnyStroke } from "./cut-ready";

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
 * A player marked out for the week is not owed a card and is in neither list.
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

function holesWithAStroke(json: string): number {
  try {
    return (JSON.parse(json) as unknown[]).filter((v) => typeof v === "number" && v > 0).length;
  } catch {
    return 0;
  }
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
  for (const p of field) {
    if (markedOut.has(p.id)) continue;
    const c = byPlayer.get(p.id);
    const holes = c ? holesWithAStroke(c.strokes) : 0;
    if (c && hasAnyStroke(c.strokes) && isReturnedStatus(c.status)) {
      returned.push({ id: p.id, name: p.name, state: "returned", holes });
    } else if (c && hasAnyStroke(c.strokes)) {
      notReturned.push({ id: p.id, name: p.name, state: c.status === "disputed" ? "disputed" : "writing", holes });
    } else {
      notReturned.push({ id: p.id, name: p.name, state: "none", holes: 0 });
    }
  }
  return { returned, notReturned };
}

/** The one line over both lists: "4 of 6 cards returned". */
export function cardsReturnedLine(r: CardsReturned): string {
  const total = r.returned.length + r.notReturned.length;
  return `${r.returned.length} of ${total} ${total === 1 ? "card" : "cards"} returned`;
}

/** What is said beside a player whose card is not back. */
export function notReturnedWords(l: CardLine): string {
  if (l.state === "disputed") return "Disputed: waits on a ruling";
  if (l.state === "writing") return `${l.holes} ${l.holes === 1 ? "hole" : "holes"} in, not signed yet`;
  return "No card yet";
}

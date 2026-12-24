import { changedElsewhereWords, savedButChangedWords, type PairNames, type SaidOver } from "@/lib/domain/card-write";

type Over = { over: readonly SaidOver[]; firstHole: number; /** The two sides, on a match kept by tapping: its holes are won. */ sides?: PairNames | null };

/**
 * A HOLE SOMEBODY ELSE CHANGED AFTER THE PRESS HERE (`useSaidOver`): what stands, and what to do. Drawn under the card on any hole,
 * so nobody has to go back to it. Two or more are the card's own line (`statusWithChanged`), all of them.
 */
export function ChangedHole({ over, firstHole, sides = null }: Over) {
  if (over.length !== 1) return null;
  return (
    <p data-changed-hole style={{ fontSize: 14, margin: 0, lineHeight: 1.5, overflowWrap: "anywhere" }}>
      {changedElsewhereWords(over, firstHole, sides)}
    </p>
  );
}

/** The same on a screen with several cards: each player or side by name, over the button that sends them. */
export function ChangedOnCards({ cards }: { cards: readonly { id: string; who: string; over: readonly SaidOver[]; firstHole: number }[] }) {
  return cards
    .filter((card) => card.over.length > 0)
    .map((card) => (
      <p key={card.id} role="status" data-changed-hole style={{ fontSize: 14, margin: "12px 0 0", lineHeight: 1.45, overflowWrap: "anywhere" }}>
        {`${card.who}: ${changedElsewhereWords(card.over, card.firstHole)}`}
      </p>
    ));
}

/** The card's own line: the queue's words, and once nothing is on its way, that a hole was changed. */
export function statusWithChanged(status: { tone: string; label: string }, { over, firstHole, sides = null }: Over): string {
  return status.tone === "idle" && over.length > 0 ? savedButChangedWords(over, firstHole, sides) : status.label;
}

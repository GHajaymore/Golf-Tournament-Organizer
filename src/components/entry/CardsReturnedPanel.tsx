import type { CardsReturned } from "@/lib/domain/cards-returned";
import { cardsReturnedLine, notReturnedWords } from "@/lib/domain/cards-returned";

/**
 * WHO HAS RETURNED A CARD AND WHO HAS NOT (B08), on Score entry, for staff. Server component: it only reads.
 * The home's "Round 1 · 4 of 6 cards in" opens here, so the two say the same count (`cardsReturned`).
 */
export function CardsReturnedPanel({ round, lists }: { round: string; lists: CardsReturned }) {
  if (lists.returned.length + lists.notReturned.length === 0) return null;
  return (
    <section data-cards-returned aria-label={`Cards for ${round}`} className="card elev-sm" style={{ marginTop: 12, minWidth: 0 }}>
      <span className="card-title" style={{ fontSize: 15 }}>
        {round}: {cardsReturnedLine(lists)}
      </span>
      {lists.notReturned.length > 0 && (
        <div data-cards-not-returned style={{ marginTop: 8, minWidth: 0 }}>
          <p style={{ margin: 0, fontWeight: 500 }}>Not returned</p>
          <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {lists.notReturned.map((p) => (
              <li key={p.id} data-card-state={p.state} style={{ display: "flex", flexWrap: "wrap", gap: "2px 12px", minWidth: 0 }}>
                <span style={{ fontWeight: 500, overflowWrap: "anywhere", minWidth: 0 }}>{p.name}</span>
                <span className="text-muted" style={{ fontSize: 14 }}>{notReturnedWords(p)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {lists.returned.length > 0 && (
        <div data-cards-back style={{ marginTop: 8, minWidth: 0 }}>
          <p style={{ margin: 0, fontWeight: 500 }}>Returned</p>
          <ul style={{ listStyle: "none", margin: "4px 0 0", padding: 0, display: "flex", flexWrap: "wrap", gap: "2px 12px" }}>
            {lists.returned.map((p) => (
              <li key={p.id} style={{ overflowWrap: "anywhere", minWidth: 0 }}>{p.name}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5 }}>
        A card is returned once it is signed or approved. Holes typed from paper and holes kept on a phone count the same until then.
      </p>
    </section>
  );
}

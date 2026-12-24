/**
 * A CONCESSION IS KEPT BENEATH A WON CARD, said beside the score on both sides' cards and at the desk (Golf's ruling, 20 Dec 2026).
 * The words are the server's (`concessionLine`). Shown only while the card on this screen is won: a hole taken off here and not
 * sent yet has already made them untrue.
 */
export function ConcessionBeneath({ line, won }: { line?: string; won: boolean }) {
  if (!line || !won) return null;
  return (
    <p role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }}>
      {line}
    </p>
  );
}

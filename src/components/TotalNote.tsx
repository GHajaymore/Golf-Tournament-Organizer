/**
 * Under a board, the season table and a report's result: which rounds the total is over, and which have a result of their
 * own (`totalNote`, domain/overall-rounds). Nothing where every round is scored one way.
 */
export function TotalNote({ note, style }: { note: string; style?: React.CSSProperties }) {
  if (!note) return null;
  return (
    <p data-total-note="" style={{ margin: "10px 0 0", fontSize: 13, lineHeight: 1.5, color: "var(--color-neutral-400)", ...style }}>
      {note}
    </p>
  );
}

import Link from "next/link";

/**
 * Over the live table of a round that is not in the total: "Round 4, Medal (net). Own result, not in the total.", and the
 * total one press away (`ownResultHeading`). Beside a team cup it is "The cup" that is one press away (`cup`). `press` is false
 * on the clubhouse screen, where there is nobody to press.
 */
export function OwnResultHeading({ heading, press = true, carry = "", cup = false }: { heading: string; press?: boolean; carry?: string; cup?: boolean }) {
  if (!heading) return null;
  return (
    <div
      data-own-result=""
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0 12px", margin: "0 0 12px", fontSize: 14, lineHeight: 1.5, minWidth: 0 }}
    >
      <p style={{ margin: 0, minWidth: 0 }}>{heading}</p>
      {press && (
        <Link
          href={`?${carry ? `${carry}&` : ""}round=overall`}
          style={{ display: "inline-flex", alignItems: "center", minHeight: 44, fontWeight: 600, color: "var(--color-accent-200)" }}
        >
          {cup ? "The cup" : "Overall"}
        </Link>
      )}
    </div>
  );
}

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

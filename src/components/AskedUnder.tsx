"use client";

/**
 * A QUESTION ON THE LINE UNDER THE PRESS THAT ASKED IT (1 Jan 2027). The press itself becomes Keep, in its own place, so a second tap
 * answers no; the yes is here, where nothing stood. For a row that wraps: it takes a whole line of it.
 */
export function AskedUnder({ says, yes, off, onYes }: { says: string; yes: string; off: boolean; onYes: () => void }) {
  return (
    <span role="group" aria-label={`${yes}?`} style={{ flexBasis: "100%", display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, paddingBottom: 6 }}>
      <span role="status" style={{ flex: "1 1 220px", fontSize: 14, lineHeight: 1.45 }}>{says}</span>
      <button type="button" className="btn btn-secondary" style={{ minHeight: 44 }} aria-disabled={off || undefined} onClick={() => !off && onYes()}>
        {yes}
      </button>
    </span>
  );
}

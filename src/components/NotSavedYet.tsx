/**
 * WHAT IS TYPED AND NOT AT THE CLUB, under a Score entry card (`notSavedWords`): in the warning colour for as long as it
 * is true, so it is never the small grey line the next key wiped. `data-not-saved` is what a browser test reads.
 */
export function NotSavedYet({ words, notes = "", children }: { words: string; notes?: string; children?: React.ReactNode }) {
  if (!words && !notes) return null;
  return (
    <div data-not-saved style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 10, fontSize: 14, lineHeight: 1.45, fontWeight: 600, color: "var(--color-warning)" }}>
      <span style={{ minWidth: 0, flex: "1 1 220px" }}>{[words, notes].filter(Boolean).join(" ")}</span>
      {words && children}
    </div>
  );
}

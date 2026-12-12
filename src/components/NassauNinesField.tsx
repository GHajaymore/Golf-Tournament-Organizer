"use client";
import { useId } from "react";
import { NINES_HEADING, NINES_HELP, type NineResult, type ResultOnly } from "@/lib/domain/result-only";

/**
 * "NASSAU: WHO WON EACH NINE?" — in the Final result form, under "By how much"
 * (QS2, the Golf Pro's ruling of 8 Dec 2026).
 *
 * Asked only where a Nassau reads the match and only over eighteen holes, and
 * never insisted on: the match result saves now and a nine left blank WAITS
 * (held, not paid) until somebody adds it. Only the winner of each nine is
 * asked, not a margin: a nine pays the same at 1 up or 5&4. Nothing is chosen
 * to start, so an untouched row is "not given", never a guess.
 *
 * One component for both doors that take a Final result — the match card
 * (`MatchKeeper`) and the desk's Score entry — so the two ask the same thing in
 * the same words.
 */
export function NassauNinesField({
  aLabel,
  bLabel,
  value,
  onChange,
  problem,
}: {
  /** Each side as the form names it — "zz-Ann", "Oaks". */
  aLabel: string;
  bLabel: string;
  value: ResultOnly;
  onChange: (next: ResultOnly) => void;
  /** Why the three results cannot all be true (`ninesRefusal`), said where the press is. */
  problem: string | null;
}) {
  const fid = useId();
  const row = (key: "front" | "back", label: string) => (
    <div role="radiogroup" aria-label={label} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
      <div className="seg" style={{ width: "100%" }}>
        {(["A", "H", "B"] as const).map((w: NineResult) => (
          <label key={w} className="seg-opt" style={{ flex: 1, justifyContent: "center", minWidth: 0 }}>
            <input
              type="radio"
              name={`${fid}-${key}`}
              checked={value[key] === w}
              onChange={() => onChange({ ...value, [key]: w })}
            />
            {w === "A" ? aLabel : w === "H" ? "Halved" : bLabel}
          </label>
        ))}
      </div>
    </div>
  );
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <legend style={{ fontSize: 14, fontWeight: 600, padding: 0, marginBottom: 4 }}>{NINES_HEADING}</legend>
      {row("front", "Front nine")}
      {row("back", "Back nine")}
      <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
        {NINES_HELP}
      </p>
      {problem && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          {problem}
        </p>
      )}
    </fieldset>
  );
}

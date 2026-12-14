"use client";
import { STANDINGS_OVER_WORDS } from "@/lib/domain/standings-over";

/**
 * "OVERALL RESULT": ONE COMPETITION OR A SEASON (B152-c, QA ruling of 30 Nov 2026). The two-way choice the add-rounds form
 * and the Rounds screen both draw, so the words are said once (`STANDINGS_OVER_WORDS`). A radio group, never a select: both
 * answers are on the page, each with the sentence that says what it does to a player who misses a round.
 *
 * `value` "" is "not answered": neither is ticked. `seasonOnly` is an event with a league table or a weekly sign-up, which
 * keeps a season, so "One competition" is not offered (and the action refuses it where the press was). `mixed` is an event of
 * matches and cards, where the answer says which of them decides who wins, and a line says so.
 */
export function StandingsOverPick({
  value,
  onChange,
  mixed,
  seasonOnly,
  disabled,
  name,
}: {
  value: string;
  onChange: (v: "competition" | "season") => void;
  mixed: boolean;
  seasonOnly: boolean;
  disabled: boolean;
  name: string;
}) {
  const options = (seasonOnly ? (["season"] as const) : (["competition", "season"] as const)).map((k) => ({ key: k, ...STANDINGS_OVER_WORDS[k] }));
  return (
    <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
      <legend className="text-muted" style={{ fontSize: 13, padding: 0, marginBottom: 4 }}>{STANDINGS_OVER_WORDS.heading}</legend>
      {options.map((o) => (
        <label key={o.key} style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13, lineHeight: 1.45, minHeight: 44, cursor: disabled ? "default" : "pointer" }}>
          <input
            type="radio"
            name={name}
            value={o.key}
            checked={value === o.key}
            disabled={disabled}
            onChange={() => onChange(o.key)}
            style={{ marginTop: 3, flex: "none" }}
          />
          <span style={{ minWidth: 0 }}>
            <span style={{ fontWeight: 600 }}>{o.label}</span>
            <span className="text-muted" style={{ display: "block" }}>{o.says}</span>
          </span>
        </label>
      ))}
      {mixed && <p className="text-muted" style={{ fontSize: 13, lineHeight: 1.45, margin: 0 }}>{STANDINGS_OVER_WORDS.matchesAndCards}</p>}
    </fieldset>
  );
}

"use client";
import { useId, useRef } from "react";
import type { HelpAnswer } from "@/lib/player-help-search";

/**
 * THE SEARCH BOX on the player's Help. It owns the box and what it says back; the list of matches is the page's. Nothing found
 * says so and offers the full list (a button that clears the box), never a blank.
 */
export function PlayerHelpSearch({
  value,
  onChange,
  answer,
}: {
  value: string;
  onChange: (q: string) => void;
  answer: HelpAnswer;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  return (
    <div className="card elev-sm" style={{ padding: "12px 14px", gap: 8, marginBottom: 12 }}>
      <label htmlFor={id} className="card-kicker" style={{ margin: 0 }}>Search help</label>
      <input
        id={id}
        ref={box}
        type="search"
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="signal, tee time, wrong score…"
        autoComplete="off"
        style={{ minHeight: 44 }}
      />
      <div role="status" aria-live="polite" style={{ fontSize: 14 }}>
        {answer.none ? (
          <span>
            <span className="text-muted">Nothing matches. Try one word, or </span>
            <button
              type="button"
              onClick={() => {
                onChange("");
                box.current?.focus();
              }}
              style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textDecoration: "underline", minHeight: 44, display: "inline-flex", alignItems: "center" }}
            >
              see every question
            </button>
            <span className="text-muted">.</span>
          </span>
        ) : answer.asked ? (
          <span className="text-muted">{answer.hits.length} found.</span>
        ) : null}
      </div>
    </div>
  );
}

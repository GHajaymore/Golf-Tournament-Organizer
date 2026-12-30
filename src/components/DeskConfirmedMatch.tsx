"use client";
import { CHANGE_THE_CONFIRMED_RESULT, KEEP_THE_CONFIRMED_RESULT } from "@/lib/domain/confirmation-seen";

/**
 * THE DESK'S QUESTION BEFORE IT CHANGES A MATCH CONFIRMED SINCE ITS PAGE WAS DRAWN (Golf Product Lead, 27 Dec 2026). The box a desk
 * knows from a certified card (`DeskCertifiedCard`), asked because the club refused the save: nothing was written, and the
 * confirmation is still on. `said` is the club's, line by line: who confirmed it and the result, each hole that differs, and what
 * changing it does. Keeping it changes nothing and comes first; only [[Change it]] sends the save again.
 */
export function DeskConfirmedMatch({
  match,
  said,
  busy,
  onKeep,
  onChange,
}: {
  match: string;
  said: readonly string[];
  busy: boolean;
  onKeep: () => void;
  onChange: () => void;
}) {
  const line = { margin: 0, fontSize: 15, lineHeight: 1.55, overflowWrap: "anywhere" as const };
  const press = { flex: 1, minWidth: 140 };
  return (
    <section className="card elev-sm" role="alertdialog" aria-label="A confirmed match" style={{ gap: 12, borderColor: "var(--color-danger)", minWidth: 0 }}>
      <span className="card-title" style={{ fontSize: 15, overflowWrap: "anywhere" }}>{match}</span>
      {said.map((words) => (
        <p key={words} style={line}>{words}</p>
      ))}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary touch-target" style={press} disabled={busy} onClick={onKeep}>
          {KEEP_THE_CONFIRMED_RESULT}
        </button>
        <button type="button" className="btn btn-secondary touch-target" style={press} disabled={busy} onClick={onChange}>
          {CHANGE_THE_CONFIRMED_RESULT}
        </button>
      </div>
    </section>
  );
}

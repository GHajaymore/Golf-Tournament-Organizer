"use client";
import { DESK_CERTIFIED_SINCE, DESK_CHANGES_CERTIFIED } from "@/lib/domain/card-approval";
import { holeNumber } from "@/lib/domain/hole-number";
import { holeWords, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";

/**
 * THE DESK'S QUESTION BEFORE IT CHANGES A CERTIFIED CARD (Rule 3.3b(2), ruled 26 Dec 2026). Asked because the club refused the save:
 * nothing is written until [[Change it]], which takes the certificate off. `since`: the card was certified after this page read it, so
 * the person had not seen that card, and is told so first. Keeping it changes nothing and comes first.
 */
export function DeskCertifiedCard({
  whose,
  since,
  mine,
  theirs,
  firstHole,
  busy,
  onKeep,
  onChange,
}: {
  whose: string;
  since: boolean;
  mine: readonly (KeptHole | null)[];
  theirs: readonly (KeptHole | null)[];
  firstHole: number;
  busy: boolean;
  onKeep: () => void;
  onChange: () => void;
}) {
  const line = { margin: 0, fontSize: 15, lineHeight: 1.55 };
  const press = { flex: 1, minWidth: 140 };
  return (
    <section className="card elev-sm" role="alertdialog" aria-label="A certified card" style={{ gap: 12, borderColor: "var(--color-danger)" }}>
      <span className="card-title" style={{ fontSize: 15, overflowWrap: "anywhere" }}>{whose}</span>
      {since && <p style={line}>{DESK_CERTIFIED_SINCE}</p>}
      {theirs.map((certified, i) =>
        sameAnswer(mine[i] ?? null, certified ?? null) ? null : (
          <p key={i} style={line}>
            Hole {holeNumber(i, firstHole)}. Certified card: {holeWords(certified ?? null)}. Entered here: {holeWords(mine[i] ?? null)}.
          </p>
        ),
      )}
      <p style={line}>{DESK_CHANGES_CERTIFIED}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary touch-target" style={press} disabled={busy} onClick={onKeep}>
          Keep the certified card
        </button>
        <button type="button" className="btn btn-secondary touch-target" style={press} disabled={busy} onClick={onChange}>
          Change it
        </button>
      </div>
    </section>
  );
}

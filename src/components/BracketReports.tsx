"use client";
import { useState, useTransition } from "react";
import { approveBracketReport, rejectBracketReport } from "@/app/actions/tournament";
import { reportShown } from "@/lib/domain/drawn-as-seen";
import { otherResultWords, type OtherResult } from "@/lib/domain/knockout-ties";
import { useLastAnswer } from "./ReportAnswered";
import { useSecondTap } from "./useSecondTap";

export interface BracketReportRow {
  key: string;
  /** "Semi-finals", with the draw's name when there are two ("Plate · Final"). */
  round: string;
  a: string;
  b: string;
  winner: string;
  winnerId: string;
  /** The margin as the player typed it. */
  result: string;
  reportedBy: string;
  reportedById: string;
  /** The other player, where the last thing he reported names the other winner. */
  other?: OtherResult | null;
}

/**
 * RESULTS PLAYERS HAVE REPORTED, waiting on staff (Ajay, 2026-09-28: "player
 * may enter it but organizer/club needs to approve it").
 *
 * Above the draw, because it is the thing on this screen that is waiting on
 * somebody. Approving records the result exactly as clicking the winner on the
 * draw would, margin included; turning it down leaves the tie open.
 *
 * Both presses say which report was on the page (`reportShown`), so one the other
 * player has put over it since is answered by nobody who has not read it: the
 * refusal says what waits now (24 Dec 2026).
 */
export function BracketReports({ rows }: { rows: BracketReportRow[] }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  // What a press did to the draw (Set aside asks it again: "Report set aside. The draw stands."), kept after its row goes.
  const [said, setSaid] = useState("");
  // An answer here is the screen's last one: what the draw or To play was saying of another report comes down with it.
  const last = useLastAnswer();
  const moved = useSecondTap(rows.map((r) => r.key));
  if (rows.length === 0) {
    return said ? (
      <p role="status" style={{ margin: "0 0 20px", fontSize: 14 }}>
        {said}
      </p>
    ) : null;
  }

  const act = (fn: () => Promise<{ ok: boolean; error?: string; said?: string; draw?: string }>) => {
    setError("");
    setSaid("");
    startTransition(async () => {
      const r = await fn();
      last.answered("");
      if (!r.ok) setError(r.error ?? "That didn't save. Try again.");
      else setSaid(r.said ?? r.draw ?? "");
    });
  };

  return (
    <section className="card elev-sm" style={{ marginBottom: 20 }} aria-labelledby="reported-results">
      <h2 id="reported-results" className="card-title" style={{ fontSize: 16, margin: 0 }}>
        {rows.length === 1 ? "A result to approve" : `${rows.length} results to approve`}
      </h2>
      <p className="text-muted" style={{ margin: "4px 0 12px", fontSize: 13 }}>
        Reported by a player in the tie. Nothing moves on the draw until you approve it.
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 10 }}>
        {rows.map((r) => (
          <li
            key={r.key}
            {...moved}
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              paddingTop: 10,
              borderTop: "1px solid var(--color-divider)",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 13, color: "var(--color-neutral-500)" }}>{r.round}</div>
              <div style={{ fontSize: 15 }}>
                {r.a} v {r.b}: <strong>{r.winner}</strong> won{r.result ? ` ${r.result}` : ""}
              </div>
              <div style={{ fontSize: 13, color: "var(--color-neutral-500)" }}>Reported by {r.reportedBy}</div>
              {r.other && <div style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{otherResultWords(r.other)}</div>}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pending}
                aria-label={`Approve: ${r.winner} won ${r.a} v ${r.b}`}
                onClick={() => act(() => approveBracketReport(r.key, reportShown(r)))}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pending}
                aria-label={`Turn down the report of ${r.a} v ${r.b}`}
                onClick={() => act(() => rejectBracketReport(r.key, reportShown(r)))}
              >
                Turn down
              </button>
            </div>
          </li>
        ))}
      </ul>
      {said && (
        <p role="status" style={{ margin: "10px 0 0", fontSize: 14 }}>
          {said}
        </p>
      )}
      {error && (
        <p role="alert" style={{ margin: "10px 0 0", fontSize: 13, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
    </section>
  );
}

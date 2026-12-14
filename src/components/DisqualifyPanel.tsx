"use client";
import { useId, useState, useTransition } from "react";
import { disqualifyPlayer, reinstatePlayer } from "@/app/actions/disqualify";
import type { DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import { disqualifyNoteWords } from "@/lib/domain/confirm-again";
import { ConfirmButton } from "./ConfirmButton";
import { DisqualifiedInDrawAdvice } from "./DisqualifiedInDrawAdvice";

/**
 * The committee's ruling: disqualify a player, with the reason on the record,
 * or reinstate one ruled out in error (2026-10-08).
 *
 * Its own panel rather than a button in the field table, because the table's
 * controls are behind the setup lock and a ruling is made while the
 * tournament is live — exactly when the lock is on. Staff only; the page
 * decides whether to render it.
 */
export function DisqualifyPanel({
  field,
  disqualified,
  season,
}: {
  /**
   * The season's name, where this is a season of weekly rounds (2026-10-08);
   * null for a competition. In a season each week is its own competition: a DQ
   * for one week's card is no score THAT week, not removal from the season —
   * which is what this does. Said before anybody presses it, with the per-week
   * remedy, rather than discovered on the season table (ruling 3, 13 Dec 2026).
   */
  season: string | null;
  /** Players still in the field, who may be ruled out. `holds`: what each is the recorded winner of (`measuredHeldWords`). */
  field: Array<{ id: string; name: string; holds?: string }>;
  /** Players already disqualified, who may be reinstated. */
  disqualified: Array<{ id: string; name: string }>;
}) {
  const fid = useId();
  const [playerId, setPlayerId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [said, setSaid] = useState("");
  /** He is in a draw that qualifying made: what the Committee can do about it, until the next ruling. */
  const [inDraw, setInDraw] = useState<DisqualifiedInDraw | null>(null);
  const [pending, startTransition] = useTransition();
  const chosen = field.find((p) => p.id === playerId);

  const wholeSeason = season
    ? `This takes ${chosen?.name ?? "a player"} out of every week of ${season}. They will hold no place in the table. For one week only, do not disqualify: clear their card for that week, with Clear scores on Score entry. Their other weeks stand.`
    : "";

  const run = (fn: () => Promise<{ ok: true; said?: string; inDraw?: DisqualifiedInDraw } | { ok: false; error: string }>, after?: () => void) =>
    startTransition(async () => {
      const res = await fn();
      setSaid(res.ok ? (res.said ?? "") : "");
      setInDraw(res.ok ? (res.inDraw ?? null) : null);
      if (res.ok) {
        setError("");
        after?.();
      } else setError(res.error);
    });

  return (
    <section className="card elev-sm" style={{ marginTop: 16, gap: 10 }} aria-labelledby={`${fid}-title`}>
      <span id={`${fid}-title`} className="card-title" style={{ fontSize: 15 }}>
        Disqualification
      </span>
      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
        A disqualified player has no score for the competition. They show as DQ at the foot of every board, keep
        no place, and leave the field and any pot not yet settled. Their cards stay on the record.
      </p>
      {wholeSeason && (
        <p data-whole-season="" style={{ fontSize: 13, margin: 0, color: "var(--color-warning)", fontWeight: 600 }}>
          {wholeSeason}
        </p>
      )}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        <div className="field" style={{ flex: 1, minWidth: 160 }}>
          <label htmlFor={`${fid}-player`}>Player</label>
          <select
            id={`${fid}-player`}
            className="input"
            value={playerId}
            disabled={pending}
            onChange={(e) => setPlayerId(e.target.value)}
          >
            <option value="">Choose a player</option>
            {field.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ flex: 2, minWidth: 200 }}>
          <label htmlFor={`${fid}-reason`}>Reason (goes on the record)</label>
          <input
            id={`${fid}-reason`}
            className="input"
            value={reason}
            maxLength={200}
            disabled={pending}
            placeholder="e.g. Returned a score lower than actually taken (Rule 3.3b)"
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <ConfirmButton
          className="btn btn-secondary touch-target"
          icon="flag"
          label="Disqualify"
          title={chosen ? `Disqualify ${chosen.name}` : "Disqualify"}
          confirmLabel="Disqualify"
          note={chosen ? disqualifyNoteWords(chosen.name, wholeSeason, chosen.holds) : undefined}
          disabled={pending || !chosen || !reason.trim()}
          onConfirm={() =>
            run(
              () => disqualifyPlayer(playerId, reason),
              () => {
                setPlayerId("");
                setReason("");
              },
            )
          }
        />
      </div>
      {error && (
        <p role="alert" style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      {said && (
        <p role="status" style={{ fontSize: 13, margin: 0, fontWeight: 600 }}>
          {said}
        </p>
      )}
      {inDraw && <DisqualifiedInDrawAdvice key={inDraw.playerId} rows={[inDraw]} />}
      {disqualified.length > 0 && (
        <ul aria-label="Disqualified" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
          {disqualified.map((p) => (
            <li key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
              <span style={{ minWidth: 0 }}>
                <strong>DQ</strong> · {p.name}
              </span>
              <ConfirmButton
                className="btn btn-secondary touch-target"
                icon="arrow-counter-clockwise"
                label="Reinstate"
                title={`Reinstate ${p.name}`}
                confirmLabel="Reinstate"
                note={`${p.name} returns to the field with every card they returned.`}
                disabled={pending}
                onConfirm={() => run(() => reinstatePlayer(p.id))}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

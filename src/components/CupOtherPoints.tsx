"use client";
import { useState, useTransition } from "react";
import { addCupPoint, awardCupPoint, removeCupPoint } from "@/app/actions/cup";
import { cupPoints } from "@/lib/domain/cup";
import { readDecimal } from "@/lib/domain/decimal-text";
import { ConfirmButton } from "./ConfirmButton";
import { bringIntoView } from "@/lib/bring-into-view";
import { useCaughtUp } from "./useAction";
import { CupDayLock } from "./CupDayLock";
import type { ScopeLock } from "@/lib/domain/tournament-status";

/**
 * POINTS OUTSIDE THE MATCHES, kept by the organizer (2026-10-19). The first
 * real cup played fifteen matches and a sixteenth point for the lower team net
 * total; Pines won it, and the cup had nowhere to put it. Add the point when the
 * cup is set up — it counts in the total, so the target is right from the start
 * — and give it to a team when it is decided.
 *
 * Shut once the cup is COMPLETED (B56): its result is final, and the actions
 * refuse (`refuseIfCompleted(eventId, "cup", …)`); the page's banner says why and
 * offers Reopen. A press from a screen drawn before completion is refused where
 * it was made and the screen catches up (`useCaughtUp`).
 */
export function CupOtherPoints({
  teams,
  points,
  locked,
  lockWhy,
}: {
  teams: [{ id: string; name: string }, { id: string; name: string }];
  points: Array<{ id: string; label: string; points: number; side: "A" | "B" | null }>;
  /** The cup is completed (`completionLockFor(eventId, "cup")`): every control here is shut. */
  locked: boolean;
  /** That lock, whose reason and way out are said beside the greyed controls. */
  lockWhy: ScopeLock | null;
}) {
  const [pending, start] = useTransition();
  const caughtUp = useCaughtUp();
  const shut = pending || locked;
  const why = locked && lockWhy ? "cup-points-why" : undefined;
  const [label, setLabel] = useState("");
  const [worth, setWorth] = useState("1");
  /**
   * A refusal, and WHERE it was pressed: a point's own row, or "add" for the form.
   * It was one line under the form for all of them, and the form is the foot of
   * a long screen — "A point is worth a whole or half number" came up below the
   * fold (the text-box crawl, 2026-10-21).
   */
  const [said, setSaid] = useState<{ at: string; text: string } | null>(null);
  const setError = (text: string, at = "add") => setSaid(text ? { at, text } : null);
  // The team just chosen, shown at once rather than after the page comes back;
  // a refusal puts the radio back where the server has it.
  const [chosen, setChosen] = useState<Record<string, "A" | "B" | null>>({});
  const run = (act: () => Promise<{ ok: boolean; error?: string }>, after?: () => void, at = "add") => {
    setError("");
    start(async () => {
      const res = caughtUp(await act());
      if (!res.ok) setError(res.error ?? "Couldn't save that.", at);
      else after?.();
    });
  };
  const saidAt = (at: string) =>
    said?.at === at ? (
      <p role="alert" ref={bringIntoView} style={{ margin: 0, fontSize: 13, color: "var(--color-danger)", flexBasis: "100%" }}>
        {said.text}
      </p>
    ) : null;

  return (
    <section aria-labelledby="other-points" style={{ marginTop: 16 }}>
      <h2 id="other-points" className="card-title" style={{ fontSize: 18, margin: "0 0 4px" }}>
        Other points
      </h2>
      <p className="text-muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
        A point that isn&rsquo;t a match — the lower team net total, say. It counts in the cup&rsquo;s total as soon as it
        is added, and in a team&rsquo;s score once you give it to them.
      </p>

      {points.length > 0 && (
        <ul style={{ listStyle: "none", margin: "0 0 12px", padding: 0, display: "grid", gap: 10 }}>
          {points.map((p) => (
            <li key={p.id} className="card elev-sm" style={{ padding: "10px 12px", display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <b>
                  {p.label} · {cupPoints(p.points)} {p.points === 1 ? "point" : "points"}
                </b>
                {!locked && (
                  <ConfirmButton
                    onConfirm={() => run(() => removeCupPoint(p.id), undefined, p.id)}
                    label="Remove"
                    confirmLabel={`Remove ${p.label}`}
                    saysAName
                    // The icon button's 34px square would squeeze "Remove", which may wrap now, to single letters.
                    style={{ width: "auto", height: "auto" }}
                    title={`Remove ${p.label} from the cup`}
                    disabled={shut}
                  />
                )}
              </div>
              <div role="radiogroup" aria-label={`Who has ${p.label}`} style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 14 }}>
                {[
                  { key: "", name: "To be decided", side: null },
                  { key: teams[0].id, name: teams[0].name, side: "A" as const },
                  { key: teams[1].id, name: teams[1].name, side: "B" as const },
                ].map((o) => (
                  <label key={o.key || "open"} style={{ display: "flex", gap: 6, alignItems: "center", minHeight: 44 }}>
                    <input
                      type="radio"
                      name={`cup-point-${p.id}`}
                      checked={(p.id in chosen ? chosen[p.id] : p.side) === o.side}
                      disabled={shut}
                      aria-describedby={why}
                      onChange={() => {
                        setChosen((c) => ({ ...c, [p.id]: o.side }));
                        setError("");
                        start(async () => {
                          const res = caughtUp(await awardCupPoint(p.id, o.key));
                          if (!res.ok) {
                            setError(res.error ?? "Couldn't save that.", p.id);
                            setChosen((c) => {
                              const next = { ...c };
                              delete next[p.id];
                              return next;
                            });
                          }
                        });
                      }}
                    />
                    {o.name}
                  </label>
                ))}
              </div>
              {saidAt(p.id)}
            </li>
          ))}
        </ul>
      )}

      {locked && lockWhy && <CupDayLock id="cup-points-why" lock={lockWhy} what="change the cup’s points" />}
      {!locked && (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = pointsTyped(worth);
          if (value === null) {
            setError("A point is worth a whole or half number, like 1 or ½.");
            return;
          }
          run(() => addCupPoint(label, value), () => {
            setLabel("");
            setWorth("1");
          });
        }}
        style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
      >
        <div className="field" style={{ flex: "1 1 200px", minWidth: 0 }}>
          <label className="field-caption" htmlFor="cup-point-label">
            Add a point
          </label>
          <input
            id="cup-point-label"
            className="input"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Team net total"
            maxLength={80}
          />
        </div>
        <div className="field" style={{ width: 90 }}>
          <label className="field-caption" htmlFor="cup-point-worth">
            Worth
          </label>
          <input
            id="cup-point-worth"
            className="input"
            inputMode="decimal"
            value={worth}
            onChange={(e) => setWorth(e.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={shut || !label.trim()} style={{ minHeight: 44 }}>
          Add point
        </button>
        {saidAt("add")}
      </form>
      )}
    </section>
  );
}

/**
 * What a point is worth, as typed: blank is one point; "1", "0,5" or "0.5"
 * through the app's one reader of a typed decimal (`readDecimal`); and a cup's
 * own "½" or "1½". Null for anything else — the server refuses what is not a
 * whole or half number, and says so.
 */
export function pointsTyped(text: string): number | null {
  const typed = text.trim();
  if (typed === "") return 1;
  const half = typed.endsWith("½");
  const whole = half ? typed.slice(0, -1).trim() : typed;
  if (half && whole === "") return 0.5;
  const read = readDecimal(whole);
  if (read.kind !== "number") return null;
  return half ? read.value + 0.5 : read.value;
}

"use client";
import { figureOr, readWhole } from "@/lib/domain/decimal-text";
import { indexLabel } from "@/lib/domain/handicap-label";
import { eighteenHoleFigure, inEighteens } from "@/lib/domain/stored-index";
import { useId, useMemo, useState, useTransition } from "react";
import Link from "@/components/RoomLink";
import { regenGroups } from "@/app/actions/tournament";
import { formGroups, flightCountFor } from "@/lib/domain/grouping";
import type { FormationRule, Player } from "@/lib/domain/types";
import { drawReadiness } from "@/lib/domain/draw-readiness";
import { Icon } from "./Icon";
import { useCaughtUp } from "./useAction";
import { plural } from "@/lib/format";
import { flightLabel } from "@/lib/domain/flight-label";

const RULES: Array<{ key: FormationRule; label: string; icon: string; desc: string }> = [
  {
    key: "balanced",
    label: "Balanced skills",
    icon: "ph ph-scales",
    desc: "Combines handicap and ranking to make each flight's total strength as even as possible — the most competitively balanced flights.",
  },
  {
    key: "divisions",
    label: "Handicap divisions",
    icon: "ph ph-ranking",
    desc: "Lowest handicaps in Flight A, the next band in Flight B, and so on — how a club divides a medal or Stableford field for prizes.",
  },
  {
    key: "handicap",
    label: "Spread by handicap",
    icon: "ph ph-chart-bar",
    desc: "Snake-drafts strictly by handicap, so every flight holds a comparable spread of low to high handicaps.",
  },
  {
    key: "seeding",
    label: "By seeding",
    icon: "ph ph-list-numbers",
    desc: "Distributes by tournament seed/ranking (1, 8, 9, 16…) so top seeds are spread across flights, not clumped together.",
  },
  {
    key: "random",
    label: "Random",
    icon: "ph ph-shuffle",
    desc: "Shuffles the whole field and deals players evenly across the flights.",
  },
  {
    key: "manual",
    label: "Manual",
    icon: "ph ph-hand-pointing",
    desc: "Chunks the roster in order, then lets you drag players between flights below — or move them from the menu on each row.",
  },
];

// Small deterministic RNG so the "random" preview stays stable between renders.
function seededRng(seed: number) {
  let s = seed || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const avg = (nums: number[]) =>
  nums.length ? Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10 : 0;

export function GroupingControls({
  players,
  currentRule,
  currentMode,
  currentValue,
  locked = false,
  drawsPairings = true,
}: {
  players: Player[];
  currentRule: FormationRule;
  currentMode: "auto" | "count" | "perFlight";
  currentValue: number;
  /** Setup is frozen (live/completed and not unlocked). The action refuses
   *  anyway; disabling here stops that refusal reaching the user as a crash. */
  locked?: boolean;
  /**
   * Whether ANY round in this tournament has pairings drawn for it.
   *
   * The warning at the foot of this card said "Generating rebuilds the
   * round-robin schedule and clears any entered round-robin scores" to
   * everybody. On a medal — a Stroke Play Round, which draws no pairings —
   * there is no schedule and there are no round-robin scores, so it described
   * a loss that cannot happen and made a safe, reversible action read as a
   * destructive one. Read off a single-round tournament on 2026-09-09, on the
   * screen the setup checklist sends you to.
   *
   * Optional, defaulting to the old sentence: a caller that has not been
   * taught to answer this keeps the cautious wording, which is the safe
   * direction for a warning.
   */
  drawsPairings?: boolean;
}) {
  const fid = useId();
  const [rule, setRule] = useState<FormationRule>(currentRule);
  const [mode, setMode] = useState<"auto" | "count" | "perFlight">(currentMode);
  const [value, setValue] = useState<number>(currentValue || (currentMode === "perFlight" ? 4 : 8));
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  /** Number of scored matches a regenerate would destroy, once refused. */
  const [confirmScored, setConfirmScored] = useState<number | null>(null);
  /** A refusal from the action. Shown rather than swallowed — the action used
   *  to rewrite an unrecognised rule to "balanced" and return ok, which is how
   *  a draw could come back under a rule nobody picked. */
  const [error, setError] = useState("");

  const config = { mode, value: value || undefined };
  const flightCount = flightCountFor(players.length, config, rule);
  // The one thing to fix before a draw is possible, or null. Rendered below
  // the button rather than hidden in a `title`.
  const block = drawReadiness({ fieldSize: players.length, locked });
  const active = RULES.find((r) => r.key === rule) ?? RULES[0];

  const byId = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const preview = useMemo(
    // On the eighteen-hole index: "Generate flights" prices a nine-hole 6.8 as 13.6, so its preview must (H13 15).
    () => formGroups(inEighteens(players), rule, config, (i) => `preview-${i}`, seededRng(7)),
    [players, rule, mode, value], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <div className="card elev-sm" style={{ marginBottom: 16, gap: 14 }}>
      <div>
        <div className="text-muted" style={{ fontSize: 13, marginBottom: 6 }}>Formation rule</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {RULES.map((r) => {
            const on = r.key === rule;
            return (
              <button
                key={r.key}
                type="button"
                onClick={() => setRule(r.key)}
                className="btn"
                style={{
                  border: `1px solid ${on ? "var(--color-accent)" : "var(--color-divider)"}`,
                  color: on ? "var(--color-accent-200)" : "var(--color-text)",
                }}
              >
                <Icon name={r.icon} /> {r.label}
              </button>
            );
          })}
        </div>
        <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0" }}>{active.desc}</p>
      </div>

      <div style={{ display: "flex", gap: 16, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div className="field" style={{ minWidth: 220 }}>
          <span className="field-caption" id={`${fid}-mode`}>Flight size</span>
          <div className="seg" role="group" aria-labelledby={`${fid}-mode`}>
            <label className="seg-opt"><input type="radio" name="fmode" checked={mode === "auto"} onChange={() => setMode("auto")} />Auto</label>
            <label className="seg-opt"><input type="radio" name="fmode" checked={mode === "count"} onChange={() => setMode("count")} />Set flights</label>
            <label className="seg-opt"><input type="radio" name="fmode" checked={mode === "perFlight"} onChange={() => setMode("perFlight")} />Players / flight</label>
          </div>
        </div>
        {mode !== "auto" && (
          <div className="field" style={{ width: 140 }}>
            <label htmlFor={`${fid}-value`}>{mode === "count" ? "Number of flights" : "Players per flight"}</label>
            <input
              id={`${fid}-value`}
              className="input"
              type="number"
              min={mode === "count" ? 1 : 2}
              value={value}
              onChange={(e) => setValue(figureOr(readWhole(e.target.value), 0))}
            />
          </div>
        )}
        <div style={{ flex: 1 }} />
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span className="text-muted" style={{ fontSize: 13 }}>
            {/* Read "1 flights · 1 players" on a two-player tournament. The
                count beside a Generate button is the one an organizer checks
                before pressing it, so it is the worst place in the app for a
                sentence that does not agree with itself. */}
            {plural(flightCount, "flight")} · {plural(players.length, "player")}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={pending || !!block}
            onClick={() =>
              startTransition(async () => {
                setError("");
                const res = caughtUp(await regenGroups(rule, mode, value));
                // Refused because rebuilding would throw away real results —
                // surface what's at stake instead of failing silently.
                if (res.needsConfirm) setConfirmScored(res.scoredMatches ?? 0);
                else if (!res.ok) setError(res.error ?? "Couldn't generate flights.");
              })
            }
          >
            <Icon name="shuffle" /> {pending ? "Generating…" : "Generate flights"}
          </button>
        </div>
      </div>

      {/* The reason the button above is dead, on the page rather than in a
          tooltip, with the way out as a link. A `title` never appears on a
          touch device, is not announced, and cannot hold a link — so a
          disabled control with only a tooltip is still a disabled control with
          no reason, which is the complaint this exists to answer. */}
      {block && (
        <p
          style={{
            fontSize: 13,
            margin: 0,
            lineHeight: 1.5,
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
            padding: "9px 11px",
            borderRadius: 9,
            background: "color-mix(in srgb, var(--color-text) 5%, transparent)",
          }}
        >
          <Icon name="info" style={{ fontSize: 14, marginTop: 1, flex: "none" }} />
          <span>
            {block.problem}{" "}
            <Link href={block.href} style={{ color: "var(--color-accent-200)" }}>
              {block.linkLabel}
            </Link>
          </span>
        </p>
      )}

      {error && (
        <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {confirmScored !== null && (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--color-danger)",
            background: "color-mix(in srgb, var(--color-danger) 10%, transparent)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 13 }}>
            <b>
              <Icon name="warning" /> This will delete {confirmScored} scored match
              {confirmScored === 1 ? "" : "es"}.
            </b>
            <div className="text-muted" style={{ marginTop: 4 }}>
              Regenerating flights rebuilds the whole round-robin schedule, so results already entered for
              this round are discarded and can&rsquo;t be recovered.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const res = caughtUp(await regenGroups(rule, mode, value, true));
                  setConfirmScored(null);
                  if (!res.ok) setError(res.error ?? "Couldn't generate flights.");
                })
              }
            >
              Delete {confirmScored} match{confirmScored === 1 ? "" : "es"} and regenerate
            </button>
            <button type="button" className="btn" disabled={pending} onClick={() => setConfirmScored(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <span className="card-kicker">Preview</span>
          <span className="text-muted" style={{ fontSize: 13 }}>What “Generate flights” will produce</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
          {preview.map((g, i) => {
            const flightPlayers = g.playerIds.map((id) => byId.get(id)!).filter(Boolean);
            return (
              <div key={g.id} style={{ border: "1px solid var(--color-divider)", borderRadius: "var(--radius-md)", padding: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                  {/* What the flight will be called once generated — "Flight A",
                      the name `formGroups` gives it, through the reader every
                      board uses. */}
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{flightLabel(g.name, i)}</span>
                  <span className="text-muted" style={{ fontSize: 13 }}>avg {avg(flightPlayers.map((p) => eighteenHoleFigure(p)))}</span>
                </div>
                {flightPlayers.map((p) => (
                  <div key={p.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "2px 0" }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                    <span className="text-muted" style={{ fontVariantNumeric: "tabular-nums" }}>{indexLabel(p)}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
        {drawsPairings
          ? "Generating rebuilds the round-robin schedule and clears any entered round-robin scores."
          : "Generating re-divides the field. No pairings are drawn for these rounds, so nothing scored is lost."}
      </p>
    </div>
  );
}

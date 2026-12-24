"use client";
import { indexLabel } from "@/lib/domain/handicap-label";
import { bringIntoView } from "@/lib/bring-into-view";
import { useState, useTransition } from "react";
import { movePlayerToGroup, renameGroup, setFlightsConfirmed } from "@/app/actions/tournament";
import { setFlightCaptain } from "@/app/actions/attendance";
import { setFlightTee } from "@/app/actions/courses";
import { Icon } from "./Icon";
import { useCaughtUp } from "./useAction";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { SeenLine } from "./SeenLine";
import { useForgetWhenRedrawn, useSeenFigures } from "./useStoredFacts";

export interface FlightPlayer {
  id: string;
  name: string;
  handicap: number;
  /** ghin | manual | none. 'none' is no claimed figure — see indexLabel. */
  handicapSource?: string | null;
  handicapType?: string | null;
}

export interface FlightCard {
  id: string;
  /** What every screen calls it — `flightLabel`. */
  label: string;
  /** The name as stored, which the rename box starts from: "A", not "Flight A". */
  name?: string;
  avg: number;
  players: FlightPlayer[];
  /** Appointed leadership — see setFlightCaptain. Null = none yet. */
  captainId?: string | null;
  viceCaptainId?: string | null;
  /** The tees this division plays from. Null = the round's own. */
  teeId?: string | null;
}

/**
 * The current flights, with players draggable between them.
 *
 * Only rendered for the manual formation rule. The other rules compute the
 * whole allocation from a policy — dragging one player out of a seeded flight
 * would leave a "seeded" grouping that isn't, and the next regenerate would
 * silently undo it. Manual is the one rule where the organizer's hand is the
 * policy, so it is the one place this belongs.
 *
 * Dragging is not the only way in. A keyboard user gets a select on each row,
 * because drag-and-drop with no alternative is a feature that excludes people
 * — and on a phone, where a lot of this actually gets done, HTML5 drag events
 * don't fire at all.
 */
export function FlightBoard({
  leadership = false,
  cards,
  locked,
  canEdit,
  canSetTees = canEdit,
  confirmed,
  tees = [],
  byFlightTees = false,
  defaultTeeName = "",
  teesDoor,
}: {
  cards: FlightCard[];
  /**
   * WHY A FLIGHT'S TEES CANNOT CHANGE NOW, or null — the rounds rule's
   * sentence (`acrossRoundsRefusal(…, "field-tees")`, the very call
   * `setFlightTee` refuses with). REQUIRED, so each flight's Tees box is drawn
   * shut with it rather than offered and then refused.
   */
  teesDoor: string | null;
  locked: boolean;
  canEdit: boolean;
  /**
   * Whether the flight's TEES can be changed — organizer only, because
   * `setFlightTee` is. Separate from `canEdit`, which is staff: an assistant
   * moves players between flights all day, and was offered a tee select that
   * failed on every change. Defaults to `canEdit` for any caller that has not
   * said otherwise.
   */
  canSetTees?: boolean;
  /** Show captain/vice pickers — league furniture, only when the weekly
   *  question is asked. */
  leadership?: boolean;
  /** Whether the organizer has signed the draw off. */
  confirmed: boolean;
  /**
   * The sets this course is rated for, and what a flight claiming none plays.
   *
   * Only meaningful when the tournament decides tees BY FLIGHT; under any
   * other policy nothing reads a flight's claim, and offering the control
   * would set a value that changes no score.
   */
  tees?: Array<{ id: string; name: string }>;
  byFlightTees?: boolean;
  defaultTeeName?: string;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState("");
  // WHERE the refusal belongs: a flight's id, or null for the board as a whole. One line at the top
  // of the board was off a phone's screen when the press was a flight further down (2026-10-21).
  const [errorAt, setErrorAt] = useState<string | null>(null);
  const refuse = (text: string, at: string | null) => {
    setError(text);
    setErrorAt(at);
  };
  /** What a rename did to a prize already won in that flight, as the server says it, and which flight it is said on. */
  const [said, setSaid] = useState<{ at: string; text: string } | null>(null);
  const [confirming, setConfirming] = useState<{ playerId: string; groupId: string; scored: number } | null>(null);
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  /** The rounds rule's refusal of a flight's tees, or null: an empty sentence is never a reason to shut anything. */
  const teesShutBy = teesDoor || null;
  /** What each flight's Tees box showed, said with the press: a set another organizer chose since is never written over unseen. */
  const seen = useSeenFigures();
  const teesOf = (flightId: string) => `tees-${flightId}`;
  useForgetWhenRedrawn(seen, Object.fromEntries(cards.map((g) => [teesOf(g.id), g.teeId ?? null])));

  // A confirmed draw is finished work. It stays visible and stays reopenable,
  // but it is no longer one stray drag from being different.
  const disabled = locked || !canEdit || pending || confirmed;

  const move = (playerId: string, groupId: string, force = false) => {
    setError("");
    setSaid(null);
    setConfirming(null);
    startTransition(async () => {
      const res = await movePlayerToGroup(playerId, groupId, force);
      if (res.needsConfirm) {
        setConfirming({ playerId, groupId, scored: res.scoredMatches ?? 0 });
        return;
      }
      if (!res.ok) refuse(res.error ?? "Couldn't move that player.", groupId);
    });
  };

  const drop = (groupId: string) => {
    const id = dragging;
    setDragging(null);
    setOver(null);
    if (!id || disabled) return;
    move(id, groupId);
  };

  return (
    <>
      {error && errorAt === null && (
        <p role="alert" style={{ fontSize: 13, margin: "0 0 10px", color: "var(--color-danger)" }}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}

      {confirming && (
        <div
          className="card elev-sm"
          style={{
            marginBottom: 10,
            gap: 8,
            background: "var(--color-danger-bg)",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--color-danger) 32%, transparent)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--color-danger)" }}>
            {confirming.scored} {confirming.scored === 1 ? "match has" : "matches have"} already been scored
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            Flights decide who plays whom, so this player is re-drawn against their new flight and any
            result of theirs against the old one is discarded. Every other pairing in both flights keeps
            its result.
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: 13 }}
              onClick={() => move(confirming.playerId, confirming.groupId, true)}
            >
              Move anyway
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ fontSize: 13 }}
              onClick={() => setConfirming(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Sign-off. Confirming is what turns a draw being fiddled with into a
          draw that is done; reopening is deliberately one click, because a
          lock an organizer can't undo is one they'll route around by
          regenerating — which loses the hand-built draw entirely. */}
      {canEdit && !locked && cards.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: 10,
            padding: "9px 12px",
            borderRadius: "var(--radius-md)",
            background: confirmed
              ? "color-mix(in srgb, var(--color-accent-2) 12%, transparent)"
              : "color-mix(in srgb, var(--color-text) 4%, transparent)",
            boxShadow: confirmed
              ? "inset 0 0 0 1px color-mix(in srgb, var(--color-accent-2) 32%, transparent)"
              : "inset 0 0 0 1px color-mix(in srgb, var(--color-text) 10%, transparent)",
          }}
        >
          <Icon name={confirmed ? "ph ph-seal-check" : "ph ph-hand-grabbing"}
            style={{ fontSize: 15, color: confirmed ? "var(--color-accent-2-200)" : "var(--color-accent-200)" }}
          />
          <span style={{ fontSize: 13, flex: 1, minWidth: 180, lineHeight: 1.45 }}>
            {confirmed
              ? "Draw confirmed. Reopen it to move anyone."
              : cards.length > 1
                ? "Drag a player onto another flight, or use the menu on their row."
                : "Add another flight to move players between them."}
          </span>
          <button
            type="button"
            className={confirmed ? "btn btn-secondary" : "btn btn-primary"}
            disabled={pending}
            onClick={() => {
              setError("");
              startTransition(async () => {
                const res = caughtUp(await setFlightsConfirmed(!confirmed));
                if (!res.ok) refuse(res.error ?? "Couldn't update the draw.", null);
              });
            }}
          >
            <Icon name={confirmed ? "ph ph-pencil-simple" : "ph ph-check"} />
            {confirmed ? "Edit flights" : "Confirm flights"}
          </button>
        </div>
      )}

      {/* Wraps rather than insisting on four across: four fixed tracks could
          not shrink below the widest player name, so on a narrow window the
          fourth flight went past the right edge of the page. */}
      <div className="flight-board" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
        {cards.map((g) => (
          <div
            key={g.id}
            className="card elev-sm"
            onDragOver={(e) => {
              if (disabled || !dragging) return;
              // Without preventDefault the browser refuses the drop outright.
              e.preventDefault();
              setOver(g.id);
            }}
            onDragLeave={() => setOver((o) => (o === g.id ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              drop(g.id);
            }}
            style={{
              gap: 6,
              minHeight: 90,
              transition: "box-shadow 120ms var(--ease), background 120ms var(--ease)",
              ...(over === g.id && dragging
                ? {
                    background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
                    boxShadow: "inset 0 0 0 2px var(--color-accent)",
                  }
                : null),
            }}
          >
            {/* Clubs don't call them "Flight 1". They run an A Flight and a B
                Flight, a Championship and a Handicap division, or name them
                after the four courses a society is playing. The name column
                existed from the start; the screen just never showed it. */}
            {renaming === g.id ? (
              <input
                className="input"
                autoFocus
                value={draftName}
                maxLength={40}
                disabled={pending}
                onChange={(e) => setDraftName(e.target.value)}
                onBlur={() => setRenaming(null)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setRenaming(null);
                  if (e.key !== "Enter") return;
                  const name = draftName;
                  setRenaming(null);
                  setError("");
                  setSaid(null);
                  startTransition(async () => {
                    const res = caughtUp(await renameGroup(g.id, name));
                    if (!res.ok) refuse(res.error ?? "Couldn't rename that flight.", g.id);
                    else if (res.said) setSaid({ at: g.id, text: res.said });
                  });
                }}
                style={{ minHeight: "var(--tap-min, 26px)", fontSize: 13, fontWeight: 600 }}
                aria-label={`Rename ${g.label}`}
              />
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 14, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {g.label}
                </span>
                {canEdit && !locked && (
                  <button
                    type="button"
                    className="btn btn-icon"
                    title={`Rename ${g.label}`}
                    aria-label={`Rename ${g.label}`}
                    style={{ width: 22, height: 22, flex: "none" }}
                    onClick={() => { setDraftName(g.name || g.label); setRenaming(g.id); }}
                  >
                    <Icon name="pencil-simple" style={{ fontSize: 13 }} />
                  </button>
                )}
                <span className="text-muted" style={{ fontSize: 13, flex: "none" }}>
                  {g.players.length} · avg {g.avg}
                </span>
              </div>
            )}

            {/* A set another organizer chose is information, never an alert. */}
            {errorAt === g.id && saysChangedElsewhere(error) && <SeenLine words={error} />}
            {error && errorAt === g.id && !saysChangedElsewhere(error) && (
              // Brought into view, only as far as it needs: a flight at the foot of the screen put its
              // own refusal just below the fold.
              <p role="alert" ref={bringIntoView} style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
                <Icon name="warning-circle" /> {error}
              </p>
            )}

            {said?.at === g.id && (
              <p role="status" data-prizes-said ref={bringIntoView} style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
                {said.text}
              </p>
            )}

            {/* Leadership lives with the flight, not the round: a captain
                leads these people all season. Both pickers only offer the
                flight's own members — the server refuses anyone else, and a
                menu that offers what the server refuses is a lie. */}
            {leadership && g.players.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {(["captain", "vice"] as const).map((role) => (
                  <label key={role} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13 }}>
                    <span className="text-muted">{role === "captain" ? "Captain" : "Vice"}</span>
                    <select
                      className="input"
                      style={{ width: "auto", fontSize: 13, padding: "2px 6px" }}
                      value={(role === "captain" ? g.captainId : g.viceCaptainId) ?? ""}
                      onChange={(e) =>
                        // Reported, not discarded: the server refuses anyone
                        // who is not in this flight, and a `void` call left the
                        // picker showing a captain the club does not have.
                        startTransition(async () => {
                          const res = await setFlightCaptain(g.id, e.target.value || null, role);
                          if (!res.ok) refuse(res.error ?? "Couldn't set that captain.", g.id);
                          else setError("");
                        })
                      }
                    >
                      <option value="">—</option>
                      {g.players.map((pl) => (
                        <option key={pl.id} value={pl.id}>{pl.name}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}

            {/* The tees this division plays from.
                Shown only when the tournament decides tees by flight —
                elsewhere nothing reads a flight's claim, and a control that
                changes no score is worse than no control. Offered on an EMPTY
                flight too, because a club sets its divisions up before it
                fills them. */}
            {byFlightTees && tees.length > 0 && (
              <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13 }}>
                <span className="text-muted">Tees</span>
                <select
                  className="input"
                  aria-label={`Tees for ${g.label}`}
                  style={{ width: "auto", fontSize: 13, padding: "2px 6px" }}
                  value={g.teeId ?? ""}
                  disabled={locked || !canSetTees || pending || teesShutBy !== null}
                  aria-describedby={teesShutBy !== null ? `flight-tees-door-${g.id}` : undefined}
                  onChange={(e) => {
                    setError("");
                    const teeId = e.target.value || null;
                    startTransition(async () => {
                      const what = { sent: { [teesOf(g.id)]: { teeId } }, shown: { [teesOf(g.id)]: { teeId: g.teeId ?? null } } };
                      const res = await seen.press(what, (saw) => setFlightTee(g.id, teeId, { saw }));
                      if (!res.ok) refuse(res.error ?? "Couldn't set those tees.", g.id);
                    });
                  }}
                >
                  <option value="">{defaultTeeName || "The round's tees"}</option>
                  {tees.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
            )}
            {/* Why it is shut, under it, before anybody presses (J12, PR 7b). Not where a lock or a
                role shuts it: the banner says the lock, and a reader with no press needs no reason. */}
            {byFlightTees && tees.length > 0 && teesShutBy !== null && !locked && canSetTees && (
              <span id={`flight-tees-door-${g.id}`} data-testid="flight-tees-door" className="text-muted" style={{ fontSize: 13, lineHeight: 1.45 }}>
                <Icon name="lock-simple" /> {teesShutBy}
              </span>
            )}

            {g.players.length === 0 && (
              <span className="text-muted" style={{ fontSize: 13, fontStyle: "italic" }}>
                Empty — drop a player here
              </span>
            )}

            {g.players.map((pl) => (
              <div
                key={pl.id}
                draggable={!disabled}
                onDragStart={() => setDragging(pl.id)}
                onDragEnd={() => { setDragging(null); setOver(null); }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  padding: "4px 6px",
                  borderRadius: 7,
                  cursor: disabled ? "default" : "grab",
                  opacity: dragging === pl.id ? 0.4 : 1,
                  background: "color-mix(in srgb, var(--color-text) 4%, transparent)",
                }}
              >
                {!disabled && (
                  <Icon name="dots-six-vertical"
                    style={{ fontSize: 13, color: "var(--color-text-muted)" }}
                  />
                )}
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {pl.name}
                </span>
                <span className="text-muted" style={{ fontVariantNumeric: "tabular-nums" }}>{indexLabel(pl)}</span>
                {/* The route that works without a mouse, and the only one that
                    works on a touch screen. */}
                {!disabled && cards.length > 1 && (
                  <select
                    className="input"
                    aria-label={`Move ${pl.name} to another flight`}
                    value={g.id}
                    onChange={(e) => move(pl.id, e.target.value)}
                    style={{ width: 30, minHeight: "var(--tap-min, 22px)", padding: "0 0 0 4px", fontSize: 13, background: "transparent", border: "none" }}
                  >
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                )}
              </div>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}

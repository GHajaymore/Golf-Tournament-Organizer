"use client";
import { useState, type CSSProperties } from "react";
import { askedToJoin, isInNow, TICK_IN_LINE, tickIn } from "@/lib/domain/pot-entry";

type Asker = { id: string; name: string };
const SIZE: CSSProperties = { fontSize: 13, padding: "6px 12px" };
const ONE_CELL: CSSProperties = { gridArea: "1 / 1" };

/**
 * THOSE WHO ASKED TO JOIN A GAME, AND THE CONTROL THAT TICKS EACH IN: the one list for every pot that has one (a side game, a contest,
 * a skins game). Its words are `tickIn`'s, and it carries no money figure (Golf, "Piece D: four more" 2): TourneyHQ records who is in
 * a game and what it is played for; it never takes or moves money.
 *
 * NOBODY MOVES WHILE SHE IS PRESSING (1 Jan 2027). Somebody ticked in keeps his place, exactly as wide, and reads "is in", until the page
 * is opened again. The next name used to move up under the finger, and a second tap put in a player nobody had decided on.
 */
export function AskedToJoin({ asking, inGame, disabled, onTick, describedBy, style }: {
  asking: readonly Asker[];
  /** The ids of those who are in the game as the club holds it. */
  inGame: readonly string[];
  disabled?: boolean;
  onTick: (id: string) => void;
  /** The line that says why the controls are greyed. */
  describedBy?: string;
  style?: CSSProperties;
}) {
  const [held, setHeld] = useState(asking);
  const late = asking.filter((p) => !held.some((h) => h.id === p.id));
  const places = late.length > 0 ? [...held, ...late] : held;
  if (late.length > 0) setHeld(places);
  if (places.length === 0) return null;
  return (
    <div style={style}>
      <span className="card-kicker">{askedToJoin(asking.length)}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
        {places.map((p) => {
          const waits = asking.some((a) => a.id === p.id);
          if (waits || !inGame.includes(p.id)) {
            return (
              <button key={p.id} type="button" className="btn btn-name btn-secondary touch-target" disabled={disabled || !waits} aria-describedby={describedBy} style={SIZE} onClick={() => onTick(p.id)}>
                {tickIn(p.name)}
              </button>
            );
          }
          return (
            <span key={p.id} className="btn btn-name btn-secondary touch-target" style={{ ...SIZE, display: "inline-grid", background: "none", borderColor: "transparent", cursor: "default" }}>
              <span aria-hidden style={{ ...ONE_CELL, visibility: "hidden" }}>{tickIn(p.name)}</span>
              <span style={ONE_CELL}>{isInNow(p.name)}</span>
            </span>
          );
        })}
      </div>
      {/* Its room is kept when nobody is left to tick in, so nothing below it moves up. */}
      <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5, visibility: asking.length > 0 ? undefined : "hidden" }}>
        {TICK_IN_LINE}
      </p>
    </div>
  );
}

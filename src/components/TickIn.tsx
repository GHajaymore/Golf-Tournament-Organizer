"use client";
import { useState, type CSSProperties } from "react";
import { askedToJoin, isInNow, isOutNow, OUT_LINE, TICK_IN_LINE, tickIn } from "@/lib/domain/pot-entry";

type Asker = { id: string; name: string };
const SIZE: CSSProperties = { fontSize: 13, padding: "6px 12px" };
const ONE_CELL: CSSProperties = { gridArea: "1 / 1" };

/**
 * THOSE WHO ASKED TO JOIN A GAME, AND THE CONTROL THAT TICKS EACH IN: the one list for every pot that has one (a side game, a contest,
 * a skins game). Its words are `tickIn`'s, and it carries no money figure (Golf, "Piece D: four more" 2): TourneyHQ records who is in
 * a game and what it is played for; it never takes or moves money.
 *
 * NOBODY MOVES WHILE SHE IS PRESSING (1 Jan 2027). Somebody ticked in keeps his place, exactly as wide, and reads "is in", until the page
 * is opened again. The next name used to move up under the finger, and a second tap put in a player nobody had decided on. Somebody
 * taken out again reads "is out", and why: his name is not down any more, so the club would refuse a tick here.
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
  const waiting = (p: Asker) => asking.some((a) => a.id === p.id);
  const out = places.some((p) => !waiting(p) && !inGame.includes(p.id));
  return (
    <div style={style}>
      <span className="card-kicker">{askedToJoin(asking.length)}</span>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
        {places.map((p) => {
          if (waiting(p)) {
            return (
              <button key={p.id} type="button" className="btn btn-name btn-secondary touch-target" disabled={disabled} aria-describedby={describedBy} style={SIZE} onClick={() => onTick(p.id)}>
                {tickIn(p.name)}
              </button>
            );
          }
          return (
            <span key={p.id} className="btn btn-name btn-secondary touch-target" style={{ ...SIZE, display: "inline-grid", background: "none", borderColor: "transparent", cursor: "default" }}>
              <span aria-hidden style={{ ...ONE_CELL, visibility: "hidden" }}>{tickIn(p.name)}</span>
              <span style={ONE_CELL}>{inGame.includes(p.id) ? isInNow(p.name) : isOutNow(p.name)}</span>
            </span>
          );
        })}
      </div>
      {/* Its room is kept when nobody is left to tick in, so nothing below it moves up. */}
      <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0", lineHeight: 1.5, visibility: asking.length > 0 || out ? undefined : "hidden" }}>
        {asking.length > 0 || !out ? TICK_IN_LINE : ""} {out ? OUT_LINE : ""}
      </p>
    </div>
  );
}

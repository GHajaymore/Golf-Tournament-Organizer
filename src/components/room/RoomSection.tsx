"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { useRoom } from "./RoomCard";

/** A heading between a room's lines, and what they come to at its right: "Conditions of play", "All standard". */
export function RoomHeading({ title, says }: { title: string; says: string }) {
  return (
    <div className="r-heading">
      <h2>{title}</h2>
      <span>{says}</span>
    </div>
  );
}

/**
 * A quiet press between a room's lines: "Add a round", "Show all 10 rounds". With `row` it opens that line, and it is where the keyboard
 * comes back to when the line is closed again, because the line itself has gone.
 */
export function RoomPress({ row, onPress, children }: { row?: string; onPress?: () => void; children: ReactNode }) {
  const room = useRoom();
  const press = useRef<HTMLButtonElement>(null);
  const { backTo } = room;
  useEffect(() => {
    if (row !== undefined && backTo === row) press.current?.focus();
  }, [backTo, row]);
  return (
    <div className="r-quiet">
      <button ref={press} type="button" className="r-press" onClick={() => (row !== undefined ? room.openRow(row) : onPress?.())}>
        {children}
      </button>
    </div>
  );
}

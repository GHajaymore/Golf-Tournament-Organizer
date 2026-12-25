"use client";
import { useState } from "react";
import { NAMES_IN_SIGHT, type NamesSay } from "@/lib/domain/left-out-words";

/**
 * A sentence with names in it, ten in sight and a press for the rest (Golf Product Lead, 24 Dec 2026, 4b): a club that renumbered has
 * two hundred, and the sentence after them says what to do. The press stands where the names stop, so ten never read as all of them.
 * Any name may break: it is as long as somebody typed it, on a 320 px phone.
 */
export function NamesSaid({ say }: { say: NamesSay }) {
  const [all, setAll] = useState(false);
  const short = !all && say.names.length > NAMES_IN_SIGHT;
  return (
    <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
      {say.lead}
      {(short ? say.names.slice(0, NAMES_IN_SIGHT) : say.names).join(", ")}
      {short && (
        <>
          {" "}
          <button type="button" className="btn btn-secondary" style={{ fontSize: 13, padding: "2px 10px" }} onClick={() => setAll(true)}>
            {`Show all ${say.names.length} names`}
          </button>
        </>
      )}
      {say.tail}
    </div>
  );
}

"use client";
import { createContext, useContext, useState, type ReactNode } from "react";
import { bringIntoView } from "@/lib/bring-into-view";

/**
 * WHAT DELETING A ROUND DID, SAID AFTER ITS CARD HAS GONE (review of 24 Dec 2026, F3).
 *
 * A round deleted may make the cut that was waiting on it, and that may draw a published knockout again. Every other press says so
 * where it was pressed; this one's place goes with the round. So the words are held above the rounds, until the next delete.
 */
const Told = createContext<(said: string) => void>(() => {});

/** For the two delete presses: hand on what the server said, "" where it said nothing. */
export const useRemovedSaid = () => useContext(Told);

export function RemovedSaid({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState("");
  return (
    <Told.Provider value={setSaid}>
      {said && (
        <p role="status" data-removed-said="" ref={bringIntoView} style={{ fontSize: 14, margin: "0 0 12px" }}>
          The round is deleted. {said}
        </p>
      )}
      {children}
    </Told.Provider>
  );
}

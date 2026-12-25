"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { bringIntoView } from "@/lib/bring-into-view";

/**
 * WHAT A PLAYER'S REPORT SAID, WHERE THE RESULT THAT ANSWERED IT WAS PRESSED (Golf Product Lead, 24 Dec 2026, sixteenth sheet).
 *
 * The words are the club's own (`reportAnswered`, `services/knockout-result.ts`); a screen only shows them, after its own yes. They stay
 * through the refresh that follows the save, and until the next answer to any press on that screen, a reload, or leaving it.
 *
 * ONE PLACE A SCREEN. Score entry's list is one component and keeps them itself. The Bracket's presses are in several (the reports to
 * approve, To play, the draw with its margins, Check the draw, a flight's only player), and the draw is off the page while To play is
 * up, so its page holds the one place round all of them (`HoldsTheLastAnswer`).
 *
 * ITS SET-UP PRESSES TOO (second addendum, G1): the flights, the arrangement, the play-by dates, and the round opened or closed again for a
 * player disqualified in the draw. One of them can make the draw again, and these words would then be of a tie that is not in it. Each
 * takes them down when it is answered, a yes or a refusal; on a screen that has no such place it takes down nothing.
 */
type LastAnswer = { words: string; answered: (words: string) => void };
const TheLastAnswer = createContext<LastAnswer | null>(null);

export function HoldsTheLastAnswer({ children }: { children: ReactNode }) {
  const [words, answered] = useState("");
  const last = useMemo<LastAnswer>(() => ({ words, answered }), [words]);
  return <TheLastAnswer.Provider value={last}>{children}</TheLastAnswer.Provider>;
}

/** The page's one place; or, on a screen that has none round it, the asker's own. `answered("")`: the last answer said nothing of a report. */
export function useLastAnswer(): LastAnswer {
  const page = useContext(TheLastAnswer);
  const [words, answered] = useState("");
  return page ?? { words, answered };
}

export function ReportAnswered({ words, margin = 0 }: { words: string; margin?: string | number }) {
  if (!words) return null;
  return (
    <p key={words} role="status" data-report-answered="" style={{ margin, minWidth: 0, color: "var(--color-text)", fontSize: 15, lineHeight: 1.5, overflowWrap: "anywhere" }} ref={bringIntoView}>
      {words}
    </p>
  );
}

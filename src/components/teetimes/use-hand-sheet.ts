"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveTeeSheet } from "@/app/actions/tee-sheet";
import { sameSheet, type TeeSheet } from "@/lib/domain/tee-sheet";
import { inWords } from "@/lib/press-in-words";

const A_PUT = { not: "Not saved", nothingTyped: true };

/**
 * THE SHEET SHE IS MAKING BY HAND, AND ITS SAVES. Every change is saved as it is made, one save at a time: what is pressed while one is
 * out waits for its answer and goes with the next. Each save names the sheet it was made over, so another desk's is never written over:
 * it is refused, the stored sheet is shown, and the sentence says so.
 *
 * A save whose answer was lost may have been stored. So "Try again" sends that same sheet first, which the server knows for its own, and
 * only then what she has done since.
 *
 * `hold`: a list of names is open, so a sheet another desk saved waits (`behind`) and moves nothing under her finger.
 * `told`: a refusal is the screen's too, because these groups go where another desk has published the sheet.
 */
export function useHandSheet(stageId: string, stored: TeeSheet, hold: boolean, told: (says: string) => void) {
  const router = useRouter();
  const [base, setBase] = useState(stored);
  const [mine, setMine] = useState<TeeSheet | null>(null);
  const [out, setOut] = useState<{ sheet: TeeSheet; kept: boolean } | null>(null);
  const [refused, setRefused] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, start] = useTransition();

  // The page has been read again with another sheet on it: ours, come back stored, or somebody else's.
  if (stored.savedAt !== base.savedAt) {
    const ours = !!out?.kept && sameSheet(stored.groups, out.sheet.groups);
    if (ours || out?.kept || (!out && !mine && (!hold || refused))) {
      setBase(stored);
      setOut(null);
      setRefused(false);
      if (!ours || mine === out?.sheet) setMine(null);
      if (out && !ours) setProblem("Somebody else changed this sheet. Look again and choose.");
    }
  }

  const send = (sheet: TeeSheet) => {
    setOut({ sheet, kept: false });
    setProblem("");
    start(async () => {
      const res = await inWords(() => saveTeeSheet(stageId, sheet, false, base.savedAt, true), A_PUT);
      if (res.ok) return setOut({ sheet, kept: true });
      setProblem(res.error ?? "Couldn’t save the sheet.");
      // No answer, or no signal: it stays as she made it, and is sent again.
      if ("failed" in res) return;
      told(res.error ?? "");
      setOut(null);
      setMine(null);
      setRefused(true);
      router.refresh();
    });
  };
  useEffect(() => {
    if (mine && !out) send(mine);
  });
  const waiting = !!mine || !!out;
  useEffect(() => {
    if (!waiting) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [waiting]);

  return {
    sheet: mine ?? base,
    change: (sheet: TeeSheet) => {
      setMine(sheet);
      told("");
      if (!out || out.kept || busy) setProblem("");
    },
    problem,
    setProblem,
    /** Something she did is not known to be stored yet. */
    waiting,
    /** The save that failed, sent again. Null while none has. */
    again: out && !out.kept && !busy ? () => send(out.sheet) : null,
    behind: stored.savedAt !== base.savedAt && !out,
  };
}

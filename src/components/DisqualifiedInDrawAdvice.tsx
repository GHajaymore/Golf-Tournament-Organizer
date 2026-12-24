"use client";
import { useState } from "react";
import { setRoundClosed } from "@/app/actions/tournament";
import { bringIntoView } from "@/lib/bring-into-view";
import type { DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import { Icon } from "./Icon";
import { useLastAnswer } from "./ReportAnswered";
import { RoundCloseAsk } from "./RoundCloseAsk";
import { useAction } from "./useAction";

/**
 * A DISQUALIFIED PLAYER STILL IN THE DRAW (G1 addendum, 13 Dec 2026): the two answers in words, and one button for the one
 * that needs a press. It re-opens the qualifying round and then closes it, so a Sunday night ruling is put right where it
 * was made. Beside the Disqualify press and on the Bracket; leaving it alone is the other answer, so it nags nowhere.
 */
export function DisqualifiedInDrawAdvice({ rows, card = false }: { rows: DisqualifiedInDraw[]; /** Drawn on its own, with a heading: the Bracket. */ card?: boolean }) {
  const { pending, error, setError, startTransition } = useAction();
  /** What this press left the round as; null until there is one, and then the round is as it was read. */
  const [opened, setOpened] = useState<boolean | null>(null);
  const [asking, setAsking] = useState("");
  /** What closing it did to the draw. The player is out of it then, so this outlives his row. */
  const [done, setDone] = useState("");
  /** What opening it said: that no knockout result can be recorded until it is closed again. */
  const [waits, setWaits] = useState("");
  const last = useLastAnswer();
  const round = rows.find((r) => r.round)?.round ?? null;
  const open = opened ?? round?.open ?? false;

  const press = (shut: boolean, confirmUnsigned = false) =>
    startTransition(async () => {
      if (!round) return;
      setError("");
      setAsking("");
      const res = await setRoundClosed(round.stageId, shut, confirmUnsigned);
      last.answered("");
      if (res.needsUnsignedConfirm) setAsking(res.error ?? "");
      else if (!res.ok) setError(res.error ?? "Couldn't save that.");
      else {
        setOpened(!shut);
        setWaits(shut ? "" : (res.said ?? ""));
        if (shut) setDone(res.said || `${round.name} is closed. The draw has not changed.`);
      }
    });

  if (rows.length === 0 && !done) return null;
  const words = { fontSize: 14, margin: 0, lineHeight: 1.55, overflowWrap: "anywhere" } as const;
  const inside = done ? (
    <p role="status" style={{ ...words, fontWeight: 600 }}>
      {done}
    </p>
  ) : (
    <>
      {rows.map((r) => (
        <p key={r.playerId} role="status" style={words}>
          {r.said}
        </p>
      ))}
      {waits && (
        <p role="status" style={{ ...words, fontWeight: 600 }}>
          {waits}
        </p>
      )}
      {round && !asking && (
        <div>
          <button type="button" className="btn btn-name btn-secondary touch-target" disabled={pending} onClick={() => press(open)}>
            <Icon name={open ? "check-circle" : "arrow-counter-clockwise"} /> {open ? `Close ${round.name}` : `Reopen ${round.name}`}
          </button>
        </div>
      )}
      {asking && <RoundCloseAsk question={asking} pending={pending} onClose={() => press(true, true)} onKeepOpen={() => setAsking("")} />}
      {error && (
        <p className="form-error" role="alert" ref={bringIntoView}>
          <Icon name="warning-circle" /> {error}
        </p>
      )}
    </>
  );
  return card ? (
    <section className="card elev-sm" style={{ marginBottom: 20, gap: 10 }} aria-labelledby="disqualified-in-draw">
      <h2 id="disqualified-in-draw" className="card-title" style={{ fontSize: 16, margin: 0 }}>
        Disqualified, and in the draw
      </h2>
      {inside}
    </section>
  ) : (
    <div data-disqualified-in-draw="" style={{ display: "grid", gap: 10, minWidth: 0 }}>
      {inside}
    </div>
  );
}

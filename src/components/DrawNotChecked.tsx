"use client";
import { useState } from "react";
import { checkTheDraw } from "@/app/actions/knockout-results";
import { bringIntoView } from "@/lib/bring-into-view";
import { CHECK_THE_DRAW, DRAW_OWED_WORDS } from "@/lib/domain/bracket";
import { Icon } from "./Icon";
import { useLastAnswer } from "./ReportAnswered";
import { inWords, useAction } from "./useAction";

const WORDS = { margin: 0, fontSize: 14, lineHeight: 1.5, overflowWrap: "anywhere" } as const;

/**
 * A DRAW NOBODY HAS CHECKED AGAINST THE LATEST SCORES (Golf Product Lead, 23 Dec 2026): one line and one press at the top of the
 * Committee's Bracket, the sheet the players are sent out from. The page draws it for staff, and hands it nothing on a completed
 * tournament.
 *
 * `owed` is which mark it is, not only whether there is one. Answered, the line and its button give way to the answer, which is
 * kept while this screen is open; a later mark is another question, and takes the answer's place.
 */
export function DrawNotChecked({ owed }: { owed: string | null }) {
  const { pending, error, setError, startTransition } = useAction();
  const [answer, setAnswer] = useState<{ to: string; said: string } | null>(null);
  const last = useLastAnswer();
  const asks = owed !== null && owed !== answer?.to;
  if (!asks && !answer) return null;

  const press = () =>
    startTransition(async () => {
      setError("");
      const res: Awaited<ReturnType<typeof checkTheDraw>> = await inWords(() => checkTheDraw());
      last.answered("");
      if (res.ok) setAnswer({ to: owed ?? "", said: res.said ?? "" });
      else setError(res.error ?? "Couldn't save that.");
    });

  return (
    <div
      data-draw-not-checked=""
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
        minWidth: 0,
        margin: "0 0 20px",
        padding: "10px 12px",
        borderRadius: "var(--radius-md)",
        background: "color-mix(in srgb, var(--color-warning) 14%, transparent)",
      }}
    >
      {asks ? (
        <>
          <p style={WORDS}>
            <Icon name="warning-circle" /> {DRAW_OWED_WORDS}
          </p>
          <button type="button" className="btn btn-name btn-secondary touch-target" disabled={pending} onClick={press}>
            {CHECK_THE_DRAW}
          </button>
          {error && (
            <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
              {error}
            </p>
          )}
        </>
      ) : (
        <p role="status" style={WORDS}>
          {answer?.said}
        </p>
      )}
    </div>
  );
}

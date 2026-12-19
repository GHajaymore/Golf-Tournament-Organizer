"use client";
import { useState, useTransition } from "react";
import { reworkSideAllowance } from "@/app/actions/teams";
import { REWORK_PRESS } from "@/lib/domain/best-ball-side-rework";
import { bringIntoView } from "@/lib/bring-into-view";
import { RescoreWarning } from "./RescoreWarning";
import { useCaughtUp } from "./useAction";

/**
 * A BEST BALL SIDE THAT KEEPS ANOTHER FIGURE, ON ITS ROW OF TEAMS & PAIRS (Golf Pro check of 10 Dec 2026, owed items
 * 1 and 2; F-1515-2): the one line saying so (`sideReworkLinesFor`), and where the press would be taken, the press.
 *
 * The press asks first, in the one inline question every re-score uses (`RescoreWarning`): the server's headline,
 * both figures and this side's cards. A refusal is said here, under the side it is about. Once made, the screen is
 * drawn again and the line is gone, because the two figures agree, so what was done is handed up (`onDone`) and said
 * by the side's card, which stays.
 */
export function SideAllowanceRework({
  teamId,
  stageId,
  line,
  offered,
  onDone,
}: {
  teamId: string;
  stageId: string;
  /** The line, from the server: the kept figure, the shape's, and the way out where `offered`. */
  line: string;
  /** Whether the press is drawn: staff, a round neither finished nor refused, a tournament not completed. */
  offered: boolean;
  /** What was done, said by the side's card: this line is gone once the figures agree. */
  onDone: (text: string) => void;
}) {
  const [pending, startTransition] = useTransition();
  const caughtUp = useCaughtUp();
  const [ask, setAsk] = useState<{ cards: number; headline: string; says: string; confirmLabel: string; keepLabel: string } | null>(null);
  const [refused, setRefused] = useState("");

  const press = (force: boolean) => {
    setRefused("");
    startTransition(async () => {
      const res = caughtUp(await reworkSideAllowance(teamId, stageId, force));
      if (res.needsConfirm) {
        setAsk({
          cards: res.cards ?? 1,
          headline: res.headline ?? "Re-work this side?",
          says: res.says ?? "",
          confirmLabel: res.confirmLabel ?? "Re-work it",
          keepLabel: res.keepLabel ?? "the figure it holds",
        });
        return;
      }
      setAsk(null);
      if (res.ok) onDone(res.done ?? "");
      else setRefused(res.error ?? "That didn't save.");
    });
  };

  return (
    <div data-side-rework="" style={{ display: "grid", gap: 6 }}>
      <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.45 }}>
        {line}
      </p>
      {offered && !ask && (
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => press(false)}>
          {REWORK_PRESS}
        </button>
      )}
      {ask && (
        <RescoreWarning
          cards={ask.cards}
          headline={ask.headline}
          consequence={ask.says}
          confirmLabel={ask.confirmLabel}
          keepLabel={ask.keepLabel}
          pending={pending}
          onConfirm={() => press(true)}
          onCancel={() => setAsk(null)}
        />
      )}
      {refused && (
        <p role="alert" ref={bringIntoView} className="form-error" style={{ fontSize: 13, margin: 0 }}>
          {refused}
        </p>
      )}
    </div>
  );
}

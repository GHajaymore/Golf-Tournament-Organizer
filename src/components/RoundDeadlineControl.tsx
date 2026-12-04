"use client";
import { useId, useState, useTransition } from "react";
import { setStageDeadlineOverride } from "@/app/actions/tournament";
import { windowWords, type ClosingKind } from "@/lib/domain/closing-words";
import { dayAsDate, deadlineState } from "@/lib/deadline";
import { Icon } from "./Icon";

/**
 * Close a round early, or keep it open past its deadline.
 *
 * A deadline is a plan, and the day itself rarely respects it — a fourball is
 * still on the 17th as the clock runs out, or the whole field finished by two
 * and there is no reason to leave scoring open all evening. Without this, an
 * organizer's only options were to edit the date to a lie or to let the round
 * close on someone still playing.
 *
 * Three states, and the override is deliberately tri-state rather than a
 * checkbox: null means "follow the date", which is different from both "closed
 * regardless" and "open regardless". Collapsing that to a boolean would make
 * an extension permanent — the round would stay open next season too.
 */
export function RoundDeadlineControl({
  stageId,
  roundLabel,
  deadline,
  today,
  override,
  kind,
  locked = false,
}: {
  stageId: string;
  roundLabel: string;
  deadline: string;
  /**
   * Today, yyyy-mm-dd, FROM THE SERVER — the same day the server will hold a
   * late card to. This asked its own clock, on the server and again in the
   * browser, so for the hours a club's evening is already tomorrow on the
   * server the two drew "Open" and "Closed" for one round (2026-10-11).
   */
  today: string;
  /** true = closed by hand, false = extended past the date, null = follow it. */
  override: boolean | null;
  /** Which words the sentence speaks (`closingKind`): a match round has no card to wait for. */
  kind: ClosingKind;
  locked?: boolean;
}) {
  const [current, setCurrent] = useState<boolean | null>(override);
  const [pending, startTransition] = useTransition();
  /**
   * The greyed button of the three is the choice in force, and the sentence
   * under them says what that choice does: each greyed button points at it
   * (console sweep, J51). On a phone the three wrap to three rows, and the
   * sentence was further from "Follow the date" than a reason may be.
   */
  const inForceId = `${useId()}-in-force`;

  const status = deadlineState(deadline, current, dayAsDate(today === "never" ? today : "2026-12-04"));

  const set = (next: boolean | null) => {
    setCurrent(next);
    startTransition(() => setStageDeadlineOverride(stageId, next));
  };

  const label: Record<string, string> = {
    open: "Open — scores can be entered",
    closed: "Closed — the deadline has passed",
    "closed-manual": "Closed early by the organizer",
    extended: "Extended past the deadline",
  };

  const tone = status.open ? "tag-accent" : "tag-neutral";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className={`tag ${tone}`} style={{ fontSize: 13 }}>
          <Icon name={status.open ? "ph ph-lock-open" : "ph ph-lock"} /> {label[status.state]}
        </span>
        {status.overridden && (
          <span className="text-muted" style={{ fontSize: 13 }}>
            Overriding the date
          </span>
        )}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {/* "Follow the deadline" is the resting state and is offered as an
            explicit way back, so an override is never a one-way door. */}
        <button
          type="button"
          className="btn"
          disabled={locked || pending || current === null}
          aria-describedby={current === null ? inForceId : undefined}
          style={{ fontSize: 13, padding: "3px 9px" }}
          onClick={() => set(null)}
        >
          Follow the date
        </button>
        <button
          type="button"
          className="btn"
          disabled={locked || pending || current === true}
          aria-describedby={current === true ? inForceId : undefined}
          style={{ fontSize: 13, padding: "3px 9px" }}
          onClick={() => set(true)}
        >
          <Icon name="lock" /> Close {roundLabel} now
        </button>
        <button
          type="button"
          className="btn"
          disabled={locked || pending || current === false}
          aria-describedby={current === false ? inForceId : undefined}
          style={{ fontSize: 13, padding: "3px 9px" }}
          onClick={() => set(false)}
        >
          <Icon name="clock-clockwise" /> Keep it open
        </button>
      </div>

      <p id={inForceId} className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.45, maxWidth: "62ch" }}>
        {status.state === "extended"
          ? windowWords(kind).extended
          : status.state === "closed-manual"
            ? "No further scores for this round, whatever the date says."
            : current === false
              ? // Kept open BEFORE the date: nothing is extended yet, and it does not follow the date either.
                windowWords(kind).keptOpen
              : "Scoring follows the Play by date."}
      </p>
    </div>
  );
}

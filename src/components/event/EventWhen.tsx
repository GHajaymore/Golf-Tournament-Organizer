"use client";
import { useId } from "react";
import { eventWords } from "@/lib/domain/event-words";
import { useGolfRegister } from "@/components/GolfTermsProvider";
import { yearCheck } from "@/lib/domain/day-year-check";
import { Icon } from "../Icon";

/**
 * WHEN IT IS PLAYED: both date blocks as they were. Lifted out of `EventSetupClient` (R3-1), no
 * behaviour change; Event (R3) mounts it and merges the two Saves. The draft and the dates' own
 * Save stay in the caller, which is where `setTournamentDates` is called.
 */
export function EventWhen({
  playKind,
  label,
  startOn,
  endOn,
  tentative,
  dirty,
  saving,
  onStart,
  onEnd,
  onTentative,
  onSaveDates,
  said = null,
  today,
  kept,
  stays,
}: {
  playKind: string;
  /** The dates as a sentence, derived from them — never typed. */
  label: string;
  startOn: string;
  endOn: string;
  tentative: boolean;
  /** The dates differ from what is stored: their own Save is offered. */
  dirty: boolean;
  saving: boolean;
  onStart: (v: string) => void;
  onEnd: (v: string) => void;
  onTentative: (v: boolean) => void;
  /** The dates' own Save, or null where the screen has ONE Save for everything (Event, R3). */
  onSaveDates: (() => void) | null;
  /** What the dates' own Save answered, said under it: a refusal, or what happened to the rounds. */
  said?: { refused: boolean; words: string } | null;
  /** The club's day, passed in: a day long gone is asked about (`yearCheck`), never refused. */
  today: string;
  /** The days the event already holds: only a day the person picked is asked about. */
  kept: { start: string; end: string };
  /** What does not move with the days (`datesStayBehindWords`), "" when there is nothing to name: said beside the press, only once the days are changed. */
  stays: string;
}) {
  const register = useGolfRegister();
  const words = eventWords(playKind, register);
  const fid = useId();
  const askFirst = yearCheck({ today, day: startOn, kept: kept.start });
  const askLast = yearCheck({ today, day: endOn, kept: kept.end });
  return (
    <div className="pair-grid">
      <div className="field">
        <label htmlFor={`${fid}-start`}>
          {words.kind} dates{" "}
          {!label.trim() && <span style={{ color: "var(--color-accent-200)" }}>· required to publish</span>}
        </label>
        {/* `minWidth: 0` on the inputs, not just `flex: 1`. A native date input's intrinsic minimum is
            its own chrome, and a flex item will not shrink below that unless it is told it may. */}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input id={`${fid}-start`} aria-label="Tournament dates, first day" className="input" type="date" value={startOn} onChange={(e) => onStart(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <span className="text-muted">–</span>
          <input aria-label="Tournament dates, last day" className="input" type="date" value={endOn} min={startOn || undefined} onChange={(e) => onEnd(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
        </div>
        {(askFirst || askLast) && (
          <p role="status" data-year-check style={{ fontSize: 14, margin: "4px 0 0", color: "var(--color-text)" }}>
            {askFirst && askLast ? `First and last day: ${askFirst}` : askFirst ? `First day: ${askFirst}` : `Last day: ${askLast}`}
          </p>
        )}
        {stays && (startOn !== kept.start || endOn !== kept.end) && (
          <p data-dates-stay-behind style={{ fontSize: 14, margin: "4px 0 0", color: "var(--color-text)" }}>{stays}</p>
        )}
        {label && <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }}>{label}</p>}
        {/* TENTATIVE IS A REAL ANSWER (2026-09-19). A club fixes its calendar months before it fixes a
            tee time; this is how a club gives dates honestly before they are settled. */}
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, fontSize: 13, minHeight: 44 }}>
          <input
            type="checkbox"
            checked={tentative}
            onChange={(e) => onTentative(e.target.checked)}
          />
          These dates are tentative
        </label>
        {/* ITS OWN SAVE, because the dates outlive the setup lock. A tentative date becomes a fixed one
            weeks later, by which time the tournament is live and `saveEvent` refuses every field on
            this screen. `setTournamentDates` is not behind the lock, for the reason written beside it. */}
        {dirty && onSaveDates !== null && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={saving}
              onClick={onSaveDates}
            >
              <Icon name="check" /> {saving ? "Saving…" : "Save dates"}
            </button>
            {/* SAYS THEY ARE NOT SAVED, because they are not (found 2026-09-26): the line shows only
                while the dates differ from what is stored. */}
            <span className="text-muted" style={{ fontSize: 13 }}>
              Not saved yet. Dates have their own Save, so they can still be changed after publishing.
            </span>
          </div>
        )}
        {said && (
          <p
            className={said.refused ? "form-error" : undefined}
            role={said.refused ? "alert" : "status"}
            data-dates-said
            style={{ margin: "6px 0 0", ...(said.refused ? {} : { fontSize: 13 }) }}
          >
            {said.words}
          </p>
        )}
      </div>
    </div>
  );
}

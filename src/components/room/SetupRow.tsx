"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { MARK_WORDS } from "@/components/setup/SetupField";
import type { DefaultOf, Mark } from "@/lib/domain/setup-field";
import { useRoom } from "./RoomCard";
import { RoomState, type WayOut } from "./RoomState";

/**
 * ONE ANSWER ON A SET-UP CARD (design C, RD-03): what it is, the answer, where the answer came from, and one Change.
 *
 * Change opens the editor inside the row. The card holds which row is open (`useRoom`), so opening this one closes the last.
 *
 * It writes no rule. `mark` is `markOf`'s answer for the same `value` and `dflt` (`setup-field.ts`): what launch refuses is
 * the machine's to say. What the row works out is only which of five shapes to draw (`rowStateOf`).
 */
export type RowState = "standard" | "changed" | "answered" | "asks" | "locked";

/**
 *   locked    the machine holds it: the reason and the way out, no Change
 *   asks      nothing answered yet: one plain question, and nothing chosen for them
 *   standard  the answer is the app's proposal: its source is on the row
 *   changed   the answer is their own where the app proposed another: the way back is offered
 *   answered  the answer is their own and the app proposed none
 */
export function rowStateOf(value: string, mark: Mark | null, dflt: DefaultOf | null, locked: boolean): RowState {
  if (locked) return "locked";
  if (value.trim() === "") return "asks";
  if (dflt === null) return "answered";
  return mark === "default" || value === dflt.value ? "standard" : "changed";
}

export interface SetupRowProps {
  /** Names this row to the card. The dock's `saves` uses the same id. */
  id: string;
  label: string;
  /** What the field holds, as the text `markOf` was given. "" is no answer. */
  value: string;
  /** The answer as it is read, when that is more than `value`. */
  answer?: ReactNode;
  mark: Mark | null;
  /** The app's proposal and its source ("your club's standard"), or null when it proposes none. */
  dflt: DefaultOf | null;
  /** The question a row with no answer asks. */
  ask?: string;
  /** Why it cannot be changed, in the machine's words, and the way out; null when it can be. */
  locked?: { reason: string; wayOut: WayOut | null } | null;
  /** The control, drawn only while the row is open. Null when the answer is not changed here. */
  editor: ReactNode;
  /** Puts the proposal back. Null when there is none to go back to. */
  onUseStandard: (() => void) | null;
}

export function SetupRow({ id, label, value, answer, mark, dflt, ask = "Not set", locked = null, editor, onUseStandard }: SetupRowProps) {
  const room = useRoom();
  const editorId = useId();
  const state = rowStateOf(value, mark, dflt, locked !== null);
  const editable = locked === null && editor !== null;
  const open = editable && room.open === id;
  const editorBox = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // The keyboard and the screen reader follow the press: into the editor, and back to Change when it closes. Not back when
  // another row's editor took its place: the focus is that row's.
  const nothingOpen = room.open === null;
  useEffect(() => {
    if (open && !wasOpen.current) editorBox.current?.focus();
    if (!open && wasOpen.current && nothingOpen) change.current?.focus();
    wasOpen.current = open;
  }, [open, nothingOpen]);

  const press = open ? "Close" : state === "asks" ? "Choose" : "Change";
  return (
    <div className={`r-row${open ? " is-open" : ""}`} data-setup-row={id} data-row-state={state}>
      <span className="c-lab">{label}</span>
      <div className="r-said">
        {state === "asks" ? (
          <span className="r-ask">{ask}</span>
        ) : (
          <>
            <span className="r-answer">{answer ?? value}</span>
            {state === "standard" && dflt && <span className="r-source">{` · ${dflt.source}`}</span>}
            {state === "changed" && <span className="r-source">{" · Changed for this event"}</span>}
          </>
        )}
        {state !== "locked" && (mark === "required" || mark === "required-before-launch") && (
          <span className="r-mark" data-mark={mark}>
            {MARK_WORDS[mark]}
          </span>
        )}
        {locked && <RoomState kind="locked" says={locked.reason} wayOut={locked.wayOut} />}
        {state === "changed" && editable && onUseStandard && (
          <button type="button" className="r-link" onClick={onUseStandard} aria-label={`Use the standard for ${label}: ${dflt?.value}`}>
            Use the standard
          </button>
        )}
      </div>
      {editable && (
        <button
          ref={change}
          type="button"
          className="r-link r-change"
          aria-expanded={open}
          aria-controls={open ? editorId : undefined}
          aria-label={`${press} ${label}`}
          onClick={() => room.toggle(id)}
        >
          {press}
        </button>
      )}
      {open && (
        <div ref={editorBox} id={editorId} className="r-editor" role="group" aria-label={label} tabIndex={-1}>
          {editor}
        </div>
      )}
    </div>
  );
}

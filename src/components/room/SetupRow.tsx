"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { MARK_WORDS } from "@/components/setup/SetupField";
import type { DefaultOf, Mark } from "@/lib/domain/setup-field";
import { useRoom, type Room } from "./RoomCard";

/**
 * ONE ANSWER ON A SET-UP CARD (design C, RD-03; measures RD-01): what it is, the answer, where the answer came from under it,
 * and one Change.
 *
 * Change opens the editor inside the row, and the question takes the answer's place. The card holds which row is open
 * (`useRoom`), so opening this one closes the last. Save and Cancel are the dock's.
 *
 * It writes no rule. `mark` is `markOf`'s answer for the same `value` and `dflt` (`setup-field.ts`): what launch refuses is
 * the machine's to say. What the row works out is only which shape to draw (`rowStateOf`).
 */
export type RowState = "standard" | "changed" | "answered" | "asks" | "unset" | "locked";

/**
 *   locked    fixed: a lock and the word where Change was. The reason is the card's one `lockNote`
 *   asks      nothing answered, and the app has a question: lit, and nothing chosen for them
 *   unset     nothing answered, and nobody is waiting for it
 *   standard  the answer is the app's proposal: its source is under it
 *   changed   the answer is their own where the app proposed another: the way back is offered
 *   answered  the answer is their own and the app proposed none
 */
export function rowStateOf(value: string, mark: Mark | null, dflt: DefaultOf | null, asking: boolean, locked: boolean): RowState {
  if (locked) return "locked";
  if (value.trim() === "") return asking ? "asks" : "unset";
  if (dflt === null) return "answered";
  return mark === "default" || value === dflt.value ? "standard" : "changed";
}

/** A source is kept as it reads inside a sentence ("your club's standard"); here it starts one. */
const opening = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Where the keyboard goes in an editor: the chosen answer, or the first one. */
const firstControl = (box: HTMLElement) => box.querySelector<HTMLElement>("input:checked") ?? box.querySelector<HTMLElement>("input,select,textarea,button") ?? box;

export interface SetupRowProps {
  /** Names this row to the card: the key of its `saves`. */
  id: string;
  label: string;
  /** What the field holds, as the text `markOf` was given. "" is no answer. */
  value: string;
  /** The answer as it is read, when that is more than `value` ("White for men, Red for women"). */
  answer?: ReactNode;
  /** A fact under the answer that is not its source ("Entries close Fri 18 Dec"). */
  detail?: string;
  mark: Mark | null;
  /** The app's proposal and its source, or null when it proposes none. */
  dflt: DefaultOf | null;
  /** What the row asks: in the answer's place while it is open, and lit while there is no answer. */
  question?: string;
  locked?: boolean;
  /** The control, drawn only while the row is open. Null when the answer is not changed here: no Change is drawn. */
  editor: ReactNode;
  /** Puts the proposal back and saves it at once. Null when there is none to go back to. */
  onUseStandard: ((room: Room) => void) | null;
}

export function SetupRow({ id, label, value, answer, detail, mark, dflt, question, locked = false, editor, onUseStandard }: SetupRowProps) {
  const room = useRoom();
  const editorId = useId();
  const state = rowStateOf(value, mark, dflt, question !== undefined, locked);
  const editable = !locked && editor !== null;
  const open = editable && room.open === id;
  const editorBox = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // The keyboard and the screen reader follow the press: to the chosen answer, and back to Change when the row closes. Not
  // back when another row took its place: the focus is that row's. A row open on arrival is focused by the card's word.
  const nothingOpen = room.open === null;
  const focusOnArrival = useRef(open && room.focusOnArrival);
  useEffect(() => {
    if (open && (!wasOpen.current || focusOnArrival.current) && editorBox.current) firstControl(editorBox.current).focus();
    if (!open && wasOpen.current && nothingOpen) change.current?.focus();
    focusOnArrival.current = false;
    wasOpen.current = open;
  }, [open, nothingOpen]);

  const under = [state === "standard" && dflt ? opening(dflt.source) : null, detail].filter(Boolean).join(". ");
  const needed = !locked && (mark === "required" || mark === "required-before-launch") ? mark : null;
  return (
    <div
      className={`r-line${open ? " is-open" : ""}${state === "asks" ? " is-asking" : ""}`}
      data-setup-row={id}
      data-row-state={state}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") room.cancel();
      }}
    >
      <div className="r-row">
        <span className="c-lab">{label}</span>
        <div className="r-said">
          {(open || state === "asks") && question ? (
            <span className="r-answer">{question}</span>
          ) : (
            <>
              <span className="r-answer">{state === "unset" ? "Not set" : (answer ?? value)}</span>
              {state === "changed" && <span className="r-changed">Changed for this event</span>}
              {under && <span className="r-source">{under}</span>}
            </>
          )}
          {needed && (
            <span className="r-mark" data-mark={needed}>
              {MARK_WORDS[needed]}
            </span>
          )}
        </div>
        {locked && (
          <span className="r-fixed" aria-describedby={room.lockNoteId ?? undefined}>
            <Icon name="lock" /> Fixed
          </span>
        )}
        {editable && !open && (
          <button ref={change} type="button" className="r-press" aria-label={`${state === "asks" || state === "unset" ? "Choose" : "Change"} ${label}`} onClick={() => room.openRow(id)}>
            {state === "asks" || state === "unset" ? "Choose" : "Change"}
          </button>
        )}
        {state === "changed" && editable && !open && dflt && onUseStandard && (
          <div className="r-standard">
            <span>
              {opening(dflt.source)} is {dflt.value}
            </span>
            <button type="button" className="r-press" aria-label={`Use the standard for ${label}`} onClick={() => onUseStandard(room)}>
              Use the standard
            </button>
          </div>
        )}
      </div>
      {open && (
        <div ref={editorBox} id={editorId} className="r-editor" role="group" aria-label={question ?? label} tabIndex={-1}>
          {editor}
        </div>
      )}
    </div>
  );
}

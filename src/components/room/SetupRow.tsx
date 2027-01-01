"use client";
import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { MARK_WORDS } from "@/components/setup/SetupField";
import { USE_THE_STANDARD } from "@/lib/domain/seen-figure";
import type { DefaultOf, Mark } from "@/lib/domain/setup-field";
import { LEFT_UNSURE } from "@/lib/domain/typed-box";
import Link from "@/components/RoomLink";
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
 *   locked    fixed: a lock and the word where Change was. The reason is one of the card's `lockNotes`
 *   asks      nothing answered, and the app needs it: lit, and nothing chosen for them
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

/**
 * Where the keyboard goes in an editor: its first control, and where that is a choice of a few, the answer already chosen. Never past a
 * box that comes before a choice (a round's format stands over its holes), and a ticked box is not an answer.
 */
const firstControl = (box: HTMLElement) => {
  const first = box.querySelector<HTMLElement>("input,select,textarea,button");
  if (first === null) return box;
  return (first as HTMLInputElement).type === "radio" ? (box.querySelector<HTMLElement>('input[type="radio"]:checked') ?? first) : first;
};

/**
 * A row's press when it is not "Change". With `href` it goes to the room where the answer is changed. With `reads` it opens an
 * explanation and changes nothing, so it carries `aria-expanded` and stays usable in an archived event (`archive-read-only.ts`).
 * With `opens` it opens the row's editor as Change does, in another word: "Correct", once what it changes has been played.
 */
export type RowPress = { word: string; href: string } | { word: string; reads: true } | { word: string; opens: true };

interface SetupRowBase {
  /** Names this row to the card: the key of its `saves`. */
  id: string;
  label: string;
  /** What the field holds, as the text `markOf` was given. "" is no answer. */
  value: string;
  /** The answer as it is read, when that is more than `value` ("White for men, Red for women"). */
  answer?: ReactNode;
  /** A fact under the answer that is not its source ("Entries close Fri 18 Dec"). */
  detail?: string;
  /** An answer to this line's last save was lost: said while it is shut (open, its dock says so) and can still be saved again. */
  unsure?: boolean;
  mark: Mark | null;
  /** The app's proposal and its source, or null when it proposes none. */
  dflt: DefaultOf | null;
  /** Does the app need this answered? Only then is an empty row lit. */
  asks: boolean;
  /** The editor's heading: in the answer's place while the row is open, and while it asks. */
  question?: string;
  /** Fixed: the id of the card's note that says why (`lockNotes`). */
  locked?: string | null;
  /** The control, or the explanation, drawn only while the row is open. Null when there is none here: no Change is drawn. */
  editor: ReactNode;
  press?: RowPress;
}

/** Puts the proposal back and saves it at once, with the proposal as a person reads it ("Your standard is White"). */
export type WayBack = { onUseStandard: (room: Room) => void; standardSays: string } | { onUseStandard: null; standardSays?: null };

export type SetupRowProps = SetupRowBase & WayBack;

export function SetupRow({ id, label, value, answer, detail, unsure = false, mark, dflt, asks, question, locked = null, editor, press, onUseStandard, standardSays }: SetupRowProps) {
  const room = useRoom();
  const editorId = useId();
  const state = rowStateOf(value, mark, dflt, asks, locked !== null);
  const goes = locked === null && press && "href" in press ? press : null;
  const reads = press !== undefined && "reads" in press;
  const editable = locked === null && !goes && editor !== null;
  const open = editable && room.open === id;
  const editorBox = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // FIXED WHILE IT IS OPEN (the event was published, or a score came in, in another hand): the card shuts it before it is painted, so
  // the dock never offers a Save beside a line with no editor. A row fixed from the start was never open, and nothing is said.
  const { open: openId, fixed } = room;
  useLayoutEffect(() => {
    if (locked !== null && openId === id) fixed(id, wasOpen.current);
  }, [locked, openId, id, fixed]);

  // The keyboard and the screen reader follow the press: to the chosen answer, and back to Change when the row closes. Not
  // back when another row took its place: the focus is that row's. A row open on arrival is focused by the card's word, and a
  // row asked for while it is open takes the keyboard again.
  const { backTo, askedAgain } = room;
  const focusOnArrival = useRef(open && room.focusOnArrival);
  const answeredTo = useRef(askedAgain);
  useEffect(() => {
    const asked = askedAgain !== answeredTo.current;
    if (open && (!wasOpen.current || focusOnArrival.current || asked) && editorBox.current) firstControl(editorBox.current).focus();
    if (!open && wasOpen.current && backTo === id) change.current?.focus();
    focusOnArrival.current = false;
    answeredTo.current = askedAgain;
    wasOpen.current = open;
  }, [open, backTo, askedAgain, id]);

  // Shut under the keyboard (Enter in a box saves), the box lets go of it: refused, the line is still open and it goes back in.
  const shut = open && Boolean(room.save?.shut);
  const wasShut = useRef(shut);
  useEffect(() => {
    if (wasShut.current && !shut && editorBox.current && document.activeElement === document.body) firstControl(editorBox.current).focus();
    wasShut.current = shut;
  }, [shut]);

  // The room is told to say it is saved and to close nothing: the save may answer after another row was opened.
  const toStandard = () => {
    if (!onUseStandard || !room.closeRow()) return;
    change.current?.focus();
    onUseStandard({ ...room, saved: room.say });
  };
  const word = press?.word ?? (state === "asks" || state === "unset" ? "Choose" : "Change");
  // Nothing in the dock closes this row: it has no Save, so no Cancel either.
  const closes = open && room.save === null && state !== "asks";

  const under = [state === "standard" && dflt ? opening(dflt.source) : null, detail].filter(Boolean).join(". ");
  const needed = locked === null && (mark === "required" || mark === "required-before-launch") && state !== "asks" ? mark : null;
  return (
    <div
      className={`r-line${open ? " is-open" : ""}${state === "asks" ? " is-asking" : ""}`}
      data-setup-row={id}
      data-row-state={state}
      onKeyDown={(e) => {
        // A list open in the editor closes itself first, and says so.
        if (open && e.key === "Escape" && !e.defaultPrevented) room.cancel();
      }}
    >
      <div className="r-row">
        <span className="c-lab">{label}</span>
        <div className="r-said">
          {(open || state === "asks") && question ? (
            <span className="r-answer">{question}</span>
          ) : (
            <>
              <span className="r-answer">{answer ?? (value.trim() === "" ? "Not set" : value)}</span>
              {state === "changed" && <span className="r-changed">Changed for this event</span>}
              {under && <span className="r-source">{under}</span>}
            </>
          )}
          {unsure && editable && !open && <span className="r-source">{LEFT_UNSURE}</span>}
          {needed && (
            <span className="r-mark" data-mark={needed}>
              {MARK_WORDS[needed]}
            </span>
          )}
        </div>
        {locked !== null && (
          <span className="r-fixed" aria-describedby={room.lockNoteId(locked) ?? undefined}>
            <Icon name="lock" /> Fixed
          </span>
        )}
        {goes && (
          // "Add tees" names its own thing: only a bare Change needs the line's label after it.
          <Link className="r-press" href={goes.href} aria-label={goes.word === "Change" || goes.word === "Choose" ? `${goes.word} ${label}` : undefined}>
            {goes.word}
          </Link>
        )}
        {editable && !open && (
          <button ref={change} type="button" className="r-press" aria-label={`${word} ${label}`} aria-expanded={reads ? false : undefined} onClick={() => room.openRow(id)}>
            {word}
          </button>
        )}
        {closes && (
          <button type="button" className="r-press" aria-label={`Close ${label}`} aria-expanded={reads ? true : undefined} onClick={room.cancel}>
            Close
          </button>
        )}
        {state === "changed" && editable && !open && onUseStandard && (
          <div className="r-standard">
            <span>{standardSays}</span>
            {/* Its words alone, never a figure: the standard is said beside it, and a refusal quotes the same constant. */}
            <button type="button" className="r-press" aria-label={`${USE_THE_STANDARD} for ${label}`} onClick={toStandard}>
              {USE_THE_STANDARD}
            </button>
          </div>
        )}
      </div>
      {open && (
        <div ref={editorBox} id={editorId} className="r-editor" role="group" aria-label={question ?? label} tabIndex={-1}>
          <fieldset role="presentation" disabled={shut}>
            {editor}
          </fieldset>
        </div>
      )}
    </div>
  );
}

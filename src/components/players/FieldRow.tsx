"use client";
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { SeenLine } from "@/components/SeenLine";
import { FIELD_MARK_WORDS, type FieldRowView } from "@/lib/domain/field-rows";
import { useRoom } from "../room/RoomCard";

/**
 * ONE PLAYER, ONE ROW of the Entries list (S3 of K7, piece E2; the UI/UX Lead's design of 27 Dec 2026, sections 2, 3 and 6).
 *
 * `SetupRow` cannot be a player's row: it is a label, one answer and its source, and a player's row is a name, three figures and up
 * to three marks. What it shares with `SetupRow` it asks of the same place: WHICH ROW IS OPEN IS THE ROOM'S (`useRoom`), so opening
 * this one closes the last, a row holding an unsaved change stays, and Save and Cancel are the dock's.
 *
 * It decides nothing. What the row says is `fieldRows` (`domain/field-rows.ts`); whether it may be changed is handed in (`press`).
 * Under 520 of the card's width the second line says the three figures; from 520 they are cells under their headings (`entries.css`).
 * Both are in the page, and only one of them is drawn.
 */

/** What stands where Change does: Change, a lock and "Fixed", or nothing (the door is not this person's, or the entry only reads). */
export type FieldRowPress = "change" | "fixed" | "none";

/** The room's name for a player's row: the key of its `saves`. */
export const fieldRowId = (playerId: string): string => `player-${playerId}`;

/** Where the keyboard goes in the open row: its first box. */
const firstBox = (box: HTMLElement): HTMLElement => box.querySelector<HTMLElement>("input,select,textarea,button") ?? box;

export function FieldRow({
  row,
  showTees,
  showFlight,
  press,
  lockNote,
  words = null,
  badge = null,
  tick = null,
  under = null,
  editor,
  calm = null,
}: {
  row: FieldRowView;
  showTees: boolean;
  showFlight: boolean;
  press: FieldRowPress;
  /** Fixed: the id of the card's note that says why (`RoomCard`'s `lockNotes`). */
  lockNote: string | null;
  /** What was done with this entry while the page was open, in its press's own place: nothing comes up under the next tap. */
  words?: string | null;
  /** Under the name: another entry of this name, or that this one came off the waitlist. */
  badge?: ReactNode;
  /** While several are being removed: this row's box, in Change's place. */
  tick?: { on: boolean; onTurn: () => void } | null;
  /** A whole line under the row: Accept and Decline on an entry awaiting approval, or an offer about what was saved. */
  under?: ReactNode;
  /** The row's boxes, drawn only while it is open. */
  editor: ReactNode;
  /** Words that say this entry was changed on another screen: calm, in the row they are about, never an alert. */
  calm?: string | null;
}) {
  const room = useRoom();
  const id = fieldRowId(row.id);
  const open = press === "change" && room.open === id;
  const editorBox = useRef<HTMLDivElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // NO LONGER CHANGED FROM HERE WHILE IT IS OPEN (the event finished, or the player was withdrawn, in another hand): the card shuts it
  // before it is painted, so the dock never offers a Save beside a row with no boxes.
  const { open: openId, fixed } = room;
  useLayoutEffect(() => {
    if (press !== "change" && openId === id) fixed(id, wasOpen.current);
  }, [press, openId, id, fixed]);

  // The keyboard follows the press: into the first box, and back to Change when the row closes by its own Save or Cancel.
  const { backTo, askedAgain } = room;
  const answeredTo = useRef(askedAgain);
  useEffect(() => {
    const asked = askedAgain !== answeredTo.current;
    if (open && (!wasOpen.current || asked) && editorBox.current) firstBox(editorBox.current).focus();
    if (!open && wasOpen.current && backTo === id) change.current?.focus();
    answeredTo.current = askedAgain;
    wasOpen.current = open;
  }, [open, backTo, askedAgain, id]);

  // Shut under the keyboard (Enter in a box saves), the box lets go of it: refused, the row is still open and it goes back in.
  const shut = open && Boolean(room.save?.shut);
  const wasShut = useRef(shut);
  useEffect(() => {
    if (wasShut.current && !shut && editorBox.current && document.activeElement === document.body) firstBox(editorBox.current).focus();
    wasShut.current = shut;
  }, [shut]);

  return (
    <div
      data-field-row={row.id}
      role="rowgroup"
      className={`r-line f-line${open ? " is-open" : ""}${row.lit ? " is-lit" : ""}${row.ringed ? " is-ringed" : ""}`}
      onKeyDown={(e) => {
        if (open && e.key === "Escape" && !e.defaultPrevented) room.cancel();
      }}
    >
      <div role="row" className="f-row">
        <span role="cell" data-col="num" className="f-num">
          {row.place}
        </span>
        <span role="cell" data-col="player" className="f-who">
          <span className="f-name">{row.name}</span>
          {row.marks.map((mark) => (
            <span key={mark} className="f-mark" data-mark={mark}>
              {FIELD_MARK_WORDS[mark]}
            </span>
          ))}
          {row.line && <span className="f-line2">{row.line}</span>}
          {badge}
        </span>
        <span role="cell" data-col="hcp" className="f-fact f-hcp">
          {row.hcp}
        </span>
        {showTees && (
          <span role="cell" data-col="tees" className="f-fact">
            {row.tees}
          </span>
        )}
        {showFlight && (
          <span role="cell" data-col="flight" className="f-fact">
            {row.flight}
          </span>
        )}
        <span role="cell" data-col="press" className="f-act">
          {words && <span className="f-said">{words}</span>}
          {tick && !words && (
            <label className="f-tick-box">
              <input type="checkbox" aria-label={`Remove ${row.name}`} checked={tick.on} onChange={tick.onTurn} />
            </label>
          )}
          {!tick && !words && press === "fixed" && (
            <span className="r-fixed" aria-describedby={(lockNote === null ? null : room.lockNoteId(lockNote)) ?? undefined}>
              <Icon name="lock" />
              <span>Fixed</span>
            </span>
          )}
          {!tick && !words && press === "change" && !open && (
            <button ref={change} type="button" className="r-press" aria-label={row.changeName} onClick={() => room.openRow(id)}>
              Change
            </button>
          )}
        </span>
      </div>
      {open && (
        <div role="row">
          <div role="cell">
            <div ref={editorBox} className="r-editor" role="group" aria-label={row.changeName} tabIndex={-1}>
              <fieldset role="presentation" disabled={shut}>
                {editor}
              </fieldset>
            </div>
          </div>
        </div>
      )}
      {under && (
        <div role="row">
          <div role="cell" className="f-under">
            {under}
          </div>
        </div>
      )}
      {calm && (
        <div className="f-calm">
          <SeenLine words={calm} />
        </div>
      )}
    </div>
  );
}

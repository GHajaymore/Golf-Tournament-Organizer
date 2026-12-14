"use client";
import { createContext, useCallback, useContext, useId, useMemo, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { ClubBand } from "@/components/card/ClubBand";
import { RuledCard } from "@/components/card/RuledCard";
import { RoomState, type WayOut } from "./RoomState";
import "@/components/card/card.css";
import "./room.css";

/**
 * ONE ROOM OF THE SCORECARD (design C, RD-03): the band, a body of ruled rows, and one dock. Measures: the UI/UX Lead's RD-01
 * spec, 14 Dec 2026.
 *
 * THE LOOK IS SET HERE, ON THE ROOM'S OWN WRAPPER, AND NOWHERE ELSE. `data-look="card"` is what `card.css`, `room.css` and the
 * layout's `cardCss` are scoped to, so a finished room can be in the new look while the room beside it is not. The
 * attribute is not `data-card`: the print kit already sets that on every printed card (`PrintPages.tsx`).
 * `the-card-look-is-scoped.test.ts` holds it to this one file.
 *
 * Both stylesheets are imported here, so a page that mounts no room is sent neither them nor this code.
 *
 * THE CARD HOLDS WHICH ROW IS OPEN, so only one can be: opening a row closes the one before it, unless that one holds a change
 * nobody has saved. Then it stays, and the dock says so.
 */

/** What the dock does while a row is open: that row's Save, and Cancel beside it. */
export interface RowSave {
  /** "Save tees". */
  label: string;
  /** Is there a change here that closing would lose? */
  dirty: boolean;
  /** The progressive words ("Saving…") while it is at work. Cancel is off too. */
  busy?: string | null;
  /** Why it was not saved, word for word. The row stays open and what was chosen stays chosen. */
  problem?: string | null;
  /** Saves, then says so with `room.saved(words)`, which closes the row. */
  onSave: (room: Room) => void;
  /** Puts the editor back to the stored answer. The row closes by itself. */
  onCancel: () => void;
}

export interface Room {
  /** The id of the row whose editor is open, or null. */
  open: string | null;
  save: RowSave | null;
  /** Another row was asked for while this one holds an unsaved change. */
  blocked: boolean;
  lockNoteId: string | null;
  /** A row open on arrival takes the focus: another room sent the person to it. */
  focusOnArrival: boolean;
  openRow: (row: string) => void;
  cancel: () => void;
  /** Closes the open row and says the words once, at the top of the card, until the next press. */
  saved: (words: string) => void;
}

const RoomContext = createContext<Room | null>(null);

/** The card's own state, for a row, the dock or an editor. */
export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (!room) throw new Error("a SetupRow or a Dock is drawn outside a RoomCard");
  return room;
}

export function RoomCard({
  kicker,
  title,
  state,
  saves,
  arriveOpen = null,
  lockNote = null,
  dock = null,
  children,
}: {
  /** The small caps over the title: "Set up · step 1 of 5". */
  kicker: string;
  /** The room's name, the same as on the track: the page's h1. */
  title: string;
  /** The room's state word on the right of the band ("Now", "Done", "Optional"), or null. */
  state: string | null;
  /** By row id: what the dock does while that row is open. */
  saves: Record<string, RowSave>;
  /**
   * The one row open on arrival: the question the app needs answered, or the row another room sent the person to (`?open=tees`),
   * which takes the focus too. Null, the ordinary case, opens nothing.
   */
  arriveOpen?: { row: string; focus: boolean } | null;
  /** Said once, under the rows, when any of them is fixed: the machine's reason and the one way out. */
  lockNote?: { says: string; wayOut: WayOut | null } | null;
  /** The one place for a primary button (`Dock`). A prop and not a child, so a room has one by its shape. */
  dock?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(arriveOpen?.row ?? null);
  const [blocked, setBlocked] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const noteId = useId();
  const save = open === null ? null : (saves[open] ?? null);
  const held = save !== null && (save.dirty || Boolean(save.busy));

  const go = useCallback((row: string | null, words: string | null) => {
    setOpen(row);
    setBlocked(false);
    setSaid(words);
  }, []);
  const saved = useCallback((words: string) => go(null, words), [go]);
  const lockNoteId = lockNote ? noteId : null;
  const focusOnArrival = arriveOpen?.focus ?? false;
  const room = useMemo<Room>(
    () => ({
      open,
      save,
      blocked: blocked && held,
      lockNoteId,
      focusOnArrival,
      openRow: (row) => (held ? setBlocked(true) : go(row, null)),
      cancel: () => {
        if (save?.busy) return;
        save?.onCancel();
        go(null, null);
      },
      saved,
    }),
    [open, save, blocked, held, lockNoteId, focusOnArrival, go, saved],
  );

  return (
    <RoomContext.Provider value={room}>
      <div data-look="card" className="r-room">
        <RuledCard className={dock ? "r-docked" : ""}>
          <ClubBand
            club={kicker}
            title={title}
            right={
              state && (
                <>
                  {state === "Done" && <Icon name="check" weight="bold" />} {state}
                </>
              )
            }
          />
          {/* Always there, so a screen reader hears the words when they arrive. */}
          <div role="status">
            {said && (
              <p className="r-saved">
                <Icon name="check" weight="bold" /> {said}
              </p>
            )}
          </div>
          <div className="r-rows">{children}</div>
          {lockNote && (
            <div id={noteId}>
              <RoomState kind="locked" says={lockNote.says} wayOut={lockNote.wayOut} />
            </div>
          )}
        </RuledCard>
        {dock}
      </div>
    </RoomContext.Provider>
  );
}

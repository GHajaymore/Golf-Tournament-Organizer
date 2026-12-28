"use client";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { ClubBand } from "@/components/card/ClubBand";
import { RuledCard } from "@/components/card/RuledCard";
import { bringIntoView } from "@/lib/bring-into-view";
import { CardLook } from "../CardLook";
import { RoomState, type WayOut } from "./RoomState";

/**
 * ONE ROOM OF THE SCORECARD (design C, RD-03): the band, a body of ruled rows, and one dock. Measures: the UI/UX Lead's RD-01
 * spec, 14 Dec 2026.
 *
 * THE ROOM WEARS THE LOOK ITSELF, by the one wrapper that sets it (`CardLook`, which Home's card draws too): what `card.css`,
 * `room.css` and the layout's `cardCss` are scoped to, so a finished room can be in the new look while the room beside it is not.
 * `the-card-look-is-scoped.test.ts` holds the attribute to that one file.
 *
 * ITS TWO SHEETS ARE NOT IMPORTED HERE (26 Dec 2026). Home draws the create, a room, as a part loaded late, and a late part brings no
 * sheet of its own (`docs/claude/design.md`). Whatever draws a room for a page imports `card.css` and then `room.css`, so a page that
 * mounts no room is still sent neither. `late-parts-bring-no-style.test.ts` fails for a page that draws a room without them.
 *
 * THE CARD HOLDS WHICH ROW IS OPEN, so only one can be: opening a row closes the one before it, unless that one holds a change
 * nobody has saved. Then it stays, and the dock says so.
 *
 * A DIALOG IS DRAWN OUTSIDE THE CARD, by the room. `.c-card` is a size container that clips, so a `position: fixed` dialog
 * inside it is placed against the card and cut off at its edge (`NowPress.tsx` records the same fault). A press in here only
 * asks the room to open it (`WayOut.onPress`).
 */

/** What the dock does while a row is open: that row's Save, and Cancel beside it. */
export interface RowSave {
  /** "Save tees". */
  label: string;
  /** Is there a change here that closing would lose? */
  dirty: boolean;
  /** An answer to a save of this row was lost: the club may hold it or not. */
  unsure?: boolean;
  /** The progressive words ("Saving…") while it is at work. Cancel is off too. */
  busy?: string | null;
  /** Why it was not saved, word for word. The row stays open and what was chosen stays chosen. */
  problem?: string | null;
  /** Where to go about the problem, under its words ("See plans"). */
  wayOut?: WayOut | null;
  /** Saves, then says so with `room.saved(words)`, which closes the row it was pressed on and no other. */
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
  /** The element that says why a row is fixed, by the note's own id; null when the card has no such note. */
  lockNoteId: (note: string) => string | null;
  /** A row open on arrival takes the focus: another room sent the person to it. */
  focusOnArrival: boolean;
  /** The row whose Change takes the keyboard back, because it was closed by its own Save, Cancel or Close. */
  backTo: string | null;
  /** Counts the times the open row was asked for again: its editor takes the keyboard each time. */
  askedAgain: number;
  /** Opens a row. Asked for the row already open, it puts the keyboard in its editor. */
  openRow: (row: string) => void;
  cancel: () => void;
  /** Closes the open row and leaves the keyboard alone. False, and the dock says why, when it holds an unsaved change. */
  closeRow: () => boolean;
  /** Says the words once, at the top of the card and brought into view, until the next press, and closes the row that was open when it was handed out. */
  saved: (words: string) => void;
  /** Says the words and closes nothing: what was saved is not the open row. */
  say: (words: string) => void;
  /**
   * The open row became fixed (the event was published, or a score came in): its editor goes, and the dock's Save with it.
   * `seen` is whether a person had it open: only then is it said, and the keyboard put at the words.
   */
  fixed: (row: string, seen: boolean) => void;
}

interface CardState {
  open: string | null;
  blocked: boolean;
  said: string | null;
  /** What is said is that a line was fixed: a lock beside it, never the tick of a save. */
  lost: boolean;
  backTo: string | null;
  askedAgain: number;
  /** Counts the times something was said, so the same words said again are brought into view again. */
  told: number;
}
const SHUT: CardState = { open: null, blocked: false, said: null, lost: false, backTo: null, askedAgain: 0, told: 0 };

/** Said at the top of the card when a line is fixed under the person who has it open. Why is the card's own note. */
export const FIXED_WHILE_OPEN = "That line was fixed while you had it open.";
/** And when there was a change in it. */
export const CHANGE_LOST = "Your change was not saved.";
/** And when its save was sent and the answer lost. */
export const CHANGE_UNSURE = "Your change may not have been saved.";

const RoomContext = createContext<Room | null>(null);

/** A room with no rows (Home): nothing open, nothing to save, nothing blocked. A Dock in it holds only the press it is handed. */
export const NO_ROWS: Room = {
  open: null,
  save: null,
  blocked: false,
  lockNoteId: () => null,
  focusOnArrival: false,
  backTo: null,
  askedAgain: 0,
  openRow: () => {},
  cancel: () => {},
  closeRow: () => true,
  saved: () => {},
  say: () => {},
  fixed: () => {},
};

/** Says, in one word, that what is inside is a room with no rows: a Dock may stand in it. Adds no element. */
export function RoomWithNoRows({ children }: { children: ReactNode }) {
  return <RoomContext.Provider value={NO_ROWS}>{children}</RoomContext.Provider>;
}

/** The card's own state, for a row, the dock or an editor. */
export function useRoom(): Room {
  const room = useContext(RoomContext);
  if (!room) throw new Error("a SetupRow or a Dock is drawn outside a RoomCard");
  return room;
}

/** The title's own Change. Drawn only while its row is shut, so it mounts as the row closes and takes the keyboard back then. */
function TitlePress({ row, says }: { row: string; says: string }) {
  const { backTo, openRow } = useRoom();
  const press = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (backTo === row) press.current?.focus();
  }, [backTo, row]);
  return (
    <button ref={press} type="button" className="r-press" aria-label={says} onClick={() => openRow(row)}>
      Change
    </button>
  );
}

export function RoomCard({
  kicker,
  title,
  level = 1,
  titlePress = null,
  state,
  saves,
  arriveOpen = null,
  lockNotes = [],
  dock = null,
  children,
}: {
  /** The small caps over the title: "Set up · step 1 of 5". */
  kicker: string;
  /** The room's name, the same as on the track: the page's h1. */
  title: string;
  /** 2 where the card is drawn on a page that has an h1 of its own. */
  level?: 1 | 2;
  /**
   * The title is an answer somebody may change (the new event's name): a Change at the right of the band, opening the row `row`,
   * which the room draws only while it is open. `says` is the press's whole name. Drawn only where there is no `state`.
   */
  titlePress?: { row: string; says: string } | null;
  /** The room's state word on the right of the band ("Now", "Done", "Optional"), or null. */
  state: string | null;
  /**
   * By row id: what the dock does while that row is open. A row may be missing: there is nothing to save in it (an explanation),
   * or the room's own press is what answers it (the create, with the tees still to choose). The dock then keeps the room's press.
   */
  saves: Record<string, RowSave>;
  /**
   * The one row open on arrival: the question the app needs answered, or the row another room sent the person to (`?open=tees`),
   * which takes the focus too. Null, the ordinary case, opens nothing.
   */
  arriveOpen?: { row: string; focus: boolean } | null;
  /** Under the rows, when any of them is fixed: each of the machine's reasons once, with its way out. A fixed row names its note. */
  lockNotes?: readonly { id: string; says: string; wayOut: WayOut | null }[];
  /** The one place for a primary button (`Dock`). A prop and not a child, so a room has one by its shape. */
  dock?: ReactNode;
  children: ReactNode;
}) {
  const [{ open, blocked, said, lost, backTo, askedAgain, told }, setCard] = useState<CardState>(() => ({ ...SHUT, open: arriveOpen?.row ?? null }));
  const notes = useId();
  const status = useRef<HTMLDivElement>(null);
  /**
   * WHAT IS SAID IS BROUGHT INTO VIEW (QA, 20 Dec 2026: on the redesigned Rounds & formats the answer to Save was drawn at the top of
   * the card while the person was at the line they saved, lower down, at every width). The shared keeper (`bringIntoView`) scrolls the
   * least it can, stops under the bar at the top (`scroll-padding-top`, and `room.css` on a phone), keeps it there while the screen
   * is drawn again, and lets go at the person's own scroll. An effect, not a ref: the card's effects run after its rows', so the
   * row's Change has taken the keyboard back first and its own scroll does not carry the words away again. Only once the card is
   * shut: while another line is open, the person is at work there and the page is not moved under them.
   */
  useEffect(() => {
    if (!said || open !== null) return;
    return bringIntoView(status.current);
  }, [told, said, open]);
  const save = open === null ? null : (saves[open] ?? null);
  const held = save !== null && (save.dirty || Boolean(save.busy));

  const noteIds = lockNotes.map((n) => n.id).join("\n");
  const lockNoteId = useCallback((note: string) => (noteIds.split("\n").includes(note) ? `${notes}-${note}` : null), [noteIds, notes]);
  // Read where it lands, not where it was pressed: a save answers later, and by then another row may be open with a change in it.
  const saved = useCallback((words: string) => setCard((s) => (s.open === open ? { ...SHUT, said: words, backTo: open, told: s.told + 1 } : { ...s, said: words, lost: false, told: s.told + 1 })), [open]);
  const say = useCallback((words: string) => setCard((s) => ({ ...s, said: words, lost: false, told: s.told + 1 })), []);
  const focusOnArrival = arriveOpen?.focus ?? false;
  const room = useMemo<Room>(
    () => ({
      open,
      save,
      blocked: blocked && held,
      lockNoteId,
      focusOnArrival,
      backTo,
      askedAgain,
      openRow: (row) =>
        setCard((s) => {
          if (row === open) return { ...s, askedAgain: s.askedAgain + 1 };
          return held ? { ...s, blocked: true } : { ...SHUT, open: row };
        }),
      cancel: () => {
        if (save?.busy) return;
        save?.onCancel();
        setCard({ ...SHUT, backTo: open });
      },
      closeRow: () => {
        if (held) setCard((s) => ({ ...s, blocked: true }));
        else if (open !== null) setCard(SHUT);
        return !held;
      },
      saved,
      say,
      fixed: (row, seen) => {
        const words = saves[row]?.dirty ? `${FIXED_WHILE_OPEN} ${saves[row].unsure ? CHANGE_UNSURE : CHANGE_LOST}` : FIXED_WHILE_OPEN;
        saves[row]?.onCancel();
        setCard((s) => (s.open === row ? { ...SHUT, said: seen ? words : null, lost: seen, told: s.told + 1 } : s));
        if (seen) status.current?.focus();
      },
    }),
    [open, save, saves, blocked, held, lockNoteId, focusOnArrival, backTo, askedAgain, saved, say],
  );

  return (
    <RoomContext.Provider value={room}>
      <CardLook className="r-room">
        <RuledCard className={dock ? "r-docked" : ""}>
          <ClubBand
            club={kicker}
            title={title}
            level={level}
            right={
              state ? (
                <>
                  {state === "Done" && <Icon name="check" weight="bold" />} {state}
                </>
              ) : titlePress && open !== titlePress.row ? (
                <TitlePress {...titlePress} />
              ) : null
            }
          />
          {/* Always there, so a screen reader hears the words when they arrive. */}
          <div ref={status} role="status" tabIndex={-1} className="r-status">
            {said && (
              <p className="r-saved" data-fixed-while-open={lost ? "" : undefined}>
                {lost ? <Icon name="lock" /> : <Icon name="check" weight="bold" />} {said}
              </p>
            )}
          </div>
          <div className="r-rows">{children}</div>
          {lockNotes.map((n) => (
            <div key={n.id} id={`${notes}-${n.id}`}>
              <RoomState kind="locked" says={n.says} wayOut={n.wayOut} />
            </div>
          ))}
        </RuledCard>
        {dock}
      </CardLook>
    </RoomContext.Provider>
  );
}

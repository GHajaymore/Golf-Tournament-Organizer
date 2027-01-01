"use client";
import { useOptimistic, useRef, useState } from "react";
import { setEntriesOpen } from "@/app/actions/tournament";
import { EntryTermsCard } from "@/components/EntryTermsCard";
import type { DockPress } from "@/components/room/Dock";
import type { Room } from "@/components/room/RoomCard";
import { SetupRow } from "@/components/room/SetupRow";
import { dayAsDate } from "@/lib/deadline";
import { CLOSE_PRESS, ENTRIES_CLOSED, ENTRIES_LABEL, ENTRIES_OPENED, ENTRIES_ROW, OPEN_PRESS, closeIsTheJob, entriesAnswer, entriesDetail, termsOffered } from "@/lib/domain/entries-terms";
import type { FieldDoors } from "@/lib/domain/field-change";
import { inWords } from "@/lib/press-in-words";
import { entriesOpen, type EntriesOpen } from "@/lib/registration";
import "./entries-terms.css";

/**
 * THE ENTRIES LINE OF THE ENTRIES ROOM (S3 of K7, piece E5; the design of 27 Dec 2026, sections 1 and 2 D).
 *
 * One line: are entries open, until when, and for how many. Change opens TODAY'S card inside the line (`EntryTermsCard`: its three
 * boxes, its save, its open-or-close button and the approval choice), moved and not rewritten, so every door and payload is the one
 * the old screen asks. It keeps its own save; the line has none in the dock, so the row says Close.
 *
 * `useEntriesLine` is called by the room, above its card, because the room's band and Dock read the same answer: `entries` is
 * `entriesOpen`'s, asked ONCE here with the CLUB's day (`event.today`, never the machine's clock), and handed back for both.
 * "Close entries" is the Dock's press while closing is the room's job (`job`); it goes through `inWords`, so an answer that never
 * came is said and never called closed.
 */
export interface EntriesLineInput {
  event: {
    status: string;
    regOpens: string;
    regDeadline: string;
    /** The field as the plan caps it; `storedCapacity` is what the organizer set. */
    capacity: number;
    storedCapacity?: number | null;
    planLimit?: number | null;
    registrationOpen: boolean;
    registrationOverride: boolean | null;
    registrationApproval: string;
    /** The first day, yyyy-mm-dd, or "". */
    startOn: string;
    locale?: string;
    /** The CLUB's day, yyyy-mm-dd (`clubToday`). */
    today: string;
  };
  /** How many are confirmed in the field. */
  confirmed: number;
  doors: FieldDoors;
  /** The setup lock: the terms are part of the shape; the open-or-close button is not. */
  locked: boolean;
  isAdmin: boolean;
  archived: boolean;
  /** The id of the card's note that says why the field is fixed (`lockNotes`), or null when the card has none. */
  lockNote: string | null;
}

export interface EntriesLineProps {
  entries: EntriesOpen;
  answer: string;
  detail: string;
  /** Is Change drawn: something inside can still be pressed. */
  offered: boolean;
  lockNote: string | null;
  terms: {
    regOpens: string;
    regDeadline: string;
    capacity: number;
    planLimit: number | null;
    approveMode: boolean;
    showApproval: (mode: string) => void;
    locked: boolean;
    canAdd: boolean;
    isAdmin: boolean;
    locale?: string;
  };
}

export function useEntriesLine({ event, confirmed, doors, locked, isAdmin, archived, lockNote }: EntriesLineInput): {
  /** The one answer to "are entries open", for the room's band and Dock too. */
  entries: EntriesOpen;
  /** The Dock's line while closing entries is the room's job, else null. */
  job: string | null;
  /** "Close entries" for the Dock, or null when nobody here may press it. Filled only while `job` says so: the Dock's rule is the room's. */
  closePress: DockPress | null;
  /** "Open entries", likewise: the Dock's while nobody is in, so a new event's link is one press away. */
  openPress: DockPress | null;
  line: EntriesLineProps;
} {
  const entries = entriesOpen({
    registrationOpen: event.registrationOpen,
    eventStatus: event.status,
    deadline: event.regDeadline,
    opens: event.regOpens,
    capacity: event.capacity,
    confirmedCount: confirmed,
    override: event.registrationOverride,
    now: dayAsDate(event.today),
    locale: event.locale,
  });
  // A tap shows at once, and falls back to what the club holds if it is refused (the old screen's own way).
  const [approvalShown, showApproval] = useOptimistic(event.registrationApproval);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  /** A second press in the same turn finds the first still out. */
  const out = useRef(false);

  const turn = async (room: Room, open: boolean) => {
    if (out.current) return;
    out.current = true;
    setBusy(true);
    setProblem("");
    // What the last press said is not left standing over this one's answer.
    room.say("");
    const r = await inWords(() => setEntriesOpen(open), open ? OPEN_PRESS : CLOSE_PRESS);
    out.current = false;
    setBusy(false);
    if (r.ok) room.say(open ? ENTRIES_OPENED : ENTRIES_CLOSED);
    else setProblem(r.error ?? "That change was not saved. Try again.");
  };

  const press = (does: "open" | "close", doing: string): DockPress | null =>
    !archived && entries.action?.do === does ? { label: entries.action.label, onPress: (room) => turn(room, does === "open"), busy: busy ? doing : null, problem: problem || null } : null;
  return {
    entries,
    job: closeIsTheJob(entries, event.regDeadline),
    closePress: press("close", "Closing…"),
    openPress: press("open", "Opening…"),
    line: {
      entries,
      answer: entriesAnswer(entries, event.regDeadline, event.locale),
      detail: entriesDetail(entries, { deadline: event.regDeadline, startOn: event.startOn, capacity: event.capacity }),
      offered: termsOffered({ entries, locked, isAdmin, archived }),
      lockNote,
      terms: {
        regOpens: event.regOpens,
        regDeadline: event.regDeadline,
        capacity: event.storedCapacity ?? event.capacity,
        planLimit: event.planLimit ?? null,
        approveMode: approvalShown === "approve",
        showApproval,
        locked,
        canAdd: !doors.add,
        isAdmin,
        locale: event.locale,
      },
    },
  };
}

export function EntriesLine({ entries, answer, detail, offered, lockNote, terms }: EntriesLineProps) {
  return (
    <SetupRow
      id={ENTRIES_ROW}
      label={ENTRIES_LABEL}
      value={answer}
      detail={detail}
      mark={null}
      dflt={null}
      asks={false}
      // Fixed is said only where the card has a note that says why; otherwise the line simply has no Change.
      locked={!offered && terms.locked ? lockNote : null}
      editor={
        offered ? (
          <div className="e-terms">
            <EntryTermsCard entries={entries} {...terms} />
          </div>
        ) : null
      }
      onUseStandard={null}
    />
  );
}

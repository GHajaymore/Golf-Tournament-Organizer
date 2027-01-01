"use client";
import { useRef, useState, useTransition } from "react";
import { removeSignups } from "@/app/actions/tournament";
import { useGolfTerms } from "@/components/GolfTermsProvider";
import type { RegistrationClient } from "@/components/RegistrationClient";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { bringIntoView } from "@/lib/bring-into-view";
import { GIVE_STROKES, NEEDS_STROKES_ANCHOR } from "@/lib/domain/committee-figure";
import { contactGaps } from "@/lib/domain/contact-gaps";
import { REMOVE_SEVERAL, entriesFigures, removeButton, removeQuestion, removedSaid } from "@/lib/domain/entries-room";
import { isGuest, standingHint } from "@/lib/domain/entry-standing";
import { FIELD_CHANGES, withdrawConfirmation, type FieldDoors } from "@/lib/domain/field-change";
import { fieldRows, type FieldFilter, type FieldPlayer, type FieldStatus } from "@/lib/domain/field-rows";
import { inWords } from "@/lib/press-in-words";
import { playerTeeCounts } from "@/lib/tournament-settings";
import { Dock, type DockLine, type DockPress } from "../room/Dock";
import { RoomCard, useRoom, type Room } from "../room/RoomCard";
import { RoomState } from "../room/RoomState";
import { AddPlayers, useAddPlayers } from "./AddPlayers";
import { EntriesCustomise, type EntriesCustomiseProps } from "./EntriesCustomise";
import { EntriesFolds, type EntriesFoldsProps } from "./EntriesFolds";
import { EntriesLine, useEntriesLine } from "./EntriesLine";
import { useEntryFile } from "./EntryFile";
import { FieldList, NOBODY_ENTERED, useFieldList } from "./FieldList";
import { RoomNotices, type RoomNotice } from "./RoomNotices";
import "../card/card.css";
import "../room/room.css";
import "./entries.css";

/** What today's screen is handed: the room is handed the very same, so no fact of the field is worked out twice. */
type Screen = Parameters<typeof RegistrationClient>[0];
type Entry = Screen["confirmed"][number];

/** And what only the room draws. */
export interface EntriesRoomFacts {
  /** "Set up · step 2 of 5" (`eventBand`). */
  kicker: string;
  /** The event's one job, where nothing of the room's own comes first (`dockFor`); no press where that job is done here. */
  dock: { line: DockLine | null; press: { label: string; href: string } | null };
  /** A lapsed club's event: why nothing can be changed, or null. */
  archived: string | null;
  /** The format seeds, and the draw has given seeds. */
  seeded: boolean;
  /** Guests who entered themselves and wait, each as a whole row. */
  guests: readonly (Entry & { asked: { at: string; by: string; gave: string } })[];
  howIn: EntriesCustomiseProps["howIn"];
  folds: EntriesFoldsProps;
  /** Players with no handicap in a round scored net (`needsStrokesNoteFor`). */
  strokes: { text: string; link: boolean } | null;
}

const NO_FORMAT = "No format yet: players see “Format to be confirmed”. Choose it when you know the numbers.";
const of = (rows: readonly Entry[], status: FieldStatus): FieldPlayer[] => rows.map((r) => ({ ...r, status }));
/** A long line's first sentence; the rest of it is an ⓘ away. */
const cutAt = (id: string, line: string): RoomNotice => {
  const end = line.search(/\. | — /);
  return end < 0 ? { id, says: line } : { id, says: `${line.slice(0, end)}.`, more: line };
};

/**
 * THE ENTRIES ROOM (page 76, room 7; the UI/UX Lead's page 80, 1 Jan 2027; behind the Players room's switch): who is in, in one card
 * with one list and one Dock. It is the older screen's own facts, doors and presses in the new look, so it asks the club nothing new.
 */
export function EntriesRoom({ room, ...screen }: Screen & { room: EntriesRoomFacts | null }) {
  return room ? <TheRoom {...screen} room={room} /> : null;
}

function TheRoom({ room, ...x }: Screen & { room: EntriesRoomFacts }) {
  const { event, confirmed, waitlist, pendingEntries, locked, fieldLocks = [], correction = null, underWay = null, flights = [], tees = [], isAdmin, needsEmail = true } = x;
  const archived = room.archived !== null;
  const doors: FieldDoors = archived ? (Object.fromEntries(FIELD_CHANGES.map((c) => [c, room.archived])) as FieldDoors) : x.doors;
  const players = [...of(confirmed, "confirmed"), ...of(waitlist, "waitlisted"), ...of(pendingEntries, "pending"), ...of(room.guests, "pending")];
  const golfWords = useGolfTerms();
  const listBox = useRef<HTMLDivElement>(null);

  // ---- the figures: each shows its own rows, and pressed again shows everybody
  const [shown, setShown] = useState<{ filter: FieldFilter | null; turn: number }>({ filter: null, turn: 0 });
  const show = (filter: FieldFilter | null) => setShown((was) => ({ filter: was.filter === filter ? null : filter, turn: was.turn + 1 }));

  // ---- several removed together, before publishing
  const [ticks, setTicks] = useState<ReadonlySet<string> | null>(null);
  const [removing, setRemoving] = useState({ busy: false, problem: "" });
  const going = players.filter((p) => ticks?.has(p.id));

  // ---- the list
  const showTees = tees.length > 0 && playerTeeCounts(x.teePolicy ?? "own");
  const showFlight = flights.length > 0;
  const toCup = x.placeUnplacedHere === false && x.cupTeamsHref ? x.cupTeamsHref : null;
  const remaining = x.remainingMissed && doors["place-in-flight"] && !doors["place-remaining"] ? { missed: x.remainingMissed, by: x.missedBy ?? {}, staysRanked: Boolean(x.staysRanked) } : null;
  const leaving = (names: readonly string[], ids: ReadonlySet<string>) =>
    removeQuestion({ names, freeing: confirmed.filter((p) => ids.has(p.id)).length, confirmed: confirmed.length, waiting: waitlist.filter((p) => !ids.has(p.id)).length, capacity: event.capacity });
  const input = {
    players,
    tees,
    defaultTeeName: x.defaultTeeName ?? "",
    seeded: room.seeded,
    showTees,
    showFlight,
    noFlight: toCup ? "No team yet" : "No flight",
  };
  const { saves, list } = useFieldList({
    ...input,
    doors: { index: doors.index, edit: doors.edit },
    may: { index: true, details: true },
    lockNote: null,
    filter: shown.filter,
    onShowAll: () => show(null),
    more: {
      eventName: event.name,
      archived,
      tees: showTees ? { sets: tees, defaultName: x.defaultTeeName ?? "", door: room.archived ?? (locked ? (fieldLocks[0]?.because ?? x.teesDoor) : x.teesDoor) } : null,
      flights: showFlight ? { list: flights, door: remaining ? null : doors["place-in-flight"], remaining, cupTeamsHref: toCup } : null,
      out: {
        label: underWay ? "Withdraw" : "Remove",
        answer: underWay ? "withdrawn" : "removed",
        door: doors.withdraw,
        asks: (p) => (underWay ? withdrawConfirmation(p.name) : leaving([p.name], new Set([p.id]))),
      },
      pending: { approve: doors.approve, decline: doors.withdraw, netEvent: Boolean(x.netEvent) },
      ticks: ticks && { on: ticks, turn: (id) => setTicks((was) => new Set(was?.has(id) ? [...was].filter((t) => t !== id) : [...(was ?? []), id])) },
      turn: shown.turn,
    },
  });
  const figures = entriesFigures(fieldRows(input), event.capacity);

  const removeTicked = async (card: Room) => {
    const ids = going.map((p) => p.id);
    if (removing.busy || ids.length === 0 || !window.confirm(leaving(going.map((p) => p.name), new Set(ids)))) return;
    setRemoving({ busy: true, problem: "" });
    const res = await inWords(async () => ({ ok: true as boolean, ...(await removeSignups(ids)) }), { not: "Nobody was removed", nothingTyped: true });
    setRemoving({ busy: false, problem: res.error ?? "" });
    if (res.error || !("deleted" in res)) return;
    for (const id of ids) list.onAnswer(id, "removed");
    setTicks(null);
    card.say(removedSaid(res));
  };

  // ---- the ways in, and the terms
  const [pending, start] = useTransition();
  const file = useEntryFile({ doors, underWay: Boolean(underWay), phoneRequired: event.requirePhone, hint: standingHint(event.organizationName ?? "", golfWords), pending, start: (work) => start(work), quiet: true });
  const add = useAddPlayers({
    eventName: event.name,
    clubName: event.organizationName ?? "",
    members: x.roster,
    entered: players.length,
    places: event.capacity <= 0 ? null : Math.max(0, event.capacity - confirmed.length),
    doors,
    may: { add: !archived },
    underWay: Boolean(underWay),
    needsEmail,
    phoneRequired: event.requirePhone,
    handicapBody: x.handicapBody ?? { id: "ghin", label: "GHIN", prose: "GHIN", number: "GHIN number" },
    addFlight: x.addFlight ?? null,
    flights,
    offerReserve: Boolean(x.offerReserve),
    file: (
      <>
        {file.pick}
        {file.check}
      </>
    ),
  });
  const terms = useEntriesLine({ event: { ...event, startOn: event.startOn ?? "" }, confirmed: confirmed.length, doors, locked, isAdmin, archived, lockNote: null });

  // ---- what is owed: a guest has no email and no mobile by the ruling, so neither is a gap
  const inTheField = [...confirmed, ...waitlist];
  const gaps = contactGaps(inTheField.filter((p) => !isGuest(p)), event.requirePhone, needsEmail);
  const notices: RoomNotice[] = [
    ...(x.noFormatYet ? [{ id: "format", says: NO_FORMAT, link: { says: "Rounds & formats", href: "/stages" } }] : []),
    ...(x.unplacedFlag ? [{ id: "unplaced", says: x.unplacedFlag }] : []),
    ...(room.strokes ? [{ id: "strokes", says: room.strokes.text, ...(room.strokes.link ? { link: { says: GIVE_STROKES, href: `/stages#${NEEDS_STROKES_ANCHOR}` } } : {}) }] : []),
    ...gaps.lines.map((line) => cutAt(line.includes("no mobile") ? "mobile" : "email", line)),
  ];
  const [openedWith] = useState(() => new Set(notices.map((n) => n.id)));
  const late = notices.find((n) => !openedWith.has(n.id));

  // ---- the Dock's one job, the room's own before the event's
  const asking = players.filter((p) => p.status === "pending").length;
  const job = ((): { line: DockLine | null; press: DockPress | null } => {
    if (ticks) {
      return {
        line: { says: "Tick who is to be removed." },
        press: { label: removeButton(going.length), act: "remove-several", off: going.length === 0, busy: removing.busy ? "Removing…" : null, problem: removing.problem || null, onPress: (card) => void removeTicked(card) },
      };
    }
    if (add.dockPress) return { line: { says: NOBODY_ENTERED }, press: add.dockPress };
    if (players.length === 0 && terms.openPress) return { line: { says: NOBODY_ENTERED }, press: terms.openPress };
    if (asking > 0 && !doors.approve && shown.filter !== "pending") {
      const approve = () => {
        show("pending");
        bringIntoView(listBox.current);
      };
      return { line: { lead: "Next:", says: `${asking} ${asking === 1 ? "entry is" : "entries are"} waiting for you.` }, press: { label: "Approve entries", onPress: approve } };
    }
    if (terms.job && terms.closePress) return { line: { says: terms.job }, press: terms.closePress };
    return room.dock;
  })();

  return (
    // As wide as the Dock, which runs to the edge of a phone past the card.
    <div data-entries-screen="" style={{ margin: "0 -14px", padding: "0 14px" }}>
      <RoomCard
        kicker={room.kicker}
        title="Entries"
        state={terms.entries.open ? "Open" : "Closed"}
        saves={{ ...saves, ...add.saves }}
        dock={
          <Dock
            line={late && !ticks ? { says: late.says } : job.line}
            press={job.press}
            second={
              ticks && (
                <button type="button" className="r-second" disabled={removing.busy} onClick={() => setTicks(null)}>
                  Cancel
                </button>
              )
            }
          />
        }
      >
        <div className="f-figures" role="group" aria-label="Who is in" data-reads="">
          {figures.map((f) => (
            <button key={f.filter} type="button" aria-pressed={shown.filter === f.filter} data-figure={f.filter} className={f.count === 0 ? "is-none" : undefined} onClick={() => show(f.filter)}>
              <span>{f.label}</span>
              <b>{f.figure}</b>
            </button>
          ))}
        </div>
        <EntriesLine {...terms.line} />
        <EntriesCustomise
          entries={terms.entries}
          nobodyIn={players.length === 0}
          event={{ ...event, organizationName: event.organizationName ?? "", guestEntryOpen: Boolean(event.guestEntryOpen), closeWords: event.closeWords ?? "", startOn: event.startOn ?? "" }}
          howIn={room.howIn}
          isAdmin={isAdmin}
          locked={locked}
          archived={archived}
        />
        <AddPlayers {...add.fold} />
        <RoomNotices now={notices} />
        <div ref={listBox}>
          <FieldList {...list} />
        </div>
        {!ticks && !doors.bulk && players.length > 0 && (
          <Several
            onPress={() => {
              setRemoving({ busy: false, problem: "" });
              setTicks(new Set());
            }}
          />
        )}
        <EntriesFolds {...room.folds} reinstateDoor={doors.reinstate} />
        {room.archived ? (
          <RoomState kind="locked" says={room.archived} wayOut={null} />
        ) : (
          <div className="f-lock">
            <ScopeLockBanner locks={fieldLocks} correction={correction} isAdmin={isAdmin} open={underWay} />
          </div>
        )}
      </RoomCard>
    </div>
  );
}

/** "Remove several", quiet, under the list. A row with an unsaved change stays open, and the Dock says so. */
function Several({ onPress }: { onPress: () => void }) {
  const card = useRoom();
  return (
    <div className="f-several">
      <button type="button" className="r-press" onClick={() => card.closeRow() && onPress()}>
        {REMOVE_SEVERAL}
      </button>
    </div>
  );
}

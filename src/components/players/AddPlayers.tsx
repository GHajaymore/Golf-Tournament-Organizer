"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { addMembersToEvent, addWholeRosterToEvent } from "@/app/actions/roster";
import { addSignup } from "@/app/actions/tournament";
import { useGolfTerms } from "@/components/GolfTermsProvider";
import { Icon } from "@/components/Icon";
import { ImportMembersButton } from "@/components/ImportMembers";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import Link from "@/components/RoomLink";
import { SeenLine } from "@/components/SeenLine";
import {
  ADD_AS_RESERVE,
  ADD_PLAYERS,
  ADD_PLAYERS_OPENED,
  ADD_SOMEBODY_NEW,
  NO_MEMBER_MATCHES,
  NO_NEW_PLAYER,
  ROSTER_EMPTY,
  WAY_NAME,
  addButton,
  addPlayersHolds,
  cannotYet,
  changedUnderTheScreen,
  memberRow,
  membersButton,
  membersFound,
  newPlayerDoor,
  newPlayerOffered,
  newPlayerSignup,
  notInTheFieldNow,
  playerAdded,
  searchMembersHint,
  tickedAnswer,
  toPick,
  typedNewPlayer,
  underTheForm,
  waysInOrder,
  wholeRoster,
  wholeRosterOffered,
  willBeLeftOut,
  type AddMember,
  type AddWay,
  type NewPlayerBoxes,
  type Pointer,
} from "@/lib/domain/add-players";
import { CODES_TURNED_ON, ENTRY_STANDINGS, STANDING_CHOICE, guestCodesNote, memberWithoutEmail, rosterNoEmailYet, standingHint } from "@/lib/domain/entry-standing";
import { flightOptionLabel } from "@/lib/domain/flight-label";
import { HANDICAP_BODIES, bodyInProse, bodyShortLabel, handicapBody as bodyById } from "@/lib/domain/handicap-body";
import { NOBODY_LEFT_TO_ADD, PRESS_IT_AGAIN, afterWholeRoster, beforeSelectAll, beforeWholeRoster, leftOutLines, sharesAName, wholeRosterButton, type LeftOut } from "@/lib/domain/roster-entry";
import { EMAIL_MAX, PERSON_NAME_MAX, PHONE_MAX, PLACE_MAX } from "@/lib/domain/typed-limits";
import { listNames } from "@/lib/format";
import { inWords, mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { Choice } from "../room/Choice";
import type { DockPress } from "../room/Dock";
import { useRoom, type Room, type RowSave } from "../room/RoomCard";
import type { FieldDoors } from "@/lib/domain/field-change";
import "./add-players.css";

/**
 * "ADD PLAYERS" ON THE ENTRIES ROOM (S3 of K7, piece E3; the UI/UX Lead's design of 27 Dec 2026, sections 0.4, 0.7, 1 and 3).
 *
 * ONE FOLD, THREE WAYS IN: from the club's members, somebody new, from a file. Open when nobody is in, closed once somebody is,
 * and then as it was left for the visit. Only the order of the ways follows the pointer; every way is on every device.
 *
 * NOTHING HERE IS A FILLED BUTTON: the one primary is the dock's (`room-kit.test.tsx`). So the fold comes in two parts, as the
 * list does (`FieldList`): `useAddPlayers`, called by the room, which holds what is ticked and typed and answers what the dock
 * does; and `AddPlayers`, drawn inside the card with the hook's `fold`.
 *   - The whole roster is the dock's own press while nobody is in (`dockPress`; the design's dock rule 2).
 *   - Ticked members, and "Add somebody new", are each a line of the room (`saves`): the dock holds their Add with Cancel beside
 *     it, one line is open at a time, and a tick or a letter is never lost to another line's press.
 *
 * NO RULE, DOOR OR PAYLOAD IS NEW. The three doors are the old screen's (`addWholeRosterToEvent`, `addMembersToEvent`,
 * `addSignup`) with its payloads, and every press goes through `inWords`: an answer that never came is heard, and is never called
 * added. None of the three writes over a figure somebody saw, so there is nothing for `useSeenFigures` to keep: the one press sends
 * WHO its button showed, which is that door's own "seen".
 *
 * The file way is the room's to hand in (`file`): its doors are being moved by the entry-file change, and are not built twice.
 */

/** The room's two lines this fold may open. */
export const ADD_MEMBERS_ROW = "add-members";
export const ADD_NEW_ROW = "add-new";

/** The club's handicap body in the form's words (`domain/handicap-body.ts`), as the page hands it to the old screen. */
export interface BodyWords {
  id: string;
  label: string;
  prose: string;
  number: string;
}

export interface AddPlayersInput {
  eventName: string;
  /** The club's own name, for the member-or-guest hint; "" where the page has none. */
  clubName: string;
  /** The club's members as the picker reads them (`rosterForEvent`). */
  members: readonly AddMember[];
  /** How many are in the field in any state: confirmed, waiting, or awaiting approval. */
  entered: number;
  /** The places left in the field; null where it has no limit. */
  places: number | null;
  /** The field's doors (`fieldDoors`): each its refusal in a sentence, or null where it is open. */
  doors: FieldDoors;
  /** What this person's role may do at all. A door that is not hers is not drawn, and says nothing. */
  may: { add: boolean };
  /** The tournament is under way: the press is a late entry. */
  underWay: boolean;
  /** Whether an entry without an email turns round codes on (`entryNeedsEmail`). */
  needsEmail: boolean;
  /** Whether this tournament asks every member for a mobile (`phoneRequiredFor`). */
  phoneRequired: boolean;
  handicapBody: BodyWords;
  /** The form's flight (`addFlightPick`): offered, required (a launched round robin), or not drawn. */
  addFlight: "offered" | "required" | null;
  flights: readonly { id: string; label: string; tee?: string | null }[];
  /** A knockout whose draw is made takes a reserve on the waiting list instead (`reserveOffered`). */
  offerReserve: boolean;
  /** The third way's body, "From a file", as the room draws it; left out, the way is not offered. */
  file?: ReactNode;
}

export interface AddPlayersProps extends AddPlayersInput {
  open: boolean;
  /** Null until one is chosen on an empty roster: the pointer then says which is drawn. */
  way: AddWay | null;
  ticks: ReadonlySet<string>;
  boxes: NewPlayerBoxes;
  /** Which press is out, if one is: its boxes and ticks are shut until the answer comes. */
  busy: "whole" | "ticks" | "new" | null;
  /** The whole roster is the dock's press now. */
  wholeOffered: boolean;
  /** Words that the roster or the entries moved under the screen: calm, beside the list. */
  calm: string | null;
  /** Who the one press left out, named under its answer. */
  leftOut: readonly LeftOut[];
  onOpen: (open: boolean) => void;
  onWay: (way: AddWay) => void;
  onTicks: (ticks: ReadonlySet<string>) => void;
  onBoxes: (change: Partial<NewPlayerBoxes>) => void;
  onReserve: (room: Room) => void;
}

/** What a press that did not go says first. The ticks are still on the screen, so nothing is said about copying anything. */
const A_PRESS = { not: "Nobody was added", nothingTyped: true };
const A_NEW_NAME = { not: "Not added" };
const ADDING = "Adding…";

/** What a roster press answered, where it answered, or failed with. */
type NotAdded = { error?: string; failed?: PressFailure };
/** What "Add somebody new" answered. */
type NewAnswer = { ok: boolean; error?: string; said?: string; failed?: PressFailure };

/**
 * The room's half of the fold: what is ticked and typed, the dock's press for the whole roster, and what the dock does while one of
 * the fold's two lines is open. Called by the room, which spreads `saves` into its card's, hands `dockPress` to its dock where no
 * line is open and nobody is in, and draws `<AddPlayers {...fold} />` inside the card.
 */
export function useAddPlayers(input: AddPlayersInput): { saves: Record<string, RowSave>; dockPress: DockPress | null; fold: AddPlayersProps } {
  const { eventName, members, entered, doors, may, underWay, addFlight } = input;
  // The club's golf words: a {cart} is a buggy in Britain.
  const golfWords = useGolfTerms();
  const [open, setOpen] = useState(entered === 0);
  // Nobody on the roster: there is nobody to tick, and a club's first field comes from its file, which fills the roster too. Not by
  // touch, where a file is seldom at hand: there it starts on one player (`AddPlayers`, which knows the pointer).
  const [way, setWay] = useState<AddWay | null>(members.length === 0 && input.file ? null : "members");
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  const [boxes, setBoxes] = useState<NewPlayerBoxes>(NO_NEW_PLAYER);
  const [busy, setBusy] = useState<"whole" | "ticks" | "new" | null>(null);
  /** A press is out. Read at the press, not from what was drawn: two presses can land before the screen is drawn again. */
  const out = useRef(false);
  /** What the last roster press said, and which of the two it was. */
  const [rosterSaid, setRosterSaid] = useState<{ of: "whole" | "ticks"; says: string; calm: boolean } | null>(null);
  const [ticksUnsure, setTicksUnsure] = useState(false);
  const [leftOut, setLeftOut] = useState<readonly LeftOut[]>([]);
  const [newSaid, setNewSaid] = useState<string | null>(null);
  const [newUnsure, setNewUnsure] = useState(false);

  const plan = wholeRoster(members);
  const wholeOffered = wholeRosterOffered({ ids: plan.ids, entered, may: may.add, doors });
  // Only who can still be ticked: somebody entered since the tick is not sent again.
  const picked = toPick(members)
    .filter((m) => ticks.has(m.id))
    .map((m) => m.id);

  /** Entered, and said: a member may play without an email (2026-11-07). */
  const alsoSaid = (r: { noEmailYet: string[]; codesTurnedOn?: boolean }): string[] =>
    [r.noEmailYet.length ? rosterNoEmailYet(listNames(r.noEmailYet), golfWords) : "", r.codesTurnedOn ? CODES_TURNED_ON : ""].filter(Boolean);

  /** A roster press that did not answer as expected. Where nobody can say whether they went in, pressing again is safe, and it says so. */
  const notAdded = (of: "whole" | "ticks", r: NotAdded): boolean => {
    const lost = mayHaveGoneThrough(r.failed);
    const says = lost ? PRESS_IT_AGAIN : (r.error ?? "Nobody was added. Press it again.");
    const calm = !lost && changedUnderTheScreen(says);
    setRosterSaid({ of, says, calm });
    // Calm words stand beside the list, so the list is put on the screen for them.
    if (calm) {
      setOpen(true);
      setWay("members");
    }
    return lost;
  };

  // ---- the whole roster: the dock's own press, sent as WHO it showed, in the roster's order
  const addEverybody = async (room: Room) => {
    if (out.current) return;
    out.current = true;
    setBusy("whole");
    setRosterSaid(null);
    setLeftOut([]);
    // What the last press said is not left standing over this one's answer.
    room.say("");
    const r = await inWords(() => addWholeRosterToEvent(plan.ids), A_PRESS);
    out.current = false;
    setBusy(null);
    if (!r.ok || !("added" in r)) {
      notAdded("whole", r);
      return;
    }
    const says = [afterWholeRoster(r), ...alsoSaid(r)].join(" ");
    setLeftOut(r.leftOut);
    // A press that entered nobody is not a success, and is never said under a tick.
    if (r.added > 0) room.say(says);
    else setRosterSaid({ of: "whole", says, calm: false });
  };

  // ---- ticked members: a line of the room, its Add the dock's
  const addTicked = async (room: Room) => {
    if (out.current) return;
    if (picked.length === 0) {
      room.cancel();
      return;
    }
    out.current = true;
    setBusy("ticks");
    setRosterSaid(null);
    setLeftOut([]);
    const r = await inWords(() => addMembersToEvent(picked), A_PRESS);
    out.current = false;
    setBusy(null);
    if (!r.ok || !("added" in r)) {
      setTicksUnsure(notAdded("ticks", r));
      return;
    }
    setTicksUnsure(false);
    const answer = tickedAnswer(r);
    const says = [answer.says, ...alsoSaid(r)].join(" ");
    if (!answer.keepTicks) setTicks(new Set());
    if (answer.entered) room.saved(says);
    else setRosterSaid({ of: "ticks", says, calm: false });
  };

  // ---- somebody new: a line of the room, its Add the dock's
  const addNew = async (room: Room, reserve: boolean) => {
    if (out.current) return;
    // Asked here as the action asks it, so a shut door answers in its own sentence without a trip to the club.
    const door = reserve ? doors.reserve : newPlayerDoor(doors, addFlight, boxes.flightId);
    if (door) {
      setNewSaid(door);
      return;
    }
    const made = newPlayerSignup(boxes, { reserve, flightOffered: addFlight !== null });
    if (!made.ok) {
      setNewSaid(made.says);
      return;
    }
    out.current = true;
    setBusy("new");
    setNewSaid(null);
    const r: NewAnswer = await inWords(() => addSignup(made.input), A_NEW_NAME);
    out.current = false;
    setBusy(null);
    if (!r.ok) {
      // What was typed stays typed. An answer that was lost may have gone in: the line still owes the club one.
      setNewUnsure(mayHaveGoneThrough(r.failed));
      setNewSaid(r.error ?? "Couldn't add that signup.");
      return;
    }
    setNewUnsure(false);
    setBoxes(NO_NEW_PLAYER);
    room.saved(playerAdded(made.input.name, r.said));
  };

  const saves: Record<string, RowSave> = {
    [ADD_MEMBERS_ROW]: {
      label: membersButton(picked.length, eventName),
      dirty: picked.length > 0 || ticksUnsure,
      unsure: ticksUnsure,
      busy: busy === "ticks" ? ADDING : null,
      shut: busy === "ticks",
      problem: rosterSaid?.of === "ticks" && !rosterSaid.calm ? rosterSaid.says : null,
      onSave: (room) => void addTicked(room),
      onCancel: () => {
        setTicks(new Set());
        setTicksUnsure(false);
        setRosterSaid(null);
      },
    },
    [ADD_NEW_ROW]: {
      label: addButton(underWay),
      dirty: typedNewPlayer(boxes) || newUnsure,
      unsure: newUnsure,
      busy: busy === "new" ? ADDING : null,
      shut: busy === "new",
      problem: newSaid,
      onSave: (room) => void addNew(room, false),
      onCancel: () => {
        setBoxes(NO_NEW_PLAYER);
        setNewSaid(null);
        setNewUnsure(false);
      },
    },
  };

  const dockPress: DockPress | null = wholeOffered
    ? {
        label: wholeRosterButton(plan.ids.length, eventName),
        busy: busy === "whole" ? ADDING : null,
        problem: rosterSaid?.of === "whole" && !rosterSaid.calm ? rosterSaid.says : null,
        onPress: (room) => void addEverybody(room),
      }
    : null;

  return {
    saves,
    dockPress,
    fold: {
      ...input,
      open,
      way,
      ticks,
      boxes,
      busy,
      wholeOffered,
      calm: rosterSaid?.calm ? rosterSaid.says : null,
      leftOut,
      onOpen: setOpen,
      onWay: setWay,
      onTicks: (next) => {
        // A new choice: the last answer was about the one before it.
        setRosterSaid(null);
        setTicks(next);
      },
      onBoxes: (change) => {
        setNewSaid(null);
        setBoxes((was) => ({ ...was, ...change }));
      },
      onReserve: (room) => void addNew(room, true),
    },
  };
}

// ---------------------------------------------------------------- the pointer

const COARSE = "(pointer: coarse)";
const hasMedia = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function";
const pointerNow = (): Pointer => (hasMedia() && window.matchMedia(COARSE).matches ? "coarse" : "fine");
/** The server cannot know the pointer: it draws a desk's order, and the browser puts it right as it takes the page over. */
const pointerUnknown = (): Pointer => "fine";
function watchPointer(heard: () => void): () => void {
  if (!hasMedia()) return () => {};
  const media = window.matchMedia(COARSE);
  media.addEventListener("change", heard);
  return () => media.removeEventListener("change", heard);
}

/** Does this line of the room hold something a press elsewhere would lose? */
const holds = (room: Room): boolean => room.save !== null && (room.save.dirty || Boolean(room.save.busy));

/** Who a press leaves out: a line for each reason, every name in full. */
function StayedOut({ who }: { who: readonly LeftOut[] }) {
  return (
    <ul>
      {leftOutLines(who).map((l) => (
        <li key={l.why}>
          {l.words}: {l.names}
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- club members

function ClubMembers({ fold, ask }: { fold: AddPlayersProps; ask: (row: string) => boolean }) {
  const { members, eventName, places, doors, ticks, busy, wholeOffered, calm, leftOut, onTicks } = fold;
  const [typed, setTyped] = useState("");
  // The field takes nobody now: the rule's own sentence stands where the ticks were.
  if (doors.add !== null) {
    return (
      <div className="a-way">
        <p className="a-says">{doors.add}</p>
      </div>
    );
  }
  const pick = toPick(members);
  const found = membersFound(pick, typed);
  const plan = wholeRoster(members);
  const shut = busy !== null;
  const missing = pick.filter((m) => m.missing).length;
  // Who "Select all" would put in beside somebody of their own name. The one press leaves them out; a tick does not.
  const sameNames = wholeOffered ? 0 : found.filter((m) => !m.missing && sharesAName(m.leftOut)).length;
  const allFound = found.length > 0 && found.every((m) => ticks.has(m.id));

  const tick = (id: string) => {
    if (!ask(ADD_MEMBERS_ROW)) return;
    const next = new Set(ticks);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onTicks(next);
  };
  const tickAllFound = () => {
    if (!ask(ADD_MEMBERS_ROW)) return;
    onTicks(allFound ? new Set() : new Set(found.map((m) => m.id)));
  };

  return (
    <div className="a-way">
      <div className="a-top">
        <p className="a-says">
          <b>Add from the club roster</b>
        </p>
        <Link href="/roster" className="r-press">
          Manage members
        </Link>
      </div>
      {wholeOffered && (
        <>
          <p className="a-says">{beforeWholeRoster(plan.ids.length, places, plan.alreadyIn)}</p>
          {plan.staysOut.length > 0 && (
            <div className="a-out">
              {willBeLeftOut(plan.staysOut.length)}
              <StayedOut who={plan.staysOut} />
            </div>
          )}
        </>
      )}
      <SeenLine words={calm} />
      {leftOut.length > 0 && (
        <div className="a-out">
          <strong>Not added</strong>
          <StayedOut who={leftOut} />
        </div>
      )}
      {members.length === 0 ? (
        <p className="a-note">{ROSTER_EMPTY}</p>
      ) : pick.length === 0 ? (
        <>
          <p className="a-says">{NOBODY_LEFT_TO_ADD}</p>
          {/* Until the press that left them out says so itself, just above. */}
          {plan.staysOut.length > 0 && leftOut.length === 0 && (
            <div className="a-out">
              {notInTheFieldNow(plan.staysOut.length)}
              <StayedOut who={plan.staysOut} />
            </div>
          )}
        </>
      ) : (
        <>
          <input className="input a-find" type="search" name="find-member" aria-label="Search members" placeholder={searchMembersHint(pick.length)} value={typed} onChange={(e) => setTyped(e.target.value)} />
          {missing > 0 && (
            <p className="a-warn">
              {cannotYet(missing, pick.length)}. Each is missing a contact detail this tournament needs, marked below. Add it under Manage members, then pick them here.
            </p>
          )}
          {sameNames > 0 && <p className="a-says">{beforeSelectAll(sameNames)}</p>}
          {found.length > 0 && (
            <label className="a-all">
              <input type="checkbox" name="add-all-found" checked={allFound} disabled={shut} onChange={tickAllFound} />
              <span>Select all{typed.trim() ? " matching" : ""}</span>
            </label>
          )}
          <div className="a-members">
            {found.map((m) => {
              const row = memberRow(m);
              const under = [row.number, row.why].filter(Boolean).join(" · ");
              return (
                <label key={m.id} className="a-member" data-add-member={m.id}>
                  <input type="checkbox" name="add-member" value={m.id} checked={ticks.has(m.id)} disabled={shut} onChange={() => tick(m.id)} />
                  <span className="a-who">
                    <span className="a-name">{m.name}</span>
                    {under && <span className={`a-line2${row.stops ? " is-stop" : ""}`}>{under}</span>}
                  </span>
                  <span className="a-figure">{row.figure}</span>
                </label>
              );
            })}
            {found.length === 0 && <p className="a-nobody">{NO_MEMBER_MATCHES}</p>}
          </div>
          {ticks.size === 0 && <p className="a-note">Tick who is playing: the button to add them to {eventName} comes with the first tick.</p>}
        </>
      )}
      {/* The members list is offered here, never asked for before the first event. Outside the branches above, so its answer
          stays on screen when the list it fills replaces "empty". */}
      <ImportMembersButton />
    </div>
  );
}

// ---------------------------------------------------------------- somebody new

function SomebodyNew({ fold, ask, room }: { fold: AddPlayersProps; ask: (row: string) => boolean; room: Room }) {
  const { clubName, places, doors, needsEmail, phoneRequired, handicapBody, addFlight, flights, offerReserve, boxes, busy, onBoxes, onReserve } = fold;
  const fid = useId();
  const form = useRef<HTMLDivElement>(null);
  // Shut under the keyboard (Enter in a box adds), the box lets go of it: refused, the line is still open and the keyboard goes back in.
  const shut = busy !== null;
  const lineOpen = room.open === ADD_NEW_ROW;
  const wasShut = useRef(shut);
  useEffect(() => {
    if (wasShut.current && !shut && lineOpen && document.activeElement === document.body) form.current?.querySelector<HTMLInputElement>("input")?.focus();
    wasShut.current = shut;
  }, [shut, lineOpen]);
  // A society is not a club, and this form says so.
  const org = useOrgProfile();
  const golfWords = useGolfTerms();
  // Where the field takes nobody, and no late entry with a flight is taken either, the rule's own sentence stands where the boxes were.
  if (!newPlayerOffered(doors, addFlight)) {
    return (
      <div className="a-way">
        <p className="a-says">{doors.add}</p>
      </div>
    );
  }
  const guest = boxes.standing === "guest";
  // A visitor's own body ("" = the club's): the number box takes their body's words.
  const theirs = bodyById(boxes.visitorBody);
  const body: BodyWords = theirs ? { id: theirs.id, label: bodyShortLabel(theirs), prose: bodyInProse(theirs), number: theirs.number } : handicapBody;
  const door = newPlayerDoor(doors, addFlight, boxes.flightId);
  const whyGreyed = `${fid}-why`;

  /** A box was typed in: the room's line is asked for, and the letter is kept whether or not the room gave it. */
  const change = (c: Partial<NewPlayerBoxes>) => {
    ask(ADD_NEW_ROW);
    onBoxes(c);
  };

  return (
    <div
      ref={form}
      className="a-way"
      // The keyboard in a box is somebody adding a player: the dock's Add comes with it.
      onFocus={() => void ask(ADD_NEW_ROW)}
      onKeyDown={(e) => {
        if (!lineOpen || e.defaultPrevented) return;
        if (e.key === "Escape") room.cancel();
        // Enter in a box is the dock's Add. A choice, a list and a press keep their own Enter.
        if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "radio" && room.save && !room.save.busy) {
          e.preventDefault();
          room.save.onSave(room);
        }
      }}
    >
      <p className="a-says">
        <b>{ADD_SOMEBODY_NEW}</b>
      </p>
      <p className="a-note">Anybody added here joins the {org.noun} roster too, so you only enter their details once.</p>
      <fieldset disabled={shut}>
        <div className="a-boxes">
          <div className="a-box is-wide">
            <label className="a-lab" htmlFor={`${fid}-name`}>
              Player name
            </label>
            <input id={`${fid}-name`} name="new-name" className="input" type="text" value={boxes.name} maxLength={PERSON_NAME_MAX} placeholder="Full name" onChange={(e) => change({ name: e.target.value })} />
          </div>
          {/* MEMBER OR GUEST (Ajay, 2026-11-07), above Email, with the hint. */}
          <div className="a-box is-wide">
            <span className="a-lab">Member or guest</span>
            <Choice
              name="new-standing"
              label="Member or guest"
              value={boxes.standing}
              options={ENTRY_STANDINGS.map((s) => ({ value: s, says: STANDING_CHOICE[s] }))}
              onPick={(v) => change({ standing: v === "guest" ? "guest" : "member" })}
              across={2}
            />
            <p className="a-note" data-testid="standing-hint">
              {standingHint(clubName, golfWords)}
            </p>
            {/* Before the press: a guest has no email, so on a tournament without round codes this add turns them on. */}
            {guest && guestCodesNote(needsEmail) && (
              <p className="a-note" data-testid="guest-codes-note">
                {guestCodesNote(needsEmail)}
              </p>
            )}
          </div>
          {/* A guest is asked for neither: an email on the entry would make a sign-in account. */}
          {!guest && (
            <>
              <div className="a-box">
                <label className="a-lab" htmlFor={`${fid}-email`}>
                  Email <span>· optional, lets them sign in</span>
                </label>
                <input id={`${fid}-email`} name="new-email" className="input" type="email" value={boxes.email} maxLength={EMAIL_MAX} placeholder="name@email" onChange={(e) => change({ email: e.target.value })} />
                {/* Before the press: on a tournament without round codes, this add turns them on. */}
                {!boxes.email.trim() && <span className="a-note">{memberWithoutEmail(needsEmail)}</span>}
              </div>
              <div className="a-box">
                <label className="a-lab" htmlFor={`${fid}-phone`}>
                  Mobile {phoneRequired && <span>· required</span>}
                </label>
                <input id={`${fid}-phone`} name="new-phone" className="input" type="tel" value={boxes.phone} maxLength={PHONE_MAX} required={phoneRequired} placeholder="+1…" onChange={(e) => change({ phone: e.target.value })} />
              </div>
            </>
          )}
          {/* A visitor from another country plays off their own body's index. Folded away: almost every entrant is local. */}
          <div className="a-box is-wide">
            {boxes.visitorOpen ? (
              <>
                <label className="a-lab" htmlFor={`${fid}-body`}>
                  Visitor&rsquo;s handicap body
                </label>
                <select id={`${fid}-body`} name="new-body" className="input" value={boxes.visitorBody} onChange={(e) => change({ visitorBody: e.target.value })}>
                  <option value="">{`${handicapBody.label === "Association" ? "This club's national association" : handicapBody.label} (this club's)`}</option>
                  {HANDICAP_BODIES.filter((b) => b.id !== handicapBody.id).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              // Opening the line types nothing, so the room's line is not asked for by it.
              <button type="button" className="r-press" onClick={() => onBoxes({ visitorOpen: true })}>
                Visitor from another country?
              </button>
            )}
          </div>
          <div className="a-box is-wide">
            <span className="a-lab">Handicap source</span>
            <Choice
              name="new-source"
              label="Handicap source"
              value={boxes.source}
              options={[
                { value: "ghin", says: body.label },
                { value: "manual", says: "Manual" },
                { value: "none", says: "None" },
              ]}
              onPick={(v) => change({ source: v === "ghin" || v === "none" ? v : "manual" })}
              across={3}
            />
          </div>
          <div className="a-box">
            <label className="a-lab" htmlFor={`${fid}-hcp`}>
              {boxes.source === "ghin" ? "Handicap index" : "Handicap"}
            </label>
            {/* Text, not a number box: a plus handicap is typed "+2.4", which a number box refuses to hold. */}
            <input
              id={`${fid}-hcp`}
              name="new-handicap"
              className="input"
              type="text"
              inputMode="text"
              value={boxes.handicap}
              placeholder="12.4"
              disabled={boxes.source === "none"}
              aria-describedby={boxes.source === "none" ? whyGreyed : undefined}
              onChange={(e) => change({ handicap: e.target.value })}
            />
          </div>
          <div className="a-box">
            <label className="a-lab" htmlFor={`${fid}-ghin`}>
              {body.number.charAt(0).toUpperCase() + body.number.slice(1)}
            </label>
            <input
              id={`${fid}-ghin`}
              name="new-ghin"
              className="input"
              type="text"
              value={boxes.ghin}
              placeholder="0000000"
              disabled={boxes.source !== "ghin"}
              aria-describedby={boxes.source !== "ghin" ? whyGreyed : undefined}
              onChange={(e) => change({ ghin: e.target.value })}
            />
          </div>
          {/* Why a box here is greyed: the source chosen above decides which apply, and the way to open one is to choose another. */}
          {boxes.source !== "ghin" && (
            <p id={whyGreyed} className="a-note">
              {boxes.source === "none" ? `Choose ${body.label} or Manual above to enter a handicap.` : `Choose ${body.label} above to enter a ${body.number}.`}
            </p>
          )}
          <div className="a-box is-wide">
            <span className="a-lab">Handicap is a…</span>
            <Choice
              name="new-kind"
              label="Handicap is a…"
              value={boxes.kind}
              options={[
                { value: "18", says: "18-hole index" },
                { value: "9", says: "9-hole index" },
              ]}
              onPick={(v) => change({ kind: v === "9" ? "9" : "18" })}
              across={2}
              shut={boxes.source === "none"}
            />
          </div>
          <div className="a-box">
            <label className="a-lab" htmlFor={`${fid}-club`}>
              Home club
            </label>
            <input id={`${fid}-club`} name="new-club" className="input" type="text" value={boxes.homeClub} maxLength={PLACE_MAX} placeholder="Optional" onChange={(e) => change({ homeClub: e.target.value })} />
          </div>
          {/* THE FLIGHT, WITH THE ENTRY: offered where one division is a complete setup, required in a launched round robin. */}
          {addFlight && flights.length > 0 && (
            <div className="a-box">
              <label className="a-lab" htmlFor={`${fid}-flight`}>
                Flight <span>{addFlight === "required" ? "· required in a round robin" : "· optional"}</span>
              </label>
              <select id={`${fid}-flight`} name="new-flight" className="input" value={boxes.flightId} onChange={(e) => change({ flightId: e.target.value })}>
                <option value="">{addFlight === "required" ? "Choose a flight" : "No flight yet"}</option>
                {flights.map((f) => (
                  <option key={f.id} value={f.id}>
                    {flightOptionLabel(f.label, f.tee)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </fieldset>
      {/* Said before the press, in the rule's own words: what this entry still needs for its door to open. */}
      {door && <p className="a-note">{door}</p>}
      {/* A KNOCKOUT WHOSE DRAW IS MADE takes a reserve instead: the way out its refusal names, one press away, and never filled. */}
      {offerReserve && !doors.reserve && (
        <button
          type="button"
          className="r-press"
          aria-disabled={shut ? true : undefined}
          onClick={() => {
            if (shut) return;
            ask(ADD_NEW_ROW);
            onReserve(room);
          }}
        >
          <Icon name="plus" /> {ADD_AS_RESERVE}
        </button>
      )}
      {underTheForm({ source: boxes.source, bodyProse: body.prose, places }).map((line) => (
        <p key={line} className="a-note">
          {line}
        </p>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the fold

export function AddPlayers(fold: AddPlayersProps) {
  const room = useRoom();
  const pointer = useSyncExternalStore(watchPointer, pointerNow, pointerUnknown);
  const region = useId();
  const waysBox = useRef<HTMLDivElement>(null);
  const { may, open, way, doors, addFlight, file, onOpen, onWay } = fold;
  const { open: line, backTo, fixed } = room;
  const mine = line === ADD_MEMBERS_ROW || line === ADD_NEW_ROW;

  /**
   * A LINE FIXED UNDER THE PERSON WHO HAS IT OPEN: the field was locked (the first score came in), entries were closed to this
   * door, or the right to add was taken away. Its boxes or ticks go, the dock's Add with them, and the card says so (`room.fixed`).
   */
  const newShut = !may.add || !newPlayerOffered(doors, addFlight);
  const membersShut = !may.add || doors.add !== null;
  useEffect(() => {
    if (line === ADD_NEW_ROW && newShut) fixed(ADD_NEW_ROW, true);
    if (line === ADD_MEMBERS_ROW && membersShut) fixed(ADD_MEMBERS_ROW, true);
  }, [line, newShut, membersShut, fixed]);

  // Closed by its own Add or Cancel, the keyboard goes back to the way that was chosen: never into a box, which would open the line again.
  const wasMine = useRef(false);
  useEffect(() => {
    if (!mine && wasMine.current && (backTo === ADD_MEMBERS_ROW || backTo === ADD_NEW_ROW)) waysBox.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus();
    wasMine.current = mine;
  }, [mine, backTo]);

  // A door that is not hers is not drawn as a press, and says nothing.
  if (!may.add) return null;

  const hasFile = file !== undefined && file !== null;
  const ways = waysInOrder(pointer, hasFile);
  const start: AddWay = way ?? (pointer === "coarse" ? "new" : "file");
  const shown: AddWay = ways.includes(start) ? start : "members";

  /** Asks the room for one of the fold's lines. False where another line holds a change nobody has saved: the dock says so. */
  const ask = (row: string): boolean => {
    if (room.open === row) return true;
    const held = holds(room);
    room.openRow(row);
    return !held;
  };
  // FOLDING IT, OR LEAVING A WAY, NEVER LOSES A TICK OR A NAME: the room keeps the line open and the dock says why.
  const turn = () => {
    if (open && mine && !room.closeRow()) return;
    onOpen(!open);
  };
  const pickWay = (value: string) => {
    const next = ways.find((w) => w === value);
    if (!next || next === shown) return;
    if (mine && !room.closeRow()) return;
    onWay(next);
  };

  return (
    <div className="r-more" data-add-players="">
      <button type="button" className="r-more-press a-fold-press" aria-expanded={open} aria-controls={region} onClick={turn}>
        <span className="r-more-words">
          <span className="r-more-title">{ADD_PLAYERS}</span>
          <span className="r-more-holds">{open ? ADD_PLAYERS_OPENED : addPlayersHolds(hasFile)}</span>
        </span>
        <Icon name={open ? "caret-up" : "caret-down"} />
      </button>
      <div id={region} className="r-more-rows" hidden={!open}>
        {open && (
          <>
            <div className="a-ways" ref={waysBox}>
              <Choice name="add-way" label="How to add players" value={shown} options={ways.map((w) => ({ value: w, says: WAY_NAME[w] }))} onPick={pickWay} across={3} />
            </div>
            {shown === "members" && <ClubMembers fold={fold} ask={ask} />}
            {shown === "new" && <SomebodyNew fold={fold} ask={ask} room={room} />}
            {shown === "file" && <div className="a-way">{file}</div>}
          </>
        )}
      </div>
    </div>
  );
}

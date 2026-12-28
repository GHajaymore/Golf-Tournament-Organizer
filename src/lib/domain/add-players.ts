import { listNames } from "@/lib/format";
import type { EntryStanding } from "./entry-standing";
import { hasIndex, indexLabel } from "./handicap-label";
import { STAFF_HANDICAP_REFUSAL, parseHandicapInput } from "./registration-intake";
import { rowWhy, type LeftOut, type LeftOutWhy } from "./roster-entry";
import { saysChangedElsewhere } from "./seen-figure";

/**
 * "ADD PLAYERS" ON THE ENTRIES ROOM, AS RULES (S3 of K7, piece E3; the UI/UX Lead's design of 27 Dec 2026, sections 0.4, 0.7, 1, 3).
 *
 * NO RULE HERE IS NEW. Each is the old screen's (`RosterPicker`, and the add-one-player card of `RegistrationClient`), said once
 * so the fold (`components/players/AddPlayers.tsx`) and its tests read one answer: who the picker offers and what a row says of
 * them, who the one press would put in, what ticked members' answer says, and the payload "Add somebody new" sends. The doors are
 * the actions' own; nothing here decides whether somebody may be entered.
 */

// ---------------------------------------------------------------- the fold and its three ways

export type AddWay = "members" | "new" | "file";
/** What the browser says of the pointer: a mouse, or a finger. Never read from the device's name. */
export type Pointer = "fine" | "coarse";

export const ADD_PLAYERS = "Add players";
/** Under the fold's name while it is open. */
export const ADD_PLAYERS_OPENED = "Choose a way in.";
export const WAY_NAME: Record<AddWay, string> = { members: "Club members", new: "Somebody new", file: "From a file" };

/** What the fold holds, said while it is closed. A file is promised only where the room hands that way in. */
export const addPlayersHolds = (hasFile: boolean): string => (hasFile ? "From the club's members, somebody new, or a file" : "From the club's members, or somebody new");

/**
 * The ways, in the order of the pointer. Set-up is desk work (a file, or the whole roster) and the day is phone work at the
 * starter's table (a late entry), so only the order changes: every way is on every device.
 */
export function waysInOrder(pointer: Pointer, hasFile: boolean): AddWay[] {
  const all: AddWay[] = pointer === "coarse" ? ["members", "new", "file"] : ["members", "file", "new"];
  return all.filter((way) => way !== "file" || hasFile);
}

// ---------------------------------------------------------------- club members

/**
 * A member as the picker reads them: the roster's own row (`RosterCandidate`), and, where the page hands it on, where the handicap
 * came from. Without it a member nobody has claimed a figure for reads as the stored 0.
 */
export interface AddMember {
  id: string;
  name: string;
  email: string;
  handicap: number;
  handicapType: string;
  memberNumber: string;
  /** Already entered in the event being filled. */
  entered: boolean;
  /** What they lack to be entered in this tournament, or null. */
  missing: "mobile" | null;
  /** Why the one press would leave them out, or null. */
  leftOut: LeftOutWhy | null;
  /** ghin | manual | none. */
  handicapSource?: string | null;
}

/** Who can be ticked: everybody on the roster who is not in. */
export const toPick = (members: readonly AddMember[]): AddMember[] => members.filter((m) => !m.entered);

/** What a search finds: by name, email or member number, in the roster's own order. Nothing typed is everybody. */
export function membersFound(pick: readonly AddMember[], typed: string): AddMember[] {
  const q = typed.trim().toLowerCase();
  if (!q) return [...pick];
  return pick.filter((m) => m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q) || m.memberNumber.toLowerCase().includes(q));
}

export const NO_HANDICAP = "No handicap";
const NEEDS_A_MOBILE = "Needs a mobile number";

/** What a member's row says beside the name: the number that tells two of one name apart, the figure, and one line of why. */
export function memberRow(m: AddMember): { number: string; figure: string; why: string; stops: boolean } {
  return {
    number: m.memberNumber ? `#${m.memberNumber}` : "",
    // The nine-hole mark is the label's own, said once.
    figure: hasIndex(m) ? indexLabel(m) : NO_HANDICAP,
    // What stops them, or else what to check before the tick.
    why: m.missing ? NEEDS_A_MOBILE : rowWhy(m.leftOut),
    stops: m.missing !== null,
  };
}

/** How many of those offered cannot be entered yet, said over the list before anybody ticks them. "" for none. */
export function cannotYet(missing: number, of: number): string {
  if (missing === 0) return "";
  return missing === of ? "None of these members can be entered yet" : `${missing} of these members can't be entered yet`;
}

/** Over the names the one press will not put in, before it is pressed; and over those who are neither in nor to be ticked. */
export const willBeLeftOut = (n: number): string => `${n} will be left out:`;
export const notInTheFieldNow = (n: number): string => `${n} ${n === 1 ? "is" : "are"} not in the field:`;

export const searchMembersHint = (n: number): string => `Search ${n} member${n === 1 ? "" : "s"}…`;
export const NO_MEMBER_MATCHES = "No members match that search.";
/** In the list's place while the club has no members on file. The import is offered under it, never asked for before the first event. */
export const ROSTER_EMPTY =
  "The roster is empty. Everybody you add as somebody new, or from a list, joins it, so next season's field is a few presses. Or bring in your whole members list now and tick who is playing.";

/** The dock's word while members are ticked: how many, and where. With none, the old screen's own. */
export const membersButton = (n: number, eventName: string): string => (n === 0 ? `Add to ${eventName}` : `Add ${n} ${n === 1 ? "member" : "members"} to ${eventName}`);

/**
 * Who the one press would put in, as the server will answer it: by WHO and in the roster's order, never only how many
 * (`addWholeRosterToEvent` enters them only if they are still the ones).
 */
export function wholeRoster(members: readonly AddMember[]): { ids: string[]; staysOut: LeftOut[]; alreadyIn: number } {
  return {
    ids: members.filter((m) => !m.entered && !m.leftOut).map((m) => m.id),
    staysOut: members.flatMap((m) => (m.leftOut ? [{ name: m.name, why: m.leftOut }] : [])),
    alreadyIn: members.filter((m) => m.entered && !m.leftOut).length,
  };
}

/**
 * Is the whole roster the dock's one press (the design's dock rule 2)? While nobody is in, the add and the list doors are open, it
 * is this person's to press, and there are two or more to put in: one member alone is a tick.
 */
export function wholeRosterOffered({ ids, entered, may, doors }: { ids: readonly string[]; entered: number; may: boolean; doors: { add: string | null; bulk: string | null } }): boolean {
  return may && entered === 0 && doors.add === null && doors.bulk === null && ids.length >= 2;
}

/**
 * What ticked members' answer says, in the old screen's words. `entered`: did anybody go in, to the field or its waiting list? An
 * answer that entered nobody is never drawn as a success. `keepTicks`: only where nobody went in for want of a mobile, so "pick
 * them again" does not mean "which were they?".
 */
export function tickedAnswer(r: { added: number; waitlisted: number; skipped: number; needPhone: readonly string[] }): { says: string; entered: boolean; keepTicks: boolean } {
  const bits = [`Added ${r.added}`];
  if (r.waitlisted) bits.push(`${r.waitlisted} waitlisted`);
  if (r.skipped) bits.push(`${r.skipped} already in the field`);
  if (r.needPhone.length) bits.push(`no mobile for ${listNames([...r.needPhone])} — not entered`);
  const nobodyForAMobile = r.added === 0 && r.needPhone.length > 0;
  if (nobodyForAMobile) bits.push("add their details under Manage members, then pick them again");
  return { says: `${bits.join(" · ")}.`, entered: r.added > 0 || r.waitlisted > 0, keepTicks: nobodyForAMobile };
}

/**
 * Words that say the roster or the entries moved under the screen: said calmly beside the list, never as an alert. The seen-figure
 * rule's own words, and the one press's "changed after this screen was opened".
 */
export const changedUnderTheScreen = (words: string | undefined | null): boolean => saysChangedElsewhere(words) || (!!words && / changed after this screen was opened\. /.test(words));

// ---------------------------------------------------------------- somebody new

/** The form's eleven lines, as typed. */
export interface NewPlayerBoxes {
  name: string;
  standing: EntryStanding;
  email: string;
  phone: string;
  /** The visitor's line is unfolded. Not something typed. */
  visitorOpen: boolean;
  /** A visitor's own handicap body, or "" for the club's. */
  visitorBody: string;
  source: "ghin" | "manual" | "none";
  handicap: string;
  ghin: string;
  kind: "18" | "9";
  homeClub: string;
  flightId: string;
}

export const NO_NEW_PLAYER: NewPlayerBoxes = {
  name: "",
  standing: "member",
  email: "",
  phone: "",
  visitorOpen: false,
  visitorBody: "",
  source: "manual",
  handicap: "",
  ghin: "",
  kind: "18",
  homeClub: "",
  flightId: "",
};

/** Is anything in the form that closing it would lose? */
export const typedNewPlayer = (b: NewPlayerBoxes): boolean => (Object.keys(NO_NEW_PLAYER) as (keyof NewPlayerBoxes)[]).some((box) => box !== "visitorOpen" && b[box] !== NO_NEW_PLAYER[box]);

/** What `addSignup` is sent: the old screen's payload, box for box. */
export interface NewPlayerSignup {
  name: string;
  handicap: number;
  standing: string;
  email: string;
  phone: string;
  ghin: string;
  handicapBodyId: string;
  homeClub: string;
  handicapSource: string;
  handicapType: string;
  flightId: string | undefined;
  reserve: true | undefined;
}

export const ENTER_A_NAME = "Enter a player name.";

/**
 * The payload, or why what is typed cannot be sent. Only the two refusals the old screen made before its press; every other rule
 * is the action's, and is not copied here (a copy refused entries the action took, 11 Sep 2026).
 */
export function newPlayerSignup(b: NewPlayerBoxes, { reserve, flightOffered }: { reserve: boolean; flightOffered: boolean }): { ok: true; input: NewPlayerSignup } | { ok: false; says: string } {
  if (!b.name.trim()) return { ok: false, says: ENTER_A_NAME };
  // The one reading: "+2.4" is a plus handicap, 2.4 better than scratch.
  const h = parseHandicapInput(b.handicap);
  if (!h.ok) return { ok: false, says: STAFF_HANDICAP_REFUSAL[h.why] };
  const guest = b.standing === "guest";
  return {
    ok: true,
    input: {
      name: b.name,
      // An empty box goes as empty: sent as 0 it made every blank a scratch golfer.
      handicap: h.source === "none" ? Number.NaN : h.value,
      standing: b.standing,
      // A guest is asked for neither, and nothing typed before the switch goes.
      email: guest ? "" : b.email,
      phone: guest ? "" : b.phone,
      ghin: b.ghin,
      handicapBodyId: b.visitorBody,
      homeClub: b.homeClub,
      handicapSource: b.source,
      handicapType: b.kind,
      // A reserve waits on the waiting list; a late entry with a flight goes straight into it.
      flightId: !reserve && flightOffered && b.flightId ? b.flightId : undefined,
      reserve: reserve ? true : undefined,
    },
  };
}

/** The field's doors this fold asks, each its refusal in a sentence or null where it is open (`fieldDoors`). */
export interface AddDoors {
  add: string | null;
  bulk: string | null;
  "add-to-flight": string | null;
  reserve: string | null;
}

/** The door the form's press asks: with a flight chosen where one is offered, the flight's; else the field's. */
export const newPlayerDoor = (doors: AddDoors, addFlight: "offered" | "required" | null, flightId: string): string | null =>
  addFlight && flightId ? doors["add-to-flight"] : doors.add;

/** Is the form drawn at all? Where the field takes nobody, only if a late entry with a flight is still taken. */
export const newPlayerOffered = (doors: AddDoors, addFlight: "offered" | "required" | null): boolean => doors.add === null || (addFlight !== null && doors["add-to-flight"] === null);

export const ADD_SOMEBODY_NEW = "Add somebody new";
export const addButton = (underWay: boolean): string => (underWay ? "Add late entry" : "Add to field");
export const ADD_AS_RESERVE = "Add as a reserve";
/** Said at the top of the card: who went in, and what the club says is left to do for them. */
export const playerAdded = (name: string, said: string | undefined): string => `${name.trim()} added.${said ? ` ${said}` : ""}`;
export const FIELD_FULL_NEW = "The field is full, so a new name goes to the waiting list.";

/** Under the form, before the press: where a new name goes, and that a body's index is typed. */
export function underTheForm({ source, bodyProse, places }: { source: NewPlayerBoxes["source"]; bodyProse: string; places: number | null }): string[] {
  return [
    ...(places === 0 ? [FIELD_FULL_NEW] : []),
    ...(source === "ghin"
      ? [`Indexes aren't read from ${bodyProse} automatically yet — type this player's index as ${bodyProse} shows it.`]
      : places === 0
        ? []
        : ["Auto-confirms while under capacity; overflow goes to the waitlist."]),
  ];
}

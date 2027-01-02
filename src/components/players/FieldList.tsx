"use client";
import { useId, useState, type ReactNode } from "react";
import { setPlayerTee } from "@/app/actions/courses";
import { indexChangeFacts, setPlayerIndex } from "@/app/actions/player-index";
import { setNameWithheld } from "@/app/actions/report-settings";
import { placeInFlight, removeSignup, updateSignup } from "@/app/actions/tournament";
import { answeredWords, type RowAnswer } from "@/lib/domain/entries-room";
import { NO_EMAIL_YET, isGuest } from "@/lib/domain/entry-standing";
import { SEARCH_FROM, fieldCount, fieldRows, fieldShown, nobodyMatches, placedAt, type FieldFilter, type FieldPlayer, type FieldRowView, type FieldRowsInput } from "@/lib/domain/field-rows";
import { hasIndex, indexFigure, indexLabel } from "@/lib/domain/handicap-label";
import { STAFF_HANDICAP_REFUSAL, parseHandicapInput } from "@/lib/domain/registration-intake";
import { saysChangedElsewhere, type Saw, type SawRecord } from "@/lib/domain/seen-figure";
import type { IndexKind } from "@/lib/domain/stored-index";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { EMAIL_MAX } from "@/lib/domain/typed-limits";
import { inWords, mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { useSeenFigures } from "@/components/useStoredFacts";
import { useRoom, type Room, type RowSave } from "../room/RoomCard";
import { RoomState } from "../room/RoomState";
import { useHeldRows } from "../room/useHeldRows";
import { FieldRow, fieldRowId, type FieldRowPress } from "./FieldRow";
import { MembersOffer, RowBadges, RowMoreBoxes, RowOut, type RowMore } from "./FieldRowMore";
import { PendingRow } from "./PendingRow";
import "./entries.css";

/**
 * THE ONE LIST OF PLAYERS on the Entries room (S3 of K7, piece E2; the UI/UX Lead's design of 27 Dec 2026). The old screen's three
 * tables (the field, the waiting list, pending approval) are one list: a row a player, the room's four figures as its filter, a
 * search from thirteen rows up, and all of the field drawn (no paging: a page hides people, the search finds them).
 *
 * A ROW OPENS IN PLACE THROUGH THE ROOM'S ONE OPEN ROW, AND ITS SAVE IS THE DOCK'S. The room card holds which row is open and what
 * the dock does (`RoomCard`'s `saves`), and the card is drawn by the room, above this list. So the list comes in two parts:
 * `useFieldList`, called by the room, which holds what is typed and answers `saves`; and `FieldList`, drawn inside the card with
 * the hook's `list`.
 *
 * NO RULE, DOOR OR PAYLOAD IS NEW. A handicap goes through `setPlayerIndex` and an address through `updateSignup`, as on the old
 * screen, each with what its box showed WHEN THE TYPING BEGAN. That is kept by `useSeenFigures`, and `press` is the only way to
 * either door, so an answer that never came is heard: the row then owes the club an answer and is never called saved. Only what was
 * changed here is sent. What was seen is never read off the row at the press: this list is drawn again by any save on any desk
 * while somebody is in a box.
 */

/** Each field door's refusal as the rule says it, or null where it is open (`fieldDoors`): the handicap's and the details'. */
export interface FieldListDoors {
  index: string | null;
  edit: string | null;
}

export interface FieldListInput extends FieldRowsInput {
  doors: FieldListDoors;
  /** What this person's role may change at all. A door that is not hers is not drawn as a press, and says nothing. */
  may: { index: boolean; details: boolean };
  /** The id of the card's note that says why rows are fixed (`RoomCard`'s `lockNotes`), or null when the card has none. */
  lockNote: string | null;
  /** The figure pressed over the list, or null for everybody. */
  filter: FieldFilter | null;
  /** "Show all" was pressed: the room drops its filter. The search box empties itself. */
  onShowAll: () => void;
  /** All that a row does in the Entries room beside its handicap and email; left out, a row has those two and nothing else. */
  more?: RowMore;
}

/** What the open row's boxes hold: what was typed, else what the club holds. */
export interface Boxes {
  figure: string;
  kind: IndexKind;
  email: string;
  teeId: string | null;
  /** The flight chosen for a player in none; "" for none chosen. */
  groupId: string;
  withheld: boolean;
}
/** What was changed in a row, and nothing else of it: a box nobody touched is not here. */
export type Draft = Partial<Boxes>;

export interface FieldListProps {
  rows: readonly FieldRowView[];
  showTees: boolean;
  showFlight: boolean;
  doors: FieldListDoors;
  may: { index: boolean; details: boolean };
  lockNote: string | null;
  filter: FieldFilter | null;
  onShowAll: () => void;
  more?: RowMore;
  seeded: boolean;
  /** What a player's boxes hold now. */
  boxesOf: (player: FieldPlayer) => Boxes;
  /** A box was changed. */
  onChange: (player: FieldPlayer, change: Draft) => void;
  /** The club's words that this entry was changed on another screen, and whose row they are about. */
  calm: { id: string; says: string } | null;
  /** What was done with an entry while the page was open, until a figure is pressed. */
  answers: Readonly<Record<string, RowAnswer>>;
  onAnswer: (id: string, answer: RowAnswer) => void;
  /** Members still has the figure a saved row had: the offer, under that row. */
  offer: Offer | null;
  onMembers: (offer: Offer, yes: boolean) => void;
  /** Withdraw or Remove is out for this row, and why the last one was refused. */
  out: { id: string; busy: boolean; problem: string } | null;
  onOut: (player: FieldPlayer, room: Room) => void;
}

/** "Make it 12.4 on Members" (2026-10-16), and what was answered: the line keeps its place. */
export interface Offer {
  playerId: string;
  name: string;
  to: number;
  memberFrom: number;
  done: string;
  busy: boolean;
}

/** The dock's word while a player's row is open. */
export const SAVE_PLAYER = "Save player";
/** Said at the top of the card when a row is saved. */
const playerSaved = (name: string): string => `${name} saved.`;
/** In the list's place while the field is empty. */
export const NOBODY_ENTERED = "Nobody has entered yet.";
/** Of an entry another hand took out while the page was open. */
export const NOT_IN_NOW = "No longer entered";
const NOT_SAVED = "Couldn't save that change.";

const kindOf = (p: { handicapType?: string }): IndexKind => (p.handicapType === "9" ? "9" : "18");
/** The figure a handicap box opens on: nothing where nobody has claimed one, never the stored 0. */
const figureOf = (p: FieldPlayer): string => (hasIndex(p) ? indexFigure(p.handicap) : "");
/** The names the hook keeps what was seen under: one decision a player. */
const indexFact = (playerId: string): string => `index:${playerId}`;
const emailFact = (playerId: string): string => `email:${playerId}`;
const teesFact = (playerId: string): string => `tees:${playerId}`;
const factsOf = (id: string) => [indexFact(id), emailFact(id), teesFact(id)];
/** A press with no figure to have seen: what it says when it did not land. */
const A_ROW = { not: "Not saved" };
const AN_OUT = { not: "Nobody was taken out", nothingTyped: true };

/** The newest record a press saw, as `setPlayerIndex` has always been told it: one figure and its kind. */
const newestSeen = (saw: Saw | undefined): SawRecord | undefined => (saw === undefined ? undefined : Array.isArray(saw) ? (saw as readonly SawRecord[])[0] : (saw as SawRecord));
const figureSeen = (saw: Saw | undefined): number | undefined => {
  const figure = newestSeen(saw)?.handicap;
  return typeof figure === "number" ? figure : undefined;
};
const kindSeen = (saw: Saw | undefined): IndexKind | undefined => {
  const kind = newestSeen(saw)?.handicapType;
  return kind === "9" || kind === "18" ? kind : undefined;
};

/** What a row's draft would change of what the club holds now, or why what is typed cannot be sent. */
interface RowChange {
  /** A figure, or the kind of the figure on file: the handicap's door. */
  index: { value: number; kind: IndexKind } | null;
  /** A kind for an entry with no figure: a detail of the entry. */
  kindAlone: IndexKind | null;
  email: string | null;
  tees: { teeId: string | null } | null;
  groupId: string | null;
  withheld: boolean | null;
  /** What is typed is not a handicap: said at the press, in the organizer's words. */
  refusal: string | null;
}
function changeOf(p: FieldPlayer, draft: Draft): RowChange {
  const typed = draft.figure === undefined ? null : parseHandicapInput(draft.figure);
  const refusal = typed !== null && !typed.ok ? `${p.name}: ${STAFF_HANDICAP_REFUSAL[typed.why]}` : null;
  // An emptied box is no claim: nothing is saved of it, and never a scratch handicap.
  const figure = typed !== null && typed.ok && typed.source === "manual" ? typed.value : null;
  /** The figure typed, where it is not the one the club holds. */
  const moved = figure !== null && (!hasIndex(p) || figure !== p.handicap) ? figure : null;
  const kind = draft.kind ?? kindOf(p);
  const kindMoved = kind !== kindOf(p);
  const email = draft.email === undefined ? null : draft.email.trim();
  return {
    index: moved !== null ? { value: moved, kind } : kindMoved && hasIndex(p) ? { value: p.handicap, kind } : null,
    kindAlone: moved === null && kindMoved && !hasIndex(p) ? kind : null,
    email: email !== null && email.toLowerCase() !== (p.email ?? "").trim().toLowerCase() ? email : null,
    tees: draft.teeId !== undefined && draft.teeId !== (p.teeId ?? null) ? { teeId: draft.teeId } : null,
    groupId: draft.groupId && !p.flight ? draft.groupId : null,
    withheld: draft.withheld !== undefined && draft.withheld !== Boolean(p.publicNameWithheld) ? draft.withheld : null,
    refusal,
  };
}
const changes = (c: RowChange): boolean => c.index !== null || c.kindAlone !== null || c.email !== null || c.tees !== null || c.groupId !== null || c.withheld !== null || c.refusal !== null;

/** `said`: what the club did beside it ("Pat has no tee time yet"). */
type Answered = { ok: boolean; error?: string; said?: string; failed?: PressFailure };

/**
 * The room's half of the list: what is typed in each row, and what the dock does while a row is open. Called by the room, which
 * spreads `saves` into its card's and draws `<FieldList {...list} />` inside it.
 */
export function useFieldList(input: FieldListInput): { saves: Record<string, RowSave>; list: FieldListProps } {
  const { players, showTees, showFlight, doors, may, lockNote, filter, onShowAll, more } = input;
  /** What the person saw of each box they changed: the hook keeps it, sends it with the press and hears every answer. */
  const seen = useSeenFigures();
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ id: string; says: string; calm: boolean } | null>(null);
  const [out, setOut] = useState<FieldListProps["out"]>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  /** Told for one showing of the list: a figure pressed again is the club's own list again. */
  const turn = more?.turn ?? 0;
  const [told, setTold] = useState<{ turn: number; by: Readonly<Record<string, RowAnswer>> }>({ turn, by: {} });
  const onAnswer = (id: string, answer: RowAnswer) => setTold((was) => ({ turn, by: { ...(was.turn === turn ? was.by : {}), [id]: answer } }));
  /** Taken out, and put back since by anybody: what was answered there is over. */
  const [left, setLeft] = useState<readonly string[]>([]);
  const here = new Set(players.map((p) => p.id));
  const nowLeft = Object.keys(told.by).filter((id) => !here.has(id));
  if (nowLeft.join() !== left.join()) {
    setLeft(nowLeft);
    setTold({ ...told, by: Object.fromEntries(Object.entries(told.by).filter(([id]) => !here.has(id) || !left.includes(id))) });
  }

  const boxesOf = (p: FieldPlayer): Boxes => {
    const draft = drafts[p.id] ?? {};
    return { figure: draft.figure ?? figureOf(p), kind: draft.kind ?? kindOf(p), email: draft.email ?? p.email ?? "", teeId: draft.teeId === undefined ? (p.teeId ?? null) : draft.teeId, groupId: draft.groupId ?? "", withheld: draft.withheld ?? Boolean(p.publicNameWithheld) };
  };
  /** A box is changed, over what it was showing: kept from the first change, until the row is saved or put back. */
  const onChange = (p: FieldPlayer, change: Draft) => {
    if (change.email !== undefined) seen.typed(emailFact(p.id), { email: p.email ?? "" });
    if (change.figure !== undefined || change.kind !== undefined) seen.typed(indexFact(p.id), { handicap: p.handicap, handicapType: kindOf(p) });
    if (change.teeId !== undefined) seen.typed(teesFact(p.id), { teeId: p.teeId ?? null });
    // A new choice: the last refusal was about the one before it.
    setRefused(null);
    setDrafts((was) => ({ ...was, [p.id]: { ...was[p.id], ...change } }));
  };
  const putBack = (p: FieldPlayer) => {
    setDrafts((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== p.id)));
    // The row is the club's again, unless a press of it was never answered: that is still owed.
    for (const fact of factsOf(p.id)) if (!seen.unsure(fact)) seen.forget(fact);
    setOut((was) => (was?.id === p.id ? null : was));
    setRefused((was) => (was?.id === p.id ? null : was));
  };

  // ---- the two doors, each only through the hook's press, with the `saw` it hands on
  const shownIndex = (p: FieldPlayer) => ({ handicap: p.handicap, handicapType: kindOf(p) });
  const sendIndex = (p: FieldPlayer, index: number, kind: IndexKind): Promise<Answered> =>
    seen.press({ sent: { [indexFact(p.id)]: { handicap: index, handicapType: kind } }, shown: { [indexFact(p.id)]: shownIndex(p) } }, (saw) =>
      setPlayerIndex(p.id, { index, kind, saw, expectedFrom: figureSeen(saw), expectedKind: kindSeen(saw), alsoMember: false, reason: "" }),
    );
  const sendKind = (p: FieldPlayer, kind: IndexKind): Promise<Answered> =>
    seen.press({ sent: { [indexFact(p.id)]: { handicap: p.handicap, handicapType: kind } }, shown: { [indexFact(p.id)]: shownIndex(p) } }, (saw) =>
      updateSignup(p.id, { handicapType: kind, saw }),
    );
  const sendEmail = (p: FieldPlayer, email: string): Promise<Answered> =>
    seen.press({ sent: { [emailFact(p.id)]: { email } }, shown: { [emailFact(p.id)]: { email: p.email ?? "" } } }, (saw) => updateSignup(p.id, { email, saw }));
  const sendTees = (p: FieldPlayer, teeId: string | null): Promise<Answered> =>
    seen.press({ sent: { [teesFact(p.id)]: { teeId } }, shown: { [teesFact(p.id)]: { teeId: p.teeId ?? null } } }, (saw) => setPlayerTee(p.id, teeId, { saw }));

  /** Sends what was changed in the row, the handicap first. What is refused stays typed, and its row stays open. */
  const keep = async (p: FieldPlayer, room: Room) => {
    const draft = drafts[p.id] ?? {};
    const change = changeOf(p, draft);
    if (change.refusal) {
      setRefused({ id: p.id, says: change.refusal, calm: false });
      return;
    }
    const sends: (() => Promise<Answered>)[] = [];
    const { index, kindAlone, email } = change;
    if (index) sends.push(() => sendIndex(p, index.value, index.kind));
    else if (kindAlone) sends.push(() => sendKind(p, kindAlone));
    // An answer about the handicap was lost, and the page now shows what was sent: it is still owed, so it is sent again.
    else if (seen.unsure(indexFact(p.id))) sends.push(() => (hasIndex(p) ? sendIndex(p, p.handicap, draft.kind ?? kindOf(p)) : sendKind(p, draft.kind ?? kindOf(p))));
    if (email !== null) sends.push(() => sendEmail(p, email));
    else if (seen.unsure(emailFact(p.id))) sends.push(() => sendEmail(p, (draft.email ?? p.email ?? "").trim()));
    if (change.tees) sends.push(() => sendTees(p, change.tees!.teeId));
    else if (seen.unsure(teesFact(p.id))) sends.push(() => sendTees(p, draft.teeId === undefined ? (p.teeId ?? null) : draft.teeId));
    const { withheld, groupId } = change;
    if (withheld !== null) sends.push(() => inWords(() => setNameWithheld(p.id, withheld), A_ROW));
    if (groupId !== null) sends.push(() => inWords(() => placeInFlight(p.id, groupId, more?.flights?.remaining ? true : undefined), A_ROW));
    // Nothing of the row was changed here: nothing is sent, nothing is called saved, and the row closes over what the club holds.
    if (sends.length === 0) {
      room.cancel();
      return;
    }
    setSaving(p.id);
    setRefused(null);
    let also = "";
    for (const send of sends) {
      const answer = await send();
      if (answer.ok) {
        also = answer.said ?? also;
        continue;
      }
      const lost = mayHaveGoneThrough(answer.failed);
      const says = lost ? FORM_MAY_NOT_HAVE_SAVED : (answer.error ?? NOT_SAVED);
      setSaving(null);
      setRefused({ id: p.id, says, calm: !lost && saysChangedElsewhere(says) });
      return;
    }
    // Members is asked before the row closes, so its offer comes with the answer and not a second later, under the next press.
    const facts = more && index?.kind === "18" ? await indexChangeFacts(p.id).catch(() => null) : null;
    const held = facts?.ok && !facts.memberRefusal ? facts.memberFrom : null;
    setOffer(index && held != null && held !== index.value ? { playerId: p.id, name: p.name, to: index.value, memberFrom: held, done: "", busy: false } : null);
    setSaving(null);
    setDrafts((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== p.id)));
    room.saved([playerSaved(p.name), also].filter(Boolean).join(" "));
  };

  const onMembers = async (o: Offer, yes: boolean) => {
    if (o.busy) return;
    if (!yes) return setOffer({ ...o, done: `Left at ${indexFigure(o.memberFrom)} on Members for ${o.name}.` });
    setOffer({ ...o, busy: true });
    const now = { [`members:${o.playerId}`]: { handicap: o.to, handicapType: "18" } };
    const res = await seen.press(
      { sent: now, shown: now },
      (saw) => setPlayerIndex(o.playerId, { index: o.to, kind: "18", saw, expectedFrom: figureSeen(saw), expectedKind: kindSeen(saw), alsoMember: true, reason: "Correction on Entries" }),
      { not: "Members was not changed", nothingTyped: true },
    );
    setOffer({ ...o, busy: false, done: res.ok ? `Done. Members has ${indexFigure(o.to)} for ${o.name} now.` : (res.error ?? "Couldn't change Members.") });
  };

  /** Withdraw or Remove, on its yes. The row keeps its place and says so; who moved in is said at the top of the card. */
  const onOut = async (p: FieldPlayer, room: Room) => {
    if (!more || out?.busy) return;
    setOut({ id: p.id, busy: true, problem: "" });
    const res = await inWords(() => removeSignup(p.id), AN_OUT);
    if (!res.ok) {
      setOut({ id: p.id, busy: false, problem: res.error ?? NOT_SAVED });
      return;
    }
    putBack(p);
    onAnswer(p.id, more.out.answer);
    room.saved(res.said || `${p.name}: ${answeredWords(more.out.answer, p.status).toLowerCase()}.`);
  };

  const saveOf = (p: FieldPlayer): RowSave => {
    const draft = drafts[p.id];
    const unsure = seen.unsure(...factsOf(p.id));
    const leaving = out?.id === p.id && out.busy;
    // Words that it was changed elsewhere are calm, in the row: the dock says only a refusal.
    const says = refused?.id === p.id && !refused.calm ? refused.says : null;
    return {
      label: SAVE_PLAYER,
      dirty: (draft !== undefined && changes(changeOf(p, draft))) || unsure,
      unsure,
      busy: saving === p.id ? "Saving…" : leaving ? "One moment…" : null,
      shut: saving === p.id || leaving,
      problem: says ?? (unsure ? FORM_MAY_NOT_HAVE_SAVED : null),
      onSave: (room) => void keep(p, room),
      onCancel: () => putBack(p),
    };
  };

  return {
    saves: Object.fromEntries(players.map((p) => [fieldRowId(p.id), saveOf(p)])),
    list: {
      rows: fieldRows(input),
      showTees,
      showFlight,
      doors,
      may,
      lockNote,
      filter,
      onShowAll,
      more,
      seeded: input.seeded,
      boxesOf,
      onChange,
      calm: refused?.calm ? { id: refused.id, says: refused.says } : null,
      answers: told.turn === turn ? told.by : {},
      onAnswer,
      offer,
      onMembers: (o, yes) => void onMembers(o, yes),
      out,
      onOut: (p, room) => void onOut(p, room),
    },
  };
}

/** Is this door open to this person: hers by her role, and not shut by the field's rule? */
const opens = (may: boolean, door: string | null): boolean => may && door === null;

/** What stands where Change does on a row. A guest's entry holds no email, so only the handicap can be changed of it. */
function pressOf(row: FieldRowView, doors: FieldListDoors, may: { index: boolean; details: boolean }, more: RowMore | undefined): FieldRowPress {
  if (row.reads) return "none";
  // A name may be taken off the public pages, and tees, a way in and the reason for what is fixed are read there, when all else is shut.
  if (more) return more.archived ? "none" : "change";
  const details = may.details && !isGuest(row.player);
  if (opens(may.index, doors.index) || opens(details, doors.edit)) return "change";
  // Shut by the rule, to somebody whose door it is: fixed, and the card's note says why. Not hers at all: nothing is drawn.
  return (may.index && doors.index !== null) || (details && doors.edit !== null) ? "fixed" : "none";
}

/** The open row's boxes: the handicap with its kind, and the email. A part that is not this person's to change, or is fixed, reads. */
function RowBoxes({
  player: p,
  boxes,
  doors,
  may,
  onChange,
  onEnter,
  more,
  foot,
}: {
  player: FieldPlayer;
  boxes: Boxes;
  doors: FieldListDoors;
  may: { index: boolean; details: boolean };
  onChange: (change: Draft) => void;
  /** Enter in a box is the dock's Save. */
  onEnter: () => void;
  more?: RowMore;
  /** Withdraw or Remove, alone at the foot. */
  foot?: ReactNode;
}) {
  const figureId = useId();
  const emailId = useId();
  const enter = (e: { key: string; preventDefault: () => void }) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    onEnter();
  };
  // With no figure the kind is a detail of the entry, and is shut where that door is (as on the old screen).
  const kindShut = hasIndex(p) ? false : !opens(may.details, doors.edit);
  return (
    <div className="f-boxes">
      <div className="f-box">
        {opens(may.index, doors.index) ? (
          <>
            <label htmlFor={figureId} className="f-box-lab">
              Handicap
            </label>
            <div className="f-pair">
              {/* Text, not a number box: a plus handicap is typed "+2.4", which a number box refuses to hold. */}
              <input
                id={figureId}
                className="input"
                type="text"
                inputMode="text"
                aria-label={`Handicap for ${p.name}`}
                value={boxes.figure}
                onChange={(e) => onChange({ figure: e.target.value })}
                onKeyDown={enter}
              />
              <select
                className="input"
                aria-label={`Handicap index for ${p.name} — 9-hole or 18-hole`}
                value={boxes.kind}
                disabled={kindShut}
                onChange={(e) => onChange({ kind: e.target.value === "9" ? "9" : "18" })}
              >
                <option value="18">18h</option>
                <option value="9">9h</option>
              </select>
            </div>
          </>
        ) : (
          <p className="f-read">
            <span className="f-box-lab">Handicap</span> <span>{indexLabel(p)}</span>
            {may.index && doors.index !== null && <span className="r-source">{doors.index}</span>}
          </p>
        )}
      </div>
      {/* A guest's entry holds no email: one would make a sign-in account and hand the entry to whoever holds the address. */}
      {!isGuest(p) && (
        <div className="f-box">
          {opens(may.details, doors.edit) ? (
            <>
              <label htmlFor={emailId} className="f-box-lab">
                Email
              </label>
              <input
                id={emailId}
                className="input"
                type="email"
                maxLength={EMAIL_MAX}
                placeholder="Add email"
                aria-label={p.email ? `Email for ${p.name}` : `Email for ${p.name} — ${NO_EMAIL_YET}`}
                value={boxes.email}
                onChange={(e) => onChange({ email: e.target.value })}
                onKeyDown={enter}
              />
            </>
          ) : (
            <p className="f-read">
              <span className="f-box-lab">Email</span> <span>{p.email || NO_EMAIL_YET}</span>
              {may.details && doors.edit !== null && <span className="r-source">{doors.edit}</span>}
            </p>
          )}
        </div>
      )}
      {more && <RowMoreBoxes player={p} boxes={boxes} more={more} onChange={onChange} />}
      {foot}
    </div>
  );
}

export function FieldList({ rows, showTees, showFlight, doors, may, lockNote, filter, onShowAll, more, seeded, boxesOf, onChange, calm, answers, onAnswer, offer, onMembers, out, onOut }: FieldListProps) {
  const room = useRoom();
  const [typed, setTyped] = useState("");
  /**
   * THE LIST STANDS STILL WHILE SOMEBODY PRESSES IN IT (page 80, section 6): a row keeps the place and the number it was first seen
   * at, one the club's list has lost stays with its words, and a new entry joins at the end. A figure pressed begins it again.
   */
  const held = useHeldRows(rows, "");
  const live = new Set(rows.map((r) => r.id));
  const all = held.map(({ row }, i) => (seeded && row.player.seed > 0 && !row.reads ? row : placedAt(row, i + 1)));
  const inView = new Set(useHeldRows(fieldShown(all.filter((r) => live.has(r.id)), filter, ""), `${filter}:${more?.turn ?? 0}`).map((h) => h.row.id));
  if (rows.length === 0 && inView.size === 0) return <RoomState kind="empty" says={NOBODY_ENTERED} />;

  // A row somebody has open stays on the screen, whatever the search: what is typed in it is never hidden.
  const found = new Set(fieldShown(all.filter((r) => inView.has(r.id)), null, typed).map((r) => r.id));
  const drawn = all.filter((row) => found.has(row.id) || (live.has(row.id) && room.open === fieldRowId(row.id)));
  const narrowed = filter !== null || typed.trim() !== "";
  const showAll = () => {
    setTyped("");
    onShowAll();
  };
  const cols = ["hcp", ...(showTees ? ["tees"] : []), ...(showFlight ? ["flight"] : [])].join(" ");

  return (
    <div className="f-list" data-cols={cols}>
      {rows.length >= SEARCH_FROM && (
        <div className="f-find">
          <input className="input" type="search" aria-label="Find a player" placeholder="Find a player" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      <div className="f-over">
        <p className="f-count" role="status">
          {fieldCount(drawn.filter((r) => live.has(r.id)).length, rows.length, narrowed)}
        </p>
        {narrowed && (
          <button type="button" className="r-press" onClick={showAll}>
            Show all
          </button>
        )}
      </div>
      {drawn.length === 0 && typed.trim() !== "" && <p className="f-nobody">{nobodyMatches(typed)}</p>}
      {/* The table is the headings and the rows, and nothing else: a reader refuses one that holds a search box or a count. */}
      {drawn.length > 0 && (
        <div role="table" aria-label="Players">
          <div data-field-head="" role="row" className="f-head">
            <span role="columnheader" data-col="num">
              #
            </span>
            <span role="columnheader" data-col="player">
              Player
            </span>
            <span role="columnheader" data-col="hcp">
              Hcp
            </span>
            {showTees && (
              <span role="columnheader" data-col="tees">
                Tees
              </span>
            )}
            {showFlight && (
              <span role="columnheader" data-col="flight">
                Flight
              </span>
            )}
            <span role="columnheader" data-col="press">
              <span className="sr-only">Change</span>
            </span>
          </div>
          {drawn.map((row) => {
            const p = row.player;
            const open = room.open === fieldRowId(row.id);
            const gone = !live.has(row.id);
            const answer = answers[row.id] ?? null;
            // An entry that was accepted or declined says so where its two presses stood, which keeps their height.
            const asked = more !== undefined && (p.status === "pending" || answer === "accepted" || answer === "declined");
            const ticks = more?.ticks && !gone && !answer ? more.ticks : null;
            const enter = () => {
              if (room.save && !room.save.busy) room.save.onSave(room);
            };
            return (
              <FieldRow
                key={row.id}
                row={row}
                showTees={showTees}
                showFlight={showFlight}
                press={gone || answer ? "none" : pressOf(row, doors, may, more)}
                lockNote={lockNote}
                words={asked ? null : answer ? answeredWords(answer, p.status) : gone ? NOT_IN_NOW : null}
                badge={more && <RowBadges player={p} />}
                tick={ticks && { on: ticks.on.has(row.id), onTurn: () => ticks.turn(row.id) }}
                under={
                  asked && !ticks ? (
                    <PendingRow player={p} more={more} answer={answer} gone={gone} onAnswer={(a) => onAnswer(p.id, a)} />
                  ) : offer?.playerId === row.id ? (
                    <MembersOffer offer={offer} onAnswer={onMembers} />
                  ) : null
                }
                calm={calm?.id === row.id ? calm.says : null}
                editor={
                  open ? (
                    <RowBoxes
                      player={p}
                      boxes={boxesOf(p)}
                      doors={doors}
                      may={may}
                      onChange={(change) => onChange(p, change)}
                      onEnter={enter}
                      more={more}
                      foot={more && <RowOut player={p} more={more} out={out?.id === row.id ? out : null} onOut={() => onOut(p, room)} />}
                    />
                  ) : null
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

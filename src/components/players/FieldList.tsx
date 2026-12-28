"use client";
import { useId, useState, type ReactNode } from "react";
import { setPlayerIndex } from "@/app/actions/player-index";
import { updateSignup } from "@/app/actions/tournament";
import { NO_EMAIL_YET, isGuest } from "@/lib/domain/entry-standing";
import { SEARCH_FROM, fieldCount, fieldRows, fieldShown, nobodyMatches, type FieldFilter, type FieldPlayer, type FieldRowView, type FieldRowsInput } from "@/lib/domain/field-rows";
import { hasIndex, indexFigure, indexLabel } from "@/lib/domain/handicap-label";
import { STAFF_HANDICAP_REFUSAL, parseHandicapInput } from "@/lib/domain/registration-intake";
import { saysChangedElsewhere, type Saw, type SawRecord } from "@/lib/domain/seen-figure";
import type { IndexKind } from "@/lib/domain/stored-index";
import { FORM_MAY_NOT_HAVE_SAVED } from "@/lib/domain/typed-box";
import { EMAIL_MAX } from "@/lib/domain/typed-limits";
import { mayHaveGoneThrough, type PressFailure } from "@/lib/press-in-words";
import { useSeenFigures } from "@/components/useStoredFacts";
import { useRoom, type Room, type RowSave } from "../room/RoomCard";
import { RoomState } from "../room/RoomState";
import { FieldRow, fieldRowId, type FieldRowPress } from "./FieldRow";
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
  /** The room's own presses for a row, in Change's column: Approve and Decline on an entry awaiting approval. */
  rowAside?: (player: FieldPlayer) => ReactNode;
}

/** What the open row's boxes hold: what was typed, else what the club holds. */
interface Boxes {
  figure: string;
  kind: IndexKind;
  email: string;
}
/** What was changed in a row, and nothing else of it: a box nobody touched is not here. */
type Draft = Partial<Boxes>;

export interface FieldListProps {
  rows: readonly FieldRowView[];
  showTees: boolean;
  showFlight: boolean;
  doors: FieldListDoors;
  may: { index: boolean; details: boolean };
  lockNote: string | null;
  filter: FieldFilter | null;
  onShowAll: () => void;
  rowAside?: (player: FieldPlayer) => ReactNode;
  /** What a player's boxes hold now. */
  boxesOf: (player: FieldPlayer) => Boxes;
  /** A box was changed. */
  onChange: (player: FieldPlayer, change: Draft) => void;
  /** The club's words that this entry was changed on another screen, and whose row they are about. */
  calm: { id: string; says: string } | null;
}

/** The dock's word while a player's row is open. */
export const SAVE_PLAYER = "Save player";
/** Said at the top of the card when a row is saved. */
export const playerSaved = (name: string): string => `${name} saved.`;
/** In the list's place while the field is empty. */
export const NOBODY_ENTERED = "Nobody has entered yet.";
const NOT_SAVED = "Couldn't save that change.";

const kindOf = (p: { handicapType?: string }): IndexKind => (p.handicapType === "9" ? "9" : "18");
/** The figure a handicap box opens on: nothing where nobody has claimed one, never the stored 0. */
const figureOf = (p: FieldPlayer): string => (hasIndex(p) ? indexFigure(p.handicap) : "");
/** The names the hook keeps what was seen under: one decision a player. */
const indexFact = (playerId: string): string => `index:${playerId}`;
const emailFact = (playerId: string): string => `email:${playerId}`;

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
    refusal,
  };
}
const changes = (c: RowChange): boolean => c.index !== null || c.kindAlone !== null || c.email !== null || c.refusal !== null;

type Answered = { ok: boolean; error?: string; failed?: PressFailure };

/**
 * The room's half of the list: what is typed in each row, and what the dock does while a row is open. Called by the room, which
 * spreads `saves` into its card's and draws `<FieldList {...list} />` inside it.
 */
export function useFieldList(input: FieldListInput): { saves: Record<string, RowSave>; list: FieldListProps } {
  const { players, showTees, showFlight, doors, may, lockNote, filter, onShowAll, rowAside } = input;
  /** What the person saw of each box they changed: the hook keeps it, sends it with the press and hears every answer. */
  const seen = useSeenFigures();
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ id: string; says: string; calm: boolean } | null>(null);

  const boxesOf = (p: FieldPlayer): Boxes => {
    const draft = drafts[p.id] ?? {};
    return { figure: draft.figure ?? figureOf(p), kind: draft.kind ?? kindOf(p), email: draft.email ?? p.email ?? "" };
  };
  /** A box is changed, over what it was showing: kept from the first change, until the row is saved or put back. */
  const onChange = (p: FieldPlayer, change: Draft) => {
    if (change.email !== undefined) seen.typed(emailFact(p.id), { email: p.email ?? "" });
    if (change.figure !== undefined || change.kind !== undefined) seen.typed(indexFact(p.id), { handicap: p.handicap, handicapType: kindOf(p) });
    // A new choice: the last refusal was about the one before it.
    setRefused(null);
    setDrafts((was) => ({ ...was, [p.id]: { ...was[p.id], ...change } }));
  };
  const putBack = (p: FieldPlayer) => {
    setDrafts((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== p.id)));
    // The row is the club's again, unless a press of it was never answered: that is still owed.
    for (const fact of [indexFact(p.id), emailFact(p.id)]) if (!seen.unsure(fact)) seen.forget(fact);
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
    // Nothing of the row was changed here: nothing is sent, nothing is called saved, and the row closes over what the club holds.
    if (sends.length === 0) {
      room.cancel();
      return;
    }
    setSaving(p.id);
    setRefused(null);
    for (const send of sends) {
      const answer = await send();
      if (answer.ok) continue;
      const lost = mayHaveGoneThrough(answer.failed);
      const says = lost ? FORM_MAY_NOT_HAVE_SAVED : (answer.error ?? NOT_SAVED);
      setSaving(null);
      setRefused({ id: p.id, says, calm: !lost && saysChangedElsewhere(says) });
      return;
    }
    setSaving(null);
    setDrafts((was) => Object.fromEntries(Object.entries(was).filter(([id]) => id !== p.id)));
    room.saved(playerSaved(p.name));
  };

  const saveOf = (p: FieldPlayer): RowSave => {
    const draft = drafts[p.id];
    const unsure = seen.unsure(indexFact(p.id), emailFact(p.id));
    // Words that it was changed elsewhere are calm, in the row: the dock says only a refusal.
    const says = refused?.id === p.id && !refused.calm ? refused.says : null;
    return {
      label: SAVE_PLAYER,
      dirty: (draft !== undefined && changes(changeOf(p, draft))) || unsure,
      unsure,
      busy: saving === p.id ? "Saving…" : null,
      shut: saving === p.id,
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
      rowAside,
      boxesOf,
      onChange,
      calm: refused?.calm ? { id: refused.id, says: refused.says } : null,
    },
  };
}

/** Is this door open to this person: hers by her role, and not shut by the field's rule? */
const opens = (may: boolean, door: string | null): boolean => may && door === null;

/** What stands where Change does on a row. A guest's entry holds no email, so only the handicap can be changed of it. */
function pressOf(row: FieldRowView, doors: FieldListDoors, may: { index: boolean; details: boolean }): FieldRowPress {
  if (row.reads) return "none";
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
}: {
  player: FieldPlayer;
  boxes: Boxes;
  doors: FieldListDoors;
  may: { index: boolean; details: boolean };
  onChange: (change: Draft) => void;
  /** Enter in a box is the dock's Save. */
  onEnter: () => void;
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
    </div>
  );
}

export function FieldList({ rows, showTees, showFlight, doors, may, lockNote, filter, onShowAll, rowAside, boxesOf, onChange, calm }: FieldListProps) {
  const room = useRoom();
  const [typed, setTyped] = useState("");
  if (rows.length === 0) return <RoomState kind="empty" says={NOBODY_ENTERED} />;

  const found = fieldShown(rows, filter, typed);
  // A row somebody has open stays on the screen, whatever the search: what is typed in it is never hidden.
  const drawn = rows.filter((row) => found.includes(row) || room.open === fieldRowId(row.id));
  const narrowed = filter !== null || typed.trim() !== "";
  const showAll = () => {
    setTyped("");
    onShowAll();
  };
  const cols = ["hcp", ...(showTees ? ["tees"] : []), ...(showFlight ? ["flight"] : [])].join(" ");

  return (
    <div className="f-list" role="table" aria-label="Players" data-cols={cols}>
      {rows.length >= SEARCH_FROM && (
        <div className="f-find" role="presentation">
          <input className="input" type="search" aria-label="Find a player" placeholder="Find a player" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
      )}
      <div className="f-over" role="presentation">
        <p className="f-count" role="status">
          {fieldCount(drawn.length, rows.length, narrowed)}
        </p>
        {narrowed && (
          <button type="button" className="r-press" onClick={showAll}>
            Show all
          </button>
        )}
      </div>
      {drawn.length === 0 && typed.trim() !== "" && <p className="f-nobody">{nobodyMatches(typed)}</p>}
      {drawn.length > 0 && (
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
      )}
      {drawn.map((row) => {
        const open = room.open === fieldRowId(row.id);
        return (
          <FieldRow
            key={row.id}
            row={row}
            showTees={showTees}
            showFlight={showFlight}
            press={pressOf(row, doors, may)}
            lockNote={lockNote}
            aside={rowAside?.(row.player) ?? null}
            calm={calm?.id === row.id ? calm.says : null}
            editor={
              open ? (
                <RowBoxes
                  player={row.player}
                  boxes={boxesOf(row.player)}
                  doors={doors}
                  may={may}
                  onChange={(change) => onChange(row.player, change)}
                  onEnter={() => {
                    if (room.save && !room.save.busy) room.save.onSave(room);
                  }}
                />
              ) : null
            }
          />
        );
      })}
    </div>
  );
}

"use client";
import Link from "@/components/RoomLink";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { isWoman } from "@/lib/domain/handicap";
import { ClubHandicapPanel } from "@/components/ClubHandicapPanel";
import { listNames } from "@/lib/format";
import { fieldRosterSummary } from "@/lib/domain/roster-link";
import { readListFile, withTheGuess } from "@/lib/file-text";
import { CODES_TURNED_ON, rosterNoEmailYet, standingHint } from "@/lib/domain/entry-standing";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { useGolfTerms } from "@/components/GolfTermsProvider";
import { rosterSelection } from "@/lib/domain/roster-selection";
import { indexLabel, indexFigure, hasIndex, NO_INDEX } from "@/lib/domain/handicap-label";
import { parseHandicapInput, STAFF_HANDICAP_REFUSAL } from "@/lib/domain/registration-intake";
import { memberHistoryHref, type ConsoleMode } from "@/lib/console-url";
import { bringIntoView } from "@/lib/bring-into-view";
import { AskedUnder } from "./AskedUnder";
import { ConfirmButton } from "./ConfirmButton";
import { Icon } from "./Icon";
import type { DockPress } from "./room/Dock";
import { useJustChanged } from "./room/useJustChanged";
import "./people-table.css";
import { useAction } from "./useAction";
import { useSecondTap } from "./useSecondTap";
import { IN_A_WIDE_ROW, RefusalLine } from "./RefusalLine";
import { pressFailure } from "@/lib/domain/shown-event";
import {
  IMPORT_NOT_HEARD,
  NEW_NUMBERS_WAY_OUT,
  TELL_TWO_APART,
  UNREAD_KEEPS_THEIRS,
  checkTheNameSay,
  emailNotSavedSay,
  ignoredColumnsSay,
  linesLeftOutSay,
  mayBeNewNumbers,
  noNameSay,
  notAddedSay,
  tooManyValuesSay,
  totalsSay,
  unreadFiguresSay,
  type NameLines,
} from "@/lib/domain/left-out-words";
import { NamesSaid } from "./NamesSaid";
import {
  addMember,
  updateMember,
  setMemberStatus,
  deleteMember,
  addMembersToEvent,
  addFieldToRoster,
  importCsvMembers,
  type MemberInput,
  type MemberImportResult,
} from "@/app/actions/roster";

export interface RosterRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  ghin: string;
  homeClub: string;
  gender: string;
  preferredTee: string;
  memberNumber: string;
  handicap: number;
  handicapType: string;
  handicapSource: string;
  status: string;
  notes: string;
  entryCount: number;
  /** A casual round holds them, which `entryCount` leaves out: removing them would be refused. */
  inCasual?: boolean;
  lastEvent: string;
  /**
   * Has a LIVE entry in the tournament currently open — one that adding them
   * again would duplicate.
   *
   * A withdrawn entry is not one. This used to count it, so the member was
   * greyed out of the picker and an organizer had no way to re-enter somebody
   * who had pulled out and changed their mind.
   */
  entered: boolean;
  /**
   * Which kind of entry that is: a place, a queue place, a request awaiting
   * approval, or none.
   *
   * "in field" was shown for all of them. It is wrong for the waitlisted
   * member, wrong for the withdrawn one, wrong for the unapproved one — and
   * misleading for the organizer deciding who else to add, which is the
   * question this screen exists to answer.
   */
  entryStatus: "in" | "waitlisted" | "pending" | "out";
}

/** What the list hands up to Members in the new look (`club/MembersRoom.tsx`), which draws the card and its one press. */
export interface RosterParts {
  club: string;
  totals: string;
  /** What the last press did, or what is ticked. */
  line: string;
  /** Another member was asked for while this one holds a change nobody has saved. */
  blocked: boolean;
  press: DockPress;
  /** Closes the open form; null while none is. */
  cancel: (() => void) | null;
  children: ReactNode;
}

interface Props {
  clubName: string;
  /** What a member's number with the club's handicap body is called — "GHIN number", "Golf ID" (`domain/handicap-body.ts`). */
  bodyNumber?: string;
  /**
   * The club's handicap policy — club, ghin or hybrid.
   *
   * A blank index means different things under each, which is why this screen
   * takes the policy rather than guessing from the rows: under a club keeping
   * its own handicaps there is nothing to fetch and nothing is wrong, and
   * under an association policy the same row is unfinished.
   */
  handicapPolicy?: string;
  /**
   * Whether indexes can actually be read right now — `handicapReadable`.
   *
   * True for a club keeping its own. False means the club has chosen an
   * association and the integration has never successfully fetched, which its
   * own service comment says a club can sit in for a whole season without
   * noticing unless a screen says so. This is the screen that says so.
   */
  indexesReadable?: boolean;
  /**
   * The tournament currently open, or "" when there is none.
   *
   * EMPTY IS A REAL STATE NOW. The roster is the club's standing member list
   * and stopped needing a tournament to open — that is the whole point of it
   * outliving them, and the club-first setup asks for members BEFORE the first
   * one exists. So every part of this screen that talks about a tournament —
   * the "In <tournament>" count, the entry filter, "add these to the field" —
   * is hidden rather than rendered around a blank, which is how "In " and
   * "Add 3 to " would otherwise reach the screen.
   *
   * The counts need no such guard: with no tournament nobody is entered, so
   * `fieldSize` and `unlinkedCount` are 0 and their cards already fall away.
   */
  eventName: string;
  /** Why the field takes nobody now (`fieldRefusal(…, "add")`), or null when it does. */
  fieldLocked: string | null;
  /**
   * R7: while Members is redesigned a name opens that member's history (a section of this screen); null while it is
   * not, and a name is only text. `mode` is the preview the request is in, so the link stays inside it.
   */
  history: { mode: ConsoleMode | null } | null;
  /** Members in the new look. Absent on today's screen, which is then drawn as it always was. */
  Room?: ComponentType<RosterParts>;
  /** In the room: whose history is open, and the history, drawn by the server. */
  historyOf?: { id: string; body: ReactNode };
  members: RosterRow[];
  /**
   * The FIELD of the open tournament — confirmed entries.
   *
   * Not "everyone with a row", which is what it used to be: a withdrawn or
   * unapproved entry counted, so this read five higher than the Registration
   * screen one tab away.
   */
  fieldSize: number;
  /** How many of them have no roster member behind them. */
  unlinkedCount: number;
}

/** Which of the box's three options a stored gender is: a file may say "F", "female" or "Ladies". */
const genderChoice = (stored: string | undefined): "" | "male" | "female" =>
  isWoman(stored) ? "female" : /^(m|male|man|men|gent|gents|boy|boys)$/i.test((stored ?? "").trim()) ? "male" : "";

const BLANK: MemberInput = {
  name: "",
  email: "",
  phone: "",
  ghin: "",
  homeClub: "",
  memberNumber: "",
  // An empty box, not 0: a blank handicap is "no index", and 0 is scratch.
  handicap: Number.NaN,
  handicapType: "18",
  notes: "",
};

export function RosterClient({
  clubName,
  bodyNumber = "GHIN number",
  handicapPolicy = "club",
  indexesReadable = true,
  eventName,
  fieldLocked,
  history,
  Room,
  historyOf,
  members,
  fieldSize,
  unlinkedCount,
}: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [importResult, setImportResult] = useState<MemberImportResult | null>(null);
  /** Who the last "Add … to the roster" could not add, beside its notice. */
  const [notAdded, setNotAdded] = useState<NameLines[]>([]);
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  /** all | in this tournament | not in it. Not everyone plays every event. */
  const [entryFilter, setEntryFilter] = useState<"all" | "in" | "out">("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  /** Whose handicap record is open. One at a time — see the trigger below. */
  const [recordFor, setRecordFor] = useState<string | null>(null);
  const [form, setForm] = useState<MemberInput>(BLANK);
  /** The gender on file for the member being edited — see `startEdit`. */
  const [storedGender, setStoredGender] = useState("");
  /**
   * EDIT MEMBER SENDS ONLY WHAT WAS TYPED (D19-UNTOUCHED-BOX): `typed`, the fields changed since the member was opened; `seenOf`,
   * what the form showed of each decision (the index, the handicap id, the email, gender) when it was opened, or what a refusal has
   * named since. A field nobody touched is left as the club holds it, whoever changed it meanwhile.
   */
  const typed = useRef(new Set<keyof MemberInput>());
  const seenOf = useRef<Record<string, unknown>>({});
  /**
   * THE HANDICAP BOX, AS TYPED (2026-10-13). It was a number-only field, and a
   * number-only field does not take "+2.4": the browser throws the plus away
   * and leaves the box empty, so the only way to give this club's best players
   * their handicap here was to know to type a minus. The sign-up form and both
   * importers have always read a handicap the way a golfer writes one
   * (`parseHandicapInput`); this box now does too, and shows a plus handicap
   * with its plus when a member is opened to edit.
   */
  const [hcpText, setHcpText] = useState("");
  // Ties each add/edit form label to its field (see the form below).
  const fid = useId();
  const [adding, setAdding] = useState(false);
  const { pending, setError, run: runAction, refuse, refusedAt, startTransition } = useAction();
  const [notice, setNotice] = useState("");
  /** Where the press was that the notice answers. */
  const [saidAt, setSaidAt] = useState("");
  const [blocked, setBlocked] = useState(false);
  /** Who the bin has asked about. */
  const [asking, setAsking] = useState<string | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  /** The press that opened a form, and where it stood on the screen. */
  const stood = useRef<{ at: HTMLElement; top: number } | null>(null);
  // The room's form opens under the name pressed, which stays where it was on the screen, whichever form closed over it.
  useLayoutEffect(() => {
    if (!Room || !(adding || editing)) return;
    if (stood.current) window.scrollBy(0, stood.current.at.getBoundingClientRect().top - stood.current.top);
    stood.current = null;
    nameBox.current?.focus({ preventScroll: true });
    return bringIntoView(nameBox.current);
  }, [Room, adding, editing]);
  const historyBox = useRef<HTMLDivElement>(null);
  const historyFor = historyOf?.id;
  useEffect(() => {
    if (historyFor) return bringIntoView(historyBox.current);
  }, [historyFor]);
  /** A member has left the list, and another's presses stand where theirs were: a second tap is not for them. */
  const listMoved = useJustChanged(members.map((m) => m.id + m.status).join());

  /**
   * A thin wrapper, not a second copy of the logic.
   *
   * This screen has a NOTICE as well as an error — "Ann added to the roster."
   * — and it has to go when the next thing is attempted, or a failed edit sits
   * under a green line saying the last one worked. `useAction` clears the
   * error; the notice is this screen's own and is cleared here.
   *
   * `where` IS ASKED FOR, EVERY TIME (19 Dec 2026): one line above the form answered for the whole screen, so "already on the roster"
   * was drawn above a form whose button is at its foot, and a member's row was answered a hundred rows up. The places: "field",
   * "form", "file", "chosen", and `row:<id>`.
   */
  const run = (where: string, fn: Parameters<typeof runAction>[0], after?: () => void) => {
    setNotice("");
    setNotAdded([]);
    setSaidAt(where);
    return runAction(fn, after, where);
  };
  const summary = fieldRosterSummary(fieldSize, unlinkedCount);
  // The RESOLVED profile from the console context, not `orgProfile(orgKind)`:
  // the kind alone cannot know what this outfit CALLS itself, so a US league
  // read "society" here. The provider carries kind, country and the override
  // together and every screen in the console is inside it.
  const profile = useOrgProfile();
  // The club's golf words, for the member-or-guest hint (a {cart} is a buggy in Britain).
  const golfWords = useGolfTerms();
  /** Whether there is a tournament to talk about at all — see the prop. */
  const hasTournament = eventName !== "";

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter((m) => {
      if (!showInactive && m.status !== "active") return false;
      // Not everyone plays every tournament, and signing a field up means
      // looking at the ones who are NOT in it yet. Searching a name at a time
      // was the only way to find them.
      if (entryFilter === "in" && m.entryStatus === "out") return false;
      if (entryFilter === "out" && m.entryStatus !== "out") return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        m.memberNumber.toLowerCase().includes(q) ||
        m.homeClub.toLowerCase().includes(q)
      );
    });
  }, [members, query, showInactive, entryFilter]);
  const moved = useSecondTap(visible.map((m) => m.id));

  const activeCount = members.filter((m) => m.status === "active").length;
  const inactiveCount = members.length - activeCount;
  // Only members not already entered can be added, so the button count matches
  // what will actually happen.
  // In the room a search hides a tick and does not change what the press adds.
  const chosen = (Room ? members : visible).filter((m) => selected.has(m.id));
  const hidden = chosen.filter((m) => !visible.includes(m)).length;
  const addable = chosen.filter((m) => !m.entered && m.status === "active");
  // What ticking those boxes will actually do, and why the rest will not —
  // decided in the domain, because a static render cannot tick a checkbox and
  // a refusal no test can reach is a refusal nobody checks.
  const pick = rosterSelection(chosen, eventName);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = visible.length > 0 && visible.every((m) => selected.has(m.id));
  const toggleAll = () => {
    setSelected(allVisibleSelected ? new Set() : new Set(visible.map((m) => m.id)));
  };

  const startEdit = (m: RosterRow, at: HTMLElement) => {
    if (Room) {
      if (editing === m.id) return;
      if ((adding || editing) && typed.current.size > 0) return setBlocked(true);
      stood.current = { at, top: at.getBoundingClientRect().top };
    }
    setAdding(false);
    setEditing(m.id);
    setError("");
    // Shown, and NOT put in the form: what the form does not send, an edit does
    // not touch (`updateMember`). A file may have said something this box has
    // no option for, and opening the member to fix a phone number must not
    // rewrite it as "Not said".
    setStoredGender(m.gender);
    typed.current = new Set();
    seenOf.current = { email: m.email, ghin: m.ghin, gender: m.gender, handicap: hasIndex(m) ? m.handicap : null, handicapType: m.handicapType };
    setForm({
      name: m.name,
      email: m.email,
      phone: m.phone,
      ghin: m.ghin,
      homeClub: m.homeClub,
      memberNumber: m.memberNumber,
      handicap: hasIndex(m) ? m.handicap : Number.NaN,
      handicapType: m.handicapType,
      notes: m.notes,
    });
    setHcpText(hasIndex(m) ? indexFigure(m.handicap) : "");
  };

  const closeForm = () => {
    setEditing(null);
    setAdding(false);
    setForm(BLANK);
    setStoredGender("");
    setHcpText("");
    setError("");
    setBlocked(false);
    typed.current = new Set();
  };
  const startAdd = () => {
    closeForm();
    setAdding(true);
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportResult(null);
    setError("");
    // Same reason as the entry import: over the body limit the request never
    // reaches the server, so this is the only place it can be explained.
    // And so are its letters: the server is sent text (`file-text.ts`).
    const read = await readListFile(file);
    if ("refusal" in read) {
      refuse("file", read.refusal);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    startTransition(async () => {
      try {
        setImportResult(withTheGuess(await importCsvMembers(read.text), read.guessed));
      } catch (e) {
        refuse("file", pressFailure(e, IMPORT_NOT_HEARD));
      }
    });
    // Cleared so re-picking the same file after a correction still fires
    // onChange — otherwise the second upload silently does nothing.
    if (fileRef.current) fileRef.current.value = "";
  };

  const submitForm = () => {
    // What is in the box must be a handicap or nothing. Said here, before anything is sent, and in
    // the secretary's words rather than the player's the sign-up form uses.
    const read = parseHandicapInput(hcpText);
    if (!read.ok) {
      refuse(
        "form",
        read.why === "out-of-range"
          ? STAFF_HANDICAP_REFUSAL["out-of-range"]
          : `${STAFF_HANDICAP_REFUSAL["not-a-number"]} Leave it empty for no index yet.`,
      );
      return;
    }
    // An edit sends the fields changed here, and what was seen of each decision; a refusal names what the club holds now, and
    // that is what the secretary has seen when they press again (never a force: a third change is refused again).
    const press = { ...Object.fromEntries([...typed.current].map((k) => [k, form[k]])), saw: { ...seenOf.current } } as Partial<MemberInput>;
    let said = "";
    const fn = editing
      ? async () => {
          const r = await updateMember(editing, press);
          if (!r.ok && r.changed) Object.assign(seenOf.current, r.changed);
          said = r.said ?? "";
          return r;
        }
      : () => addMember(form);
    run("form", fn, () => {
      setNotice(editing ? said || "Member updated." : `${form.name.trim()} added to the roster.`);
      closeForm();
    });
  };

  const bringFieldOnto = () => {
    run("field", async () => {
      const r = await addFieldToRoster();
      if (r.ok) {
        setNotice(
          r.added > 0
            ? `${r.added} added to the roster from the field.`
            : r.notAdded.length > 0
              ? ""
              : "Everyone in the field was already on the roster — the entries are linked to them now.",
        );
        setNotAdded(r.notAdded);
      }
      return r;
    });
  };

  const addSelectedToEvent = () => {
    const ids = addable.map((m) => m.id);
    if (ids.length === 0) return;
    run(
      "chosen",
      async () => {
        const r = await addMembersToEvent(ids);
        if (r.ok) {
          const bits = [`${r.added} added to ${eventName}`];
          if (r.waitlisted) bits.push(`${r.waitlisted} waitlisted (field is full)`);
          if (r.skipped) bits.push(`${r.skipped} already entered`);
          // Named, and split by what is actually missing. The organizer's next
          // move is to open those members and fill the detail in, and neither a
          // count nor a merged list tells them which detail or whose.
          if (r.needPhone.length) bits.push(`no mobile for ${listNames(r.needPhone)} — not entered`);
          // Entered, not refused, since 2026-11-07: a member may play without an email.
          const after = [
            r.noEmailYet.length ? rosterNoEmailYet(listNames(r.noEmailYet), golfWords) : "",
            r.codesTurnedOn ? CODES_TURNED_ON : "",
          ].filter(Boolean);
          setNotice([`${bits.join(" · ")}.`, ...after].join(" "));
          setSelected(new Set());
        }
        return r;
      },
    );
  };

  const set = (patch: Partial<MemberInput>) => {
    for (const k of Object.keys(patch) as (keyof MemberInput)[]) typed.current.add(k);
    setForm((f) => ({ ...f, ...patch }));
    setBlocked(false);
  };
  const editPress = (m: RosterRow) => (
    <button type="button" className="btn btn-icon" title="Edit" disabled={pending} onClick={(e) => startEdit(m, e.currentTarget)}>
      <Icon name="pencil-simple" />
    </button>
  );
  const named = form.name.trim().toLowerCase();
  const fieldSaid = Room && saidAt === "field" ? notice : "";

  const inList = (id: string | null | undefined) => visible.some((m) => m.id === id);
  const historyOpen = historyOf && (
    <div ref={historyBox} id="history" role="region" aria-label={`${members.find((m) => m.id === historyFor)?.name ?? "Member"}: history`}>
      {historyOf.body}
    </div>
  );
  const formBox = (adding || editing) && (
        <div className="card elev-sm" style={{ gap: 12, marginBottom: 16 }}>
          <span className="card-title" style={{ fontSize: 15 }}>
            {editing ? "Edit member" : "Add a member"}
          </span>
          {/* The organizer's hint, wherever the list is built (Ajay, 2026-11-07). */}
          <p className="text-muted" style={{ fontSize: 13, margin: "-4px 0 0" }} data-testid="standing-hint">
            {standingHint(clubName, golfWords)}
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
            {/* Every label is tied to its field. They were plain text above the
                boxes, so a screen reader announced eight unnamed edit boxes —
                on the form every new club fills in first (walked 2026-09-28). */}
            <div className="field">
              <label htmlFor={`${fid}-name`}>Name</label>
              <input
                id={`${fid}-name`}
                ref={nameBox}
                className="input"
                value={form.name}
                disabled={pending}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="e.g. Priya Nair"
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-email`}>
                Email <span className="text-muted">· optional, lets them sign in</span>
              </label>
              <input
                id={`${fid}-email`}
                className="input"
                value={form.email}
                disabled={pending}
                onChange={(e) => set({ email: e.target.value })}
                placeholder="name@example.com"
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-phone`}>Phone</label>
              <input
                id={`${fid}-phone`}
                className="input"
                value={form.phone}
                disabled={pending}
                onChange={(e) => set({ phone: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-hcp`}>Handicap index</label>
              <input
                id={`${fid}-hcp`}
                className="input"
                type="text"
                inputMode="text"
                value={hcpText}
                placeholder="No index yet"
                disabled={pending}
                onChange={(e) => {
                  setHcpText(e.target.value);
                  const read = parseHandicapInput(e.target.value);
                  set({ handicap: read.ok && read.source === "manual" ? read.value : Number.NaN });
                }}
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-hctype`}>Handicap is for</label>
              <select
                id={`${fid}-hctype`}
                className="input"
                value={form.handicapType}
                disabled={pending}
                onChange={(e) => set({ handicapType: e.target.value })}
              >
                <option value="18">18 holes</option>
                <option value="9">9 holes</option>
              </select>
            </div>
            {/* ASKED FOR ONE REASON, AND IT SAYS SO: a woman starts on the course's
                ladies' tees in a tournament (the organizer can move her). Until
                2026-10-13 this could only arrive in an imported file, so a club
                that typed its roster in had every woman on the men's rating. */}
            <div className="field">
              <label htmlFor={`${fid}-gender`}>
                Gender <span className="text-muted">· optional</span>
              </label>
              <select
                id={`${fid}-gender`}
                className="input"
                value={genderChoice(form.gender ?? storedGender)}
                disabled={pending}
                onChange={(e) => set({ gender: e.target.value })}
              >
                <option value="">Not said</option>
                <option value="male">Man</option>
                <option value="female">Woman</option>
              </select>
              <span className="text-muted" style={{ fontSize: 13 }}>
                Used for one thing: a woman starts on the course&rsquo;s ladies&rsquo; tees.
              </span>
            </div>
            <div className="field">
              <label htmlFor={`${fid}-number`}>
                Member number <span className="text-muted">· optional</span>
              </label>
              <input
                id={`${fid}-number`}
                className="input"
                value={form.memberNumber}
                disabled={pending}
                onChange={(e) => set({ memberNumber: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-ghin`}>
                {bodyNumber.charAt(0).toUpperCase() + bodyNumber.slice(1)} <span className="text-muted">· optional</span>
              </label>
              <input
                id={`${fid}-ghin`}
                className="input"
                value={form.ghin}
                disabled={pending}
                onChange={(e) => set({ ghin: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${fid}-club`}>
                Home club <span className="text-muted">· optional</span>
              </label>
              <input
                id={`${fid}-club`}
                className="input"
                value={form.homeClub}
                disabled={pending}
                onChange={(e) => set({ homeClub: e.target.value })}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${fid}-notes`}>
              Notes <span className="text-muted">· visible to organizers only</span>
            </label>
            <input
              id={`${fid}-notes`}
              className="input"
              value={form.notes}
              disabled={pending}
              onChange={(e) => set({ notes: e.target.value })}
              placeholder="e.g. prefers early tee times"
            />
          </div>
          {/* Under every box, so that nothing being typed in moves. */}
          {Room && adding && named !== "" && !form.email && members.some((m) => m.name.trim().toLowerCase() === named) && (
            <p role="status" style={{ margin: 0 }}>{form.name.trim()} is already on the list. Add an email if this is somebody else.</p>
          )}
          {!Room && (
          <>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-primary" disabled={pending} onClick={submitForm}>
              <Icon name="check" /> {pending ? "Saving…" : editing ? "Save changes" : "Add member"}
            </button>
            <button type="button" className="btn" disabled={pending} onClick={closeForm}>
              Cancel
            </button>
          </div>
          <RefusalLine words={refusedAt("form")} />
          </>
          )}
        </div>
  );
  const body = (
    <>
      {!Room && (
      <div style={{ marginBottom: 20 }}>
        {/* The sidebar's own section word ("Society" for a society), not a
            hard-coded "Club" under a sidebar that said otherwise. */}
        <div className="page-kicker">{profile.groupLabel}</div>
        <h1 className="page-title">Members</h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Everyone who plays at {clubName}. Tournaments draw their field from this list, so contact details
          and handicaps are kept once, here — not retyped for every event.
        </p>
      </div>
      )}

      {/* A screen that reports a gap and offers no way to close it is half a
          fix. This is the whole remedy: everyone playing becomes a member, and
          the entries point at them, so next season's field is a few clicks
          rather than a retype — which is what the paragraph above promises. */}
      {(summary.unlinked > 0 || fieldSaid) && (
        <div
          className="card elev-sm"
          style={{ marginBottom: 16, borderLeft: "3px solid var(--color-accent)", gap: 8 }}
        >
          {summary.unlinked > 0 && (
          <>
          <span className="card-title" style={{ fontSize: 14 }}>
            <Icon name="users-three" /> {summary.unlinked} in {eventName}{" "}
            {summary.unlinked === 1 ? "isn’t" : "aren’t"} on the roster
          </span>
          <p className="text-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>
            Their entries are fine. Add them here and their details are kept for next season.
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={pending}
            onClick={bringFieldOnto}
            style={{ alignSelf: "flex-start" }}
          >
            <Icon name="user-plus" />{" "}
            {pending ? "Adding…" : `Add ${summary.unlinked} to the roster`}
          </button>
          </>
          )}
          {fieldSaid && <p role="status" style={{ margin: 0 }}><Icon name="check-circle" /> {fieldSaid}</p>}
          <RefusalLine words={refusedAt("field")} />
        </div>
      )}

      {!Room && (
      <div className="stat-grid people-tiles" style={{ marginBottom: 16 }}>
        <div className="card elev-sm" style={{ gap: 2 }}>
          <span className="card-kicker">Active members</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{activeCount}</div>
          <div className="text-muted" style={{ fontSize: 13 }}>available for any tournament</div>
        </div>
        <div className="card elev-sm" style={{ gap: 2 }}>
          <span className="card-kicker">Inactive</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{inactiveCount}</div>
          <div className="text-muted" style={{ fontSize: 13 }}>kept for past results</div>
        </div>
        {hasTournament && (
          <div className="card elev-sm" style={{ gap: 2 }}>
            <span className="card-kicker">In {eventName}</span>
            {/* "of N" rather than a bare count. The number alone answers "how
                many of my members are playing" while being read as "how many
                people are playing", which is how an empty roster beside a full
                field produced a 0 that flatly contradicted Registration. */}
            <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>
              {summary.linked}
              {summary.fieldSize > 0 && (
                <span className="text-muted" style={{ fontSize: 15 }}> of {summary.fieldSize}</span>
              )}
            </div>
            <div className="text-muted" style={{ fontSize: 13 }}>{summary.note}</div>
          </div>
        )}
        <div className="card elev-sm" style={{ gap: 2 }}>
          <span className="card-kicker">Type</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 18 }}>{profile.label}</div>
          <div className="text-muted" style={{ fontSize: 13 }}>
            {profile.sharedRoster ? "shared roster" : "your own list of players"}
          </div>
        </div>
      </div>
      )}

      {/* WHY THE INDEXES ARE BLANK, said once at the top rather than implied
          by a column of empty cells.

          A club that has chosen to play off association indexes and has never
          successfully fetched one has every member unfinished, and until now
          the only evidence was a roster full of zeros — which read as a club
          of scratch golfers. `handicapReadable` was written for this sentence
          and had no caller.

          Not shown to a club keeping its own handicaps: there is nothing to
          fetch, so there is nothing wrong. */}
      {!indexesReadable && handicapPolicy !== "club" && (
        <div
          style={{
            margin: "0 0 12px",
            padding: "10px 12px",
            borderRadius: "var(--radius-md)",
            boxShadow: "inset 0 0 0 1px color-mix(in srgb, var(--color-danger) 32%, transparent)",
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--color-danger)" }}>
            <Icon name="warning-circle" /> No indexes have been fetched yet
          </span>
          {/* Two clubs reach this, and the sentence written for one was shown
              to both. A club on "Both" does not "play off association
              indexes": the members with no association number have the
              handicap entered here, and only the rest are waiting. */}
          {handicapPolicy === "hybrid" ? (
            <p style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}>
              The handicap connection isn&rsquo;t working, so members with an association number show no
              index until it is. Members without one play off the handicap entered here. Finish the
              connection in settings.
            </p>
          ) : (
            <p style={{ fontSize: 13, margin: "4px 0 0", lineHeight: 1.55 }}>
              This club plays off association indexes, and none have come through — so members below
              show no index rather than a figure. Nobody plays off scratch by accident: finish the
              handicap connection in settings, or switch the club to its own handicaps.
            </p>
          )}
        </div>
      )}

      {notice && !Room && (
        <p style={{ fontSize: 13, margin: "0 0 12px", color: "var(--color-accent-200)" }}>
          <Icon name="check-circle" /> {notice}
        </p>
      )}
      {notAdded.length > 0 && (
        <div role="status" style={{ margin: "0 0 12px" }}>
          <NamesSaid say={notAddedSay(notAdded)} />
        </div>
      )}

      {(!Room || adding || !inList(editing)) && formBox}
      {Room && !inList(historyFor) && historyOpen}

      {/* ── Roster table ────────────────────────────────────────────────── */}
      <div className="card elev-sm">
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {/* "Members", the name the sidebar and the page heading use. The
              card called the same list "Roster", so one screen gave one list
              two names — the duplicate door nav.ts warns about in its own
              comment. The word survives in prose, where a synonym is just
              English, but not as a second label. */}
          {!Room && (
          <span className="card-title" style={{ fontSize: 15, marginRight: "auto" }}>
            Members ({visible.length})
          </span>
          )}
          <input
            className="input"
            style={{ width: 220 }}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, email, number…"
            aria-label="Search members"
          />
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }} className="text-muted">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
            Show inactive
          </label>
          {/* Which of these members are in THIS tournament. A club roster
              outlives any one event and most of it is usually not playing, so
              signing a field up means looking at the people who are not in it
              yet — and searching one name at a time was the only way. */}
          {hasTournament && (
            /**
             * THE TOURNAMENT'S NAME IS IN AN OPTION, AND AN OPTION SETS THE
             * WIDTH.
             *
             * A `width: auto` select is as wide as its longest option, so
             * "only those in <tournament name>" made this control as wide as
             * the name — and on a 375px phone a long one pushed the whole page
             * sideways. Caught by `layout.spec` the moment a fixture name grew
             * by seven characters; a club that calls its event "The Captain's
             * Day Invitational 2026" gets there on its own.
             *
             * `min-width: 0` on both the flex child and the control, because
             * neither is allowed to shrink below its content without it — the
             * rule this repo's design notes state and the reason the overflow
             * survived a `max-width` alone.
             */
            <label
              style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, minWidth: 0 }}
              className="text-muted"
            >
              <span>Show</span>
              <select
                className="input"
                style={{ width: "auto", maxWidth: "100%", minWidth: 0, fontSize: 13, padding: "3px 8px" }}
                value={entryFilter}
                onChange={(e) => setEntryFilter(e.target.value as "all" | "in" | "out")}
              >
                <option value="all">everyone</option>
                <option value="in">only those in {eventName}</option>
                <option value="out">only those not in it</option>
              </select>
            </label>
          )}
          {!adding && !editing && (
            <>
              {!Room && (
                <button type="button" className="btn btn-primary" onClick={startAdd}>
                  <Icon name="user-plus" /> Add member
                </button>
              )}
              {/* A club with a membership list already has it in a spreadsheet.
                  Typing it in one member at a time is the reason a roster never
                  gets filled in. */}
              <label className="btn btn-secondary" style={{ cursor: "pointer" }}>
                <Icon name="upload-simple" /> Import CSV
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={onFile}
                  style={{ display: "none" }}
                />
              </label>
            </>
          )}
        </div>

        <RefusalLine words={refusedAt("file")} style={{ marginTop: 10 }} />
        {importResult && <ImportSummary result={importResult} onDismiss={() => setImportResult(null)} />}

        {/* Shown whenever anything is ticked, not only when something can be
            added. It used to render on `addable.length > 0`, so ticking three
            members who are already in the field made the whole bar VANISH —
            boxes tick, nothing appears, and there is nothing on screen saying
            why. That is the failure this codebase names outright: refuse with
            an explanation, never silently disappear.

            And the count said "<b>{addable.length}</b> selected", which is not
            what was selected. Tick five where two can be added and it read "2
            selected", which reads as the checkboxes being broken. Both numbers
            are stated now — the selection, and what will actually happen. */}
        {!Room && chosen.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              padding: "9px 12px",
              marginTop: 10,
              borderRadius: "var(--radius-md)",
              background: "color-mix(in srgb, var(--color-accent) 10%, transparent)",
              fontSize: 13,
            }}
          >
            <span>
              <b>{pick.selected}</b> selected
              {pick.problem && (
                <span className="text-muted" style={{ marginLeft: 6, fontSize: 13 }}>
                  · {pick.problem}
                </span>
              )}
            </span>
            {hasTournament && (
              <button
                type="button"
                className="btn btn-name btn-primary"
                style={{ marginLeft: "auto" }}
                disabled={pending || !!fieldLocked || addable.length === 0}
                onClick={addSelectedToEvent}
              >
                <Icon name="user-plus" /> Add {addable.length} to {eventName}
              </button>
            )}
            {fieldLocked && (
              // Was a `title` only, which never appears on a phone and is not
              // announced to a screen reader — the exact weak pattern called
              // out when the draw button was fixed.
              <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%" }}>
                <Icon name="lock-simple" /> {fieldLocked}
              </span>
            )}
            <RefusalLine words={refusedAt("chosen")} style={{ flexBasis: "100%" }} />
          </div>
        )}

        {/* No rows, no table.
            The table is 820px wide by declaration, so an empty one still
            claimed 820px and put a horizontal scrollbar under a list with
            nothing in it — and the empty-state sentence, living in a colSpan
            cell, inherited that width and ran off the right edge. The one
            message a club most needs to read on their first visit was the one
            sentence the screen cut in half. Six columns of headings above no
            rows tell nobody anything anyway. */}
        {visible.length === 0 ? (
          <p
            className="text-muted"
            style={{ fontSize: 13, textAlign: "center", padding: "20px 4px", margin: "10px 0 0" }}
          >
            {members.length === 0
              ? Room
                ? "No members yet. Add the first one, or import a file. Everyone you enter in a tournament is added here too."
                : "No members yet. Add one above, or import a field on Registration — everyone you enter joins the roster automatically."
              : "No members match that search."}
          </p>
        ) : (
        <div className="table-scroll" style={{ marginTop: 10 }}>
          <table
            className="table people-table people-members"
            style={{ fontSize: 13 }}
            aria-disabled={(Room && listMoved) || undefined}
            onClickCapture={(e) => {
              if (!Room || !listMoved) return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <thead>
              <tr>
                <th style={{ width: 34 }}>
                  <label className="people-tick">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      aria-label="Select all"
                    />
                  </label>
                </th>
                <th>Name</th>
                <th style={{ width: 70 }}>Index</th>
                {!Room && <th>Contact</th>}
                <th style={{ width: Room ? 120 : 66 }}>Played</th>
                {!Room && <th>Last event</th>}
                <th style={{ width: 122 }} />
              </tr>
            </thead>
            <tbody>
              {visible.map((m) => (
                <Fragment key={m.id}>
                <tr style={{ opacity: Room || m.status === "active" ? 1 : 0.55 }} {...moved}>
                  <td>
                    <label className="people-tick">
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        onChange={() => toggle(m.id)}
                        aria-label={`Select ${m.name}`}
                      />
                    </label>
                  </td>
                  <td className="people-name" style={{ fontWeight: 500 }}>
                    {history ? (
                      <Link href={historyFor === m.id ? "/roster" : memberHistoryHref(m.id, "/roster", history.mode)} scroll={!Room} aria-expanded={Room ? historyFor === m.id : undefined}>
                        {m.name}
                      </Link>
                    ) : (
                      m.name
                    )}
                    {m.memberNumber && (
                      <span className="text-muted" style={{ fontSize: 13, marginLeft: 6 }}>
                        #{m.memberNumber}
                      </span>
                    )}
                    {/* The event is named once in the header stat — repeating it
                        on every row wrapped the tag and crushed the name column. */}
                    {m.entryStatus !== "out" && (
                      <span
                        className="tag tag-neutral"
                        style={{ marginLeft: 6, fontSize: 13, whiteSpace: "nowrap" }}
                        title={
                          m.entryStatus === "waitlisted"
                            ? `Signed up for ${eventName}, waiting for a place`
                            : m.entryStatus === "pending"
                              ? `Asked to play in ${eventName}, not approved yet`
                              : `Already in ${eventName}`
                        }
                      >
                        {m.entryStatus === "waitlisted"
                          ? "waitlisted"
                          : m.entryStatus === "pending"
                            ? "awaiting approval"
                            : "in field"}
                      </span>
                    )}
                    {m.status !== "active" && (
                      <span
                        className="tag tag-neutral"
                        style={{ marginLeft: 6, fontSize: 13, whiteSpace: "nowrap" }}
                      >
                        inactive
                      </span>
                    )}
                    {Room && (m.email || m.phone) && <div className="text-muted people-line" style={{ fontWeight: 400 }}>{[m.email, m.phone].filter(Boolean).join(" · ")}</div>}
                  </td>
                  <td style={{ fontVariantNumeric: "tabular-nums" }}>
                    {/**
                     * NOBODY HAS CLAIMED A FIGURE IS NOT THE SAME AS SCRATCH.
                     *
                     * `handicapSource: "none"` is how the rest of the app says
                     * "no index yet" — `upsertMember` writes it deliberately
                     * for a club playing off association indexes, whose own
                     * comment calls such a row "an unfinished roster row
                     * rather than a player at zero".
                     *
                     * This cell printed `{m.handicap}`, so that row read as a
                     * flat **0**: indistinguishable from a scratch golfer, on
                     * the club's own list. `handicap-policy.ts` calls that
                     * outcome catastrophic and exists to make it impossible —
                     * a 24-handicapper playing off scratch "does not look like
                     * an outage; it looks like a competition, and it is
                     * settled and paid out before anybody works out why the
                     * results are absurd".
                     */}
                    {/* `indexLabel` rather than this screen's own ternary. Five
                        screens print this number and the rule that tells "no
                        claim" from "scratch" now lives in one place, so the
                        sixth screen is correct without its author reading
                        this. */}
                    {/* `hasIndex`, not `m.handicapSource === "none"`. The
                        wording here is deliberately the club's own — "no index
                        YET" is a nudge on the list you fix it from, where every
                        other screen just reports the fact — but the QUESTION
                        must be asked in one place. An inline comparison is a
                        second copy of the rule, and the second copy is the one
                        that gets missed when the encoding of "nobody claimed a
                        figure" changes. */}
                    {hasIndex(m) ? (
                      indexLabel(m)
                    ) : (
                      <span className="text-muted" style={{ fontSize: 13 }}>{NO_INDEX} yet</span>
                    )}
                  </td>
                  {!Room && (
                  <td className="text-muted people-line" style={{ fontSize: 13 }}>
                    {m.email || "—"}
                    {m.phone && <div>{m.phone}</div>}
                  </td>
                  )}
                  <td className="people-fact" data-label="Played" style={{ textAlign: "center", fontVariantNumeric: "tabular-nums" }}>
                    {m.entryCount}
                    {Room && m.lastEvent && <span className="text-muted">, last in {m.lastEvent}</span>}
                  </td>
                  {!Room && <td className="text-muted people-fact people-last" data-label="Last event" style={{ fontSize: 13 }}>{m.lastEvent || "—"}</td>}
                  <td className="people-do" style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {/* What this member's own approved cards say they should
                        play off. Opened one member at a time: the record costs
                        several queries each, and a club of two hundred would
                        pay six hundred of them to draw a list nobody has asked
                        a question about. */}
                    {Room && editPress(m)}
                    <button
                      type="button"
                      className="btn btn-icon"
                      aria-label={`Handicap record for ${m.name}`}
                      disabled={pending}
                      onClick={() => setRecordFor(recordFor === m.id ? null : m.id)}
                    >
                      <Icon name="list-numbers" />
                    </button>
                    {!Room && editPress(m)}
                    <button
                      type="button"
                      className="btn btn-icon"
                      title={m.status === "active" ? "Set inactive" : "Reactivate"}
                      disabled={pending}
                      onClick={() =>
                        run(
                          `row:${m.id}`,
                          () => setMemberStatus(m.id, m.status === "active" ? "inactive" : "active"),
                          () => Room && setNotice(`${m.name} is now ${m.status === "active" ? "inactive" : "active"}.`),
                        )
                      }
                    >
                      <Icon name={m.status === "active" ? "ph ph-archive" : "ph ph-arrow-counter-clockwise"} />
                    </button>
                    {/* Present and refusing, rather than absent. It used to
                        render only when entryCount was 0, so the control simply
                        was not there for anybody who had played — and an
                        organizer wondering why they cannot remove a member had
                        nothing on screen to read. The reason is in the
                        accessible name, and in a sentence under the table for
                        everybody else; a `title` alone never appears on a phone
                        and is not announced to a screen reader. Asked first:
                        there is no undo. */}
                    {Room ? (
                      <button
                        type="button"
                        className={asking === m.id ? "btn" : "btn btn-icon"}
                        style={{ marginInlineStart: 16 }}
                        aria-label={
                          asking === m.id
                            ? `Keep ${m.name}`
                            : m.entryCount === 0 && m.inCasual
                            ? `Cannot remove ${m.name} — they are in a casual round. Set them inactive instead.`
                            : m.entryCount > 0
                            ? `Cannot remove ${m.name} — they have played in ${m.entryCount} tournament${m.entryCount === 1 ? "" : "s"}. Set them inactive instead.`
                            : `Remove ${m.name} from the roster`
                        }
                        disabled={pending || m.entryCount > 0 || !!m.inCasual}
                        onClick={() => setAsking(asking === m.id ? null : m.id)}
                      >
                        {asking === m.id ? "Keep" : <Icon name="trash" />}
                      </button>
                    ) : (
                      <ConfirmButton
                        title={
                          m.entryCount > 0
                            ? `Cannot remove ${m.name} — they have played in ${m.entryCount} tournament${m.entryCount === 1 ? "" : "s"}. Set them inactive instead.`
                            : `Remove ${m.name} from the roster`
                        }
                        confirmLabel="Remove member"
                        disabled={pending || m.entryCount > 0}
                        onConfirm={() => run(`row:${m.id}`, () => deleteMember(m.id))}
                      />
                    )}
                  </td>
                </tr>
                {asking === m.id && (
                  <tr>
                    <td colSpan={5}>
                      <AskedUnder
                        says={`Remove ${m.name}? Their handicap, numbers and notes go too.`}
                        yes={`Remove ${m.name}`}
                        off={pending}
                        onYes={() =>
                          run(`row:${m.id}`, () => deleteMember(m.id), () => {
                            setAsking(null);
                            setNotice(`${m.name} is removed.`);
                          })
                        }
                      />
                    </td>
                  </tr>
                )}
                {Room && (editing === m.id || historyFor === m.id) && (
                  <tr>
                    <td colSpan={5}>{editing === m.id ? formBox : historyOpen}</td>
                  </tr>
                )}
                {refusedAt(`row:${m.id}`) && (
                  <tr>
                    <td colSpan={Room ? 5 : 7} style={{ paddingTop: 0 }}>
                      <RefusalLine words={refusedAt(`row:${m.id}`)} style={IN_A_WIDE_ROW} />
                    </td>
                  </tr>
                )}
                {recordFor === m.id && (
                  <tr>
                    <td colSpan={Room ? 5 : 7} style={{ paddingTop: 0 }}>
                      <ClubHandicapPanel
                        memberId={m.id}
                        memberName={m.name}
                        currentHandicap={m.handicap}
                        currentHandicapType={m.handicapType}
                        onClose={() => setRecordFor(null)}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        )}

        {/* The rule behind the greyed-out bin, said once for the whole table
            rather than not at all. It is the same answer the "Inactive · kept
            for past results" stat card gives, and the archive button that does
            it is in the same row. */}
        {visible.some((m) => m.entryCount > 0) && (
          <p className="text-muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.5 }}>
            <Icon name="info" /> A member who has played cannot be removed — their results
            would lose the person they belong to. Set them inactive instead: they drop out of every
            field and stay in the record.
          </p>
        )}
      </div>
    </>
  );
  if (!Room) return body;

  const open = adding || editing !== null;
  const enters = hasTournament && chosen.length > 0;
  const problem = blocked ? null : refusedAt(open ? "form" : "chosen") || null;
  const press: DockPress = open
    ? { label: editing ? "Save changes" : "Add member", act: "save", busy: pending ? "Saving…" : null, off: adding && named === "", problem, onPress: submitForm }
    : enters
      ? { label: `Add ${addable.length} to ${eventName}`, act: "enter", busy: pending ? "Adding…" : null, off: addable.length === 0, refused: fieldLocked ? { reason: fieldLocked, wayOut: null } : null, problem, onPress: addSelectedToEvent }
      : { label: "Add member", act: "add", onPress: startAdd };
  const ticked = `${pick.selected} selected${hidden ? `, ${hidden} not shown` : ""}.${pick.problem ? ` ${pick.problem}.` : ""}`;
  const totals = [`${activeCount} active`, `${inactiveCount} inactive`, hasTournament && summary.fieldSize > 0 && `${summary.linked} of ${summary.fieldSize} in ${eventName}`].filter(Boolean).join(" · ");
  return (
    <Room club={clubName} totals={totals} line={open ? "" : enters ? ticked : fieldSaid ? "" : notice} blocked={blocked} press={press} cancel={open ? closeForm : null}>
      {body}
    </Room>
  );
}

/**
 * What the upload actually did.
 *
 * Reports updates separately from additions, because those are different
 * events to an organizer: "142 added" after re-uploading a corrected export
 * would mean the roster had just doubled. It also names the columns it didn't
 * recognise — a file whose handicaps all imported as zero because the column
 * was headed "Playing Hcp" is otherwise a silent, plausible-looking failure.
 */
/**
 * Exported so the render tests can drive each outcome directly. It is a pure
 * function of its props, and the copy is the part most likely to be wrong —
 * reporting 142 "added" after a re-upload would tell an organizer their roster
 * had just doubled.
 */
export function ImportSummary({
  result,
  onDismiss,
}: {
  result: MemberImportResult;
  onDismiss: () => void;
}) {
  const bad = !!result.error;
  const leftOut = result.leftOut.length > 0;
  // What the file's own cells did (K4-A): a line with too many values is left out too, and a handicap nobody could read is worth a look.
  const overlong = result.tooManyValues;
  const notPeople = overlong ?? result.totals ?? result.noName;
  const unread = result.unread;
  const parts = [
    result.imported > 0 ? `${result.imported} added` : "",
    result.updated > 0 ? `${result.updated} updated` : "",
    result.skippedDuplicates > 0 ? `${result.skippedDuplicates} already up to date` : "",
    result.skippedInvalid > 0 ? `${result.skippedInvalid} skipped (no name, or a bad email)` : "",
  ].filter(Boolean);

  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 10,
        padding: "10px 12px",
        marginTop: 10,
        borderRadius: "var(--radius-md)",
        fontSize: 13,
        lineHeight: 1.5,
        color: bad ? "var(--color-danger)" : "var(--color-text)",
        background: bad ? "var(--color-danger-bg)" : "color-mix(in srgb, var(--color-accent-2) 12%, transparent)",
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${bad ? "var(--color-danger)" : "var(--color-accent-2)"} 30%, transparent)`,
      }}
    >
      <Icon name={bad || leftOut || notPeople || unread || result.checkTheName.length > 0 ? "ph ph-warning-circle" : "ph ph-check-circle"}
        style={{ fontSize: 15, marginTop: 1, flex: "none" }}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        {bad ? (
          result.error
        ) : (
          <>
            {(parts.length > 0 || (!leftOut && !notPeople)) && (
              <span>{parts.length ? parts.join(" · ") : "Nothing to import — every row was already on the roster."}</span>
            )}
            {leftOut && <NamesSaid say={linesLeftOutSay(result.leftOut)} />}
            {result.sameNameTwice && <div style={{ fontSize: 13, marginTop: 4 }}>{TELL_TWO_APART}</div>}
            {mayBeNewNumbers(result.leftOut) && <div style={{ fontSize: 13, marginTop: 4 }}>{NEW_NUMBERS_WAY_OUT}</div>}
            {/* THE FILE'S OWN CELLS (K4-A, 27 Dec 2026): a line with too many values is left out and named; a handicap
                nobody could read is named and left blank, never dropped in silence. Each cell is drawn as text. */}
            {overlong && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{tooManyValuesSay(overlong, "import")}</div>}
            {result.totals && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{totalsSay(result.totals, "import")}</div>}
            {result.noName && <div style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>{noNameSay(result.noName, "import")}</div>}
            {unread && <NamesSaid say={unreadFiguresSay(unread, "members")} />}
            {unread && result.unreadKept && <div style={{ fontSize: 13, marginTop: 4 }}>{UNREAD_KEEPS_THEIRS}</div>}
            {result.columnsSaid?.map((said) => (
              <div key={said} style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
                {said}
              </div>
            ))}
            {result.emailNotSaved.length > 0 && <NamesSaid say={emailNotSavedSay(result.emailNotSaved)} />}
            {result.checkTheName.length > 0 && <NamesSaid say={checkTheNameSay(result.checkTheName)} />}
            {result.nineReplaced > 0 && (
              <div style={{ fontSize: 13, marginTop: 4 }}>
                {`${result.nineReplaced} had a nine-hole index and now ${result.nineReplaced === 1 ? "has" : "have"} an 18-hole one, because the file does not say 9 or 18.`}
              </div>
            )}
            {result.unknownColumns.length > 0 && (
              <div className="text-muted" style={{ fontSize: 13, marginTop: 4, overflowWrap: "anywhere" }}>
                {ignoredColumnsSay(result.unknownColumns)}
              </div>
            )}
          </>
        )}
      </div>
      <button
        type="button"
        className="btn btn-icon"
        onClick={onDismiss}
        aria-label="Dismiss"
        style={{ width: 24, height: 24, flex: "none" }}
      >
        <Icon name="x" style={{ fontSize: 13 }} />
      </button>
    </div>
  );
}

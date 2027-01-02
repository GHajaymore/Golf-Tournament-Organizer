"use client";
import { useOrgProfile } from "@/components/OrgProfileProvider";
import { useGolfTerms } from "@/components/GolfTermsProvider";
import { csvDocument } from "@/lib/domain/csv-export";
import { entriesOpen, overCapacity, suggestedInvite } from "@/lib/registration";
import { dayAsDate } from "@/lib/deadline";
import { parseHandicapInput, STAFF_HANDICAP_REFUSAL } from "@/lib/domain/registration-intake";
import { promotionState } from "@/lib/domain/promotion";
import { saidAfterPress } from "@/lib/after-the-press";
import { setRequirePhone, approveSignup, rotatePublicToken } from "@/app/actions/tournament";
import { Fragment, useId, useState, useRef, useEffect, useTransition, useSyncExternalStore, useOptimistic } from "react";
import { setPlayerIndex, indexChangeFacts } from "@/app/actions/player-index";
import { addSignup, removeSignup, removeSignups, updateSignup, importCsvSignups, previewCsvSignups, setInviteMessage, placeInFlight, type CsvImportResult, type CsvPreviewRow } from "@/app/actions/tournament";
import {
  CHECK_WORDS,
  CSV_STANDING_GUIDE,
  CSV_TEMPLATE_HEADER,
  ENTRY_STANDINGS,
  GUEST_EMAIL_DROPPED,
  NO_EMAIL_YET,
  STANDING_CHOICE,
  STANDING_TAG,
  entryStanding,
  importButtonWords,
  guestCodesNote,
  isGuest,
  memberWithoutEmail,
  previewSummary,
  standingHint,
  type EntryStanding,
} from "@/lib/domain/entry-standing";
import { remainingRoundsConfirm, withdrawConfirmation, type FieldChange } from "@/lib/domain/field-change";
import { flightOptionLabel } from "@/lib/domain/flight-label";
import { setNameWithheld } from "@/app/actions/report-settings";
import { SaveState, useSaveStatus } from "./SaveState";
import { ScopeLockBanner } from "./ScopeLockBanner";
import { SCOPE_LOCK_REASON_ID, scopeLockBannerDrawn } from "./scope-lock-rules";
import { useCaughtUp } from "./useAction";
import type { CorrectionFacts, ScopeLock } from "@/lib/domain/tournament-status";
import { RosterPicker } from "./RosterPicker";
import type { RosterCandidate } from "@/lib/services/roster";
import type { LinesNotPeople } from "@/lib/csv";
import type { NamedLines } from "@/lib/domain/csv-signups";
import { readListFile, withTheGuess } from "@/lib/file-text";
import { playerTeeCounts } from "@/lib/tournament-settings";
import { contactGaps } from "@/lib/domain/contact-gaps";
import { setPlayerTee } from "@/app/actions/courses";
import { ConfirmButton } from "./ConfirmButton";
import { hasIndex, indexLabel, indexFigure } from "@/lib/domain/handicap-label";
import { pressFailure } from "@/lib/domain/shown-event";
import { Icon } from "./Icon";
import { SeenLine } from "./SeenLine";
import { useForgetWhenRedrawn, useSeenFigures } from "./useStoredFacts";
import { saysChangedElsewhere } from "@/lib/domain/seen-figure";
import { SignUpPoster } from "./SignUpPoster";
import { GuestApprovals, GuestEntrySwitch, type GuestWaitingRow } from "./GuestEntryStaff";
import { GUEST_WORDS } from "@/lib/domain/guest-entry";
import { parseDeadlineIso } from "@/lib/deadline";
import { EntryTermsCard } from "./EntryTermsCard";
import { MoreInfo } from "./MoreInfo";
import { useSecondTap } from "./useSecondTap";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { bringIntoView } from "@/lib/bring-into-view";
import { PlayerLinkPanel } from "./PlayerLinkPanel";
import { PLAYER_LINK_WORDS } from "@/lib/domain/player-link";
import { EMAIL_MAX, PERSON_NAME_MAX, PHONE_MAX, PLACE_MAX } from "@/lib/domain/typed-limits";
import { HANDICAP_BODIES, bodyInProse, bodyShortLabel, handicapBody as bodyById } from "@/lib/domain/handicap-body";
import Link from "@/components/RoomLink";
import { EntryListAnswer } from "@/components/EntryListAnswer";
import { besideOneSay, emailNotAddedSay, ENTRIES_NOT_HEARD, ignoredColumnsSay, inFieldSay, noMobileSay, noNameSay, sameNumberSay, tooManyValuesSay, totalsSay, turnsOnHisEmail, unreadFiguresSay, WAY_IN, type LinesSaid } from "@/lib/domain/left-out-words";
import { NamesSaid } from "@/components/NamesSaid";
import "./people-table.css";

/** Each field change's refusal, or null where it is open (`fieldDoors`). */
export type FieldDoors = Record<FieldChange, string | null>;

/** Why a row of the file will not be entered, in the preview. */
const SKIPPED_WORDS: Record<NonNullable<CsvPreviewRow["skip"]>, string> = {
  duplicate: "Already in the field: skipped",
  invalid: "Skipped: no name, a broken email or no mobile",
  "same-name": "Left out: nothing tells it apart from another row of that name",
  "email-taken": "Email used by another player: left out",
  "in-field": "Left out: that name already has an entry",
  "email-not-added": "Already entered: left out, and the email not added",
  "too-many-values": "Left out: too many values on this line",
  total: "Left out: a total, not a person",
  "left-out": "Left out: it may be the entry of that name",
};
/** The same, where the reason is known more closely than `skip` has it. */
const BECAUSE_WORDS: Record<NonNullable<CsvPreviewRow["because"]>, string> = {
  "no-mobile": "Left out: no mobile",
  "listed-twice": "Left out: on this list twice",
  "number-on-list": "Left out: same number as another line of that name",
  "number-entered": "Left out: same number as the entry of that name",
  members: "Already in the field: skipped",
  withdrawn: "Left out: that player has withdrawn",
  disqualified: "Left out: that player was disqualified",
  "not-members": "Left out: not what Members has for that name",
  "nothing-tells": "Left out: nothing tells it apart from the entry of that name",
  "same-email": "Left out: same email, different handicap ID",
  past: "Left out: Members has no more people of that name and number",
};

/** The page's origin never changes while it is open, so nothing to subscribe to. */
const noSubscription = () => () => {};

interface Signup {
  /** The set this entry plays from. Null means the round’s own. */
  teeId?: string | null;
  /** The tees this player plays with no set of their own, and why — e.g. "Red (ladies')". */
  inheritedTee?: string;
  id: string;
  name: string;
  handicap: number;
  handicapType?: string;
  /**
   * ghin | manual | none. "none" is nobody having claimed a figure, which is
   * NOT a scratch handicap — see `indexLabel`, which is the only thing allowed
   * to turn these two fields into words.
   */
  handicapSource?: string;
  seed: number;
  email?: string;
  phone?: string;
  /** The club a visitor plays from, as the Add form took it. "" for none. */
  homeClub?: string;
  flight?: string;
  /** ISO string, set only for entries promoted off the waitlist. */
  promotedAt?: string | null;
  /** "Don't show my name on public pages": signed out, they are "Player (name withheld)". */
  publicNameWithheld?: boolean;
  sameNameAs?: string;
  /** As stored (`Player.standing`); read only through `entryStanding`. */
  standing?: string;
}
interface EventInfo {
  name: string;
  /** The places this tournament really holds: the stored number under the plan's field cap. */
  capacity: number;
  /** The number the organizer set (0 = open), for the terms form — not capped by the plan. */
  storedCapacity?: number;
  /** The plan's field limit where one is enforced, else null. */
  planLimit?: number | null;
  /** draft | registration | ready | live | completed — a finished tournament
   *  takes no more entries, whatever the switch and the deadline say. */
  status: string;
  regDeadline: string;
  /** First day entries are taken, or "" — see `Event.regOpens`. */
  regOpens: string;
  /** Organizer overriding the deadline: null follows it, true closes, false extends. */
  registrationOverride: boolean | null;
  inviteMessage: string;
  /** Owning club's name, used to sign invitations. */
  organizationName?: string;
  dates: string;
  course: string;
  city: string;
  /** Self-service registration: whether the public link is live. */
  registrationOpen: boolean;
  /** auto | approve — whether entries land confirmed or wait for the organizer. */
  registrationApproval: string;
  /** The organizer's own per-tournament choice, on every plan — `phoneRequiredFor`. */
  requirePhone: boolean;
  /** Opaque token for the public /register/[token] link. Empty until first opened. */
  registrationToken: string;
  /** J39/J40 PR 3B: guests may enter themselves on the sign-up link (every one waits for a press). */
  guestEntryOpen?: boolean;
  /** The closing day in the club's words ("27 Sep"), or "": for the switch's sentence and the poster's warning. */
  closeWords?: string;
  /** The event's first day, yyyy-mm-dd, or "": the poster warns when entries close before it. */
  startOn?: string;
  /** How this tournament writes a date — the deadline reads like the event's own date. */
  locale?: string;
  /**
   * Today AT THE CLUB, yyyy-mm-dd, from the server (`state.today`).
   *
   * This screen worked out "Open" or "Closed" from the clock of whatever was
   * drawing it — the server, then the organizer's browser — so the two could
   * disagree for the hours either side of a midnight, and neither was the
   * club's day. Required, so a caller cannot leave it to a clock again.
   */
  today: string;
}

/** The id of a table's "why the Tees are shut" line, so each Tees box can point at the one above it. */
const teesDoorId = (title: string) => `player-tees-door-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

export function RegistrationClient({
  event,
  confirmed,
  waitlist,
  pendingEntries,
  guestRows = [],
  netEvent = false,
  locked,
  fieldLocks = [],
  correction = null,
  doors,
  underWay = null,
  flights = [],
  remainingMissed = null,
  missedBy = null,
  staysRanked = false,
  unplacedFlag = "",
  placeUnplacedHere = true,
  cupTeamsHref = null,
  addFlight = null,
  offerReserve = false,
  isAdmin,
  roster,
  tees = [],
  teePolicy = "own",
  defaultTeeName = "",
  teesDoor,
  needsEmail = true,
  noFormatYet = false,
  handicapBody = { id: "ghin", label: "GHIN", prose: "GHIN", number: "GHIN number" },
}: {
  /**
   * The club's handicap body in this form's words (`domain/handicap-body.ts`):
   * its id, the choice beside Manual and None, the body in a sentence, and
   * what a member's number with it is called.
   */
  handicapBody?: { id: string; label: string; prose: string; number: string };
  /** No round yet and nobody entered: a society taking entries before it chooses a format. */
  noFormatYet?: boolean;
  event: EventInfo;
  /**
   * Whether this tournament's sign-in actually needs an address — see
   * `entryNeedsEmail`.
   *
   * The field was marked "required, grants sign-in" and its Add button was
   * disabled without one, on every tournament, including the society and
   * charity templates that ship Round Codes precisely so a names-only roster
   * can play. Defaults to true so a caller that has not been taught asks for
   * exactly what it asked for before.
   */
  needsEmail?: boolean;
  confirmed: Signup[];
  /**
   * The sets this course is rated for, and which the round uses.
   *
   * Empty, or a single-tee competition, and the column is not shown: a
   * per-player choice under "one set for everyone" would be a control that
   * contradicts the rule the committee set.
   */
  tees?: Array<{ id: string; name: string }>;
  teePolicy?: string;
  defaultTeeName?: string;
  /**
   * WHY ONE PLAYER'S TEES CANNOT CHANGE NOW, or null — the rounds rule's
   * sentence (`acrossRoundsRefusal(…, "field-tees")`, the very call
   * `setPlayerTee` refuses with): a scored round of cards would be reached, its
   * handicaps frozen off its tees at its first card, or the tournament is
   * completed. REQUIRED, so the Tees column is drawn shut with it rather than
   * offered and then refused.
   */
  teesDoor: string | null;
  waitlist: Signup[];
  /** Self-service entries awaiting the organizer's approval (approve mode). */
  pendingEntries: Signup[];
  /** Guests who entered themselves and wait for a press (J39/J40 PR 3B), phone-first rows above the pending table. */
  guestRows?: GuestWaitingRow[];
  /** Any round of this event is scored net: approval asks the committee's figure ("Handicap for today"). */
  netEvent?: boolean;
  /** The FIELD's lock (the machine's `locks.field`, PR 5b) — the per-player tees, the entry terms. The field has its own doors below. */
  locked: boolean;
  /** The same lock as the banner draws it, with its reason and way out, and the committee correction open on it, if any. */
  fieldLocks?: readonly ScopeLock[];
  correction?: CorrectionFacts | null;
  /**
   * THE FIELD'S DOORS (day-of field changes, PR A): each field change's refusal
   * in a sentence, or null where it is open — `fieldDoors` of the one rule the
   * actions ask (`domain/field-change.ts`). After launch Withdraw, Put back and
   * (in stroke play, Stableford and a league, before play) Add stay open while
   * setup is locked; the CSV import, bulk delete and details stay shut.
   */
  doors: FieldDoors;
  /** The under-way banner (`fieldBanner`), shown in place of "Setup locked"; null when not under way. */
  underWay?: string[] | null;
  /** The flights a late entrant may be placed in, labelled as the field table labels them. */
  flights?: Array<{ id: string; label: string; /** The tees the flight plays (`flightTeeName`), so the picker shows which flight is on which. */ tee?: string | null }>;
  /** The closed rounds a late entrant has missed while another round is left (`placementWindow`, B152-b); null when none, or none to place for. */
  remainingMissed?: readonly string[] | null;
  /** Of those closed rounds, the ones EACH unplaced player holds no card in (B152-c, QA W2), by player id: the question names HIS rounds. */
  missedBy?: Readonly<Record<string, readonly string[]>> | null;
  /** A Stableford board that keeps a late entrant in its table on the rounds played: a season, or never asked (`everyRoundCounts` is false). */
  staysRanked?: boolean;
  /** Who is in the field but in no flight, in the panel's words (`unplacedWords`); "" for nobody (J04). */
  unplacedFlag?: string;
  /** Whether an unplaced player is put in a flight on this screen (`unplacedPlacedOn`); false in a cup while Players is shown (R6). */
  placeUnplacedHere?: boolean;
  /** The Cup teams tab, where an unplaced player is put on a team when `placeUnplacedHere` is false; null where there is none. */
  cupTeamsHref?: string | null;
  /** The add form's flight (`addFlightPick`): offered, required (a launched round robin), or not drawn. */
  addFlight?: "offered" | "required" | null;
  /** A knockout whose draw is made takes a reserve on the waiting list instead (`reserveOffered`). */
  offerReserve?: boolean;
  isAdmin: boolean;
  /** The club's members, for filling the field without retyping anyone. */
  roster: RosterCandidate[];
}) {
  // A society is not a club, and this screen says so. See OrgProfileProvider.
  const org = useOrgProfile();
  /**
   * Whether the two self-service panels are open.
   *
   * Open when the public link is actually published, shut when it is not.
   * That is a fact about how this tournament takes entries rather than a
   * guess about who is looking at the screen: a society running public
   * sign-ups finds the panels already open every time, and a club secretary
   * who has never published a link never scrolls past them.
   */
  const [selfServeOpen, setSelfServeOpen] = useState(event.registrationOpen);
  // Opening entries publishes the link: show it where it appears, without a second press to find it.
  useEffect(() => {
    if (event.registrationOpen) setSelfServeOpen(true);
  }, [event.registrationOpen]);
  const [name, setName] = useState("");
  // Member or Guest (not a club member), the organizer's choice (Ajay, 2026-11-07).
  const [standing, setStanding] = useState<EntryStanding>("member");
  const addingGuest = standing === "guest";
  // The hint's {club}: the club's own name where the page has it.
  const golfWords = useGolfTerms();
  const hint = standingHint(event.organizationName ?? "", golfWords);
  // The CSV preview ("Check the list"): the file's text, what each row will be, and the organizer's switches.
  // `teeLine`: only for a file with a Tee column, what that column will do on this tournament (E2).
  // And what the file's own cells will do (K4-A): the lines left out for too many values, the handicaps nobody can read, the column used.
  const [preview, setPreview] = useState<(LinesNotPeople & NamedLines & {
    csv: string;
    /** Which letters its bytes are was a guess (`textFromBytes`): said now, and again after the import. */
    guessed: boolean;
    rows: CsvPreviewRow[];
    teeLine?: string;
    unread?: LinesSaid;
    columnsSaid?: string[];
    unknownColumns?: string[];
  }) | null>(null);
  const [choices, setChoices] = useState<Record<number, EntryStanding>>({});
  // The "Add someone new" captions are real <label>s for their controls.
  const fid = useId();
  const [handicap, setHandicap] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [ghin, setGhin] = useState("");
  // A visitor's own body ("" = the club's). Their index is their body's
  // official figure under WHS, and the number box takes their body's words.
  const [visitorBody, setVisitorBody] = useState("");
  const [visitorOpen, setVisitorOpen] = useState(false);
  const theirBody = bodyById(visitorBody);
  const bodyWords = theirBody
    ? { label: bodyShortLabel(theirBody), prose: bodyInProse(theirBody), number: theirBody.number }
    : handicapBody;
  const [homeClub, setHomeClub] = useState("");
  const [hSource, setHSource] = useState("manual");
  const [invite, setInvite] = useState(event.inviteMessage);
  const [copied, setCopied] = useState("");
  const [newHandicapType, setNewHandicapType] = useState("18");
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const [addError, setAddError] = useState("");
  /**
   * A refused edit, and the player row it was made on — said under THAT row
   * (the text-box crawl, 2026-10-21: a bad address typed on one row was refused
   * at the head of the lists, out of sight of a long field). No row: said at the head.
   */
  const [rowSaid, setRowSaid] = useState<{ text: string; at: string }>({ text: "", at: "" });
  const rowError = rowSaid.text;
  // Who waits, guest or entrant, and the words over them: each of these moves somebody else's Accept under the finger.
  const [approved, setApproved] = useState(0);
  const moved = useSecondTap([...pendingEntries.map((p) => p.id), ...guestRows.map((g) => g.id), String(approved), rowError]);
  const setRowError = (text: string, at = "") => setRowSaid({ text, at: text ? at : "" });
  /**
   * A HANDICAP BOX'S OWN REFUSAL STANDS UNTIL THAT BOX IS PUT RIGHT (B166). It is not a press's answer, so no
   * other press clears it: it was `rowSaid`, which every press of the table clears at its start and its save
   * clears again on success, so a figure refused as the secretary left the box by ticking another row's box
   * was said and wiped within the same press (CI run 47464333490, 20 of 20) — never told, the bad figure still
   * in the box. Cleared when that box is left with a figure it takes, or emptied. Not a `refusalHeld`: the badge
   * speaks of the press, and the press that left the box did save.
   */
  const [handicapRefused, setHandicapRefused] = useState<{ at: string; text: string } | null>(null);
  const [pending, startRawTransition] = useTransition();
  const caughtUp = useCaughtUp();
  // The invite message saves when it is left, on its own transition so its
  // "Saved" does not light up for a change made somewhere else on the screen.
  const [invitePending, startInviteSave] = useTransition();
  const inviteSaveStatus = useSaveStatus(invitePending, false /* setInviteMessage never answers a refusal; it throws or saves */);
  const savedInvite = useRef(event.inviteMessage);
  /**
   * A TAP SHOWS AT ONCE. Both switches were drawn straight from the server's
   * value, so a tick did nothing on screen until the save came back and the page
   * was drawn again — next door to the server a blink, on a course seconds of a
   * box that ignores the thumb (found 2026-10-16 by the browser test of this
   * switch, whose `check()` saw the box unchanged). The shown value follows the
   * tap while the save is out, and falls back to the server's if it is refused.
   */
  const [requirePhoneShown, showRequirePhone] = useOptimistic(event.requirePhone);
  /** A refused switch, said beside the switches — see the handlers. */
  const [switchRefused, setSwitchRefused] = useState("");
  // What a field change (or a remove that withdrew somebody) left to say: a note, never a refusal.
  const [fieldSaid, setFieldSaid] = useState("");
  // What a remove that WORKED left to say (somebody withdrawn, not deleted), said at the head of the lists where Delete was pressed.
  const [removeNote, setRemoveNote] = useState("");
  // B137-b: every press of the table starts here. It clears the refusals the screen holds (the row's, the add form's,
  // the switches', a refused import) so a stale one cannot hide a true "Saved", and the badge is told whether the
  // press that just finished ended in a refusal, never "Saved" beside one.
  const refusalHeld = Boolean(rowError || addError || switchRefused || importResult?.error);
  const startTransition = (work: () => Promise<void>) => {
    setRowError("");
    setAddError("");
    setSwitchRefused("");
    setRemoveNote("");
    setImportResult((r) => (r?.error ? null : r));
    startRawTransition(work);
  };
  const tableSaveStatus = useSaveStatus(pending, refusalHeld);
  const [approvalShown, showApproval] = useOptimistic(event.registrationApproval);
  // What the import and the public form will actually insist on — the page
  // hands down `phoneRequiredFor`'s answer, so the hint can't promise something
  // the action then refuses.
  const phoneRequired = event.requirePhone;
  /**
   * A HANDICAP TYPED HERE CHANGES THIS TOURNAMENT'S COPY, AND ASKS ABOUT MEMBERS
   * (2026-10-16). It went through `updateSignup`, which pushed every edit on to
   * the member record without a word or a line in the history, and was greyed
   * out by the setup lock exactly when a committee cuts a handicap mid-event.
   * Now it is `setPlayerIndex` — the one door the round's "Change" uses too —
   * and where Members still holds the old figure, the row offers the correction
   * in one tap (the tournament director on the review panel: a typo is wrong
   * everywhere, so the offer is made, not left to be found).
   */
  // Whose Player link panel is open (J39/J40): one guest's at a time, under their row.
  const [linkFor, setLinkFor] = useState<string | null>(null);
  const [memberOffer, setMemberOffer] = useState<{ playerId: string; name: string; to: number; memberFrom: number; done?: string } | null>(null);
  /**
   * WHAT A BOX SHOWED WHEN THE TYPING IN IT BEGAN (the review of 23 Dec, item 3; ruling Q2: "'Saw' means the figure the box showed
   * when they began typing"), kept per box from its first input event to its leave. Never the row at the leave: this screen is drawn
   * again after any of its own saves, and a figure another screen saved arrives in the row while the person is still in the box. A
   * box left with no input event sends nothing (rule 1; Q3: typing is told by the input event, never by comparing). Kept by the
   * element, so a box drawn afresh (a new figure) starts afresh.
   */
  const indexShown = useRef(new WeakMap<HTMLInputElement, { figure: number; kind: "9" | "18" }>());
  /**
   * THE SAME FOR THE KIND CONTROL (18h / 9h; the second read of 23 Dec, C2): what the row showed as the choice BEGAN, kept from the
   * control's focus, or the press or key that opens its list, to the choice. Never the row at the choice: a redraw while the list is
   * open brings another screen's figure or kind into the row, and it would then be sent as seen and written over.
   */
  const kindShown = useRef(new WeakMap<HTMLSelectElement, { figure: number; kind: "9" | "18" }>());
  const emailShown = useRef(new WeakMap<HTMLInputElement, string>());
  // The figure and its kind together, whichever of the two was changed: the row shows both, so both are sent (H13), with both as
  // they were shown when the change began (`shown`).
  const commitIndex = (p: { id: string; name: string }, value: number, kind: "9" | "18", shown: { figure: number; kind: "9" | "18" }) =>
    startTransition(async () => {
      const res = await setPlayerIndex(p.id, { index: value, kind, expectedFrom: shown.figure, expectedKind: shown.kind, alsoMember: false, reason: "" });
      if (!res.ok) {
        setRowError(`${p.name}: ${res.error ?? "Couldn't save that handicap."}`, p.id);
        return;
      }
      setRowError("");
      const facts = await indexChangeFacts(p.id);
      setMemberOffer(
        kind === "18" && facts.ok && !facts.memberRefusal && facts.memberFrom != null && facts.memberFrom !== value
          ? { playerId: p.id, name: p.name, to: value, memberFrom: facts.memberFrom }
          : null,
      );
    });
  const pushToMembers = (offer: { playerId: string; name: string; to: number; memberFrom: number }) =>
    startTransition(async () => {
      const res = await setPlayerIndex(offer.playerId, {
        index: offer.to,
        kind: "18",
        expectedFrom: offer.to,
        expectedKind: "18",
        alsoMember: true,
        reason: "Correction on Entries",
      });
      if (!res.ok) {
        setRowError(`${offer.name}: ${res.error ?? "Couldn't change Members."}`, offer.playerId);
        return;
      }
      setMemberOffer({ ...offer, done: `Done. Members has ${indexFigure(offer.to)} for ${offer.name} now.` });
    });
  const commitUpdate = (playerId: string, patch: Parameters<typeof updateSignup>[1]) =>
    startTransition(async () => {
      const result = await updateSignup(playerId, patch);
      setRowError(result.ok ? "" : result.error ?? "Couldn't save that change.", playerId);
    });
  // Its own action rather than updateSignup: a tee is scoped to the club’s
  // courses and checked against them, which updateSignup has no business
  // knowing about.
  const seen = useSeenFigures();
  const teesOf = (playerId: string) => `tees-${playerId}`;
  useForgetWhenRedrawn(seen, Object.fromEntries([...confirmed, ...waitlist].map((p) => [teesOf(p.id), p.teeId ?? null])));
  // `showed`: the set the row's box showed at the press, so one another organizer chose since is never written over unseen.
  const commitTee = (playerId: string, teeId: string | null, showed: string | null) =>
    startTransition(async () => {
      const what = { sent: { [teesOf(playerId)]: { teeId } }, shown: { [teesOf(playerId)]: { teeId: showed } } };
      const result = await seen.press(what, (saw) => setPlayerTee(playerId, teeId, { saw }));
      setRowError(result.ok ? "" : result.error ?? "Couldn’t save those tees.", playerId);
    });
  /**
   * Shown only when there is a real per-player choice to make.
   *
   * Under "one" the whole field plays the round’s set, so a per-player
   * dropdown would be a control contradicting the condition the committee
   * set — and one somebody would use, believing it.
   *
   * And under "each flight plays its own tees", for the same reason: this
   * asked for anything but "one", so by division the dropdown was drawn,
   * saved, and stepped past by the scorer. `playerTeeCounts` is the scorer's
   * own answer.
   */
  const showTees = tees.length > 0 && playerTeeCounts(teePolicy);
  /** The rounds rule's refusal of a player's tees, or null: an empty sentence is never a reason to shut anything. */
  const teesShutBy = teesDoor || null;
  /**
   * WHERE A CONTROL SHUT BY THE FIELD'S LOCK POINTS FOR ITS REASON (console sweep,
   * J51): the banner's own words, by `aria-describedby`. The reason is said once,
   * at the top, and a sentence in every row of a table this dense would be noise;
   * so the link is markup. Undefined when no banner is drawn, so nothing points at nothing.
   */
  const lockSaid = scopeLockBannerDrawn(fieldLocks, correction, underWay) ? SCOPE_LOCK_REASON_ID : undefined;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  const unlimited = event.capacity <= 0;
  // And the other side of that clamp — see `overCapacity`.
  const over = overCapacity(event.capacity, confirmed.length);
  // Was computed from capacity alone, so a tournament whose deadline passed a
  // week ago still read "Open · unlimited" — the screen stating something
  // false about the organizer's own event.
  const entries = entriesOpen({
    registrationOpen: event.registrationOpen,
    eventStatus: event.status,
    deadline: event.regDeadline,
    opens: event.regOpens,
    capacity: event.capacity,
    confirmedCount: confirmed.length,
    override: event.registrationOverride,
    now: dayAsDate(event.today),
    locale: event.locale,
  });
  const reg = entries.status;
  // Both halves of the same rule, reported together — see contactGaps for why
  // the phone line is conditional, and why it says outright that the existing
  // entries are not a mistake.
  // `needsEmail` is `entryNeedsEmail`, which this component already had and did
  // not pass on — so the email line asserted "access is email-based" about a
  // tournament signing players in by Round Code, where it is false. The field
  // input one screen down already says the opposite: "optional — they sign in
  // with the Round Code".
  // A guest has no email and no mobile by the ruling, so neither is a gap (2026-11-07).
  const gaps = contactGaps([...confirmed, ...waitlist].filter((p) => !isGuest(p)), phoneRequired, needsEmail);

  const toggleSelect = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleSelectAll = (rows: Signup[]) =>
    setSelected((prev) => {
      const allSelected = rows.every((r) => prev.has(r.id));
      const next = new Set(prev);
      for (const r of rows) {
        if (allSelected) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });
  /**
   * Delete the selected rows OF THIS TABLE.
   *
   * One `selected` Set is shared by the confirmed, waitlist and pending tables
   * — which is fine, ids are unique — but this used to delete every id in it
   * while the button counted only the rows in front of you. Tick three
   * confirmed and two waitlisted, press "Delete 2 selected", and all five went,
   * with no confirmation and no undo. The rows are the ones the label counted.
   */
  const deleteSelected = (rows: Signup[]) => {
    const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
    if (ids.length === 0) return;
    const names = ids.map((id) => rows.find((r) => r.id === id)?.name ?? "").filter(Boolean);
    /**
     * WHO MOVES IN, SAID FIRST (Golf, 22 Dec 2026, Q1): the waiting list moves once, after the removals, and the server
     * does it; the question says so before the press. Places freed are the confirmed entries removed, against the limit.
     */
    const freeing = confirmed.filter((r) => ids.includes(r.id)).length;
    const room = event.capacity <= 0 ? freeing : Math.max(0, Math.min(freeing, event.capacity - (confirmed.length - freeing)));
    const moving = Math.min(room, waitlist.filter((r) => !ids.includes(r.id)).length);
    const whoMoves =
      moving === 0
        ? ""
        : moving === 1
          ? "1 place will be free, so the first on the waiting list moves in and is emailed."
          : `${moving} places will be free, so the first ${moving} on the waiting list move in and are emailed.`;
    // Deleting a signup can end someone's tournament. It is worth a sentence.
    if (!window.confirm(`Remove ${names.length === 1 ? names[0] : `${names.length} players`}${whoMoves ? `? ${whoMoves}` : " from this tournament?"}\n\nAnyone who has already played is withdrawn instead, so their results stay.`)) {
      return;
    }
    startTransition(async () => {
      const res = await removeSignups(ids);
      if (res.error) {
        setRowError(res.error);
        return;
      }
      // It WORKED, so the note is not a refusal: said as a note, and the badge says Saved.
      setRowError("");
      const removed = res.deleted + res.withdrawn;
      setRemoveNote(
        [
          removed ? `${removed} removed.` : "",
          res.movedIn?.length ? `Moved in from the waiting list: ${res.movedIn.join(", ")}.` : "",
          res.withdrawn
            ? `${res.withdrawn} ${res.withdrawn === 1 ? "player has" : "players have"} played, so ${res.withdrawn === 1 ? "that entry was" : "those entries were"} withdrawn rather than deleted — their results are kept.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    });
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  };

  /**
   * WHAT A FIELD CHANGE LEFT TO DO, said where the field is (day-of field
   * changes, PR A): "Pat moved in from the waiting list. Pat has no tee time
   * yet", "Sam is in no flight". A refusal is said the same way, in the rule's words.
   */
  const withdraw = (p: Signup) =>
    startTransition(async () => {
      const res = await removeSignup(p.id);
      if (!res.ok) {
        // Under the row in the field or the waiting list; at the head for an entry awaiting approval.
        const inATable = confirmed.some((r) => r.id === p.id) || waitlist.some((r) => r.id === p.id);
        setRowError(`${p.name}: ${res.error}`, inATable ? p.id : "");
        return;
      }
      setRowError("");
      setFieldSaid(res.said);
    });
  /**
   * PLACE FOR THE REMAINING ROUNDS (B152-b). While a round is finished and another is left, "Choose a flight" is not the
   * press (`doors["place-in-flight"]` says why) and this is: the flight is chosen, then the Committee's act is confirmed in
   * the sentence the Golf Pro ruled, and only then written. Nothing is written by choosing.
   */
  const [remainingPick, setRemainingPick] = useState<{ playerId: string; groupId: string } | null>(null);
  const place = (p: Signup, groupId: string, remaining = false) =>
    startTransition(async () => {
      const res = await placeInFlight(p.id, groupId, remaining ? true : undefined);
      setRowError(res.ok ? "" : `${p.name}: ${res.error ?? "That did not save."}`, p.id);
      // A placement says where they go next (B152): placing in a flight is not a tee time.
      if (res.ok) {
        setFieldSaid(res.said ?? "");
        setRemainingPick(null);
      }
    });

  /**
   * THE ADD FORM'S FLIGHT (panel Q3, PR 7a): offered in stroke play and
   * Stableford, required in a launched round robin. With one chosen the press
   * is a late entry WITH a flight, and the door it asks is that one.
   */
  const [addFlightId, setAddFlightId] = useState("");
  const addRefusal = addFlight && addFlightId ? doors["add-to-flight"] : doors.add;
  const submitAdd = (reserve = false) => {
    /**
     * THE THIRD PLACE THIS RULE WAS WRITTEN, and the one that made relaxing
     * the other two look like it had not worked.
     *
     * The server was taught to ask the tournament, the label was taught, the
     * Add button was taught — and this early return still refused the entry
     * before the action was ever called. Walked on 2026-09-11 on a charity day
     * with Round Codes: the field read "Email · optional", the button was
     * enabled, and clicking it produced "Email is required".
     *
     * A client-side copy of a server rule is the shape that guarantees this:
     * it cannot be caught by a test of the action, and it fails in the one
     * direction nobody checks, by refusing rather than admitting.
     *
     * And since 2026-11-07 there is no email rule to copy: a member may be
     * added without one and a guest needs none (the action turns Round Codes
     * on where they are needed).
     */
    if (!name.trim()) {
      setAddError("Enter a player name.");
      return;
    }
    // The same reading as the public form and both importers: "+2.4" is a plus
    // handicap, 2.4 better than scratch, and parseFloat gets that backwards.
    const h = parseHandicapInput(handicap);
    if (!h.ok) {
      // In the organizer's words: `h.error` is written to a player about their own handicap.
      setAddError(STAFF_HANDICAP_REFUSAL[h.why]);
      return;
    }
    setAddError("");
    startTransition(async () => {
      const result = await addSignup({
        name,
        // An empty box goes as empty. `parseHandicapInput` reads it as "no
        // handicap" and hands back 0 for the arithmetic; sending that 0 on
        // made every blank a scratch golfer entered by hand.
        handicap: h.source === "none" ? Number.NaN : h.value,
        standing,
        // A guest is asked for neither (ruled 2026-11-07); the boxes are hidden, and nothing typed before the switch goes.
        email: addingGuest ? "" : email,
        phone: addingGuest ? "" : phone,
        ghin,
        handicapBodyId: visitorBody,
        homeClub,
        handicapSource: hSource,
        handicapType: newHandicapType,
        // A reserve waits on the waiting list; a late entry with a flight goes straight into it.
        flightId: !reserve && addFlight && addFlightId ? addFlightId : undefined,
        reserve: reserve || undefined,
      });
      if (!result.ok) {
        setAddError(result.error ?? "Couldn't add that signup.");
        return;
      }
      setFieldSaid(result.said ?? "");
      setAddFlightId("");
      setName("");
      setHandicap("");
      setEmail("");
      setPhone("");
      setGhin("");
      setVisitorBody("");
      setVisitorOpen(false);
      setHomeClub("");
    });
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // The file checked before this one goes first: left on the screen beside a refusal of the new one, its Import put the wrong list in.
    setPreview(null);
    setChoices({});
    setImportResult(null);
    // Checked before the upload, not after. Over the platform's body limit the
    // request is rejected before any of our code runs — no error, no result,
    // the screen just does nothing — so the only place this can be caught and
    // explained is here. And so are its letters: the server is sent text
    // (`file-text.ts`).
    const read = await readListFile(file);
    if ("refusal" in read) {
      setImportResult({ imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: read.refusal });
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    /**
     * CHECK THE LIST FIRST (no-email player identity, PR 1). The file is read
     * by the server and shown row by row — member or guest, and why a row is
     * worth a look — before anything is entered. Import is a second press, and
     * the server reads the file again rather than trusting this.
     */
    startTransition(async () => {
      try {
        const res = await previewCsvSignups(read.text);
        if (!res.ok) {
          setImportResult({ imported: 0, skippedDuplicates: 0, skippedInvalid: 0, error: res.error });
          return;
        }
        setChoices({});
        const seen = withTheGuess(res, read.guessed);
        setPreview({ ...seen, csv: read.text, guessed: read.guessed });
      } catch {
        setImportResult({
          imported: 0,
          skippedDuplicates: 0,
          skippedInvalid: 0,
          error: "That file didn't go through. Check your connection and try again — nothing was added.",
        });
      }
    });
    if (fileRef.current) fileRef.current.value = "";
  };

  /** The preview's rows with the organizer's switches applied — what Import will do. */
  const previewRows = (preview?.rows ?? []).map((r) => (choices[r.row] ? { ...r, standing: choices[r.row], check: null } : r));
  const importing = previewRows.filter((r) => !r.skip);
  const besideOne = besideOneSay(importing.flatMap((r) => (r.besideOne && (r.standing !== "guest" || !turnsOnHisEmail(r.besideOne)) ? [r.besideOne] : [])), "check", !!underWay);
  /** A Tees column on Check the list only where a row has something to say about its tees (E2). */
  const previewTees = previewRows.some((r) => r.tee || r.teeCheck);
  const confirmImport = () => {
    if (!preview) return;
    const { csv, guessed } = preview;
    startTransition(async () => {
      try {
        setImportResult(withTheGuess(await importCsvSignups(csv, choices), guessed));
        setPreview(null);
        setChoices({});
      } catch (e) {
        // No answer came back: a dropped connection, a timeout. The players
        // may all be in the field, so it never says "nothing was added" (the
        // check above writes nothing, and does). Sending the list again is
        // safe: anybody already entered is skipped.
        setImportResult({
          imported: 0,
          skippedDuplicates: 0,
          skippedInvalid: 0,
          error: pressFailure(e, ENTRIES_NOT_HEARD),
        });
      }
    });
  };
  /** The template: the header a club fills in (`CSV_TEMPLATE_HEADER`), made in the browser. */
  const downloadTemplate = () => {
    const blob = new Blob([csvDocument([CSV_TEMPLATE_HEADER.split(",")], true)], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "entry-list-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  /**
   * The site's address, read AFTER hydration. It was
   * `typeof window !== "undefined" ? window.location.origin : ""` during
   * render, so the server drew the sign-up box with "/register/…" and the
   * browser hydrated it with "https://…/register/…" — a hydration mismatch on
   * every visit to this screen, found sweeping client components for render-
   * time browser reads (2026-10-06). `useSyncExternalStore` renders the
   * server's answer first and the browser's straight after, which is the one
   * way to read `window` in render that both sides agree on.
   */
  const registrationLink = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );
  // The public self-service sign-up link. Empty until registration has been
  // opened at least once (the token is minted then).
  const registerUrl = event.registrationToken ? `${registrationLink}/register/${event.registrationToken}` : "";
  const approveMode = approvalShown === "approve";
  // Sign the invitation with the club's name so the recipient recognises who
  // it's from — a bare link from an unknown app reads like spam.
  const signature = event.organizationName ? `\n— ${event.organizationName}` : "";
  /**
   * The invitation, and the link that actually signs somebody up.
   *
   * This interpolated `registrationLink` — the bare origin — so every
   * invitation ever sent from this screen, by WhatsApp, SMS, the native share
   * sheet or Copy message, carried a URL with no token. It landed the
   * recipient on the home page of an app they have no account for, which is
   * the end of the road for the one feature that exists so they never need
   * one. `registerUrl` is the same string plus `/register/<token>`; the token
   * IS the invitation.
   *
   * No token, no link. An invitation with a dead link is worse than one that
   * says nothing, because the sender believes it worked — hence the guard
   * below, which stops the message going out at all until registration has
   * been opened once and a token exists.
   */
  /**
   * What to offer when there is nothing saved, and what to SEND then too.
   *
   * The buttons below share `fullMessage`, so a blank box would put the club's
   * signature and a bare link in front of a member with no sentence at all.
   * The suggestion stands in for both, which is what makes the placeholder an
   * offer rather than grey text nobody acts on.
   */
  const suggestion = suggestedInvite({ name: event.name, dates: event.dates, course: event.course });
  const body = invite.trim() || suggestion;
  const fullMessage = `${body}${signature}${registerUrl ? `\n\nSign up: ${registerUrl}` : ""}`;

  const sendWhatsApp = () => window.open(`https://wa.me/?text=${encodeURIComponent(fullMessage)}`, "_blank", "noopener");
  const sendSms = () => {
    window.location.href = `sms:?&body=${encodeURIComponent(fullMessage)}`;
  };
  const copy = async (text: string, tag: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tag);
      setTimeout(() => setCopied(""), 1600);
    } catch {
      setCopied("");
    }
  };
  const shareNative = async () => {
    const nav = navigator as Navigator & { share?: (d: { text: string; title?: string }) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title: event.name, text: fullMessage });
      } catch {
        /* cancelled */
      }
    } else {
      copy(fullMessage, "share");
    }
  };

  const table = (rows: Signup[], title: string, showFlight: boolean) => {
    const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
    const anySelected = rows.some((r) => selected.has(r.id));
    return (
      <div className="card elev-sm">
        <div className="card-head">
          <span className="card-title" style={{ fontSize: 15 }}>{title} ({rows.length})</span>
          {/* A handicap or an email saves when its box is left — said here, as
              self-saving controls do. Failures already say so (`rowError`). */}
          {showFlight && <SaveState status={tableSaveStatus} />}
          {anySelected && (
            <button type="button" className="btn btn-secondary" style={{ fontSize: 13, padding: "4px 10px" }} disabled={pending || !!doors.bulk} onClick={() => deleteSelected(rows)}>
              <Icon name="trash" /> Delete {rows.filter((r) => selected.has(r.id)).length} selected
            </button>
          )}
          {/* Why it is dead, beside it: after launch players leave one at a time. */}
          {anySelected && doors.bulk && (
            <span className="text-muted" style={{ fontSize: 13, flexBasis: "100%" }}>{doors.bulk}</span>
          )}
          {/* Why the Tees column is shut, above it, before anybody presses (J12, PR 7b): the rounds
              rule's sentence, the one `setPlayerTee` would refuse with. Not under the field's lock,
              which its banner already says. */}
          {showTees && teesShutBy !== null && !locked && rows.length > 0 && (
            <span id={teesDoorId(title)} data-testid="player-tees-door" className="text-muted" style={{ fontSize: 13, flexBasis: "100%" }}>
              <Icon name="lock-simple" /> {teesShutBy}
            </span>
          )}
        </div>
        <div className="table-scroll">
          <table className="table people-entries" style={{ fontSize: 13 }}>
            <thead>
              <tr>
                <th style={{ width: 26 }}>
                  {/* Not drawn over an empty list: a greyed box with nobody to select said nothing (console sweep, J51). */}
                  {rows.length > 0 && (
                    <input type="checkbox" aria-label={`Select everyone in ${title}`} checked={allSelected} onChange={() => toggleSelectAll(rows)} />
                  )}
                </th>
                <th style={{ width: 32 }}>#</th>
                <th>Player</th>
                {showTees && <th>Tees</th>}
                <th style={{ width: 96, textAlign: "right" }}>Hcp</th>
                {showFlight && <th>Flight</th>}
                <th style={{ width: 44 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => (
                <Fragment key={p.id}>
                <tr>
                  <td><input type="checkbox" aria-label={`Select ${p.name}`} checked={selected.has(p.id)} onChange={() => toggleSelect(p.id)} /></td>
                  <td className="text-muted">{i + 1}</td>
                  <td className="people-name" style={{ fontWeight: 500 }}>
                    {p.name}
                    <StandingTags p={p} />
                    <PromotedBadge promotedAt={p.promotedAt} />
                    {/* SHOWN WHERE IT WAS TYPED. "Home club" on the Add form was stored and then
                        drawn nowhere on this screen, so the organizer who typed it could not see
                        it had been kept (the text-box crawl, 2026-10-21). */}
                    {p.homeClub ? (
                      <div className="text-muted" style={{ fontSize: 13, fontWeight: 400 }}>{p.homeClub}</div>
                    ) : null}
                    {/* THE ADDRESS AND THE PHONE UNDER THE NAME, as Members has them (27 Dec 2026): in columns of their own they
                        made the table 973px, and beside the Add box a 1280 window leaves it 582. Muted by its style, as the tick below is. */}
                    <div className="people-reach">
                      {/* A GUEST HAS NO EMAIL HERE (2026-11-07): one would make a sign-in
                          account and hand the entry to whoever holds the address. */}
                      {isGuest(p) ? (
                        /* A GUEST'S WAY IN IS THEIR PLAYER LINK (J39/J40): no email, no app.
                           The panel opens under the row; the code is fetched only by a press. */
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ fontSize: 13, padding: "3px 8px", whiteSpace: "nowrap" }}
                          aria-expanded={linkFor === p.id}
                          aria-label={`${PLAYER_LINK_WORDS.panelButton} for ${p.name}`}
                          onClick={() => setLinkFor((v) => (v === p.id ? null : p.id))}
                        >
                          <Icon name="link" /> {PLAYER_LINK_WORDS.panelButton}
                        </button>
                      ) : (
                      <input
                        className="input"
                        type="email"
                        maxLength={EMAIL_MAX}
                        defaultValue={p.email ?? ""}
                        disabled={pending || !!doors.edit}
                        aria-describedby={doors.edit ? lockSaid : undefined}
                        placeholder="Add email"
                        style={{
                          padding: "3px 6px",
                          fontSize: 13,
                        }}
                        // The consequence in the accessible NAME rather than a
                        // `title`, which never appears on a touch device. A
                        // member may play without an email (2026-11-07), so it
                        // is a fact ("No email yet"), not an alarm.
                        aria-label={p.email ? `Email for ${p.name}` : `Email for ${p.name} — ${NO_EMAIL_YET}`}
                        onKeyDown={leaveOnEnter}
                        onInput={(e) => {
                          if (!emailShown.current.has(e.currentTarget)) emailShown.current.set(e.currentTarget, e.currentTarget.defaultValue);
                        }}
                        onBlur={(e) => {
                          const shown = emailShown.current.get(e.target);
                          emailShown.current.delete(e.target);
                          // Not typed in: nothing travels. Typed: with the address the box showed when the typing began, so one another screen
                          // saved meanwhile is refused naming it, never stored over unseen (D19-UNTOUCHED-BOX, rule 2 for an entry's email).
                          if (shown === undefined) return;
                          commitUpdate(p.id, { email: e.target.value.trim(), saw: { email: shown } });
                        }}
                      />
                      )}
                      {p.phone && <span>{p.phone}</span>}
                    </div>
                    {/* ON THE ENTRY, NOT THE REPORT (2026-10-24): signed out — the public
                        board, the public report, a share card — this player is "Player
                        (name withheld)"; the field and the staff see the name. Not behind
                        the setup lock: it is asked after the day as often as before. */}
                    {/* Muted by its style, not the `text-muted` class: that class under a
                        name is the home club's line, and a player with no home club has none. */}
                    <label style={{ display: "flex", alignItems: "center", gap: 6, minHeight: 44, fontSize: 13, fontWeight: 400, color: "var(--color-text-muted)" }}>
                      <input
                        type="checkbox"
                        checked={!!p.publicNameWithheld}
                        disabled={pending}
                        onChange={(e) => {
                          const on = e.target.checked;
                          startTransition(async () => {
                            const r = await setNameWithheld(p.id, on);
                            setRowError(r.ok ? "" : `${p.name}: ${r.error ?? "That did not save."}`);
                          });
                        }}
                      />
                      Don&rsquo;t show name on public pages
                    </label>
                  </td>
                  {showTees && (
                    <td>
                      {/* Blank means the round's own set, which is a real
                          answer and the one most of the field will have. The
                          label says what that resolves to rather than showing
                          an empty box that reads as "nothing". */}
                      <select
                        className="input"
                        aria-label={`Tees for ${p.name}`}
                        value={p.teeId ?? ""}
                        disabled={pending || locked || teesShutBy !== null}
                        aria-describedby={locked ? lockSaid : teesShutBy !== null ? teesDoorId(title) : undefined}
                        // A FIXED width, not 100%. This table scrolls
                        // sideways, and a percentage let the column collapse
                        // to about thirty pixels: the control rendered as
                        // “Bl…” and “Re”, which is a tee nobody can read and a
                        // choice nobody can make.
                        style={{ width: 88 }}
                        onChange={(e) => commitTee(p.id, e.target.value || null, p.teeId ?? null)}
                      >
                        {/* WHAT THIS PLAYER PLAYS IF LEFT ALONE, and whose decision
                            that is: their flight's set, the course's ladies' set, or
                            the tournament's. One label for the whole field said
                            "White (round's)" beside a woman the board had on the
                            reds. */}
                        <option value="">{p.inheritedTee || defaultTeeName || "Tournament's tees"}</option>
                        {tees.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  <td style={{ textAlign: "right" }}>
                    <div style={{ display: "flex", gap: 3, justifyContent: "flex-end", alignItems: "center" }}>
                      <input
                        className="input"
                        // A HANDICAP, AS A GOLFER WRITES ONE (2026-10-13). This was a number box,
                        // opened on the stored figure and read back with parseFloat: a plus
                        // handicap stood here as "-2.4", and typing "+2.4" over it — which a
                        // number box refuses to hold — saved nothing, or with the plus dropped,
                        // 2.4 the wrong way. Text, shown and read like every other handicap.
                        type="text"
                        inputMode="text"
                        aria-label={`Handicap for ${p.name}`}
                        // Keyed on what is stored: the box is the browser's own between saves,
                        // so without this it goes on showing a figure the server has replaced.
                        // And on its kind: a refusal that names a nine-hole 12.4 over the 12.4 shown draws the box afresh too (Golf, "Two more", 2).
                        key={`${p.id}:${p.handicap}:${p.handicapType === "9" ? "9" : "18"}`}
                        defaultValue={indexFigure(p.handicap)}
                        // Not behind the setup lock: a committee changes a handicap mid-event,
                        // and a round with a card keeps what it was scored off. Shut only where the action
                        // refuses it, by the same door: a completed tournament's field is as it finished.
                        disabled={pending || !!doors.index}
                        aria-describedby={doors.index ? lockSaid : undefined}
                        style={{ width: 52, padding: "3px 4px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}
                        onKeyDown={leaveOnEnter}
                        onInput={(e) => {
                          if (!indexShown.current.has(e.currentTarget)) indexShown.current.set(e.currentTarget, { figure: p.handicap, kind: p.handicapType === "9" ? "9" : "18" });
                        }}
                        onBlur={(e) => {
                          const shown = indexShown.current.get(e.target);
                          indexShown.current.delete(e.target);
                          const typed = parseHandicapInput(e.target.value);
                          // Emptied: nothing is saved (it never was), and the box says again what is stored.
                          if (typed.ok && typed.source === "none") {
                            e.target.value = indexFigure(p.handicap);
                            if (handicapRefused?.at === p.id) setHandicapRefused(null);
                            return;
                          }
                          if (!typed.ok) {
                            const said = `${p.name}: ${STAFF_HANDICAP_REFUSAL[typed.why]}`;
                            saidAfterPress(() => setHandicapRefused({ at: p.id, text: said }));
                            return;
                          }
                          if (handicapRefused?.at === p.id) setHandicapRefused(null);
                          if (shown) commitIndex(p, typed.value, p.handicapType === "9" ? "9" : "18", shown);
                          else setRowError("");
                        }}
                      />
                      <select
                        className="input"
                        value={p.handicapType === "9" ? "9" : "18"}
                        // Open as long as the figure beside it is: behind the setup lock, an entry left on
                        // "9h" took a new 18-hole index and doubled it, with no way here to say so. With no figure it
                        // is a detail of the entry (`updateSignup`), so it is shut where that door is, and says why.
                        disabled={pending || !!(hasIndex(p) ? doors.index : doors.edit)}
                        aria-describedby={(hasIndex(p) ? doors.index : doors.edit) ? lockSaid : undefined}
                        style={{ width: 48, paddingLeft: 3 }}
                        onFocus={(e) => kindShown.current.set(e.currentTarget, { figure: p.handicap, kind: p.handicapType === "9" ? "9" : "18" })}
                        onPointerDown={(e) => kindShown.current.set(e.currentTarget, { figure: p.handicap, kind: p.handicapType === "9" ? "9" : "18" })}
                        onKeyDown={(e) => kindShown.current.set(e.currentTarget, { figure: p.handicap, kind: p.handicapType === "9" ? "9" : "18" })}
                        onChange={(e) => {
                          const kind = e.target.value === "9" ? "9" : "18";
                          // Nobody has given a figure: the choice is kept with no figure claimed, never as scratch.
                          if (!hasIndex(p)) commitUpdate(p.id, { handicapType: kind });
                          else {
                            // A choice no hand began (a script's, with no focus first): what the control drew is what was seen.
                            if (!kindShown.current.has(e.currentTarget)) kindShown.current.set(e.currentTarget, { figure: p.handicap, kind: p.handicapType === "9" ? "9" : "18" });
                            const seen = kindShown.current.get(e.currentTarget);
                            kindShown.current.delete(e.currentTarget);
                            if (seen) commitIndex(p, p.handicap, kind, seen);
                          }
                        }}
                        // The one static tooltip on this screen that was
                        // load-bearing. This select has no visible label at
                        // all — "18h"/"9h" beside a handicap number does not
                        // say itself — so its meaning existed only for
                        // somebody with a mouse to hover. As an accessible
                        // name it is announced instead. Same treatment as the
                        // email column two cells along, and for the same
                        // reason: a sentence per row in a table this dense
                        // would be noise.
                        aria-label={`Handicap index for ${p.name} — 9-hole or 18-hole`}
                      >
                        <option value="18">18h</option>
                        <option value="9">9h</option>
                      </select>
                    </div>
                  </td>
                  {showFlight && (
                    <td>
                      {/* A LATE ENTRANT IN NO FLIGHT is offered one here (day-of field
                          changes, PR A) — offered, not forced. Only an unplaced
                          player: moving a placed one is the Flights board's act. */}
                      {!p.flight && !placeUnplacedHere && cupTeamsHref ? (
                        <span className="text-muted" style={{ fontSize: 13 }}>
                          No team yet. <a href={cupTeamsHref}>Put them on one on Cup teams</a>
                        </span>
                      ) : !p.flight && flights.length > 0 && !doors["place-in-flight"] ? (
                        <select
                          className="input"
                          aria-label={`Flight for ${p.name}`}
                          value=""
                          disabled={pending}
                          style={{ width: 116 }}
                          onChange={(e) => e.target.value && place(p, e.target.value)}
                        >
                          <option value="">Choose a flight</option>
                          {flights.map((f) => (
                            <option key={f.id} value={f.id}>
                              {flightOptionLabel(f.label, f.tee)}
                            </option>
                          ))}
                        </select>
                      ) : !p.flight && flights.length > 0 && remainingMissed && !doors["place-remaining"] ? (
                        // A round is finished (B152-b): the flight, then the confirm that says what it means for them.
                        <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
                          <select
                            className="input"
                            aria-label={`Flight for ${p.name}`}
                            value={remainingPick?.playerId === p.id ? remainingPick.groupId : ""}
                            disabled={pending}
                            style={{ width: 116 }}
                            onChange={(e) => setRemainingPick(e.target.value ? { playerId: p.id, groupId: e.target.value } : null)}
                          >
                            <option value="">Choose a flight</option>
                            {flights.map((f) => (
                              <option key={f.id} value={f.id}>
                                {flightOptionLabel(f.label, f.tee)}
                              </option>
                            ))}
                          </select>
                          {remainingPick?.playerId === p.id && (
                            <div role="group" aria-label={`Place ${p.name} for the remaining rounds`} style={{ fontSize: 13, maxWidth: 260 }}>
                              <p style={{ margin: "0 0 6px" }}>{remainingRoundsConfirm(p.name, remainingMissed, missedBy?.[p.id] ?? remainingMissed, staysRanked)}</p>
                              <button type="button" className="btn btn-primary touch-target" style={{ fontSize: 13 }} disabled={pending} onClick={() => place(p, remainingPick.groupId, true)}>
                                Place for the remaining rounds
                              </button>{" "}
                              <button type="button" className="btn touch-target" style={{ fontSize: 13 }} disabled={pending} onClick={() => setRemainingPick(null)}>
                                Keep
                              </button>
                            </div>
                          )}
                        </div>
                      ) : !p.flight && flights.length > 0 ? (
                        // Never a bare dash where the rule says why (B152): the door's own sentence, an ⓘ away.
                        <span>
                          — <MoreInfo short="Why not?">{doors["place-in-flight"]}</MoreInfo>
                        </span>
                      ) : (
                        p.flight || "—"
                      )}
                    </td>
                  )}
                  <td style={{ textAlign: "right" }}>
                    {/* An unlabelled × at the end of a row of EDITABLE fields:
                        a thumb aiming at the phone cell lands on it. The bulk
                        Remove above already asks in a dialog, because it has a
                        sentence to say about withdrawals; this per-row one had
                        nothing at all.

                        UNDER WAY IT IS "WITHDRAW" (day-of field changes, PR A):
                        open to an Assistant too, never a delete, and undone by
                        Put back under Withdrawn. The note says so before the tap. */}
                    <ConfirmButton
                      icon="x"
                      title={underWay ? `Withdraw ${p.name}` : `Remove ${p.name} from the field`}
                      confirmLabel={underWay ? "Withdraw" : "Remove"}
                      note={
                        underWay
                          ? withdrawConfirmation(p.name)
                          : undefined
                      }
                      disabled={pending || !!doors.withdraw}
                      onConfirm={() => withdraw(p)}
                    />
                  </td>
                </tr>
                {((rowSaid.at === p.id && rowSaid.text) || handicapRefused?.at === p.id) && (
                  <tr>
                    <td colSpan={20} style={{ paddingTop: 0 }}>
                      {handicapRefused?.at === p.id && (
                        <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
                          <Icon name="warning-circle" /> {handicapRefused.text}
                        </p>
                      )}
                      {/* A figure or an address changed on another screen is information, never an alert (D19-UNTOUCHED-BOX, rule 6). */}
                      {rowSaid.at === p.id && rowSaid.text && saysChangedElsewhere(rowSaid.text) ? (
                        <SeenLine words={rowSaid.text} />
                      ) : rowSaid.at === p.id && rowSaid.text ? (
                        <p className="form-error" role="alert" style={{ margin: 0 }} ref={bringIntoView}>
                          <Icon name="warning-circle" /> {rowSaid.text}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                )}
                {linkFor === p.id && isGuest(p) && (
                  <tr>
                    <td colSpan={20} style={{ paddingTop: 0 }}>
                      <PlayerLinkPanel playerId={p.id} name={p.name} eventName={event.name} />
                    </td>
                  </tr>
                )}
                {memberOffer?.playerId === p.id && (
                  <tr>
                    <td colSpan={20} style={{ paddingTop: 0 }}>
                      {memberOffer.done ? (
                        <p role="status" className="text-muted" style={{ fontSize: 13, margin: 0 }}>{memberOffer.done}</p>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
                          <span>
                            Members still has <b>{indexFigure(memberOffer.memberFrom)}</b> for {memberOffer.name}, which every
                            tournament they enter copies.
                          </span>
                          <button type="button" className="btn btn-secondary" style={{ minHeight: 44, fontSize: 13 }} disabled={pending} onClick={() => pushToMembers(memberOffer)}>
                            Make it {indexFigure(memberOffer.to)} on Members
                          </button>
                          <button type="button" className="btn btn-secondary" style={{ minHeight: 44, fontSize: 13 }} onClick={() => setMemberOffer(null)}>
                            Leave it
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={5 + (showTees ? 1 : 0) + (showFlight ? 1 : 0)} className="text-muted" style={{ padding: "10px 6px" }}>None yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <>
      {/* The title alone, as on Rounds & formats (2026-10-16): "Set up" is the strip
          and the sidebar; the subtitle described the lists below. One line only for
          a society taking entries before it has chosen a format (Ajay: "hard to set
          up a round or format unless they know how many signed up"). */}
      <div style={{ marginBottom: 20 }}>
        <h1 className="page-title">Entries</h1>
        {noFormatYet && (
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 14 }}>
            No format yet — players see &ldquo;Format to be confirmed&rdquo;. Choose it on{" "}
            <Link href="/stages" style={{ color: "var(--color-accent-200)" }}>Rounds &amp; formats</Link> when you know the numbers.
          </p>
        )}
      </div>

      {/* UNDER WAY, THIS SCREEN SAYS WHAT IS STILL OPEN (day-of field changes,
          PR A) in place of "Setup locked" — the banner's words come from the one
          field rule, so it never promises an add the server refuses. */}
      <ScopeLockBanner locks={fieldLocks} correction={correction} isAdmin={isAdmin} open={underWay} />
      {fieldSaid && (
        <p role="status" className="card elev-sm" style={{ margin: "0 0 16px", fontSize: 14 }}>
          <Icon name="info" /> {fieldSaid}
        </p>
      )}
      {/* THE UNPLACED FLAG (J04, PR 7a): who is in the field but in no flight,
          by name, for as long as it is true — "Choose a flight" beside each
          name below is the way to put them in one. */}
      {unplacedFlag && (
        <p className="card elev-sm" style={{ margin: "0 0 16px", fontSize: 14 }} data-testid="unplaced-flag">
          <Icon name="warning" /> {unplacedFlag}
        </p>
      )}

      {gaps.lines.length > 0 && (
        <div
          className="card elev-sm"
          style={{
            marginBottom: 16,
            flexDirection: "row",
            alignItems: gaps.lines.length > 1 ? "flex-start" : "center",
            gap: 10,
            borderColor: "var(--color-accent)",
          }}
        >
          <Icon
            name="warning-circle"
            style={{ color: "var(--color-accent-200)", fontSize: 18, marginTop: gaps.lines.length > 1 ? 1 : 0 }}
          />
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            {/* Each line's first sentence, the rest an ⓘ away (2026-10-05) —
                the count is what an organizer acts on; why the entries are
                not a mistake is there when asked. */}
            {gaps.lines.map((line) => {
              const cut = line.indexOf(". ");
              return cut < 0 ? (
                <span key={line} style={{ fontSize: 14 }}>
                  {line}
                </span>
              ) : (
                <MoreInfo key={line} short={line.slice(0, cut + 1)}>
                  {line}
                </MoreInfo>
              );
            })}
          </div>
        </div>
      )}

      <div className="stat-grid" style={{ marginBottom: 16 }}>
        <div className="card elev-sm" style={{ gap: 2 }}>
          <span className="card-kicker">Confirmed</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{confirmed.length}</div>
          <div className="text-muted" style={{ fontSize: 13 }}>
            {unlimited ? "unlimited field" : `of ${event.capacity} capacity`}
            {/* Said out loud, because nothing else on the screen can say it:
                `spotsLeft` is clamped at zero, so "spots remaining: 0" reads
                the same whether the field is exactly full or three over — and
                the organizer drawing a tee sheet for thirty-two has
                thirty-three people arriving. See `overCapacity`. */}
            {over > 0 && (
              <>
                {" · "}
                <span style={{ color: "var(--color-danger)" }}>{over} over</span>
              </>
            )}
          </div>
        </div>
        <div className="card elev-sm" style={{ gap: 2 }}>
          <span className="card-kicker">Waitlisted</span>
          <div style={{ fontFamily: "var(--font-heading)", fontSize: 24 }}>{waitlist.length}</div>
          <div className="text-muted" style={{ fontSize: 13 }}>bumped in if a spot opens</div>
        </div>
      </div>

      {/* ARE ENTRIES OPEN, UNTIL WHEN, HOW MANY, WITH APPROVAL OR NOT — one card,
          one state line, one button (the entries cleanup, 2026-11-05). */}
      <EntryTermsCard
        entries={entries}
        regOpens={event.regOpens}
        regDeadline={event.regDeadline}
        capacity={event.storedCapacity ?? event.capacity}
        planLimit={event.planLimit ?? null}
        approveMode={approveMode}
        showApproval={showApproval}
        locked={locked}
        canAdd={!doors.add}
        isAdmin={isAdmin}
        locale={event.locale}
      />

      {/* THE TWO SELF-SERVICE PANELS, BEHIND ONE DISCLOSURE.
          ─────────────────────────────────────────────────
          There are two ways somebody gets into a field: you enter them, or
          they enter themselves. This screen had both, and put the second
          first — the sign-up link and the invite panel came to about 700px
          of screen ahead of the roster picker and the add form, so a club
          secretary whose next act was "tick forty members" scrolled past two
          panels about a link they were never going to send.

          Neither is the wrong feature. A society taking public entries wants
          exactly this, which is why the disclosure OPENS ITSELF when the link
          is actually published: somebody using it never has to find it, and
          somebody who is not never has to scroll past it. Derived from a real
          signal rather than a guess about who is looking.

          Kept in place rather than moved below the field controls. Moving it
          would put the sign-up link after the table of people who signed up
          through it, and this section is still the first answer to "how do
          people get in". */}
      <button
        type="button"
        onClick={() => setSelfServeOpen((v) => !v)}
        aria-expanded={selfServeOpen}
        className="card elev-sm"
        style={{
          width: "100%",
          marginBottom: selfServeOpen ? 12 : 16,
          textAlign: "left",
          display: "flex",
          // `.card` is a column; without this the label, the summary and the
          // caret stack into three centred rows instead of reading as a row.
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          minHeight: 44,
          cursor: "pointer",
          color: "var(--color-text)",
          border: "1px solid var(--color-divider)",
        }}
      >
        <Icon
          name="link"
          style={{ fontSize: 16, flex: "none", color: event.registrationOpen ? "var(--color-accent-2-200)" : "var(--color-neutral-500)" }}
        />
        <span style={{ minWidth: 0 }}>
          <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>Let players sign themselves up</span>
          {/* The state, in the summary, so it never has to be opened to be
              read. "Not published" is the answer most organizers need and the
              one that used to cost a scroll through both panels to find. */}
          <span className="text-muted" style={{ display: "block", fontSize: 13, marginTop: 2, lineHeight: 1.45 }}>
            {/* Short — it sits in the panel's own heading (2026-10-05). */}
            {event.registrationOpen ? "The public sign-up link is live." : "No public link yet — open entries above."}
          </span>
        </span>
        <Icon
          name={selfServeOpen ? "caret-up" : "caret-down"}
          style={{ fontSize: 13, color: "var(--color-neutral-500)", marginLeft: "auto", flex: "none" }}
        />
      </button>

      {selfServeOpen && (
      <>
      {/* Self-service registration: share a link and people register themselves.
          Separate from "Invite players" BELOW — that hands someone this
          console's sign-up; this hands anyone a public, no-account entry form.

          Named for the LINK, not for "registration". It used to be titled
          "Open registration", with a button reading "Open registration" /
          "Close sign-ups" — sitting a few inches under a banner whose button
          reads "Close registration". Two switches, one word, and they are not
          opposites: the banner is `registrationOverride`, whether this
          tournament takes entries at all; this one is `registrationOpen`,
          whether the public link exists. An organizer wanting to stop people
          signing up had two plausible controls and no way to tell them apart. */}
      <div className="card elev-sm" style={{ marginBottom: 16, gap: 12 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
          <div>
            <span className="card-title" style={{ fontSize: 15 }}>Public sign-up link</span>
            <p className="text-muted" style={{ fontSize: 13, margin: "2px 0 0" }}>
              Share a link and people sign themselves up — no account needed. Entries appear in the field below.
            </p>
          </div>
        </div>

        {/* Both switches on, and off. A published link on a tournament that is
            not accepting entries is live, copyable, and turns away everybody
            who follows it — `decideIntake` checks `registrationOpen` AND
            `registrationStatus`. The organizer could see a working link and a
            "Closed" chip four inches apart and had nothing joining the two. */}
        {entries.linkPublished && !entries.open && (
          <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            {/* The reason in a few words. The full sentence lives on the
                banner above; a third copy of it down here was the one that
                made the screen read as though the app were nagging. */}
            <Icon name="warning-circle" /> The link is live but this tournament is not taking
            entries — anyone who follows it is turned away{reg.short ? ` (${reg.short})` : ""}.
          </p>
        )}

        {event.registrationOpen && (
          <>
            {registerUrl && (
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  className="input"
                  readOnly
                  value={registerUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  style={{ flex: 1, minWidth: 220, fontSize: 13, fontFamily: "var(--font-mono, monospace)" }}
                />
                <button type="button" className="btn btn-secondary" onClick={() => copy(registerUrl, "reg")}>
                  <Icon name="copy" /> {copied === "reg" ? "Copied" : "Copy link"}
                </button>
                {/* P3: a secret with no way to change it is a secret you keep
                    until it stops being one. Confirmed, because every copy of
                    the old URL dies the moment this runs — which is the point,
                    and not something to do by mis-tapping. Admin only. */}
                {isAdmin && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={pending}
                    title="Replace this link — the old one stops working"
                    onClick={() => {
                      if (
                        !window.confirm(
                          `Replace the sign-up link?\n\nThe current link stops working immediately — anyone who already has it, including in an email you sent, will get 'this registration link isn't open'. You'll need to send the new one out.\n\n${GUEST_WORDS.newLinkConfirm}`,
                        )
                      ) {
                        return;
                      }
                      startTransition(async () => {
                        const res = await rotatePublicToken("registration");
                        setRowError(res.ok ? "" : res.error ?? "Couldn't replace that link.");
                      });
                    }}
                  >
                    <Icon name="arrows-clockwise" /> New link
                  </button>
                )}
              </div>
            )}
            {registerUrl && (
              <SignUpPoster
                url={registerUrl}
                name={event.name}
                when={event.dates.trim()}
                where={[event.course.trim(), event.city.trim()].filter(Boolean).join(", ")}
                guests={!!event.guestEntryOpen}
                // A2b: entries close before the first day, so the poster outlives them.
                closeWarning={
                  event.closeWords && event.startOn && parseDeadlineIso(event.regDeadline) && parseDeadlineIso(event.regDeadline) < event.startOn
                    ? GUEST_WORDS.posterWarn(event.closeWords)
                    : ""
                }
              />
            )}
            {registerUrl && (
              <GuestEntrySwitch on={!!event.guestEntryOpen} until={event.closeWords ?? ""} locked={locked} />
            )}

            {/* Per tournament, on every plan (decisions review A7, 2026-10-21).
                The free plan used to force this on and lock the switch. A phone
                number is not needed to run a competition: every extra required
                field costs entries, and the members it turns away are the ones
                least likely to have a mobile at all, so it is the club's call. */}
            <div className="field" style={{ marginTop: 2 }}>
              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 9,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={requirePhoneShown}
                  disabled={pending || locked}
                  onChange={(e) => {
                    const on = e.target.checked;
                    startTransition(async () => {
                      setSwitchRefused("");
                      showRequirePhone(on);
                      try {
                        const res = caughtUp(await setRequirePhone(on));
                        if (!res.ok) setSwitchRefused(res.error ?? "That change was not saved.");
                      } catch (e) {
                        setSwitchRefused(pressFailure(e, "That change was not saved. Check the connection."));
                      }
                    });
                  }}
                  style={{ marginTop: 3, accentColor: "var(--color-accent)" }}
                />
                <span>
                  <span style={{ fontWeight: 500 }}>Require a mobile number</span>
                  <span className="text-muted" style={{ display: "block", fontSize: 13, lineHeight: 1.6 }}>
                    {event.requirePhone
                      ? "The sign-up form asks for a mobile and won't accept an entry without one. Use this for a shotgun start, where you may need to ring a group that hasn't arrived."
                      : "The sign-up form asks for a mobile but accepts an entry without one. Most tournaments don't need it — every extra required field costs you entries."}
                  </span>
                </span>
              </label>
              {switchRefused && (
                <p role="alert" style={{ fontSize: 13, margin: "6px 0 0", color: "var(--color-danger)" }}>
                  {switchRefused}
                </p>
              )}
            </div>
          </>
        )}
      </div>

      <div className="card elev-sm" style={{ marginBottom: 16, gap: 12 }}>
        <span className="card-title" style={{ fontSize: 15 }}>Invite players</span>
        <p className="text-muted" style={{ fontSize: 13, margin: "-4px 0 0" }}>
          Share the sign-up message and link. (Direct sending to a WhatsApp group needs the WhatsApp Business API —
          for now this opens a share sheet you confirm.)
        </p>
        <div className="field">
          {/* Tied to its box, so a screen reader names it: this caption had no
              `htmlFor` and the box was announced as an unnamed text area. */}
          <label htmlFor={`${fid}-invite`}>Message</label>
          {/* A PLACEHOLDER, never a stored value — see `suggestedInvite`. It is
              rebuilt from the tournament on every render, so it cannot be wrong
              about the date the way a saved sentence can; that is exactly what
              went wrong with the one a copy used to inherit. */}
          <textarea
            id={`${fid}-invite`}
            className="input"
            rows={3}
            value={invite}
            placeholder={suggestion}
            onChange={(e) => setInvite(e.target.value)}
            onBlur={() => {
              // Leaving it unchanged saves nothing, and says nothing.
              if (invite === savedInvite.current) return;
              savedInvite.current = invite;
              startInviteSave(() => setInviteMessage(invite));
            }}
            style={{ resize: "vertical", fontFamily: "inherit" }}
          />
          <SaveState status={inviteSaveStatus} />
        </div>
        {/* Nothing to send until a token exists. Every one of these buttons
            puts the link in front of a member, and a link with no token is a
            dead end they cannot get past — better to say why than to hand the
            organizer a broken invitation that looks like it worked. */}
        {!registerUrl && (
          <p style={{ fontSize: 13, margin: 0, color: "var(--color-danger)" }}>
            {/* Names the control by the words now on it. A refusal that tells
                somebody to press a button that no longer exists is worse than
                no refusal at all. */}
            <Icon name="warning-circle" /> Open entries first — the sign-up link doesn&rsquo;t exist
            until you do, so there is nothing to invite anyone to yet.
          </p>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-primary" onClick={sendWhatsApp} disabled={!registerUrl}><Icon name="whatsapp-logo" weight="fill" /> WhatsApp</button>
          <button type="button" className="btn btn-secondary" onClick={sendSms} disabled={!registerUrl}><Icon name="chat-text" /> SMS / Text</button>
          <button type="button" className="btn btn-secondary" onClick={shareNative} disabled={!registerUrl}><Icon name="share-network" /> {copied === "share" ? "Copied" : "Share…"}</button>
          <button type="button" className="btn btn-secondary" onClick={() => copy(fullMessage, "msg")} disabled={!registerUrl}><Icon name="copy" /> {copied === "msg" ? "Copied" : "Copy message"}</button>
          {/* Also the sign-up link, not the origin — same bug, second door. */}
          <button type="button" className="btn btn-secondary" onClick={() => copy(registerUrl, "link")} disabled={!registerUrl}><Icon name="link" /> {copied === "link" ? "Copied" : "Copy link"}</button>
        </div>
      </div>
      </>
      )}

      <div className="page-split" style={{ display: "grid", gridTemplateColumns: "340px minmax(0, 1fr)", gap: 16, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* The whole roster in one press is a list, and a list is shut once the tournament is published (`bulk`). */}
        <RosterPicker candidates={roster} eventName={event.name} locked={!!doors.add}
          whole={doors.add || doors.bulk ? null : { places: unlimited ? null : Math.max(0, event.capacity - confirmed.length) }} />
        <div className="card elev-sm" style={{ gap: 10 }}>
          <span className="card-title" style={{ fontSize: 15 }}>{WAY_IN}</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "-4px 0 0" }}>
            Anyone added here joins the {org.noun} roster too, so you only enter their details once.
          </p>
          <div className="field"><label htmlFor={`${fid}-name`}>Player name</label><input id={`${fid}-name`} className="input" value={name} maxLength={PERSON_NAME_MAX} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></div>
          {/* MEMBER OR GUEST (Ajay, 2026-11-07), above Email, with the hint. */}
          <div className="field">
            <label id={`${fid}-standing`}>Member or guest</label>
            <div className="seg" style={{ width: "100%" }} role="radiogroup" aria-labelledby={`${fid}-standing`}>
              {ENTRY_STANDINGS.map((s) => (
                <label className="seg-opt" key={s} style={{ flex: 1, justifyContent: "center" }}>
                  <input type="radio" name="standing" value={s} checked={standing === s} onChange={() => setStanding(s)} />
                  {STANDING_CHOICE[s]}
                </label>
              ))}
            </div>
            <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }} data-testid="standing-hint">
              {hint}
            </p>
            {/* Before the press: a guest has no email, so on a tournament without round
                codes this add turns them on, as the member's empty-Email line says. */}
            {addingGuest && guestCodesNote(needsEmail) && (
              <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 0" }} data-testid="guest-codes-note">
                {guestCodesNote(needsEmail)}
              </p>
            )}
          </div>
          {!addingGuest && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="field">
              {/* Optional for a member, whatever the tournament (2026-11-07): an entry without
                  one turns Round Codes on, and the screen says so before the press and after it. */}
              <label htmlFor={`${fid}-email`}>Email <span style={{ color: "var(--color-accent-200)" }}>· optional, lets them sign in</span></label>
              <input id={`${fid}-email`} className="input" type="email" maxLength={EMAIL_MAX} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@email" />
              {!email.trim() && (
                <span className="text-muted" style={{ fontSize: 13 }}>
                  {/* Before the press: on a tournament without round codes, this add turns them on. */}
                  {memberWithoutEmail(needsEmail)}
                </span>
              )}
            </div>
            {/* SAID LIKE EMAIL IS, WHEN IT IS REQUIRED (2026-09-26). Where the
                tournament asks for a mobile the server refuses an add without
                one — but this label said only "Phone", so a new
                organizer typed a name, pressed Add, and was refused. Email
                beside it already says when it is required; now Phone does too,
                and Add waits for it the same way. */}
            <div className="field">
              <label htmlFor={`${fid}-phone`}>Mobile {phoneRequired && <span style={{ color: "var(--color-accent-200)" }}>· required</span>}</label>
              <input id={`${fid}-phone`} className="input" type="tel" maxLength={PHONE_MAX} required={phoneRequired} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1…" style={phoneRequired && !phone.trim() ? { borderColor: "var(--color-accent)" } : undefined} />
            </div>
          </div>
          )}
          {/* A visitor from another country plays off their own body's index —
              valid everywhere under WHS. Folded away (Ajay: "I dont want to
              complicate"): almost every entrant is local, and the form reads
              exactly as before until somebody needs it. */}
          {visitorOpen ? (
            <div className="field">
              <label htmlFor={`${fid}-body`}>Visitor&rsquo;s handicap body</label>
              <select id={`${fid}-body`} className="input" value={visitorBody} onChange={(e) => setVisitorBody(e.target.value)}>
                <option value="">{`${handicapBody.label === "Association" ? "This club's national association" : handicapBody.label} (this club's)`}</option>
                {HANDICAP_BODIES.filter((b) => b.id !== handicapBody.id).map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setVisitorOpen(true)}
              style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, minHeight: "var(--tap-min, 32px)", cursor: "pointer", fontSize: 13, color: "var(--color-accent-200)" }}
            >
              Visitor from another country?
            </button>
          )}
          <div className="field">
            <span className="field-caption" id={`${fid}-hsrc`}>Handicap source</span>
            <div className="seg" style={{ width: "100%" }} role="radiogroup" aria-labelledby={`${fid}-hsrc`}>
              {[["ghin", bodyWords.label], ["manual", "Manual"], ["none", "None"]].map(([v, l]) => (
                <label className="seg-opt" key={v} style={{ flex: 1, justifyContent: "center" }}>
                  <input type="radio" name="hsrc" checked={hSource === v} onChange={() => setHSource(v)} />{l}
                </label>
              ))}
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div className="field"><label htmlFor={`${fid}-hcp`}>{hSource === "ghin" ? "Handicap index" : "Handicap"}</label><input id={`${fid}-hcp`} className="input" type="text" inputMode="text" value={handicap} onChange={(e) => setHandicap(e.target.value)} placeholder="12.4" disabled={hSource === "none"} aria-describedby={hSource === "none" ? `${fid}-hsrc-why` : undefined} /></div>
            <div className="field"><label htmlFor={`${fid}-ghin`}>{bodyWords.number.charAt(0).toUpperCase() + bodyWords.number.slice(1)}</label><input id={`${fid}-ghin`} className="input" value={ghin} onChange={(e) => setGhin(e.target.value)} placeholder="0000000" disabled={hSource !== "ghin"} aria-describedby={hSource !== "ghin" ? `${fid}-hsrc-why` : undefined} /></div>
          </div>
          {/* WHY A BOX HERE IS GREYED (console sweep, J51): the source chosen above
              decides which of them apply, and the way to open one is to choose another. */}
          {hSource !== "ghin" && (
            <p id={`${fid}-hsrc-why`} className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              {hSource === "none"
                ? `Choose ${bodyWords.label} or Manual above to enter a handicap.`
                : `Choose ${bodyWords.label} above to enter a ${bodyWords.number}.`}
            </p>
          )}
          <div className="field">
            <span className="field-caption" id={`${fid}-hctype`}>Handicap is a…</span>
            <div className="seg" style={{ width: "100%" }} role="radiogroup" aria-labelledby={`${fid}-hctype`}>
              {[["18", "18-hole index"], ["9", "9-hole index"]].map(([v, l]) => (
                <label className="seg-opt" key={v} style={{ flex: 1, justifyContent: "center" }}>
                  <input type="radio" name="hctype" checked={newHandicapType === v} onChange={() => setNewHandicapType(v)} disabled={hSource === "none"} aria-describedby={hSource === "none" ? `${fid}-hsrc-why` : undefined} />{l}
                </label>
              ))}
            </div>
          </div>
          <div className="field"><label htmlFor={`${fid}-club`}>Home club</label><input id={`${fid}-club`} className="input" value={homeClub} maxLength={PLACE_MAX} onChange={(e) => setHomeClub(e.target.value)} placeholder="Optional" /></div>
          {/* Gated on the field's add door like the roster picker above —
              `addSignup` asks the same rule — and this was once the one button
              on the screen that still offered a refused add. */}
          {/* THE FLIGHT, WITH THE ENTRY (panel Q3, PR 7a): offered where one
              division is a complete setup, required in a launched round robin,
              where a player in no flight has no matches. */}
          {addFlight && flights.length > 0 && (
            <div className="field">
              <label htmlFor={`${fid}-flight`}>
                Flight{" "}
                <span style={{ color: "var(--color-accent-200)" }}>{addFlight === "required" ? "· required in a round robin" : "· optional"}</span>
              </label>
              <select id={`${fid}-flight`} className="input" value={addFlightId} onChange={(e) => setAddFlightId(e.target.value)}>
                <option value="">{addFlight === "required" ? "Choose a flight" : "No flight yet"}</option>
                {flights.map((f) => (
                  <option key={f.id} value={f.id}>{flightOptionLabel(f.label, f.tee)}</option>
                ))}
              </select>
            </div>
          )}
          <button type="button" className="btn btn-primary btn-block" disabled={pending || !!addRefusal || !name.trim() || (!addingGuest && phoneRequired && !phone.trim())} onClick={() => submitAdd()}><Icon name="plus" /> {underWay ? "Add late entry" : "Add to field"}</button>
          {/* Said HERE, where the dead button is — the banner is a screen and a
              half above a form somebody has just filled in. The rule's own words. */}
          {addRefusal && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              {/* The rule's words already say who can unlock (an Organizer), true for either reader. */}
              {addRefusal}
            </p>
          )}
          {/* A KNOCKOUT WHOSE DRAW IS MADE takes a reserve instead (panel Q3):
              the way out its refusal names, one press away. */}
          {offerReserve && !doors.reserve && (
            <button type="button" className="btn btn-secondary btn-block" disabled={pending || !name.trim()} onClick={() => submitAdd(true)}>
              <Icon name="plus" /> Add as a reserve
            </button>
          )}
          {addError && (
            <p className="form-error" role="alert" ref={bringIntoView}>
              <Icon name="warning-circle" /> {addError}
            </p>
          )}
          <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
            {hSource === "ghin"
              ? `Indexes aren't read from ${bodyWords.prose} automatically yet — type this player's index as ${bodyWords.prose} shows it.`
              : "Auto-confirms while under capacity; overflow goes to the waitlist."}
          </p>
          <div style={{ borderTop: "1px solid var(--color-divider)", paddingTop: 10 }}>
            {/* Gated on the field's bulk door: `importCsvSignups` asks the same
                rule, and a list is not a day-of act, so it stays shut after launch. */}
            <label
              className="btn btn-secondary btn-block"
              aria-disabled={!!doors.bulk || undefined}
              style={{ cursor: doors.bulk ? "not-allowed" : "pointer", justifyContent: "center", opacity: doors.bulk ? 0.5 : undefined }}
            >
              <Icon name="upload-simple" /> Import CSV
              <input ref={fileRef} type="file" accept=".csv,text/csv" onChange={onFile} disabled={pending || !!doors.bulk} style={{ display: "none" }} />
            </label>
            {doors.bulk && (
              <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
                {doors.bulk}
              </p>
            )}
            {/* The hint beside the button: a list is where members and guests are told apart (2026-11-07). */}
            <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }} data-testid="standing-hint">
              {hint}
            </p>
            <button
              type="button"
              // A download writes nothing: live in an archived tournament (`archive-read-only.ts`).
              data-reads=""
              onClick={downloadTemplate}
              style={{ background: "none", border: "none", padding: 0, minHeight: "var(--tap-min, 32px)", cursor: "pointer", fontSize: 13, color: "var(--color-accent-200)" }}
            >
              <Icon name="download-simple" /> Download template
            </button>
            {/* Says what this tournament actually requires, rather than what
                every tournament used to. No email is required any more
                (2026-11-07): a member may enter without one, a guest needs none. */}
            {/* One line, the full rules an ⓘ away (2026-10-05). */}
            <MoreInfo
              short={`A header row, then: ${["name", ...(phoneRequired ? ["phone"] : [])].join(", ")}.`}
              style={{ marginTop: 6 }}
            >
              First row must be a header. Required columns: {["name", ...(phoneRequired ? ["phone"] : [])].join(", ")}
              {phoneRequired ? ", and this tournament collects a mobile for every member" : ""}. Also read: email,{" "}
              {phoneRequired ? "" : "phone, "}handicap, handicap type (9/18), tee. With no 9/18, a handicap is taken as an 18-hole index. A tee puts the player on the set
              it names, where you decide player by player. {CSV_STANDING_GUIDE} You check the list before
              anything is added. Rows with no name or a broken email are skipped, and so is a row whose email (or, with
              no email, whose name) is already in the field under the same name. A row whose email another player has is left out and named.
            </MoreInfo>
            {importResult && <EntryListAnswer result={importResult} />}
          </div>
        </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {rowError && !rowSaid.at && (
            <p className="form-error" role="alert">
              <Icon name="warning-circle" /> {rowError}
            </p>
          )}
          {removeNote && (
            <p className="text-muted" role="status" style={{ fontSize: 13, margin: 0 }}>
              <Icon name="info" /> {removeNote}
            </p>
          )}
          {/* CHECK THE LIST (no-email player identity, PR 1): every row of the file,
              member or guest, why a default is worth a look, and a switch on each.
              Nothing is entered until Import is pressed. */}
          {preview && (
            <div className="card elev-sm" style={{ borderColor: "var(--color-accent)", gap: 8 }} data-testid="csv-preview" ref={bringIntoView}>
              <span className="card-title" style={{ fontSize: 15 }}>Check the list</span>
              <p style={{ fontSize: 13, margin: 0 }} role="status">
                {previewSummary({
                  members: importing.filter((r) => r.standing === "member").length,
                  toCheck: importing.filter((r) => r.standing === "member" && r.check).length,
                  guests: importing.filter((r) => r.standing === "guest").length,
                  skipped: previewRows.length - importing.length,
                })}
              </p>
              {/* The file's Tee column, said before Import (E2): only for a file that has one. Not a status: the summary above is. */}
              {preview.teeLine && (
                <p style={{ fontSize: 13, margin: 0 }} data-testid="csv-tee-line">
                  {preview.teeLine}
                </p>
              )}
              {/* THE FILE'S OWN CELLS, said before Import as the import will say them (K4-A, 27 Dec 2026). Not a status: the summary
                  above is. Each cell is drawn as text. */}
              {preview.columnsSaid?.map((said) => (
                <p key={said} style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
                  {said}
                </p>
              ))}
              {preview.unknownColumns && (
                <p className="text-muted" style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
                  {ignoredColumnsSay(preview.unknownColumns)}
                </p>
              )}
              {preview.tooManyValues && (
                <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }} data-testid="csv-too-many-values">
                  {tooManyValuesSay(preview.tooManyValues, "check")}
                </p>
              )}
              {preview.inField && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{inFieldSay(preview.inField, "check")}</p>}
              {preview.emailNotAdded && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{emailNotAddedSay(preview.emailNotAdded, "check")}</p>}
              {[...(preview.leftOutSaid ?? []), ...(preview.oneNumber ?? [])].map((said) => (
                <p key={said} style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>
                  {said}
                </p>
              ))}
              {preview.sameNumber && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{sameNumberSay(preview.sameNumber, "check")}</p>}
              {preview.noMobile && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{noMobileSay(preview.noMobile, "check")}</p>}
              {besideOne && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{besideOne}</p>}
              {preview.totals && (
                <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }} data-testid="csv-totals">
                  {totalsSay(preview.totals, "check")}
                </p>
              )}
              {preview.noName && <p style={{ fontSize: 13, margin: 0, overflowWrap: "anywhere" }}>{noNameSay(preview.noName, "check")}</p>}
              {preview.unread && (
                <div data-testid="csv-unread">
                  <NamesSaid say={unreadFiguresSay(preview.unread, "check")} />
                </div>
              )}
              <div className="table-scroll">
                <table className="table" style={{ fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th style={{ textAlign: "right" }}>Hcp</th>
                      <th>Email</th>
                      <th>Handicap ID</th>
                      <th>Member or guest</th>
                      {previewTees && <th>Tees</th>}
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.map((r) => (
                      <tr key={r.row} data-row={r.row} style={r.skip ? { opacity: 0.6 } : undefined}>
                        <td style={{ fontWeight: 500 }}>{r.name || "—"}</td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{r.handicapLabel}</td>
                        <td className="text-muted">
                          {r.standing === "guest" ? (r.email ? GUEST_EMAIL_DROPPED : "—") : r.email || NO_EMAIL_YET}
                        </td>
                        <td className="text-muted">{r.handicapId || "—"}</td>
                        <td>
                          {r.skip ? (
                            <span className="text-muted">
                              {r.because ? BECAUSE_WORDS[r.because] : SKIPPED_WORDS[r.skip]}
                            </span>
                          ) : (
                            <>
                              <span data-standing={r.standing}>{STANDING_CHOICE[r.standing]}</span>
                              {r.check && (
                                <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                                  <Icon name="warning-circle" /> Check: {CHECK_WORDS[r.check]}
                                  {r.rosterName ? ` (${r.rosterName})` : ""}
                                </span>
                              )}
                              {r.onOneNumber && (
                                <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                                  <Icon name="warning-circle" /> Check: same name and member number as another line
                                </span>
                              )}
                            </>
                          )}
                        </td>
                        {previewTees && (
                          // The set Import will put them on, by its stored name, or why it will not move them (E2).
                          <td style={{ minWidth: 0, maxWidth: 240 }}>
                            {r.tee || (r.teeCheck ? null : <span className="text-muted">—</span>)}
                            {r.teeCheck && (
                              <span style={{ display: "block", color: "var(--color-accent-200)" }}>
                                <Icon name="warning-circle" /> {r.skip ? r.teeCheck : `Check: ${r.teeCheck}`}
                              </span>
                            )}
                          </td>
                        )}
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          {!r.skip && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ fontSize: 13, padding: "4px 10px", minHeight: 44 }}
                              disabled={pending}
                              aria-label={`${r.standing === "member" ? "Make guest" : "Make member"}: ${r.name}`}
                              onClick={() =>
                                setChoices((prev) => ({ ...prev, [r.row]: r.standing === "member" ? "guest" : "member" }))
                              }
                            >
                              {r.standing === "member" ? "Make guest" : "Make member"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn btn-primary" disabled={pending || importing.length === 0 || !!doors.bulk} onClick={confirmImport}>
                  <Icon name="check" /> {importButtonWords(importing.length)}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={pending}
                  onClick={() => {
                    setPreview(null);
                    setChoices({});
                    fileRef.current?.click();
                  }}
                >
                  Choose another file
                </button>
              </div>
            </div>
          )}
          <GuestApprovals rows={guestRows} netEvent={netEvent} doors={doors} moved={moved} onApproved={() => setApproved((n) => n + 1)} />
          {pendingEntries.length > 0 && (
            <div className="card elev-sm" style={{ borderColor: "var(--color-accent)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Icon name="hourglass-medium" style={{ color: "var(--color-accent-200)" }} />
                <span className="card-title" style={{ fontSize: 15 }}>Pending approval ({pendingEntries.length})</span>
              </div>
              <p className="text-muted" style={{ fontSize: 13, margin: "-2px 0 2px" }}>
                Self-service entries waiting for you. Accepting one puts it in the field (or the waitlist if full).
              </p>
              <p className="text-muted" style={{ fontSize: 13, margin: 0 }} data-testid="standing-hint">
                {hint}
              </p>
              {/* Why Accept is dead, on the page (never a tooltip): the field rule's own words. */}
              {doors.approve && (
                <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
                  <Icon name="lock-simple" /> {doors.approve}
                </p>
              )}
              <div className="table-scroll">
                <table className="table" style={{ fontSize: 13 }}>
                  <thead>
                    <tr>
                      <th>Player</th>
                      <th style={{ width: 70, textAlign: "right" }}>Hcp</th>
                      <th>Email</th>
                      <th style={{ width: 150 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {pendingEntries.map((p) => (
                      <tr key={p.id} {...moved}>
                        <td style={{ fontWeight: 500 }}>
                          {p.name}
                          <StandingTags p={p} />
                        </td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {/* One reader for the two fields. A pending entry
                              from a club playing off association indexes has
                              no figure yet, and printing the stored 0 puts a
                              scratch golfer in the queue. */}
                          {indexLabel(p)}
                        </td>
                        <td className="text-muted" style={{ fontSize: 13 }}>{p.email || "—"}</td>
                        <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ fontSize: 13, padding: "4px 10px", marginRight: 6 }}
                            disabled={pending || !!doors.approve}
                            onClick={() =>
                              startTransition(async () => {
                                const res = await approveSignup(p.id);
                                setRowError(res.ok ? "" : `${p.name}: ${res.error ?? "That did not save."}`);
                              })
                            }
                          >
                            <Icon name="check" /> Accept
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ fontSize: 13, padding: "4px 10px" }}
                            disabled={pending || !!doors.withdraw}
                            onClick={() => withdraw(p)}
                          >
                            Decline
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {table(confirmed, "Confirmed field", true)}
          {table(waitlist, "Waitlist", false)}
        </div>
      </div>
    </>
  );
}

/**
 * MEMBER OR GUEST, beside the name (no-email player identity, PR 1): "Member"
 * or "Guest", and "No email yet" for a member without one. Read through
 * `entryStanding`, so an entry made before A039 reads as a member. And under them, that the name is in already.
 */
function StandingTags({ p }: { p: { standing?: string; email?: string; sameNameAs?: string } }) {
  const s = entryStanding(p);
  // Muted by its style, not the `text-muted` class: that class under a name is the home club's line.
  const tag = {
    marginLeft: 8,
    fontSize: 13,
    fontWeight: 400,
    padding: "1px 7px",
    borderRadius: 999,
    whiteSpace: "nowrap" as const,
    border: "1px solid var(--color-divider)",
    color: "var(--color-text-muted)",
  };
  return (
    <>
      <span style={tag} data-standing={s}>
        {STANDING_TAG[s]}
      </span>
      {s === "member" && !(p.email ?? "").trim() && <span style={tag}>{NO_EMAIL_YET}</span>}
      {p.sameNameAs && <div style={{ fontSize: 13, fontWeight: 600 }}><Icon name="warning" /> {GUEST_WORDS.sameName(p.sameNameAs)}</div>}
    </>
  );
}

/**
 * "Promoted 2 days ago", beside a player who came off the waitlist.
 *
 * The organizer's half of the promise the registration email makes. The player
 * is asked to say if they can no longer play (within 48 hours, or sooner
 * when the round is near); this is how
 * somebody notices that they have not, and picks up the phone.
 *
 * It is a prompt to chase, never a status. The player is in the field either
 * way — nothing here is provisional, nothing expires, and no other screen has
 * to know this badge exists.
 *
 * Rendered on the client on purpose: "2 days ago" against the reader's own
 * clock is the point, and computing it on the server would freeze it at
 * whatever the page was last rendered.
 */
function PromotedBadge({ promotedAt }: { promotedAt?: string | null }) {
  /**
   * "Rendered on the client on purpose" above is half right, and the half it
   * misses is what made this a bug: a `"use client"` component is still
   * SERVER-rendered for the initial HTML. Both sides ran `Date.now()`, so a
   * badge sitting either side of the 48-hour line went out as one label and
   * hydrated as the other — React #418, the same fault as `MessagesClient`'s
   * relative timestamps and the one `LiveRefresh` documents.
   *
   * Mount-only, so the server and the first client render agree. Until then
   * there is no clock and the badge is not drawn; a waitlist badge is not
   * worth a mismatch, and it appears on the same tick as everything else.
   */
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => setNow(Date.now()), []);

  if (now === null) return null;
  const state = promotionState(promotedAt, now);
  if (state.kind === "none") return null;
  const overdue = state.kind === "overdue";
  return (
    <span
      // `text-muted` and the two tokens below are the ones this app actually
      // defines. `--color-warning` was invented when this was written and
      // resolved to nothing, which is why it was avoided; it is a real token
      // since #464. `danger` is still right here — an unanswered promotion is
      // a problem to chase, not a caution.
      className={overdue ? undefined : "text-muted"}
      title={
        overdue
          ? "Promoted off the waitlist and not heard from since — worth a call to confirm they are playing."
          : "Promoted off the waitlist. They were asked to tell you if they cannot play."
      }
      style={{
        marginLeft: 8,
        fontSize: 13,
        fontWeight: 500,
        padding: "1px 7px",
        borderRadius: 999,
        whiteSpace: "nowrap",
        color: overdue ? "var(--color-danger)" : undefined,
        border: `1px solid ${overdue ? "var(--color-danger)" : "var(--color-divider)"}`,
      }}
    >
      {state.label}
    </span>
  );
}

"use client";
import { useEffect, useLayoutEffect, useMemo, useState, useRef, useTransition, type ReactNode } from "react";
import { EntryRoom } from "@/components/entry/EntryRoom";
import Link from "@/components/RoomLink";
import {
  resolveMatch,
  matchIsOver,
  concessionRefusal,
  deriveNetHoles,
  matchStrokesGiven,
  matchStandingText,
  sideThatConceded,
} from "@/lib/domain/match";
import { parseStrokesTranscript, strokesStop } from "@/lib/domain/spoken-figures";
import { cardStoppedWords, MATCH_CHANGED_WHILE_SPEAKING, micPressed, micStoppedWords, NOTHING_PUT_IN, spokenOver, type StoppedBy } from "@/lib/domain/spoken-holes";
import { SpokenLeft, useSpokenLeft } from "./SpokenLeft";
import type { HoleResult } from "@/lib/domain/types";
import { useFormatting } from "@/components/CurrencyProvider";
import { useDistanceWords } from "@/components/DistanceUnitProvider";
import { CoursePicker } from "@/components/CoursePicker";
import type { PickedCardNote } from "@/lib/domain/picked-card";
import { HoleByHoleCard } from "@/components/HoleByHoleCard";
import { HoleResultCard } from "@/components/HoleResultCard";
import { distinctLabels, initials } from "@/lib/format";
import { MATCH_ENTRY_MODES, entryModesFor, type MatchEntryMode } from "@/lib/domain/match-entry";
import { marginRefusal, marginToHoles, storedMatchStart } from "@/lib/domain/match";
import { NO_NINES, RESULT_ONLY_NO_CARD, cardToTapFrom, ninesRefusal, ninesStoodWords, savedWithNinesWords, type ResultOnly } from "@/lib/domain/result-only";
import { RESULT_TAKEN_OFF, resultOverWords } from "@/lib/domain/result-over-holes";
import { concessionMark, lostByAbsence } from "@/lib/domain/concession-stands";
import { NassauNinesField } from "./NassauNinesField";
import { inWords } from "@/lib/press-in-words";
import { MATCH_CHANGED_ELSEWHERE, noSignal, NO_SIGNAL_CHOOSE_AGAIN, NO_SIGNAL_PRESS_AGAIN, NO_SIGNAL_WORDS, recoveredMatchCard } from "@/lib/domain/pending-card";
import { drawSaidInOnePress } from "@/lib/domain/draw-said-in-one-press";
import { cardConflictWords, changedElsewhereWords, matchWord, sameHole, takenInWords, typedForAnOldPairWords, type CardCell, type PairNames, type SaidOver, type SentPress } from "@/lib/domain/card-write";
import { pressesOnAMatch, type PressesOnAMatch } from "@/lib/domain/match-presses";
import type { OrderAnswer, SaveFrom } from "@/lib/domain/save-order";
import type { Sides } from "@/lib/domain/drawn-as-seen";
import { namesOnTheCopy, pairDrawn, queuedForThisDraw, type DrawnSides } from "@/lib/domain/match-card-base";
import { CANNOT_TELL_WHY, CLEAR_ANSWER_LOST, doing, failedSaveWords, reasonsNotSaved, refusedOnPurpose, SAVE_THEM_NOW } from "@/lib/domain/score-refusal";
import { forgottenOn, onlyOurs, type Unheard } from "@/lib/domain/club-card";
import { leaveChangedSince, notAtTheClub, notPutBackWords, notSavedWords, putBack, sinceTheClear, waitingOnTheCopy, type KeptCell, type KeptTyping } from "@/lib/domain/kept-typing";
import { RESULT_CELLS, resultFromCells, sameMatch, typedResultOf, type TypedResult } from "@/lib/domain/typed-result";
import {
  goesOnceMore,
  keptOfMatch,
  matchAtStart,
  nextMatch,
  sideToKeep,
  sideToSend,
  SLOTS,
  standsOverScore,
  theRestGoes,
  waitingNow,
  wordsAfter,
  type Gone,
  type MatchCard,
  type MatchEvent,
  type MatchNow,
  type MatchPress,
  type MatchStep,
  type SaveAnswer,
  type Slot,
  type Works,
} from "@/lib/domain/match-save";
import type { HeldMatch } from "@/lib/domain/entry-under";
import type { ConfirmationSeen, ConfirmedUnseen } from "@/lib/domain/confirmation-seen";
import { approvedWords, holesIn, matchesStartedFrom, strokesStartedFrom, type SeenResult } from "@/lib/domain/match-started-from";
import { useKeptTyping } from "./useKeptTyping";
import { NotSavedYet } from "./NotSavedYet";
import { DrawnAgainNote, OpenMatch } from "./DrawnAgainNote";
import { ScoreCell } from "@/components/ScorecardTable";
import { declaredInput, inputOverrideApplies, resolveScoreInput } from "@/lib/formats";
import {
  matchStatusKey,
  filterMatches,
  statusCounts,
  visibleMatches,
  filterActive,
  STATUS_LABEL,
  STATUS_ORDER,
  EMPTY_FILTER,
  VISIBLE_CAP,
  type MatchFilter,
  type MatchStatusKey,
} from "@/lib/domain/match-filter";
import { confirmMatches } from "@/app/actions/tournament";
import {
  saveMatchHoles,
  applyMatchResult,
  clearMatch,
  confirmMatch,
  disputeMatch,
  forfeitMatch,
  reopenMatch,
  saveMatchScorecard,
} from "@/app/actions/tournament";
import { setMatchCourse } from "@/app/actions/courses";
import { VenuePrompt, type VenueCourse } from "./VenuePrompt";
import { Icon } from "./Icon";
import { MicNote } from "./MicNote";
import { ConcessionBeneath } from "./ConcessionBeneath";
import { AskedUnder } from "./AskedUnder";
import { ConfirmButton } from "./ConfirmButton";
import { DeskConfirmedMatch } from "./DeskConfirmedMatch";
import { startDictation, type Dictation } from "@/lib/dictation";
import { holeNumber, holesNamed } from "@/lib/domain/hole-number";
import { bringIntoView } from "@/lib/bring-into-view";
import { bringToTop, useOpenedOnEntry } from "@/components/entry/open-on-entry";
import { formatDayAt } from "@/lib/domain/locale";
import { asksWhereBeforeScoring, scoreEntryAsksWhere } from "@/lib/domain/venue";

/**
 * The three ways a match gets written down, as the screen offers them.
 *
 * The wording comes from the scoring engine rather than being retyped here,
 * so the screen cannot drift from what the engine actually does with each
 * shape. That matters most for the scorecard option: it is the only one that
 * can be re-scored if the round switches between gross and net, and an
 * organizer choosing the quickest thing to type has no way to know that
 * unless the screen says so.
 */
/**
 * The right card for this round, without asking.
 *
 * The app already knows the format, whether the round is net, and whether a
 * course backs it — which is enough to land on the correct card every time.
 * Asking first made an entry screen open on a menu.
 *
 * There is still a real choice underneath, because match play arrives three
 * ways: a full card, a list of who won each hole, or "3&2" phoned in from the
 * green. But that is a question about what someone happens to be holding, not
 * a setting, so it belongs behind the card rather than in front of it.
 */
/**
 * The screen's word for each recorded shape.
 *
 * The domain names them by what they ARE; these keys are historical UI labels,
 * and "handicap" in particular means "the full card" rather than anything about
 * handicaps. Mapped in one place so the two vocabularies meet exactly once.
 */
const UI_KEY_OF: Record<MatchEntryMode, "holes" | "result" | "handicap"> = {
  "gross-cards": "handicap",
  "hole-results": "holes",
  "match-result": "result",
};

export function defaultEntryMode(
  format: string,
  netMode: boolean,
  courseKnown: boolean,
  /** The round's `scoreInput` — "" where the committee has said nothing. */
  scoreInput = "",
): "holes" | "result" | "handicap" {
  // The committee's decision beats every default below it. That is what the
  // setting is for: a club that wants full cards from its match-play day gets
  // them, because under WHS a match-play score counts for handicapping only
  // when a full card is returned.
  if (inputOverrideApplies(format, scoreInput)) {
    return UI_KEY_OF[resolveScoreInput(format, scoreInput)];
  }
  // Net match play off a full card lets the app allocate the shots itself,
  // off the course's stroke index. Taking hole results instead means trusting
  // that four people did the same allocation in their heads on the 14th tee.
  // A round whose format cannot produce a card is unaffected — `inputChoices`
  // always contains one, so this only ever moves a match round.
  if (netMode && courseKnown) return "handicap";
  // Otherwise the format's own answer: a card for everything that produces
  // one, hole results for match play, which is what a player actually writes
  // down. Read off the catalog rather than tested by name here — the entry
  // screen and the catalog were two places that both knew which formats
  // produce no card, and they had already drifted over Nassau.
  return UI_KEY_OF[declaredInput(format)];
}

/**
 * Who took the hole, as two characters in a scorecard column.
 *
 * NAMED FOR THE PLAYERS. It printed "A" and "B", and A and B are not the two
 * people playing — a scorer reading down the card to see who won a hole was
 * reading letters that told them nothing. The labels come from the caller,
 * which puts them through `distinctLabels` so a clash widens rather than
 * printing the same two letters against two different people.
 *
 * The colours are unchanged and are the same two the picker's buttons wear,
 * so the association is learned once.
 */
function holeMark(r: HoleResult, aLabel: string, bLabel: string): React.ReactNode {
  if (r === "A") return <span style={{ color: "var(--color-accent-200)" }}>{aLabel}</span>;
  if (r === "B") return <span style={{ color: "var(--color-accent-2-200)" }}>{bLabel}</span>;
  if (r === "H") return <span className="text-muted">½</span>;
  return null;
}


const ENTRY_MODES: Array<{ key: "holes" | "result" | "handicap"; domain: MatchEntryMode; label: string; blurb: string; icon: string }> = ([
  { key: "holes", domain: "hole-results", icon: "ph ph-flag", label: "Hole-by-hole result" },
  { key: "handicap", domain: "gross-cards", icon: "ph ph-cards", label: "Full scorecard" },
  { key: "result", domain: "match-result", icon: "ph ph-check-circle", label: "Final result only" },
] as const).map((m) => ({
  ...m,
  blurb: MATCH_ENTRY_MODES.find((d) => d.key === m.domain)?.blurb ?? "",
}));

/** Where .entry-grid in design-system.css collapses to a single column. Kept in
 *  both places because CSS cannot tell JavaScript its breakpoints; if one
 *  moves, the other has to move with it. */
const ENTRY_STACK_WIDTH = 900;

export interface EntryMatch {
  id: string;
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  /** The two sides in slot order, a pair's own ids on a match of pairs (`sidesOf`); the two players when absent. */
  sides?: Sides;
  /** The match has been drawn again with other sides since it was made. */
  drawnAgain?: boolean;
  /** What a sentence calls it: "final", "play-off for third" or "match" (`matchWordOf`). */
  matchWord?: string;
  aHandicap: number;
  bHandicap: number;
  groupName: string;
  round: number;
  /** What the match is called on this screen: "Flight 1 · Round 5", or "Match 3" in a team cup. */
  label: string;
  holes: HoleResult[];
  /** The position on the card its group went off (`MatchStart.wentOff`); the first tee when absent. */
  startHole?: number;
  /** The match came in as a Final result, with the nines given (QS2); absent for a card. */
  resultOnly?: ResultOnly | null;
  /** What somebody entered and the club keeps under the scores or holes put over it: back when the last of them is taken off. */
  kept?: HeldMatch["kept"];
  /** The Final result form asks who won each nine: a Nassau reads this eighteen-hole match. */
  asksNines?: boolean;
  status: string;
  aStrokes: (number | null)[];
  bStrokes: (number | null)[];
  /** The club's numbers for the match and each side's card, as they were read (`domain/match-presses.ts`). A side with no card has none. */
  writeNo?: number;
  aWriteNo?: number;
  bWriteNo?: number;
  /**
   * The card this match was actually played on, already resolved through
   * match → round → event and narrowed to the nine in play.
   *
   * Per match rather than per round because a venue-less league has every
   * pairing somewhere different, and handicap strokes are allocated by that
   * course's stroke index — scoring them all against the event's course would
   * give the wrong shots on the wrong holes. Absent when no course is known,
   * which gross match play doesn't need.
   */
  pars?: number[];
  yards?: number[];
  strokeIndex?: number[];
  /** Venue name, shown so whoever is entering can see which card is in use. */
  courseName?: string;
  /** The course's number for this card's first hole — 10 on a back nine (`firstHoleOf`). */
  firstHole?: number;
  /** The venue set on this match itself, if any. Null means it inherits from
   *  the round, and then the event — which the picker must show as such. */
  courseId?: string | null;
  /** full | front | back — which nine this match played, when 9 holes. */
  nine?: string;
  /** When a score was last written for this match, ISO. Null until one is. */
  scoredAt?: string | null;
  /** Who wrote it down, and who signed it off. Names, so a card stays
   *  readable after a member leaves and their row is gone. */
  enteredBy?: string;
  confirmedBy?: string;
  /** The tees each player is rated off, already formatted. Shown because the
   *  shots given come out of slope and rating, and with these invisible the
   *  handicap arithmetic is unauditable — "why did I only get 4 shots?" has
   *  no answer anywhere on the screen. */
  aTee?: string;
  bTee?: string;
  /** Nothing up the match -> round -> event chain says where this was played,
   *  and the tournament has no fixed venue. Decided on the server. */
  venueNeeded?: boolean;
  /**
   * The side that conceded, withdrew or did not turn up — or "" for a match
   * that was played out.
   *
   * A player id, never a team id: `forfeitMatch` refuses a team side outright
   * because team results are not aggregated, so storing one "would be accepted
   * and count for nothing — the worst of the three possible behaviours,
   * because it is the one they will not check".
   */
  forfeitedBy?: string;
  /** That somebody conceded and the scores make a winner all the same, in a sentence (`concessionLine`). Undo concession is offered then too. */
  concededLine?: string;
  /** Who did not turn up, on a league night. The same side as `forfeitedBy` where it lost: then nobody conceded (`concessionMark`). */
  absentSide?: string;
}

const CONFIRM_META: Record<string, { label: string; tag: string }> = {
  pending: { label: "Pending confirmation", tag: "tag-neutral" },
  confirmed: { label: "Confirmed", tag: "tag-accent-2" },
  "auto-confirmed": { label: "Auto-confirmed (24h)", tag: "tag-accent-2" },
  disputed: { label: "Disputed", tag: "tag-accent" },
};

type Winner = "A" | "B" | "H";

/**
 * The badge on a match in the list.
 *
 * Takes the confirmation status as well as the holes, because play being
 * finished and the result being signed off are different things. Calling a
 * complete-but-unapproved match "Final" hides exactly the results an organizer
 * still has to review — and those are the ones they opened this screen for.
 *
 * "Not started" rather than "Pending" for an empty card, since "Pending
 * confirmation" already means something else on this same screen.
 */
const TAG_CLASS: Record<MatchStatusKey, string> = {
  disputed: "tag-accent",
  final: "tag-accent-2",
  awaiting: "tag-neutral",
  live: "tag-accent",
  "not-started": "tag-neutral",
};

/**
 * The row's tag, derived from the same reading the filter uses.
 *
 * This used to decide the words itself, which meant the chip counting eleven
 * "Awaiting approval" and the rows wearing that label were two separate
 * implementations of one rule — and a bulk action built on the first would
 * quietly disagree with the second.
 */
/** One shared empty card, so "no match selected" keeps the same identity
 *  between renders and the `useMemo` depending on it can actually memoize. */
const NO_HOLES: HoleResult[] = [];
/** The match is not as this screen had it, and it cannot tell whose press that was: it may be this desk's own (Golf's words, 25 Dec 2026). */
const CHANGED_SINCE = "The match has been changed since, so the club’s card is shown.";

/**
 * A save that was not taken: whose match, which of its cards (or Clear, where it was played, or a press that signs it off),
 * what was said (with "press it again" where it says so), and whether it is known not to be stored. `match`: what was sent
 * of the match, and the press that sent it.
 */
type FailedSave = {
  id: string;
  part: "holes" | "result" | Slot | "clear" | "venue" | "press";
  match?: { sent: MatchCard; press: MatchPress };
  raw: string;
  refused: boolean;
};
/** The order a save goes with, last of what its action is told; nothing at all where there is none. */
const inOrder = (order: SaveFrom | undefined): [] | [SaveFrom] => (order ? [order] : []);
/** Where on the card a press was, so its answer is said there. "save" is the card's own line, for a score or a result sent. */
type NoteAt = "card" | "save" | "review" | "foot" | "venue";

/**
 * The review status a LABEL should read. On a round nobody reviews it is
 * "confirmed" for display — a finished match reads "Final", never "Awaiting
 * approval" — while the stored value is untouched, so nothing is locked. A
 * dispute somebody did raise is still shown as one.
 */
export function reviewedStatus(stored: string, reviews: boolean): string {
  if (reviews || stored === "disputed") return stored;
  return "confirmed";
}

function statusOf(holes: HoleResult[], wentOff: number, confirmStatus: string): { tag: string; tagClass: string } {
  const key = matchStatusKey({
    complete: matchIsOver(holes, storedMatchStart(holes, wentOff)),
    started: holes.some((h) => h !== null),
    confirmStatus,
  });
  return { tag: STATUS_LABEL[key], tagClass: TAG_CLASS[key] };
}

function sum(arr: number[], from: number, to: number): number {
  let t = 0;
  for (let i = from; i < to; i += 1) t += arr[i] ?? 0;
  return t;
}

/** The match as this screen draws it: what every save of it says it is for, and what its kept typing carries. */
function drawnSides(m: EntryMatch): DrawnSides {
  return { ids: m.sides ?? [m.aId, m.bId], names: [m.aName, m.bName] };
}

/**
 * What one kept copy of a match holds that the club does not: a Final result, who won each hole, or one side's strokes. A score
 * put back over one sent and never answered for was entered here too (`waitingOnTheCopy`). Null: nothing.
 */
function heldOnTheCopy(kept: KeptTyping<KeptCell>, part: string, was: PairNames | null, firstHole: number, holes: number): SentPress | null {
  if (part === "result") {
    const back = resultFromCells(kept.cells, holes);
    return back && { kind: "result", winner: back.result.winner, margin: back.result.margin };
  }
  const typed = waitingOnTheCopy(kept).map((i) => ({ hole: holeNumber(i, firstHole), cell: kept.cells[i] ?? null }));
  if (typed.length === 0) return null;
  if (part === "holes") return { kind: "holes", changed: typed.map(({ hole, cell }) => ({ hole, won: cell === "A" || cell === "B" || cell === "H" ? cell : null })) };
  const strokes = (cell: KeptCell): CardCell => (typeof cell === "number" || cell === "P" ? cell : null);
  return { kind: "strokes", whose: was ? (part === "A" ? was.a : was.b) : null, changed: typed.map(({ hole, cell }) => ({ hole, strokes: strokes(cell) })) };
}

/**
 * A MATCH DRAWN AGAIN WHILE THIS SCREEN IS OPEN IS ANOTHER MATCH (n13, 23 Dec 2026). The screen holds each match's card under
 * the match's id, and Draw again keeps the id: drawn again in place, it would show the old pair's holes under the new names
 * and send them as theirs. So it starts over when a match it is showing gets other sides. What was typed and not saved is on
 * the device with the pair it was for, and `found` below says it or puts it back.
 */
export function ScoreEntryClient(props: Omit<Parameters<typeof EntryScreen>[0], "lastOpened">) {
  const lastOpened = useRef("");
  const now: Record<string, string> = Object.fromEntries(props.matches.map((m) => [m.id, drawnSides(m).ids.join("|")]));
  const [shown, setShown] = useState({ pairs: now, turn: 0 });
  const redrawn = Object.keys(now).some((id) => id in shown.pairs && shown.pairs[id] !== now[id]);
  if (redrawn || Object.keys(now).some((id) => !(id in shown.pairs))) {
    setShown({ pairs: { ...shown.pairs, ...now }, turn: shown.turn + (redrawn ? 1 : 0) });
  }
  return <EntryScreen key={shown.turn} {...props} lastOpened={lastOpened} />;
}

function EntryScreen({
  lastOpened,
  matches,
  format = "Match Play",
  isStaff = false,
  hideHeader = false,
  room = false,
  readOnlyBecause = "",
  pars: parsProp = [],
  yards: yardsProp = [],
  strokeIndex: strokeIndexProp = [],
  netMode = false,
  scoreInput = "",
  courseKnown = true,
  isAdmin = false,
  reviews = true,
  venues = [],
  openCourse = false,
  playedAtOnlyOpen = false,
  courseLibrary = [],
  firstHole: firstHoleProp = 1,
  casual = false,
  meId,
}: {
  /** The match last opened here, so the screen starts over on it rather than on the first of the list. */
  lastOpened: { current: string };
  /**
   * A CASUAL ROUND'S MATCH (2026-10-06): one match, on the round's one screen.
   * No list of one match to pick from, no flight-and-round label, no chooser
   * of how to write it down at the top of the card (it is a link at the foot),
   * no gross/net chip and no course line — the screen's own heading says what
   * is played and where. Opens on the hole, the full card a tap away.
   */
  casual?: boolean;
  /** The person holding the phone, for the mic's "me". See `HoleByHoleCard`. */
  meId?: string;
  /** The course's number for the first hole on the round's card — 10 on a back nine. */
  firstHole?: number;
  matches: EntryMatch[];
  /** The round's format. Only match play can be written down three ways. */
  format?: string;
  isStaff?: boolean;
  hideHeader?: boolean;
  /** The card in the new look (`EntryRoom`). */
  room?: boolean;
  /** Why nothing can be saved here, for the card's foot: the tournament is completed. */
  readOnlyBecause?: string;
  pars?: number[];
  yards?: number[];
  strokeIndex?: number[];
  netMode?: boolean;
  /**
   * The round's `scoreInput` — the committee's override for how scores are
   * recorded, or "" where they have said nothing and the format decides.
   */
  scoreInput?: string;
  /** Whether real par/stroke-index data backs this event. False for a league
   *  with no fixed venue, where scorecard entry can't be offered yet. */
  courseKnown?: boolean;
  /** Organizer, as opposed to assistant. Only they may reopen a result. */
  isAdmin?: boolean;
  /**
   * Whether a result is put up for review at all — false on a casual round
   * (`reviewsScores`). Then a finished match reads "Final", and there is no
   * Confirm, Dispute or Reopen: nobody is there to accept it, and the scores
   * stay editable because nothing was ever locked.
   */
  reviews?: boolean;
  /** Courses this tournament may be played on. More than one turns on the
   *  per-match venue picker. */
  venues?: Array<{ id: string; name: string; cardNote?: PickedCardNote | null }>;
  /** No fixed venue: each match names its own before it can be scored. */
  openCourse?: boolean;
  /** The redesigned Score entry asks "Played at" only for an open course (`scoreEntryAsksWhere`). Optional in the type because the old render tests build this without it and may not be edited; `EntryModes` always says. */
  playedAtOnlyOpen?: boolean;
  courseLibrary?: VenueCourse[];
}) {
  // Written the club's way, from the same context its currency comes from —
  // this card was stamped in whatever locale the scorer's phone was set to.
  const { locale } = useFormatting();
  // Yards or metres — the round's course's unit, from the nearest provider.
  const distance = useDistanceWords();
  /**
   * Whether this is the browser, after hydration. The "Entered … · Sep 26"
   * stamp is formatted in UTC until then, so the server's HTML and the first
   * client render agree whatever zone each is in; see `when` in MessagesClient
   * for the midnight mismatch this avoids.
   */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  /**
   * THE FULL SCORECARD ONE HOLE AT A TIME, ON A PHONE (2026-10-04).
   *
   * A match with skins on it needs every stroke, so its only entry was an
   * eighteen-column grid — at 393px, holes 1 to 5 visible, small boxes, scroll
   * sideways to find the hole you are standing on. A stroke round has had the
   * hole-by-hole card for this since it was built: big targets, both players on
   * the hole. Same card here, writing through the same `applyStroke` the grid
   * does, so the match, the derived holes and the save are untouched.
   *
   * Server-rendered as the grid and switched on mount, for the hydration reason
   * StrokePlayEntry gives.
   */
  const [cardView, setCardView] = useState<"hole" | "card">(casual ? "hole" : "card");
  /** The one match of a casual round — see `casual`. */
  const soleCasualMatch = casual && matches.length === 1;
  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setCardView("hole");
  }, []);
  const [statusById, setStatusById] = useState<Record<string, string>>(() =>
    Object.fromEntries(matches.map((m) => [m.id, m.status])),
  );
  const setStatus = (id: string, s: string) => setStatusById((prev) => ({ ...prev, [id]: s }));
  /**
   * THE CONFIRMATION THIS SCREEN HAS SHOWN, by match (Golf Product Lead, 27 Dec 2026; `domain/confirmation-seen.ts`): the result it
   * drew as Confirmed, confirmed itself, or was told of by the club. Every save of a match's holes or its Final result says it, or
   * that there is none, and over one this screen has not shown the club writes nothing and the desk is asked. Not a score: nothing
   * is drawn from it. A tap puts the badge to "Pending confirmation" before the club answers, and this is still what was seen.
   */
  const [confirmedShown] = useState(
    () => new Map<string, ConfirmationSeen>(matches.filter((m) => m.status === "confirmed").map((m) => [m.id, { card: m.holes, forfeitedBy: m.forfeitedBy ?? "" }])),
  );
  const confirmationOf = (id: string): ConfirmationSeen | "none" => confirmedShown.get(id) ?? "none";
  /** The club said how a match stands: Confirmed is a confirmation this screen shows from now on, and anything else is none. */
  const heardStanding = (id: string, held: HeldMatch) => {
    setStatus(id, held.scoreStatus);
    if (held.scoreStatus === "confirmed") confirmedShown.set(id, { card: holesIn(held.holes), forfeitedBy: held.forfeitedBy });
    else confirmedShown.delete(id);
  };
  /**
   * The questions the desk is asked, and the way to answer one. The save that was refused waits for the answer: Keep ends it with
   * nothing sent, and the club's card is drawn; Change it sends it again, saying which confirmation the yes is for.
   *
   * ONE AFTER THE OTHER, IN THE ORDER PRESSED, AND NONE IS EVER ANSWERED FOR THE PERSON (Golf Product Lead, 28 Dec 2026). The
   * first box is drawn; a question about another match waits behind it and opens when that one is answered. The club answers
   * the saves in the order they were sent, so the order asked is the order pressed. One question a match: a second hole of the
   * match pressed while its question waits is asked in the same box, in the club's latest lines (they are of the whole card, so
   * they name both holes), and one answer is given to every save of that match that waits.
   */
  const [confirmedAsks, setConfirmedAsks] = useState<{ id: string; match: string; said: string[]; answers: ((change: boolean) => void)[] }[]>([]);
  const changeConfirmed = (id: string, match: string, asked: ConfirmedUnseen) =>
    new Promise<boolean>((resolve) => {
      setConfirmedAsks((open) =>
        open.some((ask) => ask.id === id)
          ? open.map((ask) => (ask.id === id ? { ...ask, said: asked.said, answers: [...ask.answers, resolve] } : ask))
          : [...open, { id, match, said: asked.said, answers: [resolve] }],
      );
    });
  const confirmedAsk = confirmedAsks.length > 0 ? confirmedAsks[0] : null;
  const answerConfirmed = (change: boolean) => {
    if (!confirmedAsk) return;
    const { id, answers } = confirmedAsk;
    for (const answer of answers) answer(change);
    setConfirmedAsks((open) => open.filter((ask) => ask.id !== id));
  };
  /** The match two cards make, by this round's strokes. */
  const worksOf = (m: EntryMatch): Works => (a, b) => {
    const index = m.strokeIndex?.length ? m.strokeIndex : strokeIndexProp;
    const size = m.holes.length || 18;
    return deriveNetHoles(a, b, netMode ? m.aHandicap : 0, netMode ? m.bHandicap : 0, index.length ? index : new Array(size).fill(18));
  };
  /**
   * EVERY MATCH AS THIS SCREEN HAS IT (19 Dec 2026): what is shown, what is waiting, what the club holds or may hold. All of
   * it is `domain/match-save.ts`'s to change, and it is written in ONE place, `happened`: a press, an answer or a copy kept on
   * this device says what happened, and `nextMatch` says what there is after it. Clear, a change of course, a refused stroke
   * and a reload each wrote some of it themselves, and each of them lost somebody's score
   * (`score-entry-writes-a-match-in-one-place.test.ts`).
   *
   * `latest` is the match at this instant, whether or not React has drawn it: two taps inside one drawing both started from
   * the same card, and the second wrote the first one's hole away, here and in the database. `drawn` is the same, to draw.
   */
  const opened = (m: EntryMatch): MatchNow =>
    matchAtStart({ holes: m.holes, result: typedResultOf(m.holes, m.resultOnly), A: m.aStrokes, B: m.bStrokes, kept: m.kept });
  const [drawn, setDrawn] = useState<Record<string, MatchNow>>(() => Object.fromEntries(matches.map((m) => [m.id, opened(m)])));
  const latest = useRef(drawn);
  const nowOf = (m: EntryMatch): MatchNow => latest.current[m.id] ?? opened(m);
  /** The order of the presses on each match (`domain/match-presses.ts`): numbered in the handler of each press, from the numbers the match above was drawn with. */
  const pressesFrom = (m: EntryMatch) => pressesOnAMatch({ holes: m.holes.length || 18, writeNo: m.writeNo, cards: { A: m.aWriteNo, B: m.bWriteNo } });
  const [orders] = useState(() => new Map(matches.map((m) => [m.id, pressesFrom(m)] as const)));
  const pressesOf = (m: EntryMatch): PressesOnAMatch => {
    const known = orders.get(m.id) ?? pressesFrom(m);
    orders.set(m.id, known);
    return known;
  };
  // After every drawing of this screen: what an answer drew is there to be read from now.
  useLayoutEffect(() => orders.forEach((order) => order.onScreen()));
  /** The result on this screen, for a press that judges it: what is signed, or disputed, is that one (`match-started-from.ts`). */
  const resultShown = (m: EntryMatch): SeenResult => ({ card: nowOf(m).shown.card, forfeitedBy: m.forfeitedBy ?? "" });
  const versusOf = (m: EntryMatch) => `${m.aName} v ${m.bName}`;
  const firstHoleOf = (m: EntryMatch) => (m.pars?.length ? m.firstHole ?? 1 : firstHoleProp);
  const resultSaid = (m: EntryMatch, { winner: by, margin: score }: TypedResult) => (by === "H" ? "halved" : `${by === "A" ? m.aName : m.bName} won ${score}`);
  /** Who won each hole, by name, and the ones of them that the club's card does not have. */
  const holesWon = (m: EntryMatch, cells: readonly KeptCell[], club: readonly KeptCell[]) => {
    const won = cells.map((c) => (c === "A" ? m.aName : c === "B" ? m.bName : c === "H" ? "halved" : null));
    return { won, holes: notAtTheClub(cells, club).filter((i) => won[i] !== null) };
  };
  /** What was entered here and has been taken off the screen without the club having it, by match: said until that match is entered again. */
  const [takenOff, setTakenOff] = useState<Record<string, string>>({});
  /**
   * The matches whose Final result this screen was showing, and an answer said the club holds none (`Gone`, "cleared"). Said where the
   * press was, in the words every screen has for it (`RESULT_TAKEN_OFF`), and in place of "Saved".
   *
   * IT STANDS WHILE THAT MATCH IS THE ONE OPEN AND THE CLUB'S COPY OF IT IS BLANK (Golf Product Lead, 24 Dec 2026): scores typed do not
   * put it away, for the match has no result still. Four things do: the club's match has a hole or a result again, whoever entered
   * it, a concession included; a hole tapped, a result or this desk's own Clear on it (`happened`); a press on another match
   * (`pressStarts`); a reload. A concession taken back does not bring it back: she was told once.
   */
  const [clearedOff, setClearedOff] = useState<string[]>([]);
  const offNoMore = (id: string) => setClearedOff((prev) => prev.filter((one) => one !== id));
  /** `overCleared`: the same answer said the result under it was cleared, so the hole is no missing one (Golf's words, 24 Dec 2026). */
  const takenOffWords = (m: EntryMatch, { match, why }: Gone, club: HoleResult[], overCleared: boolean): string => {
    const because =
      why === "moved"
        ? "The course for this match was changed, so its result was worked out again from the two cards."
        : CHANGED_SINCE;
    // Not "is not at the club": strokes refused do not say whether they came before that result or after it.
    if (match.result) return `${versusOf(m)}: the final result that was on this screen (${resultSaid(m, match.result)}) has been taken off it. ${because} Enter the result again if it still stands.`;
    const { won, holes } = holesWon(m, match.card, club);
    const had = holes.map((i) => `hole ${holeNumber(i, firstHoleOf(m))}: ${won[i]}`).join(", ");
    if (overCleared) {
      const notEntered =
        holes.length === 1
          ? "It was not entered, because the result it was tapped over has been taken off the match. Tap it again"
          : "They were not entered, because the result they were tapped over has been taken off the match. Tap them again";
      return `${versusOf(m)}: this screen had ${had}. ${notEntered} only if this match is being scored hole by hole.`;
    }
    return `${versusOf(m)}: ${had ? `this screen had ${had}. ` : ""}${because} Tap again anything that is missing.`;
  };
  /** What a press that was taken says, where it is more than "Saved". One that was not is in `failures`, in the server's
   *  words: an action that REFUSED is not an outage, and "check your connection" would send the scorer looking for the
   *  wrong problem. */
  const [saveNote, setSaveNote] = useState("");
  /** Something happened to a match. The only place that writes one, and what it says has to be said is said. */
  const happened = (m: EntryMatch, event: MatchEvent): MatchStep => {
    const was = nowOf(m);
    const step = nextMatch(nowOf(m), event, worksOf(m));
    pressesOf(m).drawn(event, was, step.next);
    latest.current = { ...latest.current, [m.id]: step.next };
    setDrawn(latest.current);
    const { theirs, refused } = step;
    const cleared = step.gone.some(({ why }) => why === "cleared");
    const enteredAnew = !refused && (event.is === "tap" || event.is === "result" || (event.is === "cleared" && event.answer === "saved"));
    // A concession is a result, and its holes do not say so.
    const conceded = "match" in event && event.match !== undefined && "forfeitedBy" in event.match && event.match.forfeitedBy !== "";
    if (enteredAnew || conceded || step.next.held.card.some((h) => h !== null)) offNoMore(m.id);
    else if (cleared) setClearedOff((prev) => [...prev.filter((id) => id !== m.id), m.id]);
    const gone = step.gone.filter(({ why }) => why !== "cleared");
    if (theirs) setSaveNote(`${versusOf(m)}: somebody else entered this match first, and what they entered is shown now. If it is wrong, correct it here.`);
    const entered = event.is === "tap" || event.is === "result" || event.is === "strokes";
    const late = `${m.id}:late`;
    if (entered && refused) {
      setTakenOff((prev) => ({ ...prev, [late]: `${versusOf(m)} was being changed when that score came, so it was not entered. Enter it again.` }));
    } else if (entered || gone.length > 0 || event.is === "cleared") {
      setTakenOff((prev) => {
        const next = { ...prev };
        if (entered) delete next[late];
        if (enteredAnew) delete next[m.id];
        if (gone.length > 0) next[m.id] = gone.map((one) => takenOffWords(m, one, step.next.held.card, cleared)).join(" ");
        return next;
      });
    }
    return step;
  };
  /**
   * One at a time, in the order pressed: each side's card names the card the one before it left, so two taps on a hole cannot
   * refuse each other, and a Clear or a change of course lands after every stroke typed before it. One that failed does not
   * stall the ones behind it.
   */
  const sideChain = useRef<Promise<unknown>>(Promise.resolve());
  /**
   * What stands in that line: how many turns are not over yet, and THE ONE SAVE THAT WAITS FOR EACH SIDE, by match and side (QA, 26 Dec 2026).
   * A save sends the card as it is when it leaves, so one that waits speaks for every score typed on that side before it goes: 36 scores
   * typed at once were 36 saves, and "Saving…" stood for half a minute. One that has left, or that has nothing ahead of it, waits for nothing.
   * No score is typed after a Clear or a change of course and goes before it: the match takes none until those are answered (`shut`).
   */
  const [line] = useState(() => ({ turns: 0, waiting: new Map<string, { m: EntryMatch; concession: string }>() }));
  const inTurn = <T,>(run: () => Promise<T>): Promise<T> => {
    line.turns += 1;
    const turn = sideChain.current.then(run, run);
    const over = () => void (line.turns -= 1);
    sideChain.current = turn.then(over, over);
    return turn;
  };

  /**
   * WHAT IS TYPED AND NOT SAVED STAYS ON THIS DEVICE (`useKeptTyping`), and is back on the screen after a reload: each
   * side's card, a match kept hole by hole once a hole is tapped here, and a Final result. Nothing is sent by itself. A
   * match the club has finished with, or scored differently since, is not put back over: what was entered is said instead.
   *
   * WAITING IS ASKED OF THE ANSWERS, NOT ONLY OF THE CARDS (19 Dec 2026): a save with its answer lost may be at the club, so
   * a hole it carried and the scorer has taken off since is still waiting, with the button that sends it.
   */
  const [notPutBack, setNotPutBack] = useState("");
  /**
   * TYPING KEPT FOR A PAIR NO LONGER IN THE MATCH, said by match id until the person presses Got it. The copy on the device is
   * the only place those figures are, and it is kept under the match's id: until the press the card takes no typing, or one
   * key for the new pair would be written over it.
   */
  const [forAnOldPair, setForAnOldPair] = useState<Record<string, string[]>>({});
  /** The four copies one match can have on this device: each side's strokes, the holes tapped, and a Final result. */
  const idsOf = (m: EntryMatch) => [`${m.id}:A`, `${m.id}:B`, `${m.id}:holes`, `${m.id}:result`];
  /** The two sides this screen drew for a match: every save says them, and one for a match drawn again since is refused in words. */
  const seenOf = (m: EntryMatch): Sides | undefined => pairDrawn(drawnSides(m));
  const typedFor = (m: EntryMatch): { seen?: Sides; names?: readonly [string, string] } => {
    const seen = seenOf(m);
    return seen ? { seen, names: drawnSides(m).names } : {};
  };
  const { notSaved, kept, keepNow } = useKeptTyping<KeptCell>({
    stageId: "match",
    ids: matches.flatMap(idsOf),
    held: matches.filter((m) => forAnOldPair[m.id]).flatMap(idsOf),
    cards: matches.flatMap((m) => keptOfMatch(drawn[m.id] ?? opened(m)).map(({ part, ...card }) => ({ id: `${m.id}:${part}`, ...card, ...typedFor(m) }))),
    found: (copies) => {
      const said: string[] = [];
      const old: Record<string, { match: EntryMatch; was: PairNames | null; held: SentPress[] }[]> = {};
      for (const copy of copies) {
        const at = copy.id.lastIndexOf(":");
        const m = matches.find((x) => x.id === copy.id.slice(0, at));
        const part = copy.id.slice(at + 1);
        if (!m) continue;
        const from = firstHoleOf(m);
        const settled = !!m.forfeitedBy || m.status === "confirmed" || m.status === "auto-confirmed";
        const finished = "The result is final, so the club’s card is shown.";
        // Asked before anything is laid on the card: typed for a pair no longer in it, it is said and not put back.
        if (!queuedForThisDraw(copy.kept, { sides: drawnSides(m), drawnAgain: !!m.drawnAgain })) {
          const was = namesOnTheCopy(copy.kept);
          const held = heldOnTheCopy(copy.kept, part, was, from, m.holes.length || 18);
          if (!held) continue;
          const pairs = (old[m.id] ??= []);
          const same = pairs.find((p) => p.was?.a === was?.a && p.was?.b === was?.b);
          if (same) same.held.push(held);
          else pairs.push({ match: m, was, held: [held] });
          continue;
        }
        // Pressed after it was entered, so it is the last thing anybody asked for, whether or not it reached the club.
        const asked = "You pressed Clear after that, so it was not put back.";
        if (part === "holes") {
          // Nobody played the holes a Final result is written out in: one tapped over it went without a word where the two agreed.
          const overResult = typedResultOf(m.holes, m.resultOnly) !== null;
          const club = overResult ? [] : m.holes;
          const back = sinceTheClear<KeptCell>(copy.kept, club, m.holes.length);
          const before = holesWon(m, copy.kept.cells, club);
          const cleared = back.asked.filter((i) => before.won[i] != null);
          if (cleared.length > 0) said.push(notPutBackWords(versusOf(m), cleared, before.won, from, `${asked} Tap again anything that is missing.`));
          const { won, holes } = holesWon(m, back.cells, club);
          const fate = recoveredMatchCard(back.cells as string[], m.holes, m.holes.length, back.read as string[]);
          if (overResult ? holes.length === 0 : fate === "drop") continue;
          if (settled || overResult || fate === "conflict") {
            const since = overResult ? "The club holds a final result for this match, so that is shown." : CHANGED_SINCE;
            said.push(notPutBackWords(versusOf(m), holes, won, from, settled ? finished : `${since} Tap again anything that is missing.`));
            continue;
          }
          const card = Array.from({ length: m.holes.length }, (_, i) => (back.cells[i] ?? null) as HoleResult);
          pressesOf(m).found("match");
          happened(m, { is: "kept-match", match: { card, result: null } });
          continue;
        }
        if (part === "result") {
          const back = resultFromCells(copy.kept.cells, m.holes.length || 18);
          // Landed after all, its answer lost: the club's match is the one on the screen, or the one it keeps under the scores.
          const { held } = opened(m);
          if (!back || [held, held.kept, held.laid].some((club) => club && sameMatch(back, club))) continue;
          // The match this device read, or one that a save of its own with no answer left there.
          const known = onlyOurs<KeptCell>(copy.kept.unheard ?? new Map(), [...new Array<null>(RESULT_CELLS).fill(null), ...m.holes], copy.kept.read);
          const cleared = !!copy.kept.off;
          if (settled || cleared || !known) {
            const because = cleared ? asked : CHANGED_SINCE;
            const why = settled ? finished : `${because} Enter the result again if it still stands.`;
            said.push(`${versusOf(m)}: this device had a final result not saved (${resultSaid(m, back.result)}). ${why}`);
            continue;
          }
          pressesOf(m).found("match");
          happened(m, { is: "kept-match", match: back });
          continue;
        }
        const slot = part === "A" ? "A" : "B";
        const size = m.holes.length || 18;
        const name = slot === "A" ? m.aName : m.bName;
        const club = slot === "A" ? m.aStrokes : m.bStrokes;
        const since = sinceTheClear<KeptCell>(copy.kept, club, size);
        if (since.asked.length > 0) said.push(notPutBackWords(name, since.asked, copy.kept.cells, from, `${asked} Type again anything that is missing.`));
        const back = putBack(since, club, size);
        if (!back) continue;
        if (settled) {
          if (back.holes.length > 0) said.push(notPutBackWords(name, back.holes, back.cells, from, finished));
          continue;
        }
        const { cells, read, left } = leaveChangedSince(back, club);
        if (left.length > 0) said.push(notPutBackWords(name, left, back.cells, from, "The club’s card is different there, so that is shown. Type again anything that is missing."));
        // With no hole put back as well: a score sent and not heard of can still land, so the card waits (`putBack`). Not on a hole
        // somebody else has scored since.
        const unheard = since.unheard as Unheard<number> | undefined;
        pressesOf(m).found(slot);
        happened(m, { is: "kept-side", slot, now: cells as (number | null)[], read: read as (number | null)[], unheard: unheard ? forgottenOn<number>(unheard, left) : null });
      }
      if (said.length > 0) setNotPutBack(said.join(" "));
      if (Object.keys(old).length > 0) {
        setForAnOldPair(
          Object.fromEntries(
            Object.entries(old).map(([id, pairs]) => [
              id,
              pairs.map(({ match: m, was, held }) =>
                typedForAnOldPairWords({ was, word: m.matchWord ?? matchWord(m.groupName === "Final" ? "final" : "other"), now: { a: m.aName, b: m.bName }, held }),
              ),
            ]),
          ),
        );
      }
    },
  });
  /** Read: the match lets go of its copies, which are then forgotten as every copy is, and its card opens. */
  const gotIt = (id: string) => setForAnOldPair((prev) => Object.fromEntries(Object.entries(prev).filter(([held]) => held !== id)));
  const oldTypingNote = (id: string) => (
    <DrawnAgainNote key={id} lines={forAnOldPair[id] ?? []} spoken>
      <button type="button" className="btn btn-primary touch-target" style={{ alignSelf: "flex-start" }} onClick={() => gotIt(id)}>
        Got it
      </button>
    </DrawnAgainNote>
  );
  const [selectedId, setSelectedId] = useState<string>(() => (matches.find((m) => m.id === lastOpened.current) ?? matches[0])?.id ?? "");
  const [filter, setFilter] = useState<MatchFilter>(EMPTY_FILTER);
  const [showAll, setShowAll] = useState(false);
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkNotice, setBulkNotice] = useState("");
  /** Per-match venue override, empty string meaning inherit. */
  const [courseByMatch, setCourseByMatch] = useState<Record<string, string>>(() =>
    Object.fromEntries(matches.map((m) => [m.id, m.courseId ?? ""])),
  );
  /**
   * WHICH match the venue picker has been opened on — not merely whether.
   *
   * The tournament's course is the answer for the whole field, so score entry
   * states it rather than re-asking on every match, and one click reopens the
   * question. Holding a match id rather than a boolean is what makes that
   * click apply to one pairing: a bare flag stays true as the organizer moves
   * down the field, so opening the picker once would leave every subsequent
   * match presenting its settled venue as an open question — which is the
   * behaviour this whole change exists to remove.
   */
  const [changingCourseFor, setChangingCourseFor] = useState("");
  // Unanswered stays unanswered. This used to fall back to "front", so a
  // 9-hole match — which starts as "full", the schema default — showed
  // "Front" as though somebody had chosen it, and scored against the front
  // nine while the database still recorded no answer. On a back-nine round
  // that puts every handicap stroke on a hole nobody played, and the card
  // reads perfectly normally.
  const [nineByMatch, setNineByMatch] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      matches.map((m) => [m.id, m.nine === "back" || m.nine === "front" ? m.nine : ""]),
    ),
  );
  // Lazy initializer: derived once from the round, then owned by the
  // organizer if they change it.
  const [mode, setMode] = useState<"holes" | "result" | "handicap">(() =>
    defaultEntryMode(format, netMode, courseKnown, scoreInput),
  );
  /**
   * Whether the OTHER ways of writing this match down are on screen.
   *
   * The three options came to 369px of a 1,020px match card — a third of it,
   * on every match, and this event has forty-eight. Two of the three describe
   * a shape the organizer is not using.
   *
   * The screen already argues this, one block down. The venue control says
   * "THE TOURNAMENT ALREADY DECIDED WHERE THIS IS PLAYED... this states it and
   * stops. A full picker sitting open..." — the same decision, made the other
   * way, for the same reason. This block was the odd one out on its own
   * screen.
   *
   * What stays visible is the mode ACTUALLY IN USE, with its own description
   * and a control that says it can be changed. The note above the picker asked
   * that the choice be "in front of them" rather than hidden behind a link,
   * and it still is: what has gone is the two rejected alternatives, not the
   * fact that there is a choice.
   */
  const [showModes, setShowModes] = useState(false);
  /** The match whose Clear has been pressed and not yet answered. */
  const [clearAsked, setClearAsked] = useState("");

  /**
   * Which shapes this round's format can actually be written down as.
   *
   * Only match play has three. A stroke-based round — Stableford, Skins,
   * Four-Ball — has no concept of "winning a hole", so a hole result is a
   * shape its scoring simply cannot read, and a match margin is meaningless.
   * Offering them produced entries the leaderboard silently ignored.
   *
   * The rule lives in the engine, not here, so the screen and the resolver
   * cannot disagree about what a format accepts.
   */
  /**
   * The draw, tagged with what each match is doing.
   *
   * Read from the live edit state rather than the props, so a card confirmed
   * in this session leaves the "Awaiting approval" chip immediately instead of
   * waiting for a reload — otherwise "approve the 11 shown" would keep
   * offering the ones just approved.
   */
  const tagged = useMemo(
    () =>
      matches.map((m) => {
        const holes = drawn[m.id]?.shown.card ?? m.holes;
        return {
          ...m,
          status: matchStatusKey({
            complete: matchIsOver(holes, storedMatchStart(holes, m.startHole ?? 1)),
            started: holes.some((h) => h !== null),
            confirmStatus: reviewedStatus(statusById[m.id] ?? m.status, reviews),
          }),
        };
      }),
    [matches, drawn, statusById, reviews],
  );
  const counts = useMemo(() => statusCounts(tagged), [tagged]);
  const shown = useMemo(() => filterMatches(tagged, filter), [tagged, filter]);
  const visible = useMemo(() => visibleMatches(shown, showAll), [shown, showAll]);

  const approveShown = async () => {
    setBulkPending(true);
    setBulkNotice("");
    const listed = shown.map((m) => ({ id: m.id, ...resultShown(m) }));
    const res = await inWords(() => inTurn(() => confirmMatches(listed)), { not: "Not approved", nothingTyped: true });
    setBulkPending(false);
    if (!res.ok) {
      setBulkNotice(res.error ?? "Couldn't approve those.");
      return;
    }
    // Reflect it locally too. The server revalidates, but the list is driven
    // by this component's own edit state, which a revalidate does not reset.
    // Only the ones the club signed off: one left waiting stays in the list.
    setStatusById((prev) => {
      const next = { ...prev };
      for (const id of res.approved) next[id] = "confirmed";
      for (const left of res.left) {
        if (left.is === "signed-off") next[left.id] = "confirmed";
        if (left.is === "disputed") next[left.id] = "disputed";
      }
      return next;
    });
    // Each of those is a confirmation this screen now shows, of the result it listed.
    for (const { id, card, forfeitedBy } of listed) {
      if (res.approved.includes(id) || res.left.some((left) => left.id === id && left.is === "signed-off")) confirmedShown.set(id, { card, forfeitedBy });
    }
    const named = (id: string) => {
      const m = matches.find((x) => x.id === id);
      return m ? versusOf(m) : "A match";
    };
    setBulkNotice(approvedWords(res.approved.length, res.left.map((left) => ({ match: named(left.id), left }))));
  };

  const allowed = useMemo(() => entryModesFor(format), [format]);
  const availableModes = useMemo(
    () => ENTRY_MODES.filter((m) => allowed.includes(m.domain)),
    [allowed],
  );

  // A format change can strand the selection on a mode this round no longer
  // accepts. Snapping during render rather than in an effect keeps the card
  // below from painting once against a shape it cannot score.
  const effectiveMode = availableModes.some((m) => m.key === mode)
    ? mode
    : defaultEntryMode(format, netMode, courseKnown, scoreInput);
  const activeMode = availableModes.find((m) => m.key === effectiveMode) ?? availableModes[0];
  const [winner, setWinner] = useState<Winner>("A");
  const [margin, setMargin] = useState("");
  const [ninesFor, setNinesFor] = useState<{ id: string; value: ResultOnly }>({ id: "", value: NO_NINES });
  const [listening, setListening] = useState<string | null>(null);
  /**
   * What the mic last heard. EMPTY until it has heard something; the idle
   * prompt is said where the mic is.
   *
   * The only mic on this screen is a player's STROKES on the full scorecard.
   * Who won a hole and the final result are tapped and typed, never dictated
   * (Ajay, 2026-11-09): see `match-play-is-tapped-not-dictated.test.ts`.
   */
  const [listenHint, setListenHint] = useState("");
  const recognitionRef = useRef<Dictation | null>(null);
  /** The side being spoken for, on its own match; null once nothing heard may go in (`spoken-holes.ts`). */
  const speech = useRef<{ matchId: string; slot: Slot } | null>(null);
  /** A press by hand on that card: nothing heard goes in, what a browser hands over after it was stopped included. */
  const dropSpeech = (matchId: string, slots: readonly Slot[], by: StoppedBy) => {
    const on = speech.current;
    if (on === null || on.matchId !== matchId || !slots.includes(on.slot)) return;
    speech.current = null;
    recognitionRef.current?.stop();
    setListening(null);
    setListenHint(micStoppedWords(by));
  };
  // The screen was left: what is heard after that goes nowhere.
  useEffect(
    () => () => {
      speech.current = null;
      recognitionRef.current?.stop();
    },
    [],
  );
  /** Another view of the card. What was heard on the last one is read by then; that nothing went in is said here too. */
  const show = (view: "hole" | "card") => {
    if (listening === null && !listenHint.includes(NOTHING_PUT_IN)) setListenHint("");
    setCardView(view);
  };
  /** What was said and is not on a side's card, by its match and side: until that hole is pressed, or reads it. */
  const spoken = useSpokenLeft((id) => {
    const at = id.lastIndexOf(":");
    const m = matches.find((x) => x.id === id.slice(0, at));
    return m ? nowOf(m).sides[id.slice(at + 1) === "B" ? "B" : "A"].now : [];
  });
  const entryRef = useRef<HTMLDivElement>(null);
  const [, startTransition] = useTransition();
  // This card saves on every keystroke and has no Save button, so without
  // this a failed write and a successful one look exactly the same — which
  // is how an outage that blocked every score went unnoticed until someone
  // reported it. Now the screen says which happened.
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  /**
   * What a save did to a knockout's draw (`said`, for staff alone), read after "Saved.": a card corrected in a closed round. Every answer
   * since the last time nothing was out, as one press says them: a stroke tapped while another is being saved is the same press,
   * and what the first one did has not been on the screen yet.
   */
  const [ofTheDraw, setOfTheDraw] = useState<string[]>([]);
  const drawNote = drawSaidInOnePress(ofTheDraw);
  const drawAnswered = (res: unknown) => {
    if (!res || typeof res !== "object" || !("said" in res) || typeof res.said !== "string") return;
    const said = res.said;
    setOfTheDraw((before) => [...before, said]);
  };
  /** The match as it is now, by name, where that reason was that it had been drawn again: the one press that opens it. */
  const [openAs, setOpenAs] = useState<{ note: string; name: string } | null>(null);
  /** Hears whether a refusal was for a match drawn again. Tied to its words (`failed`), so the press that answers it takes the button with it. */
  const hearOpen = (res: object) => {
    const { error, open } = res as { error?: unknown; open?: unknown };
    if (typeof error === "string" && typeof open === "string" && open) setOpenAs({ note: error, name: open });
  };
  /**
   * WHERE THE LAST PRESS WAS, so its answer is said there (2026-10-21). One
   * line under the match score answered every write — right for a hole just
   * tapped, and out of sight on a phone for Clear and Confirm/Dispute/Reopen
   * at the foot of the card: "That result has been confirmed…" came up a
   * screen away and the press looked like it did nothing.
   *
   * "save" is the card's own line, for a score or a result sent (`save`). What was not taken is said at the last press,
   * wherever that was, with everything else not taken before it (`failed`).
   */
  const [noteAt, setNoteAt] = useState<NoteAt>("card");
  /** What a change of course or nine was answered, and of which match: over the card, so its place is kept, empty, once a later press is the one answered. */
  const venueSaid = useRef<{ id: string; line: ReactNode }>({ id: "", line: null });

  /**
   * Writes still out, and whether any of them failed since the last time
   * there were none.
   *
   * "SAVED" ONLY WHEN NOTHING IS LEFT TO SAVE (2026-10-04). Every tap on a
   * match card starts a write, and each one used to set "Saved" as it
   * finished — so the FIRST of a run of taps finishing put "Saved" on the
   * screen while the rest were still queued behind it. A scorer who believed
   * it and locked the phone lost the end of the card: the casual-round e2e
   * spec, tapping a round in at the course's pace, read back 12 holes of 18.
   *
   * A FAILURE IS ONE CARD'S, AND A LATER SAVE OF THAT CARD ANSWERS IT (19 Dec 2026): every save sends the whole card, so a
   * first tap that failed and a second that landed leave nothing to send. The failure is kept by its card until then, and
   * what it says to press is worked out where it is drawn (`failedWords`).
   *
   * EVERY ONE NOT TAKEN IS SAID, AND WHOSE IT IS: only the last was, so a score refused just before another was never
   * mentioned. Every press of this screen that waits for an answer is counted here, so none of them says "Saved" over another.
   */
  const outstanding = useRef(0);
  const failures = useRef(new Map<string, FailedSave>());
  const [failed, setFailed] = useState<FailedSave[]>([]);
  /** `joins`: a score that goes with a save already waiting, which is counted. The press is said all the same. */
  const pressStarts = (at: NoteAt, joins = false) => {
    if (outstanding.current === 0) {
      failures.current.clear();
      setOfTheDraw([]);
      // She has left any other match, and was told. With a save still out nothing is dropped: its answer may be the first to say it.
      setClearedOff((prev) => prev.filter((id) => id === selectedId));
    }
    if (!joins) outstanding.current += 1;
    setNoteAt(at);
    setSaveState("saving");
    setSaveNote("");
  };
  /** One of the presses still out is done; the last of them says how they all went. Every save ends here: it is above them all. */
  const oneFinished = (nothingToSay = false) => {
    outstanding.current -= 1;
    if (outstanding.current > 0) return;
    const all = [...failures.current.values()];
    setFailed(all);
    // `nothingToSay`: the desk was asked and kept the confirmed result. Nothing was saved and nothing is missing, so neither is said.
    setSaveState(all.length > 0 ? "failed" : nothingToSay ? "idle" : "saved");
  };
  /** Confirm, Dispute, Reopen or a concession the server said no to, in its words. A second press of one answers the first. */
  const pressRefused = (id: string, raw: string, refused = true) => {
    failures.current.set(`${id}:press`, { id, part: "press", raw: raw || CANNOT_TELL_WHY, refused });
  };
  /** One whose answer was thrown: the server's reason, no signal, or that nobody can tell which. Never "check your connection" over a refusal. */
  const failedBecause = (id: string, err: unknown, fault = "") => {
    const refusal = refusedOnPurpose(err);
    pressRefused(id, refusal || (noSignal(err) ? NO_SIGNAL_PRESS_AGAIN : fault), refusal !== "");
  };
  const signOffStarts = (at: NoteAt, id: string) => {
    pressStarts(at);
    failures.current.delete(`${id}:press`);
  };

  /**
   * Run a write and report how it went. `onOutcome` hears whether the server
   * took it ("saved"), refused it in words ("refused": not stored), or the answer
   * never came back ("lost": no signal, a lost reply — it may be stored).
   *
   * `of` is the card it was: the match's holes, its Final result, or one side's strokes. A match's holes and its result are
   * one card: each replaces the other. Clear and a change of course are saves too: they replace the whole of it.
   *
   * `run` is handed the way to say an answer that was not its last: a card refused for one hole, whose others then went (`saveSide`).
   */
  const save = (run: (alsoSaid: (res: unknown) => void) => Promise<unknown>, of: Pick<FailedSave, "id" | "part" | "match">, onOutcome?: (outcome: SaveAnswer) => void, at: NoteAt = "save") => {
    pressStarts(at);
    const holesCard = `${of.id}:holes`;
    const card = of.part === "result" ? holesCard : `${of.id}:${of.part}`;
    const notTaken = (raw: string, refused: boolean, key: string = card) => {
      failures.current.delete(key);
      failures.current.set(key, { ...of, raw, refused });
    };
    /** No answer came: what a person presses next, which after a change of course is the list it was chosen in. */
    const lostWords = (err: unknown) => {
      if (of.part === "venue") return noSignal(err) ? NO_SIGNAL_CHOOSE_AGAIN : CANNOT_TELL_WHY;
      if (of.part === "clear") return CLEAR_ANSWER_LOST;
      return noSignal(err) ? `That ${of.part === "result" ? "result" : "score"} is ${NO_SIGNAL_WORDS} Press it again when the signal is back.` : CANNOT_TELL_WHY;
    };
    let keptAsConfirmed = false;
    const answered = (res: unknown): SaveAnswer => {
      // ASKED, AND THE DESK KEPT THE CONFIRMED RESULT (Golf Product Lead, 28 Dec 2026): no "... Nothing was saved." is left. The
      // person was asked and answered, and a not-saved line after that reads as a fault still to be dealt with. Whatever was said
      // of this card before is answered too: the screen now shows the club's card, and nothing of it waits.
      if (res && typeof res === "object" && "keptConfirmed" in res && res.keptConfirmed === true) {
        failures.current.delete(card);
        keptAsConfirmed = true;
        return "refused";
      }
      // A write that REFUSED in words (a match changed elsewhere since this
      // screen loaded it) is said as it was given, not as an outage.
      if (res && typeof res === "object" && "ok" in res && res.ok === false) {
        const error = "error" in res && typeof res.error === "string" ? res.error : "";
        // One that brought the club's card has changed what is on this screen: a later save goes over that, and does not unsay it.
        notTaken(error || (of.part === "venue" ? "Couldn't change where this match was played." : CANNOT_TELL_WHY), true, "theirs" in res ? `${card}:${failures.current.size}` : card);
        hearOpen(res);
        return "refused";
      }
      failures.current.delete(card);
      drawAnswered(res);
      // The club works the match out from the two cards, so what was tapped before is not waiting on anything. A result it
      // refused is another matter: that is off the screen, and nothing but these words says so.
      const match = failures.current.get(holesCard);
      if ((of.part === "A" || of.part === "B") && !(match?.part === "result" && match.refused)) failures.current.delete(holesCard);
      return "saved";
    };
    startTransition(async () => {
      try {
        const outcome = answered(await run(answered));
        onOutcome?.(outcome);
      } catch (err) {
        // Deliberately sticky: the entered value is still on screen and is
        // *not* stored, and clearing that warning on a timer would hide it.
        // Refused on purpose, and said so: another event open in this browser, a match that is gone, a sign-off. Not stored, for certain.
        const refusal = refusedOnPurpose(err);
        notTaken(refusal || lostWords(err), refusal !== "");
        onOutcome?.(refusal ? "refused" : "lost");
      } finally {
        oneFinished(keptAsConfirmed);
      }
    });
  };

  /**
   * WHERE THIS MATCH WAS PLAYED, which is a score edit wearing a dropdown.
   *
   * The venue decides par and stroke index, so it decides the result. Both
   * call sites used to be `void setMatchCourse(...)`: a refusal — somebody
   * else's match, a course outside the club's library, an event where the
   * organizer enters the scores — threw the answer away, and the select went
   * on showing a venue the server had rejected. The screen then disagreed
   * with the card underneath it and said nothing.
   *
   * So it reports like every other write here, and puts the dropdown back.
   * The server works the match again from its saved cards, over whatever is on
   * this screen: so it goes after every stroke typed before it, and nothing is
   * entered on this match until it is answered (`shut`).
   */
  const saveVenue = (m: EntryMatch, courseId: string | null, nine: string, undo: () => void) => {
    if (happened(m, { is: "shut" }).refused) {
      undo();
      return;
    }
    venueSaid.current = { id: m.id, line: null };
    let reworked: HoleResult[] | null = null;
    const run = async () => {
      const res = await setMatchCourse(m.id, courseId, nine);
      if (res.ok) reworked = res.reworked ?? null;
      return res;
    };
    save(
      () => inTurn(run),
      { id: m.id, part: "venue" },
      (answer) => {
        // Worked again from its saved cards: this screen drew the holes from its own copy, which is the old course's.
        happened(m, { is: "moved", reworked });
        // The old venue goes back in the list, so nothing chosen is still there to press.
        if (answer !== "saved") undo();
        if (!reworked) return;
        pressesOf(m).courseChanged();
        setStatus(m.id, "pending");
        setSaveNote("Saved. The result was worked out again from the two cards.");
      },
      "venue",
    );
  };

  // Whenever the card is stacked under the list rather than beside it, jump to
  // it — otherwise picking a match silently changes something off-screen.
  //
  // 900px is the breakpoint in design-system.css where .entry-grid drops to one
  // column, and the two have to agree. They didn't: this said 820, so between
  // 821 and 900 the layout stacked but nothing scrolled, and the screen looked
  // completely unresponsive to a click.
  const openMatch = (id: string) => {
    // A result typed for one match is not the next one's (H9 F2, 13 Dec 2026): "3&2" stayed in the box under new names.
    if (id !== selectedId) {
      setWinner("A");
      setMargin("");
    }
    setSelectedId(id);
    lastOpened.current = id;
    if (typeof window !== "undefined" && window.innerWidth <= ENTRY_STACK_WIDTH) {
      requestAnimationFrame(() =>
        entryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  };

  useOpenedOnEntry(({ what, id }) => {
    if (what !== "match" || !matches.some((m) => m.id === id)) return false;
    openMatch(id);
    bringToTop(() => entryRef.current);
    return true;
  });

  const active = matches.find((m) => m.id === selectedId);

  /**
   * What to CALL the two players on this screen.
   *
   * First names, until the two players share one — which in a society is
   * ordinary rather than exotic. This screen labelled both sides by first
   * name alone, so a match between two Daves drew a legend reading "Dave" and
   * "Dave" against two colours, and a result line saying "Dave 3 up".
   *
   * `distinctLabels` widens only the names that clash, and only as far as it
   * takes, so every ordinary match is untouched.
   */
  const [aLabel, bLabel] = useMemo(
    () => (active ? distinctLabels([active.aName, active.bName]) : ["", ""]),
    [active],
  );
  /** Who gave the match up, for the sentence under the card. Two Daves read "Dave S." and "Dave T.", and a sentence has its own full stop: written out there. */
  const aGave = active?.forfeitedBy === active?.aId;
  const gaveLabel = aGave ? aLabel : bLabel;
  const whoGave = gaveLabel.endsWith(".") ? (aGave ? active?.aName : active?.bName) : gaveLabel;
  /**
   * The same two names at two characters, for the hole picker's columns.
   *
   * Through `distinctLabels` again, with `initials` as the base, so a clash
   * widens rather than printing the same two letters against two people — the
   * one failure that would be worse than the "A" and "B" this replaces.
   */
  const [aInitials, bInitials] = useMemo(
    () => (active ? distinctLabels([active.aName, active.bName], initials) : ["", ""]),
    [active],
  );
  // The selected match's own card wins over the round-level one: in a league
  // with no fixed venue every pairing may be somewhere different.
  const pars = active?.pars?.length ? active.pars : parsProp;
  const yards = active?.yards?.length ? active.yards : yardsProp;
  const strokeIndex = active?.strokeIndex?.length ? active.strokeIndex : strokeIndexProp;
  // The course's number for the first hole of THIS match's card — 10 on a back nine.
  const firstHole = active?.pars?.length ? active.firstHole ?? 1 : firstHoleProp;
  // `NO_HOLES`, not a fresh `[]`. The fallback allocated a new array on every
  // render, so `resolveMatch` re-ran on every render of a screen that is used
  // hole by hole on a phone — the standing lint warning, and it was right.
  const holes = active ? drawn[active.id]?.shown.card ?? active.holes : NO_HOLES;
  // Read from the hole its group went off (the tee sheet), as every board reads it.
  const wentOff = active?.startHole ?? 1;
  const resolution = useMemo(() => resolveMatch(holes, storedMatchStart(holes, wentOff)), [holes, wentOff]);
  /**
   * A FINAL RESULT HAS NO HOLE CARD (QS2; the Golf Pro, 9 Dec 2026). The result
   * above still reads from the stored card ("Final", "zz-Ann won 2 UP"); the
   * grid a scorer reads and taps from is blank, so a partial correction can
   * never turn the invented holes into a real card (`cardToTapFrom`).
   */
  const phonedIn = !!active && (drawn[active.id] ?? opened(active)).shown.result !== null;
  const cardHoles = useMemo(() => cardToTapFrom(holes, phonedIn), [holes, phonedIn]);
  const activeStatus = active ? statusById[active.id] ?? active.status : "pending";
  const totalHoles = holes.length || 18;
  const isEighteen = totalHoles > 9;
  const front = Array.from({ length: Math.min(9, totalHoles) }, (_, i) => i);
  const back = isEighteen ? Array.from({ length: totalHoles - 9 }, (_, i) => i + 9) : [];

  // Above the early return, and unconditional. It used to sit below, so a
  // round with no matches skipped this hook and React saw a different hook
  // order between renders — a crash the type checker cannot see and no test
  // exercised, because every fixture had at least one match.
  //
  // Handicap strokes only apply on a Net round; a Gross round gets the same
  // card, decided scratch.
  const effAHandicap = netMode ? active?.aHandicap ?? 0 : 0;
  const effBHandicap = netMode ? active?.bHandicap ?? 0 : 0;
  const strokesGiven = useMemo(
    () => matchStrokesGiven(effAHandicap, effBHandicap, strokeIndex.length ? strokeIndex : new Array(totalHoles).fill(18)),
    [effAHandicap, effBHandicap, strokeIndex, totalHoles],
  );

  if (!active) {
    return (
      <div className="card elev-sm">
        <span className="card-title">No matches yet</span>
        {/* "the schedule", not "the round-robin schedule". This screen shows
            ONE ROUND, of whatever type — a Bracket Stage's semi-finals and a
            Single Match Stage's one match arrive here too, and neither is
            produced by a round-robin draw. Telling an organizer of a bracket to
            generate a round-robin schedule is advice that describes something
            they are not doing. */}
        <p className="text-muted" style={{ fontSize: 13 }}>
          {isStaff ? (
            <>Generate flights on the <Link href="/grouping">Flights</Link> screen to draw this round&rsquo;s matches.</>
          ) : (
            "The schedule hasn't been generated yet — check back once flights are set."
          )}
        </p>
      </div>
    );
  }

  // Scored, and no course to its name: the result stays on the screen, and the question is asked beneath it.
  const scoredNowhere = openCourse && active.venueNeeded === true && !asksWhereBeforeScoring(active);
  const { sides, shut } = drawn[active.id] ?? opened(active);
  const aStrokes = sides.A.now;
  const bStrokes = sides.B.now;

  /**
   * What `happened` says is to be sent of the match: the holes as tapped, or a Final result as it was typed. ONE way out for
   * both, so the first press and "Save them now" cannot send a result two ways: sent again as its holes it was stored as a
   * card nobody played. It names the cards it may have started from, so holes entered on a phone since are not written over,
   * and the refusal says so (H9 F6).
   *
   * Nothing is sent but what a press gave (`tap`, `result`, `again`): the club puts a match somebody entered back by itself,
   * and its answer, taken or refused, says what it holds. So a result goes from here as somebody's press, always.
   */
  const persist = (m: EntryMatch, { send, next }: MatchStep) => {
    if (!send) return;
    const { match, press, from } = send;
    const { card, result, seq, off = [] } = match;
    const id = m.id;
    const presses = pressesOf(m);
    let order = presses.ofTheMatch(match, press, next);
    let held: HeldMatch | undefined;
    let over: SaidOver[] = [];
    // Which confirmation this screen has shown of it, as of the press: the yes to the question names the one it was asked about.
    let says: ConfirmationSeen | "none" = confirmationOf(id);
    let keptConfirmed = false;
    /** Asked about a confirmation this screen had not shown: false to keep it, and true once the yes is what the next send says. */
    const sendsAgain = async (asked: ConfirmedUnseen): Promise<boolean> => {
      if (!(await changeConfirmed(id, versusOf(m), asked))) {
        keptConfirmed = true;
        return false;
      }
      says = { ...asked.seen, by: asked.by };
      // Said again, over what the person has now been shown: another press.
      order = presses.ofTheMatch(match, press, next);
      return true;
    };
    const heard = <T extends { ok: boolean; match?: HeldMatch; notIn?: number[]; own?: number[] }>(res: T): T => {
      held = res.match;
      presses.matchAnswered(order, res);
      // Taken, and an older press than what the club holds on these holes. A result is judged whole: the match it left is on the screen.
      // Not of a hole where what stands is this page's own later score on a card of the match (`own`): it is drawn, and nothing is said (Golf ruling 1, 25 Dec 2026).
      if (res.ok && held && !result) over = presses.notWritten("match", { order, sent: card, stands: holesIn(held.holes), notIn: res.notIn?.filter((hole) => !res.own?.includes(hole)), off });
      return res;
    };
    const answered = (answer: SaveAnswer) => {
      happened(m, { is: "answered", seq, answer, match: held, inOrder: order !== undefined });
      if (held) heardStanding(id, held);
      // Kept as confirmed: the hole typed here is dropped because the desk said so, and nothing is missing.
      if (keptConfirmed) setTakenOff((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)));
      if (over.length > 0) setSaveNote(`${versusOf(m)}: ${changedElsewhereWords(over, firstHoleOf(m), { a: m.aName, b: m.bName })}`);
    };
    if (!result) {
      setStatus(id, "pending");
      // Whose concession the screen drew where the hole was tapped: only then may a card it wins be set over it. Sent again, it says none.
      const concession = press === "tap" ? concessionMark(m) : "";
      const tap = async () => {
        for (;;) {
          held = undefined;
          const res = heard(await saveMatchHoles(id, card, presses.startedAsSeen(order, from, next), undefined, seenOf(m), concession, order, says));
          // Nothing waits here where nothing is asked: an answer held back even one turn is heard after the answer of the tap
          // behind it, and a save that was taken then unsaid the refusal of the later one (`failures`, by card).
          const asked = "confirmed" in res ? res.confirmed : undefined;
          if (!asked) return res;
          if (!(await sendsAgain(asked))) return { ...res, keptConfirmed: true };
        }
      };
      save(tap, { id, part: "holes", match: { sent: match, press } }, answered);
      return;
    }
    const { winner: by, margin: score } = result;
    // Who won each nine, only where a Nassau asks, and never of a halve.
    const sent = m.asksNines && by !== "H" ? result.nines ?? NO_NINES : null;
    /**
     * CONCEDED, AND THIS SCREEN DID NOT SHOW IT (Golf Product Lead, 24 Dec 2026): nothing was written, and the desk is asked, as a
     * phone is about holes (`MatchKeeper`). The first send says whose concession the screen drew, where Apply result was pressed on
     * that match. "Save them now" is one press for every match that waits, and any save here draws them all again with what was
     * recorded since, so it says none was drawn and the desk is asked by name. Only a yes sends it again, and
     * it says which one that is for: another recorded while the question was open is asked about in its turn. After a no the
     * screen says what stands. Holes or a result entered elsewhere are not asked about here: this screen draws what the club
     * holds, and says so.
     *
     * SENT AGAIN, AND ITS PRESS OR A LATER ONE WAS IN ALREADY (25 Dec 2026): the club wrote nothing, and the match says something else
     * now, for somebody has cleared it or entered it since. That is not saved, as a Clear is told (`doClear`): the screen draws what
     * the club holds, the result is said by name, and entered again on the form it is a new press, which goes in.
     *
     * The last word sent says that somebody pressed it: over a match cleared since it goes in, for a person ends a Clear (`resultOver`).
     */
    let ninesSaid = "";
    const enter = async () => {
      let started = from;
      let concession = press === "result" ? concessionMark(m) : "";
      for (;;) {
        held = undefined;
        const res = heard(await applyMatchResult(id, by, score, sent, started, seenOf(m), concession, false, order, says));
        // Confirmed since this screen drew it: asked, and only a yes sends the result again.
        if (res.confirmed) {
          if (await sendsAgain(res.confirmed)) continue;
          return { ...res, keptConfirmed: true };
        }
        if (res.ok && res.notIn) return { ...res, ok: false, error: MATCH_CHANGED_ELSEWHERE };
        // The nines the answer holds, never the ones sent (Golf's ruling d3, 25 Dec 2026).
        const theirs = res.changed?.nines;
        if (sent && res.ok) ninesSaid = theirs ? `${versusOf(m)}: ${ninesStoodWords(theirs, { a: m.aName, b: m.bName }, "desk", by)}` : res.nines ? savedWithNinesWords(res.nines, by, { a: m.aName, b: m.bName }) : "";
        const over = res.changed;
        const gave = over?.conceded ? sideThatConceded({ forfeitedBy: res.match?.forfeitedBy, playerAId: m.aId, playerBId: m.bId }) : null;
        if (!over || gave === null) return res;
        const words = resultOverWords(over, `${gave === "A" ? m.aName : m.bName} conceded`, resultSaid(m, result));
        if (!window.confirm(words.ask)) return { ...res, error: words.kept };
        started = [over.holes];
        concession = concessionMark(res.match ?? {});
        // Said again, over what the person has now been shown: another press.
        order = presses.ofTheMatch(match, "result", next);
      }
    };
    save(enter, { id, part: "result", match: { sent: match, press } }, (answer) => {
      answered(answer);
      // What the Nassau now holds, in its own line's words (QS2).
      if (ninesSaid && answer === "saved") setSaveNote(ninesSaid);
    });
  };
  /** What waits of the match, to the club again: "Save them now", and nothing else. A Final result goes as the result it was typed as. */
  const sendAgain = (m: EntryMatch) => persist(m, happened(m, { is: "again" }));

  const doConfirm = () => {
    if (!active) return;
    const id = active.id;
    /**
     * NOT OPTIMISTIC, for the reason doClear gives below.
     *
     * This used to paint the row confirmed and then discard the promise, so a
     * refusal left the screen saying "confirmed" over a row that was not —
     * which this file's own history records happening to team matches once
     * already.
     *
     * Attestation added a second way to be wrong: under "everyone in the
     * match" a VALID signature leaves the result pending, so even the happy
     * path is not necessarily a confirmation. The server says which it was.
     */
    const seen = resultShown(active);
    signOffStarts("review", id);
    startTransition(async () => {
      try {
        const res = await inTurn(() => confirmMatch(id, seen));
        if (!res.ok) {
          pressRefused(id, res.error);
          return;
        }
        setStatus(id, res.status);
        if (res.status === "confirmed") confirmedShown.set(id, seen);
        setSaveNote(
          res.status === "confirmed"
            ? ""
            : `Signed. ${res.outstanding} more ${res.outstanding === 1 ? "player" : "players"} to confirm.`,
        );
      } catch (err) {
        failedBecause(id, err);
      } finally {
        oneFinished();
      }
    });
  };
  const doDispute = () => {
    if (!active) return;
    const id = active.id;
    // NOT OPTIMISTIC, as `doConfirm` above: the server may say no — the
    // committee confirmed the result a moment ago, on a screen that had not
    // yet heard — and "disputed" painted over a result that is not would be
    // the same lie in the other direction.
    const seen = resultShown(active);
    signOffStarts("review", id);
    startTransition(async () => {
      try {
        const res = await inTurn(() => disputeMatch(id, seen));
        if (!res.ok) {
          pressRefused(id, res.error ?? "That result could not be disputed.");
          return;
        }
        setStatus(id, "disputed");
      } catch (err) {
        failedBecause(id, err);
      } finally {
        oneFinished();
      }
    });
  };
  const doReopen = () => {
    if (!active) return;
    const id = active.id;
    // NOT OPTIMISTIC, as `doConfirm` and `doDispute` above — and this was the
    // one of the three left as it had been: the row was painted reopened and
    // the request sent off with nobody listening for its answer. Only an
    // organizer may reopen a result, so a refusal (a sign-in that has lapsed,
    // a role changed since the screen was drawn) left the screen saying a
    // confirmed match was open again.
    signOffStarts("review", id);
    startTransition(async () => {
      try {
        const res = await reopenMatch(id);
        if (!res.ok) {
          pressRefused(id, res.error ?? "That result could not be reopened.");
          return;
        }
        setStatus(id, "pending");
        confirmedShown.delete(id);
      } catch (err) {
        failedBecause(id, err, "That result could not be reopened.");
      } finally {
        oneFinished();
      }
    });
  };

  /**
   * A CONCESSION, A NO-SHOW OR A WITHDRAWAL — Rule 3.2b(1).
   *
   * `forfeitMatch` has existed, admin-only and audited, since the column was
   * added, and no screen called it: nothing under src/components contained the
   * word forfeit. So the three ordinary ways a match ends without a card had to
   * be entered as a FABRICATED SCORELINE — which is the exact thing the schema
   * comment says the column was added to end, and it leaves the leaderboard
   * claiming holes nobody played.
   *
   * NOT OPTIMISTIC, for the reason `doClear` gives: the server can refuse this
   * one. A team side is refused outright, and marking the card conceded before
   * the answer comes back would show a scorer a settled match that is not.
   */
  const doForfeit = (playerId: string) => {
    if (!active) return;
    const id = active.id;
    signOffStarts("card", id);
    startTransition(async () => {
      try {
        const res = await forfeitMatch(id, playerId, seenOf(active));
        if (!res.ok) {
          pressRefused(id, res.error ?? "");
          hearOpen(res);
          return;
        }
        drawAnswered(res);
        // Recording one settles the match; undoing restores whatever the card
        // already said, and a card still being played has nothing signed off.
        if (playerId || !resolution.complete) setStatus(id, "pending");
        // Either way: a concession is a result, and one taken back is no news to somebody who was told.
        offNoMore(id);
      } catch (err) {
        failedBecause(id, err);
      } finally {
        oneFinished();
      }
    });
  };

  /** `seen`: what the desk had seen there, as the card that drew the press has read it. The full grid's buttons have not. */
  const setHole = (index: number, value: "A" | "B" | "H", seen: { value: HoleResult } | null = pressesOf(active).seenOn(index)) => {
    // A Final result's card is not holes anybody played: the first tap starts a
    // real card from blank, never from the result written out (QS2). Asked of this instant, not of the last drawing: two taps
    // in one are two holes.
    // The last hole tapped over a Final result, taken off again: a card with none on it goes, and the club puts the result back.
    const step = happened(active, { is: "tap", hole: index, value, seen });
    if (step.send) pressesOf(active).tapped(index, step.send.match.card[index] ?? null);
    persist(active, step);
  };

  const resultRefusal = marginRefusal(winner, margin, holes.length || 18);
  /**
   * THE NASSAU'S NINES, where one reads this match (QS2): asked beside the
   * result, never insisted on, never of a halve. Kept per match, so moving to
   * the next match does not carry one match's nines onto another; a match that
   * came in with its nines given opens on them ("Add the nines").
   */
  const asksNines = !!active.asksNines && winner !== "H";
  const nines: ResultOnly = ninesFor.id === active.id ? ninesFor.value : active.resultOnly ?? NO_NINES;
  const ninesProblem = asksNines ? ninesRefusal(winner, nines, { a: active.aName, b: active.bName }, margin, "players") : null;

  const doApplyResult = () => {
    if (resultRefusal) return;
    const total = holes.length || 18;
    // The card the server will store, set BEFORE the save goes: it was set
    // when a dynamic import resolved, and a tap in between started from the
    // card before the result (and was refused as changed elsewhere).
    // A result, not a card: the grid goes blank with it (QS2), and comes back
    // as it was if the server refuses the result.
    const match = { card: marginToHoles(winner, margin, total), result: { winner, margin, nines: asksNines ? nines : null } };
    persist(active, happened(active, { is: "result", match }));
  };

  const doClear = () => {
    const m = active;
    // Not optimistic, unlike every other write on this card. The server can
    // refuse this one — a confirmed result has to be reopened first — and
    // blanking the card before the answer comes back would show a scorer an
    // erased match that is still stored, which is the one outcome worse than
    // the refusal itself. It goes after every stroke typed before it, and
    // nothing is entered on this match until it is answered: a stroke typed
    // while it was out went with the rest when the answer came.
    if (happened(m, { is: "shut" }).refused) return;
    dropSpeech(m.id, SLOTS, "clear");
    const order = pressesOf(m).clear();
    let held: HeldMatch | undefined;
    const clear = async () => {
      const res = await clearMatch(m.id, seenOf(m), matchesStartedFrom(nowOf(m)), m.forfeitedBy ?? "", strokesStartedFrom(nowOf(m)), undefined, ...inOrder(order));
      held = res.match;
      // Taken as an older press than one that is in: nothing came off, so the screen is not emptied.
      const cleared = res.ok && res.notIn ? { ...res, ok: false, error: MATCH_CHANGED_ELSEWHERE } : res;
      pressesOf(m).cleared(cleared);
      return cleared;
    };
    save(
      // It takes off what it names and nothing else, so it names all this screen has been shown: after a lost answer somebody
      // else may have scored the match again, and a second press is then refused.
      () => inTurn(clear),
      { id: m.id, part: "clear" },
      (answer) => {
        // Its two stroke cards go with it: kept here, the next stroke would send the old card back. With no answer it may
        // have cleared: the next save names the blank card too, and the card still on the screen waits to be sent again.
        happened(m, { is: "cleared", answer, match: held });
        if (answer !== "saved") return;
        // Nothing of it is left to send, so nothing said about sending it stands.
        for (const key of [...failures.current.keys()]) if (key.startsWith(`${m.id}:`)) failures.current.delete(key);
        setStatus(m.id, "pending");
      },
      "foot",
    );
  };

  // Not one that is settled with no hole on it, as the page was last drawn: a change of course draws it again, and its answer does not say so.
  const resultsOff = matches.filter((m) => clearedOff.includes(m.id) && !m.forfeitedBy && !m.absentSide);
  const resultsOffWords = resultsOff.map((m) => (m.id === active.id ? RESULT_TAKEN_OFF : `${versusOf(m)}: ${RESULT_TAKEN_OFF}`)).join(" ");
  /**
   * WHAT A FAILED SAVE SAYS, WORKED OUT AS IT IS DRAWN (19 Dec 2026). Written when the save failed, it went on saying "press
   * Save them now" after a second tap had taken the hole off, when nothing was waiting and the button had gone. The button is
   * drawn from `notSaved`, so the words ask it too.
   */
  const failedWords = (f: FailedSave): string => {
    // The result it was entered over has been taken off: that is said once, after this, and is the reason.
    if (f.raw === MATCH_CHANGED_ELSEWHERE && resultsOff.some(({ id }) => id === f.id)) return "Not saved.";
    // Not a score: what it was told names the press, which is still on the screen. After a change of course it is the list.
    if (f.part === "press" || f.part === "clear") return f.raw;
    if (f.part === "venue") return doing(f.raw, "choose it again");
    const m = matches.find((x) => x.id === f.id);
    const versus = m ? versusOf(m) : "The card";
    const waiting = notSaved.some(({ id }) => id.slice(0, id.lastIndexOf(":")) === f.id);
    const shownNow = m ? (drawn[m.id] ?? opened(m)).shown : null;
    const words = shownNow && f.match ? wordsAfter({ shown: shownNow, ...f.match, answer: f.refused ? "refused" : "lost", waiting }) : waiting ? "save-now" : "nothing-waiting";
    // A result refused is off the screen again, so what may be waiting is not it: the form sends it.
    if (words === "enter-again") {
      const formIsUp = effectiveMode === "result" && f.id === active.id && !resultRefusal && !ninesProblem;
      return failedSaveWords(f.raw, formIsUp ? "press Apply result again" : `enter the result of ${versus} again`, "");
    }
    return failedSaveWords(f.raw, words === "save-now" ? `press ${SAVE_THEM_NOW}` : null, `${versus} shows what the club holds, and nothing on it is waiting to be sent.`);
  };
  /** All of them, with whose each is where there is more than one, or where it is not the match on the screen. */
  const notTakenWords = (): string => {
    if (failed.length === 1 && failed[0].id === active.id) return failedWords(failed[0]);
    const whose = ({ id, part }: FailedSave): string => {
      const m = matches.find((x) => x.id === id);
      return !m ? "A match" : part === "A" ? m.aName : part === "B" ? m.bName : versusOf(m);
    };
    return reasonsNotSaved(failed.map((f) => ({ who: whose(f), why: failedWords(f) }))).join(" ");
  };
  /**
   * "Saved" is said of the whole screen, so never while something on it is still waiting, or a result has been taken off (said under this
   * line, which may then have nothing in it). What a save did to the draw is said all the same: that card is in.
   */
  const savedWords = (): string => {
    if (notSaved.length === 0 && !resultsOffWords) return drawNote ? `${saveNote || "Saved."} ${drawNote}` : saveNote || "Saved";
    const done = saveNote.startsWith("Saved. ") ? saveNote.slice("Saved. ".length) : saveNote;
    return [done, notSaved.length > 0 && "Something on this screen is still not saved.", drawNote].filter(Boolean).join(" ");
  };

  /**
   * What the last write did. A failure has to be loud: the number is on screen
   * but not in the database, and the person entering it has no other way to
   * tell. Drawn where the press was — see `noteAt`.
   *
   * THE CARD UNDER IT STAYS WHERE IT IS WHILE SHE TYPES (24 Dec 2026). A result that was taken off is said in a block of its own, for
   * as long as it is true, a save on its way included; and the line that says Saving or Saved is one line high with nothing in it.
   * They took turns in one place, four lines and one, and the boxes went up and down at every figure.
   */
  const lineWords = saveState === "failed" ? [notTakenWords() || CANNOT_TELL_WHY, drawNote].filter(Boolean).join(" ") : saveState === "saved" ? savedWords() : "";
  const statusLine =
    saveState === "idle" ? null : (
      <>
      <div
        role="status"
        aria-live="polite"
        style={{
          fontSize: 13,
          marginTop: 4,
          fontWeight: saveState === "failed" ? 600 : 400,
          color:
            saveState === "failed"
              ? "var(--color-danger)"
              : saveState === "saved" && notSaved.length === 0
                ? "var(--color-accent-2-200)"
                : "var(--color-neutral-500)",
        }}
      >
        <div style={{ lineHeight: 1.55, minHeight: "1.55em" }}>
          {saveState === "saving" && (<><Icon name="circle-notch" /> Saving…</>)}
          {/* `saveNote` on success too, not only on failure: a signed
              card that still needs other players is a SUCCESS that is
              not a confirmation, and "Saved" alone would read as one. */}
          {saveState === "saved" && lineWords && (<><Icon name={notSaved.length === 0 && !resultsOffWords ? "check" : "info"} /> {lineWords}</>)}
          {saveState === "failed" && (<><Icon name="warning-circle" /> {lineWords}</>)}
        </div>
        {resultsOffWords && (
          <div style={{ lineHeight: 1.55, color: saveState === "failed" ? undefined : "var(--color-text)" }}>
            <Icon name="info" /> {resultsOffWords}
          </div>
        )}
      </div>
      {saveState === "failed" && openAs && failed.some((f) => f.raw === openAs.note) && (
        <div style={{ marginTop: 8, minWidth: 0 }}>
          <OpenMatch name={openAs.name} />
        </div>
      )}
      </>
    );

  if (noteAt === "venue") venueSaid.current.line = saveState === "saving" ? null : statusLine;

  /** A card taken in its order, and not as it was sent: a hole that is not on it is said, and so is one somebody else has scored. Never what a Clear took off. */
  const sayWhatStands = (m: EntryMatch, slot: Slot, { before, after, over, off }: { before: (number | null)[]; after: (number | null)[]; over: SaidOver[]; off: readonly number[] }) => {
    const theirs = after.flatMap((now, index) => {
      const had = before[index] ?? null;
      return sameHole(now, had) || off.includes(index) || over.some((h) => h.index === index) ? [] : [{ index, now, had, both: false }];
    });
    const name = slot === "A" ? m.aName : m.bName;
    const words = [over.length > 0 ? `${name}: ${changedElsewhereWords(over, firstHoleOf(m))}` : "", takenInWords(`${name}’s`, theirs, firstHoleOf(m))].filter(Boolean);
    if (words.length > 0) setSaveNote(words.join(" "));
  };
  /**
   * One side's card to the club, once. `more`: refused, and it goes once more at the same press: over this screen's own earlier saves and
   * nothing else (`goesOnceMore`), or, where the club `named` holes somebody else has scored since, for the holes beside them (`theRestGoes`).
   *
   * ONLY THE CARD (19 Dec 2026). A match somebody entered is the club's to keep under a score and to put back
   * (`domain/entry-under.ts`), and every answer says which match it holds. This sent the match again by itself.
   */
  const sendSide = async (m: EntryMatch, slot: Slot, concession: string) => {
    // The card and what it has read, both as of now: a save refused a moment ago moved the two together, and a card
    // captured at the press would put the refused score over the club's.
    const { card, read } = sideToSend(nowOf(m), slot);
    const order = pressesOf(m).ofTheSide(slot, nowOf(m));
    // It may land after this page is left, so the device's copy says it went before it can.
    happened(m, { is: "side-sent", slot, sent: card, read });
    keepNow({ id: `${m.id}:${slot}`, ...sideToKeep(nowOf(m), slot), ...typedFor(m) });
    const res = await saveMatchScorecard(m.id, slot, card, pressesOf(m).sideAsSeen(slot, order, read), seenOf(m), matchesStartedFrom(nowOf(m)), standsOverScore(nowOf(m), slot), concession, ...inOrder(order)).catch((err: unknown) => {
      happened(m, refusedOnPurpose(err) ? { is: "side-turned-away", slot } : { is: "side-lost", slot, sent: card });
      throw err;
    });
    const ask = pressesOf(m).sideAnswered(slot, order, res, read);
    // Refused because the match was drawn again, there is neither: only the words, and nothing is stored.
    const match = "match" in res ? res.match : undefined;
    if (match) heardStanding(m.id, match);
    if (res.ok) {
      const { card: stored, notIn } = res;
      const { now: before, off = [] } = nowOf(m).sides[slot];
      // Asked before it is drawn: a hole that shows another score then is that press no more.
      const over = stored ? pressesOf(m).notWritten(slot, { order, sent: card, stands: stored, notIn, off }) : [];
      const { next } = happened(m, { is: "side-taken", slot, sent: card, stored, match });
      if (stored) sayWhatStands(m, slot, { before, after: next.sides[slot].now, over, off });
      return { res, more: false, named: false };
    }
    // The card is in all the same (`mayHold`), so it is one the club may have when the next is judged.
    if ("mayHold" in res && res.mayHold) happened(m, { is: "side-lost", slot, sent: card });
    // Refused in words (the note says which hole, what is there now and what was typed); that hole shows what is
    // stored, and a hole only typed here stays typed: it is not saved yet, and the card says so. With no card of the
    // club's, it was refused for what stands on the match: nothing on either card has changed, and the words say why.
    const was = nowOf(m);
    const theirs = "theirs" in res ? res.theirs : undefined;
    const { next } = happened(m, { is: "side-refused", slot, sent: card, read, theirs, disputed: ask, match });
    // Somebody else has written one of its holes since: that is for a person to answer, whatever score it is. The others are not in dispute,
    // and go with the save that waits behind this one, where there is one.
    const named = ask.length > 0;
    const goes = (club: (number | null)[]) =>
      named ? !line.waiting.has(`${m.id}:${slot}`) && theRestGoes(was, next, slot, club) : goesOnceMore(was, next, slot, { sent: card, read, theirs: club });
    // The club's words name every hole it was refused over. Where the desk has answered for one of them already, only the others are said.
    const answer: { ok: boolean } & OrderAnswer = res;
    const fewer = theirs !== undefined && named && ask.length < holesNamed(answer.disputed, card.length).length;
    const told = fewer ? { ...res, error: cardConflictWords(ask.map((index) => ({ index, read: null, theirs: theirs[index] ?? null, mine: card[index] ?? null })), firstHoleOf(m)) } : res;
    return { res: told, more: theirs !== undefined && goes(theirs), named };
  };
  /**
   * One side's card to the club. `concession`: whose the screen drew where the score was typed, and "" for one sent again (`persist`).
   *
   * Where one waits for this side already, this press goes with it, and it says what this press was typed under: the match as drawn now, and
   * whose concession. It leaves its place as it LEAVES the phone, not when it is answered: a score typed after that needs another.
   */
  const saveSide = (m: EntryMatch, slot: Slot, concession: string) => {
    const side = `${m.id}:${slot}`;
    const waits = line.waiting.get(side);
    if (waits) {
      Object.assign(waits, { m, concession });
      pressStarts("save", true);
      return;
    }
    const mine = { m, concession };
    if (line.turns > 0) line.waiting.set(side, mine);
    const run = async (alsoSaid: (res: unknown) => void) => {
      if (line.waiting.get(side) === mine) line.waiting.delete(side);
      const first = await sendSide(mine.m, slot, mine.concession);
      if (!first.more) return first.res;
      // The holes in dispute are said, whatever becomes of the others.
      if (first.named) alsoSaid(first.res);
      // Once more, and never again without a press: no answer is in doubt now, and a hole disputed since is for the person too.
      return (await sendSide(mine.m, slot, mine.concession)).res;
    };
    save((alsoSaid) => inTurn(() => run(alsoSaid)), { id: m.id, part: slot });
  };
  /** False where nothing was entered: the match is being changed, and `happened` has said so. */
  const applyStrokes = (slot: Slot, next: (number | null)[], at: number[]): boolean => {
    if (happened(active, { is: "strokes", slot, card: next, at }).refused) return false;
    for (const hole of at) spoken.pressed(`${active.id}:${slot}`, hole);
    pressesOf(active).typed(slot, next, at);
    setStatus(active.id, "pending");
    saveSide(active, slot, concessionMark(active));
    return true;
  };

  /**
   * One hole's score, already parsed.
   *
   * It used to take the raw input TEXT and parse it here, which is what made
   * this file one of four places that decided what a stroke is. `ScoreCell`
   * parses, through `parseStroke`, and hands over a number or a null — so this
   * is left with the only job that is actually this screen's: putting it in
   * the right player's row and re-deriving the match from it.
   */
  const applyStroke = (slot: Slot, i: number, value: number | null, bySpeech = false): boolean => {
    if (!bySpeech) dropSpeech(active.id, [slot], "hand");
    const next = [...nowOf(active).sides[slot].now];
    next[i] = value;
    return applyStrokes(slot, next, [i]);
  };

  /** Everything typed here that the club does not have, sent again: by a person's press, never by itself. */
  const saveWaiting = () => {
    for (const m of matches) {
      const now = nowOf(m);
      const waits = SLOTS.filter((slot) => sideToSend(now, slot).waits);
      if (now.shut || (waits.length === 0 && !waitingNow(now).again)) continue;
      // Asked for, so a Clear with no answer takes none of it off. The match goes now where no score waits.
      pressesOf(m).askedAgain(now);
      sendAgain(m);
      for (const slot of waits) saveSide(m, slot, "");
      if (waits.length === 0) continue;
      // After its side cards, whose answers say what the club holds and may leave a match waiting here; one press, so it is not "Saved" in between.
      outstanding.current += 1;
      void sideChain.current.then(() => {
        sendAgain(m);
        oneFinished();
      });
    }
  };
  const waitingWords = notSavedWords(
    notSaved.map(({ id, holes: n, cleared }) => {
      const at = id.lastIndexOf(":");
      const m = matches.find((x) => x.id === id.slice(0, at));
      const part = id.slice(at + 1);
      return { name: !m ? "A match" : part === "A" ? m.aName : part === "B" ? m.bName : `${m.aName} v ${m.bName}`, holes: n, cleared, what: part === "result" ? "the final result" : undefined };
    }),
    kept,
    "",
  );

  const startListen = (
    key: string,
    slot: Slot,
    onTranscript: (transcript: string) => void,
  ) => {
    if (listening === key) {
      // Stop the recogniser, not just the button — see `dictation.test.ts`.
      recognitionRef.current?.stop();
      recognitionRef.current = null;
      setListening(null);
      return;
    }
    const mine = { matchId: active.id, slot };
    speech.current = mine;
    const started = startDictation({
      onTranscript: (transcript) => {
        if (speech.current !== mine) return;
        speech.current = null;
        setListening(null);
        onTranscript(transcript);
      },
      onError: () => {
        if (speech.current === mine) setListenHint("Didn’t catch that — try again or type it.");
      },
      onEnd: () => {
        // A microphone pressed since is another speech, and is still listening.
        if (speech.current !== null && speech.current !== mine) return;
        speech.current = null;
        setListening(null);
      },
    });
    if (!started) {
      speech.current = null;
      setListenHint("Voice entry isn’t supported in this browser — type it instead.");
      return;
    }
    recognitionRef.current = started;
    setListening(key);
    setListenHint("Listening…");
  };

  const toggleListenStrokes = (slot: Slot) => {
    // The hole it starts from, and what each hole held, are those of the press. The scores go on the card as it is by then.
    const from = micPressed(nowOf(active).sides[slot].now);
    startListen(`hcp-${slot}`, slot, (transcript) => {
      const strokes = nowOf(active).sides[slot].now;
      const card: number[] = pars.length ? pars.slice(0, totalHoles) : new Array(totalHoles).fill(4);
      const parsed = parseStrokesTranscript(transcript, card, from.start, firstHole);
      const { put, left } = spokenOver(from, parsed, strokes);
      const stopped = cardStoppedWords(strokesStop(transcript, card, from.start, firstHole), { stopped: from.start + parsed.length, now: strokes, put, firstHole, who: slot === "A" ? active.aName : active.bName });
      if (put.length) {
        const next = [...strokes];
        for (const { hole, figure } of put) next[hole] = figure;
        if (!applyStrokes(slot, next, put.map(({ hole }) => hole))) {
          setListenHint(`Heard: “${transcript}” — not entered, because this match was being changed. Say it again.`);
          return;
        }
      }
      spoken.add(`${active.id}:${slot}`, left);
      setListenHint(
        (put.length
          ? `Heard: “${transcript}” — filled ${put.length} hole${put.length === 1 ? "" : "s"}.`
          : parsed.length || stopped
            ? `Heard: “${transcript}”.`
            : `Heard: “${transcript}” — didn’t catch any scores.`) + (stopped && ` ${stopped}`),
      );
    });
  };

  const holesWonA = cardHoles.filter((h) => h === "A").length;
  const holesWonB = cardHoles.filter((h) => h === "B").length;

  /**
   * WITH HOW MANY TO PLAY, which is the half of the sentence that was missing.
   *
   * "Alex 2 up" is a fact. What a match-play player asks is how many holes are
   * LEFT — two up with two to play is a match somebody can still save, two up
   * with one to play is over bar the handshake — and this is live scoring, so
   * it is the exact moment the difference matters. `matchStandingText` also
   * names DORMIE, which is the state everything hinges on and which "3 up with
   * 3 to play" says without saying.
   */
  const statusBig = matchStandingText(resolution, aLabel, bLabel);
  /** Somebody conceded this match: it decides the match, or it is kept beneath a won card. */
  const concededHere = !!active.forfeitedBy || !!active.concededLine;

  const hasCourseData = pars.length > 0;

  /**
   * One hole's three-way picker.
   *
   * NAMED FOR THE PLAYERS, not for the alphabet. It read "A" and "B", and A
   * and B are not the two people playing — a scorer looking down the card to
   * see who won a hole was reading letters that told them nothing. The column
   * is about two characters wide on a phone, so two characters is what there
   * is: initials, made distinct by `distinctLabels` so Alex Rourke against
   * Adam Reid does not print "AR" twice, which would be worse than A and B —
   * two letters that look like a name and name the wrong person.
   *
   * The colour was already carried by `.is-a` / `.is-b` on the pressed
   * button. What it could not do is be seen from across the card, which is why
   * the hole NUMBER is tinted too — see the header row.
   */
  /**
   * The tint a hole's number wears once somebody has won it.
   *
   * Kept to a wash rather than a fill: the number still has to be legible in
   * sun, and eighteen solid blocks would read as a chart rather than a card. A
   * halved hole is deliberately unmarked — halves are the commonest outcome,
   * and colouring them would leave nothing uncoloured to notice.
   */
  const wonStyle = (h: HoleResult): React.CSSProperties => {
    if (h === "A") return { background: "color-mix(in srgb, var(--color-accent) 30%, transparent)" };
    if (h === "B") return { background: "color-mix(in srgb, var(--color-accent-2) 30%, transparent)" };
    return {};
  };

  const pick = (i: number) => (
    <div className="sc-pick">
      <button
        type="button"
        className="is-a"
        aria-pressed={cardHoles[i] === "A"}
        aria-label={`Hole ${holeNumber(i, firstHole)} to ${active.aName}`}
        onClick={() => setHole(i, "A")}
      >
        {aInitials}
      </button>
      <button
        type="button"
        className="is-h"
        aria-pressed={cardHoles[i] === "H"}
        aria-label={`Hole ${holeNumber(i, firstHole)} halved`}
        onClick={() => setHole(i, "H")}
      >
        ½
      </button>
      <button
        type="button"
        className="is-b"
        aria-pressed={cardHoles[i] === "B"}
        aria-label={`Hole ${holeNumber(i, firstHole)} to ${active.bName}`}
        onClick={() => setHole(i, "B")}
      >
        {bInitials}
      </button>
    </div>
  );

  /** The match on the screen has typing kept for another pair: its words stand where the card would, until Got it. */
  const cardWaits = !!forAnOldPair[active.id];

  /**
   * WHERE THE MATCH STANDS, UNDER THE CARD (31 Dec 2026). Everything here comes, goes or grows as holes are saved, cleared and confirmed.
   * Over the card it moved the card, and a tap on its way was stored for another side. Never shorter while its match is open: Clear stays down as "Save them now" goes.
   */
  const standing = (
    <div key={`standing-${active.id}`} style={{ marginTop: 12 }} ref={(el) => { if (el) el.style.minHeight = `${el.offsetHeight}px`; }}>
      {/* A Final result is not a card: said, and the grid above is blank,
          as the player's card is (QS2). */}
      {effectiveMode === "holes" && phonedIn && (
        <p role="status" style={{ margin: "8px 0 0", fontSize: 14, fontWeight: 600 }}>
          {RESULT_ONLY_NO_CARD} Tap who won each hole to enter the card instead.
        </p>
      )}
      {/* A DECIDED match reads as finished, not just as a bigger number.
          The result takes the app's own "good outcome" colour — the same
          accent-2 the boards use for under par and an advancing player —
          and a Final chip, so a settled card is legible at a glance from
          an in-progress one. An undecided match keeps the neutral accent
          and shows no chip. */}
      {resolution.complete && (
        <span
          className="tag tag-accent-2"
          style={{ fontSize: 13, marginBottom: 5, display: "inline-block" }}
        >
          Final
        </span>
      )}
      <div
        style={{
          fontFamily: "var(--font-heading)",
          fontSize: 22,
          color: resolution.complete ? "var(--color-accent-2-200)" : "var(--color-accent-200)",
        }}
      >
        {statusBig}
      </div>
      {/* Not under a line that already says it: "Bea 2 up with 15 to
          play" over "3 played · 15 to play" counted the same holes
          twice (seen on the casual round's first real walk). */}
      {!statusBig.includes("to play") && (
        <div className="text-muted" style={{ fontSize: 13 }}>
          {resolution.played} played · {resolution.remaining} to play
        </div>
      )}
      {/* Sits under the score the eye is already on — for a press on
          the card. See `noteAt` for the presses at its foot. */}
      {(noteAt === "card" || noteAt === "save") && statusLine}
      <NotSavedYet words={saveState === "saving" ? "" : waitingWords} notes={[notPutBack, ...Object.values(takenOff)].filter(Boolean).join(" ")}>
        <button type="button" className="btn btn-secondary touch-target" onClick={saveWaiting}>
          {SAVE_THEM_NOW}
        </button>
      </NotSavedYet>
      {shut && (
        <p role="status" style={{ margin: "6px 0 0", fontSize: 14, fontWeight: 600 }}>
          This match is being changed. Scores can be entered again when the club has answered.
        </p>
      )}
      {/* Who entered it and who signed it off. Not on a casual round: two friends do not query who entered a card. */}
      {!casual && (
        <div className="text-muted" style={{ fontSize: 13, marginTop: 3, display: "flex", gap: 10, flexWrap: "wrap" }}>
          {(active.scoredAt || active.enteredBy) && (
            /* No tooltip: "Entered by Ann · 12 Jun 2026" already says
               who wrote it and when. The title repeated the visible text
               in more words, and only to somebody with a mouse. */
            <span>
              <Icon name="clock-counter-clockwise" style={{ marginRight: 3 }} />
              {active.enteredBy ? `Entered by ${active.enteredBy}` : "Entered"}
              {active.scoredAt
                ? ` · ${formatDayAt(new Date(active.scoredAt), locale, mounted ? undefined : "UTC")}`
                : ""}
            </span>
          )}
          {active.confirmedBy && (
            <span><Icon name="seal-check" style={{ marginRight: 3 }} />Signed off by {active.confirmedBy}</span>
          )}
        </div>
      )}
      <ConcessionBeneath match={active} holes={holes} above={10} />
    </div>
  );

  return (
    <>
      {matches.filter((m) => m.id !== active.id && forAnOldPair[m.id]).map((m) => oldTypingNote(m.id))}
      {!hideHeader && (
        <div style={{ marginBottom: 20 }}>
          <div className="page-kicker">Manage</div>
          <h1 className="page-title">Score entry</h1>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
            Tap each hole: home wins, halved, or away wins. Standings update live.
          </p>
        </div>
      )}

      {/* A casual round's one match needs no list to pick it from: a list of
          one is a card's height of "Ann v Bea · In progress" above the card
          that says the same. */}
      <div className={soleCasualMatch ? undefined : "entry-grid"}>
        {/* Height lives in .entry-matchlist, not here. As an inline style it
            beat the stylesheet's own narrow-screen cap, so on a single-column
            layout the list stayed 74vh tall and pushed the card below the
            fold — picking a match appeared to do nothing at all. */}
        {!soleCasualMatch && (
        <div className="card elev-sm entry-matchlist" style={{ gap: 6 }}>
          {/* "Matches", not "Round-robin matches". This list is the matches of
              ONE ROUND, whatever type that round is — the entry page filters
              `state.matches` by `stage.id` and hands them straight over. A
              Bracket Stage's semi-finals, a Single Match Stage's one match and
              a third-place play-off all arrive here, and every one of them was
              filed under a heading naming a stage type they are not. An
              organizer looking for the semi-final under "Round-robin matches"
              concludes they are on the wrong screen. */}
          <span className="card-kicker">Matches</span>

          {/* Only worth the room once the draw is bigger than the list. Below
              that the filter costs more space than it saves. */}
          {matches.length > VISIBLE_CAP && (
            <>
              <input
                className="input"
                value={filter.query}
                onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
                placeholder="Search player, flight or round…"
                aria-label="Search matches"
                // Filters the list shown: live in an archived tournament (`archive-read-only.ts`).
                data-reads=""
                style={{ fontSize: 13 }}
              />
              <div data-reads="" style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                {STATUS_ORDER.filter((k) => counts[k] > 0).map((k) => {
                  const on = filter.status === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      className={`tag ${on ? "tag-accent" : "tag-neutral"}`}
                      // Tapping the chip you are already on clears it, so the
                      // way back to everything is the control you just used.
                      onClick={() => setFilter((f) => ({ ...f, status: on ? null : k }))}
                      style={{ cursor: "pointer", border: "none" }}
                      aria-pressed={on}
                    >
                      {STATUS_LABEL[k]} {counts[k]}
                    </button>
                  );
                })}
                {filterActive(filter) && (
                  <button
                    type="button"
                    className="tag tag-neutral"
                    onClick={() => setFilter(EMPTY_FILTER)}
                    style={{ cursor: "pointer", border: "none" }}
                  >
                    <Icon name="x" /> Clear
                  </button>
                )}
              </div>
            </>
          )}

          {/* Only where it is the whole point of the filter: approving the
              cards that are waiting. Offering it beside "Final" would be a
              button with nothing to do, and beside "Disputed" it would be
              wrong. */}
          {isStaff && filter.status === "awaiting" && shown.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={bulkPending}
              onClick={approveShown}
              style={{ justifyContent: "center", fontSize: 13 }}
            >
              <Icon name="check-circle" />{" "}
              {bulkPending
                ? "Approving…"
                : `Approve ${shown.length} shown result${shown.length === 1 ? "" : "s"}`}
            </button>
          )}
          {bulkNotice && (
            <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>
              {bulkNotice}
            </p>
          )}

          {/* Only ever the FILTER's emptiness. A round with no matches at all
              never reaches here — the `!active` early return above handles it
              with its own message and a link. Checked before touching this:
              adding a no-draw branch here would have been dead code. */}
          {shown.length === 0 && (
            <p className="text-muted" style={{ fontSize: 13, margin: "4px 0" }}>
              No matches for that.
            </p>
          )}

          {visible.rows.map((m) => {
            const st = statusOf(drawn[m.id]?.shown.card ?? m.holes, m.startHole ?? 1, reviewedStatus(statusById[m.id] ?? m.status, reviews));
            const selected = m.id === selectedId;
            return (
              <button
                key={m.id}
                type="button"
                className="match-row"
                aria-current={selected}
                onClick={() => openMatch(m.id)}
              >
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="match-row-name">
                    {m.aName} v {m.bName}
                  </span>
                  <span className="match-row-meta">
                    {m.label}
                  </span>
                </span>
                <span className={`tag ${st.tagClass}`}>{st.tag}</span>
              </button>
            );
          })}

          {visible.hidden > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowAll(true)}
              style={{ justifyContent: "center", fontSize: 13 }}
            >
              Show {visible.hidden} more
            </button>
          )}
        </div>
        )}

        {openCourse && asksWhereBeforeScoring(active) && !cardWaits ? (
          <div ref={entryRef} style={{ scrollMarginTop: 60 }}>
            <VenuePrompt
              key={active.id}
              matchId={active.id}
              holes={holes.length || 18}
              library={courseLibrary}
              aName={active.aName}
              bName={active.bName}
            />
          </div>
        ) : (
        <div className={room ? undefined : "card elev-sm"} ref={entryRef} style={{ scrollMarginTop: 60 }}>
          <Frame room={room} kicker={active.label} title={versusOf(active)} says={readOnlyBecause || (failed.length > 0 || saveState === "failed" ? "Not saved yet" : saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Saves by itself")}>
          {/* Nothing in here changes while the match is scored: what does is under the card (`standing`). */}
          <div>
            {/* "Flight 1 · Round 1" describes a draw a casual round has none of. In the new look both stand in the band. */}
            {!casual && !room && (
              <div className="text-muted" style={{ fontSize: 13 }}>
                {active.label}
              </div>
            )}
            {/* Not on a casual round: the bar over the screen is named after
                these two, and the card names them on every hole. */}
            {!casual && !room && (
              <div style={{ fontFamily: "var(--font-heading)", fontSize: 18, marginTop: 2 }}>
                {active.aName} <span className="text-muted" style={{ fontSize: 13 }}>vs</span> {active.bName}
              </div>
            )}
            {/* Where, and which nine. This is the
                first thing anyone checks when a card is queried, and in a
                league with no fixed venue it is the only way to tell two
                otherwise identical cards apart. */}
            {/* Not on a casual round: its screen already heads itself with
                the course. */}
            {!casual && (
            <div className="text-muted" style={{ fontSize: 13, marginTop: 3, display: "flex", gap: 10, flexWrap: "wrap" }}>
              {active.courseName && (
                <span><Icon name="map-pin" style={{ marginRight: 3 }} />{active.courseName}</span>
              )}
              {totalHoles === 9 && nineByMatch[active.id] && (
                <span>{nineByMatch[active.id] === "back" ? "Back 9 (10–18)" : "Front 9 (1–9)"}</span>
              )}
              {(active.aTee || active.bTee) && (
                /* A bare "Blue" does not say it is a TEE, and the word
                   that said so was in a `title` — invisible on the phone
                   this screen is used on. Said in the visible text now: the
                   tees are what every shot given on this card is calculated
                   from, so which set was played is the first thing a query
                   asks about. */
                <span>
                  <Icon name="flag-pennant" style={{ marginRight: 3 }} />
                  {active.aTee === active.bTee
                    ? `${active.aTee} tees`
                    : `${aLabel} ${active.aTee ?? "—"} · ${bLabel} ${active.bTee ?? "—"} tees`}
                </span>
              )}
            </div>
            )}
          </div>

          {cardWaits ? (
            <div style={{ marginTop: 12 }}>{oldTypingNote(active.id)}{standing}</div>
          ) : (
          <>
          {/* On a casual round this row is empty unless the round is a nine
              or the scorer has asked for another way to write it down — and an
              empty row still took 24px of margin under the match state. */}
          <div style={{ display: casual && !showModes && totalHoles !== 9 ? "none" : "flex", alignItems: "center", gap: 12, margin: "12px 0", flexWrap: "wrap" }}>
            {/* The format decides which of these exist at all; the round
                decides which one is already selected. Both are the app's job —
                but the choice between the shapes that remain is the
                organizer's, and it belongs in front of them.

                It still does. This used to print all three, and that note read
                "shown, not hidden behind a link" — which was the right
                instinct and the wrong control. What is in front of them now is
                the shape being used, described, next to a sentence saying a
                match can be entered another way. What has gone is the two
                shapes they are not using, repeated down a list of forty-eight
                matches at a third of each card. See `showModes`. */}
            {/* A casual round's chooser opens from the foot of the card, where
                "Enter it a different way" sits — see below. */}
            {casual && !showModes ? null : availableModes.length > 1 ? (
              <div className="mode-pick">
                {(showModes ? availableModes : availableModes.filter((m) => m.key === effectiveMode)).map((m) => {
                  const off = m.key === "handicap" && !courseKnown;
                  return (
                    <button
                      key={m.key}
                      type="button"
                      className="mode-opt"
                      aria-pressed={effectiveMode === m.key}
                      disabled={off}
                      onClick={() => setMode(m.key)}
                    >
                      <span className="mode-opt-head">
                        <Icon name={m.icon} /> {m.label}
                      </span>
                      <span className="mode-opt-blurb">{m.blurb}</span>
                      {off && (
                        <span className="mode-opt-why">
                          Set the course for this match first — strokes need its par and stroke index.
                        </span>
                      )}
                    </button>
                  );
                })}
                {/* Says what it opens. "Change" alone would hide the fact that
                    a match can be written down three different ways, which is
                    exactly what the note above asked not to hide. */}
                {!showModes && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    style={{ alignSelf: "start", fontSize: 13, minHeight: 44 }}
                    onClick={() => setShowModes(true)}
                  >
                    <Icon name="pencil-simple" /> Enter it a different way
                  </button>
                )}
              </div>
            ) : (
              <p className="text-muted" style={{ fontSize: 13, margin: 0, maxWidth: "64ch", lineHeight: 1.5 }}>
                <Icon name={activeMode?.icon ?? "ph ph-cards"} />{" "}
                <strong style={{ color: "var(--color-text)" }}>{activeMode?.label}</strong> — {format} is scored
                on strokes, so there is no hole winner to record and no match margin to report.
              </p>
            )}

            {/* The casual screen's heading already says "level" or "off
                handicaps", and the dots on the card show where the shots fall. */}
            {!casual && (
            // It wraps: on one line, as a tag is, the gross words are wider than a phone 320 wide, and the whole screen slid sideways.
            <span className={`tag ${netMode ? "tag-accent" : "tag-neutral"}`} style={{ fontSize: 13, whiteSpace: "normal", maxWidth: "100%" }}>
              <Icon name={netMode ? "ph ph-percent" : "ph ph-flag-checkered"} />{" "}
              {netMode ? "Net scoring — strokes given by handicap" : "Gross scoring — lowest strokes wins the hole"}
            </span>
            )}

            {/* Which card this match is being scored against. Only meaningful
                when the tournament has more than one venue — otherwise it
                would state the obvious on every screen. */}
            {/* Shown when there is somewhere else this match could have been
                played — the tournament's other venues, or any other course
                the club has. It used to need two venues on the tournament,
                so a one-course event could not record that a pairing moved. */}
            {/* Not on a casual round: one match, played where it was set up. */}
            {/* Nor where the question is asked beneath the card (`scoredNowhere`): one question, one place. */}
            {!casual && !scoredNowhere && scoreEntryAsksWhere({ onlyForOpenCourse: playedAtOnlyOpen, openCourse }) && (venues.length > 1 || courseLibrary.some((c) => !venues.some((v) => v.id === c.id))) &&
              /**
               * THE TOURNAMENT ALREADY DECIDED WHERE THIS IS PLAYED.
               *
               * When the match inherits a course — from the round, then the
               * event — this states it and stops. A full picker sitting open
               * on the scoring screen presents "which course" as an open
               * question on every match, when it was settled once during
               * setup and is the same answer for the whole field. The rare
               * exception is a pairing that genuinely moved, and that is
               * worth one click.
               *
               * Not disabled, and not hidden: an organizer who needs to
               * record that a match was played somewhere else must be able
               * to, without leaving score entry. Discouraged is the right
               * strength — the default is stated as settled, and changing it
               * is a deliberate act rather than an ambient one.
               *
               * `searchDirectory` is deliberately NOT on here, unlike
               * `RoundVenue`. Adding a course the club has never played, in
               * the middle of entering scores, is setup work reached from the
               * wrong screen; the venue picker on the round is where that
               * belongs.
               */
              (active.courseName && changingCourseFor !== active.id ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontSize: 13 }}>
                  <span className="text-muted">Played at</span>
                  <strong style={{ fontSize: 13 }}>{active.courseName}</strong>
                  <span className="text-muted">· set for this tournament</span>
                  <button
                    type="button"
                    className="btn btn-secondary touch-target"
                    style={{ fontSize: 13, padding: "4px 10px" }}
                    onClick={() => setChangingCourseFor(active.id)}
                  >
                    Change for this match
                  </button>
                </div>
              ) : (
                <CoursePicker
                  label="Played at"
                  // Off, deliberately, and stated rather than left to a
                  // default: adding a course the club has never played, in the
                  // middle of entering scores, is setup work reached from the
                  // wrong screen. The round's venue picker is where that
                  // belongs. See the longer note above.
                  searchDirectory={false}
                  options={[
                    ...venues,
                    ...courseLibrary.filter((c) => !venues.some((v) => v.id === c.id)),
                  ]}
                  disabled={shut}
                  value={courseByMatch[active.id] ?? ""}
                  // Empty means inherit — from the round, then the event. The
                  // label names whatever that resolves to, so "inherit" is a
                  // visible default rather than a blank.
                  noneLabel={active.courseName ? `${active.courseName} (inherited)` : "Not set"}
                  hint={
                    active.courseName
                      ? `This tournament plays at ${active.courseName}. Change it only for a match that was actually played somewhere else.`
                      : undefined
                  }
                  onChange={(id) => {
                    const was = courseByMatch[active.id] ?? "";
                    const matchId = active.id;
                    setCourseByMatch((prev) => ({ ...prev, [matchId]: id }));
                    saveVenue(
                      active,
                      id || null,
                      totalHoles === 9 ? nineByMatch[matchId] ?? "front" : "full",
                      () => setCourseByMatch((prev) => ({ ...prev, [matchId]: was })),
                    );
                  }}
                />
              ))}
            {/* Under the picker that was changed: the line under the match score is
                under the card, a phone's screen away, and a refused venue read as a choice that silently undid. */}
            {(noteAt === "venue" || (venueSaid.current.id === active.id && venueSaid.current.line)) && (
              <div style={{ flexBasis: "100%", visibility: noteAt === "venue" ? undefined : "hidden" }}>{noteAt === "venue" ? statusLine : venueSaid.current.line}</div>
            )}

            {/* Which nine, when this round is 9 holes. Front and back carry
                different pars and stroke indexes, so on a net match this
                decides which holes a player receives shots on. */}
            {totalHoles === 9 && (
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <span className="text-muted">Nine</span>
                <select
                  className="input"
                  style={{ width: "auto", fontSize: 13, padding: "3px 8px" }}
                  disabled={shut}
                  value={nineByMatch[active.id] ?? ""}
                  onChange={(e) => {
                    const nine = e.target.value;
                    const was = nineByMatch[active.id] ?? "";
                    const matchId = active.id;
                    setNineByMatch((prev) => ({ ...prev, [matchId]: nine }));
                    saveVenue(active, courseByMatch[matchId] || null, nine, () =>
                      setNineByMatch((prev) => ({ ...prev, [matchId]: was })),
                    );
                  }}
                >
                  <option value="">— which nine? —</option>
                  <option value="front">Front (1–9)</option>
                  <option value="back">Back (10–18)</option>
                </select>
              </label>
            )}
            {/* Said plainly rather than left to the empty dropdown: the card
                below is already scoreable, and a player would have no reason
                to look at a select they have not been asked about. */}
            {totalHoles === 9 && !nineByMatch[active.id] && (
              <span style={{ fontSize: 13, color: "var(--color-danger)", fontWeight: 500 }}>
                <Icon name="warning-circle" /> Say which nine before scoring — front and
                back have different stroke indexes, so this decides where shots fall.
              </span>
            )}
          </div>

          {/* A casual match's hole results, one hole at a time — the shape every
              other casual card opens on. The grid below is "See the full card". */}
          {effectiveMode === "holes" && casual && cardView === "hole" && (
            <div inert={shut} style={{ margin: "0 0 4px" }}>
              <HoleResultCard
                holes={Array.from({ length: totalHoles }, (_, i) => cardHoles[i] ?? null)}
                aName={active.aName}
                bName={active.bName}
                aLabel={aLabel}
                bLabel={bLabel}
                pars={pars}
                yards={yards}
                strokeIndex={strokeIndex}
                firstHole={firstHole}
                // The same allocation this screen's stroke card and grid use.
                shotsOn={netMode ? (h) => ({ a: strokesGiven.toA[h] ?? 0, b: strokesGiven.toB[h] ?? 0 }) : undefined}
                seenOn={(hole) => pressesOf(active).seenOn(hole)}
                onPick={setHole}
              />
            </div>
          )}

          {effectiveMode === "holes" && !(casual && cardView === "hole") && (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 12, margin: "12px 0", fontSize: 13, flexWrap: "wrap" }}>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span className="sc-key-dot" style={{ background: "var(--color-accent)" }} />
                  {aLabel}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span className="sc-key-dot" style={{ background: "var(--color-text)" }} />
                  Halved
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span className="sc-key-dot" style={{ background: "var(--color-accent-2)" }} />
                  {bLabel}
                </span>
              </div>

              <div className="sc-wrap" inert={shut}>
                <table className="sc" style={{ minWidth: hasCourseData ? (isEighteen ? 900 : 520) : undefined }}>
                  {hasCourseData && (
                    <thead>
                      <tr>
                        <th>Hole</th>
                        {/* THE HOLE NUMBER CARRIES WHO WON IT.

                            The picker below already colours the pressed
                            button, and that is a thing you read one hole at a
                            time. A card is read ACROSS: an organizer wants to
                            see the shape of the match — three in a row, a
                            turn at the tenth — and eighteen small buttons do
                            not show that. Tinting the number does, and costs
                            no space at all.

                            The same two colours as the buttons, so the
                            association is learned once. */}
                        {front.map((i) => (<th key={i} style={wonStyle(cardHoles[i])}>{holeNumber(i, firstHole)}</th>))}
                        {isEighteen && <th className="sc-tot">Out</th>}
                        {back.map((i) => (<th key={i} style={wonStyle(cardHoles[i])}>{holeNumber(i, firstHole)}</th>))}
                        {isEighteen && <th className="sc-tot">In</th>}
                      </tr>
                    </thead>
                  )}
                  <tbody>
                    {hasCourseData && (
                      <>
                        {/* Only when the card HAS lengths — the same rule as
                            ScorecardTable's `hasYards`. A card imported without
                            yardage drew a row of noughts totalling 0. */}
                        {yards.some((y) => typeof y === "number" && y > 0) && (
                          <tr className="sc-ref">
                            <td>{distance.row}</td>
                            {front.map((i) => (<td key={i}>{yards[i] || "-"}</td>))}
                            {isEighteen && <td className="sc-tot">{sum(yards, 0, 9)}</td>}
                            {back.map((i) => (<td key={i}>{yards[i] || "-"}</td>))}
                            {isEighteen && <td className="sc-tot">{sum(yards, 9, totalHoles)}</td>}
                          </tr>
                        )}
                        <tr className="sc-ref sc-par">
                          <td>Par</td>
                          {front.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
                          {isEighteen && <td className="sc-tot">{sum(pars, 0, 9)}</td>}
                          {back.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
                          {isEighteen && <td className="sc-tot">{sum(pars, 9, totalHoles)}</td>}
                        </tr>
                        <tr className="sc-ref">
                          <td>S.I.</td>
                          {front.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                          {isEighteen && <td className="sc-tot" />}
                          {back.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                          {isEighteen && <td className="sc-tot" />}
                        </tr>
                      </>
                    )}
                    <tr>
                      <td>Result</td>
                      {/* Front and back are emitted separately with the total
                          columns between them. Mapping all eighteen in one go
                          skipped the Out and In cells, so every back-nine
                          picker sat one column left of its hole number — the
                          card looked right and pointed at the wrong hole. */}
                      {front.map((i) => (
                        <td key={i} style={{ padding: 2 }}>{pick(i)}</td>
                      ))}
                      {isEighteen && <td className="sc-tot" />}
                      {back.map((i) => (
                        <td key={i} style={{ padding: 2 }}>{pick(i)}</td>
                      ))}
                      {isEighteen && <td className="sc-tot" />}
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}

          {effectiveMode === "result" && (
            <div className="card elev-sm" inert={shut} style={{ margin: "12px 0", gap: 12, background: "var(--color-bg)" }}>
              <div>
                <div className="text-muted" style={{ fontSize: 13, marginBottom: 6 }}>Winner</div>
                <div className="seg">
                  <label className="seg-opt">
                    <input type="radio" name="rwin" checked={winner === "A"} onChange={() => setWinner("A")} />
                    {active.aName}
                  </label>
                  <label className="seg-opt">
                    <input type="radio" name="rwin" checked={winner === "H"} onChange={() => setWinner("H")} />
                    Halved
                  </label>
                  <label className="seg-opt">
                    <input type="radio" name="rwin" checked={winner === "B"} onChange={() => setWinner("B")} />
                    {active.bName}
                  </label>
                </div>
              </div>
              <div className="field">
                <label htmlFor="score-entry-result-margin">Result (e.g. “3&2”, “1 UP”, “AS”)</label>
                {/* Typed, never dictated: the winner is a tap above and the
                    margin a few characters here (Ajay, 2026-11-09). */}
                <input
                  id="score-entry-result-margin"
                  className="input"
                  value={margin}
                  onChange={(e) => setMargin(e.target.value)}
                  placeholder="3&2"
                />
              </div>
              {/* A winner needs a margin: the server refuses the same thing,
                  and "Apply" with this box empty used to record a halved match. */}
              {resultRefusal && (
                <p
                  className={margin.trim() ? undefined : "text-muted"}
                  style={{ fontSize: 13, margin: 0, color: margin.trim() ? "var(--color-danger)" : undefined }}
                >
                  {resultRefusal}
                </p>
              )}
              {asksNines && (
                <NassauNinesField
                  aLabel={active.aName}
                  bLabel={active.bName}
                  value={nines}
                  onChange={(value) => setNinesFor({ id: active.id, value })}
                  problem={ninesProblem}
                />
              )}
              <button type="button" className="btn btn-primary btn-block" disabled={!!resultRefusal || !!ninesProblem} onClick={doApplyResult}>
                <Icon name="check" /> Apply result
              </button>
            </div>
          )}

          {effectiveMode === "handicap" && (
            <div inert={shut} style={{ margin: casual ? "0 0 12px" : "12px 0" }}>
              {/* A casual round's two players know how a hole is won; the
                  match state under the card says who is winning them. */}
              {!casual && (
              <p className="text-muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
                {netMode
                  ? "Enter each player's gross strokes per hole — the net winner (after handicap strokes, marked •) is worked out automatically."
                  : "Enter each player's gross strokes per hole — the lower score wins each hole, straight up."}
              </p>
              )}
              {/* Two windows onto one card, as on a stroke round. On a casual
                  round the other one is at the foot of the card. */}
              {!casual && (
              <div style={{ display: "flex", gap: 6, margin: "0 0 12px" }}>
                {(["hole", "card"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => show(v)}
                    aria-pressed={cardView === v}
                    style={
                      cardView === v
                        ? { color: "var(--color-accent-200)", borderColor: "var(--color-accent)", fontSize: 13 }
                        : { fontSize: 13 }
                    }
                  >
                    <Icon name={v === "hole" ? "ph ph-flag" : "ph ph-table"} /> {v === "hole" ? "Hole by hole" : "Full card"}
                  </button>
                ))}
              </div>
              )}
              {cardView === "hole" ? (
                <HoleByHoleCard
                  // The players are "A" and "B" in every match: without this, the last match's hole and lit player stayed,
                  // and the first score read out for this one went on the wrong card.
                  key={active.id}
                  players={[
                    { id: "A", name: aLabel, shotsOn: (h: number) => strokesGiven.toA[h] ?? 0 },
                    { id: "B", name: bLabel, shotsOn: (h: number) => strokesGiven.toB[h] ?? 0 },
                  ]}
                  cards={{ A: aStrokes, B: bStrokes }}
                  pars={pars}
                  yards={yards}
                  strokeIndex={strokeIndex}
                  holes={totalHoles}
                  firstHole={firstHole}
                  // The phone's holder, by slot, so the mic hears "me".
                  meId={meId === active.aId ? "A" : meId === active.bId ? "B" : undefined}
                  voice={casual}
                  onSet={(pid, i, v, bySpeech) => {
                    // The full card's line on the last speech has been read by the next score.
                    if (speech.current === null) setListenHint("");
                    if (!applyStroke(pid === "A" ? "A" : "B", i, v, bySpeech)) return MATCH_CHANGED_WHILE_SPEAKING;
                  }}
                  spoken={{
                    of: (id) => spoken.of(`${active.id}:${id}`),
                    add: (id, left) => spoken.add(`${active.id}:${id}`, left),
                    pressed: (id, hole) => spoken.pressed(`${active.id}:${id}`, hole),
                  }}
                  onMicLost={() => setListenHint(micStoppedWords("card"))}
                />
              ) : (
              <div className="sc-wrap">
                <table className="sc" style={{ minWidth: isEighteen ? 940 : 540 }}>
                  <thead>
                    <tr>
                      <th>Hole</th>
                      {/* Tinted by who won it — the same wash as the
                          hole-results card, so one card can be read across
                          rather than one hole at a time. */}
                      {front.map((i) => (<th key={i} style={wonStyle(cardHoles[i])}>{holeNumber(i, firstHole)}</th>))}
                      {isEighteen && <th className="sc-tot">Out</th>}
                      {back.map((i) => (<th key={i} style={wonStyle(cardHoles[i])}>{holeNumber(i, firstHole)}</th>))}
                      {isEighteen && <th className="sc-tot">In</th>}
                      {/* The player rows have always emitted a gross total.
                          The header never declared it, so every column in the
                          body sat one place left of its label. */}
                      <th className="sc-tot">Tot</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="sc-ref sc-par">
                      <td>Par</td>
                      {front.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
                      {isEighteen && <td className="sc-tot">{sum(pars, 0, 9)}</td>}
                      {back.map((i) => (<td key={i}>{pars[i] ?? "-"}</td>))}
                      {isEighteen && <td className="sc-tot">{sum(pars, 9, totalHoles)}</td>}
                      <td className="sc-tot">{sum(pars, 0, totalHoles)}</td>
                    </tr>
                    <tr className="sc-ref">
                      <td>S.I.</td>
                      {front.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                      {isEighteen && <td className="sc-tot" />}
                      {back.map((i) => (<td key={i}>{strokeIndex[i] ?? "-"}</td>))}
                      {isEighteen && <td className="sc-tot" />}
                      <td className="sc-tot" />
                    </tr>
                    {(["A", "B"] as const).map((slot) => {
                      const strokes = slot === "A" ? aStrokes : bStrokes;
                      const given = slot === "A" ? strokesGiven.toA : strokesGiven.toB;
                      const name = slot === "A" ? active.aName : active.bName;
                      // The same two players as the legend above, so the same
                      // labels: this table is where the strokes are typed, and
                      // two rows both headed "Dave" is the one place a
                      // collision puts a score on the wrong card.
                      const label = slot === "A" ? aLabel : bLabel;
                      const gross = sum(strokes.filter((s): s is number => s != null), 0, strokes.length);
                      /**
                       * THE SHOTS THIS PLAYER IS GETTING, beside their name.
                       *
                       * The dots on the card are derived from it, and the card
                       * showed the dots and not the number — so a scorer could
                       * see that Bram was getting two on the 1st and had no way
                       * to check whether two was right. The number is what a
                       * player says out loud on the first tee ("you're getting
                       * twenty-two"), and it is the one figure that makes every
                       * dot on the row verifiable.
                       *
                       * The TOTAL, not the handicap, because in match play the
                       * shots are the DIFFERENCE between the two — a 2 playing
                       * a 24 gives 22, and neither 2 nor 24 is the number on
                       * this card. Printing a raw index here would be a figure
                       * that does not add up to the dots beside it.
                       *
                       * Only in net play. In a level match nobody is getting
                       * anything, and a handicap shown on a card it does not
                       * touch invites the reader to think it does.
                       */
                      const shots = given.reduce((t, n) => t + (n ?? 0), 0);
                      return (
                        <tr key={slot}>
                          {/* A TABLE CELL, WITH THE FLEX INSIDE IT.

                              This `<td>` carried `display: flex` directly, and
                              a cell told to be a flex container stops being a
                              table cell: it leaves the column-width algorithm
                              entirely and sizes itself from its own contents.
                              Every other row's first column is measured by the
                              table; these two were not, so the label column
                              was a negotiation between two different rules.

                              Measured on 2026-09-09 it happened to agree —
                              117px on every row — which is exactly why it
                              survived: it is content-dependent, so a longer
                              name, a wider Voice button or a narrower phone
                              can pull the two apart, and when it does the
                              sticky first column shifts and takes all eighteen
                              holes with it.

                              The div does the same job with none of that. */}
                          <td style={{ fontWeight: 500, whiteSpace: "nowrap" }}>
                            <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
                            {label}
                            {netMode && shots > 0 && (
                              <span
                                className="text-muted"
                                title={`${label} receives ${shots} shot${shots === 1 ? "" : "s"} over the round`}
                                style={{ fontWeight: 400, fontSize: 13, fontVariantNumeric: "tabular-nums" }}
                              >
                                +{shots}
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => toggleListenStrokes(slot)}
                              title={`Dictate ${label}'s scores`}
                              style={{ fontSize: 13, padding: "2px 7px", whiteSpace: "nowrap", ...(listening === `hcp-${slot}` ? { color: "var(--color-accent-200)", borderColor: "var(--color-accent)" } : {}) }}
                            >
                              <Icon name={listening === `hcp-${slot}` ? "ph-fill ph-microphone" : "ph ph-microphone"} style={{ fontSize: 13 }} />{" "}
                              {listening === `hcp-${slot}` ? "Listening…" : "Voice"}
                            </button>
                            </span>
                          </td>
                          {front.map((i) => (
                            <ScoreCell
                              key={i}
                              hole={i}
                              value={strokes[i] ?? null}
                              par={pars[i]}
                              shots={given[i]}
                              who={name}
                              shotsFor={label}
                              firstHole={firstHole}
                              onSet={(v) => applyStroke(slot, i, v)}
                            />
                          ))}
                          {isEighteen && <td className="sc-tot">{sum(strokes.slice(0, 9).map((s) => s ?? 0), 0, 9) || "—"}</td>}
                          {back.map((i) => (
                            <ScoreCell
                              key={i}
                              hole={i}
                              value={strokes[i] ?? null}
                              par={pars[i]}
                              shots={given[i]}
                              who={name}
                              shotsFor={label}
                              firstHole={firstHole}
                              onSet={(v) => applyStroke(slot, i, v)}
                            />
                          ))}
                          {isEighteen && <td className="sc-tot">{sum(strokes.slice(9, totalHoles).map((s) => s ?? 0), 0, totalHoles - 9) || "—"}</td>}
                          <td className="sc-tot">{gross || "—"}</td>
                        </tr>
                      );
                    })}
                    {/* Same trap as the row above: mapping all eighteen in
                        one pass and pushing the totals to the end put every
                        back-nine result under the wrong hole number. */}
                    <tr>
                      <td>Net result</td>
                      {front.map((i) => (
                        <td key={i}>{holeMark(cardHoles[i], aInitials, bInitials)}</td>
                      ))}
                      {isEighteen && <td className="sc-tot" />}
                      {back.map((i) => (
                        <td key={i}>{holeMark(cardHoles[i], aInitials, bInitials)}</td>
                      ))}
                      {isEighteen && <td className="sc-tot" />}
                      <td className="sc-tot" />
                    </tr>
                  </tbody>
                </table>
              </div>
              )}
              {/* The prompt for THIS mic, which dictates strokes, and what the
                  mic does. Only beside the grid, where those mics are. The
                  screen's one note used to sit with the hole-results mic (gone,
                  2026-11-09), in a mode never shown with this one, so these
                  mics had no note on screen at all. WHAT A MIC DID is said on
                  both views (26 Dec 2026): she may have gone to the holes, or
                  from them, while it listened. */}
              {(cardView === "card" || listenHint !== "") && (
                <p className="text-muted" style={{ fontSize: 13, margin: "8px 0 0" }}>
                  {listenHint || "Tap a player's mic and read their scores in order, e.g. “four, par, birdie, six”."}
                </p>
              )}
              {cardView === "card" && <MicNote style={{ marginTop: 4 }} />}
              <SpokenLeft cards={SLOTS.map((slot) => ({ who: slot === "A" ? active.aName : active.bName, left: spoken.of(`${active.id}:${slot}`) }))} firstHole={firstHole} />
            </div>
          )}

          {/* Never shorter while its match is open: at the end of the page a shorter page pulls the card down under the hand. */}
          <div key={`said-${active.id}`} style={{ display: "flow-root" }} ref={(el) => { if (el) el.style.minHeight = `${el.offsetHeight}px`; }}>
          {standing}{" "}

          {/* Nothing to draw on a round nobody reviews unless there is a
              concession to undo — an empty strip otherwise. A match conceded
              after nine holes is settled too: its card is not, and reading the
              card alone left no way to undo one that was recorded by mistake.
              One kept beneath a won card is undone here too, or it would
              decide the match again the next time a score is put right. */}
          {(resolution.complete || !!active.forfeitedBy) && (reviews || (isAdmin && concededHere)) && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
                marginTop: 12,
                padding: "10px 12px",
                background: "var(--color-bg)",
                borderRadius: "var(--radius-md)",
              }}
            >
              {/* No review state on a round nobody reviews — see `reviews`. */}
              {reviews && (
              <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <Icon name="seal-check" style={{ color: "var(--color-accent-200)" }} />
                <span className={`tag ${CONFIRM_META[activeStatus]?.tag ?? "tag-neutral"}`}>
                  {CONFIRM_META[activeStatus]?.label ?? activeStatus}
                </span>
              </span>
              )}
              {/* WRAPS. Dispute, Confirm result and Reopen side by side are wider than a phone: the row
                  ran off the right edge, the page grew wider than the screen, and the phone zoomed out
                  so that a tap landed beside the button meant (2026-10-21, the match-results walk). */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, minWidth: 0 }}>
                {reviews && activeStatus !== "confirmed" && activeStatus !== "auto-confirmed" && (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={doDispute}>
                      <Icon name="warning" /> Dispute
                    </button>
                    <button type="button" className="btn btn-primary" onClick={doConfirm}>
                      <Icon name="check" /> Confirm result
                    </button>
                  </>
                )}
                {/* Organizer-only: reopening undoes an approval, and the
                    action refuses anyone else. Showing it to assistants would
                    hand them a button that only ever errors. */}
                {isAdmin && reviews && (
                  <button type="button" className="btn btn-secondary" onClick={doReopen}>
                    <Icon name="lock-key-open" /> Reopen
                  </button>
                )}
                {/* Same rule, same reason — `forfeitMatch` calls
                    `requireAdminEvent`, so an assistant would get a button
                    that only ever errors. Undo only; recording one is offered
                    below, where there is room to say which side. */}
                {isAdmin && concededHere && (
                  <ConfirmButton
                    className="btn btn-secondary"
                    icon="arrow-counter-clockwise"
                    label="Undo concession"
                    title="Undo the concession"
                    confirmLabel="Undo it"
                    note={active.forfeitedBy ? "Puts the match back to whatever the card says." : "The scores decide the match, and the concession does not come back."}
                    disabled={saveState === "saving"}
                    onConfirm={() => doForfeit("")}
                  />
                )}
              </div>
              {noteAt === "review" && <div style={{ flexBasis: "100%" }}>{statusLine}</div>}
            </div>
          )}

          {/* CONFIRMED SINCE THIS SCREEN DREW IT: nothing was saved, and the desk is asked, by the match's name (it may not be the one open).
              One box at a time, the first asked first; each is brought into view as it opens (keyed by its match). */}
          {confirmedAsk && (
            <div key={confirmedAsk.id} style={{ marginTop: 12, minWidth: 0 }} ref={bringIntoView}>
              <DeskConfirmedMatch
                match={confirmedAsk.match}
                said={confirmedAsk.said}
                busy={false}
                onKeep={() => answerConfirmed(false)}
                onChange={() => answerConfirmed(true)}
              />
            </div>
          )}

          {casual ? (
            /* A CASUAL MATCH'S FOOT: the other window onto the card, and the
               other ways to write it down. No Clear beside the card being kept
               on the course — a wrong hole is fixed by tapping it — and no
               Leaderboard: where the match stands is on this same screen. */
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--color-divider)" }}>
              {(effectiveMode === "handicap" || effectiveMode === "holes") && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => show(cardView === "hole" ? "card" : "hole")}
                >
                  <Icon name={cardView === "hole" ? "ph ph-table" : "ph ph-flag"} />{" "}
                  {cardView === "hole" ? "See the full card" : "Back to the hole"}
                </button>
              )}
              {availableModes.length > 1 && !showModes && (
                <button type="button" className="btn btn-ghost" style={{ minHeight: 44, fontSize: 14 }} onClick={() => setShowModes(true)}>
                  <Icon name="pencil-simple" /> Enter it a different way
                </button>
              )}
            </div>
          ) : (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 14,
              paddingTop: 12,
              borderTop: "1px solid var(--color-divider)",
            }}
          >
            <span className="text-muted" style={{ fontSize: 13 }}>
              {/* What the match SAYS when nobody played it out. The holes-won
                  line is meaningless on a conceded match — it reads 0 · 0 —
                  and printing it there was the screen offering a statistic
                  about a thing that did not happen. */}
              {lostByAbsence(active)
                ? `${whoGave} did not turn up.`
                : active.forfeitedBy
                  ? `Conceded by ${whoGave}.`
                  : `Holes won — ${aLabel} ${holesWonA} · ${bLabel} ${holesWonB}`}
            </span>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-secondary" style={{ minWidth: 76 }} disabled={shut} onClick={() => setClearAsked(clearAsked === active.id ? "" : active.id)}>
                {clearAsked === active.id ? "Keep" : "Clear"}
              </button>
              <Link className={room ? "btn btn-secondary" : "btn btn-primary"} href="/leaderboard">
                <Icon name="ranking" /> Leaderboard
              </Link>
            </div>
            {/* Its room is kept once it has been asked: a page scrolled to its end that grows shorter pulls the card down. */}
            <div key={`asked-${active.id}`} style={{ flexBasis: "100%" }} ref={(el) => { if (el) el.style.minHeight = `${el.offsetHeight}px`; }}>
              {clearAsked === active.id && (
                <AskedUnder
                  says={`Clear ${versusOf(active)}? Every hole, the result and both cards are taken off.`}
                  yes="Clear the match"
                  off={shut}
                  onYes={() => {
                    setClearAsked("");
                    doClear();
                  }}
                />
              )}
            </div>
            {noteAt === "foot" && <div style={{ flexBasis: "100%" }}>{statusLine}</div>}
          </div>
          )}

          {/* RECORDING A CONCESSION — the three ordinary ways a match ends
              without a card, and until now the app could record none of them.

              Below the card rather than beside Confirm, deliberately: this is
              not a verdict on what was played, it is a statement that it was
              not. And it names the side explicitly — "forfeit" alone is the
              one word an organizer could plausibly attach to the wrong player
              in a hurry, which is why each button says whose concession it is
              and asks again before writing.

              Organizer-only, matching the action, which refuses one on a match already
              won on its card (`concessionRefusal`). Hidden then, and once one is recorded;
              the undo lives beside the status above, where the state is. */}
          {/* Folded on a casual round, under the question a friendly asks:
              the paragraph and two buttons were a third of the card, for the
              rare round that is given up. */}
          {isAdmin && !active.forfeitedBy && !concessionRefusal(holes, storedMatchStart(holes, wentOff)) && foldIf(casual, "Somebody conceded?", (
            <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--color-divider)" }}>
              <span className="card-kicker">Not played out</span>
              <p className="text-muted" style={{ fontSize: 13, margin: "4px 0 8px", lineHeight: 1.55 }}>
                A concession, a walkover or a withdrawal (Rule 3.2b(1)). The other player takes the
                match, and no holes are invented to make it look played.
              </p>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {[
                  { id: active.aId, label: aLabel },
                  { id: active.bId, label: bLabel },
                ].map((side) => (
                  <ConfirmButton
                    key={side.id}
                    className="btn btn-secondary"
                    style={{ fontSize: 13 }}
                    icon="flag"
                    label={`${side.label} concedes`}
                    saysAName
                    title={`Record that ${side.label} conceded`}
                    confirmLabel="Record it"
                    note="Settles the match without a card. It can be undone."
                    disabled={saveState === "saving"}
                    onConfirm={() => doForfeit(side.id)}
                  />
                ))}
              </div>
            </div>
          ))}
          </div>
          </>
          )}
          </Frame>
        </div>
        )}
        {scoredNowhere && (isStaff || active.status !== "confirmed") && (
          <VenuePrompt
            key={`where-${active.id}`}
            matchId={active.id}
            holes={holes.length || 18}
            library={courseLibrary}
            aName={active.aName}
            bName={active.bName}
            scored
          />
        )}
      </div>
    </>
  );
}

/** The match in the new look's frame, or as it is. The foot has words only: a match saves itself, and its words are as long whatever they say. */
function Frame({ room, kicker, title, says, children }: { room: boolean; kicker: string; title: string; says: string; children: ReactNode }) {
  if (!room) return children;
  return (
    <EntryRoom kicker={kicker} title={title} state={null} approved={false} figures={[]} line={{ lead: title, says: `· ${says}` }} press={null} refused={null} refusedWayOut={null}>
      {children}
    </EntryRoom>
  );
}

/** `body` as it is, or folded under `label` — a casual round's rare controls. */
function foldIf(fold: boolean, label: string, body: ReactNode): ReactNode {
  if (!fold) return body;
  return (
    <details style={{ marginTop: 12 }}>
      <summary
        className="touch-target"
        style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 14, color: "var(--color-neutral-400)", listStyle: "none" }}
      >
        <Icon name="caret-down" aria-hidden /> {label}
      </summary>
      {body}
    </details>
  );
}

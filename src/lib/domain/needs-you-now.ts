import type { ReviewQueue } from "./review-queue";
import { putRightHref } from "./course-put-right";
import type { EventNext, EventPhase, NextJobKey } from "./event-next";
import { GUEST_WORDS } from "./guest-entry";
import { LAUNCH_WORDS, publishTimesAct } from "./launch-words";
import type { TournamentStatus, WayOut } from "./tournament-status";
import { addDays, shortDate } from "./round-dates";
import { CORRECT_STROKES, GIVE_STROKES, NEEDS_STROKES_ANCHOR, scratchJobSaid, strokesJobSaid } from "./committee-figure";

/**
 * THE ORGANIZER'S TO-DO LIST ON THE DAY — Ajay, 2026-10-05.
 *
 * Read off the dashboard at 393px: a disputed result was a paragraph in the
 * status card, cards to approve were an "Awaiting review" tile, and "1
 * disputed" sat under the round's progress bar. All three were right; an
 * organizer on a phone had to find them. This is one list — a line per thing
 * to do, each with the screen it is done on.
 *
 * From `state.reviewing` only, so it cannot disagree with the counts on the
 * same screen. Disputes first: they block finishing the tournament
 * (`finishRefusal`), and approving is never the answer to one.
 */
export interface NeedsYouItem {
  key: "disputed" | "review" | "knockouts" | "lineup" | "course";
  text: string;
  href: string;
  action: string;
  /** The round the line is about, when the screen knows it (a knockout's only round): its moved door opens at that round. */
  roundId?: string;
}

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** Where a match is: itself, its round, and whether Score entry marks the place it is signed off (`#sign-off`). */
export type MatchPlace = { id: string; stageId: string; marked: boolean };

export function needsYouNow(input: {
  reviewing: ReviewQueue;
  /** The first match that waits to be signed off (`firstMatchWaiting`). */
  firstMatch?: MatchPlace;
  /** The event's one knockout round, when it has exactly one: where a reported result is approved (Score entry, at that round). */
  knockoutRoundId?: string;
  /**
   * A team cup's sessions, in order (2026-10-06). Its job before every
   * session is the lineup — picked, then announced — so a drafted lineup is
   * waiting on the organizer, and so is the NEXT session with none. Only the
   * next: Sunday's singles are not Saturday morning's problem.
   */
  cup?: { sessions: { id?: string; name: string; published: boolean; matches: number }[] };
  /**
   * Rounds with no course, in playing order: scored (`roundsToPutRight`), put right above the rounds, or a published one still to be
   * scored (`roundsStillToGetACourse`), where the course is chosen on the round itself.
   */
  noCourse?: readonly { stageId: string; said: string; unscored?: boolean }[];
}): NeedsYouItem[] {
  const q = input.reviewing;
  const items: NeedsYouItem[] = [];

  if (q.disputed > 0) {
    items.push({ key: "disputed", text: `${n(q.disputed, "disputed result", "disputed results")} to settle`, href: "/entry", action: "Settle it" });
  }

  // Before the approvals: choosing the course works the results again, and one that changes is approved again.
  for (const r of input.noCourse ?? []) items.push({ key: "course", text: r.said, href: r.unscored ? `/stages?round=${encodeURIComponent(r.stageId)}` : putRightHref(r.stageId), action: "Choose the course", roundId: r.stageId });

  const toApprove = [
    q.cards > 0 ? n(q.cards, "card", "cards") : "",
    q.matches > 0 ? n(q.matches, "match result", "match results") : "",
  ].filter(Boolean);
  if (toApprove.length > 0) {
    // A match that waits is named: with no name Score entry opens the round's first match, which may not be one.
    const at = q.matches > 0 ? input.firstMatch : undefined;
    const href = at ? `/entry?round=${encodeURIComponent(at.stageId)}&m=${encodeURIComponent(at.id)}${at.marked ? "#sign-off" : ""}` : "/entry";
    items.push({ key: "review", text: `${toApprove.join(" and ")} to approve`, href, action: "Review" });
  }

  if (q.knockouts > 0) {
    items.push({
      key: "knockouts",
      text: `${n(q.knockouts, "knockout result", "knockout results")} reported`,
      href: "/bracket",
      action: "Review",
      ...(input.knockoutRoundId ? { roundId: input.knockoutRoundId } : {}),
    });
  }

  // After the results: a pairing waits on a person, a result waits on a field.
  for (const s of input.cup?.sessions ?? []) {
    if (!s.published && s.matches > 0) {
      items.push({ key: "lineup", text: `${s.name} lineup is ready to announce`, href: "/cup", action: "Announce", ...(s.id ? { roundId: s.id } : {}) });
    }
  }
  const next = input.cup?.sessions.find((s) => !s.published && s.matches === 0);
  if (next) items.push({ key: "lineup", text: `${next.name} has no lineup yet`, href: "/cup", action: "Set the lineup", ...(next.id ? { roundId: next.id } : {}) });

  return items;
}

/**
 * WHAT'S NEXT, ACROSS THE CLUB — the secretary's home (the panel's item 4,
 * approved by Ajay, 2026-10-24).
 *
 * `needsYouNow` above is the open tournament's results waiting on a person.
 * This is the club's calendar of jobs: for every tournament the secretary runs,
 * the next thing it is waiting on them for, one line each, in the order they
 * fall due —
 *
 *   entries    "Entries close Fri 24 Oct · 3 entries awaiting approval"
 *   tee sheet  "Round 1 tee sheet for Sat 25 Oct is not published"
 *   launch     "Starts Sat 25 Oct · ready to launch"
 *   draw       "Round 2 is not drawn yet"              (the next action, once live)
 *   cards      "Round 2: 4 cards not returned"
 *   results    "Every round closed · results not released"
 *
 * — each with the one button that goes to the screen that does it.
 *
 * EVERY FIGURE IS THE SCREEN'S OWN (`docs/one-rule-one-place.md`). The service
 * that gathers these facts (`services/whats-next.ts`) asks the same functions
 * the screens they point to ask: entries awaiting approval as Entries lists
 * them (`awaitingApproval`), the round the tee-sheet screen opens on
 * (`nextUnplayedRound`) and its `teeSheetPublished`, the board's round and its
 * `boardProgress`. This function only words and orders them, so the home
 * cannot disagree with the screen it sends the secretary to.
 *
 * THE TOURNAMENT'S OWN JOB IS THE MACHINE'S (state machine PR 6, J15): the one
 * next action of `tournamentStatus(facts)` — launch it, draw the next round,
 * date the next week, complete it — WITH ITS REFUSAL. So the home never says
 * "Complete the tournament" over a card the dashboard then refuses to complete
 * on (D3): it says the refusal and offers its way out. And a knockout whose
 * Final is decided reaches the home at all, which "every round closed" never
 * let it do — nobody closes a Bracket Stage (D3k).
 */

/**
 * The screens a job may send somebody to — and so the only ones `enterTournament` will open with one.
 * Rounds & formats joined with the machine's next actions (PR 6): a live tournament's next round is
 * drawn there, and a league's next week is dated there.
 */
export const JOB_SCREENS = ["/registration", "/foursomes", "/stages", "/entry", "/dashboard"] as const;
export type JobScreen = (typeof JOB_SCREENS)[number];
const isLegacyJobScreen = (v: unknown): v is JobScreen =>
  typeof v === "string" && (JOB_SCREENS as readonly string[]).includes(v);

/**
 * THE ROOMS A LINE ON WHAT'S NEXT MAY OPEN ANOTHER EVENT AT (S3): the job screens above, and the rooms a set-up stop opens
 * (`ROOM_OF` in `event-next.ts`), the bracket, the cup's lineup and Winners & money. Nothing else is ever a place
 * `enterTournament` redirects to.
 */
const JOB_ROOMS: readonly string[] = [...JOB_SCREENS, "/event", "/grouping", "/prizes", "/teams", "/cup", "/bracket", "/money"];
/** What may follow a room: `?job=publish|final` (a press door's dialog), `?round=<id>`, and a `#place` on the screen. Nothing else. */
const DOOR_TAIL = /^(?:\?(?:job=(?:publish|final)|round=[A-Za-z0-9_-]{1,64}))?(?:#[a-z][a-z-]{0,40})?$/;

/**
 * IS THIS ONE OF THE PLACES A JOB'S DOOR LEADS (the guard `enterTournament` asks before it redirects)? A room from `JOB_ROOMS`
 * with at most a round, a `?job=` word or a `#place` after it. A URL, a path of another shape and any other query are refused:
 * the value arrives from the client like every argument of a `"use server"` export.
 */
export const isJobScreen = (v: unknown): v is string => {
  if (typeof v !== "string" || v.length > 120) return false;
  const at = v.search(/[?#]/);
  const room = at === -1 ? v : v.slice(0, at);
  return JOB_ROOMS.includes(room) && DOOR_TAIL.test(at === -1 ? "" : v.slice(at));
};

/** How far ahead an unpublished tee sheet is a job. A sheet for a round next month is not this week's work. */
export const TEE_SHEET_AHEAD_DAYS = 14;

export interface TournamentJobFacts {
  eventId: string;
  name: string;
  /** Entries waiting for the committee to approve — `awaitingApproval`, as Entries lists them. */
  awaitingApproval: number;
  /** The sign-up deadline, `yyyy-mm-dd`, or "" when none parses. */
  entriesClose: string;
  /**
   * The round the tee-sheet screen opens on (`state.nextUnplayedRound`), when
   * the tournament has a field to draw it from. Null when there is none.
   */
  nextSheet: {
    roundId?: string;
    round: string;
    day: string;
    published: boolean;
    /** Whether a sheet is saved at all. Absent reads as saved: only a known `false` lets a league's week or a cup's session go without. */
    saved?: boolean;
  } | null;
  /** The board's round (`state.boardStage`) and its `boardProgress`. Null with no round. */
  board: {
    /** The round's id, so "Close Round 1" opens that round (`/stages?round=`). Optional for older callers. */
    roundId?: string;
    round: string;
    day: string;
    closed: boolean;
    unit: "cards" | "matches" | "sides" | "ties" | "manual";
    started: number;
    certified: number;
    total: number;
  } | null;
  /**
   * THE MACHINE'S ANSWER for this tournament (`tournamentStatus(facts)`): its
   * step, the line under "Play over", whether results are in unlaunched, and
   * THE one next action with its refusal and way out. Never worked out here.
   */
  status: Pick<TournamentStatus, "step" | "chipDetail" | "underWayUnlaunched" | "nextAction" | "rounds">;
  /** Its first and last day, `yyyy-mm-dd` or "" — when a launch falls due. */
  startOn: string;
  endOn: string;
  /**
   * Disputed results waiting to be settled (`state.reviewing.disputed`, as `needsYouNow` counts them).
   * A dispute outranks chasing cards: approving is never the answer to one. Absent is none.
   */
  disputed?: number;
  /**
   * THE EARLIEST OPEN NET ROUND WITH PLAYERS WHO NEED STROKES FROM THE COMMITTEE (lane N) — the first round
   * of `playersNeedingFigure`, which asks `needsCommitteeFigure`. Absent or null is nobody.
   */
  strokes?: { roundId: string; round: string; day: string; count: number } | null;
  /**
   * THE FIRST OPEN NET ROUND WHERE A PLAYER WITH NO INDEX WAS FROZEN AT THE SCRATCH FIGURE with nothing given
   * (`scoredAsScratch`): a staff correction, not a Give. Absent or null is nobody.
   */
  scratch?: { roundId: string; round: string; count: number } | null;
  /**
   * THE MORNING REMINDER (J39/J40 PR 3B, N3): guests may enter themselves, entries are NOT open, and today is a day of
   * play at the club. `closedDay` is the closing day (`yyyy-mm-dd`), "" where the organizer closed entries by hand.
   * Computed in `services/whats-next.ts`; this module only words and orders it. Absent or null is nothing to say.
   */
  guestMorning?: { closedDay: string } | null;
}

/**
 * `settle` and `close` are jobs on the home and the one button (the panel's ruling on the stepper,
 * 9 Nov): a disputed result, and a round whose every card is in but which nobody has closed. `waiting`
 * and `reopen` are only ever a tournament's own answer (`tournamentJob`) — nothing to do yet, and a
 * completed tournament's remedy — never a line on the home.
 */
export type ClubJobKey =
  | "entries"
  | "guests-today"
  | "strokes"
  | "settle"
  | "tee-sheet"
  | "launch"
  | "schedule"
  | "draw"
  | "cards"
  | "close"
  | "results"
  | "waiting"
  | "reopen"
  | "share";

export interface ClubJob {
  key: ClubJobKey;
  eventId: string;
  eventName: string;
  text: string;
  href: JobScreen;
  action: string;
  /** The day it falls due, `yyyy-mm-dd` — what the list is ordered by. */
  due: string;
  /** The round it opens, for a job done on one round (`Close Round 1`, a draw): `/stages?round=`. */
  roundId?: string;
  /** Where on that screen it lands (`#needs-strokes`, the band), when the job has one place. */
  hash?: string;
}

/** A job's link on its own tournament: the round it opens and the place on the screen (`jobHref`). */
export function jobHref(j: Pick<ClubJob, "href" | "roundId" | "hash">): string {
  const base = j.roundId && j.href === "/stages" ? `/stages?round=${j.roundId}` : j.href;
  return j.hash ? `${base}#${j.hash}` : base;
}

/**
 * @deprecated S3: What's next no longer orders by this (one line per event, `whatsNext`). It is kept only for
 * `tournamentJob`'s legacy shim below, which picks one tournament's first job, until S6 deletes both.
 *
 * On the same day, the job earlier in a tournament's life first — and a dispute before the cards it
 * holds up. Launch before the tee sheet (the panel, 9 Nov): while setting up, the one button is
 * Launch, and a first round's sheet falls due on the first day, the day a launch does.
 */
const LEGACY_JOB_ORDER: Record<ClubJobKey, number> = {
  entries: 0,
  // The morning reminder follows the entries line: both are about who is in the field today.
  "guests-today": 0.5,
  // Launch before strokes (the Tournament Director, 16 Nov): giving strokes does not hold a launch —
  // the launch dialog lists it as still open, to do after — and under Rule 3.3b(4) the Committee's
  // deadline for a player's handicap is the round's first card, so a strokes line is due on its
  // round's day. A launch is due on the first day, never after Round 1's, so on a tie Launch leads.
  launch: 1,
  strokes: 2,
  "tee-sheet": 3,
  schedule: 4,
  draw: 5,
  settle: 6,
  cards: 7,
  close: 8,
  results: 9,
  waiting: 10,
  reopen: 11,
  share: 12,
};

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * "RESULTS ARE READY, SHARE THEM" (B32): a tournament the secretary completed within this many club days
 * is offered once on the home, linking to the existing Share card (`#home-share`). It is a window, not a
 * stored "seen" flag: it falls away on its own, and a Reopen clears `completedAt` so it goes at once.
 */
export const RESULTS_READY_DAYS = 7;

/** A completed tournament and the club day it was completed on (`clubToday(zone, completedAt)`), `yyyy-mm-dd`. */
export interface CompletedFacts {
  eventId: string;
  name: string;
  completedOn: string;
}

/** The share line's words and where its press lands: the Share card on the event's own home. */
export const RESULTS_READY_TEXT = "Results are ready · share them with the players";
export const SHARE_ACTION = "Share the results";
export const SHARE_HREF = "/dashboard#home-share";

/**
 * THE SHARE WINDOW (B32, absorbed by S3): the complete phase's one quiet job, handed to `eventNext` as its `share` fact. Null outside
 * the window, for a malformed or future day, and for a Reopened event (its `completedAt` is cleared, so it has no day at all).
 */
export function resultsReadyShare(completedOn: string, today: string): { text: string; href: string } | null {
  if (!isIso(completedOn) || !isIso(today)) return null;
  if (completedOn > today || completedOn < addDays(today, -RESULTS_READY_DAYS)) return null;
  return { text: RESULTS_READY_TEXT, href: SHARE_HREF };
}

/** A launch is a job once the first day is this near — the tee sheet's fortnight. */
export const LAUNCH_AHEAD_DAYS = TEE_SHEET_AHEAD_DAYS;

/**
 * THE TOURNAMENT'S OWN JOB — its next action, as the machine gives it.
 *
 *   setting up   Launch, when the first day is within a fortnight and not yet
 *                gone (a championship in March is not this week's work, and
 *                one whose dates went by unlaunched is the Tournaments list's
 *                "Dates passed", not a job) — or at once when results are in
 *                on it unlaunched (D2, D5)
 *   live         the next round's draw or the next week's day, when that is
 *                the next action; Complete is NOT a job while golf is being
 *                played — the cards are
 *   play over    Complete, or its refusal: "1 result is still waiting to be
 *                signed off" with Open Score entry, never a button the
 *                dashboard would refuse (D3)
 *   completed    nothing: a completed tournament never appears
 *
 * A refused action goes to its way out when that is a job's screen, and to the
 * dashboard otherwise, where the refusal is said in place with its way out.
 */
function lifecycleJob(t: TournamentJobFacts, today: string, day: (iso: string) => string, window = true): ClubJob | null {
  const st = t.status;
  const next = st.nextAction;
  if (!next) return null;
  const base = { eventId: t.eventId, eventName: t.name };
  const refused = (lead: string): Pick<ClubJob, "text" | "href" | "action"> => {
    const way = next.wayOut;
    const out = way && isLegacyJobScreen(way.href) ? way.href : null;
    return {
      text: lead ? `${lead} · ${next.disabledBecause ?? ""}` : (next.disabledBecause ?? ""),
      href: out ?? "/dashboard",
      action: out && way ? way.says : next.kind === "launch" ? "Finish setting up" : "Open the dashboard",
    };
  };
  const pressed = (href: string): JobScreen => (isLegacyJobScreen(href) ? href : "/dashboard");

  if (st.step === "setting-up" && next.kind === "launch") {
    const first = isIso(t.startOn) ? t.startOn : "";
    const last = isIso(t.endOn) ? t.endOn : first;
    const soon = !!first && first <= addDays(today, LAUNCH_AHEAD_DAYS) && last >= today;
    // The home waits for the fortnight; the tournament's own button does not (`tournamentJob`).
    if (window && !soon && !st.underWayUnlaunched) return null;
    const lead = st.underWayUnlaunched ? "Results are in · not published" : first ? `Starts ${day(first)}` : "No dates yet";
    const due = first && first > today ? first : today;
    if (!next.enabled) return { ...base, key: "launch", due, ...refused(lead) };
    return { ...base, key: "launch", text: `${lead}${st.underWayUnlaunched ? "" : ` · ${LAUNCH_WORDS.phase.toLowerCase()}`}`, href: "/dashboard", action: next.label, due };
  }
  if (st.step === "live" && (next.kind === "draw" || next.kind === "schedule")) {
    return {
      ...base,
      key: next.kind,
      text: next.kind === "draw" ? "The next round is not drawn yet" : "The next week has no day or deadline yet",
      href: pressed(next.href),
      action: next.label,
      due: today,
      ...(next.roundId ? { roundId: next.roundId } : {}),
    };
  }
  if (st.step === "play-over" && next.kind === "complete") {
    if (!next.enabled) return { ...base, key: "results", due: today, ...refused("") };
    return { ...base, key: "results", text: st.chipDetail, href: pressed(next.href), action: next.label, due: today };
  }
  return null;
}

/**
 * @deprecated S3: the old list, one line per JOB with a fortnight's window, kept ONLY so the legacy `tournamentJob` below and the
 * tests that pin its arithmetic still run. What's next on the screen is `whatsNext` (one line per EVENT, from `eventNext`).
 * Deleted with `tournamentJob` in S6.
 */
export function whatsNextLegacy(input: {
  tournaments: readonly TournamentJobFacts[];
  /** Today at the club, `clubToday(zone)`. Required: this module has no clock. */
  today: string;
} & (
  | {
      /** How the club writes a day — `shortDate`'s locale. */
      locale: string;
      day?: undefined;
    }
  | {
      /** Or the club's own day-writer, handed in. */
      day: (iso: string) => string;
      locale?: undefined;
    }
)): ClubJob[] {
  const { today } = input;
  const day = input.day ?? ((iso: string) => shortDate(iso, input.locale));
  return byDue(input.tournaments.flatMap((t) => jobsOf(t, today, day, true)));
}

/* ------------------------------------------------------------------------------------------------------------------ */
/*  WHAT'S NEXT, ONE LINE PER EVENT (navigation slice S3)                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * ONE LINE PER EVENT, taken from `eventNext(...).job` and never worked out here (`next-has-one-owner.test.ts`). The line says the
 * event's name, its phase and its one job; a job with a door has a button, and a job that waits (`quiet`) is a quiet line with none.
 * A complete event has no line at all, bar its share line inside the window (B32); a results-final event has its prizes to award.
 *
 * `door` is the event's own: `press` (Publish to players, Make results final) opens that dialog on the event's home
 * (`/dashboard?job=publish`), `go` opens the room that does the job. The refused job (a publish the machine refuses) offers its
 * way out instead of a press that would be refused.
 */
export interface NextLine {
  key: NextJobKey;
  eventId: string;
  eventName: string;
  phase: EventPhase;
  phaseWord: string;
  text: string;
  /** The button's words; null for a quiet line. */
  action: string | null;
  /** Where the button leads, for another event: a path `isJobScreen` accepts. Null with no button. */
  href: string | null;
  quiet: boolean;
  /** The day it falls due, `yyyy-mm-dd`, which is what the list is ordered by. */
  due: string;
  roundId: string | null;
}

export interface NextLineInput {
  eventId: string;
  name: string;
  next: EventNext;
  /** `lineDue` of it. */
  due: string;
}

/** What a press door says when it is pressed from another event's line: the home of that event, with its dialog open. */
export const PRESS_DOOR_HREF = { publish: "/dashboard?job=publish", final: "/dashboard?job=final", reopen: "/dashboard" } as const;

/** One event's line, or null when it has none (a complete event outside its share window). */
export function nextLineOf(e: NextLineInput): NextLine | null {
  const { next } = e;
  const job = next.job;
  if (next.phase === "complete" && job.key !== "share") return null;
  // ANOTHER tournament's line says the gate's sentence where a set-up job carries it (a round owed its course: its own Now says
  // the step's words). Set-up jobs only: a refused final's text is its chip and its refusal the machine's, and that line keeps its words.
  const text = job.key === "setup" && job.refusal ? job.refusal : job.text;
  const base = { key: job.key, eventId: e.eventId, eventName: e.name, phase: next.phase, phaseWord: next.phaseWord, text, due: e.due, roundId: job.roundId };
  const none = { action: null, href: null, quiet: true };
  const door = job.door;
  if (door.kind === "none") return { ...base, ...none };
  // A refused press says its refusal and offers its way out; it never offers the press itself.
  if (!job.enabled) {
    const way = job.wayOut;
    return way && isJobScreen(way.href) ? { ...base, action: way.says, href: way.href, quiet: false } : { ...base, ...none };
  }
  const href = door.kind === "press" ? PRESS_DOOR_HREF[door.act] : door.href;
  if (!isJobScreen(href)) return { ...base, ...none };
  const action = job.action ?? (job.key === "share" ? SHARE_ACTION : null);
  return action ? { ...base, action, href, quiet: false } : { ...base, ...none };
}

/**
 * The day a line falls due, from the event's own facts: an approval is due when entries close, a tee sheet on its round's day, a
 * publish or a set-up stop on the first day while that is ahead, the share line on the day it was completed, and a quiet wait on
 * the day it waits for. Everything else (a dispute, cards, strokes, the morning, a draw, prizes) is due today.
 */
export function lineDue(
  next: EventNext,
  w: { today: string; startOn: string; entriesClose: string; nextRoundDay: string; completedOn: string },
): string {
  const { today } = w;
  const ahead = (d: string) => (isIso(d) && d > today ? d : today);
  switch (next.job.key) {
    case "entries":
      return isIso(w.entriesClose) && w.entriesClose >= today ? w.entriesClose : today;
    case "tee-sheet":
      return isIso(w.nextRoundDay) ? w.nextRoundDay : today;
    case "waiting":
      if (next.phase === "upcoming" || next.phase === "between-rounds") return ahead(w.nextRoundDay);
      return isIso(w.entriesClose) && w.entriesClose >= today ? w.entriesClose : ahead(w.startOn);
    case "share":
      return isIso(w.completedOn) ? w.completedOn : today;
    case "setup":
    case "publish":
    case "close-entries":
      return ahead(w.startOn);
    default:
      return today;
  }
}

/** Every event's line, in the order they fall due; a job somebody can act on before a wait on the same day; then by name. */
export function whatsNext(input: { events: readonly NextLineInput[] }): NextLine[] {
  return input.events
    .map(nextLineOf)
    .filter((l): l is NextLine => l !== null)
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : Number(a.quiet) - Number(b.quiet) || a.eventName.localeCompare(b.eventName) || (a.eventId < b.eventId ? -1 : 1)));
}

function byDue(jobs: ClubJob[]): ClubJob[] {
  return jobs.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : LEGACY_JOB_ORDER[a.key] - LEGACY_JOB_ORDER[b.key]));
}

/**
 * ONE TOURNAMENT'S JOBS — the home's lines for it (`window`: the fortnight for a tee sheet and a
 * launch), or, without the window, every job it has whenever it falls due (`tournamentJob`).
 */
function jobsOf(t: TournamentJobFacts, today: string, day: (iso: string) => string, window: boolean): ClubJob[] {
  const jobs: ClubJob[] = [];
  {
    const base = { eventId: t.eventId, eventName: t.name };

    if (t.guestMorning) {
      const said = t.guestMorning.closedDay ? GUEST_WORDS.morningLine(day(t.guestMorning.closedDay)) : "Entries are closed. Guests arriving today?";
      jobs.push({ ...base, key: "guests-today", text: said, href: "/registration", action: GUEST_WORDS.morningAction, due: today });
    }

    if (t.awaitingApproval > 0) {
      const waiting = n(t.awaitingApproval, "entry awaiting approval", "entries awaiting approval");
      // The deadline day itself is still open (`registrationStatus`), so it is said until it has gone.
      const closes = t.entriesClose && t.entriesClose >= today ? t.entriesClose : "";
      jobs.push({
        ...base,
        key: "entries",
        text: closes ? `Entries close ${day(closes)} · ${waiting}` : waiting,
        href: "/registration",
        action: "Approve entries",
        due: closes || today,
      });
    }

    /**
     * PLAYERS WITH NO HANDICAP INDEX IN A ROUND SCORED NET (lane N): "3 players need strokes from you for
     * Round 1 (Sat 21 Nov)", ordered by the round's day, opening the band on Rounds & formats. No window:
     * a wrong result is a job whenever it is found.
     */
    const s = t.strokes;
    if (s && s.count > 0) {
      const dated = isIso(s.day);
      /**
       * AN UNDATED ROUND IS NO EARLIER THAN THE TOURNAMENT'S FIRST DAY (QA, 16 Nov). A net round with no
       * day yet (a league's later week) is due on the first day while that is ahead, never today: due
       * today it outranked a Launch due on the first day and became the setting-up button, against the
       * ruling that Launch leads. On the first day the two tie and `JOB_ORDER` puts Launch first; once
       * the first day has come, an undated round is due today, as before.
       */
      const first = isIso(t.startOn) && t.startOn > today ? t.startOn : today;
      jobs.push({
        ...base,
        key: "strokes",
        text: strokesJobSaid(s.count, s.round, dated ? day(s.day) : ""),
        href: "/stages",
        action: GIVE_STROKES,
        due: dated && s.day > today ? s.day : dated ? today : first,
        roundId: s.roundId,
        hash: NEEDS_STROKES_ANCHOR,
      });
    }
    // Frozen at the scratch figure by a card with nothing given: named until corrected, today.
    const x = t.scratch;
    if (x && x.count > 0) {
      jobs.push({
        ...base,
        key: "strokes",
        text: scratchJobSaid(x.count, x.round),
        href: "/stages",
        action: CORRECT_STROKES,
        due: today,
        roundId: x.roundId,
        hash: NEEDS_STROKES_ANCHOR,
      });
    }

    const sheet = t.nextSheet;
    if (
      sheet &&
      !sheet.published &&
      sheet.day &&
      sheet.day >= today &&
      (!window || sheet.day <= addDays(today, TEE_SHEET_AHEAD_DAYS))
    ) {
      jobs.push({
        ...base,
        key: "tee-sheet",
        text: `${sheet.round} tee sheet for ${day(sheet.day)} is not published`,
        href: "/foursomes",
        action: publishTimesAct(sheet.round),
        due: sheet.day,
        ...(sheet.roundId ? { roundId: sheet.roundId } : {}),
      });
    }

    /**
     * Cards a round files and is waiting for — not a knockout's ties, a round
     * scored by hand or a round of fixtures — and only once the round is being
     * played: before its day every card is "not returned" and nobody is late.
     *
     * COUNTED IN, not out (the panel, 9 Nov): "Round 1 · 18 of 24 cards in", in
     * the board's own unit, so a scramble counts sides. A disputed result comes
     * before it on the same day — approving is never the answer to one — and once
     * every card is in, the job is closing the round, which opens that round on
     * Rounds & formats, where "Is this round over?" asks or refuses
     * (`roundCloseCheck`).
     */
    const b = t.board;
    const playing = !!b && !b.closed && (b.unit === "cards" || b.unit === "sides") && (b.started > 0 || (!!b.day && b.day <= today));
    const cardsDue = b && b.day && b.day < today ? b.day : today;
    if ((t.disputed ?? 0) > 0) {
      jobs.push({
        ...base,
        key: "settle",
        text: `${n(t.disputed ?? 0, "disputed result", "disputed results")} to settle`,
        href: "/entry",
        action: "Settle it",
        due: playing ? cardsDue : today,
        ...(b?.roundId ? { roundId: b.roundId } : {}),
      });
    }
    if (b && playing) {
      const unit = b.unit === "sides" ? "sides" : "cards";
      if (b.total - b.certified > 0) {
        jobs.push({
          ...base,
          key: "cards",
          text: `${b.round} · ${b.certified} of ${b.total} ${unit} in`,
          href: "/entry",
          action: "Open score entry",
          due: cardsDue,
          ...(b.roundId ? { roundId: b.roundId } : {}),
        });
      } else if (b.total > 0) {
        jobs.push({
          ...base,
          key: "close",
          text: `${b.round} · all ${b.total} ${unit} in`,
          href: "/stages",
          action: `Close ${b.round}`,
          due: cardsDue,
          ...(b.roundId ? { roundId: b.roundId } : {}),
        });
      }
    }

    const own = lifecycleJob(t, today, day, window);
    if (own) {
      /**
       * LAUNCH BEFORE THE GOLF IT IS LATE FOR. A tournament still setting up with a round already being
       * scored (D2, D5: results in, never launched) owed its launch before the first card: it is due no
       * later than the oldest card, dispute or close it carries, and on that day Launch comes first
       * (`JOB_ORDER`). Without this the cards outranked it by their earlier day, so the home's "Launch
       * tournament" sent the secretary to a dashboard whose one button was "Settle it" — and nothing
       * there launched it.
       */
      if (own.key === "launch") {
        for (const j of jobs) if ((j.key === "settle" || j.key === "cards" || j.key === "close") && j.due < own.due) own.due = j.due;
      }
      jobs.push(own);
    }
  }
  return jobs;
}

/**
 * THE TOURNAMENT'S ONE BUTTON — what its dashboard card offers and the lifecycle stepper marks (the
 * panel's ruling, 9 Nov). Never "Make results final" while golf is being played: the machine's next
 * action offers Complete from the first card, which at a two-day outing is one press from ending it
 * before day 2. By phase:
 *
 *   setting up        Publish to players (refused in place, with its way out) — at once, not only in
 *                     the fortnight the home waits for
 *   published         Publish Round 1's tee times; with the sheet out, no button: "Round 1 tees off Sun 29 Nov"
 *   during play       Open score entry, "Round 1 · 18 of 24 cards in"; a dispute first ("Settle it")
 *   every card in     Close Round 1 (opens it on Rounds & formats)
 *   between rounds    Generate Round 2 pairings when a draw is owed; else the tee sheet; else waiting
 *   play over         Make results final, "Every round closed · results not released"
 *   completed         Reopen tournament (quiet)
 *
 * ONE ANSWER WITH THE HOME: when the home has a line for this tournament, the button is its FIRST line
 * — `whatsNext` of this tournament alone — so the two cannot disagree. Only when the home has none
 * (outside its fortnight, or nothing to do) is it the same jobs without the window, then waiting, then
 * the machine's own next action.
 *
 * SETTING UP, the button is the first of the jobs WITHOUT the window, always (the Tournament Director,
 * 16 Nov): Launch is the setting-up button "at once", so a strokes line the home lists while the
 * first day is beyond its fortnight (and the home has no launch line yet) does not become the button
 * and leave Launch undrawn. Inside the fortnight the two lists hold the same first line.
 */
export interface TournamentJob {
  key: ClubJobKey;
  /** The line: "Round 1 · 18 of 24 cards in", "Round 1 tees off Sun 29 Nov". */
  text: string;
  /** The button's words; null when there is nothing to press (waiting). */
  action: string | null;
  /** Where it is done, with the round when it is one round's (`/stages?round=…`). */
  href: string;
  enabled: boolean;
  /** The machine's refusal, word for word, when it is refused. */
  disabledBecause: string | null;
  wayOut: WayOut | null;
  /** Launch, Complete and Reopen MOVE the status: the dashboard's own button presses them (`nextAction`). */
  moves: boolean;
  /** Reopen is offered quietly: it is a remedy, not a need. */
  quiet: boolean;
  /** The round it is about — the board's, the tee sheet's, the draw's — or null for the whole tournament. */
  roundId: string | null;
}

export function tournamentJob(t: TournamentJobFacts, today: string, day: (iso: string) => string): TournamentJob | null {
  const next = t.status.nextAction;
  if (!next) return null;
  // A completed tournament waits on nobody — the home never lists one — and its button is Reopen.
  if (t.status.step === "completed") {
    return { key: "reopen", text: "Completed", action: next.label, href: next.href, enabled: next.enabled, disabledBecause: next.disabledBecause, wayOut: next.wayOut, moves: true, quiet: true, roundId: null };
  }
  const home = t.status.step === "setting-up" ? undefined : whatsNextLegacy({ tournaments: [t], today, day })[0];
  const own = home ?? byDue(jobsOf(t, today, day, false))[0];
  if (own) return jobFrom(own, t);

  const st = t.status.step;
  /**
   * NO GOLF TO PLAY AT ALL: a live tournament with no playing round has nothing left to be played, so
   * the machine's own Complete is its button (below), as it was before B03 — never a "Play is under
   * way" with no button and no More, which left it with no way to be completed from the dashboard.
   */
  const nothingToPlay = next.kind === "complete" && t.status.rounds.length === 0;
  if (st === "live" && !nothingToPlay) {
    // Nothing to press: when the next round tees off, or that it is being played.
    const sheet = t.nextSheet;
    const b = t.board;
    const teesOff = !!sheet && sheet.published && !!sheet.day && sheet.day >= today;
    const text = teesOff ? `${sheet!.round} tees off ${day(sheet!.day)}` : b && !b.closed ? `${b.round} is being played` : "Play is under way";
    const roundId = (teesOff ? sheet!.roundId : b && !b.closed ? b.roundId : undefined) ?? null;
    return { key: "waiting", text, action: null, href: "/dashboard", enabled: true, disabledBecause: null, wayOut: null, moves: false, quiet: true, roundId };
  }
  // The machine's own answer, as it gives it (never Complete while live with golf to play: handled above).
  return {
    key: next.kind === "complete" ? "results" : next.kind === "reopen" ? "reopen" : next.kind === "launch" ? "launch" : next.kind,
    text: t.status.chipDetail || next.label,
    action: next.label,
    href: next.roundId && next.href === "/stages" ? `/stages?round=${next.roundId}` : next.href,
    enabled: next.enabled,
    disabledBecause: next.disabledBecause,
    wayOut: next.wayOut,
    moves: next.kind === "launch" || next.kind === "complete" || next.kind === "reopen",
    quiet: next.kind === "reopen",
    roundId: next.roundId,
  };
}

function jobFrom(j: ClubJob, t: TournamentJobFacts): TournamentJob {
  const next = t.status.nextAction!;
  const href = jobHref(j);
  // A status move is the machine's button, refused or not — its own words, refusal and way out.
  if (j.key === "launch" || j.key === "results") {
    // The home's line ends in the refusal ("Starts Sat 21 Nov · <refusal>"); here the refusal is said
    // beside the refused button, so the line keeps only its lead.
    const because = next.disabledBecause ?? "";
    const lead = !next.enabled && because && j.text.endsWith(because) ? j.text.slice(0, j.text.length - because.length).replace(/ · $/, "") : j.text;
    return {
      key: j.key,
      text: lead || t.status.chipDetail,
      action: next.label,
      href: next.href,
      enabled: next.enabled,
      disabledBecause: next.disabledBecause,
      wayOut: next.wayOut,
      moves: true,
      quiet: false,
      roundId: null,
    };
  }
  return { key: j.key, text: j.text, action: j.action, href, enabled: true, disabledBecause: null, wayOut: null, moves: false, quiet: false, roundId: j.roundId ?? null };
}

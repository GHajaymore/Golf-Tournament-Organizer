/**
 * THE TRACK: A PROJECTION OF `eventNext` (navigation slice S2; `docs/navigation.md`).
 *
 * It was, until S2, a second judge of what is next: it read the machine's steps and `tournamentJob` and decided which stop was
 * "now". It is now a PROJECTION. `eventNext` (`event-next.ts`) says the stops, their states, the Now, the count, the job and the
 * lock line; this file only arranges them for the screens that draw them and decides NOTHING:
 *
 *   groups   Set up, Play, Finish (`GROUP_WORDS`): what the stepper draws, with the count over the stops of the Now's group
 *   phases   the menu's four places (Set up, Tee times, Play, Results): `lifecycleNav` arranges the console's menu by them, and a
 *            stop's place is a function of its key (`menuPhaseOf`), never a judgement
 *   steps    every stop, in `STOP_ORDER`'s order; `current` indexes the Now (the last stop once the event is Complete, for the menu)
 *
 * Optional stops stay DRAWN (Optional, Not used); a stop under a lock never reads To do (it reads Locked, or Not used); Upcoming
 * is not Live and offers no Suspend play (`playStepFor`). A casual round has no event home, so no track (`eventNext` is null).
 * Pure, so the server works it out once and the tests read the same answer.
 */
import type { TournamentJob } from "./needs-you-now";
import { GROUP_WORDS, countWords, type EventNext, type EventPhase, type NextJob, type Stop, type StopGroup, type StopState } from "./event-next";
import type { Family, NextAction, RoundNeed, TournamentStatus } from "./tournament-status";
import { redesignRoomName } from "../room-names";

export type TrackState = StopState;
/** The four places the console's menu is arranged in (`nav-lifecycle.ts`). The stepper draws `groups`, not these. */
export type PhaseKey = "setup" | "draw" | "day" | "after";
/** What a menu section says of itself. A section is `held` while its Now is refused. */
export type MenuState = "done" | "now" | "held" | "todo";

// `STATE_WORD` is written in `lifecycle-words.ts` (B180) so the menu does not download this module to draw it.
import { STATE_WORD } from "./lifecycle-words";
export { STATE_WORD };

/**
 * What a golfer calls each phase (the UX Writer, 9 Nov): a knockout is drawn, a cup names its
 * lineups, a league works week by week; everything else gets tee times (the console structure
 * review, 9 Nov; the Golf Pro: "a knockout organizer says the draw").
 *
 * THE ONE PLACE THE MENU'S PLACES ARE NAMED: the console's menu takes its headings from the track's phases (`lifecycleNav`,
 * nav-lifecycle.ts), so the menu and the track cannot call one place two things.
 */
export function phaseTitle(key: PhaseKey, family: Family): string {
  if (key === "setup") return "Set up";
  if (key === "draw") {
    if (family === "knockout" || family === "flightedKnockout") return "Draw";
    if (family === "teamCup") return "Lineups";
    if (family === "league") return "This week";
    return "Tee times";
  }
  if (key === "day") return "Play";
  return "Results";
}

export interface TrackStep {
  key: string;
  /** The menu's place for it (`menuPhaseOf`). */
  phase: PhaseKey;
  /** The stepper's group. */
  group: StopGroup;
  label: string;
  href: string;
  state: TrackState;
  /** Why it is in that state, as a sentence. Empty only for a finished stop. */
  reason: string;
  /** Nothing waits for it (a medal's flights, the money answer): left out of the required count. */
  optional: boolean;
  /** The round it is, for a Play stop. */
  roundId: string | null;
}

/** A place in the console's menu. */
export interface TrackPhase {
  key: PhaseKey;
  title: string;
  state: MenuState;
  steps: TrackStep[];
  /** The required stops finished (done or not used), of the required ones. */
  done: number;
  counted: number;
}

/** A group of the stepper's track: Set up, Play or Finish. */
export interface TrackGroup {
  key: StopGroup;
  title: string;
  steps: TrackStep[];
}

export interface LifecycleTrack {
  family: Family;
  /** The machine's step, kept for the callers that ask it. */
  step: TournamentStatus["step"];
  phase: EventPhase;
  /** "Setting up", "Upcoming", "Live · Suspended", "Complete": said once, in the stepper's head and the strip. */
  phaseWord: string;
  /** The count over the stops drawn in the Now's group, both figures. */
  count: EventNext["count"];
  /** "Set up · 5 of 5 done · 2 optional". */
  countWords: string;
  lockLine: string;
  groups: TrackGroup[];
  phases: TrackPhase[];
  /** Every stop, in order. */
  steps: TrackStep[];
  /** Index into `steps` of the Now; the last stop once Complete (the menu marks a place), which is then `done`. */
  current: number;
  /** The one Now, or null once the event is Complete. */
  now: number | null;
  /** THE one job: `eventNext`'s, unchanged. */
  job: NextJob;
  playStopOffered: boolean;
}

/** The menu's place for a stop: a function of its key, so nothing is decided. */
export function menuPhaseOf(s: Pick<Stop, "key" | "group">): PhaseKey {
  if (s.group === "play") return "day";
  if (s.group === "finish") return "after";
  return s.key === "setup-draw" ? "draw" : "setup";
}

/** "Round 2 has no date, so players cannot see when they play." */
export function needSentence(label: string, n: RoundNeed): string {
  return `${label} ${n.missing}, so ${n.consequence}.`;
}

/**
 * The step the console's `ConsolePlayStatus` is told: Suspend play is offered on the day only, never while Upcoming (A6).
 * The layout passes this instead of the machine's step, so `play-status.ts` keeps its one rule and the day is `eventNext`'s.
 */
export function playStepFor(next: Pick<EventNext, "playStopOffered"> | null): "live" | "not-in-play" | null {
  if (!next) return null;
  return next.playStopOffered ? "live" : "not-in-play";
}

/**
 * A ROOM STOP'S NAME IS THE REDESIGN'S, the one the menu draws (`room-names.ts`): a stop that is a room (a set-up room, Winners &
 * money) reads that table; an act (Publish, Make results final) and a round keep their own words.
 */
export function roomWords(s: Pick<Stop, "key" | "label" | "href">): string {
  const isRoom = (s.key.startsWith("setup-") && s.key !== "setup-publish") || s.key === "winners";
  return (isRoom && redesignRoomName(s.href)) || s.label;
}

/**
 * THE TRACK, from `eventNext`. `family` and `step` ride along from the machine's status (the menu's words, and the callers that
 * ask the step); no state is worked out here.
 */
export function trackFrom(next: EventNext, status: Pick<TournamentStatus, "family" | "step">): LifecycleTrack {
  const steps: TrackStep[] = next.stops.map((s) => ({
    key: s.key,
    phase: menuPhaseOf(s),
    group: s.group,
    label: roomWords(s),
    href: s.href,
    state: s.state,
    reason: s.reason,
    optional: !s.required,
    roundId: s.roundId,
  }));
  const current = next.now ?? steps.length - 1;
  const cur = steps[current];
  const refused = !next.job.enabled;

  const keys: PhaseKey[] = ["setup", "draw", "day", "after"];
  const phases: TrackPhase[] = keys.map((key) => {
    const own = steps.filter((s) => s.phase === key);
    const counted = own.filter((s) => !s.optional);
    const state: MenuState = own.includes(cur)
      ? cur.state === "now"
        ? refused
          ? "held"
          : "now"
        : cur.state === "done" || cur.state === "not-used"
          ? "done"
          : "todo"
      : own.every((s) => s.state === "done" || s.state === "not-used")
        ? "done"
        : "todo";
    return { key, title: phaseTitle(key, status.family), state, steps: own, done: counted.filter((s) => s.state === "done" || s.state === "not-used").length, counted: counted.length };
  });
  const groups: TrackGroup[] = (["setup", "play", "finish"] as const).map((key) => ({ key, title: GROUP_WORDS[key], steps: steps.filter((s) => s.group === key) }));

  return {
    family: status.family,
    step: status.step,
    phase: next.phase,
    phaseWord: next.phaseWord,
    count: next.count,
    countWords: countWords(next.count),
    lockLine: next.lockLine,
    groups,
    phases,
    steps,
    current,
    now: next.now,
    job: next.job,
    playStopOffered: next.playStopOffered,
  };
}

/* ------------------------------------------------- the dashboard card's button */

/**
 * WHAT THE DASHBOARD'S STATUS CARD PRESSES (`LifecycleBar`) — composed in the page from the same job
 * the stepper marks, never inside `statusCardOf`:
 *
 *   move   Launch, Complete or Reopen: the machine's next action, with its dialogs and its refusal
 *   link   any other job: a primary link to where it is done ("Open score entry", "Close Round 1")
 *   none   waiting: its line and no button ("Round 1 tees off Sun 29 Nov")
 *
 * With no job (the switch off) the card presses the next action, exactly as before.
 */
export type CardPress =
  | { kind: "move"; action: NextAction; text: string }
  | { kind: "link"; label: string; href: string; text: string }
  | { kind: "none"; text: string };

/** The overflow's one item: a deliberately named, early, destructive action — never the routine button. */
export const END_EARLY = "End this event early…";

/**
 * ENDING EARLY, IN THE CARD'S OVERFLOW — never a "Complete" button while golf remains to be played.
 *
 * The panel (9 Nov) and the PM (10 Nov): between rounds — the Saturday night of a two-day event — is the
 * exact moment a routine "Make results final" beside the job ends a tournament one press before day 2.
 * But ending early is a real need (Round 2 rained off), so it stays, as a deliberately named action
 * behind a quiet "More": "End this event early…". It is the machine's own Complete — its refusal and
 * way out, and its question naming the rounds nobody played (`completingCheckFor`) — under a name that
 * says what it does.
 *
 * Offered while live and while any round remains to be played: before the first card, with cards still
 * out, between rounds, a knockout's ties. Not when the one round left open has every card in (closing it
 * is the job, and then Complete is the button). Never once play is over: Complete is the card's one
 * filled button then (`results`).
 */
export function endEarlyOf(st: Pick<TournamentStatus, "nextAction" | "rounds">, job: TournamentJob | null | undefined): NextAction | null {
  const next = st.nextAction;
  if (!next || next.kind !== "complete" || !job || job.moves) return null;
  const left = st.rounds.filter((r) => r.state !== "closed" && !(job.key === "close" && r.id === job.roundId));
  return left.length > 0 ? next : null;
}

export function cardPressOf(next: NextAction | null, job?: TournamentJob | null): CardPress {
  if (job === undefined) return next ? { kind: "move", action: next, text: "" } : { kind: "none", text: "" };
  if (!job || !next) return { kind: "none", text: "" };
  if (job.moves) return { kind: "move", action: next, text: "" };
  if (job.action && job.enabled) return { kind: "link", label: job.action, href: job.href, text: job.text };
  return { kind: "none", text: job.text };
}

/* ------------------------------------------------------------------ switch */

/**
 * THE SWITCH (off until Ajay's OK, like #994's timeline). While it is off the
 * stepper is drawn only for a preview — `?stepper=1` on any console screen —
 * and the rail, the journey card and the dashboard's button stay exactly as
 * they are. Switching it on is this one line.
 */
export const LIFECYCLE_STEPPER_ON = false;

// Written in `preview-params.ts` (B180): `console-url.ts` needs the word without this file.
import { STEPPER_PREVIEW } from "./preview-params";
export { STEPPER_PREVIEW };

/**
 * NO PARTIAL PREVIEWS IN PRODUCTION (Ajay, 14 Nov): there the preview's query draws the stepper
 * for an owner on `OWNER_EMAILS` only, and anybody else is shown today's console without a word —
 * a pilot club's staff run real events. Previews, dev and CI are not production and stay open to the
 * query. `deployment` is read from the server's environment, so this is called on the SERVER only
 * (`console-merges.test.ts` holds every caller to that), and the layout passes `isOwner`.
 */
export function stepperShown(search: string, viewer: { owner: boolean }, deployment: string | undefined = process.env.VERCEL_ENV): boolean {
  if (LIFECYCLE_STEPPER_ON) return true;
  if (deployment === "production" && !viewer.owner) return false;
  return new URLSearchParams(search).get(STEPPER_PREVIEW) === "1";
}

/*
 * A link that KEEPS THE PREVIEW ON is `consoleUrl(href, "preview")` (`src/lib/console-url.ts`): the
 * console's layout is not drawn again as an organizer moves between its screens, but anything that
 * draws it afresh (a reload, a saved form) reads the address, so every link the stepper and the menu
 * draw while previewing carries the query (before a `#place`). Called only while previewing: once
 * the switch is on, links are plain. (`keepPreview` was its twin and is gone, R1b.)
 */

/**
 * WHERE THE TRACK IS DRAWN IN FULL: the event home, and nowhere else (the navigation design, S2). Every room keeps its first
 * screen for its own job, so everywhere else, Tournament details included, it is folded to ONE line of 48px at most.
 */
export function stepperOpenOn(here: string): boolean {
  return here === "/dashboard";
}

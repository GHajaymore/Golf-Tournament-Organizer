/**
 * THE ONE SOURCE OF "WHAT IS NEXT" FOR AN EVENT (navigation slice S1; the Principal Engineer's design of
 * 6 Dec 2026, with the Golf Product Lead's four overrules).
 *
 * The track, What's next, the status card, the status strip and the one Now button will all READ this and
 * work nothing out themselves (`next-has-one-owner.test.ts` holds that). Nothing reads it yet: S1 only
 * lays the rule and the sweep that every later slice turns green.
 *
 * PURE: no directive, no clock, no I/O. Time is passed in (`today` is `clubToday(zone)`, the club's day;
 * `docs/claude/club-clock.md`), every argument is REQUIRED, and nothing here re-judges a set-up step: the
 * machine's `StatusStep.done`, `holds` and `missing`, its locks and its `nextAction` are taken as they are.
 *
 * WHAT THE GOLF PRODUCT LEAD DECIDED (`docs/navigation.md`), over the first design:
 *   - "Check cards" is part of each round's close, never a stop of its own (a Round 1 NR or DQ is settled
 *     before the cut), so there is no stop for it here;
 *   - the count shows required and optional stops SEPARATELY ("5 of 5 done · 2 optional");
 *   - COMPLETE is the end state (`phase === "complete"`), never a stop and never a button;
 *   - UPCOMING lasts until the club's own day: no "Live", no "Suspend play" before it;
 *   - LIVE lasts for a day of play and no longer (N-NOTCLOSED, 11 Dec 2026): whether golf is being played today is the machine's
 *     (`status.play`, `playDayOf`), so a round nobody closed stops saying Live at the club's midnight and its job is Close Round N.
 */
import { screenName } from "../nav";
import { newRoomName } from "../room-names";
import { closeRoundHref, heldRoundWords, lastToComeIn } from "./closing-words";
import { CORRECT_STROKES, GIVE_STROKES, NEEDS_STROKES_ANCHOR } from "./committee-figure";
import { COPY_WORDS } from "./copied-course";
import { GUEST_WORDS } from "./guest-entry";
import { LAUNCH_WORDS, publishTimesAct } from "./launch-words";
import { setRoundDayAction } from "./set-day-words";
import type { ClubJobKey, TournamentJobFacts } from "./needs-you-now";
import { PLAY_WORDS, type PlayPhase } from "./play-day";
import type { Family, Lock, LockScope, RoundNeed, StatusRound, TournamentStatus, WayOut } from "./tournament-status";

/* ------------------------------------------------------------------ words */

/** The acts, in one place (S2's guard refuses these words typed anywhere else). */
export const ACT_WORDS = {
  publish: LAUNCH_WORDS.act,
  final: "Make results final",
  award: "Award prizes",
  confirmWinner: "Confirm the winner again",
  reopen: "Reopen results",
  closeRound: (label: string) => `Close ${label}`,
  openRoundScores: (label: string) => `Open ${label} scores`,
  /** Entries open, with a closing day still ahead: nothing is owed, and the one thing to look at is who has entered. */
  seeEntries: "See entries",
} as const;

export type EventPhase =
  | "setting-up"
  | "ready"
  | "upcoming"
  | "live"
  | "between-rounds"
  | "play-over"
  | "results-final"
  | "complete";

/** What the chip and the home's title say. "Live" is only ever said on the day (A6). */
export const PHASE_WORDS: Record<EventPhase, string> = {
  "setting-up": "Setting up",
  ready: LAUNCH_WORDS.phase,
  ...PLAY_WORDS,
  "results-final": "Results final",
  complete: "Complete",
};

export const GROUP_WORDS = { setup: "Set up", play: "Play", finish: "Finish" } as const;

/**
 * WHERE PRIZES ARE AWARDED TODAY (A2, the Golf Product Lead, 10 Dec 2026): the winners part of Prizes & side games, the room that has
 * always held the award. The Finish stop is NAMED for its own room, Winners & money (`room-names.ts`), and LANDS here, with no
 * redirect hop, while that room is "building" (`/money` sends anybody it is not shown to on to `/prizes`). When Winners & money goes
 * "on", its PR moves this door with it. `id="winners"` on the prizes page is the place (`one-answer-in-every-state.test.ts`).
 */
export const WINNERS_DOOR = "/prizes#winners";

/* ------------------------------------------------------------------ stops */

export type StopGroup = "setup" | "play" | "finish";
export type StopState = "done" | "now" | "todo" | "optional" | "not-used" | "locked";

/** The set-up and finish stops a family has. A Play stop is one per round the machine lists. */
export type StopKey = "details" | "rounds" | "entries" | "flights" | "prizes" | "teams" | "cup" | "draw" | "publish" | "final" | "winners";

/** A family's stops: medal-like (stroke, Stableford, a single match, round-robin flights), knockout, cup, league. */
export type StopFamily = "medal" | "knockout" | "cup" | "league";

export function stopFamilyOf(family: Family): StopFamily | null {
  switch (family) {
    case "stroke":
    case "stableford":
    case "match":
    case "roundRobinFlights":
      return "medal";
    case "knockout":
    case "flightedKnockout":
      return "knockout";
    case "teamCup":
      return "cup";
    case "league":
      return "league";
    case "casual":
      return null;
  }
}

/**
 * THE ONE TABLE OF ORDER. Changing the order of a secretary's day is editing this table and nothing else.
 * Entries' closing date is the hinge: the draw waits for it. The tee times and the draw come BEFORE the one
 * Publish press, which is the last set-up stop. Optional stops stay DRAWN (labelled Optional / Not used),
 * never hidden; Winners & money is drawn only when something was offered.
 */
export const STOP_ORDER: Record<StopFamily, { setup: readonly StopKey[]; finish: readonly StopKey[] }> = {
  medal: { setup: ["details", "rounds", "entries", "flights", "prizes", "draw", "publish"], finish: ["final", "winners"] },
  knockout: { setup: ["details", "rounds", "entries", "flights", "prizes", "draw", "publish"], finish: ["final", "winners"] },
  cup: { setup: ["details", "rounds", "entries", "cup", "prizes", "publish"], finish: ["final", "winners"] },
  league: { setup: ["details", "rounds", "entries", "teams", "prizes", "publish"], finish: ["final", "winners"] },
};

/** Which lock scope a stop's own action sits under (A3). Null: the stop is never refused by a lock. */
export const STOP_SCOPE: Record<StopKey, LockScope | null> = {
  details: "details",
  rounds: "rounds",
  entries: null, // late entries and withdrawals go through the field rule, which stays open
  flights: "flights",
  prizes: "money",
  teams: "sides",
  cup: "cup",
  draw: null,
  publish: null,
  final: null,
  winners: null, // awarding is the ledger, which never locks
};

/** The machine's set-up step behind a stop (`StatusStep.key`), where there is one. */
const STEP_OF: Partial<Record<StopKey, string>> = {
  details: "event",
  rounds: "stages",
  entries: "registration",
  flights: "grouping",
  prizes: "money",
  teams: "teams",
  cup: "cup",
};

/** The room a stop is done in. Names come from `screenName`, never typed here. */
const ROOM_OF: Record<Exclude<StopKey, "publish" | "final" | "winners">, (family: Family) => string> = {
  details: () => "/event",
  rounds: () => "/stages",
  entries: () => "/registration",
  flights: () => "/grouping",
  prizes: () => "/prizes",
  teams: () => "/teams",
  cup: () => "/cup",
  draw: (family) => (family === "knockout" || family === "flightedKnockout" ? "/bracket" : "/foursomes"),
};

export interface Stop {
  /** "setup-details", "setup-draw", "round-<id>", "final", "winners". */
  key: string;
  group: StopGroup;
  /** A room: `screenName(href)`. An act: `ACT_WORDS`. A round: the machine's own label. */
  label: string;
  href: string;
  state: StopState;
  /** A sentence; "" only for a stop that is done. */
  reason: string;
  /** Counted. A stop that reads "Not used" is not required. */
  required: boolean;
  roundId: string | null;
}

/* -------------------------------------------------------------------- job */

/**
 * What closing a round under way waits for (B139), said after what the round is; "" where it has no tick to close it with (an open
 * knockout, a cup session of match points: `closingTickShown`), for only Make results final closes that one.
 */
const closedOnce = (r: Pick<StatusRound, "kind" | "hasTick">): string => (r.hasTick ? `. It can be closed once ${lastToComeIn(r.kind)}` : "");

/** The end of a wait's line. Not said over a line that says something else waits (`waitOver`). */
const UNTIL_THEN = " · nothing to do until then";

/** A job's line as it reads over other lines: a wait keeps its day and drops "nothing to do until then", which they would belie. */
export const waitOver = (text: string): string => (text.endsWith(UNTIL_THEN) ? text.slice(0, -UNTIL_THEN.length) : text);

export type NextJobKey = ClubJobKey | "setup" | "publish" | "close-entries" | "final" | "award" | "share" | "lineup" | "confirm-winner";

export type JobDoor =
  | { kind: "press"; act: "publish" | "final" | "reopen" }
  | { kind: "go"; href: string }
  | { kind: "none" };

export interface NextJob {
  key: NextJobKey;
  /** "Round 1 tees off Sat 12 Dec · nothing to do until then" */
  text: string;
  /** The button's words; null = nothing to press. */
  action: string | null;
  door: JobDoor;
  enabled: boolean;
  /** The machine's refusal, word for word. */
  refusal: string | null;
  wayOut: WayOut | null;
  quiet: boolean;
  roundId: string | null;
  /** An interrupt (an approval, strokes, a dispute, the guests' morning, a lineup) names its own stop out of order. */
  interrupt: boolean;
  /** The league is held on this round, so the next week's owed day or draw is not the status card's press (`pressOf`): one round, one press. */
  holdsTheNext?: true;
  /** Index into `stops` of the job's stop, which IS the Now; -1 only when there is none (phase "complete"). */
  stop: number;
}

export interface EventNext {
  phase: EventPhase;
  phaseWord: string;
  /** Whether golf is being played today (`status.play`), whatever the phase: an event being played before launch reads it too (`boardPhaseOf`). */
  play: PlayPhase;
  stops: Stop[];
  /** Index of the one Now stop; null only when phase === "complete". */
  now: number | null;
  /** Over the stops DRAWN in the Now's group (the finish group once complete). */
  count: { group: StopGroup; done: number; required: number; optional: number };
  job: NextJob;
  /**
   * Play is suspended in the round the job is about, and the job is only to score it or to wait for it: what the new Home says in its
   * place (`nextOnHome`), a wait for Resume play. Null while any other job stands (a dispute, an approval, a round to close, the results).
   */
  resume: NextJob | null;
  /** The lock, said per part. "" while setting up. */
  lockLine: string;
  /** Suspend play: live only, never upcoming (A6). */
  playStopOffered: boolean;
  /** The machine offers Launch (publishing) now, whether or not it is the job: the shell offers it beside an earlier job (`LaunchOffer`). */
  launchOffered: boolean;
  /** Where the machine sends a person whose publishing it refuses (a round's own tees, say), whichever job is the Now; null when nothing is refused. */
  launchWayOut: WayOut | null;
  /** The round the league is held on, by a match still out or by the next round's own day, and the one sentence that says so: Score entry draws it over the close, and names the round that waits (`next`). Null when none is. */
  held: { roundId: string; text: string; next: string } | null;
}

/* ------------------------------------------------------------------ facts */

export interface EventNextFacts extends Omit<TournamentJobFacts, "status"> {
  /** Confirmed entries. */
  confirmed: number;
  /**
   * The sign-up, as `judgeEntries` (`services/registration.ts`) says it: never opened; open (`closesOn` the
   * closing day, "" for no date); or closed (by the date or by hand).
   */
  entries: { state: "not-opened" | "open" | "closed"; closesOn: string };
  /** Each playing round's own day and tee sheet, in play order (the machine's `StatusRound` has neither). */
  rounds: { id: string; day: string; teeSheetSaved: boolean | null; teeSheetPublished: boolean }[];
  /** Prizes and side games offered, the placing prizes among them, and how many of those have a winner. */
  finish: { offered: boolean; placing: number; placingAwarded: number };
  /**
   * GP-2: the tees were chosen, not defaulted. The app passes `null`: the machine holds the Event details step itself
   * while publishing waits for them (`teesOwedFact`), and this stop reads that hold.
   */
  teesChosen: boolean | null;
  /** Flights made, and the confirmed players in none (`TournamentFacts.groups`, `unplacedInFlights`): a flighted knockout’s Flights stop is done only when every entrant is in one. */
  groups: number;
  unplacedInFlights: number;
  /** A team cup's next lineup, when a captain owes one. */
  lineup?: { roundId: string; round: string } | null;
  /** A prize or contest whose winner a ruling took back, and nobody has answered since (`winnerToConfirmAgain`, G3). */
  winnerAgain?: { what: string; count: number; stageId: string } | null;
  /**
   * P-COPY-CARD: the course it was last played at, no longer in the club's courses, while it has no course and no card (`courseGoneFrom`).
   * The Event details stop asks for it by name, and the one job names choosing it: one answer on every screen.
   */
  courseGone?: string | null;
  /**
   * A LEAGUE OF ROUND ROBINS: the round it is on (the board's, `currentRoundIndex`: never worked out a second time here), and
   * every round robin with matches drawn, in play order, with how many are over. Null where the board is on another round.
   */
  league?: { on: string; rounds: { id: string; matches: number; over: number }[] } | null;
  /** #1401's "results are ready to share" line, inside its window, as the complete phase's quiet job. */
  share?: { text: string; href: string } | null;
}

export interface EventNextInput {
  /** The machine (`tournamentStatus`): steps, rounds, locks, nextAction, refusals. Never re-judged here. */
  status: TournamentStatus;
  facts: EventNextFacts;
  /** The club's day, `clubToday(zone)`. REQUIRED: this module has no clock. */
  today: string;
  /** How the club writes a day (`shortDate`). */
  day: (iso: string) => string;
}

/* ----------------------------------------------------------------- the rule */

const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A sentence from a fragment. */
function sentence(s: string): string {
  const t = s.trim();
  if (!t) return t;
  const up = t[0].toUpperCase() + t.slice(1);
  return /[.!?]$/.test(up) ? up : `${up}.`;
}

/** Play suspended in a round (Rule 5.7), in one sentence: the wait of a round part played, and Home's job on the day itself. */
const suspendedIn = (label: string) => `Play is suspended in ${label}. Resume play when the course is ready`;

const lockedOf = (st: TournamentStatus, scope: LockScope | null): Lock => (scope ? st.locks[scope] : { locked: false });

/** Null for a casual round, which has no event home to read. */
export function eventNext(input: EventNextInput): EventNext | null {
  const { status: st, facts, today, day } = input;
  /** A room's ONE name: the menu's (`screenName`), or a room `NAV` does not hold yet (`room-names.ts`). The stop, its job, its reasons and the track all read it. */
  const roomName = (href: string) => newRoomName(href) ?? screenName(href);
  const sf = stopFamilyOf(st.family);
  if (!sf) return null;
  const order = STOP_ORDER[sf];
  const settingUp = st.step === "setting-up";
  const finished = st.step === "completed";
  const over = st.step === "play-over" || finished;
  const suspended = st.chip.includes("Suspended");

  const dayOf = (roundId: string, index: number): string => {
    const own = facts.rounds.find((r) => r.id === roundId)?.day ?? "";
    if (isIso(own)) return own;
    return index === 0 && isIso(facts.startOn) ? facts.startOn : "";
  };
  const roundIndex = (id: string | null | undefined) => (id ? st.rounds.findIndex((r) => r.id === id) : -1);
  const first = st.rounds[0] ?? null;
  /** The league's drawn round of this id, and the one the league is on; null where there is none, or the committee has closed it. */
  const weeks = finished ? [] : (facts.league?.rounds ?? []);
  const weekOf = (id: string | null | undefined) => weeks.find((w) => w.id === id) ?? null;
  const openRound = (id: string | null | undefined) => st.rounds.find((r) => r.id === id && r.state !== "closed") ?? null;
  const leagueOn = weekOf(facts.league?.on) ? openRound(facts.league?.on) : null;
  const held = heldRound();

  /**
   * The league is held on this round: by a match still out, or, with every match over, by the next round's own day. Said only
   * where a later round is drawn to wait, and a match of this one is over.
   */
  function heldRound(): EventNext["held"] {
    const on = weekOf(leagueOn?.id);
    if (!leagueOn || !on || on.over === 0) return null;
    const after = weeks.slice(weeks.indexOf(on) + 1).find((w) => openRound(w.id));
    if (!after) return null;
    const opens = dayOf(after.id, roundIndex(after.id));
    if (on.over >= on.matches && !(opens > today)) return null;
    const next = openRound(after.id)?.label || "The next round";
    return {
      roundId: on.id,
      next,
      text: heldRoundWords({
        round: leagueOn.label || "A round",
        finished: on.over,
        total: on.matches,
        next,
        nextDay: opens > today ? day(opens) : "",
      }),
    };
  }

  /* ---------------------------------------------------------- set-up stops */
  const stepOf = (key: StopKey) => st.setup.steps.find((s) => s.key === STEP_OF[key]);
  const entriesClosesWords = facts.entries.closesOn && isIso(facts.entries.closesOn) ? day(facts.entries.closesOn) : "";

  const stops: Stop[] = [];

  const setupStop = (key: StopKey): Stop => {
    if (key === "publish") {
      // It waits only while a required stop before it is really undone: the same stops, the same test, as `allBefore` (the phase).
      const waits = settingUp && stops.some((s) => s.key !== "setup-publish" && s.group === "setup" && s.required && s.state !== "done");
      return { key: "setup-publish", group: "setup", label: ACT_WORDS.publish, href: "/dashboard", state: settingUp ? "todo" : "done", reason: waits ? "Waits for the stops before it." : "", required: true, roundId: null };
    }
    const href = ROOM_OF[key as keyof typeof ROOM_OF](st.family);
    const label = roomName(href);
    const base = { key: `setup-${key}`, group: "setup" as const, label, href, roundId: null as string | null };
    const step = stepOf(key);
    const missing = step ? sentence(step.missing || step.question) : key === "flights" ? "Make the flights and put every player in one." : "";
    // Optional by the family (prizes; a medal’s flights), or because the machine says nothing waits for it (a league’s teams when none are needed).
    const machineOptional = !!step?.optional && (key === "teams" || key === "cup" || (key === "flights" && st.family !== "flightedKnockout"));
    const optionalByFamily = key === "prizes" || (key === "flights" && st.family !== "flightedKnockout") || machineOptional;

    if (key === "entries") {
      // After Publish the field moves through late entries, never through this stop.
      if (!settingUp) return { ...base, state: "done", reason: "", required: true };
      if (facts.confirmed < 1) return { ...base, state: "todo", reason: missing || "Nobody has entered yet.", required: true };
      if (facts.entries.state === "open") {
        const reason = entriesClosesWords ? `Open · closes ${entriesClosesWords}.` : "Open · no closing date.";
        return { ...base, state: "todo", reason, required: true };
      }
      return { ...base, state: "done", reason: "", required: true };
    }
    if (key === "draw") {
      const needs = first ? first.needs.filter((n) => n.key === "draw" || n.key === "teeSheet") : [];
      const teeSheetOnly = needs.length > 0 && needs.every((n) => n.key === "teeSheet");
      if (!first) return { ...base, state: "todo", reason: "Waits for a round to play.", required: true };
      if (!settingUp) {
        // Published without tee times is a deliberate choice, not a stop left open.
        if (teeSheetOnly) return { ...base, state: "not-used", reason: "Not used · published without tee times.", required: true };
        return needs.length > 0
          ? { ...base, state: "todo", reason: needs.map((n) => sentence(`${first.label} ${n.missing}`)).join(" "), required: true }
          : { ...base, state: "done", reason: "", required: true };
      }
      // THE HINGE: the draw is made from the closed field, so it waits for the entries stop (GP-6).
      const entriesStop = stops.find((x) => x.key === "setup-entries");
      if (entriesStop && entriesStop.state !== "done") {
        return { ...base, state: "todo", reason: entriesClosesWords ? `Waits for entries to close ${entriesClosesWords}.` : "Waits for entries to close.", required: true };
      }
      const owed = needs.map((n) => sentence(`${first.label} ${n.missing}`)).join(" ");
      if (needs.some((n) => n.holds)) return { ...base, state: "todo", reason: owed, required: true };
      // A4 HERE TOO: tee times not saved hold nothing (`roundNeedsOf`, `holds: false`), so the stop reads Done and the Now stays on
      // Launch, where the dialog warns. It still SAYS what it owes, so Done is never read as "the tee sheet is made".
      return { ...base, state: "done", reason: owed, required: true };
    }
    // A flighted knockout is flighted before it is drawn and has no machine step of its own: its Flights are done when there are
    // flights and every confirmed entrant is in one (the Product Lead, 6 Dec). The draw stop is done when no round owes a draw.
    const flightsMade = facts.groups >= 2 && facts.unplacedInFlights === 0;
    // Launch needs the flights (the division IS the draw), so once launched a flighted knockout's Flights are made: Set up never reads to do.
    let done = step ? !!step.done : key === "flights" && (flightsMade || !settingUp);
    /**
     * A4 (the Golf Product Lead, 10 Dec 2026): "DOES THIS STEP STOP LAUNCH?" HAS ONE ANSWER, the machine's `holds` (`judgedSteps`
     * in `tournament-status.ts`), which the card, the launch gate and the checklist already read. A required stop whose step holds
     * nothing — a later round with no date, tees with no rating — reads Done: it is never "To do", never the Now, and never Locked
     * after launch. What it still owes is said where it is put right: the launch dialog's warning, and the round's own Play stop.
     */
    // It still SAYS what it owes while setting up (the tees unrated, a later round's day), so Done is never read as "nothing left".
    const warns = (key === "details" || key === "rounds") && !!step && !step.done && !step.holds;
    if (warns) done = true;
    let reason = done ? "" : missing;
    // GP-2 is asked only while setting up: a published event’s tees are the ones it was played from.
    if (key === "details" && settingUp && facts.teesChosen === false) {
      done = false;
      reason = "The tees are not chosen yet.";
    }
    // Asked before the tees: there are none to choose until there is a course.
    if (key === "details" && settingUp && facts.courseGone != null) {
      done = false;
      reason = COPY_WORDS.lastPlayedAt(facts.courseGone);
    }
    if (key === "prizes" && facts.finish.offered) done = true;
    if (done) return { ...base, state: "done", reason: warns && settingUp ? missing : "", required: !optionalByFamily };
    if (key === "prizes" && !settingUp) return { ...base, state: "optional", reason: "Optional · open until results are final.", required: false };
    if (optionalByFamily) return { ...base, state: "optional", reason: sentence(missing) || "Optional.", required: false };
    return { ...base, state: "todo", reason: reason || `${label} is not finished.`, required: true };
  };

  // A stop the machine does not ask of this event (a league that needs no teams) is not drawn: the track never invents a step.
  for (const key of order.setup) if (!(key in STEP_OF) || stepOf(key) || (key === "flights" && st.family === "flightedKnockout")) stops.push(setupStop(key));

  /* ----------------------------------------------------------- play stops */
  st.rounds.forEach((r, i) => {
    const d = dayOf(r.id, i);
    let state: StopState;
    let reason: string;
    if (r.state === "closed" || over) {
      state = "done";
      reason = "";
    } else if (r.today === "to-close") {
      state = "todo";
      reason = "Its day has gone by and it is not closed yet.";
    } else if (r.state === "under-way") {
      state = "todo";
      // B139: a card round waits for its last card, a match round (a knockout too) for its last match: closing-words' one answer.
      reason = `${r.today === "live" ? "Under way" : "Part played"}${closedOnce(r)}.`;
    } else {
      state = "todo";
      // A4: a round that owes its date says so here, in the machine's words (it never held launch, so Set up reads Done).
      const dateNeed = r.needs.find((n) => n.key === "date");
      reason = dateNeed ? needSentence(r.label || "A round", dateNeed) : d && d > today ? `Tees off ${day(d)}.` : "Not started.";
    }
    stops.push({
      key: `round-${r.id}`,
      group: "play",
      label: r.label || "A round",
      href: r.state === "under-way" && r.today !== "to-close" ? "/entry" : "/stages",
      state,
      reason,
      required: true,
      roundId: r.id,
    });
  });

  /* ---------------------------------------------------------- finish stops */
  const owed = Math.max(0, facts.finish.placing - facts.finish.placingAwarded);
  stops.push({
    key: "final",
    group: "finish",
    label: ACT_WORDS.final,
    href: "/dashboard",
    state: finished ? "done" : "todo",
    reason: finished ? "" : "Waits for every round to be closed.",
    required: true,
    roundId: null,
  });
  if (facts.finish.offered) {
    stops.push({
      key: "winners",
      group: "finish",
      label: roomName("/money"),
      href: WINNERS_DOOR,
      state: finished && owed === 0 ? "done" : "todo",
      reason: finished && owed === 0 ? "" : finished ? `${plural(owed, "prize", "prizes")} to award.` : "Waits for the results to be final.",
      required: true,
      roundId: null,
    });
  }

  /* ------------------------------ a lock never leaves a stop reading "To do" */
  for (const s of stops) {
    const scope = s.group === "setup" ? STOP_SCOPE[s.key.replace(/^setup-/, "") as StopKey] : null;
    const lock = lockedOf(st, scope);
    const windowShut = lock.locked || (finished && scope === "money");
    if (!windowShut || s.state === "done" || s.state === "not-used") continue;
    if (s.state === "optional") {
      s.state = "not-used";
      s.reason = lock.locked ? `Not used · ${lock.because.replace(/^Locked because /, "fixed because ").replace(/\.$/, "")}.` : "Not used.";
    } else if (s.state === "todo") {
      s.state = "locked";
      s.reason = lock.locked ? lock.because : "Locked.";
    }
  }
  // A finished event has no open stop (A5). An OPTIONAL stop never made reads Not used; a REQUIRED set-up stop reads Done (a legacy
  // event’s details were what they were). Whether a stop is required is fixed by the event’s shape, never by its state: a required
  // stop that reads Not used still counts, and counts as done.
  if (finished) {
    for (const s of stops) {
      if (s.group !== "setup" || s.state === "done" || s.state === "not-used") continue;
      if (s.required) {
        s.state = "done";
        s.reason = "";
      } else {
        s.state = "not-used";
        s.reason = "Not used.";
      }
    }
  }

  /* -------------------------------------------------------------- the phase */
  const beforePublish = stops.filter((s) => s.key !== "setup-publish" && s.group === "setup" && s.required);
  const allBefore = beforePublish.every((s) => s.state === "done");
  const winnersStop = stops.find((s) => s.key === "winners");
  let phase: EventPhase;
  if (finished) phase = winnersStop && winnersStop.state !== "done" ? "results-final" : "complete";
  else if (st.step === "play-over") phase = "play-over";
  else if (settingUp) phase = allBefore ? "ready" : "setting-up";
  // Launched, with a round not closed: whether golf is being played TODAY is the machine's one answer.
  else phase = st.play;

  /* --------------------------------------------------------------- the job */
  const idx = (key: string) => stops.findIndex((s) => s.key === key);
  const roundStop = (id: string | null | undefined) => {
    const at = id ? idx(`round-${id}`) : -1;
    if (at >= 0) return at;
    const open = st.rounds.find((r) => r.state !== "closed") ?? st.rounds[st.rounds.length - 1];
    return open ? idx(`round-${open.id}`) : -1;
  };
  const go = (href: string): JobDoor => ({ kind: "go", href });
  const none: JobDoor = { kind: "none" };
  const base = { enabled: true, refusal: null, wayOut: null, quiet: false, roundId: null, interrupt: false } as const;
  const next = st.nextAction;
  const roundHref = (id: string) => `/stages?round=${id}`;

  let job: NextJob | null = null;

  // 1. Interrupts name their own stop, out of order.
  if (!finished) {
    const entriesAt = idx("setup-entries");
    if ((facts.disputed ?? 0) > 0 && facts.board) {
      job = { ...base, key: "settle", text: `${plural(facts.disputed ?? 0, "disputed result", "disputed results")} to settle`, action: "Settle it", door: go("/entry"), roundId: facts.board.roundId ?? null, interrupt: true, stop: roundStop(facts.board.roundId) };
    } else if (facts.winnerAgain) {
      // Never ahead of a dispute, whose result may decide it; ahead of everything else, because its money waits on it.
      const w = facts.winnerAgain;
      job = {
        ...base,
        key: "confirm-winner",
        text: w.count === 1 ? `${w.what} needs its winner confirmed again` : `${w.count} prizes need their winners confirmed again`,
        action: ACT_WORDS.confirmWinner,
        door: go(w.stageId ? `/prizes?round=${w.stageId}` : "/prizes"),
        interrupt: true,
        stop: !over ? roundStop(w.stageId) : winnersStop ? stops.indexOf(winnersStop) : idx("final"),
      };
    } else if (facts.awaitingApproval > 0 && entriesAt >= 0) {
      const waiting = plural(facts.awaitingApproval, "entry awaiting approval", "entries awaiting approval");
      job = { ...base, key: "entries", text: entriesClosesWords && facts.entries.closesOn >= today ? `Entries close ${entriesClosesWords} · ${waiting}` : waiting, action: "Approve entries", door: go("/registration"), interrupt: true, stop: entriesAt };
    } else if (facts.strokes && facts.strokes.count > 0 && entriesAt >= 0) {
      job = { ...base, key: "strokes", text: `${plural(facts.strokes.count, "player needs", "players need")} strokes from you for ${facts.strokes.round}`, action: GIVE_STROKES, door: go(`/stages?round=${facts.strokes.roundId}#${NEEDS_STROKES_ANCHOR}`), roundId: facts.strokes.roundId, interrupt: true, stop: entriesAt };
    } else if (facts.scratch && facts.scratch.count > 0 && entriesAt >= 0) {
      job = { ...base, key: "strokes", text: `${plural(facts.scratch.count, "player was", "players were")} scored at scratch in ${facts.scratch.round}`, action: CORRECT_STROKES, door: go(`/stages?round=${facts.scratch.roundId}#${NEEDS_STROKES_ANCHOR}`), roundId: facts.scratch.roundId, interrupt: true, stop: entriesAt };
    } else if (facts.guestMorning && st.step !== "setting-up" && entriesAt >= 0) {
      // The words are the guests' own (`GUEST_WORDS`), said once: the line and its press read the same on every screen.
      const said = facts.guestMorning.closedDay ? GUEST_WORDS.morningLine(day(facts.guestMorning.closedDay)) : "Entries are closed. Guests arriving today?";
      job = { ...base, key: "guests-today", text: said, action: GUEST_WORDS.morningAction, door: go("/registration"), interrupt: true, stop: entriesAt };
    } else if (facts.lineup && roundStop(facts.lineup.roundId) >= 0) {
      job = { ...base, key: "lineup", text: `${facts.lineup.round} needs its lineup`, action: "Name the lineup", door: go("/cup"), roundId: facts.lineup.roundId, interrupt: true, stop: roundStop(facts.lineup.roundId) };
    }
  }

  // 2. Otherwise, the first required stop not done, in order.
  if (!job && phase !== "complete") {
    let at = stops.findIndex((s) => s.required && (s.state === "todo" || s.state === "now"));
    // A round part played, or with no day, waits behind the one being played today. A round to CLOSE does not: it goes first.
    const found = at >= 0 && stops[at].group === "play" ? st.rounds.find((r) => r.id === stops[at].roundId) : null;
    const behind = weekOf(found?.id);
    if (found && behind && leagueOn && leagueOn.id !== found.id) {
      // THE LEAGUE HAS MOVED ON, and this names the round the board, the table and Score entry are on (the ruling of 18 Dec 2026):
      // a match left behind is still open and counts in its own round.
      at = idx(`round-${leagueOn.id}`);
    } else if (found && (found.today === "part-played" || found.today === "upcoming")) {
      // Never to a later round of the same league: two who play their match early move nobody.
      const playing = st.rounds.find((r) => r.today === "live" && !(behind && weekOf(r.id)));
      if (playing) at = idx(`round-${playing.id}`);
    }
    const s = at >= 0 ? stops[at] : null;
    if (s) job = jobOf(s, at);
  }

  // 2b. After launch, a round still to play with no date (A4 follow-up, 10 Dec 2026): the one job that puts it right, named for the
  // round. It takes the place of a wait or of that round's own "score it", never of an interrupt, a draw, a tee sheet or a card round
  // under way. Setting a day is open after launch (`set-day-words.ts`), so this is never a job a lock refuses.
  if (job && !job.interrupt && !settingUp && !over && job.stop >= 0 && stops[job.stop].group === "play" && !["schedule", "draw", "tee-sheet"].includes(job.key)) {
    const target = st.rounds.find((r) => r.state !== "closed" && r.state !== "under-way" && r.needs.some((n) => n.key === "date"));
    const need = target?.needs.find((n) => n.key === "date");
    // Nor of a league's round under way: its next round is drawn and waits its turn, and every screen names the one being played.
    const waitsItsTurn = leagueOn?.state === "under-way" && job.roundId === leagueOn.id && !!weekOf(target?.id);
    if (need && waitsItsTurn && job.quiet) job = { ...job, holdsTheNext: true };
    else if (target && need && !waitsItsTurn && (job.quiet || job.roundId === target.id)) {
      const label = target.label || "A round";
      job = { ...base, key: "schedule", text: needSentence(label, need), action: setRoundDayAction(label), door: go(roundHref(target.id)), roundId: target.id, stop: idx(`round-${target.id}`) };
    }
  }

  function jobOf(s: Stop, at: number): NextJob {
    const stop = at;
    if (s.key === "setup-publish") {
      const ok = !next || next.kind !== "launch" ? true : next.enabled;
      return {
        ...base,
        key: "publish",
        text: ok ? LAUNCH_WORDS.ready : (next?.disabledBecause ?? LAUNCH_WORDS.refused),
        action: ACT_WORDS.publish,
        door: { kind: "press", act: "publish" },
        enabled: ok,
        refusal: ok ? null : (next?.disabledBecause ?? null),
        wayOut: ok ? null : (next?.wayOut ?? null),
        stop,
      };
    }
    if (s.key === "setup-entries" && facts.confirmed >= 1 && facts.entries.state === "open") {
      return entriesClosesWords && facts.entries.closesOn >= today
        ? { ...base, key: "waiting", text: `Entries close ${entriesClosesWords}${UNTIL_THEN}`, action: ACT_WORDS.seeEntries, door: go(s.href), quiet: true, stop }
        : { ...base, key: "close-entries", text: facts.entries.closesOn ? "The closing date has passed." : "Entries are open with no closing date.", action: "Close entries", door: go(s.href), stop };
    }
    if (s.key === "setup-draw") {
      const waits = stops[idx("setup-entries")]?.state !== "done";
      return waits
        ? { ...base, key: "waiting", text: entriesClosesWords ? `Waits for entries to close ${entriesClosesWords}` : "Waits for entries to close", action: null, door: none, quiet: true, stop }
        : { ...base, key: "draw", text: s.reason || "Make the draw and save the tee times", action: "Make the draw", door: go(s.href), stop };
    }
    if (s.key === "setup-details" && settingUp && facts.courseGone != null) return { ...base, key: "setup", text: s.reason, action: COPY_WORDS.chooseCourse, door: go(s.href), stop };
    // A round owed its course (Golf, 23 Dec 2026): the job says the step's own words (`Round 2 has no course chosen.`), and its
    // button the machine's way out, which opens that round. The gate's sentence rides as `refusal`, word for word, for ANOTHER
    // tournament's line (`nextLineOf`); the job stays enabled, so this tournament's own Now never says it a second time.
    // Asked of the step's own hold (`holdsOn`), never worked out here.
    const courseWay = s.key === "setup-rounds" && stepOf("rounds")?.holdsOn === "course" && next?.kind === "launch" && !next.enabled ? next.wayOut : null;
    if (courseWay) return { ...base, key: "setup", text: s.reason, action: courseWay.says, door: go(courseWay.href), refusal: next?.disabledBecause ?? null, stop };
    if (s.group === "setup") return { ...base, key: "setup", text: s.reason, action: `Open ${s.label}`, door: go(s.href), stop };

    if (s.group === "play") return playJob(s, stop);

    if (s.key === "final") {
      const ok = !next || next.kind !== "complete" ? true : next.enabled;
      return {
        ...base,
        key: "final",
        text: st.chipDetail || "Every round is closed · results are not final",
        action: ACT_WORDS.final,
        door: { kind: "press", act: "final" },
        enabled: ok,
        refusal: ok ? null : (next?.disabledBecause ?? null),
        wayOut: ok ? null : (next?.wayOut ?? null),
        stop,
      };
    }
    // winners
    return { ...base, key: "award", text: `${plural(owed, "prize", "prizes")} to award`, action: ACT_WORDS.award, door: go(WINNERS_DOOR), stop };
  }

  function playJob(s: Stop, stop: number): NextJob {
    const r = st.rounds.find((x) => x.id === s.roundId);
    const label = s.label;
    const i = roundIndex(s.roundId);
    const d = r ? dayOf(r.id, i) : "";
    // The machine's own owed draw or day (a next round's pairings, a league week's day).
    if (next && (next.kind === "draw" || next.kind === "schedule") && (next.roundId === s.roundId || !next.roundId)) {
      return { ...base, key: next.kind, text: next.kind === "draw" ? "The next round is not drawn yet" : "The next week has no day or deadline yet", action: next.label, door: go(next.href), roundId: next.roundId, stop };
    }
    /** The sentence that holds the league on this round, or "". */
    const heldHere = r && held?.roundId === r.id && !suspended ? held.text : "";
    const week = weekOf(r?.id);
    const allOver = !!week && week.over >= week.matches;
    // Every match is over and the next round has a day of its own still to come: the one thing left here is to close it.
    if (r && heldHere && allOver) {
      return { ...base, key: "close", text: heldHere, action: ACT_WORDS.closeRound(label), door: go(closeRoundHref(r.id)), roundId: s.roundId, holdsTheNext: true, stop };
    }
    const sheet = facts.nextSheet;
    // A round that owes its own date (an event of two rounds or more) is asked for the day first (2b): the event's day is only lent to it.
    const dateOwed = !!r && r.needs.some((n) => n.key === "date");
    // A league's week and a cup's session go out with no tee sheet unless the club saved one: players arrange a week themselves, and a
    // session is drawn from its lineup. So a sheet nobody saved is not owed there, and the card says when the round tees off, as the
    // head does (findings h and i, 18 Dec 2026). A saved sheet players cannot see is owed everywhere.
    const sheetExpected = (st.family !== "league" && st.family !== "teamCup") || sheet?.saved !== false;
    const sheetOwed = !!sheet && !dateOwed && sheetExpected && !sheet.published && !!sheet.day && sheet.day >= today && (!sheet.roundId || sheet.roundId === s.roundId);
    // ON THE DAY TOO, while nobody has started (12 Dec 2026): a SAVED sheet players cannot see is still the job, before the cards. It was
    // offered only for a round to come, so a sheet taken back on the morning left Home with no way forward. With no sheet saved the round
    // was published without tee times on purpose, and the way in to scoring stays the job.
    const saved = facts.rounds.some((x) => x.id === s.roundId && x.teeSheetSaved === true);
    const sheetFirst = sheetOwed && (r?.today === "upcoming" || (r?.today === "live" && r.state === "not-started" && saved));
    if (sheetFirst) {
      return { ...base, key: "tee-sheet", text: `${sheet!.round} tee sheet for ${day(sheet!.day)} is not published`, action: publishTimesAct(sheet!.round), door: go("/foursomes"), roundId: s.roundId, stop };
    }
    // Over the overdue round's own close too: one match out on a night gone by is still a match to finish or award.
    if (r && heldHere && !allOver && (r.today === "part-played" || r.today === "live" || r.today === "to-close")) {
      // One match out may hold an undated league for weeks: say what opens the next round, with the way to both answers.
      return { ...base, key: "cards", text: heldHere, action: ACT_WORDS.openRoundScores(label), door: go(`/entry?round=${r.id}`), roundId: s.roundId, holdsTheNext: true, stop };
    }
    const b = facts.board;
    const here = !b || !s.roundId || !b.roundId || b.roundId === s.roundId;
    if (r?.today === "to-close") {
      // Its day has gone by with scores in: the one job is to close it, with how many cards are in where the board is that round's.
      const unit = b && here && !b.closed && b.total > 0 && (b.unit === "cards" || b.unit === "sides") ? b.unit : null;
      // A league's round with every match over says so (#1837 with #1832): "not closed yet" alone reads as if a match were still out.
      const text = allOver ? `${label} · every match is finished` : !unit || !b ? `${label} is not closed yet` : b.certified >= b.total ? `${label} · all ${b.total} ${unit} in` : `${label} · ${b.certified} of ${b.total} ${unit} in`;
      return { ...base, key: "close", text, action: ACT_WORDS.closeRound(label), door: go(closeRoundHref(r.id)), roundId: s.roundId, stop };
    }
    if (r?.today === "part-played") {
      const text = suspended
        ? suspendedIn(label)
        : `${label} is part played${closedOnce(r)}`;
      return { ...base, key: "waiting", text, action: null, door: none, quiet: true, roundId: s.roundId, stop };
    }
    if (r?.today === "no-scores") {
      return { ...base, key: "cards", text: `${label} has no scores in yet`, action: "Open score entry", door: go("/entry"), roundId: s.roundId, stop };
    }
    if (r?.today === "upcoming") {
      // No day to wait for (nobody dated it, or a knockout's first day has gone by): the way in to scoring stays open.
      if (!(d && d > today)) {
        return { ...base, key: "cards", text: `${label} has no scores in yet`, action: "Open score entry", door: go("/entry"), roundId: s.roundId, stop };
      }
      return { ...base, key: "waiting", text: `${label} tees off ${day(d)}${UNTIL_THEN}`, action: null, door: none, quiet: true, roundId: s.roundId, stop };
    }
    // live
    // B139: a round under way names what closing it waits for (a match round its last match, a card round its last card).
    const underWayText = `${label} is being played${r && r.state === "under-way" ? closedOnce(r) : ""}`;
    if (b && here && !b.closed && (b.unit === "cards" || b.unit === "sides")) {
      const unit = b.unit === "sides" ? "sides" : "cards";
      if (b.total - b.certified > 0) {
        return { ...base, key: "cards", text: `${b.round} · ${b.certified} of ${b.total} ${unit} in`, action: "Open score entry", door: go("/entry"), roundId: s.roundId, stop };
      }
      if (b.total > 0) {
        return { ...base, key: "close", text: `${b.round} · all ${b.total} ${unit} in`, action: ACT_WORDS.closeRound(b.round), door: go(s.roundId ? closeRoundHref(s.roundId) : "/stages"), roundId: s.roundId, stop };
      }
    }
    // Every match of the round is over: the round is the committee's to close, as the "ready to close" card says (`roundReadyToClose`).
    // A tie (several games to one result) and a hand-entered round are not counted here, as they are not there.
    if (b && here && !b.closed && b.unit === "matches" && b.total > 0 && b.certified >= b.total) {
      return { ...base, key: "close", text: `${b.round} · every match is finished`, action: ACT_WORDS.closeRound(b.round), door: go(s.roundId ? closeRoundHref(s.roundId) : "/stages"), roundId: s.roundId, stop };
    }
    if (r && r.state === "under-way" && b && b.unit !== "cards" && b.unit !== "sides") {
      return { ...base, key: "waiting", text: underWayText, action: null, door: none, quiet: true, roundId: s.roundId, stop };
    }
    return { ...base, key: "cards", text: underWayText, action: "Open score entry", door: go("/entry"), roundId: s.roundId, stop };
  }

  // 3. Complete: the quiet share line inside its window, else nothing at all (Reopen sits in More).
  if (!job) {
    job = facts.share
      ? { ...base, key: "share", text: facts.share.text, action: null, door: go(facts.share.href), quiet: true, stop: -1 }
      : { ...base, key: "waiting", text: PHASE_WORDS.complete, action: null, door: none, quiet: true, stop: -1 };
  }

  /* ----------------------------------------------------------- play suspended */
  // Only in place of "score it" or a wait, on the job's own stop, while that round is being played: another job stands as it is.
  const onStop = job.stop >= 0 ? stops[job.stop] : null;
  const onToday = onStop?.roundId ? st.rounds.find((r) => r.id === onStop.roundId)?.today : undefined;
  const resume: NextJob | null =
    suspended && onStop && !job.interrupt && (job.key === "cards" || job.key === "waiting") && (onToday === "live" || onToday === "part-played")
      ? { ...job, key: "waiting", text: suspendedIn(onStop.label), action: null, door: none, quiet: true }
      : null;

  /* ---------------------------------------------------------------- the Now */
  let nowAt: number | null = job.stop >= 0 ? job.stop : null;
  if (phase === "complete") nowAt = null;
  if (nowAt !== null) {
    const s = stops[nowAt];
    if (s.state !== "locked") s.state = "now";
    if (job.key !== "settle" && job.text && s.state === "now" && s.group === "play") s.reason = sentence(job.text);
  }

  /* -------------------------------------------------------------- the count */
  const group: StopGroup = nowAt !== null ? stops[nowAt].group : "finish";
  const count = groupCount(stops, group);

  return {
    phase,
    play: st.play,
    phaseWord: phase === "live" && suspended ? `${PHASE_WORDS.live} · Suspended` : PHASE_WORDS[phase],
    stops,
    now: nowAt,
    count,
    job,
    resume,
    lockLine: lockLineOf(st, phase),
    // Suspend play is offered while live, never before the day (A6); a suspended play keeps the way back.
    launchOffered: next?.kind === "launch",
    launchWayOut: next?.kind === "launch" && !next.enabled ? (next.wayOut ?? null) : null,
    playStopOffered: phase === "live" || (suspended && st.step === "live"),
    held,
  };
}

/**
 * WHAT THE NEW HOME AND THE TRACK BESIDE IT SAY IS NEXT. While play is suspended in the round the job is about, the next thing to do is
 * Resume play, so the job is that wait and the Now stop says it too: Home's card and the rail read this one answer. Asked only where
 * the new Home is shown. Every other reader (the Dock, the status card, What's next, the event bar) keeps `job`.
 */
export function nextOnHome(next: EventNext): EventNext {
  const { resume } = next;
  if (resume === null) return next;
  return { ...next, job: resume, stops: next.stops.map((s, i) => (i === resume.stop && s.state === "now" ? { ...s, reason: sentence(resume.text) } : s)) };
}

/* ----------------------------------------------------------- the lock line */

const FIXED_WORDS: [LockScope, string][] = [
  ["details", "details"],
  ["rounds", "formats"],
  ["flights", "flights"],
  ["sides", "teams & pairs"],
  ["cup", "cup teams"],
];

/** "Fixed: details, formats, flights · Open: late entries, tee times, prizes until results are final". "" while setting up. */
export function lockLineOf(st: TournamentStatus, phase: EventPhase): string {
  if (phase === "setting-up" || phase === "ready") return "";
  if (phase === "results-final" || phase === "complete") {
    return phase === "complete" ? "Fixed: everything · Reopen to change" : "Fixed: details, formats, flights, prizes offered · Open: awarding and the money record";
  }
  const fixed = FIXED_WORDS.filter(([scope]) => st.locks[scope].locked).map(([, words]) => words);
  const open = ["late entries on the tee sheet"];
  if (st.rounds.some((r) => r.state !== "closed")) open.push("each round's day and tees until it has scores");
  if (!st.locks.money.locked) open.push("prizes until results are final");
  return `${fixed.length ? `Fixed: ${fixed.join(", ")} · ` : ""}Open: ${open.join(", ")}`;
}

/**
 * "Round 2 has no date, so players cannot see when they play." — a round's need in one sentence, the machine's own words
 * (`RoundNeed`). Here, beside the track that says it on a round's Play stop; `lifecycle-track.ts` re-exports it for the tee
 * sheet's notice.
 */
export function needSentence(label: string, n: RoundNeed): string {
  return `${label} ${n.missing}, so ${n.consequence}.`;
}

/**
 * THE ONE COUNT, over the stops drawn in a group. A required stop that reads Not used still counts, and counts as done. The event's
 * own count (`EventNext.count`) is this for the Now's group; Home's three totals ask it for each group, so no screen counts a stop itself.
 */
export function groupCount(stops: readonly Stop[], group: StopGroup): EventNext["count"] {
  const drawn = stops.filter((s) => s.group === group);
  return {
    group,
    done: drawn.filter((s) => s.required && (s.state === "done" || s.state === "not-used")).length,
    required: drawn.filter((s) => s.required).length,
    optional: drawn.filter((s) => !s.required).length,
  };
}

/** "Set up · 5 of 5 done · 2 optional" — both figures, over the stops drawn. */
export function countWords(c: EventNext["count"]): string {
  return `${GROUP_WORDS[c.group]} · ${c.done} of ${c.required} done${c.optional > 0 ? ` · ${c.optional} optional` : ""}`;
}

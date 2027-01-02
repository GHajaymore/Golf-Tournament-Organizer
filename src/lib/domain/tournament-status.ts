/**
 * WHERE IS THIS TOURNAMENT, WHAT IS NEXT, AND WHAT IS LOCKED — asked once.
 *
 * The state machine of "Tournament state machine — proposal 3 Nov", PR 1. On
 * main the three questions are answered in 26 places (the proposal's
 * inventory, section 1a), and they agree on the Launch button and on not much
 * else: a medal with no flights is "not set up" on the rail while Launch works
 * (D1), a knockout five ties in is "not started" everywhere but the scoring
 * gate (D2), the secretary's home says "Complete the tournament" over a card
 * the dashboard then refuses to complete on (D3).
 *
 * TWO FUNCTIONS, ONE EACH SIDE OF THE DATABASE. `tournamentFactsFor`
 * (services/tournament-facts.ts) reads the tournament into the plain values
 * below; `tournamentStatus` here turns them into four answers — the step, the
 * locks with their reasons, the ONE next action, and what is refused and why.
 * Pure: no prisma, no clock. "Today" arrives in the facts, from the club's
 * clock (CLAUDE.md, "The club's clock").
 *
 * NOTHING READS THIS YET. PR 1 adds it beside the readers it will replace, and
 * `tournament-status-shadow.test.ts` holds it to them everywhere except the
 * disagreements it was written to settle, each listed there by id. Screens and
 * actions switch over in PR 3 onward.
 *
 * IT COMPOSES THE RULES THAT ALREADY EXIST rather than restating them, so
 * there is still one rule for each question: the setup steps are
 * `setupFlow`'s, the launch refusal is `launchCheck`'s (`launchRefusal`
 * through its one builder), completing asks `finishRefusal` and
 * `completingCheckFor`, playing asks `playRefusal`. What it ADDS is the panel's
 * ruling of 3 Nov (section 8): which steps HOLD launch per format family, when
 * a family's play is over, and the lock's reason and way out.
 */
import { ALL_WORKED_OUT, completingWithoutAnIndex, type NotWorkedOut } from "./board-without-an-index";
import { isFinished, isLaunched } from "./lifecycle-state";
import { LAUNCH_WORDS } from "./launch-words";
import { setRoundDayAction } from "./set-day-words";
import { closingTickShown, playedAsMatches } from "./closing-words";
import { formatDay, formatDayAt } from "./locale";
import { setupFlow, type SetupFacts, type SetupFlow, type SetupStep } from "./setup-flow";
import { needsStrokesWarning, unratedTeesTodo, type LaunchCheck, type UnratedTees } from "./launch-check";
import { SINK_LIVE, needsFigureTodo, type NeedsStrokes } from "./committee-figure";
import { completingCheckFor, courseRefusal, courseStepWords, finishRefusal, playRefusal, reopenedCutRefusal, statusMove, teesRefusal, type CourseOwed, type TeesOwed } from "./phase-gate";
import { finalDecided, type BracketView } from "./bracket";
import { screenName } from "@/lib/nav";
import { hasKnockoutStage, isKnockoutRound, isStraightKnockout } from "@/lib/stage-types";
import { playDayOf, type PlayPhase, type RoundToday } from "./play-day";
import { matchesOwe, type RoundWithoutCard } from "./round-card-status";
import { isPairsKnockout } from "./round-shape";
import { holesInWords } from "./cards-returned";

/* ------------------------------------------------------------------ facts */

/** One round, with its OWN facts — never a tournament-wide total. */
export interface RoundFacts {
  id: string;
  /** "Round 2", from `roundLabel` — never counted here. */
  label: string;
  type: string;
  format: string;
  /** `Stage.scoringBasis`, as it is stored: what `closingTickShown` asks beside the type and the format. */
  scoringBasis: string;
  /** Where it sits; `roundNumber` counts in this order. */
  position: number;
  /** A round the field plays (`isPlayingRound`). */
  playing: boolean;
  /** Scored in Stableford points (`isStablefordRound`). */
  stableford: boolean;
  /** Its type and format can produce a result together (`roundShapeMismatch` is null). */
  scorable: boolean;
  /** It has a day OR a deadline (`roundIsScheduled`). */
  scheduled: boolean;
  /** The day it is played on (`Stage.playedOn`, an ISO day), "" when it has none. A day, never an instant. */
  playedOn: string;
  /** The last CLUB day a score went onto one of its cards (`services/score-day.ts`), "" when none is recorded. */
  scoredOn: string;
  /** The day it must be finished by (`roundDueDay`), "" when it has none. */
  playBy: string;
  /** The scheduler draws its pairings (`generatesPairings`). */
  drawsPairings: boolean;
  /** Its field is the survivors of a cut, so it cannot be drawn during setup. */
  cutFed: boolean;
  /** Where the cut into it HAS been made (`cutHasBeenMade`, the one answer): the round it was made on, by name. Null until then. */
  cutMadeFrom: string | null;
  /** Fixtures drawn for this round. */
  matches: number;
  /** Of those, the ones that are OVER — `storedMatchIsOver`, never `matchSettled`. */
  matchesOver: number;
  /** A saved tee sheet, where one is the question (a stroke round); null where it is not. */
  teeSheetSaved: boolean | null;
  /** The saved sheet has been shown to players (`Stage.teeSheetPublished`); false where there is none. */
  teeSheetPublished: boolean;
  /**
   * BEFORE THE LAUNCH, how many of the round's field a saved sheet not yet shown gives no group: while it is more than 0 the press that
   * publishes the tournament leaves the sheet as it is saved. 0 where there is none to show, and always 0 once the tournament is
   * published: nothing asks it then, and Tee times asks its own question at its own press (`mustHaveAGroup`).
   */
  teeSheetUnplaced: number;
  /**
   * HAS THIS ROUND BEEN PLAYED AT ALL — the one definition, the widest of
   * today's three spellings (`roundsWithResults`): an individual or team card,
   * a match card, a Match with a hole or a forfeit, and — for a knockout round
   * — any `BracketWinner`. `resultsIn` leaves the last out, which is D2.
   */
  hasResult: boolean;
  /** The committee has closed it (`Stage.closedAt`). */
  closed: boolean;
  /** Re-opened since a cut was made out of it, so that cut is waiting to be made again (`cutsToMakeAgain`). */
  cutToMakeAgain: boolean;
}

/** One draw of a knockout — `bracketDraws()` is the one answer to which draws there are. */
export interface DrawFacts {
  /** "", "Plate", "Flight B"… as `bracketDraws` names it. */
  label: string;
  /** Players in it. A draw of one has no tie to play (see `drawFacts`). */
  entrants: number;
  /** Its Final has a winner. */
  finalDecided: boolean;
}

export const LOCK_SCOPES = ["details", "rounds", "field", "flights", "draw", "sides", "cup", "money", "teeSheet"] as const;
export type LockScope = (typeof LOCK_SCOPES)[number];

export interface TournamentFacts {
  /** The rounds, and the net skins, that cannot be worked out, their course having no stroke index: Complete asks first. REQUIRED, so none is completed unsaid. */
  notWorkedOut: NotWorkedOut;
  /** The club's day (`clubDayForEvent`), never the server's. */
  today: string;
  /**
   * Stored: draft | live | completed (state machine PR 8, J14: migration A045
   * moved the old ladder's two later words to `draft`). The old word a row kept
   * (`Event.legacyStatus`) is not a fact of the machine: the step is Setting up
   * either way, and the one thing it still decides, whether members may see the
   * tournament, is asked of the row by `openToMembers`. It was a placeholder
   * here, "" on every tournament and read by nothing, and left with PR 8.
   */
  status: string;
  /**
   * A committee correction open on one scope (panel 8.1, TD Q2). Null until
   * PR 5b adds its columns; the shape is here so nothing changes when it does.
   */
  correction: { scope: LockScope; by: string; reason: string; until: string } | null;
  /** "match" is a casual round. */
  shape: string;
  /**
   * THE ORGANIZER MADE IT A LEAGUE — its KIND, never its round count (Golf
   * Pro, PR 3: "a 36-hole medal is not a league"). True when the tournament is
   * called a league (`playKind`), keeps a league table of clubs
   * (`leaguePoints`), or asks a weekly sign-up (`attendanceMode` other than
   * everyone — "weekly-league attendance", domain/attendance.ts). Read by
   * `tournamentFamily`, and only together with a weekly round.
   */
  league: boolean;
  named: boolean;
  /** `Event.dates` is not empty — the launch gate's own `dated`. */
  dated: boolean;
  venued: boolean;
  startOn: string;
  endOn: string;
  moneyAnswered: boolean;
  bracketMode: string;
  flightsConfirmed: boolean;
  playSuspended: boolean;
  /** Confirmed entries. */
  confirmed: number;
  /** Flights (not match carriers). */
  groups: number;
  /** Confirmed players in no flight, while flights exist (J04). */
  unplacedInFlights: number;
  /** The sides, as `SetupFacts.teams`. */
  teams: { needed: boolean; sides: number; unsided: number };
  /** A team cup's teams (its flights) and the players on neither; null when not a cup. */
  cup: { flights: number; unplaced: number } | null;
  /** Every round, in play order. */
  rounds: RoundFacts[];
  /**
   * Playing rounds whose format needs a course card they lack (`roundsMissingCards`).
   * `stageId` says WHICH round, so a round's own need (`RoundNeed`, J16) is the
   * launch gate's fact and never a second reading of the card.
   */
  missingCards: ({ stageId: string } & RoundWithoutCard)[];
  /** Tees with no rating under a round that scores off a handicap (`unratedTeesFact`); a launch warning only. */
  unratedTees?: UnratedTees | null;
  /** The rounds whose tees nobody chose (`teesOwedFact`, RD-39): publishing is refused while there is one. */
  teesOwed?: TeesOwed | null;
  /**
   * The rounds owed their course (`courseOwedFact`, 23 Dec 2026): publishing is refused while there is one, and the round's line
   * on Rounds & formats says it before and after publishing. Optional as `teesOwed` is; the one builder is `tournament-facts.ts`.
   */
  courseOwed?: CourseOwed | null;
  /** Players with no handicap index in a net round, with no strokes yet (`needsStrokesFact`); a launch warning and a to-do only. */
  needsStrokes?: NeedsStrokes | null;
  /** A knockout's draws and its play-off for third; null when there is no Bracket Stage. */
  knockout: { draws: DrawFacts[]; thirdPlace: { on: boolean; decided: boolean } } | null;
  /** A cup's verdict is no longer "open"; null when not a cup or not read. */
  cupDecided: boolean | null;
  /**
   * What making a live cup's results final says first, or refuses with (`settleCup`): the sessions not played and who the
   * points played give it to. Null when not a cup, not read, or the cup has no two teams.
   */
  cupSettles: { ask: string | null; refuse: string | null } | null;
  /**
   * Every contest in the tournament with money in it and nobody named as the winner, by name and round. Completing decides
   * them: every stake goes back (`contestState`). REQUIRED, so completing never settles money unsaid.
   */
  unwonContests: readonly string[];
  /**
   * The open rounds in which making the results final halves a Nassau nine, by label, and how many matches in each
   * (`ninesTheCloseHalves`, the one rule closing a round asks too). Completing closes every open round, so it asks first
   * (Golf Product Lead, Q2 of 18 Dec 2026). REQUIRED, so completing never halves a nine unsaid; empty where not read.
   */
  halvedNines: readonly { label: string; count: number }[];
  /**
   * The rounds, closed or open, with a Final result whose Nassau nines nobody gave, by label: how many matches, and how many nines
   * (`ninesNobodyGave`). After completing nobody can add one, so it asks first (the Golf Pro, 25 Dec 2026). REQUIRED, as above.
   */
  notGivenNines: readonly { label: string; matches: number; nines: number }[];
  /**
   * The cards Make results final closes over (`cardsAtTheClose`, the one rule closing a round asks too): one entry for each OPEN
   * playing round with a result, in playing order, with who is short and who is unsigned in it. Completing closes every open
   * round, so it asks first, naming them (`cardsSentences`). A round the committee already closed is not here: its question was
   * answered at its close. REQUIRED, so completing never closes over a card unsaid; empty where not read (the step alone, under
   * a lock, set-up). It names people, so it never leaves the server: only the question made from it does.
   */
  openCards: readonly CardsOfARound[];
  /**
   * League points are a Nassau (`Event.leaguePoints`): a match not finished then scores nothing even for a nine already won, which
   * completing says (`matchesLeftOut`).
   */
  leagueNassau: boolean;
  /** The review queue (`state.pendingConfirmations`, `state.reviewing.disputed`). */
  review: { pendingConfirmations: number; disputed: number };
}

/* ----------------------------------------------------------------- answer */

export type Family =
  | "stroke"
  | "stableford"
  | "match"
  | "roundRobinFlights"
  | "knockout"
  | "flightedKnockout"
  | "teamCup"
  | "league"
  | "casual";

export type Step = "setting-up" | "live" | "play-over" | "completed";

/** Where to go to put it right — a sentence and a screen. Never a closed door. */
export interface WayOut {
  says: string;
  href: string;
}

export type LockBy = "launch" | "draw" | "scores" | "results" | "completed";

export type Lock =
  | { locked: false }
  | {
      locked: true;
      by: LockBy;
      /** "Locked because the draw is confirmed." */
      because: string;
      wayOut: WayOut;
      /** A committee correction may open it: only a lock by launch or by the draw (panel 8.1). */
      correctable: boolean;
    };

export interface StatusStep {
  key: string;
  href: string;
  label: string;
  question: string;
  missing: string;
  done: boolean;
  /** While this step is open, launch is refused. Optional steps never hold. */
  holds: boolean;
  /** What Event details holds for, its dates or its tees, so each field wears only its own mark (`setup-field.ts`). Null on any other step. */
  holdsOn?: "dates" | "tees" | "course" | null;
  /**
   * OPEN, AND NOTHING WAITS FOR IT (panel 8.2, "Shown, optional"): a medal's
   * flights ("Optional — one field"), the money answer, a second round's day,
   * a league's later weeks. Shown unticked with its words; never the guide's
   * current step and never a refusal. Exactly `!done && !holds`.
   */
  optional: boolean;
}

export type NextKind = "launch" | "complete" | "reopen" | "draw" | "schedule";

export interface NextAction {
  kind: NextKind;
  label: string;
  href: string;
  /**
   * The round it is about, for an action done on one round ("Generate Round 2
   * pairings", "Set Week 3's day"): Rounds & formats opens that round rather
   * than reloading itself (J16). Null for an action on the whole tournament.
   */
  roundId: string | null;
  enabled: boolean;
  /** Refused IN PLACE, with the reason. */
  disabledBecause: string | null;
  /** Where the refusal is put right (QA, panel 8.4). Null only when enabled. */
  wayOut: WayOut | null;
  /** The confirm sentence, when pressing it should ask first (`completingCheckFor`). */
  asks: string | null;
}

export interface StatusWarning {
  says: string;
  fix: string;
  href: string;
  /** What the sidebar calls the screen it is fixed on — the launch dialog names it. */
  screen: string;
  afterLaunch: "open" | "unlock";
}

/**
 * WHAT ONE ROUND STILL NEEDS (J16), in the order a round is set up: where (a
 * course with a card), what (a format its type can score), when (a day or a
 * deadline), then who meets whom (pairings) and who goes off when (tee times,
 * which wait for entries). Each is the machine's own fact, so the strip on
 * Rounds & formats says exactly what launch refuses and its dialog warns:
 *
 *   course / card  `missingCards` — the launch gate's card fact (holds)
 *   format         `!scorable` — `roundShapeMismatch` (holds)
 *   draw           a round robin not drawn and not fed by a cut, or a single
 *                  match not made (holds); once live, the draw owed now
 *   date           not `scheduled` (a day OR a deadline): asked of every round
 *                  only when there is more than one (a one-round tournament's
 *                  day is its dates); a league only of its NEXT unplayed week,
 *                  which holds (J08) — later weeks are one warning, not a line each
 *   teeSheet       `teeSheetSaved === false` (the dialog's own question), and
 *                  only once somebody has entered: a tee sheet is drawn from the field
 *
 * A round that is played (a result) or closed needs nothing.
 */
export type RoundNeedKey = "course" | "card" | "format" | "draw" | "date" | "teeSheet";

export interface RoundNeed {
  key: RoundNeedKey;
  /** Read after the round's name: "has no course card". */
  missing: string;
  /** What it costs, in the players' terms (the UX writer, 2 Nov): "players cannot see when they play". */
  consequence: string;
  /** Launch is refused while it is open. Only ever true while setting up. */
  holds: boolean;
  /** Where it is put right: the round itself on Rounds & formats, or the tee sheet. */
  fix: "round" | "tee-sheet";
}

export interface StatusRound {
  id: string;
  label: string;
  state: "not-started" | "under-way" | "closed";
  /** What the round is called TODAY (`playDayOf`): in play, to come, or waiting to be closed. `state` asks only whether it has results. */
  today: RoundToday;
  needs: RoundNeed[];
  /**
   * The round's OWN settings the machine asks of it (course, format, date): what the needs ring counts
   * as its denominator (`round-ring.ts`). Named `asked`, not `asks`: `asks` is a question an ACTION puts.
   * Never holds `draw` or `teeSheet`: they belong to the Tee times stop. Empty for a closed or played round.
   */
  asked: RoundNeedKey[];
  /** Which words its play speaks (B139): a round of matches has no card to wait for (`closingKind`'s "match"). */
  kind: "stroke" | "match";
  /** It has the "This round is finished" tick (`closingTickShown`): only then is anybody told what closing it waits for. */
  hasTick: boolean;
}

export interface TournamentStatus {
  family: Family;
  step: Step;
  /** "Setting up" | "Live" | "Play over" | "Completed", with " · results in" / " · Suspended". */
  chip: string;
  /** The second line under the chip: what made play over, and that results are not released; or, once the last day of play has gone by with a round not closed, "Round 2 is still open". */
  chipDetail: string;
  /**
   * WHETHER GOLF IS BEING PLAYED TODAY (`playDayOf`, the one rule): upcoming, live, between rounds, or play over. Worked out from the
   * rounds whatever the step is; a reader uses it while the event is launched and not over, or being played before launch.
   */
  play: PlayPhase;
  /** Results are in and it was never launched (absorbs `lifecycleMismatch`). */
  underWayUnlaunched: boolean;
  /** For `eventPhase` (the journey card that also read it is deleted, B5). */
  journey: "setup" | "launch" | "play" | "results";
  setup: { steps: StatusStep[]; done: number; of: number; current: StatusStep | null };
  /**
   * Each round's own step — D8's "has this round started", answered from results only —
   * and what that round still needs, by the same rules that hold launch and warn in its
   * dialog (J16): the strip on Rounds & formats draws these, never a reading of its own.
   */
  rounds: StatusRound[];
  /** THE one button. Null only for a casual round, which is never on the home. */
  nextAction: NextAction | null;
  locks: Record<LockScope, Lock>;
  refusals: { launch: string | null; play: string | null; complete: string | null; reopen: string | null };
  /**
   * What pressing it should ASK first, when it is allowed (PR 4): completing
   * with a round nobody has played (`completingCheckFor`'s question). Here as
   * well as on `nextAction`, because the action asks it whatever the button of
   * the moment is — a live league's button may be "Set Round 4's day".
   */
  asks: { complete: string | null };
  warnings: StatusWarning[];
}

/* ------------------------------------------------------------- the rules */

const isWeekly = (t: string) => t === "Round Robin" || t === "Stroke Play Round";

/**
 * WHICH FAMILY — first match wins, in the proposal's order (section 2e).
 *
 * A LEAGUE BY ITS KIND, NOT BY ITS ROUND COUNT (Golf Pro, PR 3). PR 1 took the
 * sidebar's test — more than one weekly round — and that test calls a 36-hole
 * medal a league: two Stroke Play Rounds are two "weekly" rounds. A
 * championship over two days is one stroke-play competition (Rule 3.3; its
 * Terms set the number of rounds, Committee Procedures 5A), and the league's
 * one relaxation — only the next unplayed week needs a day (J08) — must never
 * reach it. So a league is a tournament the organizer MADE one (`league`: its
 * kind, its league table, its weekly sign-up) with a weekly round in it. The
 * sidebar's "This week" door keeps its own question ("is there more than one
 * round to show a week of?"), which is a door and not a ruling about golf.
 */
export function tournamentFamily(f: Pick<LockFacts, "shape" | "rounds" | "bracketMode" | "league">): Family {
  const types = f.rounds.map((r) => r.type);
  if (f.shape === "match") return "casual";
  if (types.includes("Team Session")) return "teamCup";
  if (f.league && types.some(isWeekly)) return "league";
  if (hasKnockoutStage(f.rounds)) return f.bracketMode === "flights" ? "flightedKnockout" : "knockout";
  if (types.includes("Round Robin")) return "roundRobinFlights";
  if (types.includes("Single Match Stage")) return "match";
  const playing = f.rounds.filter((r) => r.playing);
  if (playing.length > 0 && playing.every((r) => r.stableford)) return "stableford";
  return "stroke";
}

/** Players a family needs before there is anything to play (Golf Pro, 8.2). */
function minimumField(family: Family): number {
  return family === "match" || family === "knockout" || family === "flightedKnockout" ? 2 : 1;
}

/** "Round 1, Round 2 and Round 3". */
function andList(names: readonly string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "1 player is" / "3 players are". */
function playersAre(n: number): string {
  return n === 1 ? "1 player is" : `${n} players are`;
}

/**
 * A DRAW, AS THE MACHINE COUNTS IT — from the view `bracketDraws` hands over.
 *
 * Decided is a winner recorded in its Final (whoever holds the title after it:
 * a champion since disqualified leaves the Final played and the title vacant).
 * Entrants are counted so a draw of ONE is not waited on for ever: the bracket
 * never crowns a champion of a final nobody played (`matrix.test.ts`), so the
 * second half of a two-qualifier split would hold play over open indefinitely.
 */
export function drawFacts(d: { label: string; view: BracketView }): DrawFacts {
  const ids = new Set<string>();
  for (const r of d.view.rounds) for (const m of r.matches) for (const s of [m.a, m.b]) if (s.playerId) ids.add(s.playerId);
  return { label: d.label, entrants: ids.size, finalDecided: finalDecided(d.view) };
}

/**
 * IS THIS FAMILY'S PLAY OVER (sections 2e and 8.2).
 *
 *   knockout      every draw with a tie in it has its Final decided, and the
 *                 play-off for third too when it is on (F2, F3). Never
 *                 `playOverOf`: nobody closes a Bracket Stage (D3).
 *   match         every Single Match Stage's match is over (`matchIsOver`),
 *                 closed or not; any other playing round closed.
 *   team cup      the cup is decided, or every session closed.
 *   everything    every playing round closed — `playOverOf`.
 */
function playIsOver(f: TournamentFacts, family: Family): boolean {
  // A casual round is kept or deleted, never closed or completed (`snapshotStanding`):
  // it has no window between the last card and a result to release. Found by the
  // property test (seed 1, case 5): Play over with no button to press.
  if (family === "casual") return false;
  const playing = f.rounds.filter((r) => r.playing);
  if (family === "knockout" || family === "flightedKnockout") {
    const k = f.knockout;
    if (!k) return false;
    const real = k.draws.filter((d) => d.entrants >= 2);
    if (real.length === 0) return false;
    return real.every((d) => d.finalDecided) && (!k.thirdPlace.on || k.thirdPlace.decided);
  }
  if (playing.length === 0) return false;
  if (family === "teamCup") return f.cupDecided === true || playing.every((r) => r.closed);
  if (family === "match") {
    return playing.every((r) =>
      r.type === "Single Match Stage" ? r.closed || (r.matches > 0 && r.matchesOver === r.matches) : r.closed,
    );
  }
  return playing.every((r) => r.closed);
}

/** The second line under "Play over": what ended play, and that results are not out. */
function playOverWords(f: TournamentFacts, family: Family): string {
  const tail = " · results not released";
  if (family === "knockout" || family === "flightedKnockout") {
    const n = f.knockout?.draws.filter((d) => d.entrants >= 2).length ?? 0;
    return `${n === 1 ? "Final decided" : "Every final decided"}${tail}`;
  }
  if (family === "teamCup") return `${f.cupDecided ? "Cup decided" : "Every session closed"}${tail}`;
  if (family === "match") return `Every match over${tail}`;
  return `Every round closed${tail}`;
}

/**
 * The part of the facts a tournament being SET UP is judged on — everything
 * but the day and the three facts only a live tournament's whole state knows.
 * The setup rail and the launch gate read this much (PR 2), on every set-up
 * screen, without paying for the rest.
 */
export type SetupSideFacts = Omit<TournamentFacts, "today" | "knockout" | "cupDecided" | "cupSettles" | "unwonContests" | "halvedNines" | "notGivenNines" | "openCards" | "notWorkedOut" | "review">;

/**
 * THE FACTS THE SETUP FLOW TAKES — the same values, so its steps are its own.
 *
 * Since PR 2 this is the ONLY builder of `SetupFacts`: `setupFlowFor` and
 * `launchCheckFor` (services/setup-flow.ts) read the tournament through
 * `tournamentFactsFor`'s batch and come here, where they had a read of their
 * own (`the-setup-flow-reads-the-facts.audit.test.ts` held every answer across
 * the switch).
 */
export function setupFactsOf(f: SetupSideFacts): SetupFacts {
  const playing = f.rounds.filter((r) => r.playing);
  return {
    confirmed: f.confirmed,
    rounds: f.rounds.map((r) => ({
      label: r.label,
      drawsPairings: r.drawsPairings,
      scheduled: r.scheduled,
      scorable: r.scorable,
      // The reason, said by Publish (product ruling, 22 Dec 2026); only when it is one, so every other round reads as before.
      ...(isPairsKnockout(r.type, r.format) ? { pairsKnockout: true } : {}),
      cutFed: r.cutFed,
      matches: r.matches,
      ...(r.teeSheetSaved === null ? {} : { teeSheetSaved: r.teeSheetSaved }),
    })),
    groups: f.groups,
    named: f.named,
    dated: f.dated,
    venued: f.venued,
    playingRounds: playing.length,
    missingCards: f.missingCards,
    unratedTees: f.unratedTees ?? null,
    teesOwed: f.teesOwed ?? null,
    courseOwed: f.courseOwed ?? null,
    straightKnockout: isStraightKnockout(f.rounds),
    moneyAnswered: f.moneyAnswered,
    launched: isLaunched(f.status),
    teams: f.teams,
    ...(f.cup ? { cup: f.cup } : {}),
  };
}

/** The next week nobody has played or closed — a league's one round that must be dated. */
function nextUnplayedWeek(f: TournamentFacts): RoundFacts | null {
  return f.rounds.find((r) => r.playing && isWeekly(r.type) && !r.closed && !r.hasResult) ?? null;
}

/**
 * A ROUND WHOSE PAIRINGS ARE OWED — one rule for the launch gate's "no
 * pairings" hold, the live tournament's "Generate Round N pairings" and the
 * round's own need (J16). Before launch: a round that draws pairings, is not
 * fed by a cut (its field is not known yet) and has no matches. Once live: the
 * same, open, and a cut-fed round once the round before it is closed.
 */
function owesDraw(f: TournamentFacts, i: number, launched: boolean): boolean {
  const r = f.rounds[i];
  if (!r.drawsPairings || r.matches > 0) return false;
  if (!launched) return !r.cutFed;
  return r.playing && !r.closed && (!r.cutFed || (i > 0 && f.rounds[i - 1].closed));
}

/** A single match not made yet — a match's own hold (Golf Pro, 8.2). */
function matchNotMade(f: TournamentFacts, family: Family): RoundFacts | null {
  if (family !== "match") return null;
  const first = f.rounds.find((r) => r.playing);
  return first && first.type === "Single Match Stage" && first.matches === 0 ? first : null;
}

/** What each playing round still needs — see `RoundNeed`. */
function roundNeedsOf(
  f: TournamentFacts,
  family: Family,
  launched: boolean,
): Map<string, { needs: RoundNeed[]; asked: RoundNeedKey[] }> {
  const out = new Map<string, { needs: RoundNeed[]; asked: RoundNeedKey[] }>();
  const week = family === "league" ? nextUnplayedWeek(f) : null;
  const unmade = matchNotMade(f, family);
  f.rounds.forEach((r, i) => {
    if (!r.playing) return;
    const needs: RoundNeed[] = [];
    const asked: RoundNeedKey[] = [];
    out.set(r.id, { needs, asked });
    if (r.closed || r.hasResult) return;
    const holds = !launched;
    // Asked of every open round: where and what. (A missing card fills the course slot.)
    asked.push("course", "format");
    const card = f.missingCards.find((c) => c.stageId === r.id);
    if (card) {
      needs.push(
        card.matches
          ? { key: "card", missing: `has ${matchesOwe([card]).what}`, consequence: matchesOwe([card]).so, holds, fix: "round" }
          : card.course
          ? { key: "card", missing: "has no course card", consequence: "its cards cannot be scored", holds, fix: "round" }
          : { key: "course", missing: "has no course", consequence: "its cards cannot be scored", holds, fix: "round" },
      );
    }
    if (!r.scorable) {
      needs.push({ key: "format", missing: "cannot be scored in the format it is set to", consequence: "its results cannot be worked out", holds, fix: "round" });
    }
    // When: a league asks only its next unplayed week; any other round only when there is more than one.
    if (family === "league" ? week?.id === r.id : f.rounds.length > 1) asked.push("date");
    if (!r.scheduled) {
      if (family === "league") {
        // J08: only the next unplayed week needs a day; the later ones are the dialog's one warning.
        if (week?.id === r.id) {
          needs.push({ key: "date", missing: "has no day and no deadline", consequence: "nobody knows when to play it", holds, fix: "round" });
        }
      } else if (f.rounds.length > 1) {
        needs.push({ key: "date", missing: "has no date", consequence: "players cannot see when they play", holds: false, fix: "round" });
      }
    }
    if (owesDraw(f, i, launched)) {
      needs.push({ key: "draw", missing: "has no pairings", consequence: "there are no matches to play", holds, fix: "round" });
    } else if (unmade?.id === r.id) {
      needs.push({ key: "draw", missing: "has no match made yet", consequence: "there is nothing to score", holds, fix: "round" });
    }
    if (r.teeSheetSaved === false && f.confirmed > 0) {
      needs.push({ key: "teeSheet", missing: "has no tee times", consequence: "players cannot see when they start", holds: false, fix: "tee-sheet" });
    }
  });
  return out;
}

interface Hold {
  href: string;
  refusal: string;
}

/**
 * THE WAY TO CHOOSE THEM, beside the tees refusal (RD-39): the screen the owed tees are chosen on, by the sidebar's own
 * name, and for a round's own, that round. Never "Open the dashboard", which is where the press already is.
 */
export function teesWayOut(owed: TeesOwed): WayOut {
  const first = owed.rounds[0];
  return owed.on === "event" || !first
    ? { says: `Choose tees on ${screenName("/event")}`, href: "/event#default-tee" }
    : { says: `Choose ${first.label ? `${first.label}’s` : "the round’s"} tees on ${screenName("/stages")}`, href: `/stages?round=${encodeURIComponent(first.id)}` };
}

/**
 * THE WAY TO CHOOSE A ROUND'S COURSE, beside the course refusal (23 Dec 2026): the first round owed it, opened on Rounds & formats,
 * in the shape `teesWayOut` has. `/stages` is a job screen, so What's next's line has its button too.
 */
export function courseWayOut(owed: CourseOwed): WayOut {
  const first = owed.rounds[0];
  const whose = first?.label ? `${first.label}’s` : "the round’s";
  return { says: `Choose ${whose} course on ${screenName("/stages")}`, href: first ? `/stages?round=${encodeURIComponent(first.id)}` : "/stages" };
}

/**
 * WHAT HOLDS LAUNCH BEYOND TODAY'S GATE — the Golf Pro's "changes from today"
 * (panel 8.2), each with its refusal. Today's own refusals come first and in
 * today's words, through `setupFlow(...).launch`.
 */
function familyHolds(f: TournamentFacts, family: Family): Hold[] {
  const holds: Hold[] = [];
  const min = minimumField(family);
  if (f.confirmed >= 1 && f.confirmed < min) {
    holds.push({
      href: "/registration",
      refusal:
        family === "match"
          ? "A match needs two players, and only one is entered. Add the other on Entries, then publish."
          : "A knockout needs at least two players, and only one is entered. Add more on Entries, then publish.",
    });
  }
  const unmade = matchNotMade(f, family);
  if (unmade) {
    holds.push({
      href: "/stages",
      refusal: `${unmade.label || "The match"} has no match made yet, so there is nothing to score. Make it on Rounds & formats, then publish.`,
    });
  }
  if (family === "league") {
    const week = nextUnplayedWeek(f);
    if (week && !week.scheduled) {
      holds.push({
        href: "/stages",
        refusal: `${week.label || "The next week"} has no day and no deadline, so nobody knows when to play it. Give it one on Rounds & formats, then publish.`,
      });
    }
  }
  if (f.cup && f.cup.flights === 2 && f.cup.unplaced > 0) {
    holds.push({
      href: "/cup",
      refusal: `${playersAre(f.cup.unplaced)} not on a team, so they cannot be picked for a session. Put them on one on Team cup, then publish.`,
    });
  }
  if (f.teams.needed && !f.cup && f.teams.sides > 0 && f.teams.unsided > 0) {
    holds.push({
      href: "/teams",
      refusal: `${playersAre(f.teams.unsided)} not on a side, so their team rounds cannot be scored. Put them on one on Teams & pairs, then publish.`,
    });
  }
  if (family === "roundRobinFlights") {
    if (f.groups === 0) {
      holds.push({
        href: "/grouping",
        refusal: "A round robin is played in flights, and none are made yet. Make them on Flights, then publish.",
      });
    } else if (f.unplacedInFlights > 0) {
      holds.push({
        href: "/grouping",
        refusal: `${playersAre(f.unplacedInFlights)} in no flight, so they have no matches. Put them in one on Flights, then publish.`,
      });
    }
  }
  return holds;
}

/**
 * THE STEPS, RE-JUDGED BY FAMILY — `setupFlow`'s steps, with `done` and
 * `holds` set by the panel's table (8.2). Two re-judgements are the fixes the
 * proposal names: the details step needs the DATE the launch gate needs (D4),
 * and flights are optional for a medal and a Stableford (D1). A single match
 * is not shown Flights at all (8.2: "Not shown"), where today it is held on
 * "No flights yet" (D1c).
 */
function judgedSteps(
  f: TournamentFacts,
  family: Family,
  flow: SetupFlow | null,
  holds: Hold[],
  teesRefused: TeesOwed | null,
  courseRefused: CourseOwed | null,
): StatusStep[] {
  if (!flow) return [];
  const playing = f.rounds.filter((r) => r.playing);
  const extra = (href: string) => holds.some((h) => h.href === href);
  const undrawnRounds = f.rounds.filter((_, i) => owesDraw(f, i, false));
  const undrawn = undrawnRounds.length > 0;
  const cupHolds = !!f.cup && f.cup.flights !== 2;
  const teamsHold = f.teams.needed && !f.cup && f.teams.sides === 0;
  /**
   * WHERE "NO PAIRINGS" IS PUT RIGHT (PR 5c review). Pairings are generated on
   * Rounds & formats (the round's own Generate button), and the gate says so:
   * "Generate them on Rounds & formats, then launch". So once the flights are
   * made, an undrawn round holds the ROUNDS step and the way out opens it —
   * it held Flights, and the dashboard sent the organizer to a screen with no
   * Generate button on it. With no flights yet the gate says "Make flights on
   * Flights and generate the pairings", and Flights keeps the hold. And only
   * once the gate's earlier refusals are answered (entries, sides, the cup's
   * teams — `launchRefusal`'s order), so the way out names the screen the
   * refusal names.
   */
  const drawOnRounds = undrawn && f.groups > 0 && f.confirmed >= 1 && !teamsHold && !cupHolds;
  const stepHolds: Record<string, boolean> = {
    // The tees hold the screen they are chosen on, and only once every earlier refusal is answered, so the step that
    // holds is the one the refusal names (as `drawOnRounds`).
    event: !f.dated || teesRefused?.on === "event",
    stages:
      playing.length < 1 ||
      f.rounds.some((r) => !r.scorable) ||
      f.missingCards.length > 0 ||
      drawOnRounds ||
      // A round owed its course is chosen on its own card here; Event details is never held for it.
      courseRefused !== null ||
      teesRefused?.on === "round" ||
      extra("/stages"),
    registration: f.confirmed < 1 || extra("/registration"),
    cup: cupHolds,
    teams: teamsHold,
    grouping: (undrawn && !drawOnRounds) || extra("/grouping"),
    money: false,
  };
  const shown = flow.steps.filter((s) => !(family === "match" && s.key === "grouping"));
  return shown.map((s) => {
    const holdsNow = (stepHolds[s.key] ?? false) || extra(s.href);
    let done = s.done;
    let missing = s.missing;
    if (s.key === "event") {
      // D4: the details step asks for the DATES the launch gate asks for — a
      // venue alone no longer ticks it while Launch refuses "no dates".
      // WA-9 / GP-2: setup-flow's own verdict also holds the step open (a round owes a course, the tees were never chosen) — only before launch.
      done = f.named && f.dated && s.done;
      missing = !f.dated
        ? "It needs its dates — mark them tentative if they are not fixed."
        : teesRefused?.on === "event"
          ? "Choose the tees it is played from."
          : s.missing;
      // J27: tees that cannot give a Course Handicap are a to-do on this step, never a hold
      // (the launch dialog warns of the same fact, `unratedTeesWarning`, on this same screen).
      const teesTodo = unratedTeesTodo(f.unratedTees);
      if (done && !holdsNow && teesTodo && !isFinished(f.status)) {
        done = false;
        missing = teesTodo;
      }
    } else if (s.key === "stages") {
      /**
       * J08: A LEAGUE NEEDS ONLY ITS NEXT WEEK DATED (Golf Pro Q4). Inter-club
       * weeks are arranged within a window, so a day or a deadline for the
       * next unplayed week is a complete answer; later weeks are warned in the
       * launch dialog and, once live, offered as the next action ("Set Week
       * 3's day"). Every other family keeps "every round has a day or a
       * deadline": a 36-hole championship with an undated Round 2 is not set up.
       */
      done =
        !holdsNow && (family === "league" || f.rounds.length === 1 || f.rounds.every((r) => r.scheduled));
      const otherwiseReady = playing.length > 0 && f.rounds.every((r) => r.scorable);
      if (holdsNow && f.missingCards.length > 0 && otherwiseReady) {
        const owing = (which: RoundWithoutCard[], what: string) =>
          which.length === 0 ? [] : [`${andList(which.map((c) => c.label))} ${which.length === 1 ? "has" : "have"} ${what}.`];
        const atNoCard = f.missingCards.filter((c) => c.matches);
        missing = [
          ...owing(f.missingCards.filter((c) => !c.unchosen && !c.matches), "no course card to score against"),
          ...owing(f.missingCards.filter((c) => c.unchosen), "no course chosen, and the tournament has more than one"),
          ...owing(atNoCard, matchesOwe(atNoCard).what),
        ].join(" ");
      } else if (holdsNow && drawOnRounds && otherwiseReady && !extra("/stages")) {
        missing = `${andList(undrawnRounds.map((r) => r.label || "A round"))} ${undrawnRounds.length === 1 ? "has" : "have"} no pairings — generate them on ${undrawnRounds.length === 1 ? "its" : "their"} round.`;
      } else if (holdsNow && courseRefused) {
        // The course before the tees: the course decides which tees can be asked for.
        missing = courseStepWords(courseRefused);
      } else if (holdsNow && teesRefused?.on === "round") {
        missing = `${andList(teesRefused.rounds.map((r) => r.label || "A round"))} ${teesRefused.rounds.length === 1 ? "has" : "have"} no tees chosen.`;
      } else if (holdsNow && family === "league") {
        const week = nextUnplayedWeek(f);
        if (week && !week.scheduled && f.rounds.every((r) => r.scorable) && f.missingCards.length === 0) {
          missing = `${week.label || "The next week"} has no day and no deadline — only the next week needs one.`;
        }
      }
    } else if (s.key === "grouping") {
      done = !holdsNow && f.groups > 0 && f.unplacedInFlights === 0;
      if (!holdsNow && f.groups === 0) missing = "Optional — one field.";
      else if (!holdsNow && f.unplacedInFlights > 0) missing = `${playersAre(f.unplacedInFlights)} in no flight.`;
    } else if (s.key === "registration") {
      done = !holdsNow && s.done;
      // Lane N: players with no handicap index in a round scored net are a to-do on the field's own
      // step, never a hold (the launch dialog warns of the same fact, `needsStrokesWarning`).
      const strokes = f.needsStrokes;
      if (done && strokes && strokes.players > 0 && !isFinished(f.status)) {
        done = false;
        missing = needsFigureTodo(strokes.players, strokes.rounds, SINK_LIVE);
      }
    } else {
      done = !holdsNow && s.done;
    }
    // A step that holds launch is never done.
    if (holdsNow) done = false;
    // Rounds & formats says when it holds for a round's course, so What's next offers that round's way out (23 Dec 2026).
    const holdsOn = !holdsNow
      ? null
      : s.key === "event"
        ? f.dated
          ? ("tees" as const)
          : ("dates" as const)
        : s.key === "stages" && courseRefused
          ? ("course" as const)
          : null;
    return { key: s.key, href: s.href, label: s.label, question: s.question, missing, done, holds: holdsNow, holdsOn, optional: !done && !holdsNow };
  });
}

/** A league's playing weeks after the next unplayed one that have neither a day nor a deadline (J08). */
function laterUndatedWeeks(f: TournamentFacts): RoundFacts[] {
  const next = nextUnplayedWeek(f);
  if (!next) return [];
  return f.rounds.filter((r) => r.playing && isWeekly(r.type) && r.position > next.position && !r.scheduled && !r.closed && !r.hasResult);
}

const DASHBOARD = "/dashboard";
const SCORE_ENTRY = "/entry";

/** The scopes today's blanket lock covers (the retired `assertUnlocked` and its kin). The tee sheet and money were never under it: each has its own line in `locksOf`. */
const BLANKET: readonly LockScope[] = ["details", "rounds", "field", "flights", "draw", "sides", "cup"];

function lock(by: LockBy, because: string, wayOut: WayOut): Lock {
  return { locked: true, by, because, wayOut, correctable: by === "launch" || by === "draw" };
}

/**
 * THE WAY OUT OF A LOCK BY LAUNCH IS THE COMMITTEE CORRECTION (PR 5b; TD Q2,
 * panel 8.1): the Organizer opens ONE scope, for a reason, until Done or the
 * end of the club's day, and the record says so. The blanket "Unlock
 * configuration" is gone, so no sentence here may send anybody to it.
 */
const CORRECTION_WAY_OUT: WayOut = { says: "Make a committee correction", href: DASHBOARD };
const REOPEN_WAY_OUT: WayOut = { says: "Reopen it on the dashboard", href: DASHBOARD };

/**
 * THE FACTS A LOCK IS DECIDED ON — the status, the family, an open
 * correction, a confirmed draw, and of each round only its kind and whether
 * it has a result (the family, and a flighted knockout's first result). An
 * action asking "may I write" reads this much (`lockFactsFor`), not the whole
 * setup side — the panel's cost ruling on 5a: a server action is its own
 * request, so React's cache shares nothing with the screen, and the full batch
 * is fifteen queries. `lockFactsOf` is the projection from the full facts, and
 * `scoped-locks.test.ts` holds `locksFor` of either to the same answer.
 */
export type LockRoundFacts = Pick<RoundFacts, "type" | "playing" | "stableford" | "hasResult">;
export interface LockFacts extends Pick<SetupSideFacts, "status" | "correction" | "flightsConfirmed" | "shape" | "league" | "bracketMode"> {
  rounds: readonly LockRoundFacts[];
}

/** The lock facts, cut from the full ones — so a screen that has the batch asks the same rule the actions do. */
export function lockFactsOf(f: SetupSideFacts): LockFacts {
  return {
    status: f.status,
    correction: f.correction,
    flightsConfirmed: f.flightsConfirmed,
    shape: f.shape,
    league: f.league,
    bracketMode: f.bracketMode,
    rounds: f.rounds.map((r) => ({ type: r.type, playing: r.playing, stableford: r.stableford, hasResult: r.hasResult })),
  };
}

/**
 * IS SETUP LOCKED BY LAUNCH — the one predicate (state machine PR 9b). Launched,
 * and not a casual round: the proposal's table says "Casual: locks none" (8.2)
 * and a casual round is "created live and unlocked" (2e) — two people who
 * decide on the first tee to play nine instead of eighteen ARE the field's
 * expectations. Until 9b this was `configurationLocked`, launched AND not
 * unlocked by the retired blanket flag, and a casual round was open only because
 * `createMatch` wrote that flag: nothing here said so. Now the rule says it, and
 * the flag is not read. Both arguments are REQUIRED, so the compiler lists every
 * caller the day the rule grows (`one-definition-of-launched.test.ts`).
 */
export function setupLockedByLaunch(status: string, family: Family): boolean {
  return isLaunched(status) && family !== "casual";
}

/**
 * THE LOCKS, PER SCOPE, as today's four locks set them — PR 1 changes no lock
 * (the upstream-change rules are PR 7, the scoped locks PR 5). What it adds is
 * the scope, the reason in words and the way out.
 */
function locksOf(f: LockFacts, family: Family): Record<LockScope, Lock> {
  const open: Lock = { locked: false };
  const out = Object.fromEntries(LOCK_SCOPES.map((s) => [s, open])) as Record<LockScope, Lock>;
  const finished = isFinished(f.status);
  // The one predicate, not a second spelling of it (one-definition-of-launched.test.ts).
  const blanket = setupLockedByLaunch(f.status, family);
  for (const scope of BLANKET) {
    if (!blanket) continue;
    out[scope] = finished
      ? lock("completed", "Locked because the tournament is completed.", REOPEN_WAY_OUT)
      : lock("launch", "Locked because the tournament is live.", CORRECTION_WAY_OUT);
  }
  // The tee sheet was never under the blanket lock; only a completed tournament shuts it (`teeSheetChangeAllowed`, PR 7c).
  if (finished) out.teeSheet = lock("completed", "Locked because the tournament is completed.", REOPEN_WAY_OUT);
  /**
   * MONEY (PR L; Ajay, 19 Nov 2026): nothing about money locks at launch (stakes are taken on the day). At
   * COMPLETION what was OFFERED locks — the prize table, one prize per player, the pots' and contests'
   * definitions, the money mode — and Reopen is the way out. The LEDGER never locks (who has paid, the
   * kitty, expenses, settling up, awarding a prize): it is settled after the result is final.
   * Which action is on which side: docs/claude/lock-scopes.md.
   */
  if (finished) out.money = lock("completed", "Locked because the tournament is completed.", REOPEN_WAY_OUT);
  // The confirmed draw — `movePlayerToGroup`'s second lock, asked after the first.
  if (!out.flights.locked && f.flightsConfirmed) {
    out.flights = lock("draw", "Locked because the draw is confirmed.", { says: "Reopen the draw on Flights", href: "/grouping" });
  }
  /**
   * A knockout in flights: the division IS the draw. It stays open after launch
   * and closes at the first result (`flightsOpenForChange`; knockouts doc; J07).
   */
  if (family === "flightedKnockout") {
    const results = knockoutHasResults(f.rounds);
    out.draw = finished
      ? lock("completed", "Locked because the tournament is completed.", REOPEN_WAY_OUT)
      : results
        ? lock("results", "Locked because this knockout has results.", { says: "Clear the results on the Bracket", href: "/bracket" })
        : open;
  }
  if (f.correction && out[f.correction.scope].locked) {
    const l = out[f.correction.scope];
    if (l.locked && l.correctable) out[f.correction.scope] = open;
  }
  return out;
}

/**
 * HAS THE KNOCKOUT A RESULT — the moment its draw is made. Until the first
 * result the bracket re-seeds from the field; at it the draw is written down
 * (`recordBracketWinner`). The flights lock of a flighted knockout and the
 * field rule's "the draw is made" (`field-change.ts`, J12) both ask this, so
 * they cannot disagree about when.
 */
export function knockoutHasResults(rounds: readonly Pick<RoundFacts, "type" | "hasResult">[]): boolean {
  return rounds.some((r) => isKnockoutRound(r.type) && r.hasResult);
}

/* ------------------------------------------- the scoped locks (PR 5a) */

/**
 * THE LOCKS, FROM THE SETUP SIDE OF THE FACTS ALONE (PR 5a). A lock asks the
 * status, a confirmed draw, the family and whether a
 * knockout round has a result — never the club's day, a knockout's draws, a
 * cup's verdict or the review queue — so an action that only needs to know
 * whether it may write does not pay for those. The same `locksOf` the whole
 * status reads, so the banner and the refusal cannot disagree.
 */
export function locksFor(f: LockFacts): Record<LockScope, Lock> {
  return locksOf(f, tournamentFamily(f));
}

/**
 * ADDING A ROUND IS REFUSED ONLY ON A COMPLETED TOURNAMENT (TD ruling on 5a,
 * Q2): a live league adds next week's round as it goes, and a championship adds
 * a play-off when the field finishes level — a new round has no draw and no
 * scores to invalidate (section 3, "Add a round"). `addStage` and
 * `applySetupProposal` ask THIS, the one rule, and nothing else: until PR 5b
 * one refused while live and the other refused nothing, not even completed.
 * Read off the rounds lock, so it is refused exactly where the rounds are locked
 * by completion: since PR 9b no retired flag holds a completed tournament open,
 * and Reopen is the way out (Rule 20.2e).
 */
export function addRoundLockOf(locks: Record<LockScope, Lock>): ScopeLock | null {
  return completionLockOf(locks, "rounds");
}

/**
 * A SCOPE'S LOCK READ AS COMPLETION-ONLY (B115): the lock when the tournament is
 * COMPLETED, and nothing for launch, the draw or results. For work that is the
 * running of the event — adding next week's round, drawing a league week — which a
 * live tournament does all season and only a finished one must refuse (Reopen is
 * the way out). ONE reader: the action asks it (`refuseIfCompleted`,
 * `refuseIfAddingARoundIsLocked`) and the screen draws it, so a banner and a
 * refusal are one answer and no call site spells `by === "completed"` itself.
 */
export function completionLockOf(locks: Record<LockScope, Lock>, scope: LockScope): ScopeLock | null {
  const l = scopeLockOf(locks, scope);
  return l && l.by === "completed" ? l : null;
}

/**
 * A ROUND WITH SCORES IS NEVER REDRAWN — whatever the draw's lock says (panel
 * review of 5b, must-fix 2; the TD: "never over recorded scores"). Drawing a
 * round is running the event, so `generateNextRound` asks no lock; but
 * `generateCutRound` DELETES the target round's cards or matches first, and the
 * draw's lock was the wrong guard: in a flighted knockout the draw stays OPEN
 * while live until the first knockout result (`locksOf`), so a re-press on a
 * scored qualifying round would have wiped its cards with no refusal, and the
 * refusal elsewhere offered a correction — a way to wipe scores. This is asked
 * of the round's cards alone, before any lock, and its way out is the one that
 * leaves a record: clear the scores on Score entry.
 *
 * `cards` counts every result, a conceded match among them (`enteredCardCount`). `conceded` only changes the words: a
 * round holding nothing but concessions has no scores to look for.
 */
export function redrawRefusal(round: string, cards: number, conceded = 0): string | null {
  if (cards <= 0) return null;
  const where = round || "That round";
  if (conceded < cards) return `${where} has scores — clear them on Score entry first.`;
  return `${where} has ${conceded === 1 ? "a conceded match — clear it" : `${conceded} conceded matches — clear them`} on Score entry first.`;
}

/** One locked scope as a banner draws it and a refusal returns it — plain values a client can be handed. */
export interface ScopeLock {
  scope: LockScope;
  by: LockBy;
  /** "Locked because the tournament is live." */
  because: string;
  wayOut: WayOut;
  correctable: boolean;
}

/** The scope's lock, or null when it is open. */
export function scopeLockOf(locks: Record<LockScope, Lock>, scope: LockScope): ScopeLock | null {
  const l = locks[scope];
  return l.locked ? { scope, by: l.by, because: l.because, wayOut: l.wayOut, correctable: l.correctable } : null;
}

/** Who is pressing: the Organizer, or anybody else on the staff. */
export type LockReader = "organizer" | "staff";

/** The locks whose way out only the Organizer can take: a correction, and Reopen. */
const ORGANIZERS_WAY_OUT: readonly LockBy[] = ["launch", "completed"];

/** Does this lock's way out need the Organizer? Said on the banner, and in a refusal to anyone else. */
export function wayOutIsOrganizers(lock: Pick<ScopeLock, "by">): boolean {
  return ORGANIZERS_WAY_OUT.includes(lock.by);
}

/**
 * THE REFUSAL OF A LOCKED SCOPE, IN WORDS (J10): the reason, then the way out
 * with what the press was for — "Locked because the tournament is live. Make a
 * committee correction to change teams." Every way out is a verb phrase
 * ("Reopen the draw on Flights"), so `to <what>` finishes each of them.
 *
 * IT KNOWS WHO IS READING (panel on 5a, words): a way out only the Organizer
 * can take is not offered to an assistant as if they could — "Ask the Organizer
 * to make a committee correction to change teams." A way out anybody on the
 * staff can take (Reopen the draw, Clear the results) reads the same for both.
 */
export function lockRefusalWords(lock: Pick<ScopeLock, "by" | "because" | "wayOut">, what: string, who: LockReader): string {
  const says = lock.wayOut.says;
  const wayOut = who === "staff" && wayOutIsOrganizers(lock) ? `Ask the Organizer to ${says.charAt(0).toLowerCase()}${says.slice(1)}` : says;
  return `${lock.because} ${wayOut} to ${what}.`;
}

/* ------------------------------------- the committee correction (PR 5b) */

/**
 * THE COMMITTEE CORRECTION (TD Q2, panel 8.1). The Committee may correct its own
 * errors (Rule 20.2d), and the Terms of the Competition are not changed once
 * play has started except in exceptional circumstances (Committee Procedures,
 * Section 5A). So the one override that survives the blanket Unlock is
 * exceptional, named, narrow and recorded: the Organizer opens ONE scope, gives
 * a reason that goes in Recent changes, and it closes at Done or at the end of
 * the club's day — never overnight, as `configUnlocked` did.
 */
export const CORRECTION_REASON = { min: 10, max: 200 } as const;

/** A correction as the facts carry it: the scope, who opened it, why, and the instant it lapses (ISO). */
export type CorrectionFacts = NonNullable<TournamentFacts["correction"]>;

/**
 * THE OPEN CORRECTION, FROM THE ROW — null when none is open, when its scope is
 * not one the machine knows, or when it has lapsed. `now` is an instant and
 * `correctionUntil` is an instant (the club's midnight, `endOfClubDay`), so the
 * comparison is one the server's clock may make.
 */
export function openCorrectionOf(
  row: { correctionScope: string | null; correctionReason: string | null; correctionBy: string | null; correctionUntil: Date | null },
  now: Date,
): CorrectionFacts | null {
  const scope = row.correctionScope;
  if (!scope || !(LOCK_SCOPES as readonly string[]).includes(scope)) return null;
  if (!row.correctionUntil || row.correctionUntil.getTime() <= now.getTime()) return null;
  return { scope: scope as LockScope, by: row.correctionBy ?? "", reason: row.correctionReason ?? "", until: row.correctionUntil.toISOString() };
}

/** Why a reason is refused, or null when it will do. */
export function correctionReasonRefusal(reason: string): string | null {
  const clean = reason.trim();
  if (clean.length < CORRECTION_REASON.min) return `Say why in at least ${CORRECTION_REASON.min} characters — it goes in Recent changes.`;
  if (clean.length > CORRECTION_REASON.max) return `Keep the reason to ${CORRECTION_REASON.max} characters.`;
  return null;
}

/**
 * Why a correction cannot be opened on this scope, or null when it can: only a
 * lock by launch or by the draw is correctable; a lock by scores, by results or
 * by completion keeps its own way out (TD: "never over recorded scores";
 * "for a completed one, Reopen is the remedy").
 */
export function correctionRefusal(locks: Record<LockScope, Lock>, scope: LockScope): string | null {
  const l = locks[scope];
  if (!l.locked) return "That part of setup is not locked, so there is nothing to correct.";
  if (!l.correctable) return `${l.because} ${l.wayOut.says} instead — a committee correction cannot open it.`;
  return null;
}

/** The scope, as the banner and the correction dialog name it. */
export const SCOPE_WORDS: Record<LockScope, string> = {
  details: "Details",
  rounds: "Rounds",
  field: "The field",
  flights: "Flights",
  draw: "The draw",
  sides: "Sides",
  cup: "Cup teams",
  money: "Prizes and games offered",
  teeSheet: "The tee sheet",
};

/** The banner's line while a correction is open: "Open for a correction by A. Organizer: ‘Wrong flight for one player’". */
export function correctionWords(c: Pick<CorrectionFacts, "by" | "reason">): string {
  return `Open for a correction by ${c.by}: ‘${c.reason}’`;
}

/**
 * THE RECORD'S LINES (panel review of 5b, must-fix 3). The opening line says
 * WHEN THE CORRECTION ENDS — midnight at the club, named by the club's own day
 * — because a correction that lapses with the day writes no closing line, and
 * a reader of Recent changes a week later must still see how long it stood.
 * The day is the club's day of the last instant the correction stands
 * (`until` is `endOfClubDay`, an instant): never the server's day of that
 * instant, which for a club in Florida is already tomorrow.
 */
export function correctionOpenedLine(c: Pick<CorrectionFacts, "scope" | "by" | "reason" | "until">, timeZone: string, locale: string): string {
  // The club's own notation (S5, H18 F7): "7 Nov 2026" at a British club, "Nov 7, 2026" at an American one. `locale` is required.
  const ends = formatDayAt(new Date(new Date(c.until).getTime() - 1), locale, timeZone || undefined);
  return `${c.by} opened ${SCOPE_WORDS[c.scope].toLowerCase()} for a correction: ${c.reason} — until midnight on ${ends}, club time`;
}
/**
 * Closed by hand — at Done, or because the Organizer opened another scope in its
 * place (one at a time). A correction that LAPSED writes no line: the opening
 * line already said when, and "closed" at a later Done would be a line about
 * nothing.
 */
export function correctionClosedLine(c: Pick<CorrectionFacts, "scope" | "by">, closedBy: string, how: "done" | "replaced" = "done"): string {
  const closed = `${closedBy} closed the correction ${c.by} opened on ${SCOPE_WORDS[c.scope].toLowerCase()}`;
  return how === "replaced" ? `${closed} to open another` : closed;
}

/**
 * Where a refusal to complete is put right. A dispute, a card awaiting
 * sign-off and nothing scored are settled on Score entry; a cut to make again
 * (`reopenedCutRefusal`) is made on the round's own card.
 */
const COMPLETE_WAY_OUT: WayOut = { says: "Open Score entry", href: SCORE_ENTRY };
const CUT_AGAIN_WAY_OUT: WayOut = { says: "Open Rounds & formats", href: "/stages" };

/*
 * THE REFUSALS THE ACTIONS RETURN (PR 4), in the app's voice: what is wrong,
 * then what to do. No button shows them — the button for a launched
 * tournament is never Launch — but the actions now return them to a second
 * tab, a double press or a caller that is not a screen.
 */
export const ALREADY_LAUNCHED = "This tournament has already been published to players, so there is nothing to publish.";
export const ALREADY_COMPLETED = "This tournament is already completed. To change a result, reopen it on the dashboard.";
export const NOT_LAUNCHED_TO_COMPLETE = "This tournament hasn’t been published to players yet, so there is nothing to complete. Publish it from the dashboard first.";
export const NOT_COMPLETED_TO_REOPEN = "This tournament isn’t completed, so there is nothing to reopen.";
/**
 * A CASUAL ROUND IS NEVER COMPLETED (Tournament Director, 16 Nov). It has no
 * Committee to sign its cards off and no result to release: it is kept, or it
 * ends when its time runs out (`playIsOver`). No screen offers Complete for
 * one, but `setEventStatus` is a public action, and completing one there
 * closed every round and left no Reopen. Asked first, so a casual round
 * already completed is told this rather than "reopen it on the dashboard".
 */
export const CASUAL_IS_NEVER_COMPLETED = "A casual round is not completed: keep it, or it ends when its time is up.";
/** The launch dialog's warning for a tournament whose last day has gone by unlaunched — and the Tournaments list's word (PR 6). */
export const DATES_PASSED_UNLAUNCHED = "Its dates have passed and it was never published to players.";

/**
 * A ROUND WHOSE DAY HAS GONE BY UNLAUNCHED (the TD's list 3, #1339; PE ruling F1). The rule beside
 * `DATES_PASSED_UNLAUNCHED`, one step finer: a playing round whose day is before the CLUB's day (`f.today`,
 * never the server's), not played and not closed, in a tournament not launched. Asked only while the
 * tournament's own dates have not all passed — then that one line says it, and this would say it twice. A
 * warning, never a refusal: launching is how its scores are taken, and Rounds & formats gives it a new day.
 */
function roundDayPassedWarning(f: TournamentFacts, launched: boolean): StatusWarning | null {
  if (launched || !/^\d{4}-\d{2}-\d{2}$/.test(f.today)) return null;
  const due = f.rounds.filter((r) => r.playing && !r.hasResult && !r.closed && /^\d{4}-\d{2}-\d{2}$/.test(r.playedOn) && r.playedOn < f.today);
  if (due.length === 0) return null;
  const label = (r: RoundFacts) => r.label || "A round";
  const one = due.length === 1;
  return {
    says: one
      ? `${label(due[0])} was due on ${formatDay(due[0].playedOn)}, which has passed. Publish to take its scores, or change its day.`
      : `${andList(due.map((r) => `${label(r)} (${formatDay(r.playedOn)})`))} were due on days that have passed. Publish to take their scores, or change their days.`,
    fix: `${one ? "Change its day" : "Change their days"} on ${screenName("/stages")}`,
    href: "/stages",
    screen: screenName("/stages"),
    afterLaunch: "open",
  };
}

/**
 * HOW MANY OF A ROUND'S MATCHES NOBODY HAS FINISHED, and how many it has: the one count, for closing a round (`roundCloseFactsFor`)
 * and for Make results final (`completingOf`). A round robin's only, a league week among them: a table waits for its matches. A cup
 * names its own sessions (`settleCup`), a knockout its own Final, and a match between friends has no table and no Committee.
 */
export function matchesNotFinished(r: Pick<RoundFacts, "type" | "matches" | "matchesOver">): { left: number; total: number } {
  return r.type === "Round Robin" ? { left: r.matches - r.matchesOver, total: r.matches } : { left: 0, total: 0 };
}

/**
 * What completing asks or refuses: the matches not finished, the nines it halves, the cards it closes over (`cardsSentences`), the
 * golf (`completingTheGolf`), and the games nobody won.
 *
 * THE CARDS (the January score release, 28 Dec 2026; the design's amendments A3, A13 and A14). Their facts come before the golf
 * sentence, which stays word for word. What the press does to their rounds (`tail`) is said only when the golf gave no sentence:
 * that sentence already says what completing does, and two acts under two names would be one too many. With no card to name both
 * are "", so every older question is today's string exactly. No sentence of theirs holds a question mark: the box's heading asks.
 */
function completingOf(f: TournamentFacts): ReturnType<typeof completingCheckFor> {
  const golf = completingTheGolf(f);
  if (golf && "refuse" in golf) return golf;
  // The games nobody won are asked about with it, as closing a round asks (`roundCloseCheck`): one answer, all it was shown.
  const unwon = stakesGoBack(f.unwonContests);
  // The matches first, as closing a round says them first (Golf Product Lead, 25 Dec 2026). Every round with a result, closed or open:
  // the matches of one with none are said by "Round 3 has no scores", or were asked about when it was closed.
  const out = f.rounds.filter((r) => r.hasResult).map((r) => ({ label: r.label || "A round", ...matchesNotFinished(r) })).filter((r) => r.left > 0);
  const matches = matchesLeftOut(out, f.leagueNassau);
  // Then the nines completing halves (22 Dec 2026, Q4). With a match out they are other matches' nines, and the last sentence is theirs.
  const halved = f.halvedNines.filter((r) => r.count > 0);
  const count = halved.reduce((n, r) => n + r.count, 0);
  const inNines = matches ? otherNinesUnfinished : ninesUnfinished;
  const nines = count > 0 ? inNines(count, roundsInWords(halved.map((r) => r.label)), "making the results final") : "";
  const gaveUp = matches && !nines ? "If one side gave it up, give the other side the holes left." : "";
  const cards = cardsSentences(f.openCards, "final");
  const golfAsk = golf && "ask" in golf ? golf.ask : "";
  // The rounds nobody played and the Final are said before the scores that cannot be worked out (golf ruling, 24 Dec 2026).
  const ask = [matches, gaveUp, nines, ninesLeftWithNobody(f.notGivenNines, f.leagueNassau), cards.facts, golfAsk, completingWithoutAnIndex(f.notWorkedOut), golfAsk ? "" : cards.tail, unwon && `${unwon} You can still name a winner afterwards.`].filter(Boolean).join(" ");
  return ask ? { ask } : null;
}

/**
 * THE MATCHES MAKING THE RESULTS FINAL LEAVES OUT OF THE TABLE, said, or "" where every one is finished (Golf Product Lead, 25 Dec 2026).
 * A match stopped short is the Committee's to decide and no Rule halves it; after this press nobody can, so it is asked and never
 * refused: a Committee may abandon a match. "of 6" where one round holds them all; more rounds than one are named instead.
 */
function matchesLeftOut(rounds: readonly { label: string; left: number; total: number }[], leagueNassau: boolean): string {
  if (rounds.length === 0) return "";
  const left = rounds.reduce((n, r) => n + r.left, 0);
  const total = rounds[0].total;
  const one = left === 1;
  const it = one ? "it" : "them";
  const many = rounds.length > 1 ? `${left} matches` : `${left} of ${total} ${total === 1 ? "match" : "matches"}`;
  return (
    `${many} in ${roundsInWords(rounds.map((r) => r.label))} ${one ? "is" : "are"} not finished. ` +
    `Making the results final leaves ${it} out of the table, and neither side scores a point for ${it}${leagueNassau ? ", not even for a nine already won" : ""}. ` +
    `To count ${it}, finish ${it} on Score entry before you make the results final.`
  );
}

/**
 * THE NASSAU NINES OF A FINAL RESULT THAT NOBODY GAVE, said by Make results final, or "" (the Golf Pro's words, 25 Dec 2026). Asked and never
 * refused: the players may be gone. It says how to count them, and what to enter for a nine not finished. Points are spoken of only where
 * the league's are a Nassau; a staked game alone has none. It never names the game, a group or a stake.
 */
function ninesLeftWithNobody(rounds: readonly { label: string; matches: number; nines: number }[], leagueNassau: boolean): string {
  if (rounds.length === 0) return "";
  const matches = rounds.reduce((n, r) => n + r.matches, 0);
  const oneNine = matches === 1 && rounds[0].nines === 1;
  const where = roundsInWords(rounds.map((r) => r.label));
  const came = matches === 1 ? `1 match in ${where} came in as a final result with ${oneNine ? "a Nassau nine" : "its Nassau nines"}` : `${matches} matches in ${where} came in as final results with Nassau nines`;
  const scores = leagueNassau ? (oneNine ? "scores no point and " : "score no point and ") : "";
  return (
    `${came} not given. Making the results final leaves ${oneNine ? "that nine" : "those nines"} with nobody: ${oneNine ? "it" : "they"} ${scores}${oneNine ? "pays" : "pay"} nobody in a Nassau. ` +
    (leagueNassau ? "The side that won a match won at least one of its nines, so its points may be short. " : "") +
    `To count ${oneNine ? "it" : "them"}, press Keep playing and add the nines on Score entry. Enter a nine the players did not finish as Halved.`
  );
}

/**
 * THE NINE A CLOSE HALVES, said (Golf Product Lead, Q2 of 18 Dec 2026; words final 22 Dec, Q4): by closing a round (`act`
 * "closing Round 1", no `where`) and by Make results final ("making the results final", `where` the rounds). It never names
 * the game, a group, a player or a stake: a group's game is private. "Gave it up" is a concession, which hands the other
 * side the holes left (Rule 3.2b(1)).
 */
/** "Round 2"; "Rounds 1 and 2" where every label is one word and a number ("Weeks 3 and 4"); otherwise the labels listed. */
function roundsInWords(labels: readonly string[]): string {
  const parts = labels.map((l) => /^(\S+) (\d+)$/.exec(l));
  const kind = parts[0]?.[1];
  if (labels.length < 2 || !kind || parts.some((p) => !p || p[1] !== kind)) return andList(labels);
  return `${kind}s ${andList(parts.map((p) => p?.[2] ?? ""))}`;
}

function ninesUnfinished(count: number, where: string, act: string): string {
  const one = count === 1;
  const who = where ? `${one ? "1 match" : `${count} matches`} in ${where} ${one ? "has" : "have"}` : one ? "1 match has" : `${count} matches have`;
  return `${who} a nine unfinished: ${act} halves ${one ? "it" : "each one"}, so nobody wins ${one ? "that nine" : "those nines"} in a Nassau. If one side gave it up, give the other side the holes left first.`;
}

/**
 * A nine a close halves, beside matches nobody has finished (the Golf Pro, 25 Dec 2026). The two counts never hold one match: a nine is halved only
 * where the match itself was won, and in a match not finished the close halves nothing. So these are "other" matches. `where` as above.
 */
function otherNinesUnfinished(count: number, where: string, act: string): string {
  const one = count === 1;
  const at = where ? ` in ${where}` : "";
  return `${one ? `1 other match${at} was` : `${count} other matches${at} were`} won with a nine unfinished: ${act} halves ${one ? "that nine" : "each of those nines"}, so nobody wins ${one ? "it" : "them"} in a Nassau. If one side gave it up, give the other side the holes left first.`;
}

/** "Nobody is named as the winner of …, so every stake in it goes back." or "": said by closing a round and by completing. */
function stakesGoBack(unwon: readonly string[]): string {
  return unwon.length > 0 ? `Nobody is named as the winner of ${andList(unwon)}, so every stake in ${unwon.length === 1 ? "it" : "them"} goes back.` : "";
}

/**
 * WHAT COMPLETING ASKS OR REFUSES FIRST. The rounds nobody played (`completingCheckFor`), except that a cup's sessions
 * are told by the cup (`settleCup`): it names them, and says which team the points played give the cup to. Nothing scored
 * anywhere is refused as for any tournament. A cup with no point played is refused too, unless another round was played:
 * that round has a result to make final.
 */
function completingTheGolf(f: TournamentFacts): ReturnType<typeof completingCheckFor> {
  const stages = f.rounds.map((r) => ({ id: r.id, type: r.type, position: r.position, closedAt: r.closed ? "closed" : null }));
  const results = new Set(f.rounds.filter((r) => r.hasResult).map((r) => r.id));
  const all = completingCheckFor(stages, results, f.knockout);
  const cup = f.cupSettles;
  if (!cup || (all && "refuse" in all)) return all;
  const sessions = f.rounds.filter((r) => r.type === "Team Session");
  if (cup.refuse) {
    const otherPlayed = f.rounds.some((r) => r.playing && r.hasResult && r.type !== "Team Session");
    return otherPlayed ? all : { refuse: cup.refuse };
  }
  // The other rounds' question, with the sessions' own left to the cup.
  const others = completingCheckFor(stages, new Set([...results, ...sessions.map((r) => r.id)]), f.knockout);
  const ask = [others && "ask" in others ? others.ask : null, cup.ask].filter(Boolean).join(" ");
  return ask ? { ask } : null;
}

export function tournamentStatus(f: TournamentFacts): TournamentStatus {
  const family = tournamentFamily(f);
  const launched = isLaunched(f.status);
  const finished = isFinished(f.status);
  const anyResult = f.rounds.some((r) => r.hasResult);
  const underWayUnlaunched = !launched && anyResult;
  const over = launched && !finished && playIsOver(f, family);
  const step: Step = finished ? "completed" : over ? "play-over" : launched ? "live" : "setting-up";

  /* setup */
  // A casual round has no setup at all: it is created live, in one step (match-setup.ts).
  const flow = family === "casual" ? null : setupFlow(setupFactsOf(f), (h) => screenName(h));
  const holds = launched ? [] : familyHolds(f, family);
  const todayLaunch = flow?.launch ?? null;
  // The tees owed, where they ARE what the gate refuses on: its earlier refusals come first, with their own ways out.
  const teesRefused = !launched && f.teesOwed && todayLaunch?.refusal === teesRefusal(f.teesOwed) ? f.teesOwed : null;
  // The course owed, likewise only where it IS the gate's refusal; after publishing nothing holds for it (the round's line says it).
  const courseRefused = !launched && f.courseOwed && todayLaunch?.refusal === courseRefusal(f.courseOwed) ? f.courseOwed : null;
  const steps = judgedSteps(f, family, flow, holds, teesRefused, courseRefused);
  const current = launched ? null : (steps.find((s) => s.holds) ?? null);
  // Today's gate first, in today's words; then the panel's new holds, the one on the current step first.
  const refusalLaunch = launched
    ? ALREADY_LAUNCHED
    : (todayLaunch?.refusal ?? holds.find((h) => h.href === current?.href)?.refusal ?? holds[0]?.refusal ?? null);

  /* refusals */
  const completing = step === "live" || step === "play-over" ? completingOf(f) : null;
  const cutAgain = reopenedCutRefusal(f.rounds);
  const refusalComplete =
    family === "casual"
      ? CASUAL_IS_NEVER_COMPLETED
      : finished
        ? ALREADY_COMPLETED
        : !launched
          ? NOT_LAUNCHED_TO_COMPLETE
          : (finishRefusal({ pendingConfirmations: f.review.pendingConfirmations, disputed: f.review.disputed }) ??
            (completing && "refuse" in completing ? completing.refuse : cutAgain));
  const refusals = {
    launch: refusalLaunch,
    play: playRefusalOf(f),
    complete: refusalComplete,
    reopen: finished ? null : NOT_COMPLETED_TO_REOPEN,
  };

  /* the one next action */
  let nextAction: NextAction | null = null;
  if (family !== "casual") {
    if (step === "completed") {
      nextAction = { kind: "reopen", label: "Reopen tournament", href: DASHBOARD, roundId: null, enabled: true, disabledBecause: null, wayOut: null, asks: null };
    } else if (step === "setting-up") {
      const enabled = refusals.launch === null;
      nextAction = {
        kind: "launch",
        // A control is not renamed by the state it is pressed in (PM/UX ruling, PR 3): the button is
        // "Publish to players" whether or not results are in. "It's being played" is said by the
        // chip ("Setting up · results in") and the card's notice (`underWay`), never by the button.
        label: LAUNCH_WORDS.act,
        href: DASHBOARD,
        roundId: null,
        enabled,
        disabledBecause: enabled ? null : refusals.launch,
        wayOut: enabled
          ? null
          : courseRefused
            ? courseWayOut(courseRefused)
            : teesRefused
              ? teesWayOut(teesRefused)
              : current
                ? { says: `Open ${current.label}`, href: current.href }
                : { says: "Open the dashboard", href: DASHBOARD },
        asks: null,
      };
    } else {
      const owedDraw =
        step === "live"
          ? f.rounds.find((_, i) => owesDraw(f, i, true))
          : undefined;
      const week = step === "live" && family === "league" ? nextUnplayedWeek(f) : null;
      if (owedDraw) {
        nextAction = {
          kind: "draw",
          label: `Generate ${owedDraw.label || "the next round's"} pairings`,
          href: "/stages",
          roundId: owedDraw.id,
          enabled: true,
          disabledBecause: null,
          wayOut: null,
          asks: null,
        };
      } else if (week && !week.scheduled) {
        nextAction = { kind: "schedule", label: setRoundDayAction(week.label || "the next week"), href: "/stages", roundId: week.id, enabled: true, disabledBecause: null, wayOut: null, asks: null };
      } else {
        const enabled = refusals.complete === null;
        nextAction = {
          kind: "complete",
          label: "Make results final",
          href: DASHBOARD,
          roundId: null,
          enabled,
          disabledBecause: enabled ? null : refusals.complete,
          wayOut: enabled ? null : refusals.complete === cutAgain ? CUT_AGAIN_WAY_OUT : COMPLETE_WAY_OUT,
          asks: completing && "ask" in completing ? completing.ask : null,
        };
      }
    }
  }

  /* warnings: what is open and does not hold */
  const warnings: StatusWarning[] = [];
  if (!launched && todayLaunch) {
    // Lane N: a player with no handicap index in a round scored net. A wrong result outranks everything
    // else open, so it is the FIRST row, and it is about a player, not the rounds: no hold on Rounds &
    // formats, no missing step and no league rewording below may drop it (`needsStrokesWarning`).
    const strokes = needsStrokesWarning(f.needsStrokes, screenName("/stages"));
    if (strokes) warnings.push(strokes);
    for (const w of todayLaunch.warnings) {
      // A hold is a refusal, not a warning; and a step not shown warns about nothing.
      if (steps.some((s) => s.holds && s.href === w.href)) continue;
      if (w.href !== "/foursomes" && !steps.some((s) => s.href === w.href)) continue;
      if (family === "league" && w.href === "/stages") {
        // J08: the later weeks, by name — never "some rounds", and never a hold.
        const later = laterUndatedWeeks(f);
        if (later.length === 0) continue;
        warnings.push({
          says: `${andList(later.map((r) => r.label || "A week"))} ${later.length === 1 ? "has" : "have"} no day or deadline yet. Only the next week needs one now; give the others theirs as the season goes.`,
          fix: w.fix,
          href: w.href,
          screen: w.screen,
          afterLaunch: w.afterLaunch,
        });
        continue;
      }
      warnings.push({ says: w.says, fix: w.fix, href: w.href, screen: w.screen, afterLaunch: w.afterLaunch });
    }
    if ((family === "stroke" || family === "stableford") && f.groups > 0 && f.unplacedInFlights > 0) {
      warnings.push({
        says: `${playersAre(f.unplacedInFlights)} in the field but in no flight.`,
        fix: `Put them in one on ${screenName("/grouping")}`,
        href: "/grouping",
        screen: screenName("/grouping"),
        afterLaunch: "unlock",
      });
    }
  }
  const last = f.endOn || f.startOn;
  if (!launched && /^\d{4}-\d{2}-\d{2}$/.test(last) && last < f.today) {
    warnings.push({
      says: DATES_PASSED_UNLAUNCHED,
      fix: `Publish it or change its dates on ${screenName("/event")}`,
      href: "/event",
      screen: screenName("/event"),
      afterLaunch: "open",
    });
  } else {
    const due = roundDayPassedWarning(f, launched);
    if (due) warnings.push(due);
  }

  // Once play is over its rounds need nothing: a round never played will not be (completing closes
  // it as not played), so it is not asked for a date or tee times it can no longer use.
  const needsByRound =
    step === "play-over" || finished
      ? new Map<string, { needs: RoundNeed[]; asked: RoundNeedKey[] }>()
      : roundNeedsOf(f, family, launched);

  const play = playDayOf({
    rounds: f.rounds.filter((r) => r.playing).map((r) => ({ ...r, knockout: isKnockoutRound(r.type) })),
    startOn: f.startOn,
    endOn: f.endOn,
    league: family === "league",
    suspended: f.playSuspended,
    today: f.today,
  });

  const chip =
    step === "setting-up"
      ? `Setting up${underWayUnlaunched ? " · results in" : ""}`
      : step === "live"
        ? `Live${f.playSuspended ? " · Suspended" : ""}`
        : step === "play-over"
          ? "Play over"
          : "Completed";

  return {
    family,
    step,
    chip,
    chipDetail: step === "play-over" ? playOverWords(f, family) : step === "live" && family !== "casual" ? play.stillOpen : "",
    // A casual round has no event answer: it is live until it is kept or its time runs out, and keeps its own chip.
    play: family === "casual" ? "live" : play.phase,
    underWayUnlaunched,
    journey: finished ? "results" : launched || anyResult ? "play" : current === null ? "launch" : "setup",
    setup: { steps, done: steps.filter((s) => s.done).length, of: steps.length, current },
    rounds: f.rounds
      .filter((r) => r.playing)
      .map((r) => ({
        id: r.id,
        label: r.label,
        state: r.closed ? "closed" : r.hasResult ? "under-way" : "not-started",
        today: family === "casual" && !r.closed ? "live" : (play.rounds.get(r.id) ?? "upcoming"),
        needs: needsByRound.get(r.id)?.needs ?? [],
        asked: needsByRound.get(r.id)?.asked ?? [],
        kind: playedAsMatches(r) ? "match" : "stroke",
        hasTick: closingTickShown(r),
      })),
    nextAction,
    locks: locksOf(f, family),
    refusals,
    asks: { complete: refusals.complete === null && completing && "ask" in completing ? completing.ask : null },
    warnings,
  };
}

/* ------------------------------------------- what the actions ask (PR 4) */

/**
 * MAY A SCORE BE ENTERED — the machine's play refusal, for the eight doors into
 * scoring (PR 4). `playRefusal` holds the rule (no play before launch, unless
 * play has already begun); what it is told is THE ONE DEFINITION of "has
 * anybody played": a round's `hasResult`. `playRefusalFor` counted its own four
 * tables instead, and differed from it on a forfeit, a match card and a
 * winner recorded with no knockout round (D2). Retired in PR 4.
 *
 * Only `status` and the rounds are asked, so a caller on a hot path may hand
 * it a launched tournament with no rounds read: once launched, play is never
 * refused, whatever the rounds hold.
 */
export function playRefusalOf(f: Pick<TournamentFacts, "status" | "rounds">): string | null {
  return playRefusal({ status: f.status, anyResult: f.rounds.some((r) => r.hasResult) });
}

/** What a request to move a tournament's status is, asked of the machine (`setEventStatus`, PR 4). */
export type StatusRequest =
  | { kind: "launch" }
  | { kind: "complete"; asks: string | null }
  | { kind: "reopen" }
  | { kind: "refuse"; error: string };

/**
 * A STATUS IS MOVED, NOT SET — and the machine says whether this move may be
 * made. `statusMove` keeps the vocabulary (an unknown word is refused, a
 * launched tournament never goes back to setting up, there is one Setting up
 * step); everything past that is the machine's refusal for the move asked:
 * going live is Launch (`refusals.launch`), completing is Complete
 * (`refusals.complete`, and its question), and "live" on a launched tournament
 * is Reopen (`refusals.reopen`).
 *
 * So a draft can no longer be completed by this door, nor a completed
 * tournament completed twice: the dashboard never offered either, and the
 * action is a public endpoint.
 */
export function statusRequestOf(st: TournamentStatus, from: string, to: string): StatusRequest {
  const move = statusMove(from, to);
  if (move.kind === "refuse") return move;
  if (move.kind === "launch") return st.refusals.launch ? { kind: "refuse", error: st.refusals.launch } : { kind: "launch" };
  if (to === "completed") {
    return st.refusals.complete ? { kind: "refuse", error: st.refusals.complete } : { kind: "complete", asks: st.asks.complete };
  }
  return st.refusals.reopen ? { kind: "refuse", error: st.refusals.reopen } : { kind: "reopen" };
}

/** One round, as closing it is judged (`roundCloseCheck`). */
export interface RoundCloseFacts {
  /** "Round 2", or the round's own description. */
  label: string;
  /**
   * The field's players whose card in this round has scores on it and is not
   * yet final (`cardIsFinal`): not signed by the player, or — where the
   * committee accepts cards — not yet accepted. By name, A to Z as shown
   * (`cardsAtTheClose`), less anybody in `short`: a player is named once.
   */
  unsigned: readonly string[];
  /**
   * The field's players whose card in this round has a hole in and not every hole the round owes, whatever its status
   * (`cardsAtTheClose`, the one rule): in stroke play that is no score (Rule 3.3c), so closed, they have no place in it.
   * By name, A to Z. Empty where this close makes the first cut, whose own sentence names them. REQUIRED: a close that
   * forgot it would take a player's place away unsaid.
   */
  short: readonly string[];
  /**
   * The committee accepts cards (`!allowsAutoConfirm`): a card waits on its
   * APPROVAL. Otherwise players sign, and it waits on a SIGNATURE. Said in
   * those words, as `cutBlockedSentence` says them.
   */
  staffApproves: boolean;
  /** Cards and match results in this round somebody has said are wrong. */
  disputed: number;
  /**
   * Whether the round has a RESULT of any kind — `roundsWithResultsFrom`, the one rule (a hole on any card or match, a
   * match card, a forfeit), never a second copy. REQUIRED: a reader that forgot it would close an unplayed round silently.
   */
  played: boolean;
  /**
   * Matches whose unfinished nine closing the round will halve, where league Nassau points or a staked Nassau ride on them
   * (`ninesTheCloseHalves`, the one rule). REQUIRED: a close that did not say it would settle matches nobody was told about.
   */
  halvedNines: number;
  /**
   * A round robin's matches nobody has finished, and how many it has (`matchesNotFinished`); `left` is 0 for any other round.
   * REQUIRED: closing settles what the league waits for, so a close that did not say it would leave a match behind unsaid.
   */
  unfinishedMatches: { left: number; total: number };
  /**
   * The round's contests with money in them and nobody named as the winner, by name. Closing the round decides them:
   * nobody won, and every stake goes back (`contestState`). REQUIRED, so closing never settles money unsaid.
   */
  unwonContests: readonly string[];
  /**
   * The players who owe this round a card and have none (Golf's ruling 7, 1 Jan 2027), A to Z, and what closing over them costs each: the
   * cut it makes, a place, or ("") nothing but the round's own points. Empty while Score entry's new room is not shown.
   * In a round played in sides the names are the sides' (Golf, 1 Jan 2027: a side is named as a player is, once), and `sides` holds
   * those whose card is begun and not whole, and whether the round is on points.
   */
  noCard: { names: readonly string[]; costs: "place" | "cut" | ""; sides?: { short: ReadonlyArray<{ name: string; holes: number }>; points: boolean } };
}

/** "Ann Lee’s", "Ann Lee’s and Bo Park’s", "Ann Lee’s, Bo Park’s and Cy Ode’s". */
function possessives(names: readonly string[]): string {
  return andList(names.map((n) => `${n}’s`));
}

/** One round's cards, as a close names them: who is short and who is unsigned (`cardsAtTheClose`), and whose word finishes a card. */
export interface CardsOfARound {
  /** "Round 1", as the round is called everywhere. */
  label: string;
  short: readonly string[];
  unsigned: readonly string[];
  /** The committee accepts cards: "approved". Otherwise players sign: "signed". */
  staffApproves: boolean;
}

/**
 * THE SENTENCES ABOUT THE CARDS A CLOSE CLOSES OVER, every one of them and nowhere else (the January score release; the
 * UX Writer's signed words of 28 Dec 2026, section 1; Golf rulings of 28 Dec 2026, sheet h no. 2 to 5 and sheet i part A).
 *
 * `facts`: round by round in playing order, a sentence for its short cards and then one for its unsigned cards, each
 * carrying its own cost. One, two or three are named (the names arrive A to Z); four or more are counted. A person is
 * named once: the cost says "that player", never the name again. `tail`: what the press does or leaves possible.
 * Both are "" when every list is empty, so a question with no card to name reads exactly as it did.
 *
 *   "close"   One round (C1 to C9): the round is named in the short card's cost and in the after-sentence, for she
 *             pressed Close on that round. `tail` is what may still be done with an unsigned card once the round is
 *             closed (C10 to C13), and it stays directly behind its card sentence so that its "it" is the card;
 *             `roundCloseCheck` adds its own question, last (C14; the design's amendment A15).
 *   "final"   Every open round, each sentence naming its own round (F1 to F9). `tail` names the rounds the press
 *             closes (F10, F11) and is a statement: the box's heading asks (amendment A14), so no string from Make
 *             results final holds a question mark.
 */
export function cardsSentences(rounds: readonly CardsOfARound[], act: "close" | "final"): { facts: string; tail: string } {
  const close = act === "close";
  const facts = rounds
    .flatMap((r) => {
      const said: string[] = [];
      const s = r.short.length;
      if (s > 0) {
        const whose = s <= 3 ? `${possessives(r.short)} ${s === 1 ? "card" : "cards"}` : `${s} cards`;
        const lost = `so ${s === 1 ? "that player" : "those players"} will have no place in ${close ? r.label : "it"}.`;
        said.push(`${whose}${close ? "" : ` for ${r.label}`} ${s === 1 ? "has a hole" : "have holes"} with no score, ${lost}`);
      }
      const u = r.unsigned.length;
      if (u > 0) {
        const one = u === 1;
        const whose = u <= 3 ? `${possessives(r.unsigned)} ${one ? "card" : "cards"}` : `${u} cards`;
        const done = r.staffApproves ? "approved" : "signed";
        said.push(`${whose}${close ? "" : ` for ${r.label}`} ${one ? "isn’t" : "aren’t"} ${done} yet and will count as ${one ? "it stands" : "they stand"}.`);
      }
      return said;
    })
    .join(" ");
  if (!facts) return { facts: "", tail: "" };
  if (close) {
    // One round is closed by one press, so the after-sentences are said round by round and there is only ever one.
    const tail = rounds
      .filter((r) => r.unsigned.length > 0)
      .map((r) => {
        const it = r.unsigned.length === 1;
        return r.staffApproves ? `You can still approve ${it ? "it" : "them"} after ${r.label} is closed.` : `${it ? "It" : "They"} can still be signed after ${r.label} is closed.`;
      })
      .join(" ");
    return { facts, tail };
  }
  const closed = rounds.filter((r) => r.short.length + r.unsigned.length > 0).map((r) => r.label);
  return { facts, tail: `Making the results final closes ${roundsInWords(closed)}.` };
}

/**
 * CLOSING A ROUND WITH CARDS OUTSTANDING (panel 8.1, TD Q4; PR 4).
 *
 *   disputed   REFUSED until the committee rules on it. A doubt about a score
 *              is the Committee's to decide (Rule 20.1c(4), Rule 20.2b);
 *              closing over it fixes a contested score into the round and
 *              turns on Play over with a result that is not final.
 *   unsigned   ASKED, naming who. A card not certified is the player's breach
 *              of Rule 3.3b(2), whose penalty — disqualification — is the
 *              COMMITTEE's to decide, not the app's: so the app asks rather
 *              than refuses, and the committee may close and chase the card.
 *   no card    ASKED, naming who, before the two below (Golf, 1 Jan 2027). No card returned is no score for the round
 *              (Rule 3.3b), and closing over it is the Committee's right.
 *   short      ASKED, naming who, before the unsigned (28 Dec 2026, ruling 2 of sheet h). A stroke card with a
 *              hole never holed out is no score once the round is closed (Rule 3.3c), approved or not, so the
 *              close says what it costs. Named once: never again as unsigned (`cardsAtTheClose`). The
 *              sentences are `cardsSentences`'s.
 *   unwon      ASKED, naming the contests. One nobody won is ordinary (no ball on
 *              the green), and closing the round is the organizer saying so: no
 *              Rule says where those stakes go, so the question states the term
 *              the game was offered on (`contestLine`: every stake goes back). Asked
 *              together with either question above it, in one sentence each, so
 *              one answer confirms only what was shown.
 *
 * WHAT CLOSING DOES TO THAT CARD, said truly: nothing. The board does not
 * filter a card by its status, so an unapproved or unsigned card already
 * counts, and it can still be approved (`approveScorecard`) or signed
 * (`certifyPlayCard`) after the round is closed. The question says so in the
 * club's own terms — approved where the committee accepts cards, signed where
 * players do.
 *
 *   a nine     ASKED, saying how many (Golf Product Lead, 12 Dec 2026; widened
 *              18 Dec, Q2). Where league Nassau points or a staked Nassau ride
 *              on a match, closing the round halves a nine nobody finished
 *              (the back, or the front for a pair sent off the 10th): the
 *              Committee acting on an unfinished match. A side that gave it up
 *              has conceded it (Rule 3.2b(1)), so its holes are given to the
 *              other side first. The app records a forfeit for a cup or a
 *              singles match only, so the question does not send a league's
 *              secretary looking for one.
 *
 *   a match    ASKED, saying how many (the ruling of 18 Dec 2026): a round robin closed with a match out moves the league
 *              on, and the match keeps the holes it has. It is the committee's to decide, so it is told before the press.
 *              Asked with a nine, it says that the close halves nothing in this one, and the nine is another match's.
 *
 * Asked after the cut's own refusal (`strokeCutJudged`), which stays: a round
 * a cut is made from waits for every card to be final, because closing it IS
 * making the cut.
 */
export function roundCloseCheck(r: RoundCloseFacts): { refuse: string } | { ask: string } | null {
  const goesBack = stakesGoBack(r.unwonContests);
  if (r.disputed > 0) {
    const one = r.disputed === 1;
    return {
      refuse: `${r.disputed} result${one ? "" : "s"} in ${r.label} ${one ? "is" : "are"} disputed, so the round can’t be closed yet. Settle ${one ? "it" : "them"} on Score entry, then close the round.`,
    };
  }
  // NOTHING PLAYED: asked, not refused and not accepted silently (Golf Pro ruling, B113). Abandoning a round without
  // replaying it is the Committee's call (Rule 5.7; Committee Procedures, cancelling a round), so the app asks; a round
  // washed out and then closed is no round of the competition (`roundsOfTheCompetition`), so the places stand on the
  // rounds played, and it settles a knockout's qualifying. So the question says to keep it open and move its day when play was rained off. A conceded match is a result
  // (`roundsWithResultsFrom`: a forfeit counts), so it is never asked. Cannot meet the unsigned question below:
  // an unsigned card holds scores, and scores are a result.
  if (!r.played) {
    return { ask: `Nobody has played a hole in ${r.label} yet. Close it anyway? If play was rained off, keep it open and change its day on Rounds & formats instead.${goesBack ? ` ${goesBack}` : ""}` };
  }
  const { left, total } = r.unfinishedMatches;
  const act = `closing ${r.label}`;
  // Asked together, each says what the close does to its own matches, for they are never the same ones (`otherNinesUnfinished`).
  const both = left > 0 && r.halvedNines > 0;
  const notFinished = left === 1 ? "is not finished. It keeps the holes it has, and the committee decides it" : "are not finished. They keep the holes they have, and the committee decides them";
  const unfinished =
    left === 0 ? "" : `${left} of ${total} ${total === 1 ? "match" : "matches"} in ${r.label} ${notFinished}${both ? `: ${act} halves nothing in ${left === 1 ? "it" : "them"}` : ""}. `;
  // One question, whatever there is to ask: the matches first, then the nines the close halves (`ninesUnfinished`).
  const halved = r.halvedNines === 0 ? "" : `${both ? otherNinesUnfinished(r.halvedNines, "", act) : ninesUnfinished(r.halvedNines, "", act)} `;
  const nines = `${unfinished}${halved}`.trim();
  // The cards the close closes over, the short ones first: every sentence of them is `cardsSentences`'s.
  const cards = cardsSentences([r], "close");
  const { names, costs, sides } = r.noCard;
  const one = names.length === 1;
  const unit = sides ? "side" : "player";
  const lost = costs === "" ? "" : `, so ${one ? `that ${unit}` : `those ${unit}s`} will ${costs === "cut" ? "miss the cut" : "have no place in it"}`;
  const none = names.length === 0 ? "" : `${names.length <= 3 ? andList(names) : `${names.length} ${unit}s`} ${one ? "has" : "have"} no card for ${r.label}${lost}.`;
  // A side's card with holes missing: what the round makes of it, said of each up to three.
  const begun = sides?.short ?? [];
  const makes = (whose: string) => (sides?.points ? "each hole without a score counts 0 points" : `${whose} no total for ${r.label}`);
  const notWhole = begun.length <= 3 ? begun.map((s) => `${s.name} has ${holesInWords(s.holes)}, so ${makes("that side has")}.`) : [`${begun.length} sides have holes with no score, so ${makes("those sides have")}.`];
  const noCard = [none, ...notWhole].filter(Boolean).join(" ");
  if (!nines && !goesBack && !cards.facts && !noCard) return null;
  // ONE ORDER, card or no card (the signed words of 28 Dec 2026, "A15 point 6"): matches, nines, no card, the short cards, the
  // unsigned cards and directly behind them what may still be done with them, the contest nobody won, then the one
  // question, and last the contest's way out, said whenever a contest has no winner.
  return { ask: [nines, noCard, cards.facts, cards.tail, goesBack, `Close ${r.label} anyway?`, goesBack && "You can still name a winner afterwards."].filter(Boolean).join(" ") };
}

/* ---------------------------------------------- what the screens draw (PR 3) */

/**
 * THE CHIP'S TONE, per step — one table, so the context bar and the dashboard's
 * status card cannot colour the same step two ways. "Play over" takes the
 * accent: it is the one step that is waiting on the organizer.
 */
export const STEP_TAG: Record<Step, string> = {
  "setting-up": "tag-neutral",
  live: "tag-accent-2",
  "play-over": "tag-accent",
  completed: "tag-neutral",
};

/**
 * THE SETUP RAIL, AS THE MACHINE SEES IT (PR 3) — the rail, its footer, the
 * journey card and the checklist all draw this, so a step cannot be "still to
 * do" on one of them while Launch is allowed on another (D1, D4).
 *
 * The guide's current step is the machine's: the first step that HOLDS
 * launch. A step that is open and holds nothing — a medal's flights, the money
 * answer, a second round's day — is `optional`: shown unticked, in its own
 * words, and never where the guide points. So `complete` is exactly "nothing
 * holds launch", which is what the panel ruled (8.2): optional steps never
 * hold the guide open.
 */
export function flowFromStatus(st: TournamentStatus, launched: boolean): SetupFlow | null {
  if (st.family === "casual") return null;
  const current = st.setup.current;
  const steps: SetupStep[] = st.setup.steps.map((s) => ({
    key: s.key,
    href: s.href,
    label: s.label,
    question: s.question,
    missing: s.missing,
    done: s.done,
    optional: s.optional,
    state: s.done ? "done" : current && s.key === current.key ? "current" : "todo",
  }));
  const complete = current === null;
  const readyToLaunch = complete && !launched;
  return {
    steps,
    current: current ? (steps.find((s) => s.key === current.key) ?? null) : null,
    doneCount: st.setup.done,
    complete,
    readyToLaunch,
    launched,
    launchBlocked: readyToLaunch ? st.refusals.launch : null,
    launch: launchDialogOf(st, launched),
  };
}

/**
 * WHAT THE LAUNCH DIALOG SAYS — the machine's refusal and its warnings, and the
 * rail's own count of what is open. Built from the status, so the dialog, the
 * button and the rail are one verdict.
 */
export function launchDialogOf(st: TournamentStatus, launched: boolean): LaunchCheck {
  return {
    refusal: launched ? null : st.refusals.launch,
    warnings: st.warnings.map((w) => ({ says: w.says, fix: w.fix, href: w.href, screen: w.screen, afterLaunch: w.afterLaunch })),
    stepsOpen: st.setup.steps.filter((s) => !s.done).length,
    steps: st.setup.of,
  };
}

/**
 * THE RAIL FOR A SET-UP SCREEN, from the setup side of the facts alone.
 *
 * The rail, its footer and the setup checklist ask only setup questions, so
 * they do not pay for the three facts a live tournament's whole state knows (a
 * knockout's draws, a cup's verdict, the review queue) — those decide play
 * over and Complete, which nothing here returns. "Today" is not asked either:
 * it only dates the "its dates have passed" warning, which the dashboard's
 * launch dialog says from the whole status.
 */
export function setupFlowOf(f: SetupSideFacts): SetupFlow | null {
  const st = tournamentStatus({ ...f, today: "", knockout: null, cupDecided: null, cupSettles: null, unwonContests: [], halvedNines: [], notGivenNines: [], openCards: [], notWorkedOut: ALL_WORKED_OUT, review: { pendingConfirmations: 0, disputed: 0 } });
  return flowFromStatus(st, isLaunched(f.status));
}

/**
 * WHAT THE DASHBOARD'S STATUS CARD DRAWS (`LifecycleBar`), as plain values a
 * client component can be handed: the chip and its tone, the lock, the one
 * next action with its refusal and way out, and the results-before-launch
 * notice. One builder, so the card cannot pick a second answer to any of them.
 */
export interface StatusCard {
  step: Step;
  /** "Setting up", "Setting up · results in", "Live · Suspended", "Play over", "Completed". */
  chip: string;
  /** The tone — `STEP_TAG[step]`. */
  tag: string;
  /** Under "Play over": what ended play, and that results are not released. */
  chipDetail: string;
  /** The blanket lock as the machine states it (`locks.details`) — scoped locks are PR 5. */
  locked: boolean;
  /** THE one button, with its refusal in place. */
  nextAction: NextAction | null;
  /** Results in on a tournament never launched (`underWayNotice`). */
  underWay: { title: string; detail: string } | null;
}

export function statusCardOf(f: TournamentFacts, st: TournamentStatus = tournamentStatus(f)): StatusCard {
  return {
    step: st.step,
    chip: st.chip,
    tag: STEP_TAG[st.step],
    chipDetail: st.chipDetail,
    locked: st.locks.details.locked,
    nextAction: st.nextAction,
    underWay: underWayNotice(f, st),
  };
}

/**
 * RESULTS ARE IN AND IT WAS NEVER LAUNCHED — the notice on the dashboard's
 * status card (it absorbs `lifecycleMismatch`'s words). Counted from each
 * round's `hasResult`, the one definition — so a knockout's recorded ties
 * count here, as they always did on the scoring gate (D2).
 */
export function underWayNotice(f: TournamentFacts, st: TournamentStatus): { title: string; detail: string } | null {
  if (!st.underWayUnlaunched) return null;
  const played = f.rounds.filter((r) => r.hasResult).map((r) => r.label || "A round");
  return {
    title: `${andList(played)} ${played.length === 1 ? "has" : "have"} results in, but this tournament hasn’t been published to players`,
    detail:
      `Scoring works either way, so nothing is stuck — but ` +
      `${f.confirmed > 0 ? `the ${f.confirmed} in the field can` : "anyone in the field can"} ` +
      `already open the board and their card, on a tournament that still says it is setting up.`,
  };
}

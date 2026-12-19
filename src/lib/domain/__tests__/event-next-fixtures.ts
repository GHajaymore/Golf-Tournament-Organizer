/**
 * One invented event per (family, phase) cell, built the way the machine builds them: hand-made
 * `TournamentFacts` (`tournament-facts-fixtures.ts`) -> `tournamentStatus`, plus the facts `eventNext` adds.
 * Pure, no database, no names of anybody. Shared by `event-next.test.ts` and the state sweep
 * (`one-answer-in-every-state.test.ts`), so both read the same states.
 *
 * The club's day is TOLD (`TODAY`), never read off a clock (`docs/claude/club-clock.md`).
 */
import { tournamentStatus, type Family, type TournamentFacts, type TournamentStatus } from "../tournament-status";
import type { EventNextFacts, EventPhase } from "../event-next";
import type { TournamentJobFacts } from "../needs-you-now";
import { shortDate } from "../round-dates";
import { FAMILY_FIXTURES, completed, launched, playedOut, round } from "./tournament-facts-fixtures";

export const TODAY = "2026-11-03";
export const day = (iso: string) => shortDate(iso, "en-US");

/** The four families a secretary's day differs by (a stroke medal, a knockout, a team cup, a weekly league). */
export const CELL_FAMILIES = ["stroke", "knockout", "teamCup", "league"] as const satisfies readonly Family[];
export type CellFamily = (typeof CELL_FAMILIES)[number];

export const CELL_PHASES = [
  "setting-up",
  "ready",
  "upcoming",
  "live",
  "between-rounds",
  "play-over",
  "results-final",
  "complete",
] as const satisfies readonly EventPhase[];

export interface Cell {
  family: CellFamily;
  phase: EventPhase;
  tf: TournamentFacts;
  status: TournamentStatus;
  next: EventNextFacts;
  /** The same facts as today's surfaces read them (`tournamentJob`, `whatsNext`). */
  jobFacts: TournamentJobFacts;
  /** Which moment it is, where two cells share a family and a phase. */
  moment?: string;
}

const BETWEEN_ROUNDS: Record<CellFamily, boolean> = { stroke: true, knockout: false, teamCup: true, league: true };

/** A 36-hole medal for the between-rounds cell: a stroke event with a second round. */
function baseOf(family: CellFamily, phase: EventPhase): TournamentFacts {
  const f = FAMILY_FIXTURES[family]();
  // A medal with no flights made and the money question not yet answered: the two optional stops are open.
  if (family === "stroke") return { ...(phase === "between-rounds" ? { ...f, rounds: [round({ id: "r1", position: 0 }), round({ id: "r2", position: 1 })] } : f), groups: 0, moneyAnswered: false };
  return f;
}

export function cellOf(family: CellFamily, phase: EventPhase, shape: (f: TournamentFacts) => TournamentFacts = (f) => f): Cell | null {
  if (phase === "between-rounds" && !BETWEEN_ROUNDS[family]) return null;
  // Each round's day: the first today, tomorrow, or six days ahead, by phase.
  const dayFor = (i: number): string => {
    const plus = (n: number) => `2026-11-${String(3 + n).padStart(2, "0")}`;
    if (phase === "setting-up" || phase === "ready") return plus(11 + i); // 14 Nov, as the fixture says
    if (phase === "upcoming") return plus(6 + i); // six days ahead, in the CLUB's calendar
    if (phase === "live") return plus(i); // round 1 today
    if (phase === "between-rounds") return plus(i); // round 1 was today's; the next is tomorrow
    return `2026-10-${String(28 + i).padStart(2, "0")}`; // played: the days before today
  };
  // The machine is told the same day for each round: it is what says whether golf is being played today (`playDayOf`).
  const shaped = shape(baseOf(family, phase));
  const base: TournamentFacts = { ...shaped, rounds: shaped.rounds.map((r, i) => (r.scheduled ? { ...r, playedOn: dayFor(i) } : r)) };
  let tf: TournamentFacts = base;
  let board: TournamentJobFacts["board"] = null;
  let finish = { offered: false, placing: 0, placingAwarded: 0 };
  switch (phase) {
    case "setting-up":
    case "ready":
      break;
    case "upcoming":
      tf = launched(base);
      break;
    case "live":
      tf = launched({ ...base, rounds: base.rounds.map((r, i) => (i === 0 ? { ...r, hasResult: true } : r)) });
      board = { roundId: base.rounds[0].id, round: base.rounds[0].label, day: dayFor(0), closed: false, unit: family === "knockout" ? "ties" : "cards", started: 2, certified: 2, total: 8 };
      break;
    case "between-rounds":
      tf = launched({ ...base, rounds: base.rounds.map((r, i) => (i === 0 ? { ...r, hasResult: true, closed: true } : r)) });
      break;
    case "play-over":
      tf = playedOut(base);
      break;
    case "results-final":
      tf = completed(base);
      finish = { offered: true, placing: 2, placingAwarded: 0 };
      break;
    case "complete":
      tf = completed(base);
      finish = { offered: true, placing: 2, placingAwarded: 2 };
      break;
  }
  const status = tournamentStatus(tf);

  const entries: EventNextFacts["entries"] =
    phase === "setting-up" ? { state: "open", closesOn: "2026-11-10" } : { state: "closed", closesOn: "2026-11-01" };
  const open = tf.rounds.find((r) => !r.closed);
  const published = phase !== "setting-up" && phase !== "ready";
  const nextSheet: TournamentJobFacts["nextSheet"] =
    open && tf.confirmed > 0 && (phase === "setting-up" || phase === "ready" || phase === "upcoming" || phase === "between-rounds")
      ? { roundId: open.id, round: open.label, day: dayFor(tf.rounds.indexOf(open)), published }
      : null;

  const next: EventNextFacts = {
    eventId: `zz-${family}-${phase}`,
    name: "zz-Nav Medal",
    awaitingApproval: 0,
    entriesClose: entries.closesOn,
    nextSheet,
    board,
    startOn: tf.startOn,
    endOn: tf.endOn,
    confirmed: tf.confirmed,
    entries,
    rounds: tf.rounds.map((r, i) => ({ id: r.id, day: dayFor(i), teeSheetSaved: r.teeSheetSaved, teeSheetPublished: published && r.teeSheetSaved === true })),
    finish,
    teesChosen: true,
    groups: tf.groups,
    unplacedInFlights: tf.unplacedInFlights,
  };
  const { groups: _g, unplacedInFlights: _u, confirmed: _c, entries: _e, rounds: _r, finish: _f, teesChosen: _t, lineup: _l, share: _s, ...jobBase } = next;
  void [_g, _u, _c, _e, _r, _f, _t, _l, _s];
  const jobFacts: TournamentJobFacts = { ...jobBase, status };
  return { family, phase, tf, status, next, jobFacts };
}

export const ALL_CELLS: Cell[] = CELL_FAMILIES.flatMap((fam) => CELL_PHASES.map((ph) => cellOf(fam, ph)).filter((c): c is Cell => c !== null));

/**
 * A ROUND NOBODY CLOSED (N-NOTCLOSED; the Golf Product Lead, 11 Dec 2026). `played` is the day Round 1 was played, `scoredOn` the last club
 * day a score went onto a card, and TODAY is told as everywhere. Each cell says the phase the golf gives it, worked by hand from the days:
 * nothing is played today unless today is the round's set day or a score went on today.
 */
export function notClosed(
  family: CellFamily,
  o: { moment: string; phase: EventPhase; rounds: 1 | 2; played: string; scoredOn?: string; next?: string; suspended?: boolean; certified?: number },
): Cell {
  const c = cellOf(family, "live", (f) => ({
    ...f,
    playSuspended: !!o.suspended,
    rounds: o.rounds === 1 ? [f.rounds[0]] : [f.rounds[0], { ...(f.rounds[1] ?? f.rounds[0]), id: "r2", position: 1, label: "Round 2" }],
  }))!;
  const days = [o.played, o.next ?? ""];
  const tf = { ...c.tf, startOn: o.played, endOn: o.played, rounds: c.tf.rounds.map((r, i) => ({ ...r, playedOn: days[i], scheduled: days[i] !== "", scoredOn: i === 0 ? (o.scoredOn ?? o.played) : "" })) };
  const status = tournamentStatus(tf);
  const board = c.next.board ? { ...c.next.board, day: o.played, certified: o.certified ?? 8, total: 8 } : null;
  const next = { ...c.next, startOn: o.played, endOn: o.played, board, rounds: c.next.rounds.map((r, i) => ({ ...r, day: days[i] })) };
  return { ...c, phase: o.phase, moment: o.moment, tf, status, next, jobFacts: { ...c.jobFacts, board, status } };
}

/** TODAY is Tuesday 3 Nov 2026; the rounds nobody closed were played on Monday the 2nd. */
export const NOT_CLOSED: Cell[] = [
  notClosed("stroke", { moment: "Round 1 not closed, Round 2 to come", phase: "between-rounds", rounds: 2, played: "2026-11-02", next: "2026-11-07" }),
  notClosed("stroke", { moment: "the only round not closed", phase: "play-over", rounds: 1, played: "2026-11-02" }),
  notClosed("stroke", { moment: "the only round not closed, a card missing", phase: "play-over", rounds: 1, played: "2026-11-02", certified: 6 }),
  notClosed("stroke", { moment: "a card typed today", phase: "live", rounds: 1, played: "2026-11-02", scoredOn: TODAY, certified: 6 }),
  notClosed("stroke", { moment: "suspended yesterday, scores today", phase: "live", rounds: 1, played: "2026-11-02", scoredOn: TODAY, suspended: true, certified: 6 }),
  notClosed("teamCup", { moment: "the last session not closed", phase: "play-over", rounds: 1, played: "2026-11-02" }),
  notClosed("knockout", { moment: "a tie decided last week, none today", phase: "between-rounds", rounds: 1, played: "", scoredOn: "2026-10-27" }),
  notClosed("knockout", { moment: "a tie decided today", phase: "live", rounds: 1, played: "", scoredOn: TODAY }),
];

/**
 * THE SHEET TAKEN BACK ON THE DAY (12 Dec 2026): Round 1 is today, its sheet is saved and was published, the secretary pressed Unpublish,
 * and nobody has started. The medal's live cell with no score in it; the board counts the whole field as still out.
 */
export function sheetTakenBack(o: { saved?: boolean; started?: boolean } = {}): Cell {
  const c = cellOf("stroke", "live", (f) => ({ ...f, rounds: f.rounds.map((r) => ({ ...r, teeSheetSaved: o.saved ?? true })) }))!;
  const tf = { ...c.tf, rounds: c.tf.rounds.map((r) => ({ ...r, hasResult: !!o.started })) };
  const status = tournamentStatus(tf);
  const [r1] = c.next.rounds;
  const board = { ...c.next.board!, started: o.started ? 1 : 0, certified: 0 };
  // As the service builds it: the sheet's round is the first round nobody has started, so a round with a card under way has none.
  const nextSheet = o.started ? null : { roundId: r1.id, round: "Round 1", day: r1.day, published: false };
  const next = { ...c.next, board, nextSheet, rounds: c.next.rounds.map((r) => ({ ...r, teeSheetPublished: false })) };
  return { ...c, moment: "the saved sheet taken back, nobody started", tf, status, next, jobFacts: { ...c.jobFacts, board, nextSheet, status } };
}

/**
 * LAUNCHED, A LATER ROUND UNDATED (the A4 follow-up, 10 Dec 2026; the PE's review of #1732): a stroke medal, a knockout and a team cup
 * in the phases before play (and between rounds, where the fixture has two), whose LAST round has no day. The machine says it owes its
 * date and that this holds nothing; the job is "Set Round N’s day". Built from the phase's own cell, so every other fact is that cell's.
 */
export function launchedLaterRoundUndated(family: "stroke" | "knockout" | "teamCup", phase: "upcoming" | "between-rounds"): Cell | null {
  const cell = cellOf(family, phase, (f) => {
    const rounds = f.rounds.length > 1 ? f.rounds : [...f.rounds, { ...f.rounds[0], id: "r2", position: 1, label: "Round 2" }];
    return { ...f, rounds: rounds.map((r, i) => (i === rounds.length - 1 ? { ...r, scheduled: false } : r)) };
  });
  if (!cell) return null;
  const last = cell.tf.rounds[cell.tf.rounds.length - 1].id;
  return { ...cell, next: { ...cell.next, rounds: cell.next.rounds.map((r) => (r.id === last ? { ...r, day: "" } : r)) } };
}

export const LAUNCHED_LATER_ROUND_UNDATED: Cell[] = (["stroke", "knockout", "teamCup"] as const)
  .flatMap((fam) => (["upcoming", "between-rounds"] as const).map((ph) => launchedLaterRoundUndated(fam, ph)))
  .filter((c): c is Cell => c !== null);

/**
 * READY, A LATER ROUND UNDATED (the Golf Product Lead, 10 Dec 2026, on A4): a stroke medal or a knockout with nothing holding launch
 * and a second round with no date. The machine says Round 2 owes its date and that this holds nothing (`roundNeedsOf`): Launch is the
 * job, the dialog warns, and Round 2's Play stop says the need. Built from the ready cell, so every other fact is that cell's.
 */
export function readyLaterRoundUndated(family: "stroke" | "knockout"): Cell {
  const cell = cellOf(family, "ready", (f) => ({
    ...f,
    rounds: [f.rounds[0], { ...f.rounds[0], id: "r2", position: 1, label: "Round 2", scheduled: false }],
  }));
  if (!cell) throw new Error("the ready cell exists for every family");
  // Round 2 has no day: the facts `eventNext` reads say so too (the cell gives every round one by its phase).
  return { ...cell, next: { ...cell.next, rounds: cell.next.rounds.map((r) => (r.id === "r2" ? { ...r, day: "" } : r)) } };
}

export const READY_LATER_ROUND_UNDATED: Cell[] = [readyLaterRoundUndated("stroke"), readyLaterRoundUndated("knockout")];

/**
 * READY, NO TEE TIMES SAVED (A4 for the Tee times & draw stop): a stroke medal with nothing holding launch whose Round 1 has no tee
 * sheet. The machine says it owes its tee times and that this holds nothing (`roundNeedsOf`, `holds: false`): Launch is the job, the
 * draw stop reads Done and still says what it owes. CI's first run of the track (10 Dec) drew this as "Now · Tee times & draw".
 */
export function readyNoTeeTimes(): Cell {
  const cell = cellOf("stroke", "ready", (f) => ({ ...f, rounds: f.rounds.map((r) => ({ ...r, teeSheetSaved: false })) }));
  if (!cell) throw new Error("the ready cell exists for a stroke medal");
  return cell;
}

export const READY_NO_TEE_TIMES: Cell = readyNoTeeTimes();

/**
 * A ROUND ROBIN WITH NO PAIRINGS MADE (#1832, 18 Dec 2026): entries closed, eight players in two flights of four, dates given, and the
 * matches not made. A medal's tee times hold nothing, but a round that DRAWS its pairings has no matches to play without them, so the
 * draw holds Publish and the event is still being set up. With `matches` at 12 (2 flights x 4 x 3 / 2) it is ready.
 */
export function roundRobin(matches: 0 | 12): Cell {
  const cell = cellOf("stroke", "ready", () => {
    const f = FAMILY_FIXTURES.roundRobinFlights();
    return { ...f, rounds: f.rounds.map((r) => ({ ...r, matches })) };
  });
  if (!cell) throw new Error("the ready cell exists for every family");
  return { ...cell, phase: matches === 0 ? "setting-up" : "ready", moment: matches === 0 ? "a round robin, no pairings made" : "a round robin, every pair drawn" };
}

export const ROUND_ROBIN_NOT_DRAWN: Cell = roundRobin(0);

/** READY, THE COURSE HAS NO TEES (A4 for Event details, J27): nothing held, the details step owes its tees and holds nothing. */
export function readyNoTees(): Cell {
  const cell = cellOf("stroke", "ready", (f) => ({ ...f, unratedTees: { rounds: ["Round 1"], noSlope: [], noRating: [], noTees: true } }));
  if (!cell) throw new Error("the ready cell exists for a stroke medal");
  return cell;
}

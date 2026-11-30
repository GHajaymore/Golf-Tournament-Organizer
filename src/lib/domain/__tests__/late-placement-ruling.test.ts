import { describe, it, expect } from "vitest";
import { fieldChangeAllowed, fieldFactsOf, placementChangesTee, placementWindow, type FieldClock } from "../field-change";
import type { RoundFacts, TournamentFacts } from "../tournament-status";
import { teeIdFor } from "../handicap";
import { facts, round } from "./tournament-facts-fixtures";
import { NO_SHEET } from "../../__tests__/field-doors";

/**
 * A LATE ENTRANT, PLACED IN A FLIGHT AFTER SCORES ARE IN (B152-a) — worked from the Golf Pro's ruling of 29 Nov 2026,
 * never from `placementWindow`. Every expected answer below is the ruling's, read as a secretary on the morning:
 *
 *   - the round he would first play is still being played: the first groups have cards in, he goes out in the last
 *     group, and he counts in full. "A round has scores" is too early a line;
 *   - the line is "a counting round has finished without him" (Rule 3.3a: the winner completes ALL rounds). A round is
 *     over when the Committee closes it; once a round is closed, "in full" is gone (B152-b gives him the rounds left);
 *   - once the cut is made nobody can be placed, and no correction gives a place after it;
 *   - Round 1's published last tee time passed, or a later round has scores while Round 1 is open: he cannot start
 *     Round 1 now, and only a committee correction lets him go out late;
 *   - a completed event, a made knockout draw, a scored round robin: refused.
 *
 * The rows are the ruling's table (format × situation → in full / refuse), each built through `fieldFactsOf` from the
 * tournament's facts, like the state machine's own tests.
 */

type Situation = {
  /** What Round 1..n look like. */
  rounds: { closed?: boolean; hasResult?: boolean; cutFed?: boolean }[];
  status?: string;
  clock?: FieldClock;
};

const PASSED: FieldClock = { lastTee: { round: "Round 1", day: "2026-11-29", time: "10:40 AM" }, now: { day: "2026-11-29", minutes: 11 * 60 } };

function stroke(family: "stroke" | "stableford", s: Situation): TournamentFacts {
  const stableford = family === "stableford";
  return facts({
    status: s.status ?? "live",
    rounds: s.rounds.map((r, i) =>
      round({ id: `r${i + 1}`, position: i, format: stableford ? "Stableford" : "Stroke Play", stableford, closed: false, hasResult: false, ...r }),
    ),
  });
}

const THREE = (a: Situation["rounds"][0], b: Situation["rounds"][0] = {}, c: Situation["rounds"][0] = {}): Situation["rounds"] => [a, b, c];

/** The ruling's rows. `in full` = he counts in every round; `refuse` = placing is refused in words. */
const ROWS: { what: string; s: Situation; want: "in full" | "refuse" }[] = [
  { what: "Round 1 open, no cards yet", s: { rounds: THREE({}) }, want: "in full" },
  { what: "Round 1 open WITH cards in (the bug-shaped refusal)", s: { rounds: THREE({ hasResult: true }) }, want: "in full" },
  { what: "Round 1 open with cards, no sheet published", s: { rounds: THREE({ hasResult: true }), clock: NO_SHEET }, want: "in full" },
  { what: "Round 1 open, the last tee time has passed", s: { rounds: THREE({ hasResult: true }), clock: PASSED }, want: "refuse" },
  { what: "Round 1 open, Round 2 already has a result", s: { rounds: THREE({ hasResult: true }, { hasResult: true }) }, want: "refuse" },
  { what: "Round 1 closed, Round 2 open", s: { rounds: THREE({ hasResult: true, closed: true }, { hasResult: true }) }, want: "refuse" },
  { what: "Round 1 closed, Round 2 closed, Round 3 open", s: { rounds: THREE({ hasResult: true, closed: true }, { hasResult: true, closed: true }, {}) }, want: "refuse" },
  { what: "the cut after Round 1 is made (Round 2 is cut-fed, Round 1 closed)", s: { rounds: THREE({ hasResult: true, closed: true }, { cutFed: true }) }, want: "refuse" },
  { what: "every round closed", s: { rounds: THREE({ closed: true, hasResult: true }, { closed: true, hasResult: true }, { closed: true, hasResult: true }) }, want: "refuse" },
  { what: "the event is completed", s: { rounds: THREE({ closed: true, hasResult: true }, { closed: true, hasResult: true }, { closed: true, hasResult: true }), status: "completed" }, want: "refuse" },
  { what: "a cut-fed round whose feeder is still open is not a made cut", s: { rounds: THREE({ hasResult: true }, { cutFed: true }) }, want: "in full" },
  { what: "a single round, open with cards in", s: { rounds: [{ hasResult: true }] }, want: "in full" },
  { what: "a single round, closed", s: { rounds: [{ hasResult: true, closed: true }] }, want: "refuse" },
];

describe("a late entrant's placement in stroke play and Stableford, by the ruling", () => {
  for (const family of ["stroke", "stableford"] as const) {
    for (const row of ROWS) {
      it(`${family}: ${row.what} → ${row.want}`, () => {
        const f = fieldFactsOf(stroke(family, row.s), row.s.clock ?? NO_SHEET);
        const placed = fieldChangeAllowed(f, "place-in-flight");
        expect(placed.ok, JSON.stringify(placed)).toBe(row.want === "in full");
        if (!placed.ok) {
          expect(placed.says.trim().length).toBeGreaterThan(10);
          expect(placed.wayOut.href).toMatch(/^\//);
        }
        // The same answer from the one rule's own question, and a late entry WITH a flight is both of its questions.
        // (A completed event is refused before the window is asked: Reopen is its way out.)
        if (row.s.status !== "completed") expect(placementWindow(f).kind === "in-full", "window").toBe(row.want === "in full");
      });
    }
  }

  it("the refusal after a finished round names that round, and the one after the cut names the cut's round", () => {
    const over = fieldChangeAllowed(fieldFactsOf(stroke("stroke", { rounds: THREE({ hasResult: true, closed: true }, {}) }), NO_SHEET), "place-in-flight");
    expect(over.ok ? "" : over.says).toContain("Round 1 is finished");
    const cut = fieldChangeAllowed(fieldFactsOf(stroke("stroke", { rounds: THREE({ hasResult: true, closed: true }, { cutFed: true }) }), NO_SHEET), "place-in-flight");
    expect(cut.ok ? "" : cut.says).toBe("The cut after Round 1 is made, so nobody can be placed now.");
  });

  it("a committee correction lets him go out late after the tee time, but never gives a place after the cut", () => {
    const field = { scope: "field" as const };
    const late = { ...fieldFactsOf(stroke("stroke", { rounds: THREE({ hasResult: true }), clock: PASSED }), PASSED), correction: field };
    expect(fieldChangeAllowed(late, "place-in-flight").ok).toBe(true);
    const made = { ...fieldFactsOf(stroke("stroke", { rounds: THREE({ hasResult: true, closed: true }, { cutFed: true }) }), NO_SHEET), correction: field };
    expect(fieldChangeAllowed(made, "place-in-flight").ok).toBe(false);
    expect(fieldChangeAllowed(made, "add-to-flight").ok).toBe(false);
  });

  it("an entry with a flight in the same press asks the placement too, and the add window still closes at the first card with no sheet", () => {
    const open = fieldFactsOf(stroke("stroke", { rounds: THREE({ hasResult: true }) }), NO_SHEET);
    expect(fieldChangeAllowed(open, "place-in-flight").ok).toBe(true);
    // The ADD window is not changed by B152-a (the Golf Pro's second question is open): no sheet, a card in: closed.
    expect(fieldChangeAllowed(open, "add").ok).toBe(false);
    expect(fieldChangeAllowed(open, "add-to-flight").ok).toBe(false);
  });
});

describe("the placement window is asked of the prize divisions only", () => {
  const rr: RoundFacts[] = [round({ id: "r1", position: 0, type: "Round Robin", format: "Match Play", drawsPairings: true, matches: 12, teeSheetSaved: null, hasResult: true })];
  it("a round robin with a result refuses, as before; a knockout with a result refuses", () => {
    const robin = fieldFactsOf(facts({ status: "live", confirmed: 8, rounds: rr }), NO_SHEET);
    expect(fieldChangeAllowed(robin, "place-in-flight").ok).toBe(false);
    const ko = fieldFactsOf(
      facts({
        status: "live",
        confirmed: 8,
        groups: 0,
        rounds: [round({ id: "r1", position: 0, type: "Bracket Stage", format: "Match Play", teeSheetSaved: null, hasResult: true })],
        knockout: { draws: [{ label: "", entrants: 8, finalDecided: false }], thirdPlace: { on: false, decided: false } },
      }),
      NO_SHEET,
    );
    expect(fieldChangeAllowed(ko, "place-in-flight").ok).toBe(false);
    expect(fieldChangeAllowed(ko, "add").ok).toBe(false);
  });

  it("a team cup keeps its own refusal", () => {
    const cup = fieldFactsOf(facts({ status: "live", confirmed: 16, teams: { needed: true, sides: 2, unsided: 0 }, cup: { flights: 2, unplaced: 0 }, rounds: [round({ id: "r1", position: 0, type: "Team Session", format: "Four-Ball", teeSheetSaved: null })] }), NO_SHEET);
    expect(fieldChangeAllowed(cup, "place-in-flight").ok).toBe(false);
  });
});

describe("a card already in ANY round is never put on other tees by a placement", () => {
  // The Rules: the handicap is frozen at the first card, but par and stroke index follow the tee. The expected answer is
  // worked by hand from what each tee policy says may override what, and compared with the resolver's own two answers
  // in the last test, so the helper cannot be a second copy of the rungs.
  const HERE = new Set(["default-tee", "own-here", "flight-here"]);
  const ask = (policy: string, own: string | null, flight: string | null) =>
    placementChangesTee({ policy, playerTeeId: own, flightTeeId: flight, roundTeeId: "default-tee", onThisCourse: (id) => HERE.has(id), ladiesTeeId: null });
  const OWN: (string | null)[] = [null, "own-here", "own-away"];
  const FLIGHT: (string | null)[] = [null, "flight-here", "flight-away"];

  const byHand = (policy: string, own: string | null, flight: string | null): boolean => {
    if (policy === "one") return false; // one set for everyone: no flight, no player
    if (flight !== "flight-here") return false; // no set, or a set not on this course: nothing to move to
    if (policy === "flight") return true; // by division the flight decides
    return own !== "own-here"; // own: a player's own set here beats the flight; none, or one away, does not
  };

  for (const policy of ["one", "flight", "own"]) {
    for (const own of OWN) {
      for (const flight of FLIGHT) {
        it(`${policy} · own ${own} · flight ${flight}`, () => expect(ask(policy, own, flight)).toBe(byHand(policy, own, flight)));
      }
    }
  }

  it("a player's own set that is not on this course is stepped past, so the flight's set moves the card", () => {
    expect(ask("own", "own-away", "flight-here")).toBe(true);
  });

  it("agrees with the one resolver for every combination", () => {
    for (const policy of ["one", "flight", "own"]) {
      for (const own of OWN) {
        for (const flight of FLIGHT) {
          const r = (f: string | null) => teeIdFor(policy, own, f, "default-tee", (id) => HERE.has(id), null);
          expect(ask(policy, own, flight)).toBe(r(flight) !== r(null));
        }
      }
    }
  });
});

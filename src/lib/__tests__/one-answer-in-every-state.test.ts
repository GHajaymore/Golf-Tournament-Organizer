import { describe, expect, it } from "vitest";
import { endEarlyOf, lifecycleTrack, trackCount, type LifecycleTrack } from "../domain/lifecycle-track";
import { tournamentJob, whatsNext } from "../domain/needs-you-now";
import { legacyJobShape, pressOf } from "../domain/next-press";
import { consoleOffersPlayStop } from "../domain/play-status";
import { STOP_SCOPE, countWords, eventNext, type EventNext, type StopKey } from "../domain/event-next";
import type { LockScope } from "../domain/tournament-status";
import { ALL_CELLS, TODAY, day, type Cell } from "../domain/__tests__/event-next-fixtures";
import { readSource } from "./source";

/**
 * ONE ANSWER IN EVERY STATE: Ajay's acceptance for the navigation build (6 Dec 2026): "why do I have to find
 * these issues when I have an expert team?"
 *
 * The track's Now, What's next's line for the event, the status card's press and the primary button name the
 * SAME next job; the count equals the stops drawn; no stop reads "To do" under a lock; a skipped optional
 * stop reads "Not used"; a finished event has no open stop; Upcoming is not Live.
 *
 * 4 families (a stroke medal, a knockout, a team cup, a weekly league) x 8 phases, less the one impossible
 * cell (a knockout between rounds: the fixture has one round). Each cell is asserted twice:
 *
 *   (a) `eventNext` itself satisfies every invariant. GREEN from slice S1.
 *   (b) every surface, as it is drawn TODAY (`SURFACES` below, today's functions), agrees with it. RED on
 *       today's main; each is `it.fails` while it is red, listed in `RED_TODAY`.
 *
 * THE RATCHET. As a slice wires a surface it points that surface's adapter in `SURFACES` at `eventNext`,
 * the `it.fails` cell goes red on its own ("expected to fail"), and the slice deletes the cell from
 * `RED_TODAY`, promoting it to `it`. The count below can only fall, and must be 0 by S6.
 * The cells are the proof the sweep can fail: they are red on today's code, and the count is held.
 */

type Phase = Cell["phase"];

const nextOf = (c: Cell): EventNext => eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;

/** Today's surfaces, built from the same facts the app builds them from. S2/S3/S4 repoint these at `eventNext`. */
const SURFACES = {
  /** The shell's button and the card's press: `tournamentJob`. */
  job: (c: Cell) => tournamentJob(c.jobFacts, TODAY, day),
  /** The track (`LifecycleStepper`). */
  track: (c: Cell): LifecycleTrack => lifecycleTrack(c.status, tournamentJob(c.jobFacts, TODAY, day))!,
  /** What's next, for this event alone (S3: one line per event, from `eventNext`). */
  home: (c: Cell) => whatsNext({ events: [{ eventId: c.jobFacts.eventId, name: c.jobFacts.name, next: nextOf(c), due: TODAY }] }),
  /** The status card's press (S3: read from `eventNext`'s job). */
  card: (c: Cell) => pressOf(nextOf(c).job, c.status.nextAction, !!endEarlyOf(c.status, legacyJobShape(nextOf(c).job))),
  /** The Suspend play offer (`ConsolePlayStatus`). */
  suspendOffered: (c: Cell, track: LifecycleTrack) => consoleOffersPlayStop({ viewRole: "admin", step: track.step, suspended: c.tf.playSuspended, casualRound: false }),
};

/** The set-up step behind a track stop (`setup-<key>`), as the lock scope its own action sits under. */
const TRACK_SCOPE: Record<string, LockScope> = {
  "setup-event": "details",
  "setup-stages": "rounds",
  "setup-grouping": "flights",
  "setup-money": "money",
  "setup-teams": "sides",
  "setup-cup": "cup",
};

const id = (c: Cell, inv: string) => `${c.family} · ${c.phase} · ${inv}`;

/* ------------------------------------------------------------- (a) eventNext */

describe("(a) eventNext satisfies every invariant, in every cell", () => {
  for (const c of ALL_CELLS) {
    it(`${c.family} · ${c.phase}`, () => {
      const n = nextOf(c);
      const drawn = n.stops.filter((s) => s.group === n.count.group);
      // A1 one answer: the job's stop IS the Now.
      expect(n.now, "A1").toBe(c.phase === "complete" ? null : n.job.stop);
      // A2 the count is over the stops drawn; both figures; done never above required.
      expect(n.count.required + n.count.optional, "A2 drawn").toBe(drawn.length);
      expect(n.count.done, "A2 done").toBeLessThanOrEqual(n.count.required);
      expect(n.count.done, "A2 done = drawn done").toBe(drawn.filter((s) => s.required && (s.state === "done" || s.state === "not-used")).length);
      // The count says its optional stops, and an optional stop is never counted as required.
      expect(n.count.optional, "A2 optional").toBe(drawn.filter((s) => !s.required).length);
      if (n.count.optional > 0) expect(countWords(n.count), "A2 words").toMatch(/· \d+ optional$/);
      // From Upcoming on, no required set-up stop reads To do (Product Lead, 6 Dec).
      if (["upcoming", "live", "between-rounds", "play-over", "results-final", "complete"].includes(c.phase)) {
        for (const s of n.stops) if (s.group === "setup" && s.required) expect(["done", "not-used", "locked"], `A2 ${s.key}`).toContain(s.state);
      }
      // On a finished event no required set-up stop reads Not used, bar the tee times published without a sheet.
      if (c.phase === "complete") for (const s of n.stops) if (s.group === "setup" && s.required && s.key !== "setup-draw") expect(s.state, `A5 ${s.key}`).not.toBe("not-used");
      // A3 no To do (or Now, or Optional) under a lock.
      for (const s of n.stops) {
        const scope = s.group === "setup" ? STOP_SCOPE[s.key.replace(/^setup-/, "") as StopKey] : null;
        if (scope && c.status.locks[scope].locked) expect(["todo", "now", "optional"], `A3 ${s.key}`).not.toContain(s.state);
      }
      // A4 an optional stop whose window has shut reads Not used, never To do.
      for (const s of n.stops) if (!s.required && s.state === "todo") throw new Error(`A4 ${s.key} is optional and reads To do`);
      // A5 finished: every stop done or not used, nothing Now.
      if (c.phase === "complete") {
        expect(n.now, "A5").toBeNull();
        expect(n.stops.every((s) => s.state === "done" || s.state === "not-used"), "A5").toBe(true);
      }
      // A6 upcoming: no Suspend play, never "Live", a quiet wait or the sheet.
      if (c.phase === "upcoming") {
        expect(n.playStopOffered, "A6").toBe(false);
        expect(n.phaseWord, "A6").not.toMatch(/live/i);
        expect(n.job.quiet || n.job.key === "tee-sheet", "A6").toBe(true);
      }
      // A7 exactly one Now (none at the end); no done stop after it in its own group (an interrupt is out of order by design).
      const nows = n.stops.filter((s) => s.state === "now");
      expect(nows, "A7").toHaveLength(c.phase === "complete" ? 0 : 1);
      // Set-up stops may be done out of order (teams made while entries are open), so the clause holds for Play and Finish.
      if (n.now !== null && !n.job.interrupt && n.stops[n.now].group !== "setup") {
        const g = n.stops[n.now].group;
        const after = n.stops.slice(n.now + 1).filter((s) => s.group === g && s.required);
        expect(after.some((s) => s.state === "done"), "A7 after").toBe(false);
      }
    });
  }
});

/* ------------------------------------------- (b) today's surfaces agree */

/** Cells that are red on today's main (`it.fails`). Delete an entry the day its slice turns the cell green. */
const RED_TODAY = new Set<string>([
  "stroke · setting-up · A1 one answer",
  "stroke · setting-up · A2 count equals the stops drawn",
  "stroke · setting-up · C8 tee times and the draw come before Publish",
  "stroke · ready · A1 one answer",
  "stroke · ready · A2 count equals the stops drawn",
  "stroke · ready · A2 the denominator does not move when a flight is made",
  "stroke · ready · C8 tee times and the draw come before Publish",
  "stroke · upcoming · A4 a skipped optional stop is not To do",
  "stroke · upcoming · A6 Upcoming is not Live, and has no Suspend play",
  "stroke · upcoming · C8 tee times and the draw come before Publish",
  "stroke · live · A4 a skipped optional stop is not To do",
  "stroke · live · C8 tee times and the draw come before Publish",
  "stroke · between-rounds · A4 a skipped optional stop is not To do",
  "stroke · between-rounds · C8 tee times and the draw come before Publish",
  "stroke · play-over · A4 a skipped optional stop is not To do",
  "stroke · play-over · C8 tee times and the draw come before Publish",
  "stroke · results-final · A1 one answer",
  "stroke · results-final · A4 a skipped optional stop is not To do",
  "stroke · results-final · A7 one Now",
  "stroke · results-final · C8 tee times and the draw come before Publish",
  "stroke · complete · A1 one answer",
  "stroke · complete · A4 a skipped optional stop is not To do",
  "stroke · complete · A5 a finished event has no open stop",
  "stroke · complete · C8 tee times and the draw come before Publish",
  "knockout · setting-up · A1 one answer",
  "knockout · setting-up · C8 tee times and the draw come before Publish",
  "knockout · ready · A1 one answer",
  "knockout · ready · C8 tee times and the draw come before Publish",
  "knockout · upcoming · A6 Upcoming is not Live, and has no Suspend play",
  "knockout · upcoming · C8 tee times and the draw come before Publish",
  "knockout · live · C8 tee times and the draw come before Publish",
  "knockout · play-over · C8 tee times and the draw come before Publish",
  "knockout · results-final · A1 one answer",
  "knockout · results-final · A7 one Now",
  "knockout · results-final · C8 tee times and the draw come before Publish",
  "knockout · complete · A1 one answer",
  "knockout · complete · C8 tee times and the draw come before Publish",
  "teamCup · setting-up · A1 one answer",
  "teamCup · ready · A1 one answer",
  "teamCup · upcoming · A6 Upcoming is not Live, and has no Suspend play",
  "teamCup · results-final · A1 one answer",
  "teamCup · results-final · A7 one Now",
  "teamCup · complete · A1 one answer",
  "league · setting-up · A1 one answer",
  "league · ready · A1 one answer",
  "league · upcoming · A6 Upcoming is not Live, and has no Suspend play",
  "league · results-final · A1 one answer",
  "league · results-final · A7 one Now",
  "league · complete · A1 one answer",
]);

const EXPECTED_RED = 49;
const INVARIANTS = ["A2 the denominator does not move when a flight is made", "A1 one answer", "A1 the card's press is the job", "A1 What's next's line is the job", "A2 count equals the stops drawn", "A3 no To do under a lock", "A4 a skipped optional stop is not To do", "A5 a finished event has no open stop", "A6 Upcoming is not Live, and has no Suspend play", "A7 one Now", "C8 tee times and the draw come before Publish"];

function cell(name: string, body: () => void) {
  (RED_TODAY.has(name) ? it.fails : it)(name, body);
}

describe("(b) every surface, as drawn today, names the same answer", () => {
  for (const c of ALL_CELLS) {
    const n = () => nextOf(c);
    const ph: Phase = c.phase;

    // The track is S2's: it still reads today's functions and is red until S2 wires it.
    cell(id(c, "A1 one answer"), () => {
      const track = SURFACES.track(c);
      expect(track.press.action).toBe(n().job.action);
    });

    // The card (S3): its press is the job. A status move (Publish, Make results final) is the machine's own move for that act, in the
    // machine's own words until S4 renames Launch; a room's job is a link in the job's words; a wait is no press.
    cell(id(c, "A1 the card's press is the job"), () => {
      const job = n().job;
      const card = SURFACES.card(c);
      const got = card.kind === "move" ? { press: card.act } : card.kind === "link" ? { go: card.label } : null;
      // Setting up, the card's one press is the machine's Launch (refused in place, its way out naming the job's room), whatever room the job opens.
      const want = c.status.nextAction?.kind === "launch" && !job.interrupt ? { press: "publish" } : !job.enabled ? null : job.door.kind === "press" ? { press: job.door.act } : job.door.kind === "go" && job.action ? { go: job.action } : null;
      expect(got).toEqual(want);
    });

    // What's next (S3): the event's line is the job's own words, or, when the machine refuses the job, the way out; none when complete.
    cell(id(c, "A1 What's next's line is the job"), () => {
      const job = n().job;
      const home = SURFACES.home(c).map((l) => l.action);
      const want = ph === "complete" ? [] : [job.enabled ? job.action : (job.wayOut?.says ?? null)];
      expect(home).toEqual(want);
    });

    cell(id(c, "A2 count equals the stops drawn"), () => {
      const track = SURFACES.track(c);
      const p = track.phases.find((x) => x.steps.includes(track.steps[track.current]))!;
      // Required and optional are counted APART: optional stops are never required, and the words say them.
      expect(p.counted + p.steps.filter((s) => s.optional).length).toBe(p.steps.length);
      expect(p.done).toBe(p.steps.filter((s) => !s.optional && s.state === "done").length);
      if (p.steps.some((s) => s.optional)) expect(trackCount(track)).toMatch(/· \d+ optional$/);
    });

    if (c.family === "stroke" && ph === "ready") {
      cell(id(c, "A2 the denominator does not move when a flight is made"), () => {
        const count = (status: Cell["status"]) => {
          const t = lifecycleTrack(status, tournamentJob({ ...c.jobFacts, status }, TODAY, day))!;
          return t.phases.find((x) => x.steps.includes(t.steps[t.current]))!.counted;
        };
        const flighted = { ...c.status, setup: { ...c.status.setup, steps: c.status.setup.steps.map((x) => (x.key === "grouping" ? { ...x, done: true, optional: false } : x)) } };
        expect(count(flighted)).toBe(count(c.status));
      });
    }

    cell(id(c, "A3 no To do under a lock"), () => {
      const track = SURFACES.track(c);
      for (const s of track.steps) {
        const scope = TRACK_SCOPE[s.key];
        if (scope && !s.optional && c.status.locks[scope].locked) expect(["todo", "now", "held"], s.key).not.toContain(s.state);
      }
    });

    cell(id(c, "A4 a skipped optional stop is not To do"), () => {
      const track = SURFACES.track(c);
      for (const s of track.steps) {
        const scope = TRACK_SCOPE[s.key];
        if (scope && s.optional && c.status.locks[scope].locked) expect(s.state, s.key).not.toBe("todo");
      }
    });

    if (ph === "complete") {
      cell(id(c, "A5 a finished event has no open stop"), () => {
        const track = SURFACES.track(c);
        expect(track.steps.filter((s) => s.state !== "done").map((s) => s.key)).toEqual([]);
      });
    }

    if (ph === "upcoming") {
      cell(id(c, "A6 Upcoming is not Live, and has no Suspend play"), () => {
        const track = SURFACES.track(c);
        expect(track.chip).not.toMatch(/live/i);
        expect(SURFACES.suspendOffered(c, track)).toBe(false);
      });
    }

    cell(id(c, "A7 one Now"), () => {
      const track = SURFACES.track(c);
      expect(track.steps.filter((s) => s.state === "now")).toHaveLength(ph === "complete" ? 0 : 1);
      const cur = track.steps[track.current];
      const group = track.phases.find((x) => x.steps.includes(cur))!;
      const after = group.steps.slice(group.steps.indexOf(cur) + 1).filter((s) => !s.optional);
      if (group.key !== "setup") expect(after.some((s) => s.state === "done")).toBe(false);
    });

    if (c.next.rounds.length > 0 && n().stops.some((s) => s.key === "setup-draw")) {
      cell(id(c, "C8 tee times and the draw come before Publish"), () => {
        const track = SURFACES.track(c);
        const draw = track.steps.findIndex((s) => s.key === "draw");
        const publish = track.steps.findIndex((s) => s.key === "launch");
        expect(draw).toBeGreaterThanOrEqual(0);
        expect(draw).toBeLessThan(publish);
      });
    }
  }

  cell("all · C9 'Setup locked' appears nowhere", () => {
    expect(readSource("src", "components", "LifecycleBar.tsx")).not.toContain("Setup locked");
    expect(readSource("src", "app", "(app)", "dashboard", "page.tsx")).not.toContain("Tournament dashboard");
  });
});

/* ----------------------------------------------- the ratchet and its control */

describe("the ratchet", () => {
  it("counts the red cells; the count can only fall and must be 0 by S6", () => {
    // Raise this number never. Each slice that wires a surface lowers it in the same PR.
    expect(RED_TODAY.size).toBe(EXPECTED_RED);
  });

  it("every red cell names a real cell (a typo would silently turn one green)", () => {
    const names = new Set<string>(["all · C9 'Setup locked' appears nowhere"]);
    for (const c of ALL_CELLS) for (const inv of INVARIANTS) names.add(id(c, inv));
    for (const r of RED_TODAY) expect(names.has(r), r).toBe(true);
  });

  it("the sweep sees the cells it should: 31 of 32 (a knockout is never between rounds)", () => {
    expect(ALL_CELLS).toHaveLength(31);
  });
});


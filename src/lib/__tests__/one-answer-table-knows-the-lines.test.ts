import { describe, expect, it } from "vitest";
import { jobOf, type JobKey } from "../../../e2e/one-answer-table";
import { eventNext, nextOnHome, type NextJob } from "../domain/event-next";
import { pressOf } from "../domain/next-press";
import { tournamentStatus, type TournamentFacts } from "../domain/tournament-status";
import {
  ALL_CELLS,
  CELL_FAMILIES,
  LAUNCHED_LATER_ROUND_UNDATED,
  NOT_CLOSED,
  READY_LATER_ROUND_UNDATED,
  READY_NO_TEE_TIMES,
  TODAY,
  cellOf,
  day,
  sheetTakenBack,
  type Cell,
  type CellFamily,
} from "../domain/__tests__/event-next-fixtures";
import { readSource } from "./source";

/**
 * THE ONE-ANSWER WALK READS WHAT THE APP DRAWS (18 Dec 2026, #1832).
 *
 * `e2e/one-answer.ts` read the track's Now line by a class the app had removed three weeks before. The locator found nothing, a fallback
 * read the stop instead ("Round 1 Now"), and the walk reported the app at odds with itself. Two things are held here, where no browser
 * is needed:
 *
 *   - every class the walk looks for is one the track, the rail or the phone frame writes;
 *   - every line the machine says in a cell of the state sweep names its job in the walk's table, so a reworded line fails here by name.
 */
const SPECS = ["one-answer.ts", "one-answer-table.ts", "one-answer-every-state.spec.ts", "one-answer-families.spec.ts"];
const SHELL = ["EventRail.tsx", "RailNow.tsx", "StopMark.tsx", "ConsoleFrame.tsx", "MoreSheet.tsx", "PhoneBar.tsx", "PhoneFoot.tsx", "TopBar.tsx", "shell.css", "phone.css"];

/** The app's side: what writes `ls-` (the track), `sh-` (the frame) and `h-` (the job in the new Home's card, K7 H2) classes. */
const written = [
  readSource("src", "components", "LifecycleStepper.tsx"),
  readSource("src", "components", "lifecycle-stepper.css"),
  readSource("src", "components", "home", "HomeJob.tsx"),
  ...SHELL.map((f) => readSource("src", "components", "shell", f)),
].join("\n");

/** The whole class name, so `ls-now` is not found inside `ls-now-text`. */
const isWritten = (cls: string) => new RegExp(`(^|[^a-z0-9-])${cls}(?![a-z0-9-])`).test(written);

describe("the classes the one-answer walk looks for", () => {
  const asked = [...new Set(SPECS.flatMap((f) => [...readSource("e2e", f).matchAll(/\.((?:ls|sh|h)-[a-z-]+)/g)].map((m) => m[1])))].sort();

  it("the search reads the walk's own selectors", () => {
    expect(asked.length, asked.join(" ")).toBeGreaterThanOrEqual(12);
    // The job is read in Home's card, and the stepper's Now is looked for so that it is not said twice (it was read by `ls-now-text`).
    expect(asked).toContain("h-job");
    expect(asked).toContain("ls-now");
    expect(asked).toContain("sh-rail");
  });

  it("every one is written by the app", () => {
    expect(asked.filter((cls) => !isWritten(cls))).toEqual([]);
  });

  it("CONTROL: the classes the track no longer has are not found", () => {
    for (const gone of ["ls-focus", "ls-kick", "ls-press"]) expect(isWritten(gone), gone).toBe(false);
  });
});

/** The keys of the walk's table that tell the truth about a job of the machine. A job with no entry here fails by name. */
const ACCEPTED: Partial<Record<NextJob["key"], readonly JobKey[]>> = {
  // A wait says what it waits for: the entries closing, the round, or Resume play while play is suspended.
  waiting: ["wait", "entries", "resume"],
  // Scoring: how many cards are in, or only that the round is being played.
  cards: ["score", "wait"],
  close: ["close"],
  "tee-sheet": ["draw"],
  draw: ["draw"],
  schedule: ["day"],
  publish: ["publish"],
  final: ["final"],
  award: ["award"],
  lineup: ["lineup"],
  settle: ["settle"],
  strokes: ["strokes"],
  entries: ["entries"],
  "close-entries": ["entries"],
  "guests-today": ["guests"],
};

/** A round whose day has gone by with a card missing is closed, and its line says how many are in: that line alone may read as scoring. */
const cardMissing = (text: string) => {
  const m = /(\d+) of (\d+) (?:cards|sides) in/.exec(text);
  return !!m && Number(m[1]) < Number(m[2]);
};

const named = (c: Cell) => `${c.family} · ${c.phase}${c.moment ? ` · ${c.moment}` : ""}`;
const CELLS: Cell[] = [
  ...ALL_CELLS,
  ...NOT_CLOSED,
  ...LAUNCHED_LATER_ROUND_UNDATED,
  ...READY_LATER_ROUND_UNDATED,
  READY_NO_TEE_TIMES,
  sheetTakenBack(),
  sheetTakenBack({ saved: false }),
].filter((c) => c.phase !== "complete"); // A finished event has no Now, so the track draws no line to read.

describe("the one-answer table names the job of every line the machine says", () => {
  it("the sweep has cells to read", () => {
    expect(CELLS.length).toBeGreaterThan(25);
  });

  it.each(CELLS.map((c, i) => [`${i + 1}. ${named(c)}`, c] as const))("%s", (_name, c) => {
    const { job } = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
    const accepted = ACCEPTED[job.key];
    expect(accepted, `no table key is written down for the machine's job "${job.key}"`).toBeDefined();
    const want: JobKey[] = job.key === "close" && cardMissing(job.text) ? [...accepted!, "score"] : [...accepted!];
    const got = jobOf(job.text);
    expect(want, `the line "${job.text}" (${job.key}) reads as ${got ?? "no job"}`).toContain(got);
  });

  it("play suspended on the round's own day: the new Home's line is Resume play's, as the button above it is", () => {
    const c = cellOf("stroke", "live", (f) => ({ ...f, playSuspended: true }))!;
    const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
    expect(jobOf(n.job.text), "CONTROL: every other reader still says the cards").toBe("score");
    expect(jobOf(nextOnHome(n).job.text)).toBe("resume");
  });

  /**
   * THE FINISH, REFUSED (the cup walk, 18 Dec 2026). The track's Now line is then the machine's refusal, and the card draws the refused
   * button with the same sentence under it. "Approve or correct them on Score entry" was read by the room it names, so one job read as two.
   */
  const refusedFinish = (family: CellFamily, change: (f: TournamentFacts) => TournamentFacts) => {
    const c = cellOf(family, "play-over")!;
    const status = tournamentStatus(change(c.tf));
    const { job } = eventNext({ status, facts: c.next, today: TODAY, day })!;
    expect(job, family).toMatchObject({ key: "final", enabled: false });
    // One answer: the card's press is that move, refused in the very words the track's line says.
    expect(pressOf(job, status.nextAction, false, false), family).toMatchObject({ kind: "move", act: "final", action: { disabledBecause: job.refusal } });
    return job.refusal!;
  };

  it.each(CELL_FAMILIES)("%s, results not signed off: the line is the finish, held, and never a second job", (family) => {
    const said = refusedFinish(family, (f) => ({ ...f, review: { pendingConfirmations: 4, disputed: 0 } }));
    expect(said).toMatch(/^4 results are still waiting to be signed off/);
    expect(jobOf(said), said).toBe("final");
  });

  it("the other two things that hold the finish read as the finish too", () => {
    const nothing = refusedFinish("stroke", (f) => ({ ...f, rounds: f.rounds.map((r) => ({ ...r, hasResult: false })) }));
    const cutAgain = refusedFinish("stroke", (f) => ({ ...f, rounds: f.rounds.map((r) => ({ ...r, cutToMakeAgain: true })) }));
    expect(nothing).not.toBe(cutAgain);
    for (const said of [nothing, cutAgain]) expect(jobOf(said), said).toBe("final");
  });

  it("the lines that say a state and leave the act to the button", () => {
    const said: Array<[string, JobKey | null]> = [
      ["Every round closed · results not released", "final"],
      ["2 prizes to award", "award"],
      ["1 prize to award", "award"],
      ["Round 1 · all 8 cards in", "close"],
      ["Round 1 · all 4 sides in", "close"],
      ["Session 1 · every match is finished", "close"],
      ["Week 2 is not closed yet", "close"],
      ["Round 1 · 2 of 8 cards in", "score"],
      ["Round 1 · 1 of 4 sides in", "score"],
      ["Round 1 has no scores in yet", "score"],
      ["Round 1 is part played. It can be closed once the last match is finished", "wait"],
      ["Play is suspended in Round 1. Resume play when the course is ready", "resume"],
      ["Resume play", "resume"],
      ["Round 2 has no date, so players cannot see when they play.", "day"],
      // A league held on a round (#1837, `heldRoundWords`): a match still out is its scores; every match over is its close.
      ["Round 1: 5 of 6 matches finished. Round 2 opens when the last one is in, or when you close Round 1.", "score"],
      ["Open Week 1 scores", "score"],
      ["Round 1: all 6 matches finished. Round 2 opens on Thu 7 Jan, or sooner if you close Round 1.", "close"],
      ["Round 1: the match is finished. Round 2 opens on Thu 7 Jan, or sooner if you close Round 1.", "close"],
      // What the broken fallback read: a stop's name and its state say no job.
      ["Round 1 Now", null],
    ];
    for (const [line, key] of said) expect(jobOf(line), line).toBe(key);
  });
});

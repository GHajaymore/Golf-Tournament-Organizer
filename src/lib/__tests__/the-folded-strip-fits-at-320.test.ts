import { describe, expect, it } from "vitest";
import { trackFrom } from "../domain/lifecycle-track";
import { ACT_WORDS, PHASE_WORDS, eventNext, type EventPhase } from "../domain/event-next";
import { LAUNCH_WORDS, publishTimesAct } from "../domain/launch-words";
import { STATE_WORD } from "../domain/lifecycle-words";
import { ALL_CELLS, TODAY, day } from "../domain/__tests__/event-next-fixtures";
import { readSource } from "./source";

/**
 * A7 (the Golf Product Lead, 10 Dec 2026): THE FOLDED STRIP FITS AT 320 AND 393, WITH NO SIDEWAYS SCROLL.
 *
 * With the stepper on for good, every console screen but the event home draws the track as ONE line (`.ls-folded`; below
 * 431px a second row when the chip and the press cannot share one, never hiding the phase: R2 of the review of #1728): the
 * phase chip, a Needs you chip when the job is refused, the context line, and the press (or the way out, or the Launch
 * offer). The context line is the only part that gives way; the chips and the press keep their words. So the strip fits
 * when, at each width, the parts that never shrink fit inside it.
 *
 * Read from the stylesheet (the guarantees) and from every cell of the one-answer sweep (the words). The widths are an
 * UPPER bound, never a measurement: 0.56em a character is wider than the console's semibold at 13 and 14px. The browser
 * measurement is `console-sweep.spec` (X1) at 320 and 393, in the round.
 */

const SHEET = readSource("src", "components", "lifecycle-stepper.css");
const GLOBALS = readSource("src", "app", "globals.css");
const block = (selector: string) => {
  const at = SHEET.indexOf(`${selector} {`);
  expect(at, `${selector} is not in the stylesheet`).toBeGreaterThan(-1);
  return SHEET.slice(at, SHEET.indexOf("}", at));
};

/** The phone's console column: `.app-main` is padded 14px a side, and the strip 14px a side inside it. */
const MAIN_PAD = 28;
const STRIP_PAD = 28;
const GAP = 10;
const inside = (viewport: number) => viewport - MAIN_PAD - STRIP_PAD;
/** 0.56em a character: an upper bound for the console's semibold. */
const words14 = (s: string) => s.length * 14 * 0.56;
const chip = (s: string) => s.length * 13 * 0.56 + 18; // 9px a side
const press = (s: string) => words14(s) + 18; // its icon and the icon's gap

/** What a folded strip may hold, for one job: the parts that never shrink. */
export function fixedParts(a: { phase: string; phaseWord: string; refused: boolean; presses: string[] }): { phase: string; chip: number; rest: number } {
  const parts = [...(a.refused ? [chip(STATE_WORD.held)] : []), ...a.presses.map(press)];
  return { phase: a.phase, chip: chip(a.phaseWord), rest: parts.reduce((t, w) => t + w, 0) + GAP * Math.max(0, parts.length - 1) };
}

/** The one strip whose phase chip may stand aside under 300px: "Ready to publish", whose own press says the phase. */
export const CHIP_STANDS_ASIDE = (phase: string, rest: number, room: number) => phase === "ready" && rest > 0 && room < 300;

/** On one row at a width, the phase chip drawn unless the stylesheet's container rule takes it (the ready phase only). */
export function oneRow(viewport: number, p: { phase: string; chip: number; rest: number }): boolean {
  const room = inside(viewport);
  const chipDrawn = !CHIP_STANDS_ASIDE(p.phase, p.rest, room);
  return (chipDrawn ? p.chip + (p.rest > 0 ? GAP : 0) : 0) + p.rest <= room;
}

/** Up to 430px a chip and a press that cannot share a row take a row each (the stylesheet's media rule); never past it. */
export const WRAPS_BELOW = 431;
export function fitsAt(viewport: number, p: { phase: string; chip: number; rest: number }): boolean {
  if (oneRow(viewport, p)) return true;
  const room = inside(viewport);
  return viewport < WRAPS_BELOW && p.chip <= room && p.rest <= room;
}

const strips = ALL_CELLS.flatMap((c) => {
  const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
  const t = trackFrom(n, c.status);
  const j = t.job;
  // A wait is never drawn in the strip: `nowOn` gives it no press ("See entries" is the status card's link, not a job to carry about).
  const own = j.key === "waiting" ? [] : !j.enabled ? (j.wayOut ? [j.wayOut.says] : []) : j.action ? [j.action] : [];
  const offer = j.door.kind === "press" && j.door.act === "publish" ? [] : [LAUNCH_WORDS.act];
  // Each strip as it can be drawn: the job's own press alone, and with the Launch offer beside it while setting up.
  return [
    { cell: `${c.family} · ${c.phase}`, phase: t.phase, phaseWord: t.phaseWord, refused: !j.enabled, presses: own },
    ...(c.phase === "setting-up" || c.phase === "ready" ? [{ cell: `${c.family} · ${c.phase} + offer`, phase: t.phase, phaseWord: t.phaseWord, refused: !j.enabled, presses: [...own, ...offer] }] : []),
  ];
});

describe("A7: the folded strip fits at 320 and 393", () => {
  it("the strip is one line that never grows and never scrolls sideways (past 430; up to it, a second row at most)", () => {
    const strip = block(".ls.ls-folded");
    expect(strip).toMatch(/max-height:\s*48px/);
    expect(strip).toMatch(/overflow:\s*hidden/);
    // Up to 430 a chip and a press that cannot share a row wrap, and the context line asks for no room of its own.
    expect(SHEET).toMatch(/@media \(max-width: 430px\) \{\s*\.ls\.ls-folded \{\s*flex-wrap: wrap;\s*max-height: 96px;/);
    expect(SHEET).toMatch(/\.ls-folded \.ls-line \{\s*flex-basis: 0;/);
  });

  it("the context line is the one part that gives way; the chips and the press keep their words", () => {
    const line = block(".ls-line");
    expect(line).toMatch(/flex:\s*1 1 auto/);
    expect(line).toMatch(/min-width:\s*0/);
    expect(line).toMatch(/text-overflow:\s*ellipsis/);
    expect(block(".ls-chip")).toMatch(/flex:\s*none/);
    expect(block(".ls-strip-press")).toMatch(/flex:\s*none/);
    expect(block(".ls-strip-press")).toMatch(/white-space:\s*nowrap/);
    expect(block(".ls-folded [data-now-press]")).toMatch(/flex:\s*none/);
  });

  it("under 300px only the ready strip lets its phase chip stand aside: its press says the phase", () => {
    expect(SHEET).toMatch(/@container \(max-width: 299px\) \{\s*\.ls-folded\[data-phase="ready"\]:has\(\.ls-strip-press, \[data-now-press\]\) > \.ls-chip\[data-phase\] \{\s*display: none;/);
  });

  it("the phase is said somewhere on every folded screen: the strip's chip is hidden by no other rule (R2, 10 Dec 2026)", () => {
    // The event bar draws no chip while the track is drawn, so the strip's chip is the one place the phase is said.
    const layout = readSource("src", "app", "(app)", "layout.tsx");
    expect(layout).toMatch(/chip=\{!trackDrawn\}/);
    // Every rule that hides the strip's phase chip names the ready phase, and there is exactly one.
    const hiding = [...SHEET.matchAll(/([^{}]*)\{\s*display:\s*none;?\s*\}/g)].map((m) => m[1].trim()).filter((sel) => /\.ls-chip/.test(sel));
    expect(hiding.length).toBe(1);
    for (const sel of hiding) expect(sel, sel).toContain('[data-phase="ready"]');
    // The press that stands for the chip there says the act, which names the phase.
    expect(LAUNCH_WORDS.act).toMatch(/Publish/);
  });

  it("the column the budget assumes is the phone's: 14px a side", () => {
    expect(GLOBALS).toMatch(/\.app-main \{\s*padding: 14px 14px 92px !important;/);
    expect(block(".ls.ls-folded")).toMatch(/padding:\s*0 14px/);
  });

  it("every strip of every cell, and every act's own words, fit at 320 and at 393", () => {
    // Each act beside the phase it is pressed in (`eventNext`'s job), with the longest round name a club has used for Close.
    const acts: Array<[EventPhase, string]> = [
      ["ready", ACT_WORDS.publish],
      ["play-over", ACT_WORDS.final],
      ["results-final", ACT_WORDS.award],
      ["complete", ACT_WORDS.reopen],
      ["live", ACT_WORDS.closeRound("Session 12")],
      // Between rounds and before the first tee the act is the next sheet.
      ["between-rounds", publishTimesAct("Round 12")],
      // …or, every match of a league's round over and the next round's day still to come, the round's close (18 Dec 2026).
      ["between-rounds", ACT_WORDS.closeRound("Round 12")],
      // A league held on a round by one match still out (18 Dec 2026): while it is live, and between its evenings.
      ["live", ACT_WORDS.openRoundScores("Round 12")],
      ["between-rounds", ACT_WORDS.openRoundScores("Round 12")],
      ["upcoming", publishTimesAct("Round 12")],
    ];
    const all = [...strips, ...acts.map(([phase, a]) => ({ cell: `act · ${phase} · ${a}`, phase, phaseWord: PHASE_WORDS[phase], refused: false, presses: [a] }))];
    expect(strips.length).toBeGreaterThan(30);
    const tight = all.filter((s) => !fitsAt(320, fixedParts(s)) || !fitsAt(393, fixedParts(s))).map((s) => s.cell);
    expect(tight).toEqual([]);
    // At 393 only the longest sheet press takes a second row, beside the long phase; at 320 beside either, and so does a league's scores press.
    const rows = (viewport: number) => [...new Set(all.filter((s) => !oneRow(viewport, fixedParts(s))).map((s) => s.cell.startsWith("act · ") ? s.cell : `${s.phase} strip`))].sort();
    expect(rows(393)).toEqual(["act · between-rounds · Publish Round 12's tee times"]);
    expect(rows(320)).toEqual(["act · between-rounds · Open Round 12 scores", "act · between-rounds · Publish Round 12's tee times", "act · upcoming · Publish Round 12's tee times"]);
    // …and past 430 every strip is one row, which is where the stylesheet stops allowing a second.
    expect(rows(WRAPS_BELOW)).toEqual([]);
  });

  it("CONTROL: a press too long for the strip is caught, and so is the chip kept beside the press at 320", () => {
    expect(fitsAt(320, fixedParts({ phase: "setting-up", phaseWord: "Setting up", refused: false, presses: ["Publish to players and publish the tee sheet now"] }))).toBe(false);
    // Without the container rule the chip would stay: "Ready to publish" beside "Publish to players" is wider than 264px.
    const p = fixedParts({ phase: "ready", phaseWord: "Ready to publish", refused: false, presses: [LAUNCH_WORDS.act] });
    expect(p.chip + GAP + p.rest).toBeGreaterThan(inside(320));
    expect(fitsAt(320, p)).toBe(true);
    // …and the same press under any other phase word keeps its chip, so the chip it needs is counted.
    expect(oneRow(320, { ...p, phase: "live" })).toBe(false);
    // …and a press wider than the whole strip is caught even where a second row is allowed.
    expect(fitsAt(320, fixedParts({ phase: "live", phaseWord: "Live", refused: false, presses: ["Close the round called Session 12 of the season"] }))).toBe(false);
  });
});

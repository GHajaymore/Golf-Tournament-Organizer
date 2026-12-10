import { describe, expect, it } from "vitest";
import { trackFrom } from "../domain/lifecycle-track";
import { ACT_WORDS, eventNext } from "../domain/event-next";
import { LAUNCH_WORDS } from "../domain/launch-words";
import { STATE_WORD } from "../domain/lifecycle-words";
import { ALL_CELLS, TODAY, day } from "../domain/__tests__/event-next-fixtures";
import { readSource } from "./source";

/**
 * A7 (the Golf Product Lead, 10 Dec 2026): THE FOLDED STRIP FITS AT 320 AND 393, WITH NO SIDEWAYS SCROLL.
 *
 * With the stepper on for good, every console screen but the event home draws the track as ONE line (`.ls-folded`): the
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
export function fixedParts(a: { phaseWord: string; refused: boolean; presses: string[] }): { chip: number; rest: number } {
  const parts = [...(a.refused ? [chip(STATE_WORD.held)] : []), ...a.presses.map(press)];
  return { chip: chip(a.phaseWord), rest: parts.reduce((t, w) => t + w, 0) + GAP * Math.max(0, parts.length - 1) };
}

/** Fits at a width: at 320 a strip with a press lets its phase chip stand aside (the stylesheet's container rule). */
export function fitsAt(viewport: number, p: { chip: number; rest: number }): boolean {
  const room = inside(viewport);
  const chipDrawn = p.rest === 0 || room >= 300;
  return (chipDrawn ? p.chip + (p.rest > 0 ? GAP : 0) : 0) + p.rest <= room;
}

const strips = ALL_CELLS.flatMap((c) => {
  const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
  const t = trackFrom(n, c.status);
  const j = t.job;
  const own = !j.enabled ? (j.wayOut ? [j.wayOut.says] : []) : j.action ? [j.action] : [];
  const offer = j.door.kind === "press" && j.door.act === "publish" ? [] : [LAUNCH_WORDS.act];
  // Each strip as it can be drawn: the job's own press alone, and with the Launch offer beside it while setting up.
  return [
    { cell: `${c.family} · ${c.phase}`, phaseWord: t.phaseWord, refused: !j.enabled, presses: own },
    ...(c.phase === "setting-up" || c.phase === "ready" ? [{ cell: `${c.family} · ${c.phase} + offer`, phaseWord: t.phaseWord, refused: !j.enabled, presses: [...own, ...offer] }] : []),
  ];
});

describe("A7: the folded strip fits at 320 and 393", () => {
  it("the strip is one line that never grows and never scrolls sideways", () => {
    const strip = block(".ls.ls-folded");
    expect(strip).toMatch(/max-height:\s*48px/);
    expect(strip).toMatch(/overflow:\s*hidden/);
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

  it("under 300px a strip holding a press lets its phase chip stand aside (the event bar says the phase)", () => {
    expect(SHEET).toMatch(/@container \(max-width: 299px\) \{\s*\.ls-folded:has\(\.ls-strip-press, \[data-now-press\]\) > \.ls-chip\[data-phase\] \{\s*display: none;/);
  });

  it("the column the budget assumes is the phone's: 14px a side", () => {
    expect(GLOBALS).toMatch(/\.app-main \{\s*padding: 14px 14px 92px !important;/);
    expect(block(".ls.ls-folded")).toMatch(/padding:\s*0 14px/);
  });

  it("every strip of every cell, and every act's own words, fit at 320 and at 393", () => {
    const acts = [ACT_WORDS.publish, ACT_WORDS.final, ACT_WORDS.award, ACT_WORDS.reopen, ACT_WORDS.closeRound("Session 12")];
    const all = [...strips, ...acts.map((a) => ({ cell: `act · ${a}`, phaseWord: "Between rounds", refused: false, presses: [a] }))];
    expect(strips.length).toBeGreaterThan(30);
    const tight = all.filter((s) => !fitsAt(320, fixedParts(s)) || !fitsAt(393, fixedParts(s))).map((s) => s.cell);
    expect(tight).toEqual([]);
  });

  it("CONTROL: a press too long for the strip is caught, and so is the chip kept beside the press at 320", () => {
    expect(fitsAt(320, fixedParts({ phaseWord: "Setting up", refused: false, presses: ["Launch tournament and publish the tee sheet now"] }))).toBe(false);
    // Without the container rule the chip would stay: "Ready to launch" beside "Launch tournament" is wider than 264px.
    const p = fixedParts({ phaseWord: "Ready to launch", refused: false, presses: [LAUNCH_WORDS.act] });
    expect(p.chip + GAP + p.rest).toBeGreaterThan(inside(320));
    expect(fitsAt(320, p)).toBe(true);
  });
});

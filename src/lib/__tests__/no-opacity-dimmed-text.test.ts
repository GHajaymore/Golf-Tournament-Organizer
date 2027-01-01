import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource, stripComments, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * O5: text is never dimmed by `opacity`. Opacity of 0.5 to 0.75 on text drops it under the contrast floor
 * on the light ground in sun; the muted text token (`--color-text-muted`) is the designed way to quiet a
 * line, and a locked option reads as locked by its word and its disabled state, not by fade alone.
 *
 * This is a RATCHET: it counts inline `opacity: <fraction>` styles in the components by file. The list
 * below is what is left; it only shrinks. A new one fails; removing one fails too until its line is
 * lowered, so the ceiling never sits above the truth. The list includes ternaries (`opacity: x ? 0.5 : 1`).
 * Only `src/components/*.tsx` is scanned: `src/app` pages and the stylesheets (`*.css`) are not. (Some of what is left is not text, an icon or a
 * disabled control; each is judged when its file is next touched.)
 */

/** File (relative to the repository, forward slashes) -> inline fractional opacity styles left in it. */
const LEFT: Record<string, number> = {
  "src/components/AttendanceReport.tsx": 2,
  "src/components/AvailabilityCalendar.tsx": 1,
  "src/components/BracketFlights.tsx": 1,
  "src/components/ClubCalendar.tsx": 1,
  "src/components/EventSwitcher.tsx": 1,
  "src/components/FlightBoard.tsx": 1,
  "src/components/FoursomeMaker.tsx": 2,
  "src/components/ManualRoundBoard.tsx": 1,
  "src/components/MoneyClient.tsx": 1,
  "src/components/OrgSetupChecklist.tsx": 1,
  "src/components/OwnerDiscounts.tsx": 1,
  "src/components/PersonChip.tsx": 1,
  // The file way, lifted whole out of `RegistrationClient.tsx`: the same two.
  "src/components/players/EntryFile.tsx": 2,
  "src/components/print/PrintKitClient.tsx": 1,
  "src/components/RosterClient.tsx": 1,
  "src/components/SeriesClient.tsx": 1,
  "src/components/SettingsChoice.tsx": 1,
  "src/components/TeeSheetPrint.tsx": 8,
  "src/components/ThemePicker.tsx": 2,
  "src/components/WeekClient.tsx": 2,
};

const ROOT = join(process.cwd(), "src", "components");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx$/.test(name)) out.push(p);
  }
  return out;
}

/** Inline `opacity` whose value holds a fraction below 1 (`0.6`, or `x ? 0.5 : 1`), comments already stripped. */
function countDimming(src: string): number {
  return (src.match(/\bopacity\s*:\s*[^,}\n]*?(?<![\d.])0?\.\d+/g) ?? []).length;
}

function measure(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const file of walk(ROOT)) {
    const rel = relative(process.cwd(), file).split("\\").join("/");
    const n = countDimming(readSource(...rel.split("/")));
    if (n > 0) found[rel] = n;
  }
  return found;
}

describe("no text dimmed by opacity (O5)", () => {
  it("the two O5 files hold none", () => {
    for (const f of ["src/components/MessagesClient.tsx", "src/components/RoundAvailability.tsx"]) {
      expect(countDimming(readSource(...f.split("/"))), f).toBe(0);
    }
  });

  it("what is left, by file and count, only shrinks", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const found = measure();
    for (const [file, n] of Object.entries(found)) {
      expect(
        n,
        `${file} has ${n} opacity-dimmed style(s); the ratchet allows ${LEFT[file] ?? 0}. Use var(--color-text-muted)`,
      ).toBeLessThanOrEqual(LEFT[file] ?? 0);
    }
    for (const [file, allowed] of Object.entries(LEFT)) {
      expect(found[file] ?? 0, `${file} is down from ${allowed}: lower its line in LEFT`).toBe(allowed);
    }
  });

  it("control: the counter reads real files, sees a dimmed style, and ignores a comment", () => {
    expect(readSource("src", "components", "MessagesClient.tsx").length).toBeGreaterThan(1000);
    expect(walk(ROOT).length).toBeGreaterThan(20);
    expect(countDimming('<span style={{ opacity: 0.6 }}>x</span>')).toBe(1);
    expect(countDimming('<span style={{ opacity: 1 }}>x</span>')).toBe(0);
    expect(countDimming('<span style={{ opacity: 0 }}>x</span>')).toBe(0);
    expect(countDimming('<span style={{ opacity: a ? 0.5 : 1 }}>x</span>')).toBe(1);
    expect(countDimming(stripComments("// opacity: 0.5\n<b style={{ opacity: .7 }}/>"))).toBe(1);
  });
});

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * O5 of the UI/UX delight bar: "no `opacity` dimming of text". Opacity dims a word below its contrast
 * floor on both grounds and in sunlight; the muted text colour (`--color-text-muted`) is the way to
 * quieter words (design-system.css, "the muted text colour, not opacity").
 *
 * This is a RISE-ONLY RATCHET with a per-file LEDGER. It counts every `opacity` given a value strictly
 * between 0 and 1 (0 and 1 are show/hide, not dimming) in every `.css` under `src/` and in every inline
 * `opacity` in a `.tsx`. The delight bar and docs/claude/design.md name no exemption for a disabled
 * control, an icon, a row or print, so none is made here: every place is counted, and the ledger says
 * what each is so the UI/UX Lead can rule which stay. A file may hold FEWER than its ledger (the count
 * falls, a line is printed, nothing fails: with many PRs open a both-ways ratchet would turn main red
 * on somebody else's merge); it may never hold MORE, and a file not in the ledger holds none.
 *
 * Lowering a number here is the reward for a fix; raising one is refused. These are FINDINGS, not fixed
 * here: the sheets are held by other open PRs (#1358, #1361, #1362, #1546, #1588).
 */

/** The dimming opacities in `src`, one per numeric literal in (0, 1) in an `opacity:` value. */
export function dimmedOpacityCount(source: string): number {
  let count = 0;
  const declaration = /\bopacity\s*:\s*([^,;}\n]*)/g;
  for (let m = declaration.exec(source); m; m = declaration.exec(source)) {
    for (const n of m[1].match(/(?<![\w.])(?:\d+\.\d+|\.\d+|\d+)(?![\w.])/g) ?? []) {
      const v = Number(n);
      if (v > 0 && v < 1) count += 1;
    }
  }
  return count;
}

/**
 * The ledger: file -> how many dimming opacities it holds today, and what they are.
 * Kinds: text, icon, decoration, disabled-control, row, print.
 */
const LEDGER: Record<string, { count: number; what: string }> = {
  "src/app/design-system.css": { count: 6, what: "text: .card-body 0.8, .dialog-body 0.85; disabled-control: .btn:disabled and [aria-disabled] 0.4, .input:disabled 0.55; text: .mode-opt-blurb disabled 0.6" },
  "src/app/globals.css": { count: 3, what: "text/icon: 0.55 (l.215), .side-link 0.85 (l.350), 0.55 (l.1106); read each" },
  "src/app/styleguide/page.tsx": { count: 3, what: "decoration: style guide labels" },
  "src/components/AttendanceReport.tsx": { count: 2, what: "row 0.55; text 0.75 ('by default')" },
  "src/components/AvailabilityCalendar.tsx": { count: 1, what: "row: day outside month 0.28" },
  "src/components/BracketFlights.tsx": { count: 1, what: "disabled-control: unavailable label 0.6" },
  "src/components/ClubCalendar.tsx": { count: 1, what: "row: day outside month 0.28" },
  "src/components/EventSwitcher.tsx": { count: 1, what: "disabled-control: why-not-delete button 0.6" },
  "src/components/FlightBoard.tsx": { count: 1, what: "decoration: row while dragging 0.4" },
  "src/components/FoursomeMaker.tsx": { count: 2, what: "row: player off 0.45 (two places)" },
  "src/components/lifecycle-stepper.css": { count: 1, what: "disabled-control: refused offer button 0.7" },
  "src/components/ManualRoundBoard.tsx": { count: 1, what: "icon 0.7" },
  "src/components/MessagesClient.tsx": { count: 2, what: "text: 13px at 0.75 and 0.7" },
  "src/components/MoneyClient.tsx": { count: 1, what: "row: state off 0.45" },
  "src/components/OrgSetupChecklist.tsx": { count: 1, what: "row: not-yet step 0.72" },
  "src/components/OwnerDiscounts.tsx": { count: 1, what: "row: inactive code 0.55" },
  "src/components/PersonChip.tsx": { count: 1, what: "disabled-control 0.55" },
  "src/components/print/PrintKitClient.tsx": { count: 1, what: "row: off 0.6" },
  "src/components/RegistrationClient.tsx": { count: 2, what: "disabled-control 0.5; row: skipped import row 0.6" },
  "src/components/RosterClient.tsx": { count: 1, what: "row: inactive member 0.55" },
  "src/components/RoundAvailability.tsx": { count: 3, what: "text: 'Future rounds' count 0.7; disabled-control: locked options 0.5 (two)" },
  "src/components/SeriesClient.tsx": { count: 1, what: "row: uncounted event 0.5" },
  "src/components/SettingsChoice.tsx": { count: 1, what: "disabled-control 0.6" },
  "src/components/TeeSheetPrint.tsx": { count: 8, what: "print: small print text 0.6-0.75 (one in a CSS string)" },
  "src/components/ThemePicker.tsx": { count: 2, what: "disabled-control 0.62; text 0.66 (13px)" },
  "src/components/TournamentJourney.tsx": { count: 1, what: "text: the word NOW 0.85" },
  "src/components/WeekClient.tsx": { count: 2, what: "text/icon: 0.6 glyph, icon 0.7" },
};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "__tests__" || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(css|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

function measure(): { files: string[]; counts: Record<string, number> } {
  const root = process.cwd();
  const files = walk(join(root, "src")).map((p) => relative(root, p).split("\\").join("/"));
  const counts: Record<string, number> = {};
  for (const f of files) {
    const n = dimmedOpacityCount(readSource(...f.split("/")));
    if (n > 0) counts[f] = n;
  }
  return { files, counts };
}

describe("O5: no text is dimmed by opacity (ratchet)", () => {
  it("the counter sees a dimmed rule, an inline style and a ternary, and ignores 0, 1 and a transition", () => {
    expect(dimmedOpacityCount(".card-body { opacity: 0.8; }")).toBe(1);
    expect(dimmedOpacityCount(`<p style={{ fontSize: 13, opacity: 0.75 }}>x</p>`)).toBe(1);
    expect(dimmedOpacityCount(`<tr style={{ opacity: m.active ? 1 : 0.55 }}>`)).toBe(1);
    expect(dimmedOpacityCount(`style={{ opacity: .5 }}`)).toBe(1);
    expect(dimmedOpacityCount(".a { opacity: 0; } .b { opacity: 1; } .c { transition: opacity 140ms ease; }")).toBe(0);
    expect(dimmedOpacityCount("@keyframes k { from { opacity: 0; } to { opacity: 1; } }")).toBe(0);
  });

  it("walks the real tree (control: an empty walk would pass on nothing)", () => {
    const { files } = measure();
    expect(files.filter((f) => f.endsWith(".css")).length).toBeGreaterThan(3);
    expect(files.filter((f) => f.endsWith(".tsx")).length).toBeGreaterThan(50);
    expect(files).toContain("src/app/design-system.css");
    expect(Object.keys(LEDGER).length).toBeGreaterThan(0);
  });

  it("no file holds more dimming opacities than its ledger line", () => {
    const { counts } = measure();
    const rose = Object.entries(counts)
      .filter(([f, n]) => n > (LEDGER[f]?.count ?? 0))
      .map(([f, n]) => `${f}: ${n} dimming opacity, ledger allows ${LEDGER[f]?.count ?? 0}`);
    expect(
      rose,
      "Text is not dimmed by opacity (delight bar O5): use var(--color-text-muted). Do not raise the ledger.",
    ).toEqual([]);
  });

  it("says where the ledger can come down", () => {
    const { counts } = measure();
    for (const [f, { count }] of Object.entries(LEDGER)) {
      const now = counts[f] ?? 0;
      if (now < count) console.log(`O5 ledger can fall: ${f} holds ${now}, ledger says ${count}`);
    }
    expect(true).toBe(true);
  });
});

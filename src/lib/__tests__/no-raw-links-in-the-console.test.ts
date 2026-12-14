import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { keepingPreviewIn } from "@/lib/console-url";

/**
 * A LINK INSIDE THE CONSOLE KEEPS THE PREVIEW ON (WA-36).
 *
 * In the redesign preview (`?stepper=1&build=1`) a link, a redirect or a `router.push` that builds its address by hand drops the
 * query, and the walker is moved silently back into the old rooms. The menu, the tab bar and the stepper carried `stepper=1` only
 * and so dropped `build=1`; about a hundred in-page links carried nothing. ONE place now owns it (`keepingPreviewIn`, reached
 * through `RoomLink` / `useKeepingPreview` in a browser and `keepingPreview` on the server), and this
 * sweep refuses a second way in the files of the console:
 *
 *   1. `next/link` is imported by `RoomLink` alone: console files import `Link` from `@/components/RoomLink`;
 *   2. no `<a href="/room">` to a room of the console (`ROOMS`; `/guide`, `/me`, `/privacy` are not rooms and are not on the list);
 *   3. no `redirect("/room")` in a console page: `redirect(await keepingPreview("/room"))` (a bare `"/"` is the sign-in door and stays);
 *   4. no `router.push` / `router.replace` to an address built by hand: it goes through `keep(…)` (`useKeepingPreview`).
 *
 * A file another open PR held when this was written is on HELD, naming the PR; it is converted once that merges, and the list only
 * ever shrinks (the last test).
 */
const ROOT = process.cwd();
const SCANNED = ["src/app/(app)", "src/components"];

/** Files that cannot be converted yet, each with the open PR that holds it. Delete a row when its file is converted. */
const HELD: Record<string, string> = {};

/** Player and public screens that live in `src/components` but are never in the preview: their links stay `next/link`, so the card's bundle does not grow. */
const PLAYER_SIDE: Record<string, string> = {
  "src/components/PlayerCard.tsx": "the player's own card (/me/card): its links go to /rules and the player's report, not to a room",
  "src/components/OtherRoundCard.tsx": "over or under the player's own card (/me/card): its one link goes to /me/card",
  "src/components/PublicBoard.tsx": "the public board (/live, /play/board): no console, no preview",
  "src/components/TotalNote.tsx": "shared with the public board and the player's Board tab; the console's caller (default-board) hands it the preview as `carry`, as it does the round picker",
  "src/components/CardTrustNote.tsx": "shared with the player's card; the console's caller (stages) passes `fix` already carrying the preview",
};

/** A `router.push` that leaves the console for a player's own door, with the reason. */
const EXEMPT_PUSH: Record<string, string> = {
  "src/components/GuestEntryForm.tsx": "a guest with a link goes to /me, the player's room, which the preview does not draw",
};

/** A bare `redirect("/room")` that is right as it is, with the reason. */
const EXEMPT_REDIRECT: Record<string, string> = {
  "src/app/(app)/qualification/page.tsx": "an old bookmark's one-line redirect (`screen-titles.test.ts` pins its shape); nothing in a preview links to it",
  "src/app/(app)/scorecard/page.tsx": "an old bookmark's one-line redirect (`screen-titles.test.ts` pins its shape); nothing in a preview links to it",
  "src/app/(app)/scoring/page.tsx": "an old bookmark's one-line redirect (`screen-titles.test.ts` pins its shape); nothing in a preview links to it",
  "src/app/(app)/leaderboard/default-board.tsx": "the PLAIN board, which a preview never draws (`/leaderboard/views` is rewritten in) and which may import none of the redesign (`the-plain-leaderboard-carries-no-redesign.test.ts`); its twin in views/page.tsx keeps the preview",
};

/** The console's rooms (the folders of `src/app/(app)` a walker is in), whose addresses a hand-written anchor would strip. */
const ROOMS =
  "dashboard|event|stages|registration|entry|foursomes|teams|grouping|prizes|money|leaderboard|bracket|roster|member|organization|access|courses|messages|announcements|group-games|cup|reports|rules|week|series|print|qualification|scoring|scorecard|tournaments";

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    const full = join(ROOT, rel);
    if (statSync(full).isDirectory()) out.push(...files(rel));
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !full.includes("__tests__")) out.push(relative(ROOT, full).replace(/\\/g, "/"));
  }
  return out;
}

const ALL = SCANNED.flatMap(files);
const RAW_LINK = /from\s*["']next\/link["']/;
const RAW_ANCHOR = new RegExp(String.raw`<a\b[^>]*\shref=(?:"|\{"|\{\x60)/(?:${ROOMS})(?![A-Za-z-])`);
const RAW_REDIRECT = /(?<![A-Za-z])redirect\(\s*(?!await keepingPreview\()["'`]\/[^"'`)]/;
const RAW_PUSH = /router\.(?:push|replace)\(\s*(?!keep\()/;

function offenders(): { rule: string; file: string; line: number; text: string }[] {
  const found: { rule: string; file: string; line: number; text: string }[] = [];
  for (const file of ALL) {
    if (file === "src/components/RoomLink.tsx") continue;
    const lines = readSource(file).split("\n");
    lines.forEach((text, i) => {
      const add = (rule: string) => found.push({ rule, file, line: i + 1, text: text.trim().slice(0, 120) });
      if (RAW_LINK.test(text) && !PLAYER_SIDE[file]) add("imports next/link");
      if (RAW_ANCHOR.test(text)) add("raw <a href>");
      if (/\.tsx?$/.test(file) && file.includes("(app)") && !EXEMPT_REDIRECT[file] && RAW_REDIRECT.test(text)) add("raw redirect");
      if (RAW_PUSH.test(text) && !EXEMPT_PUSH[file]) add("raw router push");
    });
  }
  return found.filter((o) => !HELD[o.file]);
}

describe("a link inside the console keeps the preview on (WA-36)", () => {
  it("the sweep reads the console's files (a control, not a pass on nothing)", () => {
    expect(ALL.length).toBeGreaterThan(150);
    expect(ALL).toContain("src/components/NavSections.tsx");
    expect(ALL).toContain("src/app/(app)/dashboard/page.tsx");
  });

  it("the patterns catch what they are for (a control)", () => {
    expect(RAW_LINK.test('import Link from "next/link";')).toBe(true);
    expect(RAW_ANCHOR.test('<a className="x" href="/stages">')).toBe(true);
    expect(RAW_ANCHOR.test('<a href={`/foursomes?round=${id}`}>')).toBe(true);
    expect(RAW_ANCHOR.test('<a href="https://wa.me/">')).toBe(false);
    expect(RAW_REDIRECT.test('redirect("/dashboard")')).toBe(true);
    expect(RAW_REDIRECT.test('redirect("/")')).toBe(false);
    expect(RAW_REDIRECT.test('redirect(await keepingPreview("/dashboard"))')).toBe(false);
    expect(RAW_ANCHOR.test('<a href="/privacy">')).toBe(false);
    expect(RAW_PUSH.test("router.push(`/series?id=${id}`)")).toBe(true);
    expect(RAW_PUSH.test("router.push(keep(`/series?id=${id}`))")).toBe(false);
  });

  it(
    "no console file builds an in-app address without the preview",
    () => {
      expect(offenders(), "each row is a link, redirect or push that drops ?stepper=1&build=1").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("TotalNote is excused only because the console's board hands it the preview", () => {
    const board = readSource("src/app/(app)/leaderboard/default-board.tsx");
    expect([...board.matchAll(/<OwnResultHeading\b[^>]*>/g)].map((m) => m[0])).toEqual([expect.stringContaining("carry={previewCarry}")]);
  });

  it("HELD only names files that still exist and still offend (the list only shrinks)", () => {
    const still = new Set<string>();
    for (const file of Object.keys(HELD)) {
      expect(ALL, `${file} is on HELD but is not a console file`).toContain(file);
      const src = readSource(file);
      if (RAW_LINK.test(src) || RAW_ANCHOR.test(src) || RAW_REDIRECT.test(src) || RAW_PUSH.test(src)) still.add(file);
    }
    expect([...still].sort(), "convert these and delete their HELD rows").toEqual(Object.keys(HELD).sort());
  });
});

describe("keepingPreviewIn, the one place a mode becomes an address", () => {
  it("keeps BOTH words of a build preview, the one word of a preview, and neither outside one", () => {
    expect(keepingPreviewIn("/stages", "build")).toBe("/stages?stepper=1&build=1");
    expect(keepingPreviewIn("/stages?round=r1#top", "build")).toBe("/stages?round=r1&stepper=1&build=1#top");
    expect(keepingPreviewIn("/stages", "preview")).toBe("/stages?stepper=1");
    expect(keepingPreviewIn("/stages", null)).toBe("/stages");
  });
  it("does not double an address that already carries it, and leaves what is not a room alone", () => {
    expect(keepingPreviewIn("/stages?stepper=1&build=1", "build")).toBe("/stages?stepper=1&build=1");
    expect(keepingPreviewIn("#places", "build")).toBe("#places");
    expect(keepingPreviewIn("mailto:a@example.invalid", "build")).toBe("mailto:a@example.invalid");
    expect(keepingPreviewIn("https://example.invalid/x", "build")).toBe("https://example.invalid/x");
  });
  it("never lets a preview flag ride on an address that leaves the site (`//host`, `/\\host`)", () => {
    for (const off of ["//example.invalid/x", "/\\example.invalid/x", "/\\/example.invalid", "//example.invalid?a=1#h"]) {
      expect(keepingPreviewIn(off, "build"), off).toBe(off);
      expect(keepingPreviewIn(off, "preview"), off).toBe(off);
    }
  });
  it("with no preview, every address comes back byte-identical", () => {
    const all = ["/stages", "/stages?round=r1&x=%20y", "/event#courses", "/a?b=1#c", "", "#places", "?q=1", "https://example.invalid/p?q=1#h", "mailto:a@example.invalid", "//example.invalid/x", "/\\example.invalid", "/stages?stepper=1&build=1"];
    for (const href of all) {
      expect(keepingPreviewIn(href, null), href).toBe(href);
      expect(keepingPreviewIn(href, undefined), href).toBe(href);
    }
  });
});

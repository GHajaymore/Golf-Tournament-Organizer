import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * CREATE OWNS NO ROUTE, AND FOUR DOORS DRAW IT (R5, the J1 ruling; Home since 20 Dec 2026).
 *
 * The one create (`CreateEvent`) is drawn by exactly four doors: the gate (`/choose`), Tournaments (`/tournaments`),
 * the questionnaire's door (`/new`) and Home (`/dashboard`) while nothing is on at the club. Each draws it only while the
 * Events screen is shown, and each keeps its own body for when it is not. A page that drew nothing BUT the create would be
 * one more route to it, and one more mount is one more place that decides what Create asks. This sweep holds both, read through `readSource` (comments stripped).
 */

const ROOT = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name) && !p.includes("__tests__")) out.push(p);
  }
  return out;
}

/** Every file that mounts the create, as `<CreateEvent`, comments stripped. */
export function createMounts(files: ReadonlyArray<{ file: string; src: string }>): string[] {
  return files.filter((f) => /<CreateEvent[\s>]/.test(f.src)).map((f) => f.file);
}

/** What a file imports as a value: a type import is erased. */
const valueImports = (src: string): string[] => [...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s*["']([^"']+)["']/gm)].map((m) => m[1]);

const FILES = walk(ROOT).map((p) => ({ file: relative(process.cwd(), p).split("\\").join("/"), src: readSource(relative(process.cwd(), p)) }));

describe("the one create is drawn by four doors and owns no route", () => {
  const mounts = createMounts(FILES);

  it("is mounted exactly four times: the gate, Tournaments, the questionnaire's door and Home", () => {
    expect(mounts.sort()).toEqual(["src/app/(app)/dashboard/page.tsx", "src/app/(app)/tournaments/page.tsx", "src/app/choose/page.tsx", "src/app/new/page.tsx"].sort());
  });

  it("CONTROL: a planted fifth mount is seen", () => {
    const planted = [...FILES, { file: "src/app/create/page.tsx", src: "export default function P() { return <CreateEvent door=\"gate\" />; }" }];
    expect(createMounts(planted)).toContain("src/app/create/page.tsx");
    expect(createMounts(planted)).toHaveLength(5);
  });

  it("CONTROL: the sweep reads real source (the four pages say what they draw)", () => {
    expect(FILES.length).toBeGreaterThan(500);
    for (const m of mounts) expect(FILES.find((f) => f.file === m)!.src.length).toBeGreaterThan(500);
  });

  it("no page.tsx draws only the create: each keeps its own body for when the screen is not shown", () => {
    const own: Record<string, RegExp> = {
      "src/app/choose/page.tsx": /<CreateFirstTournament[\s\n]/,
      "src/app/(app)/tournaments/page.tsx": /<EventSwitcher[\s\n]/,
      "src/app/new/page.tsx": /<SetupQuestions[\s\n]/,
      "src/app/(app)/dashboard/page.tsx": /<WhatsNext[\s\n]/,
    };
    for (const [file, body] of Object.entries(own)) {
      const src = FILES.find((f) => f.file === file)!.src;
      expect(src, `${file} lost the body it draws while the screen is off`).toMatch(body);
    }
  });

  it("each door draws it only while Events is shown (`screensShownFor`, never `mergesShown`)", () => {
    for (const m of mounts) {
      const src = FILES.find((f) => f.file === m)!.src;
      expect(src, `${m} does not ask whether Events is shown`).toMatch(/screensShownFor\(session\)\)\.has\("events"\)/);
      expect(src, `${m} asks the switch itself`).not.toContain("mergesShown");
    }
  });

  it("Home draws it only while nothing is on, for this club alone and never at its limit, and otherwise keeps a quiet way to Events", () => {
    const home = FILES.find((f) => f.file === "src/app/(app)/dashboard/page.tsx")!.src;
    // Who may: the club's own right to act, and the Events door open to them.
    expect(home).toMatch(/const mayCreate = !!home\?\.mayAct && doorsShutTo\(\["\/tournaments"\], session\.viewRole\)\.length === 0;/);
    expect(home).toMatch(/mayCreate && home\?\.nothingOn && \(await screensShownFor\(session\)\)\.has\("events"\)/);
    expect(home).toMatch(/filter\(\(c\) => c\.organizationId === home\.organizationId && !c\.limit\)/);
    expect(home).toMatch(/\{createHere\.length > 0 && \(\s*<section aria-label="Create tournament" data-new-tournament=""/);
    // Never both, and never neither: the way to Events is drawn whenever the form is not.
    expect(home).toMatch(/\{mayCreate && createHere\.length === 0 && \(\s*<Link className="btn btn-secondary" href="\/tournaments#new-tournament">/);
  });

  /**
   * WHAT EVERY ORGANIZER'S HOME DOWNLOADS (25 Dec 2026). Home draws the form only while nothing is on, and a client part a page imports
   * outright is in its scripts drawn or not: 29 KB more on every Home, on a phone at the course. So Home takes it from a file of its own,
   * and nothing else may bring the form itself in: any component that did would put it back on every page that draws that component.
   */
  it("Home takes the form in a file of its own, drawn by the server, and only the three pages that are there to make one import it outright", () => {
    const outright = FILES.filter((f) => valueImports(f.src).some((s) => /(^|\/)CreateEvent$/.test(s))).map((f) => f.file);
    expect(outright.sort()).toEqual(["src/app/(app)/tournaments/page.tsx", "src/app/choose/page.tsx", "src/app/new/page.tsx"]);
    const home = FILES.find((f) => f.file === "src/app/(app)/dashboard/page.tsx")!.src;
    expect(valueImports(home).filter((s) => /components\/create\//.test(s))).toEqual(["@/components/create/CreateEventLazy"]);

    const lazy = FILES.find((f) => f.file === "src/components/create/CreateEventLazy.tsx")!.src;
    expect(lazy.trimStart()).toMatch(/^"use client"/);
    expect(valueImports(lazy)).toEqual(["next/dynamic", "../LazyPanel"]);
    // Written inside the call, which is what lets the server name the file; and no `ssr` or `loading`: the first paint is the form.
    expect(lazy).toMatch(/export const CreateEvent = dynamic\(\(\) => orNeedsSignal\(\(\) => import\("\.\/CreateEvent"\)/);
    expect(lazy).not.toMatch(/\bssr\b|\bloading\b/);
  });

  it("the way to Events lands on the form: each of the two drawn there carries the address", () => {
    const own = FILES.find((f) => f.file === "src/components/EventSwitcher.tsx")!.src;
    const one = FILES.find((f) => f.file === "src/components/create/CreateEvent.tsx")!.src;
    expect(own).toContain('<div id="new-tournament"');
    expect(one).toContain('id={door === "events" ? "new-tournament" : undefined}');
  });

  it("the create's own file names no route and does not redirect on its own: it lands where it always has", () => {
    const src = FILES.find((f) => f.file === "src/components/create/CreateEvent.tsx")!.src;
    expect(src).toContain("landingAfterCreate(");
    expect(src).not.toMatch(/export default/);
  });
});

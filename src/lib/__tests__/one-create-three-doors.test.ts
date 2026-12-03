import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * CREATE OWNS NO ROUTE, AND THREE DOORS DRAW IT (R5, the J1 ruling).
 *
 * The one create (`CreateEvent`) is drawn by exactly three doors: the gate (`/choose`), Tournaments (`/tournaments`)
 * and the questionnaire's door (`/new`). Each draws it only while the Events screen is shown, and each keeps its own
 * body for when it is not. A page that drew nothing BUT the create would be a fourth route to it, and a fourth mount is
 * a fourth place that decides what Create asks. This sweep holds both, read through `readSource` (comments stripped).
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

const FILES = walk(ROOT).map((p) => ({ file: relative(process.cwd(), p).split("\\").join("/"), src: readSource(relative(process.cwd(), p)) }));

describe("the one create is drawn by three doors and owns no route", () => {
  const mounts = createMounts(FILES);

  it("is mounted exactly three times: the gate, Tournaments and the questionnaire's door", () => {
    expect(mounts.sort()).toEqual(["src/app/(app)/tournaments/page.tsx", "src/app/choose/page.tsx", "src/app/new/page.tsx"].sort());
  });

  it("CONTROL: a planted fourth mount is seen", () => {
    const planted = [...FILES, { file: "src/app/create/page.tsx", src: "export default function P() { return <CreateEvent door=\"gate\" />; }" }];
    expect(createMounts(planted)).toContain("src/app/create/page.tsx");
    expect(createMounts(planted)).toHaveLength(4);
  });

  it("CONTROL: the sweep reads real source (the three pages say what they draw)", () => {
    expect(FILES.length).toBeGreaterThan(500);
    for (const m of mounts) expect(FILES.find((f) => f.file === m)!.src.length).toBeGreaterThan(500);
  });

  it("no page.tsx draws only the create: each keeps its own body for when the screen is not shown", () => {
    const own: Record<string, RegExp> = {
      "src/app/choose/page.tsx": /<CreateFirstTournament[\s\n]/,
      "src/app/(app)/tournaments/page.tsx": /<EventSwitcher[\s\n]/,
      "src/app/new/page.tsx": /<SetupQuestions[\s\n]/,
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

  it("the create's own file names no route and does not redirect on its own: it lands where it always has", () => {
    const src = FILES.find((f) => f.file === "src/components/create/CreateEvent.tsx")!.src;
    expect(src).toContain("landingAfterCreate(");
    expect(src).not.toMatch(/export default/);
  });
});

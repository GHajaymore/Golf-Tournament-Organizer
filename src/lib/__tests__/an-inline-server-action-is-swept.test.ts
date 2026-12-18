import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { readSource } from "./source";

/**
 * AN INLINE SERVER ACTION IS SWEPT WHEREVER IT SITS IN `src` (13 Dec backlog).
 *
 * The action sweeps (`every-action-says-who-may-call-it`, `club-actions-check-the-role`, `audit-idor`) read the
 * exported actions of `src/app/actions`. A `"use server"` directive INSIDE a function body makes that function
 * a public endpoint too, in any file Next compiles: a page, a component, a library file. Such an action is
 * invisible to those sweeps, so this one looks in every `.ts` and `.tsx` under `src` (tests excepted) and asks
 * of each what they ask of an exported one: it must say who may call it, by a session or access check, or by
 * calling an action of `src/app/actions` (which carries its own, and is in `every-action-says-who-may-call-it`).
 *
 * No allowlist: an inline action that fails this wants a check in its body, not a line here.
 */

const SRC = join(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === "__tests__" || name === "node_modules") return [];
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [full] : [];
  });
}

interface Inline {
  file: string;
  body: string;
}

/** A directive that is indented sits inside a function; one at the left margin is the file's own. */
export function inlineActionsIn(file: string, src: string): Inline[] {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  const found: Inline[] = [];
  lines.forEach((line, i) => {
    const m = /^([ \t]+)["']use server["'];?\s*$/.exec(line);
    if (!m) return;
    const indent = m[1].length;
    const body: string[] = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() !== "" && l.length - l.trimStart().length < indent) break;
      body.push(l);
    }
    found.push({ file, body: body.join("\n") });
  });
  return found;
}

const ACTION_NAMES = readdirSync(join(SRC, "app", "actions"))
  .filter((f) => f.endsWith(".ts"))
  .flatMap((f) =>
    [...readSource("src", "app", "actions", f).matchAll(/export\s+async\s+function\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]),
  );

/** What the exported-action sweep accepts as "says who may call it", plus the actions that say it for you. */
const CHECKS = ["getSession(", "sessionOnScreen(", "sessionOrRefusal(", "requireEventSession(", "requireMembership(", "requireSession(", "getPlaySession(", "getGuestSession(", "getPlayerViewer(", "requireActor(", "isOwner(", "requireScoreEntry"];
const says = (body: string) =>
  CHECKS.some((c) => body.includes(c)) || ACTION_NAMES.some((n) => new RegExp(String.raw`\b${n}\(`).test(body));

const ALL = sourceFiles(SRC).flatMap((f) => inlineActionsIn(relative(process.cwd(), f).replace(/\\/g, "/"), readSource(relative(process.cwd(), f))));

describe("an inline server action says who may call it", () => {
  it("every inline action, in any source directory, carries a check or calls one that does", () => {
    const silent = ALL.filter((a) => !says(a.body)).map((a) => a.file);
    expect(silent, "an inline `\"use server\"` with no session or access check in its body").toEqual([]);
  });

  it("CONTROL: the sweep reads every directory, and its detector finds an inline action in a source it is given", () => {
    // No page holds an inline action now (openTournament moved into actions/auth.ts), so the detector is shown
    // one in a fixture string: the same function the sweep runs over every file under src.
    expect(sourceFiles(SRC).length).toBeGreaterThan(500);
    const found = inlineActionsIn(
      "src/app/(player)/fixture/page.tsx",
      ["export default function P() {", "  async function go() {", '    "use server";', "    await requireSession();", "  }", "}"].join("\n"),
    );
    expect(found.map((a) => a.file)).toEqual(["src/app/(player)/fixture/page.tsx"]);
    expect(found[0].body).toContain("requireSession(");
  });

  it("CONTROL: an inline action with no check is seen, and one that calls an action is not", () => {
    const [bare] = inlineActionsIn(
      "x.tsx",
      ["export function C() {", "  async function wipe() {", '    "use server";', "    await prisma.event.deleteMany({});", "  }", "}"].join("\n"),
    );
    expect(says(bare.body)).toBe(false);
    const [safe] = inlineActionsIn(
      "x.tsx",
      ["async function open(f: FormData) {", '  "use server";', "  await enterTournament(String(f.get('e')), 'board');", "}"].join("\n"),
    );
    expect(says(safe.body)).toBe(true);
  });
});

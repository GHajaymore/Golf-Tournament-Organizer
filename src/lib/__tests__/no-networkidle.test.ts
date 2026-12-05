import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { readSource } from "./source";

/**
 * NO `networkidle` IN THE BROWSER TESTS (backlog B108).
 *
 * `page.waitForLoadState("networkidle")` (and `goto(..., { waitUntil: "networkidle" })`) hangs in this app: the
 * service worker (sw.js) keeps the network busy, so it never settles, and the wait eats the test's whole timeout
 * before the next expect runs with nothing left. On 23 Nov 2026 it failed four CI jobs (R8a named-side-bet, R7
 * members, R7 tournament-access, R12 match-results). Part 1 (#1229) refused NEW uses with a ratchet; batches 1-10
 * took the count from 420 to 115; part 2 (5 Dec 2026) took out every use left in a file no open PR edits.
 *
 * Wait instead for the state the next step needs: a named heading or the row it reads, the URL, the control it
 * presses being React's (`controlLive` / `pageLive` in `e2e/live.ts`), or, for a spec that weighs the wire, every
 * request the page started having arrived (`wireLedger` in the same file). Never `waitForTimeout` instead.
 *
 * Every `.ts` and `.mjs` file under `e2e/` is read through `readSource` (comments stripped), so a comment saying why
 * a spec does not use it counts for nothing, and a string does.
 */

const E2E = join(process.cwd(), "e2e");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? sourceFiles(p) : /\.(ts|mjs)$/.test(e.name) ? [p] : [];
  });
}

/**
 * The ONLY files that may still hold it, each because an open pull request edits that file and this part could not
 * touch it without colliding at merge (STANDARDS b). Exact counts: a use converted lowers its number (and the line
 * goes at 0), a use added fails. Never add a file here; convert the waits once the PR named has merged.
 */
export const DEFERRED: Readonly<Record<string, { uses: number; pr: number }>> = {
  "e2e/access.spec.ts": { uses: 2, pr: 1355 },
  "e2e/account.spec.ts": { uses: 4, pr: 1374 },
  "e2e/club-staff.spec.ts": { uses: 3, pr: 1355 },
  "e2e/landing-legible.spec.ts": { uses: 2, pr: 1369 },
  "e2e/layout.spec.ts": { uses: 12, pr: 1374 },
  "e2e/legible.spec.ts": { uses: 3, pr: 1351 },
  "e2e/tournament-access.spec.ts": { uses: 3, pr: 1360 },
};

/** How many times `networkidle` appears in code (comments already stripped). */
export function networkidleUses(src: string): number {
  return src.match(/networkidle/g)?.length ?? 0;
}

const files = sourceFiles(E2E);
const uses = new Map(
  files.map((f) => {
    const rel = relative(process.cwd(), f).replace(/\\/g, "/");
    return [rel, networkidleUses(readSource(rel))] as const;
  }),
);

describe("no networkidle in e2e (the service worker keeps the network busy)", () => {
  it("reads every spec and helper, .mjs included (a broken reader would pass on none)", () => {
    expect(files.length).toBeGreaterThan(300);
    expect([...uses.keys()]).toContain("e2e/scenarios/kit.mjs");
    expect([...uses.keys()]).toContain("e2e/coverage.ts");
  });

  it("CONTROL: a planted use is counted, in a wait and in a goto, and a comment is not", () => {
    expect(networkidleUses(`await page.waitForLoadState("networkidle").catch(() => {});`)).toBe(1);
    expect(networkidleUses(`await pub.goto(path, { waitUntil: "networkidle" });`)).toBe(1);
    // Through the same reader the sweep uses: a file whose only mention is a comment holds none.
    expect(networkidleUses(readSource("e2e", "save-settled.ts"))).toBe(0);
  });

  it("no file holds networkidle unless it is DEFERRED behind an open pull request", () => {
    const bad = [...uses].filter(([name, n]) => n > 0 && !(name in DEFERRED)).map(([name, n]) => `${name}: ${n}`);
    expect(bad, "wait on the state the next step needs (a named heading, the URL, controlLive/pageLive in e2e/live.ts), never networkidle").toEqual([]);
  });

  it("DEFERRED is exact and only shrinks: each file holds just the uses it names, and names the PR it waits for", () => {
    expect(Object.keys(DEFERRED).length, "never add a file: convert its waits instead").toBeLessThanOrEqual(7);
    for (const [name, { uses: allowed, pr }] of Object.entries(DEFERRED)) {
      expect(pr, `${name} names no pull request`).toBeGreaterThan(1000);
      expect(uses.get(name), `${name} holds a different number of networkidle waits than DEFERRED says: lower its line (delete it at 0), never raise it`).toBe(allowed);
    }
  });
});

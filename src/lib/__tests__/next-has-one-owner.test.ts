import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_CELLS, TODAY, day } from "../domain/__tests__/event-next-fixtures";
import { eventNext } from "../domain/event-next";
import { readSource } from "./source";

/**
 * "WHAT IS NEXT" HAS ONE OWNER (navigation slice S1; CLAUDE.md, "One rule, one place").
 *
 * `eventNext` (`domain/event-next.ts`) is the one function that says what an event's next job is. Every surface
 * will READ it. This sweep refuses a second computation:
 *
 *   - no file under `src/app`, `src/components` or `src/lib/services` reads the machine's `.nextAction`;
 *   - none calls `tournamentJob(`, `openTournamentJob(` or `lifecycleTrack(`;
 *   - none spells an act's words ("Launch tournament", "Make results final", "Publish to players") itself;
 *
 * except the files in `LEGACY_NEXT_READERS`, each with the slice that retires it. The list may only SHRINK: a
 * listed file that no longer reads fails with "remove it from the list". It is empty after S6.
 *
 * The status-moving actions (`src/app/actions`) are the machine's own doors and are outside the sweep, as are
 * tests.
 */

const ROOTS = ["src/app", "src/components", "src/lib/services"];
const EXEMPT = (rel: string) => rel.startsWith("src/app/actions/") || /__tests__|\.test\./.test(rel);

const MATCHERS = {
  nextAction: /\.nextAction\b/,
  jobCall: /\b(?:tournamentJob|openTournamentJob|lifecycleTrack)\(/,
  actWords: /Launch tournament|Make results final|Publish to players/,
} as const;
type Kind = keyof typeof MATCHERS;

/** What a source text reads, as kinds. Pure, so the control can feed it a planted string. */
export function readsOf(source: string): Kind[] {
  return (Object.keys(MATCHERS) as Kind[]).filter((k) => MATCHERS[k].test(source));
}

/** Every file that still reads "next" its own way today, and the slice that retires it (the plan, nav-decision section 7). */
const LEGACY_NEXT_READERS: Record<string, string> = {
  "src/app/(app)/dashboard/page.tsx": "S6",
  "src/app/(app)/foursomes/page.tsx": "S4",
  "src/app/(app)/reports/page.tsx": "S5",
  "src/components/LifecycleBar.tsx": "S6",
  "src/components/launch/LaunchConfirm.tsx": "S4",
  "src/lib/services/launch-shell.ts": "S4",
  "src/lib/services/whats-next.ts": "S6",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function sweep(): Map<string, Kind[]> {
  const root = process.cwd();
  const found = new Map<string, Kind[]>();
  for (const r of ROOTS) {
    for (const abs of walk(join(root, r))) {
      const rel = relative(root, abs).split("\\").join("/");
      if (EXEMPT(rel)) continue;
      const kinds = readsOf(readSource(...rel.split("/")));
      if (kinds.length > 0) found.set(rel, kinds);
    }
  }
  return found;
}

describe("what is next has one owner", () => {
  const found = sweep();

  it("no file outside the legacy list works 'next' out its own way", () => {
    const strays = [...found.entries()].filter(([f]) => !(f in LEGACY_NEXT_READERS)).map(([f, k]) => `${f}: ${k.join(", ")}`);
    expect(strays, "read eventNext (domain/event-next.ts) instead").toEqual([]);
  });

  it("the legacy list only shrinks: a listed file that no longer reads is removed from it", () => {
    const gone = Object.keys(LEGACY_NEXT_READERS).filter((f) => !found.has(f));
    expect(gone, "remove these from LEGACY_NEXT_READERS").toEqual([]);
  });

  it("every legacy reader names the slice that retires it", () => {
    for (const [f, slice] of Object.entries(LEGACY_NEXT_READERS)) expect(slice, f).toMatch(/^S[2-6]$/);
  });

  it("CONTROL: the sweep sees the known readers on today's code, so a sweep that finds nothing is red", () => {
    expect(found.size).toBeGreaterThanOrEqual(Object.keys(LEGACY_NEXT_READERS).length);
    expect(found.get("src/lib/services/launch-shell.ts")).toBeDefined();
    expect(found.has("src/app/(app)/layout.tsx"), "S2: the layout reads eventNext only").toBe(false);
    expect(found.get("src/components/LifecycleBar.tsx")).toContain("nextAction");
    expect(found.get("src/components/launch/LaunchConfirm.tsx")).toContain("actWords");
  });

  it("CONTROL: the matchers catch a planted second copy, and not a comment about one", () => {
    expect(readsOf("const a = status.nextAction;")).toEqual(["nextAction"]);
    expect(readsOf("const j = await openTournamentJob(id, today);")).toEqual(["jobCall"]);
    expect(readsOf('<button>Publish to players</button>')).toEqual(["actWords"]);
    expect(readsOf("// status.nextAction and tournamentJob( are read by eventNext")).toEqual(["nextAction", "jobCall"]); // raw text: it is readSource that strips comments
    expect(readsOf("const next = eventNext(input);")).toEqual([]);
  });

  it("CONTROL: readSource drops the comment before the matchers see it", () => {
    // src/components/LifecycleBar.tsx holds "Make results final" in a comment and in code; a file whose only mention is a comment is clean (LifecycleStepper names them in its header only).
    const stripped = readSource("src", "components", "LifecycleStepper.tsx");
    expect(stripped).not.toMatch(/lifecycleTrack\(status, tournamentJob/);
  });
});

describe("no job button or link points at the page it is drawn on (NAV-6)", () => {
  it("the Now is drawn on the event home, so no go door of any cell goes to the home", () => {
    for (const c of ALL_CELLS) {
      const n = eventNext({ status: c.status, facts: c.next, today: TODAY, day })!;
      if (n.job.door.kind === "go") {
        expect(n.job.door.href.split(/[?#]/)[0], `${c.family} ${c.phase}`).not.toBe("/dashboard");
        // and a go door is drawn only off its room: it is the Now stop's own room or the interrupt's.
      }
    }
  });
});

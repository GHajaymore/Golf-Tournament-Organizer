import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { ACT_WORDS, PHASE_WORDS, eventNext } from "../event-next";
import { LAUNCH_WORDS } from "../launch-words";
import { ALL_CELLS, TODAY, day } from "./event-next-fixtures";
import { readSource } from "../../__tests__/source";

/**
 * LAUNCH WORDS AGREE (Golf Product Lead, 7 Dec 2026).
 *
 * Until the one-press "Publish" (S4) merges, every surface that names the last set-up step says "Launch tournament":
 * the track's last stop, the Now line, the What's next line, the status card's button, the primary button and the
 * dialog. The words live in `launch-words.ts`; this holds each surface to them, by reading what the machines SAY
 * (every cell of the grid) and by refusing a second spelling in the code that draws them.
 */
const cells = ALL_CELLS.map((c) => ({ c, n: eventNext({ status: c.status, facts: c.next, today: TODAY, day }) }));

describe("the machines say the one word", () => {
  it("the act is Launch tournament, and the publish act is that act", () => {
    expect(LAUNCH_WORDS.act).toBe("Launch tournament");
    expect(ACT_WORDS.publish).toBe(LAUNCH_WORDS.act);
  });

  it("the phase chip and the home title say Ready to launch, not Ready to publish", () => {
    expect(PHASE_WORDS.ready).toBe(LAUNCH_WORDS.phase);
    const ready = cells.filter(({ c }) => c.phase === "ready");
    expect(ready.length).toBeGreaterThan(0);
    for (const { c, n } of ready) expect(n?.phaseWord, `${c.family} ready`).toBe("Ready to launch");
  });

  it("the status card's launch button says it, in every cell that offers one", () => {
    const launches = ALL_CELLS.filter((c) => c.status.nextAction?.kind === "launch");
    expect(launches.length).toBeGreaterThan(0);
    for (const c of launches) expect(c.status.nextAction!.label, `${c.family} ${c.phase}`).toBe(LAUNCH_WORDS.act);
  });

  it("the track's last stop and the Now / What's next line say it", () => {
    let stops = 0;
    let jobs = 0;
    for (const { c, n } of cells) {
      const last = n?.stops.find((s) => s.key === "setup-publish");
      if (last) {
        stops++;
        expect(last.label, `${c.family} ${c.phase} stop`).toBe(LAUNCH_WORDS.act);
      }
      if (n?.job.key === "publish") {
        jobs++;
        expect(n.job.action, `${c.family} ${c.phase} action`).toBe(LAUNCH_WORDS.act);
        const said = [n.job.text, n.job.refusal ?? ""].join(" ");
        expect(said, `${c.family} ${c.phase} text`).not.toMatch(/publish/i);
      }
    }
    expect(stops).toBeGreaterThan(0);
    expect(jobs).toBeGreaterThan(0);
  });
});

/** Code that DRAWS a surface (comments stripped): never the old words, and the act spelled only in `launch-words.ts`. */
const ROOTS = ["src/app", "src/components", "src/lib"];
const own = (rel: string) => /__tests__|\.test\./.test(rel) || /^src\/lib\/guide/.test(rel);
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}
const files = ROOTS.flatMap((r) => walk(join(process.cwd(), r)))
  .map((abs) => relative(process.cwd(), abs).split("\\").join("/"))
  .filter((rel) => !own(rel));

/** Pure, so the control can feed it a planted string. */
export function wrongSpellings(source: string): string[] {
  return [/Publish to players/, /Ready to publish/, /Publishing is refused/, /Launch tournament/, /Ready to launch/]
    .filter((re) => re.test(source))
    .map(String);
}

describe("no surface spells the step its own way", () => {
  it("the sweep reads the files", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain("src/lib/domain/launch-words.ts");
  });

  it("control: a planted old spelling is caught", () => {
    expect(wrongSpellings('const x = "Publish to players";')).not.toEqual([]);
    expect(wrongSpellings("<button>Launch tournament</button>")).not.toEqual([]);
    expect(wrongSpellings("<Icon name=\"x\" /> Launch tournament")).not.toEqual([]);
    expect(wrongSpellings("const s = `Ready to launch — ${n} done`;")).not.toEqual([]);
    expect(wrongSpellings("<button>{LAUNCH_WORDS.act}</button>")).toEqual([]);
  });

  it("no file outside launch-words.ts types the old or the new words", () => {
    const bad = files
      .filter((rel) => rel !== "src/lib/domain/launch-words.ts")
      .map((rel) => ({ rel, found: wrongSpellings(readSource(...rel.split("/"))) }))
      .filter((x) => x.found.length > 0);
    expect(bad).toEqual([]);
  });

  it("the guide's prose (outside the sweep: it names the button in [[ ]]) never says the old words, and takes the chip's word from the one place", () => {
    for (const rel of ["src/lib/guide-steps.ts", "src/lib/guide/redesign/home.ts"]) {
      const src = readSource(...rel.split("/"));
      expect(src, rel).not.toMatch(/Publish to players|Ready to publish/);
    }
    expect(readSource("src", "lib", "guide-steps.ts")).toContain("LAUNCH_WORDS.phase");
  });

  it("the setup rail's chip reads the one place", () => {
    expect(readSource("src", "components", "SetupFlowRail.tsx")).toContain("LAUNCH_WORDS.phase");
  });

  it("the dialog's button and the card's button read the one place", () => {
    expect(readSource("src", "components", "launch", "LaunchConfirm.tsx")).toContain("LAUNCH_WORDS.act");
    expect(readSource("src", "lib", "domain", "tournament-status.ts")).toContain("LAUNCH_WORDS.act");
    expect(readSource("src", "lib", "domain", "event-next.ts")).toContain("LAUNCH_WORDS");
  });
});

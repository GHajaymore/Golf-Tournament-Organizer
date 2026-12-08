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

/**
 * Code that DRAWS a surface (comments stripped): never the old words, and the act spelled only in `launch-words.ts`.
 * The guide is a surface too, and is swept like the rest: only its `[[ ]]` button links and the dormant
 * `STEPPER_GUIDE` are taken out first (`guideProse`), nothing else.
 */
const ROOTS = ["src/app", "src/components", "src/lib"];
const own = (rel: string) => /__tests__|\.test\./.test(rel);
const isGuide = (rel: string) => /^src\/lib\/guide/.test(rel);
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

/**
 * A guide file as the sweep reads it. Two things come out, and only two:
 * - a `[[Label]]` button link: `guide-steps.test.ts` (PINNED) ties each to the code that draws the button, so a
 *   renamed act turns it red there;
 * - the `STEPPER_GUIDE` initializer: dormant behind `LIFECYCLE_STEPPER_ON` (Golf Product Lead), its words wait for
 *   the stepper. The pattern ends at the first unescaped quote, so it can never swallow the prose after it.
 */
const STEPPER_GUIDE_INIT = /export const STEPPER_GUIDE =\s*"(?:[^"\\\n]|\\.)*";/;
export function guideProse(source: string): string {
  return source.replace(STEPPER_GUIDE_INIT, "").replace(/\[\[[^\]\n]*\]\]/g, "");
}

/** Every file as the sweep reads it: comments stripped, and a guide file through `guideProse`. */
const swept = (rel: string) => {
  const src = readSource(...rel.split("/"));
  return isGuide(rel) ? guideProse(src) : src;
};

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

  it("no file outside launch-words.ts types the old or the new words, the guide included", () => {
    const bad = files
      .filter((rel) => rel !== "src/lib/domain/launch-words.ts")
      .map((rel) => ({ rel, found: wrongSpellings(swept(rel)) }))
      .filter((x) => x.found.length > 0);
    expect(bad).toEqual([]);
  });

  it("the sweep reads EVERY guide file, not two", () => {
    const guides = files.filter(isGuide);
    expect(guides).toEqual(expect.arrayContaining(["src/lib/guide-steps.ts", "src/lib/guide-search.ts", "src/lib/guide/redesign/home.ts", "src/lib/guide/redesign/event.ts"]));
    const redesign = readdirSync(join(process.cwd(), "src", "lib", "guide", "redesign")).filter((n) => /\.ts$/.test(n));
    expect(guides.filter((g) => g.startsWith("src/lib/guide/redesign/")).length).toBe(redesign.length);
  });

  it("control: the guide's strip takes out the [[ ]] links and the dormant stepper, and leaves every typed word in", () => {
    expect(wrongSpellings(guideProse('"Press [[Launch tournament]]. Setup locks."'))).toEqual([]);
    expect(wrongSpellings(guideProse('export const STEPPER_GUIDE =\n  "the button: **Launch tournament** while setting up";'))).toEqual([]);
    expect(wrongSpellings(guideProse('"Press [[Launch tournament]]; the bar reads **Ready to launch**."'))).toEqual(["/Ready to launch/"]);
    expect(wrongSpellings(guideProse('"the button is still **Launch tournament**"'))).toEqual(["/Launch tournament/"]);
    expect(wrongSpellings(guideProse("text: `phase (**Setting up**, **Ready to publish**)`"))).toEqual(["/Ready to publish/"]);
    expect(
      wrongSpellings(guideProse('export const STEPPER_GUIDE =\n  "**Launch tournament**";\nconst next = "**Ready to launch**";')),
    ).toEqual(["/Ready to launch/"]);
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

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
 * The guide is a surface too, and is swept like the rest: only the dormant `STEPPER_GUIDE` is taken out first
 * (`guideProse`), nothing else, not even a `[[ ]]` button link.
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

/**
 * Pure, so the control can feed it a planted string. In ANY case ("· ready to launch" is the same words as the chip) and
 * across ANY run of whitespace, a line break included (Prettier wraps long JSX text between two words).
 */
export function wrongSpellings(source: string): string[] {
  return [/publish\s+to\s+players/i, /ready\s+to\s+publish/i, /publishing\s+is\s+refused/i, /launch\s+tournament/i, /ready\s+to\s+launch/i]
    .filter((re) => re.test(source))
    .map(String);
}

/**
 * A guide file as the sweep reads it. One thing comes out, and only one: the `STEPPER_GUIDE` initializer, dormant
 * behind `LIFECYCLE_STEPPER_ON` (Golf Product Lead), whose words wait for the stepper. The pattern ends at the first
 * unescaped quote, so it can never swallow the prose after it. A `[[ ]]` button link is NOT taken out: PINNED in
 * `guide-steps.test.ts` reads `GUIDE_STEPS` only, so a link elsewhere is tied by nothing but this sweep, and every
 * link that names the step is written `[[${LAUNCH_WORDS.act}]]`.
 */
const STEPPER_GUIDE_INIT = /export const STEPPER_GUIDE =\s*"(?:[^"\\\n]|\\.)*";/;
export function guideProse(source: string): string {
  return source.replace(STEPPER_GUIDE_INIT, "");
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

  it("control: the words in another case, or wrapped across lines, are caught too", () => {
    expect(wrongSpellings('const s = "Starts Sat 25 Oct · ready to launch";')).toEqual(["/ready\\s+to\\s+launch/i"]);
    expect(wrongSpellings("<span>\n  Launch\n  tournament</span>")).toEqual(["/launch\\s+tournament/i"]);
    expect(wrongSpellings("<p>\n  Ready to\n  publish\n</p>")).toEqual(["/ready\\s+to\\s+publish/i"]);
    expect(wrongSpellings("text: ` · ${LAUNCH_WORDS.phase.toLowerCase()}`")).toEqual([]);
    expect(wrongSpellings("launchTournament(id); const readyToLaunch = true;")).toEqual([]);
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

  it("control: the guide's strip takes out the dormant stepper only; a typed [[ ]] link and every typed word stay in", () => {
    expect(wrongSpellings(guideProse("`Press [[${LAUNCH_WORDS.act}]]. Setup locks.`"))).toEqual([]);
    expect(wrongSpellings(guideProse('export const STEPPER_GUIDE =\n  "the button: **Launch tournament** while setting up";'))).toEqual([]);
    expect(wrongSpellings(guideProse('"Press [[Launch tournament]]. Setup locks."'))).toEqual(["/launch\\s+tournament/i"]);
    expect(wrongSpellings(guideProse('"Press [[Ready to publish]] when it is."'))).toEqual(["/ready\\s+to\\s+publish/i"]);
    expect(wrongSpellings(guideProse('"the bar reads **Ready to launch**."'))).toEqual(["/ready\\s+to\\s+launch/i"]);
    expect(wrongSpellings(guideProse('"the button is still **Launch tournament**"'))).toEqual(["/launch\\s+tournament/i"]);
    expect(wrongSpellings(guideProse("text: `phase (**Setting up**, **Ready to publish**)`"))).toEqual(["/ready\\s+to\\s+publish/i"]);
    expect(
      wrongSpellings(guideProse('export const STEPPER_GUIDE =\n  "**Launch tournament**";\nconst next = "**Ready to launch**";')),
    ).toEqual(["/ready\\s+to\\s+launch/i"]);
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

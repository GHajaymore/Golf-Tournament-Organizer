import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readSource, readVerbatim } from "./source";
// Plain JavaScript on purpose, as in qa-framework.test.ts: the pipeline runs on a bare runner.
import { ABROAD, ARITHMETIC, ARITHMETIC_KEEPS_THREE_ROUNDS, CRAWL_PARTS, SCHEDULES, crawlNeeded, layersFor, longestFirst, partsFor, roundPlan, targetLine, tierOf, typicalMinutes } from "../../../scripts/qa/layers.mjs";
import { ARITHMETIC_CORE } from "../../../scripts/qa/mutation-ratchet.mjs";
import { ACCOUNT_JOBS, CAP_FALLBACK, RESERVED, SHARED, countRounds, roundCap } from "../../../scripts/qa/round-cap.mjs";
import { activeEntries, quarantineProblems, quarantinedBy, readQuarantine } from "../../../scripts/qa/quarantine.mjs";
import { infraReason } from "../../../scripts/qa/infra.mjs";
import { ROUNDS_AT_ONCE, cleanNightlyShas, commitsWaiting, decideDeploy, mustSucceed, nightlyNeeded, nightlyWait, nudgeNightly } from "../../../scripts/qa/deploy-rules.mjs";
import { AREAS } from "../../../scripts/qa/specs-by-area.mjs";

/**
 * THE TESTING PIPELINE THE PANEL DECIDED ON 2026-10-23 (docs/testing-panel-2026-10-23.md),
 * held to its own words. `qa-framework.test.ts` holds what a round IS; this holds which round
 * a change gets, when the nightly and the weekly run what, what counts as the machine's fault,
 * what quarantine means, and when the deploy job lets a commit through.
 */
const at = (p: string) => join(process.cwd(), p);
type Layer = { key: string; when: string[] };
type Part = { id: string; layer: string; args: string };

describe("rounds by tier (item A)", () => {
  it("tests, words and the front door need no round", () => {
    for (const files of [["e2e/members.spec.ts"], ["docs/testing.md", "CLAUDE.md"], ["src/app/page.tsx", "src/lib/landing/home-styles.ts"]]) {
      expect(roundPlan(files).rounds, files.join(", ")).toBe(0);
      expect(roundPlan(files).nightly).toBe(false);
    }
    expect(roundPlan([]).rounds).toBe(0);
  });

  it("function in one area needs ONE round of three countries, and (since 2026-11-01) the nightly before production", () => {
    const p = roundPlan(["src/components/RosterClient.tsx"]);
    expect([p.tier, p.rounds, p.countries, p.nightly]).toEqual(["function", 1, "trio", true]);
  });

  it("core needs ONE round of all six countries, and the nightly before production", () => {
    const p = roundPlan(["src/app/globals.css", "docs/testing.md"]);
    expect([p.tier, p.rounds, p.countries, p.nightly, p.crawl]).toEqual(["core", 1, "all", true, true]);
  });

  it("money or handicap arithmetic keeps THREE rounds while the switch says so", () => {
    expect(ARITHMETIC_KEEPS_THREE_ROUNDS).toBe(true);
    for (const file of ["src/lib/domain/handicap.ts", "src/lib/domain/money.ts", "src/lib/domain/skins.ts"]) {
      const p = roundPlan([file]);
      expect([p.rounds, p.countries, p.nightly], file).toEqual([3, "all", true]);
      expect(p.arithmetic).toEqual([file]);
    }
    // CONTROL: a core file that is not arithmetic is one round.
    expect(roundPlan(["src/lib/auth.ts"]).rounds).toBe(1);
  });

  it("every file that works strokes received, a course or playing handicap, an allowance or a net score keeps THREE rounds", () => {
    // PR 1511 (which hole numbers receive strokes in a nine played twice) was told ONE round: these two were not listed.
    const worksStrokes = [
      "src/lib/domain/hole-number.ts",
      "src/lib/services/course-resolution.ts",
      "src/lib/domain/team.ts",
      "src/lib/domain/pick-up-mark.ts", // was this hole picked up (A063)
      "src/lib/domain/phone-card.ts", // the figure and the mark in one value, on every card screen
      "src/lib/domain/match.ts",
      "src/lib/domain/stroke-agg.ts",
      "src/lib/domain/stroke-countback.ts",
      "src/lib/domain/figure-working.ts",
      "src/lib/domain/handicap-record.ts",
      // The club handicap record's other halves: each alone was told ONE round (#1765).
      "src/lib/services/handicap-card.ts",
      "src/lib/services/handicap-record.ts",
      "src/lib/domain/handicap-feed.ts",
      "src/lib/domain/tee-index.ts",
      "src/lib/domain/tee-par.ts",
      "src/lib/services/match-card.ts",
      "src/lib/services/tournament.ts",
      "src/lib/services/cup.ts",
      "src/lib/services/side-in-round.ts",
      // League and series points: pairingPoints, meetingPoints, seriesStandings (the #1503 gate found these listed nowhere).
      "src/lib/domain/league-meeting.ts",
      "src/lib/domain/series.ts",
      "src/lib/domain/team-match-standings.ts",
      "src/lib/services/league.ts",
      "src/lib/services/series.ts",
    ];
    for (const file of worksStrokes) {
      const p = roundPlan([file]);
      expect([p.rounds, p.countries, p.nightly], file).toEqual([3, "all", true]);
      expect(p.arithmetic, file).toEqual([file]);
    }
    // CONTROL: a parser of a printed card does no arithmetic on strokes; it stays one round.
    expect(roundPlan(["src/lib/domain/scorecard-parse.ts"]).rounds).toBe(1);
  });

  it("the knockout's finishing places keep THREE rounds: prizes and season points are paid on them", () => {
    const p = roundPlan(["src/lib/domain/bracket.ts"]);
    expect([p.rounds, p.countries, p.nightly, p.arithmetic]).toEqual([3, "all", true, ["src/lib/domain/bracket.ts"]]);
    // CONTROL: its neighbour that only names the draw's boards places nobody.
    expect(roundPlan(["src/lib/domain/bracket-board-words.ts"]).arithmetic).toEqual([]);
  });

  it("every arithmetic file exists and is core — a rename cannot quietly drop it to one round", () => {
    for (const file of ARITHMETIC) {
      expect(existsSync(at(file)), file).toBe(true);
      expect(tierOf(file), file).toBe("core");
    }
  });

  it("every module the mutation ratchet holds as arithmetic is in ARITHMETIC — a change to it is three rounds, not one", () => {
    for (const file of ARITHMETIC_CORE as string[]) {
      expect(ARITHMETIC, file).toContain(file);
      expect(roundPlan([file]).rounds, file).toBe(3);
    }
  });

  it("all six countries in one round is a few more parts, not three repeats", () => {
    const trio = partsFor(1, { schedule: "pr" }) as Part[];
    const all = partsFor(1, { schedule: "pr", countries: "all" }) as Part[];
    // Each place is two parts: its walk (`abroad-`) and the standard set-up proof (`proof-`).
    expect(all.length - trio.length).toBe(2 * (ABROAD.flat().length - ABROAD[0].length));
    const abroad = new Set(all.filter((p) => p.layer.startsWith("abroad-")).map((p) => p.layer));
    expect(abroad.size).toBe(6);
    // Everything else is the same parts, once.
    const place = (p: Part) => p.layer.startsWith("abroad-") || (p.layer.startsWith("proof-") && p.layer !== "proof-elsewhere");
    expect(all.filter((p) => !place(p)).map((p) => p.id)).toEqual(trio.filter((p) => !place(p)).map((p) => p.id));
  });
});

describe("targeted rounds (2026-11-01: specs-by-area.mjs)", () => {
  it("a change inside one area is targeted at it, with its specs, scenarios and the crawl — and waits for the nightly", () => {
    const p = roundPlan(["src/components/BracketReports.tsx", "e2e/bracket-sections.spec.ts", "src/lib/__tests__/qa-pipeline.test.ts", "docs/testing.md"]);
    expect([p.tier, p.rounds, p.target?.area, p.crawl, p.nightly]).toEqual(["function", 1, "bracket", true, true]);
    expect(p.target?.scenarios).toEqual(["e"]);
    // An area whose specs read days visits all six, as the bracket's do since 24 Dec 2026 (the club's time beside a report).
    expect(p.countries).toBe("all");
    expect(roundPlan(["src/components/print/PrintPages.tsx"]).countries).toBe("all");
    // CONTROL: one whose specs read none visits the three that round's number picks.
    const interest = roundPlan(["src/components/InterestForm.tsx"]);
    expect([interest.target?.area, interest.countries]).toEqual(["interest", "trio"]);
  });

  it("FAIL-SAFE: anything not plainly in one area is today's full round, and says which file", () => {
    const full = (files: string[]) => {
      const p = roundPlan(files);
      expect(p.target, files.join(", ")).toBeNull();
      return p;
    };
    // core, money, the schema, the workflows, the framework, an e2e helper, package files, two areas, an unnamed screen
    expect(full(["src/components/BracketReports.tsx", "prisma/schema.prisma"]).tier).toBe("core");
    expect(full(["src/components/BracketReports.tsx", "src/lib/domain/money.ts"]).rounds).toBe(3);
    expect(full(["src/components/BracketReports.tsx", ".github/workflows/round.yml"]).fullBecause).toContain(".github/workflows/round.yml");
    expect(full(["src/components/BracketReports.tsx", "scripts/qa/layers.mjs"]).fullBecause).toContain("scripts/qa/layers.mjs");
    expect(full(["src/components/BracketReports.tsx", "e2e/fixture.mjs"]).fullBecause).toContain("e2e/fixture.mjs");
    expect(full(["src/components/BracketReports.tsx", "package.json"]).tier).toBe("core");
    expect(full(["src/components/BracketReports.tsx", "src/app/owner/page.tsx"]).fullBecause).toContain("more than one area");
    expect(full(["src/components/RosterClient.tsx"]).fullBecause).toContain("in no area");
    expect(full(["src/components/BracketReports.tsx", "e2e/print-kit.spec.ts"]).fullBecause).toContain("more than one area");
    expect(full(["src/components/BracketReports.tsx", "src/app/page.tsx"]).fullBecause).toContain("front door");
    // A full function round is the round it got before targeting existed (and, since 2026-11-01, waits for the nightly).
    expect(full(["src/components/RosterClient.tsx"])).toMatchObject({ tier: "function", rounds: 1, countries: "trio", nightly: true });
    // Swept out of their areas for being imported from outside them (#982 review): full rounds.
    for (const shared of ["src/components/BracketClient.tsx", "src/components/BracketFlights.tsx", "src/lib/services/messaging.ts", "src/lib/services/waitlist.ts", "src/components/CommentaryFeed.tsx", "src/lib/services/event-report.ts", "src/lib/bracket-visibility.ts"]) {
      expect(full([shared]).fullBecause, shared).toContain("in no area");
    }
    expect(tierOf("src/lib/owner.ts")).toBe("core");
  });

  it("a targeted round is a change's round only: the nightly and the weekly are never cut", () => {
    expect(() => layersFor(1, { schedule: "nightly", target: "bracket" })).toThrow();
    expect(() => layersFor(1, { schedule: "weekly", target: "bracket" })).toThrow();
    expect(() => layersFor(1, { schedule: "pr", target: "no-such-area" })).toThrow();
  });

  it("is smaller than the full round, and says so in its verdict and its plan", () => {
    const full = partsFor(1, { schedule: "pr" }) as Part[];
    const aimed = partsFor(1, { schedule: "pr", target: "bracket" }) as Part[];
    expect(aimed.length).toBeLessThan(full.length);
    // The count is the manifest's own, so a spec added to the area does not break this line.
    expect(targetLine("bracket")).toBe(`TARGETED round: bracket — ${AREAS.bracket.specs.length} specs, scenario e + the always-on set; the full suite runs in the nightly`);
    const merge = readVerbatim("scripts/qa/merge.mjs");
    expect(merge).toContain("targetLine(plan.target)");
    const round = readVerbatim(".github/workflows/round.yml");
    expect(round).toContain('ARGS="$ARGS --target=$TARGET"');
    expect(round).toContain("if [ \"$SCHEDULE\" != \"pr\" ]; then TARGET_MODE=full; fi");
  });
});

describe("the round's own cap on parts at a time (Ajay, 2026-10-31; by rounds in flight since 12 Dec 2026)", () => {
  it("is floor(26 / rounds in flight), held between 6 and 20, and a third of 26 when nothing could be counted", () => {
    expect(SHARED).toBe(ACCOUNT_JOBS - RESERVED);
    expect(SHARED).toBe(26);
    expect(roundCap(1).cap).toBe(20);
    expect(roundCap(1).reason).toContain("held to the most, 20");
    expect(roundCap(2).cap).toBe(13);
    expect(roundCap(3).cap).toBe(8);
    expect(roundCap(3).reason).toContain("3 round(s) in flight together share 26 of the 40");
    expect(roundCap(4).cap).toBe(6);
    expect(roundCap(5).cap).toBe(6);
    expect(roundCap(5).reason).toContain("held to the least, 6");
    expect(roundCap(50).cap).toBe(6);
    // CONTROLS: nothing countable, and nothing that is a count at all.
    expect(CAP_FALLBACK).toBe(8);
    for (const bad of [Number.NaN, 0, -1, 2.5, undefined as unknown as number]) expect(roundCap(bad).cap, String(bad)).toBe(CAP_FALLBACK);
  });

  it("one round alone, three together, and a fourth: the machines held by parts never reach into the 14 kept free, until a fourth", () => {
    for (const rounds of [1, 2, 3]) expect(rounds * roundCap(rounds).cap, `${rounds} round(s)`).toBeLessThanOrEqual(SHARED);
    // A fourth takes its share, 6: 4 x 6 = 24 still fits. A fifth could not, and is held to the same 6 (parts queue, none is lost).
    expect(4 * roundCap(4).cap).toBeLessThanOrEqual(SHARED);
    expect(CAP_FALLBACK * 3, "three rounds that all fell back still fit").toBeLessThanOrEqual(SHARED);
    // The 14 kept free are one PR's CI run (13 jobs: unit, build, one per e2e shard) and the deploy (1).
    const yml = readVerbatim(".github/workflows/ci.yml")
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("#"))
      .join("\n");
    const shards = (yml.match(/^\s*-\s*\{\s*project:/gm) ?? []).length;
    expect(shards, "no e2e matrix found in ci.yml").toBeGreaterThan(0);
    expect(RESERVED, "the reserve no longer covers one CI run and the deploy").toBeGreaterThanOrEqual(2 + shards + 1);
  });

  /** A fake `gh api` over a table of answers; every ask is recorded. */
  const fakeGh = (answers: Record<string, unknown>, asked: string[] = []) =>
    ((args: string[]) => {
      asked.push(args[1]);
      return answers[args[1]] !== undefined ? { status: 0, stdout: JSON.stringify(answers[args[1]]), stderr: "" } : { status: 1, stdout: "", stderr: "HTTP 403" };
    }) as unknown as Parameters<typeof countRounds>[2];
  const runsUrl = (status: string) => `repos/x/y/actions/runs?status=${status}&per_page=100`;
  const refsUrl = "repos/x/y/git/matching-refs/heads/round/";
  const run = (id: number, path: string, sha: string) => ({ id, path: `.github/workflows/${path}`, head_sha: sha });
  const table = (inFlight: Record<string, unknown[]>, refs: unknown[] = []) => ({
    [runsUrl("in_progress")]: { workflow_runs: inFlight.in_progress ?? [] },
    [runsUrl("queued")]: { workflow_runs: inFlight.queued ?? [] },
    [runsUrl("pending")]: { workflow_runs: inFlight.pending ?? [] },
    [runsUrl("waiting")]: { workflow_runs: inFlight.waiting ?? [] },
    [refsUrl]: refs,
  });
  const noSleep = () => {};

  it("counts the rounds in flight: Round, Nightly and Weekly runs in any waiting or running state, never CI", () => {
    const answers = table({
      in_progress: [run(1, "round.yml", "aaa"), run(2, "ci.yml", "bbb"), run(3, "nightly.yml", "ccc")],
      queued: [run(4, "weekly.yml", "ddd"), run(2, "ci.yml", "bbb"), run(3, "nightly.yml", "ccc")],
      pending: [run(5, "round.yml", "eee")],
    });
    // This run is 1 (sha aaa): the other rounds are 3 (nightly), 4 (weekly), 5; the CI run 2 is not a round; run 3 is counted once.
    expect(countRounds("x/y", { sha: "aaa", runId: "1" }, fakeGh(answers), noSleep)).toBe(4);
    expect(roundCap(4).cap).toBe(6);
    // Alone: this run only, whatever CI is doing (33 CI jobs beside it, the 11 Dec case, change nothing).
    expect(countRounds("x/y", { sha: "aaa", runId: "1" }, fakeGh(table({ in_progress: [run(1, "round.yml", "aaa"), run(9, "ci.yml", "zzz")] })), noSleep)).toBe(1);
    // A run the API has not listed yet is still counted: this one.
    expect(countRounds("x/y", { sha: "aaa", runId: "1" }, fakeGh(table({})), noSleep)).toBe(1);
  });

  it("three pushed in the same second each see three: it waits for the sisters' runs, 30 seconds at most", () => {
    const sha = "abc";
    const refs = [1, 2, 3].map((n) => ({ ref: `refs/heads/round/set-${n}`, object: { sha } }));
    // Only itself is registered at first; the sisters appear on the second look.
    let looks = 0;
    const slept: number[] = [];
    const gh = ((args: string[]) => {
      if (args[1] === refsUrl) return { status: 0, stdout: JSON.stringify(refs), stderr: "" };
      if (args[1] === runsUrl("in_progress")) {
        looks += 1;
        const here = looks === 1 ? [run(1, "round.yml", sha)] : [run(1, "round.yml", sha), run(2, "round.yml", sha), run(3, "round.yml", sha)];
        return { status: 0, stdout: JSON.stringify({ workflow_runs: here }), stderr: "" };
      }
      return { status: 0, stdout: JSON.stringify({ workflow_runs: [] }), stderr: "" };
    }) as unknown as Parameters<typeof countRounds>[2];
    const rounds = countRounds("x/y", { sha, runId: "1" }, gh, (s: number) => slept.push(s));
    expect(rounds).toBe(3);
    expect(slept).toEqual([5]);
    expect(roundCap(rounds).cap).toBe(8);
    // CONTROL: a stale ref (a round pushed on this commit last week) costs the wait and no more: after 30 seconds the runs that exist are the count.
    const stale = table({ in_progress: [run(1, "round.yml", sha)] }, refs);
    const sleptStale: number[] = [];
    expect(countRounds("x/y", { sha, runId: "1" }, fakeGh(stale), (s: number) => sleptStale.push(s))).toBe(1);
    expect(sleptStale.reduce((a, b) => a + b, 0)).toBe(30);
    // CONTROL: the wait is bounded; with no sisters on this commit there is none at all.
    const none: number[] = [];
    expect(countRounds("x/y", { sha, runId: "1" }, fakeGh(table({ in_progress: [run(1, "round.yml", sha)] })), (s: number) => none.push(s))).toBe(1);
    expect(none).toEqual([]);
  });

  it("a later round beside one already running is counted with it, and gets the share of the rounds there are now", () => {
    const answers = table({ in_progress: [run(1, "round.yml", "first"), run(2, "round.yml", "second")] }, [{ ref: "refs/heads/round/b-1", object: { sha: "second" } }]);
    const rounds = countRounds("x/y", { sha: "second", runId: "2" }, fakeGh(answers), noSleep);
    expect(rounds).toBe(2);
    expect(roundCap(rounds).cap).toBe(13);
  });

  it("throws (so the fallback is taken) when GitHub does not answer", () => {
    expect(() => countRounds("x/y", { sha: "aaa", runId: "1" }, fakeGh({}), noSleep)).toThrow(/403/);
  });

  it("round.yml feeds it into max-parallel through the plan job, and prints it", () => {
    const round = readVerbatim(".github/workflows/round.yml");
    expect(round).toContain("max-parallel: ${{ fromJSON(needs.plan.outputs.cap || '8') }}");
    expect(round).toContain("cap: ${{ steps.cap.outputs.cap }}");
    expect(round).toContain("node scripts/qa/round-cap.mjs");
    expect(round).toContain("Parts at a time:");
    expect(round).not.toMatch(/max-parallel: \d+/);
    // The plan job lists the parts longest first, because GitHub starts a matrix in list order.
    expect(readSource("scripts/qa/round.mjs")).toContain("longestFirst(partsFor(ROUND, PLAN))");
  });
});

describe("the parts of a round are cut so that none is long, and the longest start first (12 Dec 2026)", () => {
  type P = { id: string; layer: string; args: string };
  const sharesOf = (parts: P[], layer: string, size: string) => parts.filter((p) => p.layer === layer && p.args.includes(`--projects=${size}`) && /--shard=/.test(p.args));

  it("the long suites are cut into the shares measured to bring each under about 28 minutes", () => {
    const parts = partsFor(1, { schedule: "nightly", countries: "all" }) as P[];
    const of = (layer: string, size: string) => sharesOf(parts, layer, size).length;
    expect(of("suite", "phone")).toBe(4);
    expect(of("suite", "small-phone")).toBe(3);
    expect(of("suite", "desktop")).toBe(4);
    expect(of("iphone", "phone")).toBe(4);
    expect(of("firefox", "phone")).toBe(4);
    expect(of("firefox", "small-phone")).toBe(3);
    expect(of("firefox", "desktop")).toBe(4);
    // CONTROL: a targeted round's shards stay as they are, one machine per size.
    const targeted = partsFor(1, { schedule: "pr", target: "bracket", crawl: true }) as P[];
    expect(sharesOf(targeted, "suite", "phone")).toHaveLength(0);
  });

  it("the shares of one size are every spec file once, whatever the share count (no test is dropped by cutting finer)", async () => {
    const mod = (await import("../../../scripts/qa/time-shard.mjs")) as unknown as { specFiles: () => string[]; shardFiles: (p: string, i: number, n: number) => string[] };
    const all = mod.specFiles();
    for (const [project, n] of [["phone", 4], ["small-phone", 3], ["desktop", 4]] as const) {
      const seen = Array.from({ length: n }, (_, i) => mod.shardFiles(project, i + 1, n)).flat();
      expect(seen.length, `${project}/${n} deals a file twice or drops one`).toBe(all.length);
      expect([...new Set(seen)].sort()).toEqual([...all].sort());
    }
  });

  it("the desktop's shares are cut by time like the phones', not by Playwright's test count", () => {
    expect(readSource("scripts/qa/round.mjs")).not.toContain('projects[0] !== "desktop"');
  });

  it("the matrix is listed longest first, and nothing is added or lost by ordering it", () => {
    const parts = partsFor(1, { schedule: "nightly", countries: "all" }) as P[];
    const ordered = longestFirst(parts) as P[];
    expect(ordered.map((p) => p.id).sort()).toEqual(parts.map((p) => p.id).sort());
    const minutes = ordered.map((p) => typicalMinutes(p));
    expect(minutes, "not longest first").toEqual([...minutes].sort((a, b) => b - a));
    // The mutation ratchet's parts are the front of the list, then the re-cut browser parts; the short scenarios
    // are the end of it. The ratchet stood last, and on 23 Dec 2026 it started two hours in and ran for three more.
    const ratchet = ordered.filter((p) => p.layer === "mutation").length;
    expect(ratchet).toBeGreaterThan(1);
    expect(ordered.slice(0, ratchet).every((p) => p.layer === "mutation"), "a mutation part waits behind a shorter one").toBe(true);
    expect(["iphone", "firefox"]).toContain(ordered[ratchet].layer);
    expect(ordered.slice(-4).every((p) => p.layer === "scenarios" || p.layer === "dependencies")).toBe(true);
    // CONTROL: the scenarios are not the longest.
    expect(typicalMinutes({ id: "scenario-j" })).toBeLessThan(typicalMinutes({ id: "suite-phone-1of4" }));
  });
});

describe("the console crawl in a change's round", () => {
  it("runs for input screens and for core, not for a player screen or a word", () => {
    expect(crawlNeeded(["src/app/(app)/entry/page.tsx"]).needed).toBe(true);
    expect(crawlNeeded(["src/app/actions/tournament.ts"]).needed).toBe(true);
    expect(crawlNeeded(["src/components/HandicapPolicyPanel.tsx"]).needed).toBe(true);
    expect(crawlNeeded(["src/lib/domain/tee-choice.ts"]).needed).toBe(true);
    expect(crawlNeeded(["prisma/schema.prisma"]).needed).toBe(true);
    // CONTROLS: what the crawl cannot reach.
    expect(crawlNeeded(["src/app/(player)/me/help/page.tsx"]).needed).toBe(false);
    expect(crawlNeeded(["docs/testing.md", "e2e/entry.spec.ts"]).needed).toBe(false);
    expect(crawlNeeded(["src/app/api/health/route.ts"]).needed).toBe(false);
  });

  it("left out, its shares are not made, and the laptop shards still skip it", () => {
    const off = partsFor(1, { schedule: "pr", crawl: false }) as Part[];
    expect(off.some((p) => /--crawl=[1-9]/.test(p.args))).toBe(false);
    const desktop = off.filter((p) => p.layer === "suite" && p.args.includes("--projects=desktop"));
    expect(desktop.length).toBeGreaterThan(0);
    expect(desktop.every((p) => p.args.includes(`--crawl=0/${CRAWL_PARTS}`))).toBe(true);
    // CONTROL: on, all its shares are there.
    const on = partsFor(1, { schedule: "pr" }) as Part[];
    expect(on.filter((p) => /--crawl=[1-9]/.test(p.args)).length).toBe(CRAWL_PARTS);
  });
});

describe("the browser split (testing panel, 2026-11-01)", () => {
  type L = { key: string; env?: Record<string, string>; projects: string[] };
  const layers = (schedule: string) => layersFor(1, { schedule, countries: "all" }) as L[];
  /** Every browser a layer drives: "<engine>/<layer>:<sizes>" (an empty list of sizes is all three, or the layer's own devices). */
  const browsers = (schedule: string) =>
    layers(schedule)
      .filter((l) => ["suite", "iphone", "safari", "ipad", "firefox", "tablet-android", "chrome", "edge"].includes(l.key))
      .map((l) => `${l.env?.E2E_CHANNEL ?? l.env?.E2E_ENGINE ?? "chromium"}/${l.key}:${l.projects.join("+") || "all"}`)
      .sort();

  // What ran BEFORE the split, in some schedule or other: the thing that must not be lost.
  const BEFORE = [
    "chromium/suite:all", "webkit/iphone:phone", "webkit/safari:desktop+small-phone", "webkit/ipad:all",
    "firefox/firefox:all", "chromium/tablet-android:all", "chrome/chrome:all", "msedge/edge:desktop",
  ].sort();

  it("a change's round runs the core browsers and no others", () => {
    expect(browsers("pr")).toEqual(["chromium/suite:all", "webkit/iphone:phone", "webkit/safari:desktop+small-phone"].sort());
  });

  it("the nightly adds the iPad, Firefox at three sizes, the Android tablet and installed Chrome", () => {
    const added = browsers("nightly").filter((b) => !browsers("pr").includes(b));
    expect(added).toEqual(["chrome/chrome:all", "chromium/tablet-android:all", "firefox/firefox:all", "webkit/ipad:all"].sort());
  });

  it("the weekly keeps Edge", () => {
    expect(browsers("weekly")).toEqual(expect.arrayContaining(["msedge/edge:desktop"]));
  });

  it("no browser that ran before runs nowhere now: per-PR, nightly and weekly together cover them all", () => {
    const union = new Set([...browsers("pr"), ...browsers("nightly"), ...browsers("weekly")]);
    expect([...union].sort()).toEqual(BEFORE);
  });

  it("Firefox still runs at three sizes", () => {
    const sizes = (layersFor(1, { schedule: "nightly" }) as Array<{ key: string }>).filter((l) => l.key === "firefox");
    expect(sizes).toHaveLength(1);
    const parts = partsFor(1, { schedule: "nightly", countries: "all" }) as Array<{ layer: string; args: string }>;
    const ff = parts.filter((p) => p.layer === "firefox").map((p) => p.args).join(" ");
    for (const size of ["phone", "small-phone", "desktop"]) expect(ff).toContain(`--projects=${size}`);
  });
});

describe("what runs when (item B)", () => {
  const keys = (schedule: string) => (layersFor(1, { schedule, countries: "all" }) as Layer[]).map((l) => l.key);

  it("every layer runs under some schedule, and `all` is every layer", () => {
    const every = (layersFor(1, { countries: "all" }) as Layer[]).map((l) => l.key);
    const scheduled = new Set([...keys("pr"), ...keys("nightly"), ...keys("weekly")]);
    expect([...scheduled].sort()).toEqual([...every].sort());
  });

  it("the nightly is every pr layer plus the other browsers, the libraries and the mutation ratchet; the weekly is Chrome, Edge and the motion", () => {
    expect(keys("nightly")).toEqual(expect.arrayContaining(keys("pr")));
    expect(keys("nightly").filter((k) => !keys("pr").includes(k)).sort()).toEqual(["chrome", "dependencies", "firefox", "ipad", "mutation", "tablet-android"]);
    expect(keys("weekly").sort()).toEqual(["chrome", "edge", "motion"]);
    expect(keys("pr")).not.toContain("dependencies");
    // The ratchet costs a pull request nothing: it is never in a change's round.
    expect(keys("pr")).not.toContain("mutation");
  });

  it("the ratchet's parts set up Node 22, which StrykerJS 10 needs; every other part keeps the app's 20", () => {
    // 2026-11-01: the first nightly with the ratchet ran it on Node 20, Stryker refused to start,
    // and the night was NOT CLEAN with no scores at all.
    const engines = JSON.parse(readVerbatim("node_modules/@stryker-mutator/core/package.json")).engines.node as string;
    expect(engines).toBe(">=22.0.0");
    const setup = readVerbatim(".github/actions/setup/action.yml").replace(/\r\n/g, "\n");
    expect(setup).toContain('default: "20"');
    expect(setup).toContain("node-version: ${{ inputs.node-version }}");
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    expect(round).toContain("node-version: ${{ matrix.part.layer == 'mutation' && '22' || '20' }}");
    // By its LAYER, so the line holds for every one of its parts: each is in that layer, and nothing else is.
    const parts = partsFor(1, { schedule: "nightly", countries: "all" }) as Part[];
    const mine = parts.filter((p) => p.layer === "mutation");
    expect(mine.length).toBeGreaterThan(1);
    expect(parts.filter((p) => p.id.startsWith("mutation")).map((p) => p.id)).toEqual(mine.map((p) => p.id));
  });

  it("one layer can be tried on GitHub by hand, and neither the nightly nor a change's round can be cut down that way", () => {
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    const called = round.slice(round.indexOf("\n  workflow_call:\n"), round.indexOf("\n  push:\n"));
    expect(called, "CONTROL: the called workflow's inputs").toContain("schedule:");
    expect(called, "a nightly could be asked for one layer").not.toMatch(/^ {6}only:/m);
    expect(round).toContain("ONLY_ASKED: ${{ github.event_name == 'workflow_dispatch' && inputs.only || '' }}");
    // The verdict is given the plan's own arguments and not this one, so it still expects every part.
    const add = round.slice(round.indexOf("- name: Add them up"), round.indexOf("- name: Keep the verdict"));
    expect(add).toContain("--expect-parts");
    expect(add).not.toMatch(/only/i);
    expect(round).not.toMatch(/ARGS="\$ARGS[^"\n]*ONLY/);
  });

  it("a schedule or a country mode nobody defined is refused, not read as everything", () => {
    expect(() => layersFor(1, { schedule: "nighlty" })).toThrow();
    expect(() => layersFor(1, { countries: "six" })).toThrow();
    expect(Object.keys(SCHEDULES).sort()).toEqual(["all", "nightly", "pr", "weekly"]);
  });

  it("the workflows ask for the round they are said to", () => {
    const nightly = readVerbatim(".github/workflows/nightly.yml");
    expect(nightly).toContain('cron: "17 2 * * *"');
    expect(nightly).toMatch(/schedule: nightly\s+countries: all\s+crawl: "on"/);
    expect(nightly).toContain("uses: ./.github/workflows/deploy.yml");
    const weekly = readVerbatim(".github/workflows/weekly.yml");
    expect(weekly).toMatch(/schedule: weekly/);
    const round = readVerbatim(".github/workflows/round.yml");
    expect(round).toContain("workflow_call:");
    expect(round).toContain("node scripts/qa/what-changed.mjs origin/main --json");
    expect(round).toContain("--statuses=parts");
  });
});

describe("the machine is not the app (item D)", () => {
  it("names the machine's failures, and only those", () => {
    expect(infraReason(undefined)).toMatch(/lost/);
    expect(infraReason({ id: "x", setup: "success", build: "success", browser: "failure", run: "skipped" })).toMatch(/browser/);
    expect(infraReason({ id: "x", setup: "success", build: "failure", browser: "skipped", run: "skipped" })).toMatch(/build/);
    expect(infraReason({ id: "x", setup: "failure", build: "skipped", browser: "skipped", run: "skipped" })).toMatch(/dependencies/);
    // Its image was refused, so no step ran and none failed (run 51477021106, 24 Dec 2026).
    expect(infraReason({ id: "x", setup: "skipped", build: "skipped", browser: "skipped", run: "skipped" })).toMatch(/before its tests began/);
    // CONTROLS: a round that ran and failed is the app's, whatever its exit.
    expect(infraReason({ id: "x", setup: "success", build: "success", browser: "success", run: "failure" })).toBeNull();
    expect(infraReason({ id: "x", setup: "success", build: "success", browser: "skipped", run: "failure" })).toBeNull();
  });

  it("the waiter re-runs INCOMPLETE and nothing else", () => {
    const waiter = readVerbatim(".github/workflows/round-waiter.yml");
    expect(waiter).toContain("INCOMPLETE*)");
    expect(waiter).toContain('gh run rerun "$RUN_ID" -R "$REPO" --failed');
    expect(waiter).toContain("run_attempt < 3");
    const merge = readVerbatim("scripts/qa/merge.mjs");
    expect(merge).toContain('const INCOMPLETE = "INCOMPLETE — re-run";');
  });

  it("a run whose part ran out of time is run again, and one somebody stopped is not", () => {
    const waiter = readVerbatim(".github/workflows/round-waiter.yml").replace(/\r\n/g, "\n");
    const script = waiter.slice(waiter.indexOf("        run: |\n") + "        run: |\n".length).replace(/^ {10}/gm, "");
    const dir = mkdtempSync(join(tmpdir(), "waiter-"));
    try {
      // GitHub's own words for the three endings, read from real runs on 31 Dec 2026.
      const LIMIT = "The job has exceeded the maximum execution time of 40m0s";
      const HAND = "The run was canceled by @somebody.";
      const asked = (ended: string, words: string[]) => {
        const gh = [
          "gh() {",
          '  case "$*" in',
          `    *"/jobs?"*) echo "${words.map((_, i) => i + 1).join(" ")}" ;;`,
          ...words.map((w, i) => `    *"check-runs/${i + 1}/annotations"*) echo "${w}"; echo "The operation was canceled." ;;`),
          '    "run download"*) mkdir -p verdict; echo \'{"verdict":"INCOMPLETE — re-run","infrastructure":["x"]}\' > verdict/verdict.json ;;',
          '    "run rerun"*) echo RERUN ;;',
          '    *) echo "not expected: $*" >&2; return 1 ;;',
          "  esac",
          "}",
        ].join("\n");
        return execFileSync("bash", ["-e", "-c", `${gh}\n${script}`], { cwd: dir, encoding: "utf8", env: { ...process.env, REPO: "x/y", RUN_ID: "7", ATTEMPT: "1", NAME: "Round", ENDED: ended, GITHUB_STEP_SUMMARY: "summary.txt" } });
      };
      expect(asked("failure", []), "CONTROL: a red run that is INCOMPLETE, as before").toContain("RERUN");
      expect(asked("cancelled", [LIMIT])).toContain("RERUN");
      expect(asked("cancelled", [HAND, HAND])).not.toContain("RERUN");
      expect(asked("cancelled", [LIMIT, HAND]), "stopped by hand after one part had run out of time").not.toContain("RERUN");
      expect(asked("cancelled", [""]), "a job that never started says nothing").not.toContain("RERUN");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the database suite's limit is one figure, and a stopped suite keeps its log", () => {
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    const audit = round.slice(round.indexOf("\n  audit:"), round.indexOf("\n  build:"));
    const job = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(audit)?.[1]);
    const script = Number(/"audit\.log"\), minutes: (\d+)/.exec(readVerbatim("scripts/qa/round.mjs"))?.[1]);
    expect(job, "39 minutes is a normal slow machine").toBeGreaterThanOrEqual(55);
    expect(script).toBe(job);
    expect(audit).toContain("if: failure() || cancelled()");
  });

  it("the database suite runs beside the build, and a red one still fails the round", () => {
    const round = readVerbatim(".github/workflows/round.yml").replace(/\r\n/g, "\n");
    const audit = round.slice(round.indexOf("\n  audit:"), round.indexOf("\n  build:"));
    const build = round.slice(round.indexOf("\n  build:"), round.indexOf("\n  browser-packages:"));
    expect(audit).toContain("node scripts/qa/round.mjs audit --audit-only");
    // BESIDE: neither job waits for the other (it ran before the build and held every part back).
    expect(audit).not.toMatch(/^    needs:/m);
    expect(build).not.toMatch(/^    needs:/m);
    expect(build, "the build job runs the suite again, in front of the build").toContain("--build-only --no-audit");
    // BINDING: the verdict waits for it and hands its result to the merge, which makes a red one NOT CLEAN.
    const verdict = round.slice(round.indexOf("\n  verdict:"));
    expect(verdict).toMatch(/needs: \[plan, audit, build, part\]/);
    expect(verdict).toContain("--audit=${{ needs.audit.result }}");
    // (What merge.mjs does with the result is run, not read: pipeline-speed-behaviour.test.ts.)
    expect(readVerbatim("scripts/qa/round.mjs")).toContain('flag("audit-only") || (flag("build") && !flag("no-audit"))');
  });

  it("the packages job cannot fail a round", () => {
    const round = readVerbatim(".github/workflows/round.yml");
    const job = round.slice(round.indexOf("  browser-packages:"), round.indexOf("  part:"));
    expect(job).toContain("continue-on-error: true");
    expect(job).toContain("timeout-minutes: 20");
  });
});

describe("quarantine (item E)", () => {
  const entry = { spec: "e2e/offline.spec.ts", test: "taking their card clears the queue", owner: "zz-owner", reason: "a race in the test", expires: "2026-11-01" };

  it("starts empty, and the list on disk is sound", () => {
    expect(readQuarantine()).toEqual([]);
    expect(quarantineProblems(readQuarantine(), "2026-10-23")).toEqual([]);
  });

  it("matches a failure by spec AND test, with either slash", () => {
    expect(quarantinedBy("[desktop] › offline.spec.ts:245:5 › taking their card clears the queue without sending anything", [entry])).toBe(entry);
    expect(quarantinedBy("[phone] › e2e\\offline.spec.ts:245:5 › taking their card clears the queue", [entry])).toBe(entry);
    // CONTROL: the same spec, another test, counts.
    expect(quarantinedBy("[desktop] › offline.spec.ts:218:5 › a card changed while you were offline asks", [entry])).toBeNull();
  });

  it("an entry past its date quarantines nothing and is a finding; so is one granted too long or missing a field", () => {
    expect(activeEntries([entry], "2026-11-02")).toEqual([]);
    expect(quarantineProblems([entry], "2026-11-02", () => true).join()).toMatch(/expired/);
    expect(quarantineProblems([{ ...entry, expires: "2027-06-01" }], "2026-10-23", () => true).join()).toMatch(/more than 30 days/);
    expect(quarantineProblems([{ ...entry, owner: "" }], "2026-10-23", () => true).join()).toMatch(/no owner/);
    expect(quarantineProblems([entry], "2026-10-23", () => false).join()).toMatch(/no such spec/);
    // CONTROL: in date, sound, on disk.
    expect(quarantineProblems([entry], "2026-10-23", () => true)).toEqual([]);
  });

  it("the nightly holds the list to its dates, beside the libraries' holes", () => {
    const deps = (layersFor(1, { schedule: "nightly" }) as Array<{ key: string; command?: string }>).find((l) => l.key === "dependencies");
    expect(deps?.command).toContain("node scripts/qa/quarantine.mjs");
  });
});

describe("the deploy gate (item C)", () => {
  const sha = "a".repeat(40);
  const open = { checked: true, frozen: false, reason: "" };
  const base = { sha, verifyGreen: true, deployed: "b".repeat(40), alreadyThere: false, coreCommits: [], uncovered: [], nightlyCoversSha: false, window: open, overrideFreeze: false };

  it("deploys a green commit with nothing core waiting, outside the freeze", () => {
    expect(decideDeploy(base).decision).toBe("deploy");
  });

  it("holds without verify, whatever else is true", () => {
    expect(decideDeploy({ ...base, verifyGreen: false, overrideFreeze: true }).decision).toBe("hold");
  });

  it("holds a core change no clean nightly contains, and lets it go once one does", () => {
    const core = [{ sha: "c".repeat(40), subject: "a scoring change" }];
    expect(decideDeploy({ ...base, coreCommits: core, uncovered: core }).decision).toBe("hold");
    expect(decideDeploy({ ...base, coreCommits: core, uncovered: [] }).decision).toBe("deploy");
    // The override is for the FREEZE; it never skips the nightly.
    expect(decideDeploy({ ...base, coreCommits: core, uncovered: core, overrideFreeze: true }).decision).toBe("hold");
  });

  it("EVERY function commit waits for a clean nightly, targeted or full — and a later manifest change cannot release one", () => {
    const targetedFiles = ["src/components/BracketReports.tsx", "e2e/bracket-sections.spec.ts"];
    expect(roundPlan(targetedFiles).target?.area).toBe("bracket");
    expect(nightlyWait(targetedFiles)).toBe("function");
    // A function commit whose round was FULL waits too.
    expect(nightlyWait(["src/components/RosterClient.tsx"])).toBe("function");
    expect(nightlyWait(["src/lib/domain/bracket.ts"])).toBe("core");
    // The manifest changes after the targeted commit merged (an area dropped, as the documented revert
    // of targeting would): the commit's round no longer reads as targeted, and it STILL waits.
    const bracket = AREAS.bracket;
    try {
      delete (AREAS as Record<string, unknown>).bracket;
      expect(roundPlan(targetedFiles).target).toBeNull();
      expect(nightlyWait(targetedFiles)).toBe("function");
    } finally {
      (AREAS as Record<string, unknown>).bracket = bracket;
    }
    // CONTROLS: words and tests do not wait.
    expect(nightlyWait(["docs/testing.md"])).toBeNull();
    expect(nightlyWait(["e2e/bracket-sections.spec.ts", "src/lib/__tests__/qa-pipeline.test.ts"])).toBeNull();
    // Since production, a function commit with no clean nightly containing it: HOLD; with one: DEPLOY.
    const waiting = [{ sha: "e".repeat(40), subject: "the bracket reads its flights", kind: "function" }];
    const held = decideDeploy({ ...base, coreCommits: waiting, uncovered: waiting });
    expect(held.decision).toBe("hold");
    expect(held.reason).toContain("function");
    expect(decideDeploy({ ...base, coreCommits: waiting, uncovered: [] }).decision).toBe("deploy");
    // The gate reads tiers through commitsWaiting, never the manifest.
    const gate = readVerbatim("scripts/qa/deploy-gate.mjs");
    expect(gate).toContain("commitsWaiting(");
    // (Code only: the comments say why the manifest is NOT asked.)
    expect(readSource("scripts/qa/deploy-gate.mjs")).not.toMatch(/roundPlan|targetFor|specs-by-area/);
    expect(readSource("scripts/qa/deploy-rules.mjs")).not.toMatch(/roundPlan|targetFor|specs-by-area/);
  });

  it("FAIL CLOSED: a git failure throws (the gate exits 1, nothing ships) and a commit with no readable files waits", () => {
    expect(() => mustSucceed({ status: 128, stdout: "", stderr: "fatal: bad revision" }, "git rev-list")).toThrow(/git rev-list failed \(exit 128\)/);
    expect(() => mustSucceed(null, "git diff-tree")).toThrow();
    expect(mustSucceed({ status: 0, stdout: "abc\n", stderr: "" }, "git")).toBe("abc\n");
    // A commit whose file list comes back empty or unknown is held, never waved through.
    const files: Record<string, string[]> = { a: [], b: ["docs/testing.md"], c: ["src/components/RosterClient.tsx"] };
    expect(commitsWaiting(["a", "b", "c"], (s: string) => files[s]).map((c) => `${c.sha}:${c.kind}`)).toEqual(["a:unknown", "c:function"]);
    expect(nightlyWait(undefined as unknown as string[])).toBe("unknown");
    // And the gate uses the throwing form for every git question it builds the list from.
    const gate = readVerbatim("scripts/qa/deploy-gate.mjs");
    const fn = gate.slice(gate.indexOf("function waitingCommitsSince"), gate.indexOf("/** The commits a Nightly round"));
    expect(fn).toContain('gitOut("rev-list"');
    expect(fn).toContain('gitOut("diff-tree"');
    expect(fn).not.toMatch(/\bgit\(/);
  });

  it("holds in the freeze unless overridden, and deploys — saying so — when the freeze cannot be asked", () => {
    const frozen = { checked: true, frozen: true, reason: "2 tournaments are being played today" };
    expect(decideDeploy({ ...base, window: frozen })).toMatchObject({ decision: "hold" });
    expect(decideDeploy({ ...base, window: frozen }).reason).toContain("2 tournaments");
    expect(decideDeploy({ ...base, window: frozen, overrideFreeze: true }).decision).toBe("deploy");
    const unasked = decideDeploy({ ...base, window: { checked: false, frozen: false, reason: "no token" } });
    expect(unasked.decision).toBe("deploy");
    expect(unasked.notes.join()).toContain("not checked");
  });

  it("does nothing when production already has it, and waits when nobody can tell what production holds", () => {
    expect(decideDeploy({ ...base, alreadyThere: true }).decision).toBe("done");
    expect(decideDeploy({ ...base, deployed: null }).decision).toBe("hold");
    expect(decideDeploy({ ...base, deployed: null, nightlyCoversSha: true }).decision).toBe("deploy");
  });

  it("a nightly run still in progress covers its commit once its Verdict job has succeeded, and not before", () => {
    const job = (name: string, conclusion: string | null) => ({ name, conclusion });
    const running = [
      { headSha: "a".repeat(40), jobs: [job("Round", "success"), job("Verdict", "success"), job("Deploy what the round cleared / Deploy to production", null)] },
      { headSha: "b".repeat(40), jobs: [job("Round", "success"), job("Verdict", null)] },
      { headSha: "c".repeat(40), jobs: [job("Verdict", "failure")] },
      { headSha: "d".repeat(40), jobs: [] },
    ];
    expect(cleanNightlyShas(running)).toEqual(["a".repeat(40)]);
  });

  it("deploy-gate.mjs does not filter nightly runs to completed ones", () => {
    const gate = readVerbatim("scripts/qa/deploy-gate.mjs");
    const fn = gate.slice(gate.indexOf("function cleanNightlies"), gate.indexOf("async function freeze"));
    expect(fn).toContain("cleanNightlyShas");
    expect(fn).not.toContain('"completed"');
  });

  it("ci.yml deploys only through deploy.yml, and deploy.yml asks the gate before every deploying step", () => {
    const ci = readVerbatim(".github/workflows/ci.yml");
    const job = ci.slice(ci.indexOf("  deploy:"));
    expect(job).toContain("needs: verify");
    expect(job).toContain("uses: ./.github/workflows/deploy.yml");
    expect(job).not.toContain("vercel deploy");
    // Line endings as GitHub sees them: a Windows checkout's CRLF would hide every step from `${name}\n`.
    const deploy = readVerbatim(".github/workflows/deploy.yml").replace(/\r\n/g, "\n");
    expect(deploy).toContain("node scripts/qa/deploy-gate.mjs");
    const steps = deploy.split("      - name: ").slice(1);
    for (const name of ["Install the Vercel CLI", "Link the project", "Deploy", "Record what production holds", "Smoke-test production"]) {
      const step = steps.find((s) => s.startsWith(`${name}\n`));
      expect(step, name).toBeTruthy();
      expect(step, name).toContain("if: steps.gate.outputs.decision == 'deploy'");
    }
    // The runner never holds production database credentials: no database URL anywhere in the deploy.
    expect(deploy).not.toMatch(/DATABASE_URL/);
  });
});

/**
 * THE HOURLY NUDGE OF THE NIGHTLY (2026-11-14). The scheduled nightly began at 08:56 UTC on 14 Nov and a
 * merge waited about six and a half hours. A merge that waits for a nightly nobody has run now starts it
 * (nightly-nudge.yml, scripts/qa/nightly-nudge.mjs), once, within capacity.
 */
describe("the nightly is started when a merge waits for it", () => {
  const base = { verifyGreen: true, alreadyThere: false, deployed: "d".repeat(40), uncovered: [{ sha: "a".repeat(40) }], nightlyCoversSha: false };

  it("is needed only for a green commit, not yet in production, with an uncovered core or function commit", () => {
    expect(nightlyNeeded(base)).toBe(true);
    expect(nightlyNeeded({ ...base, uncovered: [] })).toBe(false); // every core commit is in a clean nightly
    expect(nightlyNeeded({ ...base, verifyGreen: false })).toBe(false); // a nightly on a red commit is wasted
    expect(nightlyNeeded({ ...base, alreadyThere: true })).toBe(false);
  });

  it("when nobody can say what production holds, is needed until a clean nightly contains the commit", () => {
    expect(nightlyNeeded({ ...base, deployed: null, uncovered: [] })).toBe(true);
    expect(nightlyNeeded({ ...base, deployed: null, uncovered: [], nightlyCoversSha: true })).toBe(false);
  });

  it("never starts a second nightly, and never a fourth round", () => {
    expect(nudgeNightly({ needed: true, nightlyActive: 0, roundsActive: 0 }).dispatch).toBe(true);
    expect(nudgeNightly({ needed: true, nightlyActive: 0, roundsActive: ROUNDS_AT_ONCE - 1 }).dispatch).toBe(true);
    expect(nudgeNightly({ needed: true, nightlyActive: 1, roundsActive: 0 }).dispatch, "a nightly is running or queued").toBe(false);
    expect(nudgeNightly({ needed: true, nightlyActive: 0, roundsActive: ROUNDS_AT_ONCE }).dispatch, "three rounds on the runners").toBe(false);
    expect(nudgeNightly({ needed: false, nightlyActive: 0, roundsActive: 0 }).dispatch).toBe(false);
    // A nightly that finished NOT CLEAN on this commit is not asked for again every hour.
    expect(nudgeNightly({ needed: true, nightlyActive: 0, roundsActive: 0, nightlyOnSha: 1 }).dispatch).toBe(false);
    expect(nudgeNightly({ needed: true, nightlyActive: 0, roundsActive: 0, nightlyOnSha: 0 }).dispatch).toBe(true);
  });

  it("is wired: the gate says it, its own workflow holds the one write and dispatches only what the script decides", () => {
    expect(readVerbatim("scripts/qa/deploy-gate.mjs")).toContain("nightly_needed=");
    const wf = readVerbatim(".github/workflows/nightly-nudge.yml").replace(/\r\n/g, "\n");
    expect(wf).toContain("node scripts/qa/deploy-gate.mjs");
    expect(wf).toContain("node scripts/qa/nightly-nudge.mjs --needed=${{ steps.gate.outputs.nightly_needed }}");
    expect(wf).toMatch(/permissions:\n {6}contents: read\n {6}actions: write\n/);
    expect(wf, "this job must hold no secret").not.toMatch(/secrets\./);
    // deploy.yml is called by workflows that grant no actions scope: it must not ask for one.
    expect(readVerbatim(".github/workflows/deploy.yml")).not.toMatch(/actions:\s*write/);
    // The script starts the nightly in one place, and only on the decision.
    const script = readSource("scripts/qa/nightly-nudge.mjs");
    expect(script.match(/"workflow", "run"/g)?.length).toBe(1);
    expect(script).toContain("verdict.dispatch");
  });
});

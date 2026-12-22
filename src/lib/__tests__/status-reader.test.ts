import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { NOT_PARTS, STATUS_CONTEXT, line, pageStatus, reading, runState, statusForVerdict, stillWaiting } from "../../../scripts/qa/reader.mjs";
import { readVerbatim } from "./source";

/**
 * THE ONE STATUS READER (`scripts/qa/reader.mjs`, delivery panel item (g)).
 *
 * In the week before it, twenty rounds were lost to the watching: watchers hit
 * GitHub's burst limit and then reported a round that had run 4 of its 36 parts
 * as finished. Each rule below has the case that must go red if it slips.
 */

const ROUND = { id: 1, name: "Round", path: ".github/workflows/round.yml", head_branch: "round/x-1", head_sha: "a".repeat(40), html_url: "https://example.invalid/run/1" };
const job = (name: string, status = "completed", conclusion: string | null = "success") => ({ name, status, conclusion });
const fixed = (verdict: [string, string | null] = ["completed", "success"]) => [job("Plan"), job("Database suite"), job("The one build"), job("The packages the browsers need"), job("Verdict", ...verdict)];

describe("finished means the Verdict job finished, with every planned part done", () => {
  it("4 of 36 parts done is in flight, whatever else is quiet", () => {
    const parts = Array.from({ length: 36 }, (_, i) => job(`part-${i}`, i < 4 ? "completed" : "queued", i < 4 ? "success" : null));
    const r = runState({ ...ROUND, status: "in_progress" }, [...fixed(["queued", null]), ...parts], null);
    expect(r.state).toBe("in flight");
    expect(r.parts).toEqual({ done: 4, planned: 36 });
  });

  it("a Verdict that finished with a part still running is not finished (the counts must agree)", () => {
    const r = runState({ ...ROUND, status: "in_progress" }, [...fixed(), job("part-1"), job("part-2", "in_progress", null)], null);
    expect(r.state).toBe("in flight");
  });

  it("every part done and the Verdict finished is finished, with the verdict the round posted", () => {
    const posted = { context: STATUS_CONTEXT, state: "success", description: "G1: CLEAN — 9 of 9 layers, 0 finding(s)" };
    const r = runState({ ...ROUND, status: "completed", conclusion: "success" }, [...fixed(), job("part-1"), job("part-2")], posted);
    expect(r.state).toBe("finished: success");
    expect(r.verdict).toBe("success: G1: CLEAN — 9 of 9 layers, 0 finding(s)");
    expect(line(r)).toContain("2/2 parts");
  });

  it("jobs that could not be read are unknown — re-ask, never finished", () => {
    const r = runState({ ...ROUND, status: "completed", conclusion: "success" }, null, null);
    expect(r.state).toBe("unknown — re-ask");
    expect(r.state.startsWith("finished")).toBe(false);
  });

  it("a run that ended before its Verdict did is said so, not called finished", () => {
    const r = runState({ ...ROUND, status: "completed", conclusion: "cancelled" }, [...fixed(["completed", "cancelled"]), job("part-1", "completed", "cancelled")], null);
    expect(r.state.startsWith("finished")).toBe(false);
    expect(r.state).toContain("cancelled");
  });

  it("the jobs that are not parts are exactly the round workflow's other jobs", () => {
    const flow = readVerbatim(".github/workflows/round.yml");
    for (const name of NOT_PARTS.filter((n) => n !== "Verdict" && n !== "Plan")) expect(flow).toContain(`name: ${name}`);
    expect(flow).toMatch(/name: Verdict/);
  });
});

describe("the round says its verdict on the commit", () => {
  const v = (verdict: string) => ({ tag: "G9", verdict, layers: [{ ran: true }, { ran: true }, { ran: false }], findings: verdict === "NOT CLEAN" ? ["a"] : [] });

  it("only CLEAN is success; NOT CLEAN is the app's failure; the rest are errors", () => {
    expect(statusForVerdict(v("CLEAN")).state).toBe("success");
    expect(statusForVerdict(v("NOT CLEAN")).state).toBe("failure");
    expect(statusForVerdict(v("CLEAN, BUT NOT ALL OVER")).state).toBe("error");
    expect(statusForVerdict(v("INCOMPLETE — re-run")).state).toBe("error");
    expect(statusForVerdict(null).state).toBe("error");
  });

  it("the description is the verdict line, within GitHub's 140 characters", () => {
    expect(statusForVerdict(v("NOT CLEAN")).description).toBe("G9: NOT CLEAN — 2 of 3 layers, 1 finding(s)");
    expect(statusForVerdict({ ...v("CLEAN"), tag: "x".repeat(200) }).description.length).toBeLessThanOrEqual(140);
  });

  it("the Verdict job posts it, whatever the verdict was, with permission to", () => {
    const flow = readVerbatim(".github/workflows/round.yml");
    const verdictJob = flow.slice(flow.indexOf("\n  verdict:"));
    expect(verdictJob).toMatch(/statuses: write/);
    expect(verdictJob).toMatch(/node scripts\/qa\/reader\.mjs --post /);
  });
});

describe("when the API refuses, the public page", () => {
  it("reads the status a run page shows", () => {
    const html = `<span class="mb-1 d-block text-small color-fg-muted">Status</span>\n        <span class="h4 color-fg-default">In progress</span>`;
    expect(pageStatus(html)).toBe("In progress");
  });
  it("CONTROL: a page that does not say gives nothing, not a guess", () => {
    expect(pageStatus("<html>rate limited</html>")).toBeNull();
  });
});

/**
 * A CALLED WORKFLOW GETS NO MORE THAN ITS CALLER GRANTS (2026-11-04). The Verdict job's
 * `statuses: write` went into round.yml while nightly.yml and weekly.yml granted the round
 * read access only, and GitHub refused to start the nightly at all (startup_failure, run
 * 41809332472) — nothing red in any test, because nothing here read the callers.
 */
describe("every workflow that calls the round grants what the round asks for", () => {
  const asked = (yml: string) => new Set([...yml.matchAll(/^\s+([a-z-]+): write\s*$/gm)].map((m) => m[1]));
  /** The `permissions` a caller gives its job that `uses:` round.yml (its own block, else the file's). */
  const granted = (yml: string) => {
    const job = /\n  [\w-]+:\n(?:    .*\n)*?    uses: \.\/\.github\/workflows\/round\.yml\n((?:    .*\n|\s*\n)*)/.exec(yml);
    const own = job ? /    permissions:\n((?:      .*\n)+)/.exec(job[1]) : null;
    const block = own ? own[1] : /\npermissions:\n((?:  .*\n)+)/.exec(yml)?.[1] ?? "";
    return asked(block);
  };
  const callers = readdirSync(".github/workflows").filter((f) => f !== "round.yml" && readVerbatim(".github/workflows", f).includes("uses: ./.github/workflows/round.yml"));

  it("each caller grants every write the round's jobs ask for", () => {
    const needs = asked(readVerbatim(".github/workflows/round.yml"));
    expect([...needs]).toContain("statuses");
    expect(callers.length, "the nightly and the weekly call the round").toBeGreaterThanOrEqual(2);
    for (const f of callers) {
      const has = granted(readVerbatim(".github/workflows", f));
      for (const p of needs) expect(has.has(p), `${f} calls round.yml without granting ${p}: write — GitHub will not start it`).toBe(true);
    }
  });

  it("CONTROL: a caller that grants read only is seen", () => {
    const yml = "permissions:\n  contents: read\n  actions: read\n\njobs:\n  round:\n    name: Round\n    uses: ./.github/workflows/round.yml\n    with:\n      round: \"1\"\n";
    expect(granted(yml).has("statuses")).toBe(false);
    const fixed = yml.replace("    with:", "    permissions:\n      statuses: write\n    with:");
    expect(granted(fixed).has("statuses")).toBe(true);
  });
});

/**
 * A WATCH ENDS WHEN WHAT IT WAS ASKED ABOUT HAS ANSWERED (2026-11-08). Round 12's watch
 * waited on the nightly beside it, and on a `verify` that never starts on a round head
 * with no pull request — it ran on for hours after three clean verdicts.
 */
describe("a watch waits only on what it was asked about", () => {
  const head = "b".repeat(40);
  const other = "c".repeat(40);
  const run = (sha: string, state: string, workflow = "Round", branch = "round/train-1") => ({ id: 1, workflow, branch, sha, url: "", state, parts: null, verdict: null });
  const reading = (runs: ReturnType<typeof run>[], heads: { sha: string; verify: string }[]) => ({ at: "", runs, heads });

  it("a finished round on a head with no PR is answered, though verify never started", () => {
    expect(stillWaiting(reading([run(head, "finished: success")], [{ sha: head, verify: "not started" }]), [head])).toBe(false);
  });

  it("another sha's run still in flight (the nightly) does not hold it", () => {
    const r = reading([run(head, "finished: success"), run(other, "in flight", "Nightly round", "main")], [{ sha: head, verify: "not started" }]);
    expect(stillWaiting(r, [head])).toBe(false);
  });

  it("CONTROL: the asked round still in flight holds it", () => {
    expect(stillWaiting(reading([run(head, "in flight")], [{ sha: head, verify: "not started" }]), [head])).toBe(true);
  });

  it("CONTROL: a PR head with no round waits for its verify to start, and while it runs", () => {
    expect(stillWaiting(reading([], [{ sha: head, verify: "not started" }]), [head])).toBe(true);
    expect(stillWaiting(reading([run(head, "finished: success", "CI", "claude/x")], [{ sha: head, verify: "not started" }]), [head])).toBe(true);
    expect(stillWaiting(reading([], [{ sha: head, verify: "in_progress" }]), [head])).toBe(true);
    expect(stillWaiting(reading([], [{ sha: head, verify: "unknown — re-ask" }]), [head])).toBe(true);
    expect(stillWaiting(reading([], [{ sha: head, verify: "success" }]), [head])).toBe(false);
  });
});

describe("a cancelled run has answered the watch", () => {
  const head = "d".repeat(40);
  const run = (state: string) => ({ id: 1, workflow: "Round", branch: "round/x-1", sha: head, url: "", state, parts: null, verdict: null });

  it("a round that ended without a verdict (cancelled) does not hold the watch", () => {
    expect(stillWaiting({ at: "", runs: [run("ended without a verdict (cancelled) — re-run it")], heads: [{ sha: head, verify: "not started" }] }, [head])).toBe(false);
  });

  it("CONTROL: the same round still in flight does", () => {
    expect(stillWaiting({ at: "", runs: [run("in flight")], heads: [{ sha: head, verify: "not started" }] }, [head])).toBe(true);
  });
});

/**
 * A HEAD'S OWN ROUND IS ASKED FOR, NOT ONLY THE RECENT FORTY (18 Dec 2026). About forty newer
 * runs pushed round run 50402047582 off `actions/runs?per_page=40`; verify on that head was
 * already green, so the watch ended with two jobs still running.
 */
describe("a reading finds the asked head's round though the recent list has lost it", () => {
  const head = "e".repeat(40);
  const newer = (id: number) => ({ id, name: "CI", path: ".github/workflows/ci.yml", head_branch: "main", head_sha: "f".repeat(40), status: "completed", conclusion: "success", html_url: "" });
  const mine = { id: 50402047582, name: "Round", path: ".github/workflows/round.yml", head_branch: "round/x-1", head_sha: head, status: "in_progress", conclusion: null, html_url: "" };
  const jobsOf = (id: number) => (id === mine.id ? [...fixed(["queued", null]), job("part-1", "in_progress", null)] : [job("verify")]);
  /** A stand-in for GitHub: the recent list is forty unrelated runs, the head's own question finds the round. */
  const github = (opts: { refuseHead?: boolean } = {}) => {
    const asked: string[] = [];
    const ask = (...a: string[]) => {
      const url = a[1];
      asked.push(url);
      const run = /actions\/runs\/(\d+)\/jobs/.exec(url);
      if (run) return { value: { jobs: jobsOf(Number(run[1])) } };
      if (url.includes("head_sha=")) return opts.refuseHead ? { error: "HTTP 403" } : { value: { workflow_runs: url.includes(head) ? [mine] : [] } };
      if (url.includes("actions/runs?per_page=40")) return { value: { workflow_runs: Array.from({ length: 40 }, (_, i) => newer(i + 1)) } };
      if (url.includes("check-runs")) return { value: { check_runs: [{ status: "completed", conclusion: "success" }] } };
      return { value: [] };
    };
    return { ask, asked };
  };
  const same = (s: string) => s;

  it("the in-flight round on the asked head is found and holds the watch, with verify already green", async () => {
    const g = github();
    const r = await reading([head], g.ask, same, async () => null);
    expect(r.refused).toBeUndefined();
    expect(r.runs.map((x) => x.id)).toContain(mine.id);
    expect(stillWaiting(r, [head])).toBe(true);
  });

  it("asks once per asked head, not once per run", async () => {
    const g = github();
    await reading([head], g.ask, same, async () => null);
    expect(g.asked.filter((u) => u.includes("head_sha=")).length).toBe(1);
    expect(g.asked.some((u) => u.includes(`head_sha=${head}&per_page=20`))).toBe(true);
  });

  it("a run in both lists is read once", async () => {
    const both = { ...mine };
    const ask = (...a: string[]) => (a[1].includes("jobs") ? { value: { jobs: jobsOf(mine.id) } } : a[1].includes("check-runs") ? { value: { check_runs: [] } } : { value: { workflow_runs: [both] } });
    const r = await reading([head], ask, same, async () => null);
    expect(r.runs.filter((x) => x.id === mine.id).length).toBe(1);
  });

  it("a refused question about the head is a refused reading, which keeps the watch waiting", async () => {
    const r = await reading([head], github({ refuseHead: true }).ask, same, async () => null);
    expect(r.refused).toContain("HTTP 403");
    expect(r.runs).toEqual([]);
  });

  it("a short sha that cannot be expanded is said so, never skipped", async () => {
    const r = await reading(["abc1234"], github().ask, () => null, async () => null);
    expect(r.refused).toContain("abc1234");
  });
});

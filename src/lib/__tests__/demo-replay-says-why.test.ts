import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A DEMO REPLAY THAT FAILS SAYS WHY, AND SAYS NOTHING ELSE (2026-12-18; docs/claude/demo-club.md).
 * On 18 Dec 2026 it answered 503 `{"ok":false}` once and cured itself, and no record said what failed.
 * The log is public, so each case also looks for what must NOT be in it.
 */
const replay = vi.hoisted(() => ({ throws: null as unknown }));
vi.mock("@/lib/services/demo-club", () => ({
  demoMark: () => "",
  advanceDemoReplay: async () => {
    throw replay.throws;
  },
}));

import { GET } from "@/app/api/cron/demo-replay/route";
import { failureReason } from "@/lib/domain/failure-reason";
import { readVerbatim } from "./source";

const SECRET_TEXT = "Can't reach database server at zz-host.example.invalid:5432, player zz-Somebody";
const failure = (name: string, extra: object = {}) => Object.assign(new Error(SECRET_TEXT), { name }, extra);

/** Prisma's own shapes: a failure to connect is rethrown with its class and NO code. */
const CASES: [string, unknown, string][] = [
  ["the database could not be reached", failure("PrismaClientInitializationError"), "database-connect"],
  ["the client was given a code for it", failure("PrismaClientInitializationError", { errorCode: "P1001" }), "database-P1001"],
  ["no connection came free in time", failure("PrismaClientKnownRequestError", { code: "P2024" }), "database-P2024"],
  ["the database answered something unknown", failure("PrismaClientUnknownRequestError"), "database"],
  ["a fault of our own", new TypeError(SECRET_TEXT), "app-TypeError"],
  ["a plain error", new Error(SECRET_TEXT), "unknown"],
  ["a code that is not one of Prisma's", failure("Error", { code: `P1001 ${SECRET_TEXT}` }), "unknown"],
  ["a name that is not one we know", failure(SECRET_TEXT), "unknown"],
  ["something that is not an error", SECRET_TEXT, "unknown"],
  ["nothing at all", null, "unknown"],
];

describe("failureReason", () => {
  it.each(CASES)("%s", (_, error, reason) => {
    expect(failureReason(error)).toBe(reason);
  });
});

describe("the route's 503", () => {
  const saved = process.env.DEMO_REPLAY_TOKEN;
  beforeEach(() => {
    process.env.DEMO_REPLAY_TOKEN = "right-token";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.DEMO_REPLAY_TOKEN;
    else process.env.DEMO_REPLAY_TOKEN = saved;
    vi.restoreAllMocks();
  });

  it.each(CASES)("names the reason and nothing of the error: %s", async (_, error, reason) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    replay.throws = error;
    const res = await GET(new Request("http://localhost/api/cron/demo-replay", { headers: { authorization: "Bearer right-token" } }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason });
    // Vercel's daily call has no GitHub log, so the host's log is told too, in the same word.
    expect(logged.mock.calls).toEqual([["[demo-replay] failed:", reason]]);
  });
});

/** The step's own script, as GitHub runs it (`bash -e`), with `curl` answering what the case says. */
function runStep(curl: string, token = "zz-token") {
  const workflow = readVerbatim(".github/workflows/demo-replay.yml").replace(/\r/g, "");
  const at = workflow.indexOf("        run: |\n");
  expect(at, "the step's script was not found").toBeGreaterThan(-1);
  const script = workflow
    .slice(at + "        run: |\n".length)
    .split("\n")
    .map((l) => l.slice(10))
    .join("\n");
  const cwd = mkdtempSync(join(tmpdir(), "zz-demo-replay-"));
  try {
    const run = spawnSync("bash", ["-e"], { cwd, input: `curl() {\n${curl}\n}\n${script}`, encoding: "utf8", env: { ...process.env, DEMO_REPLAY_TOKEN: token } });
    expect(run.error).toBeUndefined();
    return { status: run.status, log: run.stdout };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe("the workflow's log", () => {
  it("passes on a 200 and prints its counts", () => {
    const { status, log } = runStep(`printf '%s' '{"ok":true,"holesWritten":3}' > answer.json; printf '200 '`);
    expect(log).toBe('answered 200: {"ok":true,"holesWritten":3}\n');
    expect(status).toBe(0);
  });

  it("names the route's reason on a 503", () => {
    const { status, log } = runStep(`printf '%s' '{"ok":false,"reason":"database-connect"}' > answer.json; printf '503 '`);
    expect(log).toBe("::error title=Demo replay failed::answered 503, reason: database-connect\n");
    expect(status).toBe(1);
  });

  it("names the host's own reason when the host answered for us, and prints none of its page", () => {
    const { status, log } = runStep(`printf '%s' 'zz-host page iad1::zz-request' > answer.json; printf '504 FUNCTION_INVOCATION_TIMEOUT'`);
    expect(log).toBe("::error title=Demo replay failed::answered 504, reason: FUNCTION_INVOCATION_TIMEOUT\n");
    expect(status).toBe(1);
  });

  it("says so when nothing answered, where it used to stop without a line", () => {
    const { status, log } = runStep(`printf '000 '; return 28`);
    expect(log).toBe("::error title=Demo replay failed::answered 000, reason: no-answer-curl-28\n");
    expect(status).toBe(1);
  });

  it("prints no answer that is not a plain word", () => {
    const { status, log } = runStep(`printf '%s' '{"ok":false,"reason":"zz-Somebody at zz-host.example.invalid"}' > answer.json; printf '503 zz-host.example.invalid'`);
    expect(log).toBe("::error title=Demo replay failed::answered 503, reason: none-given\n");
    expect(status).toBe(1);
  });

  it("still passes, saying so, when the secret is not set", () => {
    const { status, log } = runStep("return 99", "");
    expect(log).toContain("DEMO_REPLAY_TOKEN is not set");
    expect(status).toBe(0);
  });
});

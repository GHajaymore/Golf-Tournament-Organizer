import { describe, it, expect } from "vitest";
import { readdirSync, existsSync } from "node:fs";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";
import { ACTING_SIDES, PAYMENT_ACTS, TRANSITIONS, nextStatus } from "@/lib/domain/payment-record";

/**
 * NOTHING CONFIRMS A PAYMENT BY ITSELF (Ajay, 8 Dec 2026, rule 5: "no auto-confirm ever, and no reading of bank or
 * payment accounts").
 *
 * A recorded payment is settled by a PERSON: the receiver's Got it, or an organizer. So no path may exist from
 * anything that runs without a person pressing a button to the code that moves a record. Four sweeps, each with a
 * planted control:
 *
 *   1. THE WRITER IS REACHED ONLY FROM A SERVER ACTION. `services/payment-records.ts` may be imported only by files
 *      under `src/app/actions/` (a signed-in person's press). Not a route under `src/app/api/` (a cron, a webhook, a
 *      feed), not a page, not another service, not a script. And no route, cron or script imports an action that
 *      imports it, so the one door cannot be walked through from behind.
 *   2. NO ROUTE, CRON OR SCRIPT IMPORTS THE RULE either, so nothing that runs on a schedule even asks it.
 *   3. THE TABLE HAS NO ACTOR THAT IS NOT A PERSON, and no act that a clock performs: its sides are the payer, the
 *      receiver and an organizer; its acts name nothing automatic; `nextStatus` takes no time.
 *   4. THE RULE AND THE WRITER READ NO CLOCK TO DECIDE, and fetch nothing: no `Date.now`, no timer, no comparison of a
 *      stored time, no `fetch(` (a bank or payment feed), and every status the writer stores is `nextStatus`'s answer.
 */

const WRITER = "src/lib/services/payment-records.ts";
const RULE = "src/lib/domain/payment-record.ts";

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "__tests__" || e.name === "node_modules" || e.name.startsWith(".")) continue;
      walk(rel, out);
    } else if (/\.(ts|tsx|mjs|js|cjs)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(rel);
  }
  return out;
}

type Source = { path: string; src: string };

/** A module specifier as a repository path with no extension: `@/x` is `src/x`, `./x` is beside the importer. */
function resolveSpec(from: string, spec: string): string {
  let p: string;
  if (spec.startsWith("@/")) p = `src/${spec.slice(2)}`;
  else if (spec.startsWith(".")) {
    const parts = from.split("/").slice(0, -1);
    for (const seg of spec.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg !== ".") parts.push(seg);
    }
    p = parts.join("/");
  } else p = spec;
  return p.replace(/\.(ts|tsx|mjs|js)$/, "");
}

/** Does the file at `path` import (statically, dynamically or by require) the module `target` (no extension)? */
function imports(path: string, src: string, target: string): boolean {
  const specs = [
    ...src.matchAll(/\bfrom\s+["']([^"']+)["']/g),
    ...src.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
    ...src.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g),
    ...src.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
  ].map((m) => m[1]);
  return specs.some((s) => resolveSpec(path, s) === target);
}

const TO_WRITER = WRITER.replace(/\.ts$/, "");
const TO_RULE = RULE.replace(/\.ts$/, "");

/** Runs without a person pressing a button: a route, anything cron, a script, the middleware, instrumentation. */
function isUnattended(path: string): boolean {
  return (
    path.startsWith("src/app/api/") ||
    /cron/i.test(path) ||
    path.startsWith("scripts/") ||
    /^src\/(middleware|instrumentation)/.test(path) ||
    /(^|\/)route\.(ts|js)$/.test(path)
  );
}

/** Every way the writer or the rule is reached from where nobody is pressing. */
export function unattendedPaths(files: Source[]): string[] {
  const out: string[] = [];
  const doors = new Set<string>();
  for (const f of files) {
    if (f.path === WRITER) continue;
    if (imports(f.path, f.src, TO_WRITER)) {
      if (f.path.startsWith("src/app/actions/") && /^\s*["']use server["']/.test(f.src)) doors.add(f.path);
      else out.push(`${f.path} imports the payment writer: only a server action (src/app/actions, "use server") may`);
    }
    if (f.path !== RULE && isUnattended(f.path) && imports(f.path, f.src, TO_RULE)) out.push(`${f.path} runs unattended and imports the payment rule`);
  }
  for (const f of files) {
    if (!isUnattended(f.path)) continue;
    for (const door of doors) {
      if (imports(f.path, f.src, door.replace(/\.ts$/, ""))) {
        out.push(`${f.path} runs unattended and imports ${door}, which reaches the payment writer`);
      }
    }
  }
  return out;
}

describe("1 and 2: nothing that runs unattended reaches a payment's status", () => {
  it("CONTROL: a cron, a webhook, a service and a script that reach it are caught; a server action is not", () => {
    const action: Source = {
      path: "src/app/actions/zz-pay.ts",
      src: `"use server";\nimport { applyPaymentAct } from "@/lib/services/payment-records";`,
    };
    expect(unattendedPaths([action])).toEqual([]);
    const planted: Source[] = [
      { path: "src/app/api/cron/zz-confirm/route.ts", src: `import { applyPaymentAct } from "@/lib/services/payment-records";` },
      { path: "src/app/api/zz-bank-feed/route.ts", src: `const { nextStatus } = await import("@/lib/domain/payment-record");` },
      { path: "src/lib/services/zz-sweeper.ts", src: `import { applyPaymentAct } from "./payment-records";` },
      { path: "scripts/zz-confirm-all.mjs", src: `const m = require("../src/lib/services/payment-records.ts");` },
      { path: "src/app/actions/zz-not-a-door.ts", src: `import { applyPaymentAct } from "@/lib/services/payment-records";` },
      action,
      { path: "src/app/api/zz-hook/route.ts", src: `import { pay } from "@/app/actions/zz-pay";` },
    ];
    const found = unattendedPaths(planted);
    expect(found, found.join(" | ")).toHaveLength(6);
    for (const p of ["cron/zz-confirm", "zz-bank-feed", "zz-sweeper", "zz-confirm-all", "zz-not-a-door", "zz-hook"]) {
      expect(found.some((f) => f.includes(p)), p).toBe(true);
    }
  });

  it("finds the app at all", () => {
    const files = walk("src");
    expect(files.length).toBeGreaterThan(500);
    expect(files.some((f) => f.startsWith("src/app/api/") && /cron/.test(f))).toBe(true);
  });

  it("in the app and its scripts, nothing unattended reaches the writer or the rule", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files: Source[] = [...walk("src"), ...walk("scripts")].map((path) => ({ path, src: readSource(path) }));
    expect(unattendedPaths(files)).toEqual([]);
  });
});

describe("3: the table's actors are people, and none of its acts is a clock's", () => {
  it("every cell is moved by the payer, the receiver or an organizer", () => {
    for (const t of TRANSITIONS) for (const by of t.by) expect([...ACTING_SIDES]).toContain(by);
    expect([...ACTING_SIDES]).toEqual(["payer", "receiver", "staff"]);
  });

  it("no act names anything automatic", () => {
    for (const act of PAYMENT_ACTS) expect(act).not.toMatch(/auto|expire|timeout|time|cron|system|webhook|feed|bank|sync|import/i);
  });

  it("nextStatus is asked with a status, an act and a side: no time", () => {
    expect(nextStatus.length).toBe(3);
    // A side the table does not know is nobody: a made-up actor such as a job is refused.
    expect(nextStatus("waiting", "got-it", "system" as never)).toHaveProperty("refused");
  });
});

describe("4: the rule and the writer read no clock to decide, and fetch nothing", () => {
  const CLOCK = /\bDate\.now\b|\bsetTimeout\b|\bsetInterval\b|\.getTime\s*\(|\b(?:lt|lte|gt|gte)\s*:\s*new Date/;

  it("CONTROL: the clock and fetch patterns catch what they are for", () => {
    expect(CLOCK.test("if (Date.now() - r.createdAt.getTime() > WEEK)")).toBe(true);
    expect(CLOCK.test("where: { createdAt: { lt: new Date(x) } }")).toBe(true);
    expect(CLOCK.test("settledAt: new Date()")).toBe(false);
    expect(/\bfetch\s*\(/.test("await fetch(bankFeedUrl)")).toBe(true);
  });

  it("the rule reads no Date at all", () => {
    expect(readSource(RULE)).not.toMatch(/\bDate\b/);
    expect(readSource(RULE)).not.toMatch(/\bfetch\s*\(/);
  });

  it("the writer reads no clock and fetches nothing", () => {
    const src = readSource(WRITER);
    expect(src).not.toMatch(CLOCK);
    expect(src).not.toMatch(/\bfetch\s*\(/);
  });

  it("CONTROL: the write reader finds a status written by hand", () => {
    expect(statusesWritten(`await tx.paymentRecord.update({ where: { id }, data: { status: "settled" } });`)).toEqual(['"settled"']);
    expect(statusesWritten(`await tx.paymentRecord.create({ data: { a: { b: 1 }, status: to } });`)).toEqual(["to"]);
  });

  it("every status the writer stores is nextStatus's answer", () => {
    const src = readSource(WRITER);
    const stored = statusesWritten(src);
    expect(stored.length, "the writer's create and update were not found").toBe(2);
    expect(new Set(stored)).toEqual(new Set(["to"]));
    expect(src.match(/const to = nextStatus\(/g)?.length).toBe(2);
  });
});

/** The value given to `status` in each `paymentRecord` write call (create, update, upsert, updateMany, createMany). */
function statusesWritten(src: string): string[] {
  const out: string[] = [];
  const call = /\.paymentRecord\.(create|createMany|update|updateMany|upsert)\s*\(/g;
  for (const m of src.matchAll(call)) {
    let depth = 0;
    let end = m.index! + m[0].length - 1;
    for (let i = end; i < src.length; i++) {
      if (src[i] === "(") depth++;
      else if (src[i] === ")" && --depth === 0) {
        end = i;
        break;
      }
    }
    const args = src.slice(m.index!, end);
    const s = args.match(/\bstatus:\s*([^,}\s]+)/);
    out.push(s ? s[1] : "(none)");
  }
  return out;
}

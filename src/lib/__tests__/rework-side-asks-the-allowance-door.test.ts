import { describe, it, expect } from "vitest";
import { readSource } from "./source";
import { REWORK_WAY_OUT } from "@/lib/domain/best-ball-side-rework";

/**
 * "RE-WORK THIS SIDE'S ALLOWANCE" TAKES THE ALLOWANCE'S DOOR, IN ORDER, BEFORE IT WRITES (F-1515-2; PE design of
 * 10 Dec 2026, section 2).
 *
 * The press changes a side's allowance, so it asks what the Best Ball count asks (`setStageCountBest`): staff, the
 * `rounds` scope COMPLETION-ONLY (never the launch-held `refuseIfLocked`, which would shut the press on the very day
 * it is needed), a finished round refused, then the rounds rule (`beforeTermChange`, kind `allowance`), whose
 * refusal and question are returned. The one write (`reworkSide`) comes after all of them, and the recompute and log
 * (`afterTermChange`) after the write. The write itself is one transaction under the event's lock, keyed on the side.
 * Real rows: `rework-side-allowance.audit.test.ts`.
 */

const TEAMS = "src/app/actions/teams.ts";

function body(file: string, name: string): string {
  const src = readSource(file);
  const at = src.indexOf(`export async function ${name}(`);
  expect(at, `${name} is not in ${file}`).toBeGreaterThan(-1);
  const next = src.indexOf("export ", at + 1);
  return src.slice(at, next === -1 ? undefined : next);
}

/** The positions of each mark in a body, in order, or -1. */
const where = (b: string, marks: RegExp[]) => marks.map((m) => b.search(m));

describe("reworkSideAllowance asks the allowance's door before it writes", () => {
  const b = body(TEAMS, "reworkSideAllowance");

  it("asks staff first, then completion-only, the finished round, then the rounds rule — and only then writes and logs", () => {
    const [staff, completed, finished, rule, write, log] = where(b, [
      /await requireStaff\(\)/,
      /const completed = await refuseIfCompleted\(eventId, "rounds", "re-work a side’s allowance"\);\s*if \(completed\) return completed;/,
      /if \(facts\.round\.finished\) return \{ ok: false, error: reworkFinishedRefusal\(label\) \};/,
      /const gate = await beforeTermChange\(eventId, stageId, \{ kind: "allowance" \}/,
      /reworkSide\(eventId, stageId, side\.id, \{/,
      /if \(gate\.go\) await afterTermChange\(eventId, \{ \.\.\.gate\.go, cards \}, record\);\s*else await logAudit\(eventId, "round\.recomputed", record\);/,
    ]);
    for (const [name, at] of Object.entries({ staff, completed, finished, rule, write, log })) expect(at, `${name} is missing`).toBeGreaterThan(-1);
    expect(staff).toBeLessThan(completed);
    expect(completed).toBeLessThan(finished);
    expect(finished).toBeLessThan(rule);
    expect(rule).toBeLessThan(write);
    expect(write).toBeLessThan(log);
  });

  it("never asks the launch-held lock, and returns the rule's refusal and its question", () => {
    expect(b).not.toMatch(/refuseIfLocked\(/);
    expect(b).toMatch(/if \("refused" in gate\) return gate\.refused;/);
    expect(b).toMatch(/if \("asked" in gate\) return \{ \.\.\.gate\.asked, cards, \.\.\.reworkAsk\(/);
    // A confirm only when it is exactly `true`: a public endpoint is called with whatever the caller likes.
    expect(b).toMatch(/const confirmed = force === true;/);
    expect(b).toMatch(/force: confirmed/);
  });

  it("writes through the one sink, which keys the write on the side's members in the one round, under the event's lock", () => {
    expect(b).not.toMatch(/prisma\.\w+\.(create|update|updateMany|upsert|delete|deleteMany)\(/);
    const sink = readSource("src/lib/services/round-handicap.ts");
    const at = sink.indexOf("export async function reworkSide(");
    expect(at).toBeGreaterThan(-1);
    // The function, to its closing brace at the start of a line (the file may be CRLF).
    const end = /\r?\n\}\r?\n/.exec(sink.slice(at));
    expect(end, "reworkSide has no closing brace").not.toBeNull();
    const fn = sink.slice(at, at + end!.index);
    // Under the lock, completion and the finished round are asked again, before the write (PE review of #1748, M2).
    const [lock, completed, finished, write] = where(fn, [
      /await lockEventFirst\(tx, eventId\);/,
      /const completed = await door\.completedNow\(tx\);\s*if \(completed\) return completed;/,
      /if \(facts\?\.round\.finished\) return \{ ok: false as const, error: reworkFinishedRefusal\(door\.label\) \};/,
      /tx\.roundHandicap\.updateMany\(/,
    ]);
    expect(lock).toBeGreaterThan(-1);
    expect(completed).toBeGreaterThan(lock);
    expect(finished).toBeGreaterThan(completed);
    expect(write).toBeGreaterThan(finished);
    expect(b).toMatch(/completedNow: \(tx\) => refuseIfCompleted\(eventId, "rounds", "re-work a side’s allowance", tx\)/);
    // The round's freeze runs on its own connection, so it must never be called while this one holds the Event row.
    expect(fn.indexOf("freezeRoundHandicaps(")).toBeLessThan(fn.indexOf("prisma.$transaction("));
    expect(fn.slice(fn.indexOf("prisma.$transaction("))).not.toMatch(/freezeRoundHandicaps\(/);
    expect(fn).toMatch(/where: \{ eventId, stageId, playerId: \{ in: side\.memberIds \}, frozen: \{ not: null \} \}/);
    expect(fn).toMatch(/data: \{ frozenAllowance: side\.plan\.to \}/);
    // The side's start is A062's record, never the re-work's.
    expect(fn).not.toMatch(/sideInRound|beganAt|thereAtFreeze/);
  });

  it("draws the screen again before it says there is nothing to re-work, both times (a press on a stale screen)", () => {
    const returns = b.split("return { ok: true, done: REWORK_NOTHING };");
    expect(returns, "a nothing-to-re-work return was added or lost").toHaveLength(3);
    for (const before of returns.slice(0, 2)) expect(before.trimEnd().endsWith("await refresh();"), before.slice(-120)).toBe(true);
  });

  it("no side is told it keeps the figure it BEGAN at, nor asked whether its players started together (GPL, 11 Dec 2026)", () => {
    for (const file of ["src/lib/round-allowance.ts", "src/lib/domain/best-ball-side-rework.ts", "src/lib/guide-steps.ts", "src/lib/player-help.ts"]) {
      expect(readSource(file), file).not.toMatch(/started together|it began the round at|the side began at/);
    }
    expect(readSource("src/lib/round-allowance.ts")).toContain("% in this round. A ");
  });

  it("a partner who was on the side and arrived late is never told to leave it: Rule 23.4 (Golf Pro, 11 Dec 2026)", () => {
    const files = ["src/lib/round-allowance.ts", "src/lib/domain/best-ball-side-rework.ts", "src/lib/guide-steps.ts", "src/lib/player-help.ts", "src/components/SideAllowanceRework.tsx"];
    for (const file of files) expect(readSource(file), file).not.toContain("joined part-way");
    expect(REWORK_WAY_OUT).toBe(
      "If these were the side’s players when it started the round, re-work this side’s allowance, even if one of them arrived late. " +
        "If a partner withdrew or a player was added to the side during the round, leave it: the side keeps its figure.",
    );
    // The guide quotes the line the screen draws, word for word.
    expect(readSource("src/lib/guide-steps.ts")).toContain(REWORK_WAY_OUT);
  });

  it("CONTROL: the order check sees a body that writes before it asks", () => {
    const planted = `reworkSide(eventId, stageId, side.id); const gate = await beforeTermChange(eventId, stageId, { kind: "allowance" }`;
    const [rule, write] = where(planted, [/const gate = await beforeTermChange\(eventId, stageId, \{ kind: "allowance" \}/, /reworkSide\(eventId, stageId, side\.id\)/]);
    expect(write).toBeLessThan(rule);
  });
});

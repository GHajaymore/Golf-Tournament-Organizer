import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource, stripComments } from "./source";

/**
 * A KNOCKOUT RESULT HAS ONE DELETE, AND NOTHING CHANGES ONE WITHOUT ASKING
 * (review of #1143: one rule, one place, part 3, the sweep).
 *
 * `laterTieHold` is the rule ("never take a result back from under a later one")
 * and `resultHeldBecause` the one reader of its facts. Both are only as good as
 * the doors that ask them, so this refuses the shape of a door that does not:
 *
 *   1. a `BracketWinner` is DELETED in two places only: `clearTieResult`, the one
 *      taking-back, and `purge` (a whole tournament deleted);
 *   2. one is UPDATED in two places only: `writeBracketWinner`, the one write,
 *      and `setBracketResult`, the margin (which moves nothing on the draw);
 *   3. every action that calls `clearTieResult` or `writeBracketWinner` either
 *      asks `resultHeldBecause` or refuses a tie that already has a result
 *      (`if (m.winnerId)`): it only ever fills an empty tie;
 *   4. the first result on a tie is written by `tieWriteUnderLock` (n14, 23 Dec 2026), under the event's lock,
 *      and it refuses a decided tie itself (`if (m.winnerId)`); the two that run it in their own transaction
 *      (`recordTieUnderLock`, `approveTieReportUnderLock`) write through it and never the row directly;
 *   5. the winner of a flight that holds one player is written by `recordLoneWinnerUnderLock` (24 Dec 2026), which nobody played
 *      for: under the event's lock too, and it refuses one already recorded itself.
 *
 * Read through `readSource`, comments stripped: prose naming a gate is not one.
 * The control at the foot proves the check sees a door that does not ask.
 */

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(name)) out.push(path.replace(/\\/g, "/"));
  }
  return out;
}

const ALL = sourceFiles("src").map((path) => ({ path, src: readSource(path) }));

function filesWith(pattern: RegExp): string[] {
  return ALL.filter((f) => pattern.test(f.src)).map((f) => f.path).sort();
}

/** Each top-level function of a source, by name: from its declaration to the next one. */
function functionsOf(src: string): { name: string; body: string }[] {
  const starts = [...src.matchAll(/^(?:export )?async function (\w+)/gm)];
  return starts.map((m, i) => ({ name: m[1], body: src.slice(m.index!, starts[i + 1]?.index ?? src.length) }));
}

/** The one write. Not an action: it trusts its caller to have asked. */
const SINKS = ["writeBracketWinner"];
/** What changes or takes back a result: a door that calls one asks the rule. */
const CALLS_ONE = /\b(clearTieResult|writeBracketWinner)\(/;
/** What only ever fills an EMPTY tie, under the event's lock: each refuses a decided tie itself (asserted below). */
const FILLS_EMPTY = /\b(recordTieUnderLock|approveTieReportUnderLock|recordLoneWinnerUnderLock)\(/;

/** The functions that write a knockout result without asking the rule or refusing a decided tie. */
function doorsThatDoNotAsk(src: string): string[] {
  return functionsOf(src)
    .filter((f) => !SINKS.includes(f.name) && CALLS_ONE.test(f.body))
    .filter((f) => !/\bresultHeldBecause\(/.test(f.body) && !/if \(m\.winnerId\)/.test(f.body))
    .map((f) => f.name);
}

describe("a knockout result has one delete, and nothing changes one without asking", () => {
  it("is deleted only by clearTieResult and by purging a whole tournament", () => {
    expect(filesWith(/bracketWinner\.delete(Many)?\(/)).toEqual(["src/lib/services/knockout-result.ts", "src/lib/services/purge.ts"]);
  });

  it("is updated only by the one write and the margin", () => {
    expect(filesWith(/bracketWinner\.(update|updateMany|upsert)\(/)).toEqual(["src/app/actions/tournament.ts", "src/lib/services/knockout-result.ts"]);
    const writersIn = (path: string) =>
      functionsOf(readSource(path))
        .filter((f) => /bracketWinner\.(update|updateMany|upsert)\(/.test(f.body))
        .map((f) => f.name);
    expect(writersIn("src/lib/services/knockout-result.ts")).toEqual(["writeBracketWinner"]);
    expect(writersIn("src/app/actions/tournament.ts")).toEqual(["setBracketResult"]);
  });

  it("the first result is written only under the lock, by the one write that refuses a decided tie", () => {
    const fns = functionsOf(readSource("src/lib/services/knockout-result.ts"));
    const body = (name: string) => fns.find((f) => f.name === name)?.body ?? "";
    const under = body("tieWriteUnderLock");
    expect(under.indexOf("if (m.winnerId)"), "tieWriteUnderLock no longer refuses a tie that has a result").toBeGreaterThan(-1);
    expect(under.indexOf("if (m.winnerId)")).toBeLessThan(under.indexOf("writeBracketWinner("));
    for (const name of ["recordTieUnderLock", "approveTieReportUnderLock"]) {
      expect(body(name), `${name} no longer writes through tieWriteUnderLock`).toMatch(/\btieWriteUnderLock\(/);
      expect(body(name), `${name} writes the row itself, past the one write`).not.toMatch(/\bwriteBracketWinner\(|bracketWinner\.(create|update)/);
    }
  });

  it("the only player of a flight is recorded under the lock, by a write that refuses one already recorded", () => {
    const lone = functionsOf(readSource("src/lib/services/knockout-result.ts")).find((f) => f.name === "recordLoneWinnerUnderLock")?.body ?? "";
    const at = (words: string) => lone.indexOf(words);
    expect(at("await lockEventFirst(tx, eventId);"), "recordLoneWinnerUnderLock no longer locks the event first").toBeGreaterThan(-1);
    expect(at("await lockEventFirst(tx, eventId);")).toBeLessThan(at("loadEventStateUncached("));
    expect(at("if (m.winnerId)"), "recordLoneWinnerUnderLock no longer refuses a flight that has a winner").toBeGreaterThan(-1);
    expect(at("if (m.winnerId)")).toBeLessThan(at("writeBracketWinner("));
  });

  it("every action that records or takes back a result asks the rule, or fills only an empty tie", () => {
    const callers: string[] = [];
    for (const file of readdirSync("src/app/actions").filter((f) => f.endsWith(".ts"))) {
      const src = readSource("src/app/actions", file);
      callers.push(...functionsOf(src).filter((f) => (CALLS_ONE.test(f.body) || FILLS_EMPTY.test(f.body)) && !SINKS.includes(f.name)).map((f) => `${file}:${f.name}`));
      expect(doorsThatDoNotAsk(src), `${file}: these write a knockout result without asking resultHeldBecause`).toEqual([]);
    }
    // The doors as they are, so a new one is read here before it is trusted.
    expect(callers.sort()).toEqual([
      "knockout-results.ts:recordWinnerWithoutAMatch",
      "knockout-results.ts:takeBackWinnerWithoutAMatch",
      "knockout-results.ts:undoTieResult",
      "tournament.ts:approveBracketReport",
      "tournament.ts:recordTieResult",
      "tournament.ts:setBracketWinner",
    ]);
  });

  it("CONTROL: the check sees a door that does not ask, and passes one that does", () => {
    const bad = stripComments(`
      export async function sneaky(key: string) {
        // resultHeldBecause( is only named here, in a comment
        await clearTieResult("e", key);
      }
      export async function sneakyInATransaction(key: string) {
        await takeBackAwardsWith("e", "x", async (tx) => { await writeBracketWinner(tx, "e", key, "w", ""); });
      }
      export async function honest(key: string) {
        const held = resultHeldBecause(state, key);
        if (held) return;
        await clearTieResult("e", key);
      }
      export async function fillsOnlyEmpty(key: string) {
        if (m.winnerId) return;
        await writeBracketWinner(tx, { eventId: "e", key, winnerId: "w", result: "", players: "a|b" });
      }
    `).replace(/^[ \t]+/gm, ""); // declared at the margin, as a source file declares them
    expect(doorsThatDoNotAsk(bad)).toEqual(["sneaky", "sneakyInATransaction"]);
  });
});

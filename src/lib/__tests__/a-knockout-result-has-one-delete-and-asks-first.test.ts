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
 *   3. every action that calls `clearTieResult` or `writeBracketWinner` asks `resultHeldBecause`, itself or in
 *      `tieAsSeenUnderLock`, the one read of a tie before its result is changed or taken back, which asks it last;
 *   4. the first result on a tie is written by `tieWriteUnderLock` (n14, 23 Dec 2026), under the event's lock,
 *      and it refuses a decided tie itself (`asThePageShowed`, 24 Dec 2026); the two that run it in their own transaction
 *      (`recordTieUnderLock`, `approveTieReportUnderLock`) write through it and never the row directly;
 *   5. the winner of a flight that holds one player is written by `recordLoneWinnerUnderLock` (24 Dec 2026), which nobody played
 *      for: under the event's lock too, and one already recorded is asked of the same check;
 *   6. every one of them, the margin and the play-off for third included, asks `asThePageShowed` of the result as it is under the
 *      lock, before it writes: two staff on the same tie, and one result replaced or deleted the other's (24 Dec 2026);
 *   7. a player's report is approved or turned down through `reportAsSeenUnderLock`, which asks `reportAsThePageShowed`, after the
 *      lock and before anything is written or a draw is asked.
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

/** The functions that change or take back a knockout result without asking the rule. */
function doorsThatDoNotAsk(src: string): string[] {
  return functionsOf(src)
    .filter((f) => !SINKS.includes(f.name) && CALLS_ONE.test(f.body))
    .filter((f) => !/\b(resultHeldBecause|tieAsSeenUnderLock)\(/.test(f.body))
    .map((f) => f.name);
}

/**
 * TWO STAFF ON THE SAME TIE (24 Dec 2026): what puts a result on a tie or takes one off, and the asks that compare it first with what
 * the page showed. `tieAsSeenUnderLock` and `playOffRefusedUnderLock` ask `asThePageShowed` themselves, which is checked below.
 */
const PUTS_OR_TAKES = /\b(clearTieResult|writeBracketWinner)\(|\bbracketWinner\.(create|update|upsert|delete)\w*\(/;
const ASKS_WHAT_IT_SHOWED = /\b(asThePageShowed|tieAsSeenUnderLock)\(/;
/** The two writes, which trust their caller; and the deletes that are not a press on a tie. */
const NOT_A_PRESS: Record<string, string> = {
  writeBracketWinner: "the one write, on its caller's transaction",
  clearTieResult: "the one taking-back, on its caller's transaction",
  purgeRound: "a round deleted by a deliberate press, and its results with it",
};
/** The functions of a source that move a result with no word of what the page showed, or write before they ask. */
function writersThatDoNotCompare(src: string): string[] {
  return functionsOf(src)
    .filter((f) => !(f.name in NOT_A_PRESS) && PUTS_OR_TAKES.test(f.body))
    .filter((f) => {
      const asks = f.body.search(ASKS_WHAT_IT_SHOWED);
      return asks < 0 || asks > f.body.search(PUTS_OR_TAKES);
    })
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
    const refuses = under.search(/const asked = asThePageShowed\(tieStands\(m\), input\.pressed\);\s*if \(!asked\.ok\) return asked;/);
    expect(refuses, "tieWriteUnderLock no longer refuses a tie that has a result").toBeGreaterThan(-1);
    expect(refuses).toBeLessThan(under.indexOf("writeBracketWinner("));
    for (const name of ["recordTieUnderLock", "approveTieReportUnderLock"]) {
      expect(body(name), `${name} no longer writes through tieWriteUnderLock`).toMatch(/\btieWriteUnderLock\(/);
      expect(body(name), `${name} writes the row itself, past the one write`).not.toMatch(/\bwriteBracketWinner\(|bracketWinner\.(create|update)/);
    }
  });

  it("the only player of a flight is recorded under the lock, by a write that asks whether she is recorded already", () => {
    const lone = functionsOf(readSource("src/lib/services/knockout-result.ts")).find((f) => f.name === "recordLoneWinnerUnderLock")?.body ?? "";
    const at = (words: string) => lone.indexOf(words);
    expect(at("await lockEventFirst(tx, eventId);"), "recordLoneWinnerUnderLock no longer locks the event first").toBeGreaterThan(-1);
    expect(at("await lockEventFirst(tx, eventId);")).toBeLessThan(at("loadEventStateUncached("));
    expect(at("asThePageShowed(loneStands(lone)"), "recordLoneWinnerUnderLock no longer asks whether the flight has a winner").toBeGreaterThan(-1);
    expect(at("asThePageShowed(loneStands(lone)")).toBeLessThan(at("writeBracketWinner("));
  });

  it("every action that records or takes back a result asks the rule, or writes through the one write of a first result", () => {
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

  it("every writer of a tie's result compares it, under the lock, with what the page showed", () => {
    const service = "src/lib/services/knockout-result.ts";
    const met: string[] = [];
    for (const { path, src } of ALL) {
      if (!PUTS_OR_TAKES.test(src)) continue;
      met.push(...functionsOf(src).filter((f) => !(f.name in NOT_A_PRESS) && PUTS_OR_TAKES.test(f.body)).map((f) => f.name));
      expect(writersThatDoNotCompare(src), `${path}: these move a knockout result, and never ask whether it is the one the page showed`).toEqual([]);
    }
    expect([...new Set(met)].sort(), "the writers as they are, so a new one is read here before it is trusted").toEqual([
      "recordLoneWinnerUnderLock", "setBracketResult", "setBracketWinner", "takeBackWinnerWithoutAMatch", "tieWriteUnderLock", "undoTieResult",
    ]);
    // The two that ask for others ask it themselves, and the play-off for third, whose result is a match's, asks before it is cleared.
    const body = (path: string, name: string) => functionsOf(readSource(path)).find((f) => f.name === name)?.body ?? "";
    for (const name of ["tieAsSeenUnderLock", "playOffRefusedUnderLock"]) expect(body(service, name), name).toMatch(/\basThePageShowed\(/);
    const clears = body("src/app/actions/tournament.ts", "clearMatch");
    expect(clears.indexOf("await playOffRefusedUnderLock(tx,"), "Clear the result on the play-off for third").toBeGreaterThan(clears.indexOf("await lockEventFirst(tx, eventId);"));
    expect(clears.indexOf("await playOffRefusedUnderLock(tx,")).toBeLessThan(clears.indexOf("tx.match.updateMany("));
  });

  it("a report is approved or turned down only as the page showed it, asked under the lock and before anything else", () => {
    const fns = functionsOf(readSource("src/lib/services/knockout-result.ts"));
    const body = (name: string) => fns.find((f) => f.name === name)?.body ?? "";
    const FIRST = /await lockEventFirst\(tx, input\.eventId\);\s*const asSeen = await reportAsSeenUnderLock\(tx, input, "(approve|turn down)"\);\s*if \(!asSeen\.ok\) return asSeen;/;
    expect(FIRST.exec(body("approveTieReportUnderLock"))?.[1]).toBe("approve");
    expect(FIRST.exec(body("setTieReportAsideUnderLock"))?.[1]).toBe("turn down");
    const asks = body("reportAsSeenUnderLock");
    expect(asks).toMatch(/\breportAsThePageShowed\(/);
    expect(asks, "it reads, and writes nothing").not.toMatch(/\.(create|update|upsert|delete)\w*\(|askTheOwedDraw|keepPublishedDraw/);
    // CONTROL: the draw asked before the report is not this.
    expect(FIRST.test('await lockEventFirst(tx, input.eventId);\nawait askTheOwedDraw(tx, input.eventId, input.actor);\nconst asSeen = await reportAsSeenUnderLock(tx, input, "approve");\nif (!asSeen.ok) return asSeen;')).toBe(false);
  });

  it("CONTROL: a writer that never asks what the page showed is found, one that asks after it has written too, and one that asks first passes", () => {
    const planted = `
      export async function zzNeverAsks(key: string) {
        if (resultHeldBecause(state, key)) return;
        await clearTieResult("e", key, tx);
      }
      export async function zzAsksTooLate(key: string) {
        await writeBracketWinner(tx, row);
        const asked = asThePageShowed(tieStands(m), pressed);
      }
      export async function zzWritesTheRowItself(key: string) {
        await tx.bracketWinner.updateMany({ where: { key }, data: { winnerId } });
      }
      export async function zzAsksFirst(key: string) {
        const asSeen = await tieAsSeenUnderLock(tx, { eventId, key, seen, pressed });
        if (!asSeen.ok) return asSeen;
        await clearTieResult("e", key, tx);
      }
    `.replace(/^[ \t]+/gm, "");
    expect(writersThatDoNotCompare(planted)).toEqual(["zzNeverAsks", "zzAsksTooLate", "zzWritesTheRowItself"]);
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
      export async function honestThroughTheOneRead(key: string) {
        const asSeen = await tieAsSeenUnderLock(tx, { eventId: "e", key, seen, pressed });
        if (!asSeen.ok) return asSeen;
        await clearTieResult("e", key, tx);
      }
    `).replace(/^[ \t]+/gm, ""); // declared at the margin, as a source file declares them
    expect(doorsThatDoNotAsk(bad)).toEqual(["sneaky", "sneakyInATransaction"]);
  });
});

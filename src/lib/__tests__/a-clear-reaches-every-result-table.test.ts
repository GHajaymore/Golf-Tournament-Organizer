import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * A CLEAR REACHES EVERY RESULT TABLE, OR SAYS WHY NOT (N4, GPL ruling 11 Dec 2026).
 *
 * `clearRoundScores` deleted players' cards and blanked matches, and never touched `TeamScorecard`: the only delete of
 * that table was the purge. So a whole-round clear released the freeze and every side's start while the side cards
 * stayed. The tables a result is made of are already listed in ONE place, the completed-lock sweep's `WRITES`
 * (`every-score-writer-asks-the-completed-lock.test.ts`). This reads that list and holds the clear to it: every result
 * table is deleted or blanked inside `clearRoundScores`, ON ITS TRANSACTION (`tx.`), or named below with the fact that
 * keeps it. A new result table added to that list is red here the day it lands, until the clear reaches it or says why.
 */

/** Result tables a clear deliberately leaves, each with the fact that makes it so. */
const KEPT_BY_A_CLEAR: Record<string, string> = {
  bracketWinner: "a knockout's winner is recorded on the Bracket and cleared there: Score entry offers Clear scores on a knockout only in pairs, for the sides' cards",
  bracketReport: "a player's report of a knockout result, cleared with the tie on the Bracket, as its winner is",
};

/** The result tables, as the completed-lock sweep names them in `WRITES`. */
function resultTables(sweepSource: string): string[] {
  const m = /\(prisma\|tx\|db\)\\\.\(([a-zA-Z|]+)\)\\\./.exec(sweepSource);
  return m ? m[1].split("|") : [];
}

/** The tables a body deletes or blanks on its transaction. */
function clearedOnTheTransaction(body: string): Set<string> {
  return new Set([...body.matchAll(/\btx\.([a-zA-Z]+)\.(?:deleteMany|updateMany)\(/g)].map((m) => m[1]));
}

const body = (() => {
  const src = readSource("src/app/actions/tournament.ts");
  const from = src.indexOf("export async function clearRoundScores(");
  expect(from, "clearRoundScores should exist").toBeGreaterThan(-1);
  const to = src.indexOf("\nexport ", from + 10);
  return src.slice(from, to > from ? to : undefined);
})();
const tables = resultTables(readSource("src/lib/__tests__/every-score-writer-asks-the-completed-lock.test.ts"));

describe("a clear reaches every result table, or says why not", () => {
  it("CONTROL: the list is read from the completed-lock sweep, and a clear that leaves the side cards is seen", () => {
    expect(tables).toEqual(expect.arrayContaining(["match", "matchScorecard", "teamScorecard", "scorecard", "leaguePlayoffHole", "roundHandicap"]));
    const planted = "{ await tx.scorecard.deleteMany({}); await tx.match.updateMany({}); await prisma.teamScorecard.deleteMany({}); }";
    const reached = clearedOnTheTransaction(planted);
    expect(reached.has("scorecard")).toBe(true);
    // Off the transaction is not reached: it would commit on its own, and a failure after it would half-clear the round.
    expect(reached.has("teamScorecard")).toBe(false);
  });

  it("every result table is deleted or blanked inside clearRoundScores' transaction, or kept for a stated fact", () => {
    const reached = clearedOnTheTransaction(body);
    const missed = tables.filter((t) => !reached.has(t) && !(t in KEPT_BY_A_CLEAR));
    expect(missed, "clear it in clearRoundScores (on `tx`), or name it in KEPT_BY_A_CLEAR with the reason").toEqual([]);
  });

  /**
   * AND IT ASKS ABOUT EVERY KIND OF SCORE IT EMPTIES (19 Dec 2026). A table cleared and not marked is a score taken that no page was
   * asked about; one marked and not held first can be saved between the question and the delete.
   */
  it("every table a clear empties is one whose scores the page names, and whose rows are held before they are asked about", () => {
    const marks = readSource("src/lib/services/scores-shown.ts");
    const NOT_A_SCORE = ["roundHandicap"]; // the figure the round was played off, released with the scores it was taken for
    const emptied = [...clearedOnTheTransaction(body)].filter((t) => !NOT_A_SCORE.includes(t));
    expect(emptied.length, "CONTROL: the sweep sees what a clear empties").toBeGreaterThanOrEqual(5);
    for (const t of emptied) {
      expect(marks, `${t} is emptied by a clear, and no mark is made of it`).toContain(`db.${t}.findMany(`);
      const model = `"${t[0].toUpperCase()}${t.slice(1)}"`;
      const held = (marks + body).split("\n").some((line) => line.includes(`FROM ${model}`) && line.includes("FOR UPDATE"));
      expect(held, `${t} is asked about without being held`).toBe(true);
    }
    const at = (what: string) => body.indexOf(what);
    expect(at("holdScores(tx, eventId, stageId)")).toBeGreaterThan(at("lockEventFirst(tx, eventId)"));
    expect(at("scoreMarks(taken, tx)")).toBeGreaterThan(at("holdScores(tx, eventId, stageId)"));
    expect(at("deleteMany(")).toBeGreaterThan(at("scoreMarks(taken, tx)"));
  });

  it("a kept table is still a result table, and is not reached after all (it cannot outlive its reason)", () => {
    const reached = clearedOnTheTransaction(body);
    for (const t of Object.keys(KEPT_BY_A_CLEAR)) {
      expect(tables, `${t} is no longer a result table: drop it from KEPT_BY_A_CLEAR`).toContain(t);
      expect(reached.has(t), `${t} is cleared now: drop it from KEPT_BY_A_CLEAR`).toBe(false);
    }
  });

  it("the whole clear is one transaction, the Event locked first", () => {
    expect(body).toMatch(/prisma\.\$transaction\(/);
    expect(body.indexOf("lockEventFirst(tx, eventId)"), "the Event is not locked first").toBeGreaterThan(-1);
    expect(body.indexOf("lockEventFirst(tx, eventId)")).toBeLessThan(body.indexOf("tx.scorecard.deleteMany("));
    // Nothing is written on the shared client: every write is the transaction's.
    expect(body).not.toMatch(/\bprisma\.(scorecard|teamScorecard|match|matchScorecard|roundHandicap|sideInRound|leaguePlayoffHole)\.(delete|deleteMany|update|updateMany|upsert|create)\(/);
  });
});

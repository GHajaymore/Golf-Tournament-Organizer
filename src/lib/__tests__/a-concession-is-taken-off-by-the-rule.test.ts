import { readdirSync } from "node:fs";
import ts from "typescript";
import { beforeAll, describe, expect, it } from "vitest";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * NOBODY WRITES `Match.forfeitedBy` BUT THROUGH THE RULE (24 Dec 2026; `domain/concession-kept.ts`).
 *
 * A score that won the card emptied the column at seven doors and kept no copy, so one mistaken score lost a concession, which is final
 * (Rule 3.2b(2)). A door written tomorrow must ask `overTheConcession`, or be named here with why what it writes is no score.
 *
 * Two questions of the source: where the column is given a value of its own, and who asks the rule.
 */
const FILES: string[] = [];
const sources = new Map<string, string>();
function find(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "__tests__") find(path);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) FILES.push(path);
  }
}
beforeAll(() => {
  find("src");
  for (const file of FILES) sources.set(file, readSource(file));
}, WHOLE_TREE_SWEEP_TIMEOUT);

/** What is only asked of a row, or read off it, and never put on it. */
const ASKED = ["where", "select", "omit"];
/** `m.forfeitedBy`, `m.forfeitedBy ?? ""`: a copy of what some row holds already. */
function isACopy(value: ts.Expression): boolean {
  if (ts.isBinaryExpression(value)) return isACopy(value.left);
  return ts.isPropertyAccessExpression(value) && value.name.text === "forfeitedBy";
}
/** How often a source puts a value of its own in the column: the property of an object that is not a `where`, a `select` or a copy. */
function givesIt(path: string, source: string): number {
  if (!/\bforfeitedBy\b/.test(source)) return 0;
  let found = 0;
  const walk = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node) && ASKED.includes(node.name.getText())) return;
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === "forfeitedBy") found += 1;
    if (ts.isPropertyAssignment(node) && node.name.getText() === "forfeitedBy" && node.initializer.kind !== ts.SyntaxKind.TrueKeyword && !isACopy(node.initializer)) found += 1;
    ts.forEachChild(node, walk);
  };
  walk(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return found;
}

const RULE = "src/lib/domain/concession-kept.ts";
/** Everything else that gives the column a value, how often, and why it is no score over a concession. */
const NOT_A_SCORE: Record<string, { times: number; why: string }> = {
  "src/app/actions/tournament.ts": { times: 1, why: "`forfeitMatch`, the press that records a concession and takes one back" },
  "src/lib/domain/absent-pair.ts": { times: 2, why: "a league's pair that did not turn up, and the match put back" },
  "src/lib/domain/board-hold.ts": { times: 1, why: "a result in dispute, as a board reads it: nothing is stored" },
  "src/lib/domain/clear-scores.ts": { times: 1, why: "a Clear, which ends everything on the match" },
  "src/lib/domain/entry-under.ts": { times: 3, why: "an entry kept under scores, as it was entered (`putBack`)" },
  "src/lib/domain/match-line.ts": { times: 1, why: "a match made up to be said in a line" },
  "src/lib/domain/my-match.ts": { times: 1, why: "the same, on a player's own page" },
  "src/lib/domain/single-match.ts": { times: 1, why: "a match as its screen reads it: nothing is stored" },
  "src/lib/domain/team-match-standings.ts": { times: 1, why: "a match of pairs as the table reads it: nothing is stored" },
  "src/lib/services/league.ts": { times: 1, why: "the same, for a league's week" },
  "src/lib/services/match-from-cards.ts": { times: 1, why: "`clearsConcession`, which a typed result spreads (`a-concession-stands-until-the-card-is-won.test.ts` names its three doors)" },
  "src/lib/services/match-started-from.ts": { times: 1, why: "a Clear's question, asked as if there were no concession: nothing is stored" },
};

describe("the column a concession is kept in", () => {
  it("is given a value by the rule, or by a file named here with what it does", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const gives = Object.fromEntries([...sources].map(([file, src]) => [file, givesIt(file, src)] as const).filter(([file, times]) => times > 0 && file !== RULE));
    expect(gives, "a score that takes a concession off by itself: spread `overTheConcession(...)` in its place (services/concession-kept.ts)").toEqual(Object.fromEntries(Object.entries(NOT_A_SCORE).map(([file, { times }]) => [file, times])));
    expect(givesIt(RULE, sources.get(RULE)!), "CONTROL: the rule does").toBeGreaterThan(0);
  });

  it("every door that writes holes or strokes over a match asks the rule, and nobody works it out from the holes", () => {
    const asks = [...sources].filter(([, src]) => /\boverTheConcession\(/.test(src)).map(([file, src]) => `${file} ${src.match(/\.\.\.overTheConcession\(|= overTheConcession\(/g)?.length ?? 0}`);
    expect(asks.sort()).toEqual([
      "src/app/actions/play.ts 1", // a round code's older page
      "src/app/actions/tournament.ts 2", // the desk's holes, and a file of holes
      "src/lib/services/match-from-cards.ts 2", // the stroke cards, and the same cards on another course
      "src/lib/services/tapped-holes-write.ts 1", // the phones' taps, both doors
    ]);
    const works = [...sources].filter(([, src]) => /\bscoreOverConcession\(/.test(src)).map(([file]) => file);
    expect(works.sort(), "the rule is asked through `overTheConcession`, which knows a cup and an approval").toEqual([RULE, "src/lib/services/concession-kept.ts"]);
  });

  it("CONTROL: a writer that empties it is seen, however it is laid out, and what only reads or asks is not", () => {
    const seen = (src: string) => givesIt("src/zz.ts", src) > 0;
    for (const door of [
      'await prisma.match.updateMany({ where: { id, forfeitedBy: "" }, data: { holes, forfeitedBy: "" } });',
      "const data = {\n  forfeitedBy,\n  under: null,\n};",
      "data: { ...(won ? { forfeitedBy: '' } : {}) }",
      "const f = () => ({ under, forfeitedBy: conceded, scoredAt });",
    ]) expect(seen(door), door).toBe(true);
    for (const other of [
      'await tx.match.deleteMany({ where: { id: m.id, holes: m.holes, forfeitedBy: "", absentSide: "" } });',
      "select: { holes: true, forfeitedBy: true }",
      "type Row = { forfeitedBy: string; under: string }",
      'const seen = { card, forfeitedBy: m.forfeitedBy ?? "" };',
      "const { holes, forfeitedBy } = onBoard(m);",
    ]) expect(seen(other), other).toBe(false);
  });
});

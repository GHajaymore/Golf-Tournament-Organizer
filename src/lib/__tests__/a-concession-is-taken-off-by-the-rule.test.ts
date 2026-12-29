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
 * Three questions of the source: where the column is given a value of its own; who asks the rule; and, of every write over a match,
 * whether it puts holes on it without asking, or moves a concession and leaves the history silent.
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
  "src/components/ScoreEntryClient.tsx": { times: 1, why: "the result a list showed as it was approved, kept to say which confirmation this screen has shown (`confirmedShown`): it is sent as what was seen, and nothing is stored" },
  "src/lib/domain/absent-pair.ts": { times: 2, why: "a league's pair that did not turn up, and the match put back" },
  "src/lib/domain/board-hold.ts": { times: 1, why: "a result in dispute, as a board reads it: nothing is stored" },
  "src/lib/domain/clear-scores.ts": { times: 1, why: "a Clear, which ends everything on the match" },
  "src/lib/domain/entry-under.ts": { times: 3, why: "an entry kept under scores, as it was entered (`putBack`)" },
  "src/lib/domain/match-line.ts": { times: 1, why: "a match made up to be said in a line" },
  "src/lib/domain/my-match.ts": { times: 1, why: "the same, on a player's own page" },
  "src/lib/domain/single-match.ts": { times: 1, why: "a match as its screen reads it: nothing is stored" },
  "src/lib/domain/team-match-standings.ts": { times: 1, why: "a match of pairs as the table reads it: nothing is stored" },
  "src/lib/services/final-result.ts": { times: 1, why: "`leftAsConceded`, the row as asked who gave it, one kept beneath included: nothing is stored" },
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

/* ── A door written tomorrow: holes written round the rule, and a concession moved with no line in the history ── */

/**
 * What a statement that writes over a match puts on it, followed through the `const`s of the function it is in, each read as the language
 * reads it where it is used (`givenAs`). What cannot be followed is refused, never guessed at.
 *
 * Two limits, by reading and not held: a property put on a `const` after it was made (`data.holes = ...`) is not seen, and `after` takes
 * a `recordConcession` that belongs to a later write of the same function.
 */
interface Written {
  /** `file: function` */
  at: string;
  /** The columns it names. */
  names: Set<string>;
  /** It spreads the rule's own answer, or that of `asStored`, which asks the rule (held below). */
  asks: boolean;
  /** It spreads what cannot be followed here: a parameter, a `let`, another function's answer. That may hold anything. */
  blind: boolean;
  /** The rest of that function, after the write. */
  after: string;
}
const WRITERS = ["update", "updateMany", "updateManyAndReturn", "upsert"];
const ASKS_THE_RULE = ["overTheConcession", "asStored"];
/** Which save this was, and never what it says (`domain/save-order.ts`, `domain/drawn-as-seen.ts`). */
const STAMPS = ["STAMPED", "stampsOf"];

/** Whether this declaration gives the name a meaning, on its own or taken out of an object or a list. */
function declares(name: ts.BindingName, wanted: string): boolean {
  if (ts.isIdentifier(name)) return name.text === wanted;
  const parts: readonly ts.ArrayBindingElement[] = name.elements;
  return parts.some((one) => ts.isBindingElement(one) && declares(one.name, wanted));
}
/** The `const`s and `let`s that hold for the whole of this node, and for nothing outside it. */
function declaredIn(scope: ts.Node): ts.VariableDeclaration[] {
  if (ts.isBlock(scope) || ts.isCaseOrDefaultClause(scope)) return scope.statements.flatMap((s) => (ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []));
  const loop = ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope) ? scope.initializer : undefined;
  return loop && ts.isVariableDeclarationList(loop) ? [...loop.declarations] : [];
}
/**
 * WHAT A NAME WAS GIVEN, WHERE IT IS USED: by the nearest declaration outwards from the use, so two writes in one function, each from its own
 * `const data`, are each read with their own. Undefined where that is anything but a `const` made before the use with a value of its own: a
 * `let` may be given another on the way, and a parameter or a name taken out of an object may hold anything.
 */
function givenAs(use: ts.Identifier): ts.Expression | undefined {
  for (let scope: ts.Node = use.parent; !ts.isSourceFile(scope); scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters.some((p) => declares(p.name, use.text))) return undefined;
    const one = declaredIn(scope).find((d) => declares(d.name, use.text));
    if (!one) continue;
    const isConst = ts.isVariableDeclarationList(one.parent) && (one.parent.flags & ts.NodeFlags.Const) !== 0;
    return isConst && ts.isIdentifier(one.name) && one.end <= use.pos ? one.initializer : undefined;
  }
  return undefined;
}

function matchWrites(path: string, source: string): Written[] {
  if (!/\.match\b/.test(source)) return [];
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Written[] = [];
  const readOne = (call: ts.CallExpression): Written => {
    let top: ts.Node = call;
    while (top.parent && !ts.isSourceFile(top.parent)) top = top.parent;
    const name = ts.isFunctionDeclaration(top) ? top.name?.text : ts.isVariableStatement(top) ? top.declarationList.declarations[0].name.getText() : undefined;
    const written: Written = { at: `${path}: ${name ?? ""}`, names: new Set(), asks: false, blind: false, after: source.slice(call.end, top.end) };
    const follow = (value: ts.Expression | undefined): void => {
      if (value === undefined) written.blind = true;
      else if (ts.isParenthesizedExpression(value) || ts.isAwaitExpression(value) || ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) follow(value.expression);
      else if (value.kind === ts.SyntaxKind.NullKeyword) return;
      else if (ts.isConditionalExpression(value)) [value.whenTrue, value.whenFalse].forEach(follow);
      else if (ts.isBinaryExpression(value)) (value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ? [value.right] : [value.left, value.right]).forEach(follow);
      else if (ts.isObjectLiteralExpression(value)) {
        for (const one of value.properties) {
          if (ts.isSpreadAssignment(one)) follow(one.expression);
          else written.names.add(one.name.getText());
        }
      } else if (ts.isCallExpression(value)) {
        const called = value.expression.getText();
        if (ASKS_THE_RULE.includes(called)) written.asks = true;
        else if (!STAMPS.includes(called)) written.blind = true;
      } else if (ts.isIdentifier(value)) {
        if (!STAMPS.includes(value.text)) follow(givenAs(value));
      } else written.blind = true;
    };
    const asked = call.arguments[0];
    const data = asked && ts.isObjectLiteralExpression(asked) ? asked.properties.find((p) => p.name?.getText() === "data" || p.name?.getText() === "update") : undefined;
    follow(data && ts.isPropertyAssignment(data) ? data.initializer : data && ts.isShorthandPropertyAssignment(data) ? data.name : undefined);
    return written;
  };
  const walk = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && WRITERS.includes(node.expression.name.text)) {
      const table = node.expression.expression;
      if (ts.isPropertyAccessExpression(table) && table.name.text === "match") found.push(readOne(node));
    }
    ts.forEachChild(node, walk);
  };
  walk(file);
  return found;
}
/** It names the holes, or may. */
const writesHoles = (w: Written) => w.names.has("holes") || w.blind;

/** Every other write of a match that names its holes, or spreads what cannot be read here, how often, and why it asks no rule. */
const HOLES_WITHOUT_THE_RULE: Record<string, { times: number; why: string }> = {
  "src/app/actions/league.ts: markAbsentPair": { times: 1, why: "a pair that did not turn up, or the match put back to be played" },
  "src/app/actions/league.ts: setLeagueSettings": { times: 1, why: "the same matches, by the league's new answer for them" },
  "src/app/actions/play.ts: savePlayMatchResult": { times: 1, why: "a typed result, which ends a concession (`clearsConcession`)" },
  "src/app/actions/tournament.ts: applyMatchResult": { times: 1, why: "the same, at the desk" },
  "src/app/actions/tournament.ts: importScores": { times: 1, why: "the same, from a file" },
  "src/app/actions/tournament.ts: clearMatch": { times: 1, why: "a Clear, which ends everything on the match" },
  "src/app/actions/tournament.ts: clearRoundScores": { times: 1, why: "the same, for a round" },
  "src/lib/services/cup-lineup.ts: roundHolesOn": { times: 2, why: "a round nobody has scored, given another length: blank holes; then the nine its matches are on" },
  "src/lib/services/match-started-from.ts: ruleOnTheCard": { times: 1, why: "an entry put back as it was kept, its own concession with it (`putBack`)" },
  "src/lib/services/round-course-put-right.ts: chooseTheCourseItWasPlayedOn": { times: 1, why: "worked by `matchAtTheChosenCourse`, which asks `asStored`" },
  "src/lib/services/round-venue.ts: nameWhereAResultWasPlayed": { times: 1, why: "the course, the tees and the nine: no hole" },
  "src/lib/services/round-venue.ts: writeRoundVenue": { times: 1, why: "the same" },
};

describe("a door written tomorrow", () => {
  let writes: Written[] = [];
  beforeAll(() => {
    writes = [...sources].flatMap(([file, src]) => matchWrites(file, src));
  }, WHOLE_TREE_SWEEP_TIMEOUT);
  const counted = (some: Written[]) => some.reduce<Record<string, number>>((all, { at }) => ({ ...all, [at]: (all[at] ?? 0) + 1 }), {});
  /** What the sweep refuses, asked of the source and of the planted doors below alike. */
  const roundTheRule = (some: Written[]) => some.filter((w) => writesHoles(w) && !w.asks);
  const unsaid = (some: Written[]) => some.filter((w) => w.asks && !/\bawait recordConcession\(/.test(w.after));

  it("that writes a match's holes spreads the rule's answer, or is named here with why it asks nothing", () => {
    expect(counted(roundTheRule(writes)), "holes written over a match with nothing said of a concession: spread `overTheConcession(...)` (services/concession-kept.ts), or name the door here").toEqual(
      Object.fromEntries(Object.entries(HOLES_WITHOUT_THE_RULE).map(([at, { times }]) => [at, times])),
    );
    expect(counted(writes.filter((w) => w.asks)), "CONTROL: the doors that ask are read").toEqual({
      "src/app/actions/play.ts: savePlayMatchHoles": 1,
      "src/app/actions/tournament.ts: saveMatchHoles": 1,
      "src/app/actions/tournament.ts: importScores": 1,
      "src/lib/services/match-from-cards.ts: storeFromCards": 1,
      "src/lib/services/match-from-cards.ts: moveMatchTo": 1,
      "src/lib/services/match-from-cards.ts: workAgainOnTheNewCard": 1,
      "src/lib/services/tapped-holes-write.ts: writeTappedHoles": 1,
    });
    expect(sources.get("src/lib/services/match-from-cards.ts"), "and what a course's three doors spread asks it for them").toMatch(/async function asStored\((?:(?!\n(?:export )?(?:async )?function)[\s\S])*\boverTheConcession\(/);
  });

  it("that can move a concession writes the history's line after it", () => {
    expect(unsaid(writes).map((w) => w.at), "a concession set aside or brought back with nothing in the history: `await recordConcession(...)` once the write has landed").toEqual([]);
    // Two write it in the transaction that moves the concession, so not through `recordConcession`.
    const [putBack] = writes.filter((w) => w.at.endsWith(": ruleOnTheCard") && writesHoles(w));
    expect(putBack.after).toMatch(/concessionOnRecord\([\s\S]*auditLog\.create\([^)]*\.\.\.line\b/);
    const [chosen] = writes.filter((w) => w.at.endsWith(": chooseTheCourseItWasPlayedOn") && writesHoles(w));
    expect(chosen.after).toMatch(/auditLog\.createMany\([\s\S]*\.\.\.m\.conceded\b/);
    expect(sources.get("src/lib/services/round-course-put-right.ts")).toMatch(/\bconceded: concessionOnRecord\(/);
  });

  const door = (body: string) => matchWrites("src/zz.ts", `export async function zzDoor(id: string, holes: string, more: object) {\n${body}\n}`);
  const RULE_ASKED = "const wrote = { holes, ...overTheConcession(terms, { row, holes: card, startHole, entryUnder: \"\" }) };";

  it("CONTROL: two writes in one function, each from its own `const` of the same name, are each read with their own", () => {
    const WRITES = "await tx.match.update({ where: { id }, data });";
    const [HOLES, NO_HOLES] = ["const data = { holes };", 'const data = { scoreStatus: "pending" };'];
    const named = (body: string) => door(body).map((w) => [...w.names].join());
    // The first is the door that goes round the rule, whichever is written last.
    expect(named(`if (blank) {\n${HOLES}\n${WRITES}\n}\n${NO_HOLES}\n${WRITES}`)).toEqual(["holes", "scoreStatus"]);
    expect(named(`if (blank) {\n${NO_HOLES}\n${WRITES}\n}\n${HOLES}\n${WRITES}`)).toEqual(["scoreStatus", "holes"]);
    expect(named(`${NO_HOLES}\nif (blank) {\n${HOLES}\n${WRITES}\n}\n${WRITES}`), "one inside the other").toEqual(["holes", "scoreStatus"]);
    // One asks the rule and one does not: the one that does is no cover for the other.
    const asks = `${RULE_ASKED}\nawait tx.match.update({ where: { id }, data: { ...wrote } });`;
    const silent = "const wrote = { holes };\nawait tx.match.update({ where: { id }, data: { ...wrote } });";
    expect(door(`if (blank) {\n${silent}\n} else {\n${asks}\n}`).map((w) => w.asks)).toEqual([false, true]);
    expect(roundTheRule(door(`if (blank) {\n${silent}\n} else {\n${asks}\n}`))).toHaveLength(1);
    // And a `const` made outside a transaction is still followed into it.
    expect(roundTheRule(door(`${RULE_ASKED}\nawait prisma.$transaction(async (tx) => {\nawait tx.match.update({ where: { id }, data: { ...wrote } });\n});`))).toEqual([]);
  });

  it("CONTROL: a name that may have been given something else since is refused, and the same name made once is not", () => {
    const WRITES = "await tx.match.update({ where: { id }, data });";
    const MADE = 'data: object = { scoreStatus: "pending" };';
    expect(roundTheRule(door(`const ${MADE}\n${WRITES}`)), "made once, with no hole in it").toEqual([]);
    for (const body of [
      `let ${MADE}\ndata = { holes };\n${WRITES}`,
      `let data: object;\ndata = { holes };\n${WRITES}`,
      `let ${MADE}\n${WRITES}`,
      `${RULE_ASKED.replace("const", "let")}\nif (blank) wrote = { holes };\nawait tx.match.update({ where: { id }, data: { ...wrote } });`,
      `const ${MADE}\nawait Promise.all(all.map((data) => tx.match.update({ where: { id }, data })));`,
      `const ${MADE}\nfor (const data of all) ${WRITES}`,
      `const ${MADE}\nif (blank) {\nconst { data } = more;\n${WRITES}\n}`,
    ]) expect(roundTheRule(door(body)).map((w) => w.at), body).toEqual(["src/zz.ts: zzDoor"]);
  });

  it("CONTROL: planted, each is refused, and one that does both is not", () => {
    for (const body of [
      "await prisma.match.updateMany({ where: { id, holes: \"[]\" }, data: { holes, scoreStatus: \"pending\" } });",
      "const data = { holes };\nawait tx.match.update({ where: { id }, data });",
      "await tx.match.update({ where: { id }, data: { ...more, ...STAMPED } });",
      "await tx.match.update({ where: { id }, data: { ...(blank ? noResult(18) : {}) } });",
    ]) expect(roundTheRule(door(body)).map((w) => w.at), body).toEqual(["src/zz.ts: zzDoor"]);
    for (const body of [
      `${RULE_ASKED}\nawait prisma.match.updateMany({ where: { id }, data: { ...wrote, ...STAMPED } });`,
      "await prisma.match.updateMany({ where: { id, holes }, data: { scoreStatus: \"disputed\", under: \"\", ...STAMPED } });",
    ]) expect(roundTheRule(door(body)), body).toEqual([]);

    const second = `${RULE_ASKED}\nawait prisma.match.updateMany({ where: { id }, data: { ...wrote } });`;
    expect(unsaid(door(second)).map((w) => w.at), "a second door with no line").toEqual(["src/zz.ts: zzDoor"]);
    expect(unsaid(door(`await recordConcession(eventId, row, wrote);\n${second}`)).length, "said before it has landed").toBe(1);
    expect(unsaid(door(`${second}\nawait recordConcession(eventId, row, wrote);`))).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import ts from "typescript";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A WRITE IS FOR THE DRAW ITS PAGE SAW: THE SWEEPS OF n13 (Test Engineer, 23 Dec 2026). Final design
 * `design-redraw-race-final-2026-12-22.md`, section 6, row 37; the ruling on PR 2's questions, section 5 (row 34's source
 * row). Written from the design, not from the doors. The knockout's own sweeps are in
 * `the-knockout-doors-ask-under-the-event-lock.test.ts`. Each here has a control that goes red:
 *
 *   1. Every `match.update*` in the tree whose data names a RESULT (`holes`, `resultOnly`, `forfeitedBy`, `absentSide`), or
 *      whose data cannot be read where it is written, bumps the row's write number (`...STAMPED`) and holds the sides it was
 *      worked for (`...asDrawn(` in its WHERE). Without the first the database refuses it on a match drawn again; without
 *      the second it lands on whoever is drawn there now. And no match CARD (`matchScorecard`) is written outside
 *      `match-side-card.ts`, whose short transaction asks for the pair: the results file wrote one bare (the ruling, 9.6).
 *   2. No match update names a side outside `redrawMatchSides`, the one writer of a kept match's sides.
 *   3. No single-row `match.update(` writes a result: it cannot hold the sides, and cannot say that it wrote nothing.
 *   4. A phone's two match cards are TOLD the page's sides and where a copy is kept: the props are required.
 *   5. Every card a phone queues goes through the ONE `queued(` that puts the pair on it. EXACTLY one push is not one of the
 *      page's: a copy from another draw, sent as it was made (the ruling, 9.5).
 *
 * RED on main but for the controls: `asDrawn`, `STAMPED`, `redrawMatchSides`, `queued` and the props do not exist.
 *
 *   npx vitest run src/lib/__tests__/a-write-is-for-the-draw-it-saw.test.ts
 */

type Code = { path: string; source: string };
function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name.startsWith(".")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}
const tree = (): Code[] => sources("src").map((path) => ({ path, source: readSource(path) }));
const parsed = (c: Code) => ts.createSourceFile(c.path, c.source, ts.ScriptTarget.Latest, true, c.path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const lineOf = (sf: ts.SourceFile, node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

/** The nearest function around a node that has a name: a declaration, or a function a variable holds. */
function functionAround(node: ts.Node): { name: string; body: ts.Node } {
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at)) && at.name) return { name: at.name.getText(), body: at };
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isVariableDeclaration(at.parent) && ts.isIdentifier(at.parent.name)) return { name: at.parent.name.text, body: at };
  }
  return { name: "", body: node.getSourceFile() };
}

const RESULT = ["holes", "resultOnly", "forfeitedBy", "absentSide"];
const SIDES = ["playerAId", "playerBId", "teamAId", "teamBId"];
const UPDATES = ["update", "updateMany", "updateManyAndReturn", "upsert"];

/**
 * Writes whose data cannot be read where they stand, and which are not a result: `<file> <function> <data as written>`, each
 * read by hand and why. A new one is red until somebody has read it.
 */
const NOT_A_RESULT: Record<string, string> = {
  "src/lib/services/cup-lineup.ts roundHolesOn m.data": "the course, tees and nine a match follows its round to (`matchesFollowingTheRound`)",
  "src/lib/services/round-venue.ts nameWhereAResultWasPlayed { ...to, courseKept: kept }": "where a result was played: a course, its tees and a nine, by its own type",
  "src/lib/services/round-venue.ts writeRoundVenue { ...m.data, ...(m.data.courseId === null ? { courseKept: false } : {}) }": "the course, tees and nine a match follows its round to",
};
/** Result writes that are for no one pair, each with why. They still bump the write number. */
const FOR_NO_PAIR: Record<string, string> = {
  "src/lib/services/match-from-cards.ts moveMatchTo": "the design's table: written only while the holes are the ones it read, and a match with a hole is never drawn again",
  "src/lib/services/match-from-cards.ts workAgainOnTheNewCard": "the design's table: as moveMatchTo",
  "src/lib/services/round-course-put-right.ts chooseTheCourseItWasPlayedOn": "as moveMatchTo: written only while the holes, the status and the concession are the ones it read",
  "src/lib/services/cup-lineup.ts roundHolesOn": "a new length for every match of a round nobody has played: blank before and blank after, whoever is drawn",
  "src/app/actions/tournament.ts clearRoundScores": "a round's scores cleared: every match named is blanked, whoever is drawn in it",
  "src/app/actions/league.ts markAbsentPair": "a league week's match: only a round's one match and a play-off for third are drawn again in place",
  "src/app/actions/league.ts setLeagueSettings": "a league week's match, as markAbsentPair",
};

type Write = { at: string; where: string; key: string; dataText: string; whereText: string; op: string; names: Set<string>; readable: boolean; stamped: boolean };
const plain = (node: ts.Node, sf: ts.SourceFile) => node.getText(sf).replace(/\s+/g, " ").replace(/,(\s*[})])/g, "$1");

/** The columns an object names, and whether every part of it could be read here (a spread of a name or a call cannot). */
function namesIn(node: ts.Expression, out: Set<string>): boolean {
  if (ts.isParenthesizedExpression(node)) return namesIn(node.expression, out);
  if (ts.isConditionalExpression(node)) {
    const a = namesIn(node.whenTrue, out);
    return namesIn(node.whenFalse, out) && a;
  }
  if (!ts.isObjectLiteralExpression(node)) return ts.isIdentifier(node) && node.text === "STAMPED";
  let readable = true;
  for (const p of node.properties) {
    if (ts.isSpreadAssignment(p)) readable = namesIn(p.expression, out) && readable;
    else if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.add(p.name.text);
    else readable = false;
  }
  return readable;
}
/** `data` or `where` of a write, as the expression handed to it. */
function handed(call: ts.CallExpression, name: string): ts.Expression | undefined {
  const args = call.arguments[0];
  if (!args || !ts.isObjectLiteralExpression(args)) return undefined;
  for (const p of args.properties) {
    if (ts.isPropertyAssignment(p) && p.name.getText() === name) return p.initializer;
    if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) return p.name;
  }
  return undefined;
}
/** Every `<client>.match.update*(` of a source, whatever the client is called. */
function matchWrites(c: Code): Write[] {
  if (!/\bmatch\s*\.\s*(update|upsert)/.test(c.source)) return [];
  const sf = parsed(c);
  const out: Write[] = [];
  const walk = (node: ts.Node) => {
    const callee = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression : null;
    if (callee && UPDATES.includes(callee.name.text) && ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === "match") {
      const call = node as ts.CallExpression;
      const { name, body } = functionAround(call);
      const data = handed(call, callee.name.text === "upsert" ? "update" : "data");
      const names = new Set<string>();
      const readable = data ? namesIn(data, names) : false;
      let dataText = data ? plain(data, sf) : "";
      let stamped = /\.\.\.\s*STAMPED\b/.test(dataText);
      // `data` built above the write, in the same function: the stamp may be on it there.
      if (data && ts.isIdentifier(data) && !stamped) {
        const declared = (at: ts.Node) => {
          if (ts.isVariableDeclaration(at) && at.name.getText(sf) === data.text && at.initializer && /\.\.\.\s*STAMPED\b/.test(at.initializer.getText(sf))) stamped = true;
          ts.forEachChild(at, declared);
        };
        declared(body);
      }
      if (!data) dataText = "(no data written here)";
      const where = handed(call, "where");
      out.push({ at: `${c.path}:${lineOf(sf, call)} ${name}`, where: `${c.path} ${name}`, key: `${c.path} ${name} ${dataText}`, dataText, whereText: where ? plain(where, sf) : "", op: callee.name.text, names, readable, stamped });
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}
const writesAResult = (w: Write) => RESULT.some((r) => w.names.has(r)) || (!w.readable && !(w.key in NOT_A_RESULT));

/** What sweeps 1 to 3 find wrong in these files. */
function wrongWrites(files: readonly Code[]): { noStamp: string[]; noSides: string[]; movesSides: string[]; oneRow: string[]; met: Write[] } {
  const met = files.flatMap(matchWrites);
  const results = met.filter(writesAResult);
  return {
    met,
    noStamp: results.filter((w) => !w.stamped).map((w) => w.at),
    noSides: results.filter((w) => !(w.where in FOR_NO_PAIR) && !/\.\.\.\s*asDrawn\(/.test(w.whereText)).map((w) => w.at),
    movesSides: met.filter((w) => SIDES.some((s) => w.names.has(s)) && !/ redrawMatchSides$/.test(w.where)).map((w) => w.at),
    oneRow: results.filter((w) => w.op === "update" || w.op === "upsert").map((w) => w.at),
  };
}

/** The one file that writes a match's card, under the match's lock and for the pair its caller was drawn. */
const THE_CARD_WRITER = "src/lib/services/match-side-card.ts";
const CARD_WRITES = ["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert"];
/** Every `<client>.matchScorecard.<write>(` of these files, whatever the client is called: in the one writer, and anywhere else. A delete is not one. */
function cardWrites(files: readonly Code[]): { inTheWriter: string[]; elsewhere: string[] } {
  const out = { inTheWriter: [] as string[], elsewhere: [] as string[] };
  for (const c of files) {
    if (!/\bmatchScorecard\b/.test(c.source)) continue;
    const sf = parsed(c);
    const walk = (node: ts.Node) => {
      const callee = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression : null;
      if (callee && CARD_WRITES.includes(callee.name.text) && ts.isPropertyAccessExpression(callee.expression) && callee.expression.name.text === "matchScorecard") {
        (c.path === THE_CARD_WRITER ? out.inTheWriter : out.elsewhere).push(`${c.path}:${lineOf(sf, node)} ${functionAround(node).name} ${callee.name.text}`);
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
  }
  return out;
}

let found: ReturnType<typeof wrongWrites> | null = null;
const inTheTree = () => (found ??= wrongWrites(tree()));

describe("sweeps 1 to 3: every write of a match, wherever it is", () => {
  const planted = (body: string, name = "zzDoor"): Code[] => [{ path: "src/zz.ts", source: `export async function ${name}(tx) {\n  ${body}\n}\n` }];
  const RIGHT = 'await tx.match.updateMany({ where: { id, eventId, ...asDrawn(seen, row) }, data: { holes: "[]", ...STAMPED } });';

  it("CONTROL: each planted fault is seen, and the same write done right is not", () => {
    const clean = { noStamp: [], noSides: [], movesSides: [], oneRow: [] };
    const read = (body: string, name?: string) => {
      const { met, ...wrong } = wrongWrites(planted(body, name));
      expect(met.length, `the sweep did not meet the planted write: ${body}`).toBe(1);
      return wrong;
    };
    const here = ["src/zz.ts:2 zzDoor"];
    expect(read(RIGHT)).toEqual(clean);
    expect(read(RIGHT.replace(", ...STAMPED", ""))).toEqual({ ...clean, noStamp: here });
    expect(read(RIGHT.replace(", ...asDrawn(seen, row)", ""))).toEqual({ ...clean, noSides: here });
    expect(read(RIGHT.replace("updateMany", "update"))).toEqual({ ...clean, oneRow: here });
    for (const column of RESULT) expect(read(`await db.match.updateMany({ where: { id }, data: { ${column}: x } });`), column).toEqual({ ...clean, noStamp: here, noSides: here });
    // Data that cannot be read where it is written is held as a result until somebody has read it.
    expect(read("await tx.match.updateMany({ where: { id }, data: noResult(18) });")).toEqual({ ...clean, noStamp: here, noSides: here });
    expect(read("const data = { forfeitedBy: x, ...STAMPED }; await tx.match.updateMany({ where: { id, ...asDrawn(seen, row) }, data });")).toEqual(clean);
    expect(read("await tx.match.updateMany({ where: { id }, data: { playerAId: a, playerBId: b } });")).toEqual({ ...clean, movesSides: here });
    expect(read("await tx.match.updateMany({ where: { id }, data: { playerAId: a, playerBId: b, drawnFrom: was, ...STAMPED } });", "redrawMatchSides")).toEqual(clean);
    expect(read('await tx.match.updateMany({ where: { id }, data: { scoreStatus: "disputed" } });'), "a signature or a dispute writes no result").toEqual(clean);
  });

  it("CONTROL: the sweep reads the real tree, and everything it lets off is still there", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const { met } = inTheTree();
    const names = met.map((w) => w.where);
    for (const door of ["src/lib/services/tapped-holes-write.ts writeTappedHoles", "src/lib/services/match-from-cards.ts storeFromCards", "src/app/actions/tournament.ts applyMatchResult", "src/app/actions/play.ts savePlayMatchResult"]) {
      expect(names, `the sweep does not meet ${door}`).toContain(door);
    }
    expect(Object.keys(NOT_A_RESULT).filter((k) => !met.some((w) => w.key === k)), "a write let off as no result has gone or changed: read it again").toEqual([]);
    expect(Object.keys(FOR_NO_PAIR).filter((k) => !met.some((w) => w.where === k && writesAResult(w))), "a result write let off for having no pair has gone or changed: read it again").toEqual([]);
  });

  it("1. every write of a result bumps the row's write number (RED on main)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(inTheTree().noStamp, "a match result is written without ...STAMPED: the database refuses it on a match drawn again").toEqual([]);
  });

  it("1. every write of a result holds the sides it was worked for (RED on main)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(inTheTree().noSides, "a match result is written without ...asDrawn( in its WHERE: a redraw that lands first puts it on the new pair").toEqual([]);
  });

  it("1, a match's card. CONTROL: each write of one outside its writer is seen, whatever the client is called; a read and a delete are not", () => {
    const card = (call: string, path = "src/zz.ts"): Code[] => [{ path, source: `export async function zzDoor(tx) {\n  await ${call};\n}\n` }];
    for (const op of CARD_WRITES) {
      expect(cardWrites(card(`tx.matchScorecard.${op}({ where: key, data })`)), op).toEqual({ inTheWriter: [], elsewhere: [`src/zz.ts:2 zzDoor ${op}`] });
    }
    expect(cardWrites(card("prisma.matchScorecard\n    .upsert({ where: key })")).elsewhere, "a write broken over two lines").toEqual(["src/zz.ts:2 zzDoor upsert"]);
    expect(cardWrites(card("tx.matchScorecard.upsert({ where: key })", THE_CARD_WRITER)), "the one writer may").toEqual({ inTheWriter: [`${THE_CARD_WRITER}:2 zzDoor upsert`], elsewhere: [] });
    for (const call of ["tx.matchScorecard.deleteMany({ where: { matchId } })", "tx.matchScorecard.findUnique({ where: key })", "tx.scorecard.upsert({ where: key })"]) {
      expect(cardWrites(card(call)), call).toEqual({ inTheWriter: [], elsewhere: [] });
    }
  });

  it("1. a match's card is written by match-side-card.ts and nowhere else (RED on main: the results file)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const { inTheWriter, elsewhere } = cardWrites(tree());
    expect(inTheWriter.length, "CONTROL: the sweep met no write in match-side-card.ts, so it would see none anywhere").toBeGreaterThan(0);
    expect(elsewhere, "a match card is written outside match-side-card.ts: nothing asks whether the match was drawn again since its pair was read").toEqual([]);
  });

  it("2. only redrawMatchSides moves a kept match's sides (RED on main)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(inTheTree().movesSides, "a second writer of a match's sides: what it was before is not kept").toEqual([]);
    expect(inTheTree().met.filter((w) => / redrawMatchSides$/.test(w.where)), "there is no redrawMatchSides that writes them (design section 3)").toHaveLength(1);
  });

  it("3. no single-row match.update( writes a result (RED on main: the desk's concession)", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    expect(inTheTree().oneRow, "a result is written by a single-row update: it cannot hold the pair, or say it wrote nothing").toEqual([]);
  });
});

/* ── 4 and 5. the phone's two match cards ────────────────────────────────────── */

const KEEPERS = [
  { path: "src/components/MatchKeeper.tsx", props: "MatchKeeperProps" },
  { path: "src/components/MatchStrokeKeeper.tsx", props: "MatchStrokeKeeperProps" },
];
/** How each prop is written in a keeper's own type: "required", "optional" or "missing". */
function propOf(c: Code, type: string, prop: string): "required" | "optional" | "missing" | "no such type" {
  const sf = parsed(c);
  let members: readonly ts.TypeElement[] | null = null;
  const walk = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === type) members = node.members;
    if (ts.isTypeAliasDeclaration(node) && node.name.text === type && ts.isTypeLiteralNode(node.type)) members = node.type.members;
    ts.forEachChild(node, walk);
  };
  walk(sf);
  const all = members as readonly ts.TypeElement[] | null;
  if (!all) return "no such type";
  const at = all.find((m) => m.name?.getText(sf) === prop);
  return !at ? "missing" : at.questionToken ? "optional" : "required";
}

/**
 * THE ONE ADAPTER for the push that is not the page's: a copy from another draw goes as it was made (design 4.2,
 * `push(copy)`). ONE name, `copy`, and exactly one in a keeper (the ruling, 9.5). Never `recovered`: that is what the hook
 * hands every keeper, so `push(recovered)` is a copy FOR this draw going out bare. The behaviour is held by rows 32, M2 and M2c.
 */
const AS_IT_WAS_MADE = ["copy"];
/** Every `push(` of a keeper that is not handed `queued(...)`; and how many copies go as they were made. */
function pushes(c: Code): { met: number; bare: string[]; asMade: number } {
  const sf = parsed(c);
  const out = { met: 0, bare: [] as string[], asMade: 0 };
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const isPush = (ts.isIdentifier(callee) && callee.text === "push") || (ts.isPropertyAccessExpression(callee) && callee.name.text === "push" && /queue$/i.test(callee.expression.getText(sf)));
      if (isPush) {
        out.met += 1;
        const sent = node.arguments[0];
        const built = !!sent && ts.isCallExpression(sent) && ts.isIdentifier(sent.expression) && sent.expression.text === "queued";
        if (!built && sent && ts.isIdentifier(sent) && AS_IT_WAS_MADE.includes(sent.text)) out.asMade += 1;
        else if (!built) out.bare.push(`${c.path}:${lineOf(sf, node)} push(${sent ? plain(sent, sf) : ""})`);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}

describe("sweeps 4 and 5: the phone's two match cards", () => {
  it("CONTROL: an optional prop, a missing one and a bare push are each seen", () => {
    const zz = (source: string): Code => ({ path: "src/zz.tsx", source });
    expect(propOf(zz("type P = { sides: S; kept?: K };"), "P", "sides")).toBe("required");
    expect(propOf(zz("interface P { sides: S; kept?: K }"), "P", "kept")).toBe("optional");
    expect(propOf(zz("type P = { sides: S };"), "P", "kept")).toBe("missing");
    expect(propOf(zz("type Q = { sides: S };"), "P", "sides")).toBe("no such type");
    expect(pushes(zz("push(queued(cells, read)); queue.push(queued(a, b)); push(copy); rows.push(x);"))).toEqual({ met: 3, bare: [], asMade: 1 });
    expect(pushes(zz("matchQueue.push({ strokes, read });")).bare).toEqual(["src/zz.tsx:1 push({ strokes, read })"]);
    expect(pushes(zz("push(recovered);")), "the copy as the hook found it is not the copy from another draw").toEqual({ met: 1, bare: ["src/zz.tsx:1 push(recovered)"], asMade: 0 });
    expect(pushes(zz("push(queued(cells, read));")).asMade, "a keeper with no reload rule").toBe(0);
    expect(pushes(zz("push(copy); queue.push(copy);")).asMade, "a second place that sends one as it was made").toBe(2);
    expect(pushes(zz("push(next);")).bare, "a name that is not the copy's is a card built somewhere else").toEqual(["src/zz.tsx:1 push(next)"]);
  });

  it.each(KEEPERS.flatMap((k) => ["sides", "drawnAgain", "kept"].map((prop) => ({ ...k, prop }))))("4. $path is told `$prop`: the prop is required (RED on main)", ({ path, props, prop }) => {
    expect(propOf({ path, source: readSource(path) }, props, prop), `${path}: a page can mount this card without saying \`${prop}\``).toBe("required");
  });

  it.each(KEEPERS)("5 and 34. $path: every card it queues goes through queued( (RED on main: no pair is put on any)", ({ path }) => {
    const { met, bare, asMade } = pushes({ path, source: readSource(path) });
    expect(met, `CONTROL: the sweep found no push in ${path}`).toBeGreaterThan(2);
    expect(bare, "a card is queued without the pair it was made for: Try again, a card put together with another phone's, or a recovered one").toEqual([]);
    expect(asMade, "a copy from another draw goes as it was made, in exactly ONE place (0: the keeper has no reload rule)").toBe(1);
  });
});

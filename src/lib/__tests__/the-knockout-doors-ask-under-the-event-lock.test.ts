import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import ts from "typescript";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * THE KNOCKOUT'S DOORS ASK UNDER THE EVENT'S LOCK (n14; final design, section 6; second read of the redraw PR, 23 Dec
 * 2026). Written by the Test Engineer from the design, not from the doors. Three sweeps of the source, each with a
 * control that goes red:
 *
 *   1. Every call of `setBracketWinner(` and `reportBracketResult(` outside the tests sends the two players its page
 *      drew (`seen`): a press with no pair is recorded on whoever holds that place now. And every press on a tie sends
 *      the winner its page showed (`showed`, 24 Dec 2026): `setBracketWinner(` as its fourth, `recordTieResult(` and
 *      `undoTieResult(` as a field: with none, a colleague's result is replaced or deleted unseen.
 *   2. Every `keepPublishedDraw(` runs on a transaction that took the event's lock first. Its type takes the bare client
 *      too, so only a sweep stops one asked bare. Taken first means: `lockEventFirst(` on that same client earlier in the
 *      same function; or the function is the write handed to a wrapper that locks first and hands its transaction on
 *      (`takeBackAwardsWith`, its source checked below); or the client is the function's own parameter, and then every
 *      call of THAT function is held to the same rule, all the way up.
 *   3. No count of `BracketWinner` decides whether a draw may move outside `knockoutHasBeenPlayed`, the one answer that
 *      counts a waiting report as played (Golf Product Lead, Q3, 22 Dec 2026). The counts that decide something else
 *      are named below with their reason, by file and function, and each is checked to be still there.
 *
 *   npx vitest run src/lib/__tests__/the-knockout-doors-ask-under-the-event-lock.test.ts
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

/** Every call of `name(` in a source whose callee is that bare name (a destructured import is one too). */
function callsOf(sf: ts.SourceFile, name: string): ts.CallExpression[] {
  const out: ts.CallExpression[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) out.push(node);
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration;
const isFn = (node: ts.Node): node is Fn => ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node) || ts.isMethodDeclaration(node);

function enclosingFunction(node: ts.Node): Fn | undefined {
  for (let at = node.parent; at; at = at.parent) if (isFn(at)) return at;
  return undefined;
}

/** A function's own name, or the name of the variable it is the value of; "" for one handed straight to a call. */
function nameOf(fn: Fn): string {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name) return fn.name.getText();
  const p = fn.parent;
  return p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) ? p.name.text : "";
}

/** The nearest function around a node that has a name of its own. */
function namedFunctionAround(node: ts.Node): string {
  for (let at = node.parent; at; at = at.parent) if (isFn(at) && nameOf(at)) return nameOf(at);
  return "";
}

/* ── 1. the pair ─────────────────────────────────────────────────────────────── */

/** Where each door takes the two players the page drew. */
const PAIR_AT = { setBracketWinner: 2, reportBracketResult: 3 } as const;
type PairDoor = keyof typeof PAIR_AT;
const PAIR_DOORS = Object.keys(PAIR_AT) as PairDoor[];

/** A name used as a value: handed to a call, a prop, a property, a variable, a list, or returned. */
function handedOn(node: ts.Identifier): boolean {
  const p = node.parent;
  return (
    (ts.isCallExpression(p) && p.arguments.some((a) => a === node)) ||
    ts.isJsxExpression(p) ||
    (ts.isPropertyAssignment(p) && p.initializer === node) ||
    ts.isShorthandPropertyAssignment(p) ||
    (ts.isVariableDeclaration(p) && p.initializer === node) ||
    ts.isArrayLiteralExpression(p) ||
    ts.isReturnStatement(p) ||
    ts.isConditionalExpression(p) ||
    (ts.isBinaryExpression(p) && p.right === node)
  );
}

function pairsNotSent(files: readonly Code[]): { met: Record<PairDoor, number>; found: string[] } {
  const met: Record<PairDoor, number> = { setBracketWinner: 0, reportBracketResult: 0 };
  const found: string[] = [];
  for (const c of files) {
    const names = PAIR_DOORS.filter((name) => c.source.includes(name));
    if (names.length === 0) continue;
    const sf = parsed(c);
    const walk = (node: ts.Node) => {
      if (ts.isIdentifier(node) && (names as string[]).includes(node.text)) {
        const name = node.text as PairDoor;
        const at = `${c.path}:${lineOf(sf, node)}`;
        const p = node.parent;
        if (ts.isCallExpression(p) && p.expression === node) {
          met[name] += 1;
          const pair = p.arguments[PAIR_AT[name]];
          if (!pair) found.push(`${at}: ${name}(...) sends no pair`);
          else if (pair.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(pair) && pair.text === "undefined")) found.push(`${at}: ${name}(...) sends ${pair.getText(sf)} for the pair`);
          else if (ts.isArrayLiteralExpression(pair) && pair.elements.length !== 2) found.push(`${at}: ${name}(...) sends ${pair.elements.length} players for the pair`);
        } else if (handedOn(node)) {
          found.push(`${at}: ${name} is handed on as a value, so what it is sent cannot be read here`);
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
  }
  return { met, found };
}

/** Where each press on a tie says what its page showed (who had won it, the report that waits, or the margins its box showed): an argument, or a field of its one argument. */
const SHOWED_AT: Record<string, number | "field"> = { setBracketWinner: 3, recordTieResult: "field", undoTieResult: "field", approveBracketReport: 1, rejectBracketReport: 1, setBracketResult: 3 };

function winnersNotSent(files: readonly Code[]): { met: string[]; found: string[] } {
  const met: string[] = [];
  const found: string[] = [];
  for (const c of files) {
    for (const [name, where] of Object.entries(SHOWED_AT)) {
      if (!c.source.includes(`${name}(`)) continue;
      const sf = parsed(c);
      for (const call of callsOf(sf, name)) {
        met.push(name);
        const input = call.arguments[0];
        const field = input && ts.isObjectLiteralExpression(input) ? input.properties.find((p) => p.name?.getText(sf) === "showed") : undefined;
        const said = where === "field" ? (field && ts.isPropertyAssignment(field) ? field.initializer : field) : call.arguments[where];
        if (!said || said.kind === ts.SyntaxKind.NullKeyword || (ts.isIdentifier(said) && said.text === "undefined")) {
          found.push(`${c.path}:${lineOf(sf, call)}: ${name}(...) does not say what the page showed`);
        }
      }
    }
  }
  return { met, found };
}

/* ── 2. the draw asked on a locked transaction ───────────────────────────────── */

/** Wrappers that take the event's lock first and hand that transaction to the write they are given (checked below). */
const LOCKS_THEN_WRITES: Record<string, string> = { takeBackAwardsWith: "src/lib/services/confirm-again.ts" };

/** `lockEventFirst(<db>, ...)` earlier in this same function (not in a function of its own inside it). */
function lockedBefore(fn: Fn, call: ts.CallExpression, db: string, sf: ts.SourceFile): boolean {
  let locked = false;
  const walk = (node: ts.Node) => {
    if (locked || node.getStart(sf) >= call.getStart(sf)) return;
    if (node !== fn && isFn(node)) return;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "lockEventFirst" && node.arguments[0]?.getText(sf) === db) locked = true;
    ts.forEachChild(node, walk);
  };
  walk(fn);
  return locked;
}

/** This function is the write handed to a wrapper that locks first, and `db` is the transaction it is handed. */
function handedByALock(fn: Fn, db: string, sf: ts.SourceFile): boolean {
  const p = fn.parent;
  if (!p || !ts.isCallExpression(p) || !ts.isIdentifier(p.expression) || !(p.expression.text in LOCKS_THEN_WRITES)) return false;
  return p.arguments.some((a) => a === fn) && fn.parameters[0]?.name.getText(sf) === db;
}

function unlockedDraws(files: readonly Code[]): { met: number; through: string[]; found: string[] } {
  const found: string[] = [];
  const through: string[] = [];
  let met = 0;
  const queue: { name: string; client: number }[] = [{ name: "keepPublishedDraw", client: 0 }];
  const done = new Set<string>();
  const trees = new Map<string, ts.SourceFile>();
  const sfOf = (c: Code) => {
    const known = trees.get(c.path);
    if (known) return known;
    const sf = parsed(c);
    trees.set(c.path, sf);
    return sf;
  };
  while (queue.length > 0) {
    const asked = queue.shift()!;
    if (done.has(asked.name)) continue;
    done.add(asked.name);
    for (const c of files) {
      if (!c.source.includes(`${asked.name}(`)) continue;
      const sf = sfOf(c);
      for (const call of callsOf(sf, asked.name)) {
        if (asked.name === "keepPublishedDraw") met += 1;
        const at = `${c.path}:${lineOf(sf, call)} ${asked.name}(`;
        const arg = call.arguments[asked.client];
        if (!arg || !ts.isIdentifier(arg)) {
          found.push(`${at}...): handed no client of its own`);
          continue;
        }
        const db = arg.text;
        if (db === "prisma") {
          found.push(`${at}prisma, ...): the bare client, under no lock`);
          continue;
        }
        const fn = enclosingFunction(call);
        if (!fn) {
          found.push(`${at}${db}, ...): outside any function`);
          continue;
        }
        if (lockedBefore(fn, call, db, sf) || handedByALock(fn, db, sf)) continue;
        const index = fn.parameters.findIndex((p) => p.name.getText(sf) === db);
        const name = nameOf(fn);
        if (index >= 0 && name) {
          through.push(name);
          queue.push({ name, client: index });
          continue;
        }
        found.push(`${at}${db}, ...): not on a transaction that took the event's lock first`);
      }
    }
  }
  return { met, through, found };
}

/** The function of that name in a source, declared or as a variable's value. */
function functionNamed(sf: ts.SourceFile, name: string): Fn | undefined {
  let out: Fn | undefined;
  const walk = (node: ts.Node) => {
    if (!out && isFn(node) && nameOf(node) === name) out = node;
    if (!out) ts.forEachChild(node, walk);
  };
  walk(sf);
  return out;
}

/**
 * Whether the wrapper `name` takes the event's lock as the FIRST act of a transaction and hands that transaction to its
 * `write`, itself or through the one function of the same file it hands `write` on to.
 */
function locksThenWrites(sf: ts.SourceFile, name: string, depth = 0): boolean {
  const fn = functionNamed(sf, name);
  if (!fn || depth > 3) return false;
  let ok = false;
  const onward: string[] = [];
  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "$transaction") {
      const body = node.arguments[0];
      if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body)) && ts.isBlock(body.body)) {
        const tx = body.parameters[0]?.name.getText(sf) ?? "";
        const first = body.body.statements[0]?.getText(sf) ?? "";
        const writesOnIt = callsOf(sf, "write").some((w) => w.pos >= body.pos && w.end <= body.end && w.arguments[0]?.getText(sf) === tx);
        if (tx && first.startsWith(`await lockEventFirst(${tx},`) && writesOnIt) ok = true;
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.arguments.some((a) => ts.isIdentifier(a) && a.text === "write")) onward.push(node.expression.text);
    ts.forEachChild(node, walk);
  };
  walk(fn);
  return ok || onward.some((next) => next !== name && locksThenWrites(sf, next, depth + 1));
}

/* ── 3. who decides whether a draw may move ──────────────────────────────────── */

/** Every count of results that is NOT a draw's "may this move", by file and function, with the reason. */
const COUNTS_THAT_MOVE_NO_DRAW: Record<string, string> = {
  "src/app/actions/contests.ts requestContestEntry": "ties decided, for whether a player may still take themselves out of an everyone-in contest on the round",
  "src/lib/services/knockout-result.ts knockoutHasBeenPlayed": "THE one answer: results, and the reports waiting beside them",
  "src/lib/services/par-sweep.ts resultRecorded": "the sweep of events nobody played: it counts the reports too, and moves no draw",
  "src/lib/services/playing-history.ts hasPlayingHistory": "one player's ties won, for whether his entry is kept or deleted",
  "src/lib/services/playing-history.ts beatenInATie": "a short cut before reading the draw for one player's ties lost",
  "src/lib/services/tournament-facts.ts readLockFacts": "which rounds have a result (`roundsWithResultsFrom`); a waiting report is asked by each flight door itself",
  "src/lib/services/tournament-facts.ts roundCloseFactsFor": "which rounds have a result, for the close's own check",
  "src/lib/services/tournament-facts.ts roundsWithResultIn": "which rounds have a result, for who keeps the card",
};

function countsOfResults(files: readonly Code[]): { met: string[]; found: string[] } {
  const met: string[] = [];
  const found: string[] = [];
  for (const c of files) {
    if (!c.source.includes("bracketWinner")) continue;
    const sf = parsed(c);
    const walk = (node: ts.Node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "count" &&
        ts.isPropertyAccessExpression(node.expression.expression) &&
        node.expression.expression.name.text === "bracketWinner"
      ) {
        const fn = namedFunctionAround(node);
        const key = `${c.path} ${fn}`;
        met.push(key);
        if (!(key in COUNTS_THAT_MOVE_NO_DRAW)) found.push(`${c.path}:${lineOf(sf, node)} (${fn || "top level"}): ${node.getText(sf).slice(0, 70)}`);
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
  }
  return { met, found };
}

describe("the knockout's doors ask under the event's lock (n14, design section 6)", () => {
  it(
    "1. every call of setBracketWinner and reportBracketResult outside the tests sends the pair its page drew",
    () => {
      const { met, found } = pairsNotSent(tree());
      expect(met.setBracketWinner, "no call of setBracketWinner was met: the sweep is not looking").toBeGreaterThan(0);
      expect(met.reportBracketResult, "no call of reportBracketResult was met: the sweep is not looking").toBeGreaterThan(0);
      expect(found, "send the two players the page drew (7-b: a press with none is out of date)").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it(
    "1. every press on a tie says what its page showed: who had won, or which report waits",
    () => {
      const { met, found } = winnersNotSent(tree());
      expect([...new Set(met)].sort(), "a door with no call met: the sweep is not looking").toEqual(Object.keys(SHOWED_AT).sort());
      expect(found, "send who the page showed as the winner, or nobody, or the report it showed: two staff on the same tie (24 Dec 2026)").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("1. CONTROL: sees a press that does not say who its page showed", () => {
    const find = (source: string) => winnersNotSent([{ path: "src/zz.tsx", source }]).found.length;
    expect(find("await setBracketWinner(key, winner, [a, b]);")).toBe(1);
    expect(find("await setBracketWinner(key, winner, [a, b], undefined);")).toBe(1);
    expect(find('await recordTieResult({ key, players: [a, b], winnerId, how: "played" });')).toBe(1);
    expect(find("await undoTieResult({ key, players: [a, b] });")).toBe(1);
    expect(find("await approveBracketReport(tie.key);")).toBe(1);
    expect(find("await rejectBracketReport(tie.key, undefined);")).toBe(1);
    expect(find('await setBracketResult(m.key, typed, m.winnerId ?? "");')).toBe(1);
    // And lets through what is right.
    expect(find('await setBracketWinner(key, winner, [a, b], m.winnerId ?? "");')).toBe(0);
    expect(find('await recordTieResult({ key, players: [a, b], winnerId, how: "played", showed: "" });')).toBe(0);
    expect(find("await undoTieResult({ key, players: [a, b], showed });")).toBe(0);
    expect(find("await approveBracketReport(tie.key, reportShown(tie.report));")).toBe(0);
    expect(find('await setBracketResult(m.key, typed, m.winnerId ?? "", { saw });')).toBe(0);
  });

  it("1. CONTROL: sees a call with no pair, one with nothing for it, one of one player, and the door handed on as a value", () => {
    const find = (source: string) => pairsNotSent([{ path: "src/zz.tsx", source }]).found.length;
    expect(find("await setBracketWinner(key, winner);")).toBe(1);
    expect(find("await setBracketWinner(key, winner, undefined);")).toBe(1);
    expect(find("await setBracketWinner(key, winner, [a]);")).toBe(1);
    expect(find("await reportBracketResult(key, winner, margin);")).toBe(1);
    expect(find("const press = setBracketWinner;")).toBe(1);
    expect(find("const tie = <Tie onPick={reportBracketResult} />;")).toBe(1);
    // And lets through what is right.
    expect(find("await setBracketWinner(key, winner, [a, b]);")).toBe(0);
    expect(find("await reportBracketResult(key, winner, margin, [me, them]);")).toBe(0);
    expect(find("await reportBracketResult(key, winner, margin, seen);")).toBe(0);
    expect(find('import { setBracketWinner, reportBracketResult } from "@/app/actions/tournament";')).toBe(0);
    expect(find("export async function setBracketWinner(key: string, winnerId: string, seen?: readonly string[]) {}")).toBe(0);
  });

  it(
    "2. every keepPublishedDraw runs on a transaction that took the event's lock first, followed through every helper handed the client",
    () => {
      const { met, through, found } = unlockedDraws(tree());
      expect(met, "fewer calls of keepPublishedDraw than the design names (the close, a corrected card, Set aside, a withdrawal, disqualify): the sweep is not looking").toBeGreaterThanOrEqual(5);
      expect(through, "the sweep no longer follows the close's helper").toContain("closingAsksTheDraw");
      expect(through, "the sweep no longer follows the one keep path of a withdrawal").toContain("withdrawEntry");
      expect(found, "ask the draw on a transaction whose first act is lockEventFirst (design 5.2), or inside a wrapper that takes it first").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("2. CONTROL: sees the draw asked bare, before the lock, under another client's lock, through a helper, and from a function of its own", () => {
    const find = (source: string) => unlockedDraws([{ path: "src/zz.ts", source }]).found.length;
    expect(find("await prisma.$transaction(async (tx) => { await keepPublishedDraw(tx, id); });")).toBe(1);
    expect(find("await prisma.$transaction(async (tx) => { await keepPublishedDraw(tx, id); await lockEventFirst(tx, id); });")).toBe(1);
    expect(find("await prisma.$transaction(async (tx) => { await lockEventFirst(other, id); await keepPublishedDraw(tx, id); });")).toBe(1);
    expect(find("async function go(id: string) { await keepPublishedDraw(prisma, id); }")).toBe(1);
    expect(find("async function helper(db: Tx, id: string) { await keepPublishedDraw(db, id); }\nawait prisma.$transaction(async (tx) => helper(tx, id));")).toBe(1);
    expect(find("await somethingElse(id, cause, async (tx) => { await keepPublishedDraw(tx, id); });")).toBe(1);
    expect(find("await prisma.$transaction(async (tx) => { await lockEventFirst(tx, id); later(async () => keepPublishedDraw(tx, id)); });")).toBe(1);
    // And lets through what is right.
    expect(find("await prisma.$transaction(async (tx) => { await lockEventFirst(tx, id); await keepPublishedDraw(tx, id); });")).toBe(0);
    expect(find("async function helper(db: Tx, id: string) { await keepPublishedDraw(db, id); }\nawait prisma.$transaction(async (tx) => { await lockEventFirst(tx, id); await helper(tx, id); });")).toBe(0);
    expect(find("await takeBackAwardsWith(id, cause, async (tx) => { await keepPublishedDraw(tx, id); });")).toBe(0);
  });

  it("2. the wrapper named as locking first does: its transaction's first act is lockEventFirst, and that transaction is what its write is handed", () => {
    for (const [name, path] of Object.entries(LOCKS_THEN_WRITES)) {
      expect(locksThenWrites(parsed({ path, source: readSource(path) }), name), `${name} (${path}) no longer locks the event first and hands that transaction to its write`).toBe(true);
    }
    // CONTROL: a wrapper that writes before it locks, or locks another client, is not one.
    const wrapper = (inside: string) => locksThenWrites(parsed({ path: "src/zz.ts", source: `async function wrap(id: string, write: W) { return prisma.$transaction(async (tx) => { ${inside} }); }` }), "wrap");
    expect(wrapper("await lockEventFirst(tx, id); await write(tx);")).toBe(true);
    expect(wrapper("await write(tx); await lockEventFirst(tx, id);")).toBe(false);
    expect(wrapper("await lockEventFirst(tx, id); await write(prisma);")).toBe(false);
  });

  it(
    "3. no count of results decides whether a draw may move outside knockoutHasBeenPlayed, and every count named as deciding something else is still there",
    () => {
      const { met, found } = countsOfResults(tree());
      expect(found, "a count of results that leaves out a waiting report (Q3): ask knockoutHasBeenPlayed, on the locked transaction (design 5.3)").toEqual([]);
      for (const key of Object.keys(COUNTS_THAT_MOVE_NO_DRAW)) expect(met, `${key} is named below as deciding no draw, and holds no count any more: take it off the list`).toContain(key);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("3. CONTROL: sees a count in a door that moves the draw, and one in a function of the right name in the wrong file", () => {
    const find = (path: string, source: string) => countsOfResults([{ path, source }]).found.length;
    expect(find("src/app/actions/zz.ts", "export async function setBracketMode(mode: string) { if ((await prisma.bracketWinner.count({ where: { eventId } })) > 0) return; }")).toBe(1);
    expect(find("src/app/actions/zz.ts", "async function keepFlights(eventId: string) { const n = await tx.bracketWinner.count({ where: { eventId } }); }")).toBe(1);
    expect(find("src/app/actions/zz.ts", "export async function knockoutHasBeenPlayed(db: Tx, eventId: string) { return db.bracketWinner.count({ where: { eventId } }); }")).toBe(1);
    // And lets through what is right.
    expect(find("src/lib/services/knockout-result.ts", "export async function knockoutHasBeenPlayed(db: Tx, eventId: string) { return db.bracketWinner.count({ where: { eventId } }); }")).toBe(0);
    expect(find("src/app/actions/zz.ts", "export async function setBracketMode(mode: string) { if ((await prisma.bracketReport.count({ where: { eventId } })) > 0) return; }")).toBe(0);
  });
});

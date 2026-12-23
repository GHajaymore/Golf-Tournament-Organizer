import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import ts from "typescript";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * A TRANSACTION THAT TAKES THE EVENT LOCK SAYS HOW LONG IT MAY TAKE (20 Dec 2026).
 *
 * `lockEventFirst` waits up to 3 s for its turn and then refuses in words. Prisma's own limits are 2 s for a connection and 5 s for the
 * whole transaction, so one that says nothing can be ended by Prisma in the middle of its work, after a wait that was allowed. So every
 * `$transaction` in `src/app/actions` and `src/lib/services` that takes the lock, or runs a write handed to it that may, passes `maxWait`
 * and `timeout`. Both ways of writing one are read: the function in place, and a function named above it (`$transaction(write, …)`).
 */
const THE_LOCK = /FROM "Event" [^`]*FOR UPDATE/;
/** A write handed to the transaction by whoever called it: it may take the lock, so the limits are the transaction's to give. */
const HANDED = "write";

/**
 * NOT YET: these were here before the rule, each named with the function it is in and how many it holds. The list may only shrink. One
 * that has been given its limits fails below until it is taken off.
 */
const NOT_YET: Record<string, number> = {
  "src/app/actions/expenses.ts recordSettlement": 1,
  "src/app/actions/league.ts drawLeagueWeek": 1,
  "src/app/actions/tournament.ts keepDivision": 1,
  "src/app/actions/tournament.ts renameFlightAndPrizes": 1,
  "src/app/actions/tournament.ts setOnePrizePerPlayer": 1,
  "src/app/actions/tournament.ts setPrizeCounts": 1,
  "src/lib/services/draw-sides.ts drawSideMatches": 1,
  "src/lib/services/publish-to-players.ts publishToPlayersNow": 1,
  "src/lib/services/regroup.ts regenerateGroupsAndSchedule": 1,
  "src/lib/services/regroup.ts repairPlayerPairings": 2,
  "src/lib/services/round-handicap.ts reworkSide": 1,
};

const FILES = ["src/app/actions", "src/lib/services"].flatMap((dir) => readdirSync(dir).filter((n) => /\.tsx?$/.test(n)).map((n) => `${dir}/${n}`));

const called = (n: ts.CallExpression): string =>
  ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "";

function every<T extends ts.Node>(root: ts.Node, is: (n: ts.Node) => n is T): T[] {
  const found: T[] = [];
  const walk = (n: ts.Node): void => {
    if (is(n)) found.push(n);
    ts.forEachChild(n, walk);
  };
  walk(root);
  return found;
}

/** Limits kept under a name, in any of the files: `const TURN = { maxWait: …, timeout: … }`. */
const bothSaid = (options: string): boolean => /\bmaxWait:/.test(options) && /\btimeout:/.test(options);
function namedLimits(sources: readonly string[]): Set<string> {
  const names = sources.flatMap((text) => [...text.matchAll(/\bconst (\w+) = (\{[^}]*\})/g)].filter((m) => bothSaid(m[2])).map((m) => m[1]));
  return new Set(names);
}

/** Every function that takes the lock on a transaction it is handed, found from the SQL up: the lock itself, then whoever calls it. */
function lockers(files: Record<string, string>): Set<string> {
  const taking = new Set<string>();
  const functions = Object.entries(files)
    .filter(([, text]) => text.includes("$queryRaw") || text.includes("lockEventFirst"))
    .flatMap(([file, text]) => every(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), ts.isFunctionDeclaration));
  // What it does outside a transaction of its own: only that is done on the one it was handed.
  const facts = functions.map((fn) => {
    const own = every(fn, ts.isCallExpression).filter((c) => called(c) === "$transaction");
    const outside = (n: ts.Node): boolean => !own.some((t) => n.pos > t.pos && n.end <= t.end);
    return {
      name: fn.name?.text ?? "",
      locks: every(fn, ts.isTaggedTemplateExpression).some((q) => outside(q) && THE_LOCK.test(q.template.getText())),
      calls: every(fn, ts.isCallExpression).filter(outside).map(called),
    };
  });
  for (let before = -1; before !== taking.size; ) {
    before = taking.size;
    for (const f of facts) if (f.locks || f.calls.some((c) => taking.has(c))) taking.add(f.name);
  }
  return taking;
}

/** Every transaction of a file that takes the lock: the function it stands in, and whether it says its limits. */
function eventLocks(file: string, text: string, limits: ReadonlySet<string>, locks: ReadonlySet<string>): { at: string; limited: boolean }[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: { at: string; limited: boolean }[] = [];
  for (const call of every(source, ts.isCallExpression).filter((c) => called(c) === "$transaction")) {
    const [work, options] = call.arguments;
    if (!work || ts.isArrayLiteralExpression(work)) continue;
    // A function named above is the last one of that name before the call.
    const body: ts.Node | undefined = ts.isIdentifier(work)
      ? every(source, ts.isVariableDeclaration).filter((d) => ts.isIdentifier(d.name) && d.name.text === work.text && d.pos < call.pos).pop()?.initializer
      : work;
    const takesIt = body !== undefined && every(body, ts.isCallExpression).some((c) => locks.has(called(c)) || called(c) === HANDED);
    if (!takesIt) continue;
    let inside: ts.Node | undefined = call;
    while (inside && !ts.isFunctionDeclaration(inside)) inside = inside.parent;
    const name = inside && ts.isFunctionDeclaration(inside) ? (inside.name?.text ?? "") : "";
    const said = options?.getText(source) ?? "";
    found.push({ at: `${file} ${name}`, limited: bothSaid(said) || limits.has(said) });
  }
  return found;
}

function unlimited(files: Record<string, string>): Record<string, number> {
  const limits = namedLimits(Object.values(files));
  const locks = lockers(files);
  const out: Record<string, number> = {};
  for (const [file, text] of Object.entries(files)) {
    for (const { at, limited } of eventLocks(file, text, limits, locks)) if (!limited) out[at] = (out[at] ?? 0) + 1;
  }
  return out;
}

describe("a transaction that takes the Event lock", () => {
  it("says its limits, or is named as one that does not yet", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    const files = Object.fromEntries(FILES.map((f) => [f, readSource(f)]));
    expect(unlimited(files), "pass { maxWait, timeout } to the transaction; a name above that has its limits now comes off the list").toEqual(NOT_YET);
    // CONTROL: it reads the doors it is about, and both ways of writing one.
    const limits = namedLimits(Object.values(files));
    const locks = lockers(files);
    expect([...locks]).toEqual(expect.arrayContaining(["lockEventFirst", "lockEventForPrizes", "holdEveryTournamentAt", "redrawRefusalUnderLock"]));
    const limited = Object.entries(files).flatMap(([f, text]) => eventLocks(f, text, limits, locks)).filter((t) => t.limited).map((t) => t.at);
    for (const door of [
      // The four tee doors that ask the rounds rule again behind the lock (F-R6, 23 Dec 2026); the policy's is `changeWithinLimit`'s.
      "src/app/actions/courses.ts setEventDefaultTee",
      "src/app/actions/courses.ts setFlightTee",
      "src/app/actions/courses.ts setPlayerTee",
      "src/lib/services/event-limit.ts changeWithinLimit",
      "src/app/actions/rounds.ts saveRound",
      "src/app/actions/tournament.ts saveEvent",
      "src/lib/services/corrected-card.ts writeScoringCard",
      "src/lib/services/event-days.ts eventDaysToSave",
      "src/lib/services/match-from-cards.ts moveMatchTo",
      "src/lib/services/match-from-cards.ts workAgainOnTheNewCard",
      "src/lib/services/match-played-at.ts matchLeavesItsCourse",
      "src/lib/services/match-played-at.ts matchPlayedAt",
    ]) {
      expect(limited, door).toContain(door);
    }
  });

  it("CONTROL: one with no limits is caught in either form, and one that has them, or takes no lock, is not", () => {
    const LOCK = "async function lockEventFirst(tx: Tx, id: string) {\n  await tx.$queryRaw`SELECT id FROM \"Event\" WHERE id = ${id} FOR UPDATE`;\n}";
    const planted = (body: string) => unlimited({ "zz.ts": `const TURN = { maxWait: 5_000, timeout: 15_000 } as const;\n${LOCK}\nexport async function zzSave(id: string) {\n${body}\n}\n` });
    const inPlace = (options: string) => `  return prisma.$transaction(async (tx) => {\n    await lockEventFirst(tx, id);\n  }${options});`;
    const named = (options: string) => `  const save = async (tx: Tx) => {\n    await lockEventFirst(tx, id);\n  };\n  return prisma.$transaction(save${options});`;
    const caught = { "zz.ts zzSave": 1 };
    for (const one of [inPlace, named]) {
      expect(planted(one(""))).toEqual(caught);
      expect(planted(one(", { timeout: 15_000 }"))).toEqual(caught);
      expect(planted(one(", { maxWait: 5_000, timeout: 15_000 }"))).toEqual({});
      expect(planted(one(", TURN"))).toEqual({});
    }
    expect(planted("  return prisma.$transaction(async (tx) => tx.event.count());")).toEqual({});
    expect(planted("  return prisma.$transaction(async (tx) => write(tx));"), "a write handed to it may take the lock").toEqual(caught);
  });
});

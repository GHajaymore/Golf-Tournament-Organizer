import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import ts from "typescript";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHAT A TRANSACTION ASKS, IT READS FOR ITSELF (14 Dec 2026).
 *
 * A screen's readers remember their rows for the length of one draw (React's `cache`). A transaction must not be handed
 * one: it has taken a lock in order to see the rows as they are NOW, and a remembered answer is from before the lock, on
 * another connection. So inside a `$transaction`, and inside any function that was given a transaction or a client to read
 * on, a remembered reader is refused, unless
 *
 *   - it is told to read on that client (`whoPlayed(eventId, tx)`); or
 *   - the call stands where there is none: after `db === prisma ?`, or on the other side of `if (db)`.
 *
 * The remembered readers are found in the source (`= cache(`), so a new one is swept the day it is written. The functions
 * that stand in front of one are named below, and each is checked to be one still.
 */
const IN_FRONT: Record<string, string> = {
  needsStrokesFor: "src/lib/services/committee-figure.ts",
  roundStrokes: "src/lib/services/round-cards.ts",
  whoPlayed: "src/lib/services/playing-history.ts",
  contestStatesFor: "src/lib/services/expenses.ts",
  skinsPotFor: "src/lib/services/skins-pot.ts",
  tournamentFactsFor: "src/lib/services/tournament-facts.ts",
  tournamentFactsForMany: "src/lib/services/tournament-facts.ts",
  setupSideFactsFor: "src/lib/services/tournament-facts.ts",
  scopeLockFor: "src/lib/services/tournament-status.ts",
  completionLockFor: "src/lib/services/tournament-status.ts",
  todayForEvent: "src/lib/services/club-clock.ts",
  getSession: "src/lib/auth.ts",
  effectiveAccess: "src/lib/services/access.ts",
  accessibleEvents: "src/lib/services/access.ts",
  organizationIdsFor: "src/lib/services/organization.ts",
  brandForEvent: "src/lib/services/organization.ts",
  themeForEvent: "src/lib/services/organization.ts",
  formattingForEvent: "src/lib/services/organization.ts",
  currencyForEvent: "src/lib/services/organization.ts",
  archiveOf: "src/lib/services/club-archive.ts",
  archiveRefusalFor: "src/lib/services/club-archive.ts",
  assertEventWritable: "src/lib/services/club-archive.ts",
  organizationAllows: "src/lib/services/entitlements.ts",
  entitlementForEvent: "src/lib/services/entitlements.ts",
  // None of these is asked inside a transaction today. Named so that the next change cannot start to.
  moneyFor: "src/lib/services/expenses.ts",
  roundMoneyFor: "src/lib/services/expenses.ts",
  playedOnceRoundIsOver: "src/lib/services/expenses.ts",
  sidePotStates: "src/lib/services/expenses.ts",
  sidePotOutcomes: "src/lib/services/expenses.ts",
  settledGamesOf: "src/lib/services/expenses.ts",
  casualMoney: "src/lib/services/casual-round.ts",
  skinsSeasonFor: "src/lib/services/skins-pot.ts",
  tournamentStatusNow: "src/lib/services/tournament-status.ts",
  playRefusedBecause: "src/lib/services/tournament-status.ts",
  setupRailFor: "src/lib/services/tournament-status.ts",
  refuseIfLocked: "src/lib/services/tournament-status.ts",
  cardBrand: "src/lib/services/organization.ts",
  golfRegisterForEvent: "src/lib/services/organization.ts",
  distanceUnitFor: "src/lib/services/round-card.ts",
  casualKeepRefusalFor: "src/lib/services/close-terms.ts",
  paymentDueNoticeFor: "src/lib/services/club-archive.ts",
};

/** The readers every gate and every sum stands on, and the file each is bound to `cache()` in. */
const KEPT_BY_THE_DRAW: Record<string, readonly string[]> = {
  "src/lib/auth.ts": ["sessionThisDraw"],
  "src/lib/services/access.ts": ["userByEmail"],
  "src/lib/services/event-club.ts": ["clubOfEvent", "clubLogo", "clubCountry", "planOfClub"],
  "src/lib/services/money-book.ts": ["roundsOfEvent", "moneyBookOf", "sidesOfEvent", "venuesOfEvent"],
};

/** Something the MODULE would go on holding after the draw is over: a name it can write to again, or a map of its own. */
const KEPT_BY_THE_MODULE = [/^(?:export )?(?:let|var)\s/m, /^(?:export )?const \w+[^=\n]*= new (?:Map|WeakMap)\b/m];

/** Read under no lock, though a client is to hand. Each says why, and the last test holds it to it. */
const EXEMPT: Record<string, string> = {
  // `readCore` asks who needs strokes only with `setupChecks` on, and the reading under a lock turns it off.
  "src/lib/services/tournament-facts.ts needsStrokesFor": "setupChecks",
};

type Finding = { name: string; at: string };

const isClientType = (p: ts.ParameterDeclaration) => /TransactionClient|LockDb|PrismaClient/.test(p.type?.getText() ?? "");

/** The names a transaction or a client goes by in this function: what it was given, or what `$transaction` hands it. */
function clientsOf(fn: ts.SignatureDeclaration): string[] {
  const out = fn.parameters.filter((p) => ts.isIdentifier(p.name) && (/^(tx|db)$/.test(p.name.text) || isClientType(p))).map((p) => p.name.getText());
  const asArgument = fn.parent;
  if (ts.isCallExpression(asArgument) && ts.isPropertyAccessExpression(asArgument.expression) && asArgument.expression.name.text === "$transaction") {
    return [...new Set([...out, ...fn.parameters.map((p) => p.name.getText()), "the transaction"])];
  }
  return out;
}

/** This call is on the side of an `if` or a `?` where there is no transaction. */
function standsWhereThereIsNone(call: ts.Node, clients: readonly string[]): boolean {
  for (let child: ts.Node = call, at: ts.Node | undefined = call.parent; at; child = at, at = at.parent) {
    const [asked, yes, no] = ts.isConditionalExpression(at)
      ? [at.condition, at.whenTrue, at.whenFalse]
      : ts.isIfStatement(at)
        ? [at.expression, at.thenStatement, at.elseStatement]
        : [];
    if (!asked) continue;
    const words = asked.getText();
    if (child === yes && clients.some((c) => words.split("&&").some((part) => part.trim() === `${c} === prisma`))) return true;
    if (child === no && clients.some((c) => words === c || (words.startsWith(`${c}.`) && /^\w+$/.test(words.slice(c.length + 1))))) return true;
  }
  return false;
}

function rememberedIn(file: string, source: string, remembered: ReadonlySet<string>): { findings: Finding[]; seen: number } {
  const findings: Finding[] = [];
  let seen = 0;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const walk = (node: ts.Node, clients: readonly string[]) => {
    if (ts.isFunctionLike(node)) {
      const here = clientsOf(node);
      if (here.length > 0) clients = [...clients, ...here];
    }
    if (clients.length > 0 && ts.isCallExpression(node) && ts.isIdentifier(node.expression) && remembered.has(node.expression.text)) {
      seen += 1;
      const told = node.arguments.some((a) => clients.includes(a.getText()));
      if (!told && !standsWhereThereIsNone(node, clients)) findings.push({ name: node.expression.text, at: node.getText().slice(0, 80) });
    }
    ts.forEachChild(node, (child) => walk(child, clients));
  };
  walk(sf, []);
  return { findings, seen };
}

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name.startsWith(".")) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) sources(path, out);
    else if (/\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

/** Every reader bound to React's `cache` in this source. Next's `unstable_cache` is another thing: it is asked by tag. */
const boundToCache = (source: string) => [...source.matchAll(/\bconst (\w+)(?::[^=]*(?:=>[^=]*)?)? =\s*cache\(/g)].map((m) => m[1]);

describe("a transaction is never answered from what a draw remembered", () => {
  it(
    "no remembered reader is asked inside one",
    () => {
      const files = sources("src").map((path) => ({ path, source: readSource(path) }));
      const bound = files.flatMap((f) => boundToCache(f.source));
      // The sweep can see them: these are the ones every screen stands on.
      for (const name of ["factsThisDraw", "oneEventsNeed", "strokesThisDraw", "whoPlayedThisDraw", "skinsPotThisDraw", "contestStatesThisDraw", "moneyBookOf", "roundsOfEvent", "sidesOfEvent", "venuesOfEvent", "lockFactsFor", "loadEventState", "zoneOfEvent", "sessionThisDraw", "userByEmail", "clubOfEvent", "planOfClub"]) {
        expect(bound, `${name} is not bound to cache() any more, or the sweep cannot see it`).toContain(name);
      }
      const remembered = new Set([...bound, ...Object.keys(IN_FRONT)]);
      let seen = 0;
      const found: string[] = [];
      for (const { path, source } of files) {
        if (!/\$transaction\(|\b(?:tx|db)\b|TransactionClient|LockDb/.test(source)) continue;
        const read = rememberedIn(path, source, remembered);
        seen += read.seen;
        found.push(...read.findings.filter((f) => !EXEMPT[`${path} ${f.name}`]).map((f) => `${path}: ${f.at}`));
      }
      expect(seen, "no remembered reader was met near a transaction: the sweep is not looking").toBeGreaterThan(3);
      expect(found, "read on the transaction's own client instead, or ask before it opens").toEqual([]);
    },
    WHOLE_TREE_SWEEP_TIMEOUT,
  );

  it("CONTROL: sees one asked inside a transaction, in a function given one, and through the wrong side of the question", () => {
    const remembered = new Set(["whoPlayed", "lockFactsFor"]);
    const find = (source: string) => rememberedIn("x.ts", source, remembered).findings.map((f) => f.at);
    expect(find("await prisma.$transaction(async (tx) => { await tx.event.findFirst(); return whoPlayed(id); });")).toEqual(["whoPlayed(id)"]);
    expect(find("async function under(id: string, db: LockDb) { return lockFactsFor(id); }")).toEqual(["lockFactsFor(id)"]);
    expect(find("const f = (id: string, db = prisma) => (db === prisma ? read(id, db) : whoPlayed(id));")).toEqual(["whoPlayed(id)"]);
    expect(find("async function f(id: string, db?: LockDb) { if (db) { return lockFactsFor(id); } else { return null; } }")).toEqual(["lockFactsFor(id)"]);
    expect(find("const f = (id: string, db = prisma) => (db === prisma || open ? whoPlayed(id) : read(id, db));")).toEqual(["whoPlayed(id)"]);
    // And lets through what is right.
    expect(find("const f = (id: string, db = prisma) => (db === prisma && closed ? whoPlayed(id) : read(id, db));")).toEqual([]);
    expect(find("await prisma.$transaction(async (tx) => whoPlayed(id, tx));")).toEqual([]);
    expect(find("const f = (id: string, db = prisma) => (db === prisma ? whoPlayed(id) : read(id, db));")).toEqual([]);
    expect(find("async function f(id: string, db?: LockDb) { if (db) { return read(id, db); } else { return lockFactsFor(id); } }")).toEqual([]);
    expect(find("async function f(id: string) { return whoPlayed(id); }")).toEqual([]);
  });

  it("each function named as standing in front of a remembered reader still is one", () => {
    for (const [name, path] of Object.entries(IN_FRONT)) expect(readSource(path), `${name} has left ${path}`).toMatch(new RegExp(`export async function ${name}\\b`));
  });

  it("a wrapper that may be given a client asks whether it was, before it answers from memory", () => {
    const body = readSource("src/lib/services/playing-history.ts");
    expect(body).toMatch(/return db === prisma \? whoPlayedThisDraw\(eventId\) : readWhoPlayed\(eventId, db\)/);
  });

  it("who is asking is remembered by React's cache alone, and the reading itself is nobody else's to call", () => {
    // A `Map` or a promise kept by the module would answer one person with another: `e2e/reads-per-draw.spec.ts` signs two in at once.
    const auth = readSource("src/lib/auth.ts");
    expect(auth).toMatch(/const sessionThisDraw = cache\(\(\) => readSession\(\)\);/);
    expect(auth).toMatch(/export async function getSession\(\): Promise<Session \| null> \{\s*return sessionThisDraw\(\);\s*\}/);
    expect(auth).not.toMatch(/export async function readSession/);
  });

  it("nobody who is handed the session may write on it", () => {
    // Every check of one draw reads the same object, so a field changed by a page would be believed by the checks after it.
    const fields = /export interface Session \{([\s\S]*?)\n\}/.exec(readSource("src/lib/auth.ts"))?.[1].split("\n").map((l) => l.trim()).filter((l) => /^(?:readonly )?\w+\??:/.test(l)) ?? [];
    for (const name of ["eventId", "role", "viewRole"]) expect(fields.some((l) => l.includes(`${name}:`)), `${name} was not found: the test is not reading the session`).toBe(true);
    expect(fields.filter((l) => !l.startsWith("readonly "))).toEqual([]);
  });

  it("the session, the club, its plan and the money are remembered by the draw and never by the module", () => {
    // A map kept by the module would answer an action from before the change it is asked about.
    const keeps = (source: string) => KEPT_BY_THE_MODULE.some((kept) => kept.test(source));
    for (const [path, names] of Object.entries(KEPT_BY_THE_DRAW)) {
      const source = readSource(path);
      for (const name of names) expect(boundToCache(source), `${name} is not bound to cache() in ${path}`).toContain(name);
      expect(keeps(source), `${path} keeps something between one draw and the next`).toBe(false);
    }
    // CONTROL: it sees each way of keeping one, and not a map a function makes for itself.
    expect(keeps("import x;\nlet held: Promise<Session | null> | null = null;\n")).toBe(true);
    expect(keeps("import x;\nconst KEPT = new Map<string, Promise<number>>();\n")).toBe(true);
    expect(keeps("import x;\nexport const kept: WeakMap<object, number> = new WeakMap();\n")).toBe(true);
    expect(keeps("function f() {\n  const seen = new Map();\n  let n = 0;\n  return seen.size + n;\n}\n")).toBe(false);
  });

  it("the facts asked for under a lock leave out the one part that reads for itself", () => {
    const body = readSource("src/lib/services/tournament-facts.ts");
    expect(body).toMatch(/readCore\(\[eventId\], \{ setupChecks: false \}, db\)/);
    expect(body).toMatch(/opts\.setupChecks \? await needsStrokesFor\(found\)/);
  });
});

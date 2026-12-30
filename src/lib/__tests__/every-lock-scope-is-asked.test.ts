import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { LOCK_SCOPES } from "@/lib/domain/tournament-status";
import { readSource } from "./source";

/**
 * EVERY LOCK SCOPE THE MACHINE KNOWS IS ASKED BY SOMETHING (state machine PR L; phase 2 design, 2.3).
 *
 * The machine said `cup` was locked from launch and `money` was a scope, and for two months nothing asked either:
 * `actions/cup.ts` asked only who the caller was, and a completed tournament's prize table could be edited. A banner
 * that says "Locked" over a control that still writes is worse than no banner. This sweep is what would have caught
 * both: each of `LOCK_SCOPES` has at least one action that asks it (`refuseIfLocked`) or a rule that is the scope's
 * own (`teeSheetChangeAllowed`), and a scope added tomorrow with no asker is red the day it lands.
 *
 * It also holds the money rule Ajay ruled on 19 Nov 2026 to the files: what was OFFERED (the prize table, one prize per
 * player, a pot's and a contest's definition, the money mode) asks `money` and is shut at completion with Reopen the way
 * out; the LEDGER (who has paid, who is in, who won, the kitty, expenses, settling up, awarding a prize) asks nothing, so a
 * completed tournament can still be settled. Every exported action of the money files and the cup file is CLASSIFIED
 * below, so a new action cannot arrive without somebody saying which side it is on.
 */

const ACTIONS = "src/app/actions";
const files = readdirSync(ACTIONS).filter((f) => f.endsWith(".ts"));
const sources: Record<string, string> = Object.fromEntries(files.map((f) => [f, readSource(`${ACTIONS}/${f}`)]));

/** The scopes `refuseIfLocked` is asked for anywhere in these sources: `refuseIfLocked(eventId, "<scope>", …)`. */
export function scopesAsked(srcs: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const src of Object.values(srcs)) for (const m of src.matchAll(/refuseIfLocked\(\s*[\w.]+,\s*"(\w+)"/g)) out.add(m[1]);
  return out;
}

/**
 * The scopes with a rule of their own, which an action asks instead of `refuseIfLocked`. Each names the file the asker
 * is in and what must be there, so a rule deleted from its action is red.
 *   teeSheet: `teeSheetVerdictFor` is `teeSheetChangeAllowed` for a round (its twin in `locksOf` is held to it in
 *             `scoped-locks.test.ts`, over every step).
 * (`draw` was here until PR L2: `flightsOpenForChange` now asks `refuseIfLocked(eventId, "draw", …)` like the rest.)
 */
const RULES: Record<string, { file: string; pattern: RegExp; what: string }> = {
  teeSheet: { file: "tee-sheet.ts", pattern: /teeSheetVerdictFor\(/, what: "the one tee-sheet rule" },
};

/**
 * THE DRAW SCOPE IS ASKED BY `refuseIfLocked` LIKE THE REST (PR L2). `flightsOpenForChange` was a hand-spelled twin
 * (completed, or `bracketWinner.count`), a second copy of a lock rule and a second reading of "has results". It now
 * keeps its own precondition (arranged in flights) and asks the machine; every flight action asks it.
 */
const FLIGHT_ACTIONS = ["divideIntoFlights", "clearFlights", "moveFlightPlayer", "reseedFlight", "renameFlight"];
export function drawGate(src: string): string {
  const at = src.indexOf("async function flightsOpenForChange(");
  if (at === -1) return "";
  const end = src.indexOf("type FlightRenamed =", at);
  return src.slice(at, end === -1 ? undefined : end);
}

/** The scopes nothing asks, given the sources and the rule table. */
export function unasked(srcs: Record<string, string>, scopes: readonly string[], rules = RULES): string[] {
  const asked = scopesAsked(srcs);
  return scopes.filter((s) => !asked.has(s) && !(rules[s] && rules[s].pattern.test(srcs[rules[s].file] ?? "")));
}

/** An exported action's body, up to the next export. */
function body(file: string, name: string): string {
  const src = sources[file];
  const at = src.indexOf(`export async function ${name}(`);
  expect(at, `${name} is not in ${file}`).toBeGreaterThan(-1);
  const next = src.indexOf("export ", at + 1);
  return src.slice(at, next === -1 ? undefined : next);
}
const exportsOf = (file: string) => [...sources[file].matchAll(/export async function (\w+)\(/g)].map((m) => m[1]);
const FIRST_WRITE = /prisma\.\w+\.(create|createMany|update|updateMany|updateManyAndReturn|delete|deleteMany|upsert)\(|\$transaction\(/;

describe("every lock scope is asked by something", () => {
  it("CONTROL: the sweep sees an asked scope, and misses one nothing asks", () => {
    const planted = { "a.ts": `const l = await refuseIfLocked(eventId, "cup", "x"); if (l) return l;`, "b.ts": `await refuseIfLocked(eventId, "rounds", "y");` };
    expect([...scopesAsked(planted)].sort()).toEqual(["cup", "rounds"]);
    expect(unasked(planted, ["cup", "rounds", "money"], {})).toEqual(["money"]);
    // A comment that names the call is no ask — `readSource` strips it before this reads anything.
    expect(unasked({ "a.ts": "" }, ["cup"], {})).toEqual(["cup"]);
  });

  it("each of the machine's scopes has an asker in the actions", () => {
    expect(unasked(sources, LOCK_SCOPES)).toEqual([]);
  });

  it("the scopes with a rule of their own really are asked by it, and that rule is the only way they are asked", () => {
    for (const [scope, r] of Object.entries(RULES)) {
      expect(r.pattern.test(sources[r.file] ?? ""), `${scope}: ${r.what} is not in ${r.file}`).toBe(true);
      expect(scopesAsked(sources).has(scope), `${scope} is asked by refuseIfLocked now: drop its rule from this table`).toBe(false);
    }
  });

  it("the draw scope is asked through refuseIfLocked, by the one gate every flight action calls, with no hand-written lock rule beside it", () => {
    const gate = drawGate(sources["tournament.ts"]);
    expect(gate.length, "flightsOpenForChange is not in tournament.ts").toBeGreaterThan(200);
    expect(gate).toMatch(/const locked = await refuseIfLocked\(eventId, "draw", "[^"]+"\);\s*if \(locked\) return locked;/);
    expect(gate, "a hand-written copy of the draw rule is back").not.toMatch(/isFinished\(|bracketWinner\.count|status === "completed"/);
    for (const a of FLIGHT_ACTIONS) {
      expect(body("tournament.ts", a), `${a} does not ask the draw gate`).toMatch(/const open = await flightsOpenForChange\(eventId\);\s*if \(!open\.ok\) return open;/);
    }
    expect(scopesAsked(sources).has("draw")).toBe(true);
  });

  it("CONTROL: the draw sweep goes red when the gate stops asking the machine, and when a hand-written rule returns", () => {
    const src = sources["tournament.ts"];
    const without = src.replace(/refuseIfLocked\(eventId, "draw"/, "noop(eventId, 'x'");
    expect(without).not.toBe(src);
    expect(drawGate(without)).not.toMatch(/refuseIfLocked\(eventId, "draw"/);
    expect(unasked({ ...sources, "tournament.ts": without }, ["draw"])).toEqual(["draw"]);
    const twin = src.replace(/const locked = await refuseIfLocked\(eventId, "draw"/, "if (isFinished(event.status)) return { ok: false, error: 'x' };\n  const locked = await refuseIfLocked(eventId, \"draw\"");
    expect(drawGate(twin)).toMatch(/isFinished\(/);
  });

  it("the scope this PR added the asker to is red without it (cup and money, the two that nothing asked)", () => {
    const without = { ...sources, "cup.ts": sources["cup.ts"].replace(/refuseIfLocked\(eventId, "cup"/g, "noop(eventId, 'x'") };
    expect(unasked(without, LOCK_SCOPES)).toEqual(["cup"]);
    const noMoney = Object.fromEntries(Object.entries(sources).map(([f, s]) => [f, s.replace(/refuseIfLocked\(eventId, "money"/g, "noop(eventId, 'x'")]));
    expect(unasked(noMoney, LOCK_SCOPES)).toEqual(["money"]);
  });
});

/**
 * WHICH SIDE EACH ACTION IS ON. `asks` actions ask the named scope, return the refusal and do it before the first write;
 * `open` actions ask no lock at all. The reason for each open one is a FACT about when the action is needed.
 */
type Site = { file: string; name: string; scope: string };
const ASKS: Site[] = [
  // The cup's teams: making them, naming one, who is on it (the `cup` scope). Setting how the cup is decided is the rounds'.
  { file: "cup.ts", name: "createCupTeams", scope: "cup" },
  { file: "cup.ts", name: "renameCupTeam", scope: "cup" },
  { file: "cup.ts", name: "setCupPlayerTeam", scope: "cup" },
  { file: "cup.ts", name: "setCupSettings", scope: "rounds" },
  // Money, what was OFFERED.
  { file: "tournament.ts", name: "addPrize", scope: "money" },
  { file: "tournament.ts", name: "updatePrize", scope: "money" },
  { file: "tournament.ts", name: "removePrize", scope: "money" },
  { file: "tournament.ts", name: "applyPrizeStructure", scope: "money" },
  { file: "tournament.ts", name: "setOnePrizePerPlayer", scope: "money" },
  { file: "tournament.ts", name: "setPrizeCounts", scope: "money" },
  { file: "contests.ts", name: "addContest", scope: "money" },
  { file: "contests.ts", name: "removeContest", scope: "money" },
  { file: "skins.ts", name: "saveSkinsPot", scope: "money" },
  { file: "skins.ts", name: "removeSkinsPot", scope: "money" },
  { file: "side-games.ts", name: "saveSideGame", scope: "money" },
  { file: "side-games.ts", name: "removeSideGame", scope: "money" },
  { file: "money-setup.ts", name: "setEventMoneyMode", scope: "money" },
  { file: "money-setup.ts", name: "setPotEntryMode", scope: "money" },
];

/**
 * THE CUP'S DAY, SHUT ONLY BY COMPLETION (B56). The lineup and the points are the day's work, so the LAUNCH lock must
 * never reach them (the afternoon foursomes are named at lunch, a point is awarded as it is won); but once the committee
 * completes the cup its result is final (Rule 20.2e), so each asks the `cup` scope COMPLETION-ONLY — `refuseIfCompleted`,
 * the league's reading — returns the refusal, and asks before it reads or writes a row. Reopen is the way out. Behaviour
 * against real rows: `a-completed-cup-keeps-its-points.audit.test.ts`.
 */
const COMPLETION_ASKS: (Site & { what: string })[] = [
  { file: "cup.ts", name: "addCupMatch", scope: "cup", what: "add a match" },
  { file: "cup.ts", name: "removeCupMatch", scope: "cup", what: "remove a match" },
  { file: "cup.ts", name: "publishCupLineup", scope: "cup", what: "announce a lineup" },
  { file: "cup.ts", name: "hideCupLineup", scope: "cup", what: "take a lineup back" },
  { file: "cup.ts", name: "addCupPoint", scope: "cup", what: "add a point" },
  { file: "cup.ts", name: "awardCupPoint", scope: "cup", what: "award a point" },
  { file: "cup.ts", name: "removeCupPoint", scope: "cup", what: "remove a point" },
];
const FIRST_READ = /prisma\.\w+\.(findFirst|findMany|findUnique|count)\(/;

/** What is wrong with how an action's body asks a scope completion-only; `[]` when it asks, returns, and first. */
function completionAskFaults(b: string, scope: string, what: string): string[] {
  const faults: string[] = [];
  const asks = new RegExp(`const locked = await refuseIfCompleted\\(eventId, "${scope}", "${what}"\\);\\s*if \\(locked\\) return locked;`);
  if (!asks.test(b)) faults.push("does not ask the lock and return it");
  const asked = b.indexOf("refuseIfCompleted(");
  const read = b.search(FIRST_READ);
  const write = b.search(FIRST_WRITE);
  if (asked > -1 && read > -1 && read < asked) faults.push("reads a row before it asks");
  if (asked > -1 && write > -1 && write < asked) faults.push("writes before it asks");
  // Never the launch lock: the lineup and the points are the day's work, and a live cup must take them.
  if (/refuseIfLocked\(/.test(b)) faults.push("asks the launch-held lock, which would refuse a live cup");
  return faults;
}

const OPEN: Record<string, { file: string; why: string }> = {
  // The cup's labels: neither moves a point, so a completed cup's are still the committee's to word (B56).
  nameCupSession: { file: "cup.ts", why: "a session's name is a label the captains settle on the day, and it moves no point" },
  saveReportRecap: { file: "cup.ts", why: "the report's words are written after the last match, once the cup is completed" },
  // The ledger: settled after the result is final.
  setPrizeWinner: { file: "tournament.ts", why: "awarding a prize is done once the result is final" },
  setContestEntrants: { file: "contests.ts", why: "who is in a pot is the ledger's" },
  setContestWinners: { file: "contests.ts", why: "who won is a result" },
  requestContestEntry: { file: "contests.ts", why: "a player asks to be in, an intention not a definition" },
  confirmContestEntry: { file: "contests.ts", why: "who has paid is settled after the result" },
  setContestSponsor: { file: "contests.ts", why: "a thank-you on the board, never money" },
  requestSkinsEntry: { file: "skins.ts", why: "a player asks to be in, an intention not a definition" },
  confirmSkinsEntry: { file: "skins.ts", why: "who has paid is settled after the result" },
  setSideGameEntrants: { file: "side-games.ts", why: "who is in a pot is the ledger's" },
  requestSideGameEntry: { file: "side-games.ts", why: "a player asks to be in, an intention not a definition" },
  confirmSideGameEntry: { file: "side-games.ts", why: "who has paid is settled after the result" },
  setPotExcluded: { file: "money-setup.ts", why: "who is in an opt-out pot is the ledger's" },
  setExpenseEntry: { file: "money-setup.ts", why: "who may write a cost down is the ledger's: costs are added after the day" },
  setOrgMoneyMode: { file: "money-setup.ts", why: "the club's default, no tournament; a tournament that chose its own is not touched" },
  addFundLine: { file: "money-setup.ts", why: "the kitty is the ledger" },
  removeFundLine: { file: "money-setup.ts", why: "the kitty is the ledger" },
  addExpense: { file: "expenses.ts", why: "expenses are the ledger" },
  updateExpense: { file: "expenses.ts", why: "expenses are the ledger" },
  removeExpense: { file: "expenses.ts", why: "expenses are the ledger" },
  recordSettlement: { file: "expenses.ts", why: "settling up happens after the result is final" },
  removeSettlement: { file: "expenses.ts", why: "settling up happens after the result is final" },
  renameBet: { file: "bet-name.ts", why: "a bet's name is a label on the ledger's lines; the players' own, on their own bet" },
};

const CLASSIFIED_FILES = ["cup.ts", "contests.ts", "skins.ts", "side-games.ts", "money-setup.ts", "expenses.ts", "bet-name.ts"];

describe("money and the cup: which side each action is on (PR L)", () => {
  for (const s of ASKS) {
    it(`${s.name} asks the ${s.scope} lock, returns it, and before it writes anything`, () => {
      const b = body(s.file, s.name);
      const m = b.match(new RegExp(`const locked = await refuseIfLocked\\(eventId, "${s.scope}", "([^"]+)"\\);\\s*if \\(locked\\) return locked;`));
      expect(m, `${s.name} does not ask ${s.scope} and return its lock`).not.toBeNull();
      const write = b.search(FIRST_WRITE);
      if (write > -1) expect(b.indexOf("refuseIfLocked("), `${s.name} writes before it asks the lock`).toBeLessThan(write);
      // A refusal on a screen is said in plain words: the lock's own sentence, "…to <what>.", never the word "bet".
      expect(m![1]).not.toMatch(/\bbet/i);
    });
  }

  for (const s of COMPLETION_ASKS) {
    it(`${s.name} asks the ${s.scope} lock COMPLETION-ONLY ("${s.what}"), returns it, and before it reads or writes a row`, () => {
      const b = body(s.file, s.name);
      expect(completionAskFaults(b, s.scope, s.what), s.name).toEqual([]);
      expect(s.what).not.toMatch(/\bbet/i);
    });
  }

  it("CONTROL: the completion check sees an action that asks, and one that asks late, wrongly, or not at all", () => {
    const ask = `const locked = await refuseIfCompleted(eventId, "cup", "award a point");\n  if (locked) return locked;`;
    const read = `const point = await prisma.cupPoint.findFirst({ where: { id } });`;
    const write = `await prisma.cupPoint.update({ where: { id }, data: {} });`;
    const fn = (...lines: string[]) => `export async function awardCupPoint(id: string) {\n  const eventId = await requireStaffEvent();\n  ${lines.join("\n  ")}\n}`;
    expect(completionAskFaults(fn(ask, read, write), "cup", "award a point")).toEqual([]);
    expect(completionAskFaults(fn(read, write), "cup", "award a point")).toEqual(["does not ask the lock and return it"]);
    expect(completionAskFaults(fn(read, ask, write), "cup", "award a point")).toEqual(["reads a row before it asks"]);
    expect(completionAskFaults(fn(ask.replace("refuseIfCompleted", "refuseIfLocked"), read, write), "cup", "award a point")).toEqual([
      "does not ask the lock and return it",
      "asks the launch-held lock, which would refuse a live cup",
    ]);
    expect(completionAskFaults(fn(`await refuseIfCompleted(eventId, "cup", "award a point");`, read, write), "cup", "award a point")).toEqual([
      "does not ask the lock and return it",
    ]);
  });

  for (const [name, o] of Object.entries(OPEN)) {
    it(`${name} asks no lock: ${o.why}`, () => {
      expect(body(o.file, name), `${name} asks a lock; it is the ledger's / the day's`).not.toMatch(/refuseIfLocked\(|refuseIfCompleted\(/);
    });
  }

  /**
   * THE LEDGER NEVER LOCKS, BUT AN AWARD WAITS FOR THE RESULT (walk A, WA-1): `setPrizeWinner` asks no lock scope, yet it asks
   * `prizeAwardRefusal` before its transaction, and only to AWARD (clearing a winner is never refused).
   */
  it("setPrizeWinner asks prizeAwardRefusal before it writes, and only when a winner is named", () => {
    const b = body("tournament.ts", "setPrizeWinner");
    expect(b).toMatch(/if \(id\) \{[\s\S]*?prizeAwardRefusal\(prizeAwardWhenOf\(told\)\)[\s\S]*?return \{ ok: false, error: waits \};/);
    expect(b.indexOf("prizeAwardRefusal("), "asked after the write").toBeLessThan(b.indexOf("$transaction("));
    // AND AGAIN UNDER THE LOCK, on the transaction (L2): a round re-opened while the award waited its turn refuses it.
    const locked = b.slice(b.indexOf("lockEventFirst(tx, eventId)"), b.indexOf("tx.prize.updateMany("));
    expect(locked).toMatch(/if \(id\) \{[\s\S]*?tournamentStatusUnderLock\(tx, eventId, today\)[\s\S]*?prizeAwardRefusal\(prizeAwardWhenOf\(told\)\)[\s\S]*?return \{ ok: false, error: waits \};/);
  });

  /**
   * BOTH SIDES IN ONE ACTION: `setSkinsEntrants` upserts its pot, so naming entrants for a pot that is not there STARTS it
   * (the offer's, shut at completion) while changing the entrants of a pot that is there is the ledger's and stays open.
   * It asks `money` only when no pot exists, and before the upsert. The pot is read once, higher up: who may be named asks of it too (`consentRefusal`).
   */
  it("setSkinsEntrants asks money only when no pot exists yet, and before it creates one", () => {
    const b = body("skins.ts", "setSkinsEntrants");
    const m = b.match(/const existing = await prisma\.skinsPot\.findUnique\([\s\S]*?\);[\s\S]*?\n  if \(!existing\) \{\s*const locked = await refuseIfLocked\(eventId, "money", "start a skins game"\);\s*if \(locked\) return locked;\s*\}/);
    expect(m, "setSkinsEntrants does not ask money for a pot that does not exist").not.toBeNull();
    expect(b.indexOf("refuseIfLocked("), "asked after the upsert").toBeLessThan(b.indexOf("skinsPot.upsert("));
    expect(b.match(/refuseIfLocked\(/g)?.length).toBe(1);
  });

  /**
   * A FLIGHT'S NAME IS NOT MONEY'S, BUT THE PRIZE LINE THAT TAKES IT IS (H12-2): all three rename actions, a cup team's with them,
   * go through one helper, which stands in a service because it is not an action. It asks `money` where a line would be reworded, and again on the transaction, under the event's lock and before any write.
   */
  it("renaming a flight asks money when its prize lines move, before its transaction and again inside it", () => {
    const file = readSource("src/lib/services/prize-lines-follow-a-flight.ts");
    const helper = file.slice(file.indexOf("export async function renameFlightAndPrizes("), file.indexOf("export type FlightsMadeAgain"));
    expect(helper).toMatch(
      /\.lines\.length > 0\) \{\s*const money = await refuseIfLocked\(eventId, "money", what\);\s*if \(money\) return money;\s*\}\s*return refusedIfBusy\(\s*\(\) =>\s*prisma\.\$transaction\(/,
    );
    expect(helper).toMatch(
      /lockEventFirst\(tx, eventId\);[\s\S]*?linesOfTheRename\(tx,[\s\S]*?await refuseIfCompleted\(eventId, "money", what, tx\);\s*if \(completed\) return completed;\s*\}[\s\S]*?await write\(tx\);[\s\S]*?tx\.prize\.updateMany\(/,
    );
    for (const name of ["renameFlight", "renameGroup"]) expect(body("tournament.ts", name), name).toContain("await renameFlightAndPrizes(");
    expect(body("cup.ts", "renameCupTeam")).toContain("await renameFlightAndPrizes(");
  });

  it("every exported action of the money and cup files is classified, once", () => {
    const named = [...ASKS.map((s) => s.name), ...COMPLETION_ASKS.map((s) => s.name), ...Object.keys(OPEN)];
    const classified = new Set([...named, "setSkinsEntrants"]);
    const missing: string[] = [];
    for (const f of CLASSIFIED_FILES) for (const n of exportsOf(f)) if (!classified.has(n)) missing.push(`${f}: ${n}`);
    expect(missing, "an action in a money or cup file with no side: add it to ASKS, COMPLETION_ASKS or OPEN with its reason").toEqual([]);
    expect(named.length, "an action is on two sides").toBe(new Set(named).size);
  });

  it("CONTROL: the classification sees the files' actions (so 'nothing missing' is not 'nothing read')", () => {
    expect(exportsOf("cup.ts").length).toBeGreaterThanOrEqual(13);
    expect(exportsOf("expenses.ts")).toEqual(expect.arrayContaining(["addExpense", "recordSettlement"]));
    expect(exportsOf("money-setup.ts")).toContain("setEventMoneyMode");
  });

  it("an action that asks a lock for money is never one the ledger needs after the result: the offered/ledger split is the only one", () => {
    const asksMoney = new Set(ASKS.filter((s) => s.scope === "money").map((s) => s.name));
    for (const n of Object.keys(OPEN)) expect(asksMoney.has(n), `${n} is on both sides`).toBe(false);
  });
});

describe("the screens hand their controls the lock the actions ask (PR L)", () => {
  it("the cup screen reads the cup and rounds locks into the one banner and hands them to its controls", () => {
    const page = readSource("src", "app", "(app)", "cup", "page.tsx");
    expect(page).toMatch(/screenLocksFor\(session\.eventId, \["cup", "rounds"\]\)/);
    expect(page).toMatch(/<ScopeLockBanner locks=\{locks\.locks\} correction=\{locks\.correction\}/);
    expect(page).toMatch(/<CreateCupTeams locked=\{teamsLocked\} \/>/);
    expect(page).toMatch(/<CupTeams[\s\S]*?locked=\{teamsLocked\}/);
    expect(page).toMatch(/<CupLineup[\s\S]*?locked=\{settingsLocked\}/);
  });

  it("a completed cup's lineup and points are handed the cup lock read completion-only, on both screens that draw them (B56)", () => {
    const page = readSource("src", "app", "(app)", "cup", "page.tsx");
    expect(page).toMatch(/const dayLock = isStaff \? await completionLockFor\(session\.eventId, "cup"\) : null;/);
    expect(page).toMatch(/<CupLineup [^>]*dayLock=\{dayLock\}/);
    expect(page).toMatch(/<CupOtherPoints[\s\S]*?locked=\{dayLock !== null\}\s*lockWhy=\{dayLock\}/);
    const tee = readSource("src", "app", "(app)", "foursomes", "page.tsx");
    expect(tee).toMatch(/const dayLock = await completionLockFor\(session\.eventId, "cup"\);\s*return <CupLineup [^>]*dayLock=\{dayLock\}/);
    // Never the launch-held lock for these: a live cup's lineup is the day's work.
    expect(page).not.toMatch(/dayLock = [^;]*(scopeLockFor|screenLocksFor)/);
  });

  it("every screen that draws a money definition reads the money lock and hands it over", () => {
    const prizes = readSource("src", "app", "(app)", "prizes", "page.tsx");
    expect(prizes).toMatch(/screenLocksFor\(session\.eventId, \["money"\]\)/);
    for (const c of ["PrizesClient", "SkinsPotClient", "ContestsClient", "MoneySetup"]) {
      expect(prizes, `${c} on Prizes & payouts is not handed the lock`).toMatch(new RegExp(`<${c}[\\s\\S]*?locked=\\{moneyLocked\\}`));
    }
    const games = readSource("src", "components", "money", "GroupGames.tsx");
    expect(games).toMatch(/screenLocksFor\(session\.eventId, \["money"\]\)/);
    const drawn = games.match(/<(SkinsPotClient|ContestsClient|SideBetStart)\b/g)?.length ?? 0;
    const handed = games.match(/<(SkinsPotClient|ContestsClient|SideBetStart) locked=\{moneyLocked\}/g)?.length ?? 0;
    expect(drawn, "the screen draws none of its controls").toBeGreaterThan(3);
    expect(handed, "a control on Side games is not handed the lock").toBe(drawn);
    const mine = readSource("src", "app", "(player)", "me", "money", "page.tsx");
    expect(mine).toMatch(/screenLocksFor\(session\.eventId, \["money"\]\)/);
    expect(mine).toMatch(/<SideBetStart\s+locked=\{moneyLock\.locks\.length > 0\}/);
  });

  it("a refusal is said where the press was: role=alert, brought into view (rule 3)", () => {
    for (const f of ["CupTeams", "CupLineup", "CupOtherPoints", "PrizesClient", "ContestsClient", "SkinsPotClient", "SideBetStart", "MoneySetup", "BracketFlights"]) {
      const src = readSource("src", "components", `${f}.tsx`);
      const alerts = src.match(/<p\b[^>]*role="alert"[^>]*>/g) ?? [];
      expect(alerts.length, `${f} says no refusal`).toBeGreaterThan(0);
      // Every <p role="alert"> either carries the ref, or is a short-lived line beside a field (`said`).
      for (const a of alerts) expect(a, `${f}: ${a}`).toMatch(/ref=\{bringIntoView\}/);
    }
  });

  it("the ledger's own controls are not shut by the money lock: entrants, payments and winners ask `pending` alone", () => {
    const contests = readSource("src", "components", "ContestsClient.tsx");
    expect(contests).toMatch(/const offerBusy = pending \|\| locked;/);
    // The winner and confirm controls (`setContestWinners`, `confirmContestEntry`) are not disabled by `offerBusy`.
    for (const line of contests.split("\n").filter((l) => /offerBusy/.test(l))) {
      expect(line, "the ledger's controls must not ask offerBusy").not.toMatch(/Winners|confirm|Entrants|Excluded/);
    }
    const prizes = readSource("src", "components", "PrizesClient.tsx");
    expect(prizes).toMatch(/aria-label=\{`Winner of \$\{p\.category\}`\}/);
    const winner = prizes.slice(prizes.indexOf("const winnerPick"), prizes.indexOf("const remove ="));
    // Shut only by "play is not over" (`awardRefusal`), never by the money lock: a completed tournament still takes an award.
    expect(winner).toMatch(/disabled=\{Boolean\(awardRefusal\) && !p\.winnerId\}/);
    expect(winner).not.toMatch(/\blocked\b/);
    expect(winner).not.toMatch(/offerBusy/);
  });
});

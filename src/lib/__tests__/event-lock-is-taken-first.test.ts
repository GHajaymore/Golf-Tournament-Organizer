import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * B146: EVENT FIRST IS HELD BY THE CODE, NOT ONLY BY A COMMENT.
 *
 * The redraws take Event, then Team, Match and the card tables (`redrawRefusalUnderLock`). An interactive `$transaction`
 * that writes `tx.match` or `tx.team` must therefore take the Event lock FIRST, through `lockEventFirst` or
 * `redrawRefusalUnderLock`, or it can hold a Match row a redraw wants while wanting the Event row the redraw holds
 * (deadlock 40P01). Deleting the call from `regroup.ts` used to leave every test green; now it does not.
 *
 * The guard walks every file under `src/app/actions` and `src/lib/services`, finds each `$transaction(async (tx` body and
 * refuses one whose first `tx.match.<write>` / `tx.team.<write>` comes before any call to the helper.
 */

const WRITE = /\btx\.(match|team)\.(create|createMany|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\b/;
/** `holdEveryTournamentAt` locks each tournament at a course, in order, before it answers: asserted below of the helper itself. */
const LOCKED = /\b(lockEventFirst|redrawRefusalUnderLock|holdEveryTournamentAt)\(/;

/** The body of every interactive transaction in `src`: from `$transaction(async (tx` to its matching close. */
export function transactionBodies(src: string): string[] {
  return callsFrom(src, /\$transaction\(\s*async\s*\(\s*tx\b/g);
}

/**
 * The writes handed to `takeBackAwardsWith` (S3 of the review of #1775): the transaction is that helper's, which locks the
 * Event before it calls them, asserted below of the helper itself. So a write in one has its lock, and needs none of its own.
 */
const writesHandedOver = (src: string): string[] => callsFrom(src, /\btakeBackAwardsWith\(/g);

function callsFrom(src: string, start: RegExp): string[] {
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = start.exec(src))) {
    let i = src.indexOf("(", m.index);
    let depth = 0;
    const from = i;
    for (; i < src.length; i += 1) {
      const c = src[i];
      if (c === "(") depth += 1;
      else if (c === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    out.push(src.slice(from, i));
  }
  return out;
}

/** A transaction body that writes a Match or Team row before (or without) taking the Event lock first. */
export function writesBeforeEventLock(body: string): boolean {
  const w = body.search(WRITE);
  if (w === -1) return false;
  const l = body.search(LOCKED);
  return l === -1 || l > w;
}

/** Transactions that must stay as they are, by file and the Match/Team write they hold, each with its reason. */
const ALLOWED: { file: string; contains: string; reason: string }[] = [];

/** A service handed the transaction, whose every call is inside a body that has already locked the Event (held below). */
const HANDED_THE_LOCK: Record<string, string[]> = {
  "src/lib/services/league-seat.ts": ["seatLatePair"],
  // A round's one save (RD-08) writes its format, holes and venue on one transaction, as each control's own press does on its own.
  "src/lib/services/cup-lineup.ts": ["cupFormatOn", "roundHolesOn"],
  "src/lib/services/round-venue.ts": ["writeRoundVenue"],
  // A drawn match given other sides, by the round's one match and by a knockout's play-off for third.
  "src/lib/services/round-cards.ts": ["redrawMatchSides"],
  // A casual round's match is cut from the course whose card is corrected, with every tournament at the course locked.
  "src/lib/services/card-kept.ts": ["keepACasualRoundsCard"],
};

/**
 * A card's save, handed a transaction that holds the Event row FOR KEY SHARE before anything else. It is the score writers' lock:
 * it waits for every press that took `lockEventFirst`, and makes every such press wait, so the Match row below it is never held
 * while the Event is wanted. Two saves of two matches still pass each other. Held of each caller below.
 */
const HANDED_A_SAVE: Record<string, string> = { "src/lib/services/match-started-from.ts": "ruleOnTheCard" };
const SHARED = /FROM "Event" WHERE (?:id|"id") = [^`]* FOR KEY SHARE/;

/**
 * The calls of `name` in some source that are not inside a transaction body that locked the Event before them, nor inside the write
 * handed to `takeBackAwardsWith`, which holds the lock before it begins.
 */
export function callsWithoutTheLock(src: string, name: string): number {
  const call = new RegExp(`(?<!function )\\b${name}\\(`, "g");
  const all = [...src.matchAll(call)].length;
  const held = transactionBodies(src).reduce((n, body) => {
    const l = body.search(LOCKED);
    return n + [...body.matchAll(call)].filter((m) => l !== -1 && l < m.index!).length;
  }, 0);
  const handed = writesHandedOver(src).reduce((n, body) => n + [...(body.split(/\basync\s*\(\s*tx\b/)[1] ?? "").matchAll(call)].length, 0);
  return all - held - handed;
}

function files(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir), { withFileTypes: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => `${dir}/${e.name}`);
}

describe("an interactive transaction that writes Match or Team rows takes the Event lock first (B146)", () => {
  it("CONTROL: the guard flags a planted transaction that writes a match with no lock, and one that locks too late", () => {
    const bare = "await prisma.$transaction(async (tx) => { await tx.match.deleteMany({ where: {} }); });";
    const late = "await prisma.$transaction(async (tx) => { await tx.team.update({ where: {} }); await lockEventFirst(tx, id); });";
    const good = "await prisma.$transaction(async (tx) => { await lockEventFirst(tx, id); await tx.match.deleteMany({ where: {} }); });";
    const viaRedraw = "await prisma.$transaction(async (tx) => { await redrawRefusalUnderLock(tx, id, s); await tx.match.createMany({ data: [] }); });";
    const noWrite = "await prisma.$transaction(async (tx) => { await tx.match.count({ where: {} }); });";
    expect(transactionBodies(bare).map(writesBeforeEventLock)).toEqual([true]);
    expect(transactionBodies(late).map(writesBeforeEventLock)).toEqual([true]);
    expect(transactionBodies(good).map(writesBeforeEventLock)).toEqual([false]);
    expect(transactionBodies(viaRedraw).map(writesBeforeEventLock)).toEqual([false]);
    expect(transactionBodies(noWrite).map(writesBeforeEventLock)).toEqual([false]);
  });

  it("finds the transactions it is meant to guard (not an empty walk)", () => {
    const all = [...files("src/app/actions"), ...files("src/lib/services")];
    const guarded = all.flatMap((f) => transactionBodies(readSource(f)).filter((b) => WRITE.test(b)));
    expect(guarded.length).toBeGreaterThanOrEqual(8);
    expect(readSource("src/lib/services/regroup.ts")).toMatch(LOCKED);
  });

  it("every one in src/app/actions and src/lib/services locks Event before its first Match or Team write", () => {
    const offenders: string[] = [];
    for (const f of [...files("src/app/actions"), ...files("src/lib/services")]) {
      for (const body of transactionBodies(readSource(f))) {
        if (!writesBeforeEventLock(body)) continue;
        if (ALLOWED.some((a) => a.file === f && body.includes(a.contains))) continue;
        offenders.push(`${f}: ${body.slice(0, 80).replace(/\s+/g, " ")}`);
      }
    }
    expect(offenders, "call lockEventFirst(tx, eventId) before the first write").toEqual([]);
  });

  it("no Match or Team write is made on a handle other than `prisma` outside a guarded transaction (a helper handed `tx`)", () => {
    // What the body walk cannot see: a write made inside a helper that is handed the transaction (`db.match.update`, or a
    // handle not called `tx`). Such a write would sit outside every body above, so it is found here by its handle instead.
    const found: string[] = [];
    for (const f of [...files("src/app/actions"), ...files("src/lib/services")]) {
      let src = readSource(f);
      for (const body of [...transactionBodies(src), ...writesHandedOver(src)]) src = src.replace(body, "");
      for (const m of src.matchAll(/\b(\w+)\.(match|team)\.(create|createMany|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\b/g)) {
        if (m[1] !== "prisma" && !HANDED_THE_LOCK[f] && !HANDED_A_SAVE[f]) found.push(`${f}: ${m[0]}`);
      }
    }
    expect(found, "name the helper in the lock order, or call it only inside a body that locks first").toEqual([]);
    for (const [home, name] of Object.entries(HANDED_THE_LOCK).flatMap(([file, names]) => names.map((n) => [file, n] as const))) {
      expect(callsWithoutTheLock(readSource(home), name), `${name} is called in its own file before the Event is locked`).toBe(0);
      const callers = [...files("src/app/actions"), ...files("src/lib/services")].filter((f) => f !== home && new RegExp(`\\b${name}\\(`).test(readSource(f)));
      expect(callers.length, `${name} is called by nobody: take it off the list`).toBeGreaterThan(0);
      expect(callers.filter((f) => callsWithoutTheLock(readSource(f), name) > 0), `${name} is called before the Event is locked`).toEqual([]);
    }
    expect(callsWithoutTheLock("await prisma.$transaction(async (tx) => { await seat(tx); await lockEventFirst(tx, id); }); await seat(db);", "seat"), "CONTROL").toBe(2);
    expect(callsWithoutTheLock("await prisma.$transaction(async (tx) => { await lockEventFirst(tx, id); await seat(tx); });", "seat"), "CONTROL").toBe(0);
    expect(callsWithoutTheLock("await takeBackAwardsWith(e, C, async (tx) => { await seat(tx); }); await seat(db);", "seat"), "CONTROL: only what is handed over").toBe(1);
    expect(callsWithoutTheLock("await takeBackAwardsWith(e, await seat(db), async (tx) => {});", "seat"), "CONTROL: an argument is worked before the lock").toBe(1);
    // The helper that runs them takes the lock before anything else in its transaction, and then the write.
    const [own] = transactionBodies(readSource("src/lib/services/confirm-again.ts")).filter((b) => /await write\(tx\)/.test(b));
    expect(own.search(LOCKED)).toBeGreaterThan(-1);
    expect(own.search(LOCKED), "the Event is locked before the awards are read and before the write").toBeLessThan(Math.min(own.indexOf("takeBackAwards("), own.indexOf("await write(tx)")));
    expect(writesHandedOver('await takeBackAwardsWith(e, C, async (tx) => { await tx.match.update({}); }); await tx.team.update({});'), "CONTROL: only what is inside the call").toEqual(["(e, C, async (tx) => { await tx.match.update({}); }"]);
    const planted = "async function h(db: X) { await db.match.deleteMany({}); } await prisma.match.count();";
    expect([...planted.matchAll(/\b(\w+)\.(match|team)\.(deleteMany)\b/g)].filter((m) => m[1] !== "prisma")).toHaveLength(1);
  });

  it("\"Keep those results\" keeps the tees only with the Event locked (19 Dec 2026)", () => {
    // Not on the list above: `roundsKeepTheOnlyCourse` asks it in its own file, on the transaction it is handed. Here, the press that
    // begins its own: tees chosen between the keeping and the cut were written over.
    const card = readSource("src/lib/services/corrected-card.ts");
    expect(card).toContain("keepTheSetInUse(");
    expect(callsWithoutTheLock(card, "keepTheSetInUse")).toBe(0);
    // And the set chosen where the tournament keeps no set ("Keeps no set", 23 Dec): it writes rounds and matches, with the Event locked.
    const courses = readSource("src/app/actions/courses.ts");
    expect(courses).toContain("putTheSetOnItsRounds(");
    expect(callsWithoutTheLock(courses, "putTheSetOnItsRounds")).toBe(0);
  });

  it("holding every tournament at a course locks each Event before it answers (20 Dec 2026)", () => {
    const held = readSource("src/lib/services/tournaments-at-a-course.ts").split("export async function holdEveryTournamentAt(")[1].split(/\n\}\r?\n/)[0];
    const lock = held.search(/\bawait lockEventFirst\(tx, /);
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(held.search(/\breturn\b/));
    expect(transactionBodies("await prisma.$transaction(async (tx) => { await holdEveryTournamentAt(tx, c); await tx.match.deleteMany({}); });").map(writesBeforeEventLock), "CONTROL").toEqual([false]);
    expect(transactionBodies("await prisma.$transaction(async (tx) => { await tx.match.deleteMany({}); await holdEveryTournamentAt(tx, c); });").map(writesBeforeEventLock), "CONTROL: too late").toEqual([true]);
  });

  it("a side's card on a match has the Event in share, then holds its Match, and only then asks for a row (23 Dec 2026)", () => {
    // The other way round, a side's first card holds the match and waits for the event (its foreign key), and Draw again holds the event
    // and waits for the match: the database ends one of the two. The event is `whileSidesStand`'s, held of it in the test below.
    // The match is held for this save ALONE. Two cards of one match that shared it would each wait for the other to write what it keeps.
    const card = readSource("src/lib/services/match-side-card.ts");
    const saves = callsFrom(card, /\bwhileSidesStand\(/g);
    expect(saves, "one transaction, the one writer of the card's row").toHaveLength(1);
    expect(transactionBodies(card), "and none of its own beside it").toEqual([]);
    const holds = (body: string): string[] => [...body.matchAll(/FROM "(\w+)" WHERE id = \$\{\w+\} (FOR [A-Z ]+)`/g)].map((m) => `${m[1]} ${m[2]}`);
    const heldFirst = (body: string): boolean => {
      const asked = body.search(/\btx\.\w+\.\w+\(|\bruleOnTheCard\(/);
      const held = body.lastIndexOf("FOR UPDATE`");
      return held > -1 && held < asked;
    };
    expect(holds(saves[0]), "the event is held by then (docs/claude/lock-scopes.md)").toEqual(["Match FOR UPDATE"]);
    expect(heldFirst(saves[0]), "held before the match or the card is read").toBe(true);
    const match = 'await tx.$executeRaw`SELECT id FROM "Match" WHERE id = ${matchId} FOR UPDATE`;';
    const read = "const row = await tx.match.findFirst({ where });";
    expect(heldFirst(match + read), "CONTROL").toBe(true);
    expect(heldFirst(read + match), "CONTROL: the match read before it is held").toBe(false);
    expect(heldFirst(read), "CONTROL: never held").toBe(false);
    expect(holds(match.replace("FOR UPDATE", "FOR SHARE")), "CONTROL: held in share").toEqual(["Match FOR SHARE"]);
  });

  it("a card's save takes the Event row for its own kind before it asks the match, whichever door it came by", () => {
    for (const [home, name] of Object.entries(HANDED_A_SAVE)) {
      const src = readSource(home);
      const from = src.indexOf(`export async function ${name}(`);
      const next = src.indexOf("\nexport ", from + 1);
      expect(from, name).toBeGreaterThan(-1);
      expect((src.slice(0, from) + src.slice(next)).match(/\btx\.(match|team)\.(create|update|upsert|delete)/g), `only ${name} writes a match there`).toBeNull();
      const callers = [...files("src/app/actions"), ...files("src/lib/services")].filter((f) => f !== home && readSource(f).includes(`${name}(`));
      expect(callers, "a new caller says here how it holds the Event").toEqual(["src/lib/services/match-side-card.ts", "src/lib/services/team-card-write.ts"]);
    }
    // A player's card for a match: the whole save is inside `whileSidesStand`.
    const one = readSource("src/lib/services/match-side-card.ts");
    expect(one.match(/\bruleOnTheCard\(/g)).toHaveLength(1);
    expect(callsFrom(one, /\bwhileSidesStand\(/g).filter((b) => b.includes("ruleOnTheCard(")), "asked inside the save").toHaveLength(1);
    // A side's card: asked through `rule`, inside `scoreWrite`, which is told there is a match.
    const side = readSource("src/lib/services/team-card-write.ts");
    expect(side.match(/\bruleOnTheCard\(/g)).toHaveLength(1);
    expect(side).toContain("overAMatch: over !== null");
    const asked = callsFrom(side, /\bscoreWrite\(/g).filter((b) => b.includes("await rule(db,"));
    expect(asked, "both of its saves").toHaveLength(2);
    expect(side.match(/\bawait rule\(/g), "and nowhere else").toHaveLength(2);
    // The two transactions a card is saved in: the Event first, in each.
    const wrap = readSource("src/lib/services/side-in-round.ts");
    expect(wrap).toContain("scored.overAMatch ? await whileSidesStand(eventId, save)");
    const [best] = transactionBodies(wrap).filter((b) => b.includes("await write(tx)"));
    expect(best.indexOf("await oneSaveASide(tx,"), "Best Ball").toBeGreaterThan(-1);
    expect(best.indexOf("await oneSaveASide(tx,")).toBeLessThan(best.indexOf("await scored.before(tx)"));
    const locks = wrap.slice(wrap.indexOf("async function oneSaveASide("));
    expect(locks.search(SHARED)).toBeGreaterThan(-1);
    expect(locks.search(SHARED)).toBeLessThan(locks.indexOf('FROM "Team"'));
    const [stand] = transactionBodies(readSource("src/lib/services/round-cards.ts")).filter((b) => b.includes("return work(tx)"));
    expect(stand.search(SHARED)).toBeGreaterThan(-1);
    expect(stand.search(SHARED)).toBeLessThan(stand.indexOf("return work(tx)"));
  });

  it("every caller of the three regroup writers, and the tee sheet's substitute, tells a busy lock in words (B145)", () => {
    const callers = [...files("src/app/actions")];
    const calls: string[] = [];
    for (const f of callers) {
      const src = readSource(f);
      for (const m of src.matchAll(/(?<!function )\b(repairPlayerPairings|regenerateGroupsAndSchedule|generateCutRound)\(/g)) {
        // An import line holds the name without a call; a call is wrapped as `refusedIfBusy(() => name(`.
        const before = src.slice(Math.max(0, m.index! - 40), m.index!);
        if (!/refusedIfBusy\(\(\) => $/.test(before)) calls.push(`${f}: ${m[1]}`);
      }
    }
    expect(calls, "wrap the call in refusedIfBusy(() => …)").toEqual([]);
    expect(readSource("src/app/actions/tournament.ts").match(/refusedIfBusy\(\(\) =>/g)?.length).toBeGreaterThanOrEqual(5);
    expect(readSource("src/app/actions/courses.ts")).toMatch(/refusedIfBusy\(\(\) => prisma\.\$transaction/);
    expect(readSource("src/app/actions/tee-sheet.ts")).toMatch(/redrawBusy\(e\)/);
  });

  it("an index changed from a tournament takes the Event before the player, and tells a busy one in words (24 Dec 2026)", () => {
    // It writes no Match or Team row, so the walk above does not ask it. Its history line waits for the Event row all the same: behind a
    // draw it held the player and wanted the tournament, and one of the two was thrown out. Real rows: `the-index-door-answers-in-words`.
    const door = readSource("src/app/actions/player-index.ts");
    const [body] = transactionBodies(door).filter((b) => /tx\.player\.updateMany\(/.test(b));
    expect(body, "CONTROL: the index door's transaction is not where it was").toBeDefined();
    expect(body.search(LOCKED), "the player is written before the Event is held").toBeGreaterThan(-1);
    expect(body.search(LOCKED)).toBeLessThan(body.search(/\btx\./));
    expect(door).toMatch(/refusedIfBusy\(\(\) => prisma\.\$transaction/);
    expect(door).toMatch(/\}\), EVENT_BUSY_REFUSAL\);/);
  });

  it("the Event lock has one spelling: lockEventFirst, and the redraw helper that calls it", () => {
    const inline = [...files("src/app/actions"), ...files("src/lib/services")].filter(
      (f) => f !== "src/lib/services/round-cards.ts" && /FROM "Event" WHERE id = .* FOR UPDATE/.test(readSource(f)),
    );
    // `lockEventForPrizes` (tournament.ts) locks Event for the prize writers; it writes no Match or Team row.
    expect(inline).toEqual(["src/app/actions/tournament.ts"]);
  });
});

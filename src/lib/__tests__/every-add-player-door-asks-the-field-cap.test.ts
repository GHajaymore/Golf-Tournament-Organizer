import { describe, it, expect } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * EVERY DOOR THAT PUTS A PLAYER INTO A FIELD ASKS THE ONE CAP RULE (B178, Ajay, 2 Dec 2026).
 *
 * A club on Par ("up to 10 players") could ADD an eleventh by hand, by file or from the roster: the
 * row was written, then waitlisted by the cap, so the person was on the Entries list and on no card,
 * tee sheet or scoreboard. Two parts of the app disagreed about one limit.
 *
 * The rule is `fieldAddRefusal` / `fieldCapRefusalUnderLock` in `services/limits.ts`. This sweep finds every
 * function in the app that creates a `Player` row and refuses one that neither asks it nor appears in
 * EXEMPT below WITH A REASON. A new door has to choose, in review, in writing.
 *
 * It reads source through `readSource` (comments stripped), so a comment naming the rule cannot satisfy it.
 */

const ROOT = join(__dirname, "..", "..");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "__tests__" || name === "node_modules") continue;
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

/** Top-level functions of a source file: [name, body]. */
function functionsOf(src: string): Array<[string, string]> {
  const heads = [...src.matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)/gm)];
  return heads.map((m, i) => [m[1], src.slice(m.index!, i + 1 < heads.length ? heads[i + 1].index! : src.length)]);
}

const CREATES = /\.player\.(create|createMany|createManyAndReturn|upsert)\(/;
const ASKS = /\b(fieldAddRefusal|fieldAddRefusalUnderLock|fieldCapRefusal|fieldCapRefusalUnderLock)\(/;

/** file::function, and why it may add a player without asking the PLAN's cap. */
const EXEMPT: Record<string, string> = {
  "app/actions/enter.ts::enterThisTournament":
    "A member's own Enter button is a place in a queue, not an organizer's add: over the field's limit it waits and is told so on the spot (`decideIntake`), and the queue drains when the plan or the limit grows.",
  "app/actions/register.ts::placeEntry":
    "The public form: the same queue as the Enter button, said to the person on the page they are looking at.",
  "lib/services/guest-entry.ts::createWaitingGuest":
    "A guest's own entry through the link is a REQUEST (status pending), not a place: it takes none until the organizer approves it, and approval waits when the field is full (`placementOnApproval`).",
  "app/actions/match-setup.ts::createMatch":
    "A casual round is not a tournament and holds at most eight (`QUICK_ROUND_MAX_PLAYERS`); the plan's field cap is about tournaments (`limits.ts`, activeEventCount).",
  "app/actions/tee-sheet.ts::replaceInTeeSheet":
    "A stand-in takes the absentee's place in the group and every ROUND keeps the size it had. Where nothing is asked each week the absentee is withdrawn in the same press; in a weekly league the absentee stays confirmed and sits that week out, so the event's confirmed count DOES grow by one (the guest is a new confirmed row): that is finding F2 (does a stand-in take a plan place), not an exemption of the rule.",
  "lib/services/demo-club.ts::enterField":
    "The demo club is on no plan and is refused nothing (`enforcementActive`).",
};

interface Found {
  key: string;
  asks: boolean;
}

function creators(): Found[] {
  const found: Found[] = [];
  for (const file of files(ROOT)) {
    const rel = file.slice(ROOT.length + 1).split("\\").join("/");
    const src = readSource(`src/${rel}`);
    if (!CREATES.test(src)) continue;
    for (const [name, body] of functionsOf(src)) {
      if (CREATES.test(body)) found.push({ key: `${rel}::${name}`, asks: ASKS.test(body) });
    }
  }
  return found;
}

describe("every function that creates a Player row asks the one field-cap rule, or says why not", () => {
  const found = creators();

  it("CONTROL: the sweep sees the doors it exists for", () => {
    const keys = found.map((f) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "app/actions/tournament.ts::addSignup",
        "app/actions/tournament.ts::importCsvSignups",
        "app/actions/tournament.ts::applyManualCount",
        "app/actions/roster.ts::addMembersToEvent",
      ]),
    );
    expect(found.length).toBeGreaterThanOrEqual(10);
  });

  it("the staff doors ask it", () => {
    for (const key of [
      "app/actions/tournament.ts::addSignup",
      "app/actions/tournament.ts::importCsvSignups",
      "app/actions/tournament.ts::applyManualCount",
      "app/actions/roster.ts::addMembersToEvent",
    ]) {
      expect(found.find((f) => f.key === key)?.asks, `${key} does not ask fieldAddRefusal / fieldCapRefusal`).toBe(true);
    }
  });

  it("no other creator goes unasked and unexplained", () => {
    const loose = found.filter((f) => !f.asks && !(f.key in EXEMPT)).map((f) => f.key);
    expect(
      loose,
      `These create a Player and do not ask the plan's field cap (services/limits.ts fieldAddRefusal). Ask it before the write, or add the function to EXEMPT with the reason: ${loose.join(", ")}`,
    ).toEqual([]);
  });

  it("every exemption is still a creator (a stale one hides the next door)", () => {
    const keys = new Set(found.map((f) => f.key));
    for (const key of Object.keys(EXEMPT)) expect(keys.has(key), `${key} no longer creates a Player: remove it`).toBe(true);
  });

  it("an exemption does not also ask (then it is not an exemption)", () => {
    for (const f of found) if (f.key in EXEMPT) expect(f.asks, `${f.key} asks the rule; drop it from EXEMPT`).toBe(false);
  });
});

describe("the cap is applied in one place after a player is accepted", () => {
  it("nothing slices a field to the plan's cap", () => {
    // The board, the cards, the tee sheet and the scoreboard read the confirmed field whole.
    const offenders: string[] = [];
    for (const file of files(ROOT)) {
      const rel = file.slice(ROOT.length + 1).split("\\").join("/");
      if (rel.startsWith("lib/services/limits.ts") || rel.startsWith("lib/plans.ts")) continue;
      const src = readSource(`src/${rel}`);
      if (/\.slice\(\s*0\s*,\s*(?:\w+\.)*(?:fieldCap|planLimit|playersPerEvent|tierCap)\b/.test(src)) offenders.push(rel);
      if (/\btake:\s*(?:\w+\.)*(?:fieldCap|planLimit|playersPerEvent|tierCap)\b/.test(src)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});

describe("a door that adds more than one player asks the cap UNDER the intake lock (B178-b)", () => {
  const BULK = [
    "app/actions/tournament.ts::importCsvSignups",
    "app/actions/tournament.ts::applyManualCount",
    "app/actions/roster.ts::addMembersToEvent",
    "app/actions/tournament.ts::addSignup",
  ];
  const found = creators();
  const bodyOf = (key: string) => {
    const [rel, name] = key.split("::");
    return functionsOf(readSource(`src/${rel}`)).find(([n]) => n === name)?.[1] ?? "";
  };

  it("CONTROL: the sweep sees the bulk doors' bodies", () => {
    for (const key of BULK) expect(bodyOf(key).length, key).toBeGreaterThan(200);
  });

  it("each takes the lock, and asks the under-lock form of the rule on the lock's own transaction", () => {
    for (const key of BULK) {
      const body = bodyOf(key);
      expect(body, `${key} does not hold withEventIntakeLock`).toMatch(/withEventIntakeLock\(/);
      expect(body, `${key} asks the cap outside the lock only`).toMatch(/\b(fieldAddRefusalUnderLock|fieldCapRefusalUnderLock)\([^)]*\btx\)/);
    }
  });

  it("no Player row of these is written on the shared client", () => {
    for (const key of BULK) {
      expect(bodyOf(key), `${key} writes a player on the shared client`).not.toMatch(/\bprisma\.player\.(create|createMany|upsert)\(/);
    }
  });

  it("the three bulk doors write their rows in ONE statement, never a create per row (QA R1)", () => {
    // The lock is a 5 s transaction (no options): a create per member of a Select-all pick of hundreds rolled it back.
    for (const key of BULK.filter((k) => !k.endsWith("::addSignup"))) {
      const body = bodyOf(key);
      expect(body, `${key} creates a player row by row`).not.toMatch(/\.player\.create\(/);
      expect(body, `${key} does not write with createMany`).toMatch(/\.player\.createMany\(/);
    }
  });

  it("the import asks WHO IS IN again under the lock, on tx (QA R2)", () => {
    const body = bodyOf("app/actions/tournament.ts::importCsvSignups");
    const lockAt = body.indexOf("withEventIntakeLock(");
    expect(lockAt).toBeGreaterThan(0);
    expect(body.slice(lockAt), "the import does not re-read the field on tx").toMatch(/tx\.player\.findMany\(/);
  });

  it("the manual count PADS before it PROMOTES: insert first, then the Player-row updates (QA R3)", () => {
    const body = bodyOf("app/actions/tournament.ts::applyManualCount");
    const pad = body.indexOf("createMany({ data: pad })");
    const promote = body.indexOf('data: { status: "confirmed", promotedAt');
    expect(pad, "pad not found").toBeGreaterThan(0);
    expect(promote, "promotion not found").toBeGreaterThan(0);
    expect(pad, "promotes the waiting rows before padding (lock order against a regroup)").toBeLessThan(promote);
  });

  it("the under-lock rule is typed to the lock's transaction, not the shared client", () => {
    const limits = readSource("src/lib/services/limits.ts");
    expect(limits).toMatch(/fieldAddRefusalUnderLock\([\s\S]*?tx: IntakeTx/);
    expect(found.length).toBeGreaterThan(0);
  });
});

describe("every read the cap ask makes goes through the client it is given (B178-b, F6)", () => {
  // Inside the intake lock a read on the SHARED client waits on a pool connection the lock's own transaction may
  // hold, and times out (P2028/P2024) under load. The functions the ask is built from read on `db`, never `prisma.`.
  const limits = readSource("src/lib/services/limits.ts");
  const body = (name: string) => functionsOf(limits).find(([n]) => n === name)?.[1] ?? "";
  for (const name of ["enforcementActiveOn", "fieldCapForOn", "fieldCapRefusalOn", "fieldCapRefusalUnderLock", "fieldAddRefusalOn", "fieldAddRefusalUnderLock"]) {
    it(`${name} reads only through its db argument`, () => {
      const b = body(name);
      expect(b.length, `${name} not found`).toBeGreaterThan(50);
      expect(b, `${name} reads on the shared client`).not.toMatch(/\bprisma\b/);
      expect(b, `${name} reads the overrides on the shared cache`).not.toMatch(/storedLimitOverrides/);
    });
  }
});

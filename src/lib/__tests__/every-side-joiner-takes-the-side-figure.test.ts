import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readSource } from "./source";

/**
 * EVERY DOOR THAT PUTS A PLAYER ON A SIDE ASKS THE ONE RULE FOR THE SIDE'S FIGURE.
 *
 * Golf Pro ruling golfpro-f1515-1 (`docs/claude/handicaps-and-tees.md`): in a Best Ball round already frozen, a player
 * moved, substituted or added onto a side is written the RECEIVING side's figure, by `joinerTakesSideFigure`. Until
 * 10 Dec 2026 only `addTeamMember` asked it; the tee sheet's Replace swapped the side's member and did not, so a
 * substitute on a side of four played the format's 85% he froze at on no side instead of the side's 75%
 * (`substitute-takes-side-figure.audit.test.ts`, on real rows). The league's pair and the cup's pair did not either.
 *
 * THE UNIT IS THE WRITER, NOT THE FILE (QA, 10 Dec 2026). A first version checked that each FILE mentioned the rule,
 * and `teams.ts` passed because `addTeamMember` asks it, while `autoDrawTeams` in the same file writes members
 * without. So every top-level function that creates, swaps or upserts a `TeamMember` is found, in every folder under
 * `src/app/actions` and `src/lib/services`, and each either asks `joinerTakesSideFigure` ITSELF, or is placed below
 * with its reason. A new writer fails the first test until it is placed.
 */

const ROOTS = ["src/app/actions", "src/lib/services"];

/**
 * A TeamMember written: a create, a swap, an upsert, or members created with their side (a side's members carry a
 * `playerId`; a club's staff, `OrgMember`, carry a `userId` and are not a side).
 */
const WRITES_A_MEMBER = /\bteamMember\.(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\(|\bmembers:\s*\{\s*create:[^}]*\bplayerId\b/;

const ASKS = /\bjoinerTakesSideFigure\(/;

/** Writers that cannot meet a frozen round, and why. Keyed `path#function`. Anything else must ask the rule. */
const NOTHING_FROZEN: Record<string, string> = {
  "src/app/actions/match-setup.ts#createMatch": "writes the sides of a tournament it is creating in the same press: nothing is played, so nothing is frozen",
};

/**
 * KNOWN GAPS: writers that SHOULD ask the rule and do not yet. Keyed `path#function`; the value is the reason.
 * Each entry is a debt with a date, and the fix REMOVES its entry: the last test below goes red when a listed
 * writer starts asking, so the list cannot go stale.
 */
const KNOWN_GAPS: Record<string, string> = {
  "src/app/actions/teams.ts#autoDrawTeams":
    "placed by QA 10 Dec, fix by 18 Dec: fills sides (and the sides of every empty round) with no call to the rule; on a Best Ball round holding frozen rows but no sides, it writes members at the figure they froze at on no side",
};

type Writer = { path: string; fn: string; asks: boolean };

/**
 * The top-level functions of a source file with the text of each. A top-level declaration starts in column 0
 * (`function`, `async function`, `export …`, `const x = …`); everything up to the next one is its body. Text before
 * the first declaration belongs to `<module>`.
 */
export function topLevelFunctions(source: string): { fn: string; text: string }[] {
  const start = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/gm;
  const found: { fn: string; at: number }[] = [{ fn: "<module>", at: 0 }];
  for (const m of source.matchAll(start)) found.push({ fn: m[1] ?? m[2], at: m.index ?? 0 });
  return found.map((f, i) => ({ fn: f.fn, text: source.slice(f.at, found[i + 1]?.at ?? source.length) }));
}

/** Every writer of a TeamMember in a source file, and whether it asks the one rule itself. */
export function writersIn(path: string, source: string): Writer[] {
  return topLevelFunctions(source)
    .filter((f) => WRITES_A_MEMBER.test(f.text))
    .map((f) => ({ path, fn: f.fn, asks: ASKS.test(f.text) }));
}

function filesUnder(root: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(process.cwd(), root), { withFileTypes: true })) {
    const path = `${root}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name !== "__tests__") out.push(...filesUnder(path));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

function writers(): Writer[] {
  return ROOTS.flatMap(filesUnder)
    .flatMap((path) => writersIn(path, readSource(path)))
    .sort((a, b) => `${a.path}#${a.fn}`.localeCompare(`${b.path}#${b.fn}`));
}

const key = (w: Writer) => `${w.path}#${w.fn}`;

describe("every door that puts a player on a side asks joinerTakesSideFigure", () => {
  it("the writers of a TeamMember are the ones placed here (a new one is placed before it ships)", () => {
    expect(writers().map(key)).toEqual(
      [
        "src/app/actions/cup.ts#addCupMatch",
        "src/app/actions/league.ts#nominatePair",
        "src/app/actions/match-setup.ts#createMatch",
        "src/app/actions/teams.ts#addTeamMember",
        "src/app/actions/teams.ts#autoDrawTeams",
        "src/app/actions/tee-sheet.ts#replaceInTeeSheet",
      ].sort((a, b) => a.localeCompare(b)),
    );
  });

  it("each writer asks the one rule itself, or is a door no frozen round can meet, or is a known gap with its date", () => {
    const silent = writers().filter((w) => !w.asks && !NOTHING_FROZEN[key(w)] && !KNOWN_GAPS[key(w)]);
    expect(silent.map(key)).toEqual([]);
  });

  it("the placed entries are all real writers (a renamed function does not leave a stale excuse behind)", () => {
    const real = new Set(writers().map(key));
    expect([...Object.keys(NOTHING_FROZEN), ...Object.keys(KNOWN_GAPS)].filter((k) => !real.has(k))).toEqual([]);
  });

  it("a known gap is still a gap: the fix that makes the writer ask the rule must remove its entry here", () => {
    const fixed = writers().filter((w) => w.asks && KNOWN_GAPS[key(w)]);
    expect(fixed.map(key)).toEqual([]);
  });

  it("control: the pattern sees each shape of write, and not a read", () => {
    expect(WRITES_A_MEMBER.test("await tx.teamMember.updateMany({ where: {}, data: {} })")).toBe(true);
    expect(WRITES_A_MEMBER.test("await prisma.teamMember.create({ data })")).toBe(true);
    expect(WRITES_A_MEMBER.test("members: { create: ids.map((playerId) => ({ playerId })) }")).toBe(true);
    expect(WRITES_A_MEMBER.test("await prisma.teamMember.findMany({ where: {} })")).toBe(false);
    expect(WRITES_A_MEMBER.test("members: { orderBy: { position: \"asc\" } }")).toBe(false);
    expect(WRITES_A_MEMBER.test("members: { create: { userId: owner.id, role: \"owner\" } }")).toBe(false);
  });

  it("control: a file whose OTHER function asks the rule does not excuse a function that writes without it", () => {
    const fake = [
      "export async function joins(teamId: string, playerId: string) {",
      "  await prisma.teamMember.create({ data: { teamId, playerId } });",
      "  await joinerTakesSideFigure(eventId, teamId, playerId);",
      "}",
      "",
      "export async function fills(teamId: string, ids: string[]) {",
      "  await prisma.$transaction(async (tx) => {",
      "    await tx.teamMember.createMany({ data: ids.map((playerId) => ({ teamId, playerId })) });",
      "  });",
      "}",
      "",
      "const reads = async () => prisma.teamMember.findMany({});",
    ].join("\n");
    expect(writersIn("src/app/actions/fake.ts", fake)).toEqual([
      { path: "src/app/actions/fake.ts", fn: "joins", asks: true },
      { path: "src/app/actions/fake.ts", fn: "fills", asks: false },
    ]);
  });

  it("control: the walk goes down into subfolders (no root has one today, so it is shown on src/lib) and skips tests", () => {
    const files = filesUnder("src/lib");
    expect(files).toContain("src/lib/domain/club-clock.ts");
    expect(files).toContain("src/lib/services/round-handicap.ts");
    expect(files.some((p) => p.includes("/__tests__/") || /\.test\.ts$/.test(p))).toBe(false);
  });
});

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
 * So the files that write a `TeamMember` are pinned by name, and each either asks `joinerTakesSideFigure` or says
 * here why no round it writes into can have frozen. A new writer fails the first test until it is placed.
 */

const ROOTS = ["src/app/actions", "src/lib/services"];

/**
 * A TeamMember written: a create, a swap, an upsert, or members created with their side (a side's members carry a
 * `playerId`; a club's staff, `OrgMember`, carry a `userId` and are not a side).
 */
const WRITES_A_MEMBER = /\bteamMember\.(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\(|\bmembers:\s*\{\s*create:[^}]*\bplayerId\b/;

/** Writers that cannot meet a frozen round, and why. Anything else must ask the rule. */
const NOTHING_FROZEN: Record<string, string> = {
  "src/app/actions/match-setup.ts": "writes the sides of a tournament it is creating in the same press: nothing is played, so nothing is frozen",
};

const ASKS = /\bjoinerTakesSideFigure\(/;

function writers(): string[] {
  const found: string[] = [];
  for (const root of ROOTS) {
    for (const name of readdirSync(join(process.cwd(), root))) {
      if (!name.endsWith(".ts")) continue;
      const path = `${root}/${name}`;
      if (WRITES_A_MEMBER.test(readSource(path))) found.push(path);
    }
  }
  return found.sort();
}

describe("every door that puts a player on a side asks joinerTakesSideFigure", () => {
  it("the writers of a TeamMember are the ones placed here (a new one is placed before it ships)", () => {
    expect(writers()).toEqual(
      ["src/app/actions/cup.ts", "src/app/actions/league.ts", "src/app/actions/match-setup.ts", "src/app/actions/teams.ts", "src/app/actions/tee-sheet.ts"].sort(),
    );
  });

  it("each writer asks the one rule, or is a door no frozen round can meet", () => {
    const silent = writers().filter((path) => !NOTHING_FROZEN[path] && !ASKS.test(readSource(path)));
    expect(silent).toEqual([]);
  });

  it("control: the pattern sees each shape of write, and not a read", () => {
    expect(WRITES_A_MEMBER.test("await tx.teamMember.updateMany({ where: {}, data: {} })")).toBe(true);
    expect(WRITES_A_MEMBER.test("await prisma.teamMember.create({ data })")).toBe(true);
    expect(WRITES_A_MEMBER.test("members: { create: ids.map((playerId) => ({ playerId })) }")).toBe(true);
    expect(WRITES_A_MEMBER.test("await prisma.teamMember.findMany({ where: {} })")).toBe(false);
    expect(WRITES_A_MEMBER.test("members: { orderBy: { position: \"asc\" } }")).toBe(false);
    expect(WRITES_A_MEMBER.test("members: { create: { userId: owner.id, role: \"owner\" } }")).toBe(false);
  });
});

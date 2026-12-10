import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SUBSTITUTE ON A BEST BALL SIDE PLAYS THE SIDE'S FIGURE, LIKE ANY MEMBER OF IT — ON REAL ROWS.
 *
 * Appendix C prices a SHAPE: a side of four counting its best ball at stroke play plays 75% of each
 * Course Handicap. The figure belongs to the side, not to the man, so whoever stands on the side plays it:
 * a partner drawn there, a player the committee adds there, or a substitute put there on the morning by
 * the tee sheet's Replace. The Golf Pro's ruling (golfpro-f1515-1, `docs/claude/handicaps-and-tees.md`):
 * "a player moved or substituted onto a side is written the RECEIVING side's figure".
 *
 * THE ROUND. Unrated (no tees), so each index IS the Course Handicap before rounding, and every figure is
 * worked by hand: allowance taken of the exact figure, rounded once to the nearest whole stroke.
 *
 *                     index    75% (side of four, best 1)    85% (no side: the format's own figure)
 *     B1              12.4      9.30   ->  9
 *     B2              18.7     14.025  -> 14
 *     B3               5.2      3.90   ->  4
 *     Sub (member)    14.6     10.95   -> 11                  12.41 -> 12
 *     Joiner (member) 14.6     10.95   -> 11                  12.41 -> 12
 *
 * Side A's group has a card in, so the round is FROZEN (every confirmed player, the sub and the joiner
 * included: neither was on a side then, so each froze at the format's 85). Side B's group has not started.
 *
 *   the side door   the committee adds the Joiner to side C (a four, one taken off) through `addTeamMember`,
 *                   before launch while the Teams screen is open  -> 75, playing 11
 *   the tee sheet   an Assistant replaces B4 with the Sub through `replaceInTeeSheet`, the tournament live
 *                                                                  -> must be 75, playing 11, the same
 *
 * NEEDS A060/A061 (`RoundHandicap.frozenAllowance`) applied.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/substitute-takes-side-figure.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { replaceInTeeSheet } from "@/app/actions/tee-sheet";
import { addTeamMember } from "@/app/actions/teams";
import { freezeRoundHandicaps, roundHandicapsFor } from "@/lib/services/round-handicap";
import { teamsForStage } from "@/lib/services/teams";
import { clubToday } from "@/lib/domain/club-clock";

const prisma = new PrismaClient();
const TAG = "zz-audit-sub-side-figure";
const ZONE = "UTC";
const SAVED = "2026-12-10T08:00:00.000Z";
const at = (who: string) => `${TAG}.${who}@example.invalid`;

let orgId = "";
let eventId = "";
let stageId = "";
let assistantId = "";
let playerUserId = "";
const p: Record<string, string> = {};
const side: Record<string, string> = {};

const INDEX: Record<string, number> = {
  a1: 10.0, a2: 11.0, a3: 12.0, a4: 13.0,
  b1: 12.4, b2: 18.7, b3: 5.2, b4: 22.0,
  c1: 12.4, c2: 18.7, c3: 5.2, c4: 22.0,
  sub: 14.6, joiner: 14.6,
};

const tomorrow = () => {
  const [y, m, d] = clubToday(ZONE).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10);
};

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function as(userId: string) {
  jar.clear();
  await createSession(userId);
  await setActiveEvent(eventId);
}

const figureOf = async (playerId: string) => {
  const row = (await roundHandicapsFor(eventId, stageId)).find((r) => r.playerId === playerId);
  return { allowance: row?.allowance, playing: row?.playing };
};

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } })).id;
  assistantId = (await prisma.user.create({ data: { email: at("assistant"), name: `${TAG} Assistant`, password: "x", emailVerifiedAt: new Date() } })).id;
  playerUserId = (await prisma.user.create({ data: { email: at("member"), name: `${TAG} Member`, password: "x", emailVerifiedAt: new Date() } })).id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} fourball open`,
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        format: "stroke",
        status: "draft",
        customPars: JSON.stringify(new Array(18).fill(4)),
        customYards: JSON.stringify(new Array(18).fill(400)),
        customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    })
  ).id;
  await prisma.account.create({ data: { eventId, email: at("assistant"), name: `${TAG} Assistant`, role: "assistant" } });
  await prisma.account.create({ data: { eventId, email: at("member"), name: `${TAG} Member`, role: "player" } });

  let seed = 0;
  for (const key of Object.keys(INDEX)) {
    seed += 1;
    p[key] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${key}`, email: at(key), handicap: INDEX[key], seed, status: "confirmed" } })).id;
  }

  stageId = (
    await prisma.stage.create({
      data: {
        eventId,
        position: 0,
        type: "Stroke Play Round",
        format: "Best Ball",
        scoringBasis: "net",
        holes: 18,
        countBest: 1,
        playedOn: tomorrow(),
        teeSheetPublished: true,
        teeSheet: JSON.stringify({
          savedAt: SAVED,
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "7:00 AM", playerIds: [p.a1, p.a2, p.a3, p.a4] },
            { name: "Group 2", startHole: 1, time: "7:10 AM", playerIds: [p.b1, p.b2, p.b3, p.b4] },
            { name: "Group 3", startHole: 1, time: "7:20 AM", playerIds: [p.c1, p.c2, p.c3, p.joiner] },
          ],
        }),
      },
    })
  ).id;

  for (const [n, key] of ["A", "B", "C"].entries()) {
    const t = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} side ${key}`, seed: n + 1 } });
    const prefix = key.toLowerCase();
    await prisma.teamMember.createMany({ data: [1, 2, 3, 4].map((i) => ({ teamId: t.id, playerId: p[`${prefix}${i}`], position: i - 1 })) });
    side[key] = t.id;
  }

  // Side A's group is out: a card is in, so the round FREEZES (the freeze a card makes, called as it calls it).
  const fives = JSON.stringify(new Array(18).fill(5));
  await prisma.teamScorecard.createMany({ data: [1, 2, 3, 4].map((i) => ({ eventId, stageId, teamId: side.A, playerId: p[`a${i}`], strokes: fives })) });
  await freezeRoundHandicaps(eventId, stageId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the round as it froze", () => {
  it("side B froze at the four's 75% (B1 plays 9); the Sub and the Joiner, on no side, at the format's 85% (12)", async () => {
    expect(await figureOf(p.b1)).toEqual({ allowance: 75, playing: 9 });
    expect(await figureOf(p.sub)).toEqual({ allowance: 85, playing: 12 });
    expect(await figureOf(p.joiner)).toEqual({ allowance: 85, playing: 12 });
  });
});

describe("the side door: a member added to a side of four plays the side's figure", () => {
  it("C4 is taken off side C, the Joiner is added through addTeamMember: 75%, playing 11; C1 to C3 stay at 9, 14, 4", async () => {
    // A removal re-prices nobody: C1 to C3 keep the 75 they froze at.
    await prisma.teamMember.deleteMany({ where: { teamId: side.C, playerId: p.c4 } });
    await prisma.player.update({ where: { id: p.c4 }, data: { status: "withdrawn" } });
    await as(assistantId);
    const added = await addTeamMember(side.C, p.joiner);
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect(await figureOf(p.joiner)).toEqual({ allowance: 75, playing: 11 });
    const teams = await teamsForStage(eventId, stageId, "Best Ball", 0, 18, []);
    const c = teams.find((t) => t.id === side.C)!;
    expect(c.members.map((m) => [m.playerId, m.playing])).toEqual([[p.c1, 9], [p.c2, 14], [p.c3, 4], [p.joiner, 11]]);
  });
});

describe("the tee sheet: a substitute put on a side of four by Replace", () => {
  it("only staff may press it: a player's own session is refused and nothing moves", async () => {
    await prisma.event.update({ where: { id: eventId }, data: { status: "live" } });
    await as(playerUserId);
    await expect(replaceInTeeSheet(stageId, SAVED, p.b4, { kind: "member", playerId: p.sub }, "no-show")).rejects.toThrow(/Organizer access required/);
    const members = await prisma.teamMember.findMany({ where: { teamId: side.B }, select: { playerId: true } });
    expect(members.map((m) => m.playerId)).toContain(p.b4);
  });

  it("an Assistant replaces B4 with the Sub, the tournament live: the Sub takes B4's place on side B", async () => {
    await as(assistantId);
    const done = await replaceInTeeSheet(stageId, SAVED, p.b4, { kind: "member", playerId: p.sub }, "no-show");
    expect(done.ok, JSON.stringify(done)).toBe(true);
    const members = await prisma.teamMember.findMany({ where: { teamId: side.B }, orderBy: { position: "asc" }, select: { playerId: true } });
    expect(members.map((m) => m.playerId)).toEqual([p.b1, p.b2, p.b3, p.sub]);
  });

  it("side B's other three keep the 75 they froze at: 9, 14, 4", async () => {
    const teams = await teamsForStage(eventId, stageId, "Best Ball", 0, 18, []);
    const b = teams.find((t) => t.id === side.B)!;
    expect(b.members.slice(0, 3).map((m) => m.playing)).toEqual([9, 14, 4]);
  });

  /**
   * FINDING (Test Engineer, 10 Dec 2026), RED ON main 11a5f4eb5. Kept as `it.fails` until it is fixed; when the fix
   * lands this goes red, and the `.fails` comes off.
   *
   * EXPECTED (Appendix C, a side of four counting its best ball at stroke play): 75% of 14.6 = 10.95 -> 11, the
   * figure the Joiner was given through the side door above. FOUND: 85% of 14.6 = 12.41 -> 12, the format's own
   * figure the Sub froze at while on no side — one stroke more than his partners' side gives him.
   *
   * ROOT CAUSE: the Replace press swaps the side's member (`src/app/actions/tee-sheet.ts:666`,
   * `tx.teamMember.updateMany({ where: { teamId: pair.id, playerId: absenteeId }, data: { playerId: subId } })`)
   * and never calls `joinerTakesSideFigure` (`src/lib/services/round-handicap.ts:150`), which `addTeamMember`
   * calls (`src/app/actions/teams.ts:259`). So the Sub's frozen row keeps `frozenAllowance` 85, and the loader
   * prefers a frozen row's figure to the side's (`sideAllowancesFor`, `src/lib/round-allowance.ts:311`).
   */
  it.fails("the Sub plays the side's 75%, playing 11 — the same figure as the Joiner added by the side door", async () => {
    const sub = await figureOf(p.sub);
    expect(sub).toEqual(await figureOf(p.joiner));
    expect(sub).toEqual({ allowance: 75, playing: 11 });
    const teams = await teamsForStage(eventId, stageId, "Best Ball", 0, 18, []);
    const b = teams.find((t) => t.id === side.B)!;
    expect(b.members.map((m) => m.playing)).toEqual([9, 14, 4, 11]);
  });
});

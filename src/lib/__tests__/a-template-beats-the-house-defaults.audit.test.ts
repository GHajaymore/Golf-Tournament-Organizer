import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { templateFor } from "@/lib/tournament-templates";

/**
 * A NAMED TEMPLATE BRINGS ITS OWN SETTINGS; THE HOUSE DEFAULTS ARE FOR
 * "START FROM SCRATCH" (backlog H11, ruling d5).
 *
 * The House defaults help says it: "What a tournament you start from scratch
 * begins with. A template brings its own." `createEvent`'s own comment says
 * why: picking a template is a deliberate act.
 *
 * The decision is inline in `createTournament` (the spread of the club's
 * defaults, then the template's settings), so it is proved against real rows
 * through the real action. The club's defaults below are chosen to DIFFER from
 * the championship template on the three settings the help names, and the
 * template's expected values are written out here from its blurb
 * ("committee-scored … players see the standings as cards come in"), not read
 * from the template.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-TEMPLATEBEATSHOUSE";
const EMAIL = "zz-audit-templatebeatshouse@example.invalid";
const session = { email: EMAIL, name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createEvent } = await import("@/app/actions/tournament");
const { loadEventState } = await import("@/lib/services/tournament");

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: EMAIL } });
}

async function start(name: string, template: string) {
  await createEvent(`${TAG} ${name}`, template, "single");
  const ev = await prisma.event.findFirst({ where: { name: `${TAG} ${name}` } });
  expect(ev, `${name} was created`).not.toBeNull();
  return ev!;
}

beforeAll(async () => {
  await scrub();
  const user = await prisma.user.create({ data: { email: EMAIL, name: session.name } });
  // A club whose house defaults are the OPPOSITE of a committee-scored championship, and whose board is public.
  await prisma.organization.create({
    data: {
      name: `${TAG} club`,
      kind: "club",
      subscription: { create: { plan: "free", planTermsApply: false } },
      members: { create: { userId: user.id, role: "owner" } },
      defaultLeaderboardVisibility: "public",
      defaultScoreEntryBy: "players",
      defaultScoreApproval: "players",
      defaultPlayerAccess: "code",
    },
  });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/**
 * THE KNOCKOUT START, made the way the picker makes it ("Start from" Match Play — knockout, "A knockout"; 14 Dec 2026).
 * Four players enter out of handicap order, the highest first. A club's sheet of four is 1 v 4 and 2 v 3, so by handicap,
 * lowest first: 3.2 v 20.1 and 7.5 v 11.0. By entry order it would be 20.1 v 11.0 and 7.5 v 3.2.
 */
describe("the knockout start, through the create", () => {
  it("is one net match-play bracket, each off their own tees, drawn lowest handicap first", async () => {
    const name = `${TAG} knockout`;
    expect(await createEvent(name, "knockout", "knockout")).toMatchObject({ ok: true });
    const ev = await prisma.event.findFirstOrThrow({ where: { name }, include: { stages: true } });
    expect(ev).toMatchObject({ shape: "knockout", bracketMode: "single", teePolicy: "own", status: "draft" });
    expect(ev.stages).toHaveLength(1);
    expect(ev.stages[0]).toMatchObject({ type: "Bracket Stage", format: "Match Play", scoringBasis: "net" });

    for (const [i, handicap] of [20.1, 7.5, 3.2, 11.0].entries()) {
      await prisma.player.create({
        data: { eventId: ev.id, name: `${TAG} ${handicap}`, email: `zz-audit-templatebeatshouse-${i}@example.invalid`, seed: i + 1, status: "confirmed", handicap },
      });
    }
    const indexOf = new Map((await prisma.player.findMany({ where: { eventId: ev.id } })).map((p) => [p.id, p.handicap]));
    const first = (await loadEventState(ev.id))!.brackets.winners.rounds[0].matches;
    const ties = first.map((m) => [m.a, m.b].map((side) => indexOf.get(side.playerId ?? "") ?? -1).sort((x, y) => x - y));
    expect(ties.sort((x, y) => x[0] - y[0])).toEqual([[3.2, 20.1], [7.5, 11]]);
  });
});

describe("a named template beats the club's house defaults", () => {
  it("a championship is committee-scored, with its board open to the players, whatever the club has set", async () => {
    const ev = await start("championship", "club-championship");
    expect(ev.leaderboardVisibility).toBe("participants");
    expect(ev.scoreEntryBy).toBe("staff");
    expect(ev.scoreApproval).toBe("staff");
    expect(ev.playerAccess).toBe("email");
  });

  it("CONTROL: starting from scratch takes the club's house defaults", async () => {
    const ev = await start("scratch", "custom");
    expect(ev.leaderboardVisibility).toBe("public");
    expect(ev.scoreEntryBy).toBe("players");
    expect(ev.scoreApproval).toBe("players");
    expect(ev.playerAccess).toBe("code");
  });

  it("CONTROL: an absent template key is also 'from scratch'", async () => {
    await createEvent(`${TAG} nokey`, undefined, "single");
    const ev = await prisma.event.findFirst({ where: { name: `${TAG} nokey` } });
    expect(ev!.scoreApproval).toBe("players");
  });

  it("CONTROL: the two really differ, so the test could tell them apart", () => {
    // The championship template names a committee; if it ever stopped, the first test would pass on nothing.
    expect(templateFor("club-championship").settings.scoreApproval).toBe("staff");
    expect(templateFor("club-championship").blank).not.toBe(true);
    expect(templateFor("custom").blank).toBe(true);
  });
});

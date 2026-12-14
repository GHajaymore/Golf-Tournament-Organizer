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

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createEvent } = await import("@/app/actions/tournament");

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

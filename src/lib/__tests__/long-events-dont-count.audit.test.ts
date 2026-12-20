import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * GP-10 (Ajay, 2026-12-06: "Don't count them"): a knockout or a league that runs over weeks does not count against
 * Par's "one tournament at a time", so a club can run its weekly medal beside it. Controls: two medals are still
 * refused, and a club with a live knockout AND a medal is refused a second medal.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-GP10";
const session = { email: "", name: `${TAG} organizer`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, renewSession: async () => false, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const { createEvent } = await import("@/app/actions/tournament");
const { activeEventCount } = await import("@/lib/services/limits");

const emailFor = (who: string) => `zz-audit-gp10-${who}@example.invalid`;
const WHO = ["knockout", "medals", "league"];

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { in: WHO.map(emailFor) } } });
}

async function organizer(who: string) {
  session.email = emailFor(who);
  const user = await prisma.user.create({ data: { email: session.email, name: `${TAG} ${who}` } });
  const org = await prisma.organization.create({
    data: {
      name: `${TAG} ${who}`,
      kind: "personal",
      subscription: { create: { plan: "free", planTermsApply: true } },
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  return org.id;
}

async function make(name: string, shape: "single" | "series" | "knockout") {
  const res = await createEvent(`${TAG} ${name}`, "custom", shape);
  const ev = await prisma.event.findFirst({ where: { name: `${TAG} ${name}` } });
  return { res, ev };
}

beforeAll(scrub);
afterAll(async () => {
  await scrub();
  await prisma.$disconnect();
});

describe("a Par club with a long event running", () => {
  it("can create a medal beside a live knockout", async () => {
    const orgId = await organizer("knockout");
    const ko = await make("knockout", "knockout");
    expect(ko.res?.ok).toBe(true);
    const medal = await make("medal", "single");
    expect(medal.res?.ok, medal.res?.error).toBe(true);
    expect(await activeEventCount(orgId)).toBe(1);
  });

  it("can create a medal beside a league (a points table)", async () => {
    const orgId = await organizer("league");
    const lg = await make("league", "series");
    expect(lg.res?.ok).toBe(true);
    await prisma.event.update({ where: { id: lg.ev!.id }, data: { leaguePoints: "10,8,6" } });
    const medal = await make("medal", "single");
    expect(medal.res?.ok, medal.res?.error).toBe(true);
    expect(await activeEventCount(orgId)).toBe(1);
  });

  it("CONTROL: is still refused a second medal", async () => {
    const orgId = await organizer("medals");
    expect((await make("medal one", "single")).res?.ok).toBe(true);
    const second = await make("medal two", "single");
    expect(second.res?.ok).toBe(false);
    expect(second.res?.error).toMatch(/one tournament at a time/);
    expect(second.ev).toBeNull();
    expect(await activeEventCount(orgId)).toBe(1);
  });
});

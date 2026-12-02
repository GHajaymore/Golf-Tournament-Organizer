import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A ROUND ADDED WITH NO DAY TAKES THE ONE THE APP PROPOSES (redesign R4c), against real rows.
 *
 * `addStage` with no first day writes `proposedRoundDays(startOn, endOn, n, weekly)` at the new round's position among the
 * playing rounds: written at add, never at read. The expectations are worked BY HAND from the event's days, not from the
 * function: a two-day event is a round a day and then the last day; a weekly league is a round a week from the first day
 * (week 4 is 21 days after week 1). Calendar days only, so no clock and no zone is in them (all dates are fixed).
 *
 *   two-day event, rounds 1 and 2 undated, add a third     -> its day is the 2nd day
 *   weekly league, three weeks dated, add the fourth       -> 21 days after the first
 *   a day given is kept; an event with no first day stores ""; a round already there is never written by an add (control)
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-added-without-a-day-takes-the-proposed-one.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const request = vi.hoisted(() => ({ search: "?stepper=1&build=1" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-search": request.search }),
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addStage } from "@/app/actions/tournament";

const prisma = new PrismaClient();
// The redesigned Rounds & formats is shown to a build preview and to nobody else.
const SWITCH_ON = "?stepper=1&build=1";
const TAG = "zz-r4c-day";
const lower = TAG.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
}
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

async function build(name: string, event: Record<string, unknown>, days: string[]) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${name}`, organizationId: org.id, status: "draft", shape: "single", format: "stroke",
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${name}-share`, ...event,
    },
    select: { id: true },
  });
  const ids: string[] = [];
  for (const [i, day] of days.entries()) {
    ids.push((await prisma.stage.create({ data: { eventId: ev.id, type: "Stroke Play Round", format: "Stroke Play", holes: 18, position: i, description: `Round ${i + 1}`, playedOn: day }, select: { id: true } })).id);
  }
  const email = `${lower}-${name}-admin@example.invalid`;
  const admin = (await prisma.user.create({ data: { email, name: `${TAG} admin`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  await prisma.account.create({ data: { eventId: ev.id, name: `${TAG} admin`, email, role: "admin" } });
  jar.clear();
  await createSession(admin);
  await setActiveEvent(ev.id);
  return { eventId: ev.id, ids };
}

const dayOf = async (id: string) => (await prisma.stage.findUniqueOrThrow({ where: { id }, select: { playedOn: true } })).playedOn;

describe("a round added with no day takes the proposed one (R4c)", () => {
  it("a two-day event's third round lands on the second day, and the rounds already there are not written", async () => {
    request.search = SWITCH_ON;
    await cleanup();
    const b = await build("two-day", { startOn: "2031-06-14", endOn: "2031-06-15" }, ["", ""]);
    try {
      const made = await addStage("Stroke Play Round", 1);
      expect(made.id).toEqual(expect.any(String));
      expect(await dayOf(made.id!)).toBe("2031-06-15");
      expect([await dayOf(b.ids[0]), await dayOf(b.ids[1])], "an add never writes a round that is already there").toEqual(["", ""]);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("a weekly league's week 4 lands 21 days after week 1", async () => {
    request.search = SWITCH_ON;
    await cleanup();
    const b = await build("league", { startOn: "2031-06-02", endOn: "2031-06-30", playKind: "league" }, ["2031-06-02", "2031-06-09", "2031-06-16"]);
    try {
      const made = await addStage("Stroke Play Round", 1);
      expect(await dayOf(made.id!)).toBe("2031-06-23");
      expect(await dayOf(b.ids[0])).toBe("2031-06-02");
    } finally {
      await cleanup();
    }
  }, 60000);

  it("three rounds added at once take a day each at their positions", async () => {
    request.search = SWITCH_ON;
    await cleanup();
    const b = await build("three", { startOn: "2031-06-14", endOn: "2031-06-16" }, []);
    try {
      await addStage("Stroke Play Round", 3);
      const rows = await prisma.stage.findMany({ where: { eventId: b.eventId }, orderBy: { position: "asc" }, select: { playedOn: true } });
      expect(rows.map((r) => r.playedOn)).toEqual(["2031-06-14", "2031-06-15", "2031-06-16"]);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("with the switch OFF a round added with no day stays undated, as the old screen and its guide say", async () => {
    request.search = "";
    await cleanup();
    await build("off", { startOn: "2031-06-14", endOn: "2031-06-15" }, [""]);
    try {
      const made = await addStage("Stroke Play Round", 1);
      expect(await dayOf(made.id!)).toBe("");
    } finally {
      await cleanup();
    }
  }, 60000);

  it("control: a day the person gave is kept, and an event with no first day stores no day", async () => {
    request.search = SWITCH_ON;
    await cleanup();
    await build("given", { startOn: "2031-06-14", endOn: "2031-06-15" }, [""]);
    try {
      const made = await addStage("Stroke Play Round", { count: 1, startDate: "2031-07-01" });
      expect(await dayOf(made.id!)).toBe("2031-07-01");
    } finally {
      await cleanup();
    }
    await build("undated", {}, [""]);
    try {
      const made = await addStage("Stroke Play Round", 1);
      expect(await dayOf(made.id!)).toBe("");
    } finally {
      await cleanup();
    }
  }, 60000);
});

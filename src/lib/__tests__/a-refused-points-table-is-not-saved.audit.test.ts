import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A LEAGUE POINTS TABLE THE RULE REFUSES IS NOT SAVED (foundation audit D7).
 *
 * `pointsProblem` (`domain/points-problem.ts`) is the one rule for the points a person types on Rounds & formats'
 * Points card: every figure a number and none below 0, a halved match never worth more than a win, a loss never worth
 * more than a halve. It existed with its own unit tests and nothing called it, so `saveScoring` stored a table that re-ranks
 * every league. Pressed here through the server action itself, as the Organizer would on a tournament still in set-up
 * (so no lock answers first): each refused table comes back `{ ok: false }` with the rule's own words and the row is
 * unchanged; a sound table, extras and a cap included, is saved figure for figure (the control: the refusal is the
 * rule, not something refusing every press).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-refused-points-table-is-not-saved.audit.test.ts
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveScoring } from "@/app/actions/tournament";
import { pointsProblem, type LeaguePointsInput } from "@/lib/domain/points-problem";

const prisma = new PrismaClient();
const TAG = "zz-audit-d7-points";

let eventId = "";

const POINTS = { winPts: true, tiePts: true, lossPts: true, holeRatioPts: true, bonusPts: true, maxPerMatch: true } as const;
const stored = () => prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: POINTS });

/** The table on the row before every refused press: 2-1-0, no extras. */
const START: LeaguePointsInput = { winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0, bonusPts: 0, maxPerMatch: 0 };

async function clearFixture() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

beforeAll(async () => {
  await clearFixture();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "America/New_York" }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} round robin`,
      organizationId: org.id,
      status: "draft",
      dates: "",
      course: `${TAG} links`,
      city: "",
      address: "",
      regDeadline: "",
      formationRule: "manual",
      shareToken: `${TAG}-share`,
      ...START,
    },
    select: { id: true },
  });
  eventId = ev.id;
  await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } });
  const organizer = await prisma.user.create({
    data: { email: `${TAG}-organizer@example.invalid`, name: `${TAG} organizer`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId, name: `${TAG} organizer`, email: `${TAG}-organizer@example.invalid`, role: "admin" } });
  jar.clear();
  await createSession(organizer.id);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await clearFixture();
  } finally {
    await prisma.$disconnect();
  }
});

const REFUSED: { what: string; table: LeaguePointsInput; says: RegExp }[] = [
  { what: "a halve worth more than a win", table: { ...START, winPts: 1, tiePts: 2 }, says: /A halved match can't be worth more than a win/ },
  { what: "a loss worth more than a halve", table: { ...START, tiePts: 0, lossPts: 1 }, says: /A loss can't be worth more than a halved match/ },
  { what: "a negative loss", table: { ...START, lossPts: -1 }, says: /Points for a loss can't be less than 0/ },
  { what: "a negative bonus", table: { ...START, bonusPts: -0.5 }, says: /Bonus points can't be less than 0/ },
  { what: "a negative cap", table: { ...START, maxPerMatch: -2 }, says: /The most points a match can give can't be less than 0/ },
  { what: "a hole ratio that is not a number", table: { ...START, holeRatioPts: Number.NaN }, says: /Points per hole won must be a number/ },
  { what: "a win sent as text", table: { ...START, winPts: "3" as unknown as number }, says: /Points for a win must be a number/ },
];

describe("saveScoring asks pointsProblem before it writes (D7)", () => {
  for (const { what, table, says } of REFUSED) {
    it(`refuses ${what} in the rule's own words, and writes nothing`, async () => {
      await prisma.event.update({ where: { id: eventId }, data: START });
      const res = await saveScoring(table);
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(says);
      // One rule: the action says exactly what the rule says, not a copy of it.
      expect(res.error).toBe(pointsProblem(table));
      expect(res.lock).toBeUndefined();
      expect(await stored()).toEqual(START);
    });
  }

  it("saves a sound table, extras and a cap included, figure for figure (the control)", async () => {
    await prisma.event.update({ where: { id: eventId }, data: START });
    const sound: LeaguePointsInput = { winPts: 3, tiePts: 1.5, lossPts: 0.5, holeRatioPts: 0.1, bonusPts: 1, maxPerMatch: 4 };
    expect(pointsProblem(sound)).toBeNull();
    const res = await saveScoring(sound);
    expect(res).toEqual({ ok: true });
    expect(await stored()).toEqual(sound);
  });

  it("saves equal points for a win, a halve and a loss (the rule allows level, never above)", async () => {
    const level: LeaguePointsInput = { winPts: 1, tiePts: 1, lossPts: 1, holeRatioPts: 0, bonusPts: 0, maxPerMatch: 0 };
    const res = await saveScoring(level);
    expect(res).toEqual({ ok: true });
    expect(await stored()).toEqual(level);
  });
});

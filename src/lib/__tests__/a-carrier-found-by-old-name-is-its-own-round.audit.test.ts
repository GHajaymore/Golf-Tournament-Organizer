import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN UNCLAIMED CARRIER IS FOUND BY ITS OLD NAME ONLY (B149, gate 1 D2 and D3).
 *
 * Tournament: Stroke (position 0), a cut (1), Four-Ball (2), Four-Ball (3). Under the old spelling (position + 1) the first
 * team round's carrier is "Four-Ball — Round 3"; under the round's own label (a cut is not a round) the SECOND team round is
 * the third round of golf, so its NEW name is also "Four-Ball — Round 3". One round's new name is another's old name.
 * Looking an unclaimed row up by the new name too would hand position 3 the carrier that holds position 2's matches.
 *
 *   npx vitest run --config vitest.audit.config.ts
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
import { generateTeamMatches } from "@/app/actions/teams";
import { carrierNamesFor, matchCarrierGroup } from "@/lib/services/match-carrier";

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-CARRIER-OLDNAME";
const EMAIL = `${TAG.toLowerCase()}-admin@example.invalid`;

let eventId = "";
let first = ""; // position 2, the first team round
let second = ""; // position 3, the second team round
let oldCarrierId = ""; // pre-column carrier of position 2, named the OLD way

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  eventId = (
    await prisma.event.create({
      data: { name: `${TAG} invitational`, organizationId: org.id, status: "draft", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-share` },
      select: { id: true },
    })
  ).id;
  const kinds: Array<[string, string]> = [
    ["Stroke Play Round", "Stroke Play"],
    ["Qualification", "Cut"],
    ["Round Robin", "Four-Ball"],
    ["Round Robin", "Four-Ball"],
  ];
  const ids: string[] = [];
  for (let i = 0; i < kinds.length; i += 1) {
    ids.push((await prisma.stage.create({ data: { eventId, position: i, type: kinds[i][0], format: kinds[i][1], holes: 18 }, select: { id: true } })).id);
  }
  first = ids[2];
  second = ids[3];
  for (let i = 1; i <= 4; i += 1) {
    await prisma.team.create({ data: { eventId, name: `${TAG} side ${i}`, seed: i } });
  }
  // Position 2's carrier as it was made before Group.stageId existed: old name, claiming neither axis.
  oldCarrierId = (
    await prisma.group.create({ data: { eventId, name: "Four-Ball — Round 3", position: 20, stageId: null, isCarrier: false }, select: { id: true } })
  ).id;

  const user = await prisma.user.create({
    data: { email: EMAIL, name: `${TAG} Admin`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId, name: `${TAG} Admin`, email: EMAIL, role: "admin" } });
  await createSession(user.id);
  await setActiveEvent(eventId);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const oldCarrier = () => prisma.group.findUniqueOrThrow({ where: { id: oldCarrierId }, select: { stageId: true, isCarrier: true } });
const carrierOf = (stageId: string) => prisma.group.findFirst({ where: { eventId, stageId, isCarrier: true }, select: { id: true, name: true } });

describe("an unclaimed carrier is adopted by its OLD name, and only by its own round", () => {
  it("the names are the trap: position 2's old name is position 3's new name", async () => {
    const [a, b] = await Promise.all(
      [first, second].map(async (id) => carrierNamesFor(prisma, eventId, await prisma.stage.findUniqueOrThrow({ where: { id }, select: { id: true, format: true, position: true } }))),
    );
    expect(a).toEqual({ name: "Four-Ball — Round 2", legacy: "Four-Ball — Round 3" });
    expect(b).toEqual({ name: "Four-Ball — Round 3", legacy: "Four-Ball — Round 4" });
  });

  it("D2: drawing position 3 first does NOT take position 2's old carrier (generateTeamMatches)", async () => {
    expect(await generateTeamMatches(second)).toEqual({ ok: true });
    expect(await oldCarrier(), "position 3 adopted position 2's carrier").toEqual({ stageId: null, isCarrier: false });
    const made = await carrierOf(second);
    expect(made?.name).toBe("Four-Ball — Round 3");
    expect(made?.id).not.toBe(oldCarrierId);
  });

  it("D2: the same through matchCarrierGroup (a stage with no carrier of its own yet)", async () => {
    const stage = await prisma.stage.create({ data: { eventId, position: 4, type: "Round Robin", format: "Four-Ball", holes: 18 }, select: { id: true, format: true, position: true } });
    const names = await carrierNamesFor(prisma, eventId, stage);
    expect(names.name).toBe("Four-Ball — Round 4");
    // Its legacy name is "Round 5": nothing unclaimed carries it, and position 2's "Round 3" row must stay put.
    const id = await matchCarrierGroup(eventId, stage.id, names.name, names.legacy);
    expect(id).not.toBe(oldCarrierId);
    expect(await oldCarrier()).toEqual({ stageId: null, isCarrier: false });
  });

  it("D3: drawing position 2 adopts its OLD-named carrier through generateTeamMatches", async () => {
    expect(await generateTeamMatches(first)).toEqual({ ok: true });
    expect(await oldCarrier()).toEqual({ stageId: first, isCarrier: true });
    expect((await carrierOf(first))?.id).toBe(oldCarrierId);
    expect(await prisma.match.count({ where: { eventId, stageId: first, groupId: oldCarrierId } })).toBe(6);
  });
});

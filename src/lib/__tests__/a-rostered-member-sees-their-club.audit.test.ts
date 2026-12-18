import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { accessibleEvents, effectiveAccess } from "@/lib/services/access";

/**
 * A MEMBER ON THE CLUB'S ROSTER SEES THE CLUB'S TOURNAMENTS (2026-10-10).
 *
 * A society imported its 110 members and every one who signed in read "No
 * tournaments yet": only an approved join request (`OrganizationMember`) opened
 * the calendar, and the roster the organizer keeps was not membership. Linked
 * by email, as every club system links them — `player`, the same as a member.
 *
 * Controls: a LAPSED member (inactive roster row) sees nothing, and the roster
 * of one club opens nothing at another.
 *
 * AND OPENS THEM (2026-12-14). The list read the roster and the check behind
 * every press did not, so the member saw the club's tournaments and each one
 * answered "You don't have access to that tournament". So the two are asked
 * the same question here, event by event. A casual round is in neither: it is
 * a few friends' game, not the club's calendar.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ROSTER-ACCESS";
const at = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();
let ours = "";
let theirs = "";
let friendly = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const event = (organizationId: string, name: string, shape = "series") =>
  prisma.event.create({
    data: { name: `${TAG} ${name}`, organizationId, shape, status: "draft", format: "stroke", dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${name}` },
    select: { id: true },
  });

beforeAll(async () => {
  await cleanup();
  const society = await prisma.organization.create({ data: { name: `${TAG} society`, kind: "society" }, select: { id: true } });
  const other = await prisma.organization.create({ data: { name: `${TAG} other club`, kind: "club" }, select: { id: true } });
  ours = (await event(society.id, "saturday stableford")).id;
  theirs = (await event(other.id, "other club medal")).id;
  friendly = (await event(society.id, "two friends", "match")).id;
  // The organizer's import: names and emails on the roster, nothing else.
  await prisma.member.create({ data: { organizationId: society.id, name: "Member", email: at("member").toUpperCase(), status: "active" } });
  await prisma.member.create({ data: { organizationId: society.id, name: "Lapsed", email: at("lapsed"), status: "inactive" } });
  // Somebody on the list with no email: the row an empty address must never be.
  await prisma.member.create({ data: { organizationId: society.id, name: "No Email", status: "active" } });
  for (const who of ["member", "lapsed"]) {
    await prisma.user.create({ data: { email: at(who), name: who, password: "x:unusable" } });
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a rostered member signing in", () => {
  it("reaches their club's tournament, as a player — whatever the case of the roster email", async () => {
    const reach = await accessibleEvents(at("member"));
    expect(reach.find((r) => r.eventId === ours)).toMatchObject({ role: "player", source: "organization" });
  });

  it("CONTROL: not another club's", async () => {
    expect((await accessibleEvents(at("member"))).some((r) => r.eventId === theirs)).toBe(false);
  });

  it("CONTROL: a lapsed member reaches nothing", async () => {
    expect((await accessibleEvents(at("lapsed"))).some((r) => r.eventId === ours)).toBe(false);
  });
});

describe("what the list shows, the press opens", () => {
  it("opens their club's tournament as a player, under the name they signed up with", async () => {
    expect(await effectiveAccess(at("member"), ours)).toMatchObject({ role: "player", source: "organization", name: "member" });
  });

  it("CONTROL: not another club's, and a lapsed member opens nothing", async () => {
    expect(await effectiveAccess(at("member"), theirs)).toBeNull();
    expect(await effectiveAccess(at("lapsed"), ours)).toBeNull();
  });

  it("an empty address is nobody, though the roster holds a member with none", async () => {
    expect(await effectiveAccess("", ours)).toBeNull();
    expect((await accessibleEvents("")).some((r) => r.eventId === ours)).toBe(false);
  });

  it("a casual round is neither listed nor opened by being on the roster", async () => {
    expect((await accessibleEvents(at("member"))).some((r) => r.eventId === friendly), "listed").toBe(false);
    expect(await effectiveAccess(at("member"), friendly), "opened").toBeNull();
  });

  it("CONTROL: a casual round opens for somebody given a seat in it", async () => {
    await prisma.account.create({ data: { eventId: friendly, email: at("member"), name: "Member", role: "player" } });
    try {
      expect((await accessibleEvents(at("member"))).some((r) => r.eventId === friendly)).toBe(true);
      expect(await effectiveAccess(at("member"), friendly)).toMatchObject({ role: "player", source: "event" });
    } finally {
      await prisma.account.deleteMany({ where: { eventId: friendly } });
    }
  });

  it("never lowers a seat they were given: an assistant on the roster is still an assistant", async () => {
    await prisma.account.create({ data: { eventId: ours, email: at("member"), name: "Member", role: "assistant" } });
    try {
      expect(await effectiveAccess(at("member"), ours)).toMatchObject({ role: "assistant", source: "event" });
      expect((await accessibleEvents(at("member"))).find((r) => r.eventId === ours)).toMatchObject({ role: "assistant" });
    } finally {
      await prisma.account.deleteMany({ where: { eventId: ours } });
    }
  });

  it("the two agree on every one of these events, for every one of these people", async () => {
    for (const who of ["member", "lapsed"]) {
      const listed = new Map((await accessibleEvents(at(who))).map((r) => [r.eventId, r.role]));
      for (const id of [ours, theirs, friendly]) {
        expect((await effectiveAccess(at(who), id))?.role ?? null, `${who} and ${id}`).toBe(listed.get(id) ?? null);
      }
    }
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();

/**
 * A CLUB NAMED BEFORE ITS FIRST EVENT IS STILL ASKED ABOUT ITS NAMESAKE (club name at sign-up, PR 1).
 *
 * Ajay, 7 Nov: a newcomer whose club shares a name with one already here is asked "join, or mine is different",
 * and may "Ask them to add me". The question used to be asked only while their club was UNNAMED (the name was
 * typed at the first event). Once the name is asked at sign-up the club arrives named, and `clubNameClash` went
 * quiet: no question, and the ask answered "There is no club of that name here to ask." This file pins the fifth
 * rule that keeps the ruling, and the three cases the QA design review found it must not get wrong:
 *
 *   a. after an approved ask, they are not asked again about the club they joined;
 *   b. running two clubs of one name, the first event does not land in the empty one by accident;
 *   c. the first of two same-name clubs is not asked to join the copy made after it.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-NAMEDFIRST";
const CLUB = `${TAG} Cedar Dunes Golf Club`;

const session = { email: "", name: "", eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({
  getSession: async () => session,
  setActiveEvent: async () => {},
  requireStaff: async () => session.eventId,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
// No mail leaves a test; everything else the email module exports stays real.
vi.mock("@/lib/email", async (original) => ({
  ...(await original<typeof import("@/lib/email")>()),
  sendJoinRequestEmail: async () => {},
}));

const { askToJoinNamesake, approveJoinRequest } = await import("@/app/actions/join");
const { createEvent } = await import("@/app/actions/tournament");
const { clubNameClash, organizationForNewEvent, organizationsForOrganizer, orgSetupFactsFor, personalOrganizationFor } = await import(
  "@/lib/services/organization"
);
const { clearRateLimit } = await import("@/lib/rate-limit");

/** Whoever set the club up first: their club is older and has a town. */
const first = { email: `${TAG.toLowerCase()}-first@example.invalid`, name: `${TAG} First Secretary` };
/** The newcomer: signed up later, their club already named like the first one, no event yet. */
const newcomer = { email: `${TAG.toLowerCase()}-newcomer@example.invalid`, name: `${TAG} Newcomer Secretary` };

let firstClub = "";
let ownClub = "";

async function scrub() {
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: TAG } }, select: { id: true } });
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  if (orgs.length) await prisma.event.deleteMany({ where: { organizationId: { in: orgs.map((o) => o.id) } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG.toLowerCase() } } });
  // The ask is limited to three an hour per address; every cell asks afresh, so the window is cleared, not mocked.
  await clearRateLimit("join-request", first.email);
  await clearRateLimit("join-request", newcomer.email);
}

/** A named community club, its owner, one roster member (the setup gate's), made at a stated instant. */
async function club(name: string, who: { email: string; name: string }, createdAt: Date, city = "") {
  const user = await prisma.user.upsert({
    where: { email: who.email },
    update: {},
    create: { email: who.email, name: who.name, password: "x:unusable" },
  });
  const org = await prisma.organization.create({
    data: {
      name,
      kind: "community",
      city,
      region: city ? "OH" : "",
      country: "US",
      createdAt,
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  await prisma.member.create({
    data: { organizationId: org.id, name: `${TAG} A Member`, email: `${TAG.toLowerCase()}-m-${org.id}@example.invalid` },
  });
  return org.id;
}

async function eventIn(organizationId: string, n: number) {
  return (
    await prisma.event.create({
      data: {
        organizationId,
        name: `${TAG} Week ${n}`,
        status: "draft", shape: "series", format: "stroke", formationRule: "balanced",
        dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
        shareToken: `${TAG.toLowerCase()}-share-${n}`,
        registrationToken: `${TAG.toLowerCase()}-reg-${n}`,
      },
    })
  ).id;
}

function as(who: { email: string; name: string }) {
  session.email = who.email;
  session.name = who.name;
  session.eventId = "";
}

/** The first club's owner lets the newcomer in, through the real approval. */
async function approveNewcomer(role: "admin" | "member") {
  as(newcomer);
  const asked = await askToJoinNamesake(CLUB, "");
  expect(asked.ok, asked.error).toBe(true);
  as(first);
  const request = await prisma.joinRequest.findFirstOrThrow({
    where: { organizationId: firstClub, user: { email: newcomer.email } },
    select: { id: true },
  });
  const approved = await approveJoinRequest(request.id, role);
  expect(approved.ok, approved.error).toBe(true);
  as(newcomer);
}

beforeAll(async () => {
  await scrub();
});

beforeEach(async () => {
  await scrub();
  // Fixed instants, so "made before" never rests on two inserts a millisecond apart.
  firstClub = await club(CLUB, first, new Date("2026-01-05T12:00:00Z"), "Cincinnati");
  ownClub = await club(CLUB, newcomer, new Date("2026-01-06T12:00:00Z"));
  as(newcomer);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a club named at sign-up, with no event yet", () => {
  it("is asked about the club already here, with no id in what reaches the screen", async () => {
    const clash = await clubNameClash(newcomer.email, newcomer.name, CLUB, null);
    expect(clash?.organizationId, "a club named before its first event was not asked about its namesake").toBe(firstClub);
    expect(clash?.where).toContain("Cincinnati");

    const res = await createEvent(`${TAG} Week 1`, "custom", "series", CLUB);
    expect(res.ok, "created an event without asking").toBe(false);
    expect(res.clubExists).toBe(CLUB);
    expect(res.error).toContain("First Secretary");
    expect(JSON.stringify(res), "an organization id reached the screen").not.toContain(firstClub);
    expect(await prisma.event.count({ where: { organizationId: ownClub } })).toBe(0);
  });

  it("can ask them to add it, and the request reaches the club already here", async () => {
    const res = await askToJoinNamesake(CLUB, "");
    expect(res.ok, res.error).toBe(true);
    expect(res.asked).toBe(CLUB);
    expect(
      await prisma.joinRequest.count({ where: { organizationId: firstClub, user: { email: newcomer.email }, status: "pending" } }),
    ).toBe(1);
  });

  it("is quiet once it has its first event, as the question it replaces was", async () => {
    await eventIn(ownClub, 2);
    expect(await clubNameClash(newcomer.email, newcomer.name, CLUB, null)).toBeNull();
    const res = await askToJoinNamesake(CLUB, "");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("There is no club of that name here to ask.");
  });

  it("is quiet when its name is not the one typed", async () => {
    expect(await clubNameClash(newcomer.email, newcomer.name, `${TAG} Willow Creek Society`, null)).toBeNull();
  });
});

describe("a. after an approved ask", () => {
  it("is not asked again about the club it joined", async () => {
    // As a Member: no seat that files events, so their own club is still where an event would go.
    await approveNewcomer("member");
    expect(
      await clubNameClash(newcomer.email, newcomer.name, CLUB, null),
      "asked to join a club they are already in",
    ).toBeNull();
    const again = await askToJoinNamesake(CLUB, "");
    expect(again.ok).toBe(false);
  });
});

describe("b. running two clubs of one name", () => {
  it("files the first event in the club it joined, not the empty copy, and every reader agrees", async () => {
    await approveNewcomer("admin");
    await eventIn(firstClub, 3);

    expect(
      await organizationForNewEvent(newcomer.email, newcomer.name, undefined, null),
      "the first event landed in the empty copy",
    ).toBe(firstClub);
    expect((await organizationsForOrganizer(newcomer.email)).map((o) => o.id), "the picker offered the empty copy first").toEqual([
      firstClub,
      ownClub,
    ]);
    expect((await orgSetupFactsFor(newcomer.email, newcomer.name))?.eventCount, "the checklist read the empty copy").toBe(1);
    expect(await clubNameClash(newcomer.email, newcomer.name, CLUB, null)).toBeNull();

    // Chosen on purpose, the empty one is still theirs to use.
    expect(await organizationForNewEvent(newcomer.email, newcomer.name, undefined, ownClub)).toBe(ownClub);
  });

  it("files it in the older club when neither has an event yet", async () => {
    await approveNewcomer("admin");
    expect(await organizationForNewEvent(newcomer.email, newcomer.name, undefined, null)).toBe(firstClub);
  });

  it("files it in the one with events even when the empty one is older", async () => {
    // The newcomer runs an OLDER empty club and is an admin of a newer one of the same name that has events.
    // (Not reachable by an ask, which only points at an older club; reachable by an invitation.)
    const userId = (await prisma.user.findUniqueOrThrow({ where: { email: newcomer.email } })).id;
    await prisma.organizationMember.create({ data: { organizationId: firstClub, userId, role: "admin" } });
    await prisma.organization.update({ where: { id: firstClub }, data: { createdAt: new Date("2026-01-07T12:00:00Z") } });
    await eventIn(firstClub, 4);
    expect(await organizationForNewEvent(newcomer.email, newcomer.name, undefined, null)).toBe(firstClub);
  });

  it("never puts a quick round's personal organization ahead of the club, even under the same name", async () => {
    /**
     * QA gate 1 on #1562: a secretary signs up as a club still named after themselves, and plays a quick round
     * before their first tournament. The quick round makes a PERSONAL organization, also named after them, with an
     * event in it. Kind is the first key: the empty club stays first for every reader.
     */
    const solo = { email: `${TAG.toLowerCase()}-solo@example.invalid`, name: `${TAG} Quick Round Secretary` };
    const user = await prisma.user.create({ data: { email: solo.email, name: solo.name, password: "x:unusable" } });
    const theClub = await prisma.organization.create({
      data: { name: solo.name, kind: "club", createdAt: new Date("2026-01-08T12:00:00Z"), members: { create: { userId: user.id, role: "owner" } } },
    });
    const personal = await personalOrganizationFor(solo.email, solo.name);
    expect(personal).not.toBe(theClub.id);
    await eventIn(personal, 7);

    expect(await organizationForNewEvent(solo.email, solo.name, undefined, null), "the first tournament went to the quick round's organization").toBe(theClub.id);
    expect((await organizationsForOrganizer(solo.email))[0]?.id, "the picker offered the personal organization first").toBe(theClub.id);
    const facts = await orgSetupFactsFor(solo.email, solo.name);
    expect(facts?.kind, "the checklist read the personal organization").toBe("club");
    expect(facts?.eventCount).toBe(0);
  });

  it("keeps the old order when both have events: both are in use, and the person picks", async () => {
    await approveNewcomer("admin");
    await eventIn(firstClub, 5);
    await eventIn(ownClub, 6);
    expect((await organizationsForOrganizer(newcomer.email)).map((o) => o.id)).toEqual([ownClub, firstClub]);
  });
});

describe("c. two clubs of one name, made a day apart", () => {
  it("never asks the first to join the copy made after it", async () => {
    as(first);
    expect(
      await clubNameClash(first.email, first.name, CLUB, null),
      "the first club was asked to join the newer copy",
    ).toBeNull();
    const res = await askToJoinNamesake(CLUB, "");
    expect(res.ok).toBe(false);
    expect(await prisma.joinRequest.count({ where: { organizationId: ownClub } })).toBe(0);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A CLUB KEEPS AN ADMIN WHEN TWO PRESSES LAND TOGETHER (hard cases written before the change, 22 Dec 2026).
 *
 * Expected RED on the head they were written against (36073be61). Somebody else makes them pass; nothing here is
 * the change itself. The rows beside these are `a-club-keeps-somebody-to-run-it.audit.test.ts` (D1-D7) and its
 * controls: the same rule, a club with no Commissioner always keeps an Admin (the Golf Product Lead's ruling of
 * 22 Dec 2026, question 5: refuse, never promote, and name the way out).
 *
 * Each row is one person's press, and other presses that arrive while it is under way: after the door has
 * looked at the club and just before it writes. The press must answer for the club as it is when it writes,
 * not as it was when the person pressed:
 *
 *   D8  Staff & access, Add staff: an Admin adds somebody already on the staff, as a Member. While that press is
 *       under way the same Admin, on another phone, makes that person an Admin and then leaves the club, so the
 *       person being added is the club's only Admin. Making them a Member now would leave nobody to run the club:
 *       refused, in the words for somebody other than the presser; they stay an Admin.
 *   D9  Your account, Leave: a Member presses Leave. While that press is under way the club's only Admin makes
 *       them an Admin and then leaves, so the one leaving is now the club's only Admin: refused, in the Leave
 *       words; they stay an Admin.
 *
 * How the other presses are landed: the app's own client is watched for the one transaction the door writes in
 * (Serializable, as every staff door's is), and the other presses run, to the end, just before it opens. They
 * are the app's own server actions, pressed as the people who would, each signed in (`createSession`). If they
 * are refused, or never run, the row says STAGING and proves nothing.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Map<string, string>>());
vi.mock("next/headers", () => ({
  cookies: async () => {
    const jar = als.getStore()!;
    return {
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addOrganizationMember, setOrganizationMemberRole, leaveOrganization } from "@/app/actions/organization";
import { prisma as appPrisma } from "@/lib/db";

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-between";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
/** Invented people: the Admins who press, the one made Admin while a press is under way, and a Member. */
const NAMES: Record<string, string> = { a: "Orla Brennick", b: "Rafe Linnell", x: "Joss Arkwright", l: "Tamsin Vey", m: "Pell Ondry" };
let clubId = "";
let eventId = "";
const ids: Record<string, string> = {};
const jars: Record<string, Map<string, string>> = {};
const as = <T>(who: string, f: () => Promise<T>) => als.run(jars[who], f);

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** The person, signed in and in the club's tournament. */
async function ensure(who: string) {
  const user = await prisma.user.findUnique({ where: { email: at(who) }, select: { id: true } });
  ids[who] = user?.id ?? (await prisma.user.create({ data: { email: at(who), name: `${TAG} ${NAMES[who]}`, password: "x", emailVerifiedAt: new Date() } })).id;
  jars[who] = jars[who] ?? new Map();
  await as(who, async () => {
    await createSession(ids[who]);
    await setActiveEvent(eventId);
  });
}

/** The club's staff, exactly as given (no Commissioner unless one is named). */
async function seats(roles: Record<string, string>) {
  await prisma.organizationMember.deleteMany({ where: { organizationId: clubId } });
  for (const [who, role] of Object.entries(roles)) {
    await prisma.organizationMember.create({ data: { organizationId: clubId, userId: ids[who], role } });
  }
}

const seatOf = (who: string) => prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: clubId, userId: ids[who] } } });
const seatId = async (who: string) => (await seatOf(who))!.id;
/** Everybody who can run the club: its Commissioners and Admins. */
const runners = () => prisma.organizationMember.count({ where: { organizationId: clubId, role: { in: ["owner", "admin"] } } });

/** One of the other presses, which must go through: if it is refused the row proves nothing. */
async function goesThrough(what: string, press: Promise<{ ok: boolean; error?: string }>) {
  const r = await press;
  if (!r.ok) throw new Error(`STAGING: ${what} was refused ("${r.error ?? ""}"), so this row proves nothing.`);
}

/**
 * The other presses, landed just before the door's own transaction opens (the first Serializable one; the
 * presses landed here open their own, which go straight through). Returns whether they ran.
 */
function landJustBeforeTheWrite(others: () => Promise<void>): () => boolean {
  let pending: (() => Promise<void>) | null = others;
  let landed = false;
  const real = appPrisma.$transaction.bind(appPrisma);
  vi.spyOn(appPrisma, "$transaction").mockImplementation(((fn: unknown, ...rest: unknown[]) => {
    const options = rest[0] as { isolationLevel?: string } | undefined;
    const run = pending;
    if (typeof fn !== "function" || options?.isolationLevel !== "Serializable" || !run) {
      return (real as (...a: unknown[]) => unknown)(fn, ...rest);
    }
    pending = null;
    return (async () => {
      await run();
      landed = true;
      return (real as (...a: unknown[]) => unknown)(fn, ...rest);
    })();
  }) as never);
  return () => landed;
}

/** The ruling's words (22 Dec 2026, question 5). A curly apostrophe reads as a straight one. */
const OTHER = "This is the club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.";
const LEAVE = "You are this club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.";

function refusedInWords(r: { ok: boolean; error?: string }, door: string, words: string) {
  expect(r.ok, `${door}: the press went through, and the club has nobody left to run it`).toBe(false);
  expect((r.error ?? "").replace(/\u2019/g, "'"), `${door}: not refused in the ruling's words`).toBe(words);
}

beforeAll(async () => {
  await cleanup();
  // Room for every seat: the limit on staff seats is not what these rows are about.
  const club = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: false } } } });
  clubId = club.id;
  const ev = await prisma.event.create({
    data: { organizationId: club.id, name: `${TAG} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${Date.now()}` },
  });
  eventId = ev.id;
});

beforeEach(async () => {
  for (const who of Object.keys(NAMES)) await ensure(who);
});

afterAll(async () => {
  try {
    vi.restoreAllMocks();
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("A club keeps an Admin when two presses land together (expected red before the change)", () => {
  it("D8 adding somebody as a Member, as they are made the club's only Admin: refused, they stay an Admin", async () => {
    await seats({ a: "admin", x: "member", m: "member" });
    const ran = landJustBeforeTheWrite(async () => {
      // The same Admin, on another phone: makes X an Admin, then leaves the club (allowed: X is an Admin now).
      await goesThrough("making X an Admin", as("a", async () => setOrganizationMemberRole(await seatId("x"), "admin")));
      await goesThrough("the Admin leaving", as("a", () => leaveOrganization(clubId)));
    });
    try {
      const r = await as("a", () => addOrganizationMember(at("x"), "", "member"));
      expect(ran(), "STAGING: the other presses never landed, so this row proves nothing").toBe(true);
      refusedInWords(r, "Staff & access, Add staff as a Member", OTHER);
      expect((await seatOf("x"))?.role, "the club's only Admin was made a Member").toBe("admin");
      expect(await runners(), "nobody is left to run the club").toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("D9 a Member leaving, as they are made the club's only Admin: refused, they stay an Admin", async () => {
    await seats({ b: "admin", l: "member", m: "member" });
    const ran = landJustBeforeTheWrite(async () => {
      // The club's only Admin makes L an Admin, then leaves (allowed: L is an Admin now).
      await goesThrough("making L an Admin", as("b", async () => setOrganizationMemberRole(await seatId("l"), "admin")));
      await goesThrough("the other Admin leaving", as("b", () => leaveOrganization(clubId)));
    });
    try {
      const r = await as("l", () => leaveOrganization(clubId));
      expect(ran(), "STAGING: the other presses never landed, so this row proves nothing").toBe(true);
      refusedInWords(r, "Your account, Leave", LEAVE);
      expect((await seatOf("l"))?.role, "the club's only Admin left").toBe("admin");
      expect(await runners(), "nobody is left to run the club").toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

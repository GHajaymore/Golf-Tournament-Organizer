import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-LAST-ADMIN, HARD CASES WRITTEN BEFORE THE CURE: A CLUB IS NEVER LEFT WITH NOBODY TO RUN IT.
 *
 * Expected RED on main (ba8eab5c9). The controls that must stay green are in
 * `a-club-keeps-somebody-to-run-it-controls.audit.test.ts`.
 *
 * Who runs a club is its Commissioner (stored "owner") and its Admins. Main keeps the LAST COMMISSIONER on
 * every door (`membership-rule.ts`, asked inside a Serializable transaction). It does not keep the last ADMIN
 * of a club that has no Commissioner — a club from before Commissioners, which the owner backfill has not yet
 * reached (`scripts/backfill-org-owners.ts`; QA gate of #1464, F-1464-2). When that Admin moves down, leaves,
 * is removed or deletes their account, the club is left with Members only: `canAdministerOrganization` lets
 * nobody in (it opens to an event Admin only for a club with no members at all), so nobody can ever add an
 * Admin again. A club with no Admin cannot be run.
 *
 * Every door that can lower or take away a club seat, pressed as the person who would, through the server
 * action the screen calls, each with its own signed-in session (`createSession`, a cookie jar per person):
 *
 *   D1  the only Admin moves themselves to Member         setOrganizationMemberRole  (Staff & access)
 *   D2  the only Admin removes themselves                 removeOrganizationMember   (Staff & access)
 *   D3  the only Admin leaves the club                    leaveOrganization          (Your account)
 *   D4  the only Admin deletes their account              deleteMyAccount            (Your account)
 *   D5  the two Admins leave at the same moment           leaveOrganization x 2
 *   D6  one Admin leaves as the other deletes their account, at the same moment
 *   D7  the two Admins each move THEMSELVES to Member at the same moment
 *
 * The right answer, the same for each: the press is refused in words, and the club still has somebody who
 * runs it. The WORDS are the Golf Product Lead's (ruling of 22 Dec 2026, question 5), exact for D1-D4: refuse,
 * never promote, and name the way out (make somebody else a Commissioner first). Two Admins each lowering the OTHER at the same moment is a control (G7): main holds it whichever
 * way the presses fall. D7 is red on main whenever the two presses do not overlap (the rule counts no Admins),
 * and may pass a run in which every race overlaps, because Postgres's Serializable check then refuses one.
 * Leaving and deleting an account read no seat but their own, so D5 and D6 are not held at all.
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
import { setOrganizationMemberRole, removeOrganizationMember, leaveOrganization } from "@/app/actions/organization";
import { deleteMyAccount } from "@/app/actions/account";

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-d19m";
const at = (who: string) => `${TAG}.${who}@example.invalid`;
/** Invented people: two Admins and a Member. */
const NAMES: Record<string, string> = { a: "Ada Quennell", b: "Bram Oxley-Hart", m: "Mina Strand" };
let clubId = "";
let eventId = "";
const ids: Record<string, string> = {};
const jars: Record<string, Map<string, string>> = {};
const as = <T>(who: string, f: () => Promise<T>) => als.run(jars[who], f);

async function cleanup() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** The person, signed in and in the club's tournament — made again if a door before deleted their account. */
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

/** What deleting one's account came to: it redirects to the front page when it deletes. */
const deleting = (who: string) =>
  as(who, () => deleteMyAccount(at(who))).then(
    (r) => ({ ok: false as const, error: r.error }),
    (e: unknown) => {
      if (/REDIRECT/.test(String(e))) return { ok: true as const, error: "" };
      throw e;
    },
  );

/**
 * The words for each door (the Golf Product Lead's ruling, 22 Dec 2026, question 5: refuse, never promote; the way
 * out is to make somebody else a Commissioner first). A curly apostrophe reads as a straight one.
 */
const OWN_ROW =
  "You are this club's only Admin and it has no Commissioner, so nobody would be left to run it. Make somebody else a Commissioner first.";
const LEAVE = "You are this club's only Admin and it has no Commissioner. Make somebody else a Commissioner first.";
const deleteWords = (club: string) =>
  `You're the only Admin of ${club}, and it has no Commissioner. Make somebody a Commissioner of it in Staff & access first — otherwise nobody could run it.`;

function refusedInWords(r: { ok: boolean; error?: string }, door: string, words: string) {
  expect(r.ok, `${door}: the last Admin of a club with no Commissioner got out, and nobody can run the club now`).toBe(false);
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
  for (const who of ["a", "b", "m"]) await ensure(who);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("D19-LAST-ADMIN: the last Admin of a club with no Commissioner is kept (expected red on main)", () => {
  it("D1 the only Admin moves themselves to Member: refused, still an Admin", async () => {
    await seats({ a: "admin", m: "member" });
    const r = await as("a", async () => setOrganizationMemberRole(await seatId("a"), "member"));
    refusedInWords(r, "Staff & access, own role to Member", OWN_ROW);
    expect((await seatOf("a"))?.role).toBe("admin");
    expect(await runners()).toBe(1);
  });

  it("D2 the only Admin removes themselves: refused, still on the staff", async () => {
    await seats({ a: "admin", m: "member" });
    const r = await as("a", async () => removeOrganizationMember(await seatId("a")));
    refusedInWords(r, "Staff & access, remove self", OWN_ROW);
    expect((await seatOf("a"))?.role).toBe("admin");
  });

  it("D3 the only Admin leaves the club: refused, still on the staff", async () => {
    await seats({ a: "admin", m: "member" });
    const r = await as("a", () => leaveOrganization(clubId));
    refusedInWords(r, "Your account, leave the club", LEAVE);
    expect((await seatOf("a"))?.role).toBe("admin");
  });

  it("D4 the only Admin deletes their account: refused, the account and the seat are still there", async () => {
    await seats({ a: "admin", m: "member" });
    const r = await deleting("a");
    refusedInWords(r, "Your account, delete account", deleteWords(`${TAG} club`));
    expect(await prisma.user.count({ where: { email: at("a") } }), "the only Admin's account was deleted").toBe(1);
    expect(await runners()).toBe(1);
  });

  it("D5 the two Admins leave at the same moment: exactly one gets out, the club keeps an Admin (10 races)", async () => {
    for (let i = 0; i < 10; i++) {
      await seats({ a: "admin", b: "admin", m: "member" });
      const results = await Promise.all([as("a", () => leaveOrganization(clubId)), as("b", () => leaveOrganization(clubId))]);
      expect(await runners(), `race ${i}: both Admins left and nobody can run the club`).toBeGreaterThanOrEqual(1);
      expect(results.filter((r) => r.ok).length, `race ${i}: exactly one gets out`).toBe(1);
    }
  });

  it("D6 one Admin leaves as the other deletes their account, at the same moment: the club keeps an Admin (10 races)", async () => {
    for (let i = 0; i < 10; i++) {
      await ensure("b");
      await seats({ a: "admin", b: "admin", m: "member" });
      const results = await Promise.all([as("a", () => leaveOrganization(clubId)), deleting("b")]);
      expect(await runners(), `race ${i}: one left, one deleted their account, and nobody can run the club`).toBeGreaterThanOrEqual(1);
      expect(results.filter((r) => r.ok).length, `race ${i}: exactly one gets out`).toBe(1);
    }
  });

  it("D7 the two Admins each move THEMSELVES to Member at the same moment: the club keeps an Admin (10 races)", async () => {
    for (let i = 0; i < 10; i++) {
      await seats({ a: "admin", b: "admin", m: "member" });
      const [sa, sb] = [await seatId("a"), await seatId("b")];
      const results = await Promise.all([as("a", () => setOrganizationMemberRole(sa, "member")), as("b", () => setOrganizationMemberRole(sb, "member"))]);
      expect(await runners(), `race ${i}: both Admins moved down and nobody can run the club`).toBeGreaterThanOrEqual(1);
      expect(results.filter((r) => r.ok).length, `race ${i}: exactly one moves down`).toBe(1);
    }
  });
});

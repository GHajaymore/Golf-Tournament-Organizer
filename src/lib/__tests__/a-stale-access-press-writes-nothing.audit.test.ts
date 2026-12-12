import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A STALE ACCESS SCREEN WRITES NOTHING (B184).
 *
 * `addAccount`, `setAccountRole` and `removeAccount` took the tournament only from the session. A person REMOVED
 * from tournament X whose active-event cookie still names X is resolved to another tournament they can reach
 * (`auth.ts`); if they are Admin there, an "Add account" press on X's stale screen passed the gate and added
 * somebody to THAT other tournament with ok: true. Now each press says which tournament its screen shows, and
 * the action refuses, in one sentence that names nothing, when that is not the one the session resolves to.
 *
 * The cookie is real (the session is read as production reads it); the caller is Admin on X and on Y, and is
 * then removed from X. A control: the same caller on their own tournament still gets what they pressed.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stale-access-press-writes-nothing.audit.test.ts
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
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
vi.mock("@/lib/email", () => ({
  sendStaffInviteEmail: async () => ({ ok: true }),
  sendPasswordResetEmail: async () => ({ ok: true }),
  emailConfig: () => ({ configured: false, sandboxSender: false, problem: null }),
}));

import { sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { OTHER_EVENT_WORDS } from "@/lib/domain/shown-event";
import { addAccount, setAccountRole, removeAccount } from "@/app/actions/tournament";

const prisma = new PrismaClient();
const MARK = `zz-b184-${process.pid}`;
const at = (who: string) => `${MARK}-${who}@example.invalid`;
const STALE_WORDS = OTHER_EVENT_WORDS;

let orgId = "";
let eventX = "";
let eventY = "";
let callerId = "";
let bystanderOnY = "";

const cookiesNaming = (eventId: string) => {
  jar.clear();
  jar.set("ng_session", sign(sessionValue(callerId)));
  jar.set("ng_active_event", sign(eventId));
};
const people = (eventId: string) => prisma.account.findMany({ where: { eventId }, select: { email: true, role: true }, orderBy: { email: "asc" } });

beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } });
  orgId = org.id;
  const make = async (name: string) =>
    (
      await prisma.event.create({
        data: { organizationId: orgId, name: `${MARK} ${name}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${name}` },
      })
    ).id;
  eventX = await make("X");
  eventY = await make("Y");
  callerId = (await prisma.user.create({ data: { email: at("caller"), name: "Zz Caller", emailVerifiedAt: new Date() } })).id;
  await prisma.account.create({ data: { eventId: eventX, email: at("caller"), name: "Zz Caller", role: "admin" } });
  await prisma.account.create({ data: { eventId: eventY, email: at("caller"), name: "Zz Caller", role: "admin" } });
  // A second Organizer on X so that nothing is refused for being the last one; and somebody on Y for the
  // role and removal presses to aim at.
  await prisma.account.create({ data: { eventId: eventX, email: at("other-admin"), name: "Zz Other", role: "admin" } });
  bystanderOnY = (await prisma.account.create({ data: { eventId: eventY, email: at("bystander"), name: "Zz Bystander", role: "player" } })).id;
});

afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: MARK } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("a stale Access screen", () => {
  it("CONTROL: on their own tournament the caller adds, changes and removes", async () => {
    cookiesNaming(eventY);
    expect(await addAccount(eventY, "Zz Newcomer", at("newcomer"), "player")).toEqual({ ok: true });
    const added = await prisma.account.findFirstOrThrow({ where: { eventId: eventY, email: at("newcomer") } });
    expect(await setAccountRole(eventY, added.id, "assistant")).toEqual({ ok: true });
    expect((await prisma.account.findFirstOrThrow({ where: { id: added.id } })).role).toBe("assistant");
    expect(await removeAccount(eventY, added.id)).toEqual({ ok: true });
    expect(await prisma.account.count({ where: { id: added.id } })).toBe(0);
  });

  it("a person removed from X, whose cookie still names X, is refused on all three presses and nothing is written to either tournament", async () => {
    cookiesNaming(eventX);
    // Removed from X (their cookie is not changed): the session now resolves to Y, where they are Admin.
    await prisma.account.deleteMany({ where: { eventId: eventX, email: at("caller") } });
    const before = { x: await people(eventX), y: await people(eventY) };

    const added = await addAccount(eventX, "Zz Intruder", at("intruder"), "player");
    expect(added, "a stale Add account press was answered").toEqual({ ok: false, error: STALE_WORDS });

    const roled = await setAccountRole(eventX, bystanderOnY, "assistant");
    expect(roled).toEqual({ ok: false, error: STALE_WORDS });

    const removed = await removeAccount(eventX, bystanderOnY);
    expect(removed).toEqual({ ok: false, error: STALE_WORDS });

    expect(await people(eventX), "a row was written to X").toEqual(before.x);
    expect(await people(eventY), "a row was written to Y, which the screen did not show").toEqual(before.y);
    expect((await prisma.account.findFirstOrThrow({ where: { id: bystanderOnY } })).role).toBe("player");
  });

  it("the refusal names no id, club or tournament, and a missing or non-string id is refused the same way", async () => {
    cookiesNaming(eventX);
    for (const bad of ["", undefined, null, 7, { id: eventY }] as unknown as string[]) {
      const said = await addAccount(bad, "Zz Intruder", at("intruder"), "player");
      expect(said).toEqual({ ok: false, error: STALE_WORDS });
    }
    expect(STALE_WORDS).not.toContain(eventX);
    expect(STALE_WORDS).not.toContain(eventY);
    expect(STALE_WORDS).not.toContain(MARK);
    expect(await prisma.account.count({ where: { email: at("intruder") } })).toBe(0);
  });
});

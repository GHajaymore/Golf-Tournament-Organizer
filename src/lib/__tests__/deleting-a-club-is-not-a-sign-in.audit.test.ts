import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * DELETING A CLUB IS NOT SIGNING IN. The press writes the session cookie again, so that no cookie still points at a tournament
 * that has gone. The sign-in it writes is the one the person already had: 180 days still end 180 days from the day they
 * signed in, and the thirty days from the day their cookie was issued. They were the club's owner, and are nobody's staff
 * afterwards, so what they hold then is a player's.
 *
 * Against real rows, with the clock the test's own (`Date` only). `a-player-stays-signed-in.audit.test.ts` holds the rest.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Held = { value: string; maxAge: number | null };
const jar = vi.hoisted(() => new Map<string, Held>());
vi.hoisted(() => {
  for (const name of ["VERCEL", "VERCEL_ENV", "SIGNINS", "SIGNIN_ALLOW_EMAILS", "OWNER_EMAILS"]) delete process.env[name];
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const held = jar.get(name);
      return held === undefined ? undefined : { name, value: held.value };
    },
    set: (name: string, value: string, options: { maxAge?: number } = {}) => void jar.set(name, { value, maxAge: options.maxAge ?? null }),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers({ "user-agent": "zz-club-gone" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

import { createSession, getSession, renewSession, setActiveEvent } from "@/lib/auth";
import { deleteClub } from "@/app/actions/club-deletion";

const prisma = new PrismaClient();
const STEM = "zz-club-gone";
const MARK = `${STEM}-${process.pid}`;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The day somebody signs in. Any day will do; not one the clocks change on. */
const SIGNED_IN = new Date("2026-11-10T09:00:00Z").getTime();
const at = (afterSigningIn: number) => vi.setSystemTime(new Date(SIGNED_IN + afterSigningIn));
let made = 0;

const whoIsIn = async () => (await getSession())?.userId ?? null;

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

/** Somebody who signed in as a player on day 0, and has visited since. */
async function signedInSince(days: readonly number[]) {
  const person = await prisma.user.create({
    data: { email: `${MARK}-${++made}@example.invalid`, name: "Zz Somebody", password: "x:unusable", emailVerifiedAt: new Date(SIGNED_IN - DAY) },
    select: { id: true, email: true },
  });
  jar.clear();
  at(0);
  expect(await createSession(person.id), "CONTROL: the sign-in itself failed").toBe(true);
  for (const day of days) {
    at(day * DAY);
    expect(await renewSession(), `CONTROL: not renewed on day ${day}`).toBe(true);
  }
  return person;
}

/** They start a club, open its tournament, and delete the club again. */
async function startsAndDeletesAClub(person: { id: string }) {
  const name = `${MARK} Club ${made}`;
  const club = await prisma.organization.create({ data: { name, kind: "club", members: { create: { userId: person.id, role: "owner" } } } });
  const event = await prisma.event.create({
    data: { organizationId: club.id, name: `${MARK} ${made}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${made}` },
  });
  await setActiveEvent(event.id);
  expect((await getSession())?.eventId, "CONTROL: the club's tournament is not the one open").toBe(event.id);
  await expect(deleteClub(name)).rejects.toThrow("REDIRECT /choose");
  expect(await prisma.organization.count({ where: { id: club.id } }), "CONTROL: the club is still there").toBe(0);
}

beforeAll(sweep);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(async () => {
  try {
    await sweep();
  } finally {
    await prisma.$disconnect();
  }
});

describe("somebody who deletes their club", () => {
  it("is still signed in, with no tournament open, and on a browser told to keep a player's sign-in", async () => {
    const person = await signedInSince([]);
    at(MINUTE);
    await startsAndDeletesAClub(person);
    expect(await whoIsIn()).toBe(person.id);
    expect(jar.has("ng_active_event")).toBe(false);
    expect(jar.get("ng_session")?.maxAge).toBe(30 * 24 * 60 * 60);
  });

  it("is asked to sign in 180 days from the day they signed in, not from the day the club went", async () => {
    const person = await signedInSince([25, 50, 75, 100, 125, 150, 175]);
    at(176 * DAY);
    await startsAndDeletesAClub(person);
    at(180 * DAY - 5 * MINUTE);
    expect(await whoIsIn()).toBe(person.id);
    at(180 * DAY + 5 * MINUTE);
    expect(await whoIsIn()).toBeNull();
  });

  it("holds a sign-in no newer than the one they had", async () => {
    const person = await signedInSince([]);
    at(5 * DAY);
    await startsAndDeletesAClub(person);
    at(30 * DAY - MINUTE);
    expect(await whoIsIn()).toBe(person.id);
    at(30 * DAY + MINUTE);
    expect(await whoIsIn()).toBeNull();
  });

  it("and a browser that holds none of theirs is given none", async () => {
    const person = await signedInSince([]);
    jar.clear();
    expect(await createSession(person.id, { carryOn: true })).toBe(false);
    expect(jar.size).toBe(0);
    // CONTROL: a sign-in is given to the same person on the same browser.
    expect(await createSession(person.id)).toBe(true);
  });
});

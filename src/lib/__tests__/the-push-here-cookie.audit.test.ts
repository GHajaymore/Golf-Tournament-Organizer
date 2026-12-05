import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE `ng_push_here` COOKIE, PINNED (B47 part 5; condition C2 of the #1409 QA gate).
 *
 * The save leaves this browser's push endpoint's FINGERPRINT in a cookie, so Sign out can forget the device
 * without asking the browser. What it is set with is the whole of its safety:
 *
 *   httpOnly       no script on the page reads it
 *   sameSite lax   not sent on another site's cross-site POST
 *   secure         never over plain HTTP where the server marks cookies Secure (`SECURE_COOKIES`, forced on here)
 *   path "/"       sent with every sign-out door (the player app, /account, /choose)
 *   the value      a SHA-256 fingerprint in hex, never the endpoint (the device's secret address)
 *
 * and BOTH sign-outs let go of it, so the next person on the browser inherits nothing remembered.
 * Against real rows, through the real save. Fixtures: `zz-push-here` users with `@example.invalid` addresses and
 * `push.example.invalid` endpoints, deleted in `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-push-here-cookie.audit.test.ts
 */

type Options = Record<string, unknown>;
const jar = vi.hoisted(() => new Map<string, { value: string; options: Options }>());
const went = vi.hoisted(() => ({ to: "" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    set: (name: string, value: string, options: Options = {}) => void jar.set(name, { value, options }),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    went.to = to;
  },
}));
// As in production: the server marks its cookies Secure (a test run is not production, so it is forced here).
vi.mock("@/lib/secure-cookies", () => ({ SECURE_COOKIES: true, cookiesAreSecure: () => true }));

import { sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { signOutAction, signOutEverywhereAction } from "@/app/actions/auth";
import { savePushSubscription } from "@/app/actions/push";
import { clearRateLimit } from "@/lib/rate-limit";
import { PUSH_HERE_COOKIE, pushDeviceBudgetKey } from "@/lib/services/push";
import { endpointFingerprint } from "@/lib/domain/push-device";

const prisma = new PrismaClient();
const MARK = `zz-push-here-${process.pid}`;
const EMAIL = `${MARK}@example.invalid`;
const PHONE = `https://push.example.invalid/${MARK}/phone`;
const KEYS = { p256dh: "zz-k", auth: "zz-a" };
let cookie = "";

const signedIn = () => {
  jar.clear();
  jar.set("ng_session", { value: cookie, options: {} });
  went.to = "";
};

beforeAll(async () => {
  const user = await prisma.user.create({ data: { email: EMAIL, name: "Zz Pushhere", password: "x:unusable", emailVerifiedAt: new Date() } });
  cookie = sign(sessionValue(user.id, new Date(Date.now() - 60_000)));
});

beforeEach(async () => {
  // Sign out everywhere ends every earlier cookie: each test starts signed in, with a full budget and no row.
  await prisma.user.updateMany({ where: { email: EMAIL }, data: { sessionsValidFrom: null } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: MARK } } });
  await clearRateLimit("push-device", pushDeviceBudgetKey({ email: EMAIL, guest: null }));
});

afterAll(async () => {
  try {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: MARK } } });
    await clearRateLimit("push-device", pushDeviceBudgetKey({ email: EMAIL, guest: null })).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

async function turnOnHere() {
  signedIn();
  expect((await savePushSubscription({ endpoint: PHONE, keys: KEYS })).ok).toBe(true);
  const set = jar.get(PUSH_HERE_COOKIE);
  expect(set, "the save left no cookie for the sign-out to find").toBeDefined();
  return set!;
}

describe("the ng_push_here cookie", () => {
  it("is httpOnly, sameSite lax, secure, path /, kept 400 days", async () => {
    const { options } = await turnOnHere();
    expect(options.httpOnly, "a script on the page can read the cookie").toBe(true);
    expect(options.sameSite, "sameSite is not lax").toBe("lax");
    expect(options.secure, "the cookie can travel over plain HTTP where the server marks cookies Secure").toBe(true);
    expect(options.path, "the cookie is not sent with every sign-out door").toBe("/");
    expect(options.maxAge).toBe(400 * 24 * 60 * 60);
  });

  it("holds the endpoint's SHA-256 fingerprint in hex, never the endpoint", async () => {
    const { value } = await turnOnHere();
    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(value).toBe(await endpointFingerprint(PHONE));
    expect(value, "the cookie carries the device's secret address").not.toContain("push.example.invalid");
  });

  it("Sign out lets go of it", async () => {
    await turnOnHere();
    await signOutAction("");
    expect(went.to).toBe("/");
    expect(jar.has(PUSH_HERE_COOKIE), "Sign out left the remembered device for the next person on this browser").toBe(false);
  });

  it("Sign out everywhere lets go of it", async () => {
    await turnOnHere();
    await signOutEverywhereAction();
    expect(went.to).toBe("/");
    expect(jar.has(PUSH_HERE_COOKIE), "Sign out everywhere left the remembered device for the next person on this browser").toBe(false);
  });
});

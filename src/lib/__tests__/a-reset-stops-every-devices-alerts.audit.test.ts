import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * A PASSWORD RESET STOPS EVERY DEVICE'S ALERTS (2026-12-18).
 *
 * A reset ends every earlier sign-in (`a-reset-ends-every-earlier-sign-in`), and
 * Sign out everywhere also forgets every device's alerts. A reset now does both.
 * Against real rows:
 *
 *   the person's two phones   no longer sent to after the reset
 *   somebody else's phone     untouched
 *   the earlier sign-in       could save alerts before (the control), cannot after
 *   a link that has expired   changes nothing
 *
 * Fixtures: `zz-reset-push` people at `@example.invalid` with
 * `push.example.invalid` endpoints, deleted in a `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-reset-stops-every-devices-alerts.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
const went = vi.hoisted(() => ({ to: "" }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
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

import { hashPassword, sign } from "@/lib/auth";
import { sessionValue } from "@/lib/domain/session-token";
import { resetPassword } from "@/app/actions/auth";
import { savePushSubscription } from "@/app/actions/push";

const prisma = new PrismaClient();
const MARK = `zz-reset-push-${process.pid}`;
const EMAIL = `${MARK}@example.invalid`;
const OTHER = `${MARK}-other@example.invalid`;
const NEW_PASSWORD = "a-new-Dogleg-48-pass";
const EARLIER_PHONE = `https://push.example.invalid/${MARK}/earlier`;
const OWN_PHONE = `https://push.example.invalid/${MARK}/own`;
const OTHERS_PHONE = `https://push.example.invalid/${MARK}/others`;
const KEYS = { p256dh: "zz-key", auth: "zz-auth" };

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const tokens = { good: randomBytes(16).toString("hex"), expired: randomBytes(16).toString("hex") };
/** Whose alerts each phone of this test carries. */
const alertsOn = async () =>
  Object.fromEntries(
    (await prisma.pushSubscription.findMany({ where: { endpoint: { contains: MARK } }, select: { endpoint: true, email: true } })).map((r) => [r.endpoint, r.email]),
  );
const EVERYBODYS = { [EARLIER_PHONE]: EMAIL, [OWN_PHONE]: EMAIL, [OTHERS_PHONE]: OTHER };

let earlierSignIn = "";
/** Turn alerts on from the phone that signed in two minutes before the test. */
const turnOnFromTheEarlierPhone = () => {
  jar.clear();
  jar.set("ng_session", earlierSignIn);
  return savePushSubscription({ endpoint: EARLIER_PHONE, keys: KEYS });
};

async function cleanup() {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: MARK } } });
  await prisma.rateLimitHit.deleteMany({ where: { key: { contains: MARK } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
}

beforeAll(async () => {
  await cleanup();
  const user = await prisma.user.create({
    data: { email: EMAIL, name: "Zz Resetpush", password: hashPassword("the-old-Hazard-62-pass"), emailVerifiedAt: new Date() },
  });
  await prisma.user.create({ data: { email: OTHER, name: "Zz Otherpush", password: "x:unusable", emailVerifiedAt: new Date() } });
  earlierSignIn = sign(sessionValue(user.id, new Date(Date.now() - 120_000)));
  await prisma.passwordResetToken.createMany({
    data: [
      { userId: user.id, tokenHash: hashToken(tokens.good), expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
      { userId: user.id, tokenHash: hashToken(tokens.expired), expiresAt: new Date(Date.now() - 60 * 1000) },
    ],
  });
  await prisma.pushSubscription.createMany({
    data: [
      { endpoint: OWN_PHONE, ...KEYS, email: EMAIL },
      { endpoint: OTHERS_PHONE, ...KEYS, email: OTHER },
    ],
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("resetting a password", () => {
  it("CONTROL: before it, the earlier sign-in turns its alerts on, and all three phones carry them", async () => {
    // Otherwise "refused" and "gone" below prove nothing about the reset.
    expect(await turnOnFromTheEarlierPhone()).toEqual({ ok: true });
    expect(await alertsOn()).toEqual(EVERYBODYS);
  });

  it("CONTROL: a link that has expired changes nobody's alerts", async () => {
    jar.clear();
    expect((await resetPassword(tokens.expired, NEW_PASSWORD)).ok).toBe(false);
    expect(await alertsOn()).toEqual(EVERYBODYS);
  });

  it("stops the alerts on every one of the person's phones, and on nobody else's", async () => {
    jar.clear();
    went.to = "";
    await resetPassword(tokens.good, NEW_PASSWORD);
    expect(went.to, "the reset did not complete").toBe("/choose");
    expect(await alertsOn()).toEqual({ [OTHERS_PHONE]: OTHER });
  });

  it("and the earlier sign-in cannot turn them on again", async () => {
    expect(await turnOnFromTheEarlierPhone()).toEqual({ ok: false, error: "Not signed in." });
    expect(await alertsOn()).toEqual({ [OTHERS_PHONE]: OTHER });
  });
});

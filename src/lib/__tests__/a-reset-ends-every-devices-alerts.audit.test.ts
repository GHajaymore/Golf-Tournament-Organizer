import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * A PASSWORD RESET ENDS EVERY DEVICE'S ALERTS (B47 part 1, 2026-12-05).
 *
 * A reset already ends every earlier sign-in (`a-reset-ends-every-earlier-sign-in`),
 * but it left the person's push subscriptions standing, so a lost or stolen
 * phone went on receiving their tee times and "play is suspended" after the
 * reset that was meant to shut it out. Sign out everywhere already forgot
 * them; a reset now does too. Against real rows:
 *
 *   the person's two phones   gone after the reset
 *   somebody else's phone     untouched
 *   the old phone's cookie    cannot save a subscription again afterwards —
 *                             the reason the rows go AFTER the password is written
 *
 * Fixtures: `zz-reset-push` users with `@example.invalid` addresses and
 * `push.example.invalid` endpoints, deleted in `finally`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-reset-ends-every-devices-alerts.audit.test.ts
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
/** The person's phone that went missing, their own other phone, and somebody else's phone. */
const LOST = `https://push.example.invalid/${MARK}/lost`;
const KEPT = `https://push.example.invalid/${MARK}/kept`;
const OTHERS = `https://push.example.invalid/${MARK}/others`;

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const token = randomBytes(16).toString("hex");
const holders = async () =>
  Object.fromEntries(
    (await prisma.pushSubscription.findMany({ where: { endpoint: { contains: MARK } }, select: { endpoint: true, email: true } })).map((r) => [
      r.endpoint,
      r.email,
    ]),
  );

let lostPhoneCookie = "";

beforeAll(async () => {
  const user = await prisma.user.create({
    data: { email: EMAIL, name: "Zz Resetpush", password: hashPassword("the-old-Hazard-62-pass"), emailVerifiedAt: new Date() },
  });
  await prisma.user.create({ data: { email: OTHER, name: "Zz Otherpush", password: "x:unusable", emailVerifiedAt: new Date() } });
  // Signed in on the lost phone two minutes ago.
  lostPhoneCookie = sign(sessionValue(user.id, new Date(Date.now() - 120_000)));
  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
  });
  await prisma.pushSubscription.createMany({
    data: [
      { endpoint: LOST, p256dh: "zz-key", auth: "zz-auth", email: EMAIL },
      { endpoint: KEPT, p256dh: "zz-key", auth: "zz-auth", email: EMAIL },
      { endpoint: OTHERS, p256dh: "zz-key", auth: "zz-auth", email: OTHER },
    ],
  });
});

afterAll(async () => {
  try {
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { contains: MARK } } });
    await prisma.rateLimitHit.deleteMany({ where: { key: { contains: MARK } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { email: { startsWith: MARK } } });
  } finally {
    await prisma.$disconnect();
  }
});

describe("resetting a password", () => {
  it("CONTROL: before the reset, both of the person's phones and the other person's phone carry alerts", async () => {
    // Otherwise "they are gone" below proves nothing about the reset.
    expect(await holders()).toEqual({ [LOST]: EMAIL, [KEPT]: EMAIL, [OTHERS]: OTHER });
  });

  it("ends the alerts on every one of the person's devices, and nobody else's", async () => {
    jar.clear();
    went.to = "";
    await resetPassword(token, NEW_PASSWORD);
    expect(went.to, "the reset did not complete").toBe("/choose");
    expect(await holders(), "a phone of theirs still receives their alerts after the reset — or somebody else's went with it").toEqual({
      [OTHERS]: OTHER,
    });
  });

  it("and the lost phone cannot put its alerts back with the session it held", async () => {
    jar.clear();
    jar.set("ng_session", lostPhoneCookie);
    const again = await savePushSubscription({ endpoint: LOST, keys: { p256dh: "zz-key", auth: "zz-auth" } });
    expect(again.ok, "the phone shut out by the reset saved a subscription again").toBe(false);
    expect(await holders()).toEqual({ [OTHERS]: OTHER });
  });
});

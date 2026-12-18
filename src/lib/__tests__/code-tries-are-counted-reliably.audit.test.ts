import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * EMAILED CODES: tries are counted reliably, and "Send a new code" sends one. Against real rows.
 *
 *   1  a day's twenty tries on one address are twenty, one after another or all at once, for each
 *      kind of code that has its own day
 *   2  "Send a new code" sends one to somebody whose address is proved and who has no password yet
 *      (they proved it by entering a tournament), and the code works; every address is answered alike,
 *      in about the time a send takes
 *   3  "Send a new code" counts against the connection, as every other way of sending a code does
 *
 * Each browser is its own cookie jar (AsyncLocalStorage), so several can really act at once.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Browser = { jar: Map<string, string>; ip: string };
const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Browser>());
const went = vi.hoisted(() => ({ to: "" }));
const mail = vi.hoisted(() => ({ codes: [] as Array<{ to: string; code: string; purpose: string }> }));
const compared = vi.hoisted(() => ({ count: 0 }));

vi.mock("next/headers", () => ({
  cookies: async () => {
    const { jar } = als.getStore()!;
    return {
      get: (name: string) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    };
  },
  headers: async () => new Headers({ "user-agent": "zz-code-tries", "x-forwarded-for": als.getStore()!.ip }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => void (went.to = to) }));
vi.mock("@/lib/email", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/email")>();
  return {
    ...real,
    sendEmailCodeEmail: async (to: string, code: string, purpose: string) => {
      mail.codes.push({ to, code, purpose });
      return { ok: true };
    },
    sendNewSignInEmail: async () => ({ ok: true }),
  };
});
// The real comparison, counted: how many typed codes were ever held against the right one.
vi.mock("@/lib/domain/email-code-hash", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/domain/email-code-hash")>();
  return {
    ...real,
    sameCodeHash: (a: string, b: string) => {
      compared.count += 1;
      return real.sameCodeHash(a, b);
    },
  };
});

import { hashPassword, verifyPasswordHash } from "@/lib/auth";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import { hashBrowserValue, hashEmailCode, newBrowserValue } from "@/lib/domain/email-code-hash";
import { clientKeyFor } from "@/lib/rate-limit";
import { checkEmailCode } from "@/lib/services/email-code";
import { claimPassword, resendEmailCode, verifyEmailCode } from "@/app/actions/auth";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();

const prisma = new PrismaClient();

const STEM = "zz-code-tries";
const MARK = `${STEM}-${process.pid}`;
const at = (who: string) => `${MARK}-${who}@example.invalid`;
const PASSWORD = "seven-Iron-into-the-wind";
const RIGHT = "482913";
const WRONG = "100001";
const { refusal } = EMAIL_CODE_WORDS;
/** The day's tries and one code's tries, as the panel settled them: written here, not read from the code under test. */
const DAY = 20;
const PER_CODE = 5;
const IP = { tries: "203.0.113.41", resend: "203.0.113.42", busy: "203.0.113.43", other: "203.0.113.44" };

const newBrowser = (ip: string): Browser => ({ jar: new Map(), ip });
const as = <T>(browser: Browser, f: () => Promise<T>) => als.run(browser, f);
const codesTo = (to: string) => mail.codes.filter((m) => m.to === to);
const counted: string[] = [];

/** Every count this file made on the limiter, whichever quarter-hour it fell in. */
async function clearLimiter() {
  const ends = [...counted, at("invited"), at("has-one-set"), at("nobody")].map((a) => createHash("sha256").update(a).digest("hex"));
  for (const hash of ends) await prisma.rateLimitHit.deleteMany({ where: { key: { contains: hash } } });
  for (const ip of Object.values(IP)) {
    const key = clientKeyFor("code-send-client", ip, Date.now());
    await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: key.slice(0, key.lastIndexOf(":") + 1) } } });
  }
}

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

/** Somebody with a good code waiting in each of `purposes.length` browsers, one of each kind named. */
async function withCodesIn(who: string, purposes: string[]) {
  const user = await prisma.user.create({ data: { email: at(who), name: `Zz ${who}`, password: "" } });
  const browsers: Browser[] = [];
  for (const purpose of purposes) {
    const browser = newBrowser(IP.tries);
    const value = newBrowserValue();
    browser.jar.set("ng_code_browser", value);
    await prisma.emailCode.create({
      data: {
        userId: user.id,
        codeHash: hashEmailCode(user.id, RIGHT),
        browserHash: hashBrowserValue(value),
        purpose,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      },
    });
    browsers.push(browser);
  }
  return { userId: user.id, browsers };
}

beforeAll(async () => {
  await sweep();
  await clearLimiter();
  const org = await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${MARK} Open`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${MARK}-tok`,
    },
  });
  // Entered the tournament with a code from their inbox: the address is proved, and no password was ever set.
  await prisma.user.create({ data: { email: at("invited"), name: "Zz Invited", password: "", emailVerifiedAt: new Date() } });
  await prisma.account.create({ data: { eventId: event.id, email: at("invited"), name: "Zz Invited", role: "player" } });
  await prisma.user.create({
    data: { email: at("has-one-set"), name: "Zz Has", password: hashPassword(PASSWORD), emailVerifiedAt: new Date() },
  });
});

afterAll(async () => {
  try {
    await clearLimiter();
    await sweep();
  } finally {
    await prisma.$disconnect();
  }
});

/** Each kind of code that has its own day of tries, and what it is made of. */
const KINDS: Array<[string, string[]]> = [
  ["entry", ["entry"]],
  ["asked", ["asked"]],
  ["sign-up, claim and new-device together", ["signup", "claim", "device"]],
];

describe("1: a day's tries on one address are counted reliably", () => {
  for (const [name, mix] of KINDS) {
    const six = Array.from({ length: 6 }, (_, i) => mix[i % mix.length]);
    const key = mix.join("-");

    it(`${name}: thirty tries at the same moment from six browsers, and no more than twenty are compared`, async () => {
      const { userId, browsers } = await withCodesIn(`together-${key}`, six);
      compared.count = 0;
      const answers = await Promise.all(
        browsers.flatMap((browser) => Array.from({ length: PER_CODE }, () => as(browser, () => checkEmailCode(at(`together-${key}`), WRONG)))),
      );
      expect(answers).toHaveLength(30);
      expect(answers.filter((a) => a.ok)).toEqual([]);
      expect(compared.count).toBeLessThanOrEqual(DAY);
      // Every one that was not compared was told the day is spent, and nothing else.
      const today = answers.filter((a) => !a.ok && a.error === refusal.today).length;
      expect(today).toBe(30 - compared.count);
      // The tries were really made and counted: the day is spent, so the next one is refused too.
      const spent = await prisma.emailCode.aggregate({ where: { userId }, _sum: { attempts: true } });
      expect(spent._sum.attempts ?? 0).toBeGreaterThanOrEqual(DAY);
    });

    it(`${name}: one after another, exactly twenty are compared and the next is refused, right or wrong`, async () => {
      const who = `in-turn-${key}`;
      const { userId, browsers } = await withCodesIn(who, six);
      compared.count = 0;
      for (const browser of browsers.slice(0, DAY / PER_CODE)) {
        for (let i = 1; i <= PER_CODE; i++) {
          const answer = await as(browser, () => checkEmailCode(at(who), WRONG));
          expect(answer).toEqual({ ok: false, error: i < PER_CODE ? refusal.wrong : refusal["too-many"] });
        }
      }
      expect(compared.count).toBe(DAY);
      expect(await as(browsers[4], () => checkEmailCode(at(who), RIGHT))).toEqual({ ok: false, error: refusal.today });
      expect(compared.count).toBe(DAY);
      // Refused before it was counted, so that code keeps all its tries.
      const untouched = await prisma.emailCode.findFirstOrThrow({
        where: { userId, browserHash: hashBrowserValue(browsers[4].jar.get("ng_code_browser")!) },
      });
      expect([untouched.attempts, untouched.usedAt]).toEqual([0, null]);
    });

    it(`${name}: the right code on the twentieth try still works`, async () => {
      const who = `twentieth-${key}`;
      const { browsers } = await withCodesIn(who, six);
      for (let i = 0; i < DAY - 1; i++) {
        await as(browsers[Math.floor(i / PER_CODE)], () => checkEmailCode(at(who), WRONG));
      }
      expect(await as(browsers[4], () => checkEmailCode(at(who), RIGHT))).toMatchObject({ ok: true });
    });
  }
});

describe("2: Send a new code sends one", () => {
  it("an address proved by an entry, with no password yet: the second code arrives, sets the password and signs in", async () => {
    const email = at("invited");
    const browser = newBrowser(IP.resend);
    expect(await as(browser, () => claimPassword(email, PASSWORD))).toEqual({ ok: false, needsCode: true });
    expect(codesTo(email).map((m) => m.purpose)).toEqual(["claim"]);

    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email).map((m) => m.purpose)).toEqual(["claim", "claim"]);

    went.to = "";
    await as(browser, () => verifyEmailCode(email, codesTo(email)[1].code));
    expect(went.to).not.toBe("");
    expect(browser.jar.get("ng_session") ?? "").not.toBe("");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(verifyPasswordHash(PASSWORD, user.password)).toBe(true);
  });

  it("an address nobody has used, and one that has its password, are answered the same, in about the time a send takes, and sent nothing", async () => {
    const unknown = newBrowser(IP.resend);
    let began = performance.now();
    expect(await as(unknown, () => resendEmailCode(at("nobody")))).toEqual({ ok: true });
    expect(performance.now() - began).toBeGreaterThanOrEqual(280);
    expect(codesTo(at("nobody"))).toEqual([]);

    // An old claim still on this browser must not replace the password they have set since.
    const email = at("has-one-set");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    const browser = newBrowser(IP.resend);
    const value = newBrowserValue();
    browser.jar.set("ng_code_browser", value);
    await prisma.emailCode.create({
      data: {
        userId: user.id,
        codeHash: hashEmailCode(user.id, RIGHT),
        browserHash: hashBrowserValue(value),
        purpose: "claim",
        pending: { passwordHash: hashPassword("an-older-Choice-of-mine") },
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
        usedAt: new Date(),
      },
    });
    began = performance.now();
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(performance.now() - began).toBeGreaterThanOrEqual(280);
    expect(codesTo(email)).toEqual([]);
  });
});

describe("3: Send a new code counts against the connection", () => {
  it("sixty in a quarter of an hour from one connection, then a wait; another connection is not held up", async () => {
    const busy = newBrowser(IP.busy);
    const ask = (i: number) => {
      counted.push(at(`many-${i}`));
      return at(`many-${i}`);
    };
    for (let i = 1; i <= 60; i++) {
      expect(await as(busy, () => resendEmailCode(ask(i)))).toEqual({ ok: true });
    }
    const next = await as(busy, () => resendEmailCode(ask(61)));
    expect(next.ok).toBe(false);
    expect(next.error).toMatch(/several codes from this connection/i);

    expect(await as(newBrowser(IP.other), () => resendEmailCode(ask(62)))).toEqual({ ok: true });
  });
});

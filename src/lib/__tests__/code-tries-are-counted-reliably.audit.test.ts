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
 *      in about the time a send takes. It also repeats the sign-in on a new browser, the "confirm it was
 *      you" code of somebody who signed up twice, and a sign-up, each on an address already proved
 *   3  "Send a new code" counts against the connection, as every other way of sending a code does
 *   4  the hard cases: the code typed twice, run out while the screen is open, two browsers, a slow
 *      mail, an answer lost after the code was accepted, an entry code asked for in between
 *
 * Each browser is its own cookie jar (AsyncLocalStorage), so several can really act at once.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Browser = { jar: Map<string, string>; ip: string };
const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Browser>());
const went = vi.hoisted(() => ({ to: "" }));
/** `hold`: the next mail is taken by the provider, which answers only when this resolves. */
const mail = vi.hoisted(() => ({ codes: [] as Array<{ to: string; code: string; purpose: string }>, hold: null as Promise<void> | null }));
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
      const { hold } = mail;
      mail.hold = null;
      if (hold) await hold;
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

import { getSession, hashPassword, verifyPasswordHash } from "@/lib/auth";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import { hashBrowserValue, hashEmailCode, newBrowserValue } from "@/lib/domain/email-code-hash";
import { clientKeyFor } from "@/lib/rate-limit";
import { checkEmailCode, sendEmailCode } from "@/lib/services/email-code";
import { claimPassword, resendEmailCode, signInWithPassword, signUp, verifyEmailCode } from "@/app/actions/auth";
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
const IP = { tries: "203.0.113.41", resend: "203.0.113.42", busy: "203.0.113.43", other: "203.0.113.44", hard: "203.0.113.45" };

const newBrowser = (ip: string): Browser => ({ jar: new Map(), ip });
const as = <T>(browser: Browser, f: () => Promise<T>) => als.run(browser, f);
const codesTo = (to: string) => mail.codes.filter((m) => m.to === to);
const counted: string[] = [];
let orgId = "";
let eventId = "";

/** Every count this file made on the limiter, whichever quarter-hour it fell in. */
async function clearLimiter() {
  const ends = [...counted, at("invited"), at("has-one-set"), at("nobody")].map((a) => createHash("sha256").update(a).digest("hex"));
  for (const hash of ends) await prisma.rateLimitHit.deleteMany({ where: { key: { contains: hash } } });
  for (const ip of Object.values(IP)) {
    for (const kind of ["code-send-client", "signin-client"] as const) {
      const key = clientKeyFor(kind, ip, Date.now());
      await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: key.slice(0, key.lastIndexOf(":") + 1) } } });
    }
  }
}

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

/** Somebody a tournament knows, with no password yet; `proved` when they entered it with a code from their inbox. */
async function inTheField(who: string, proved = true) {
  const email = at(who);
  counted.push(email);
  const user = await prisma.user.create({ data: { email, name: `Zz ${who}`, password: "", emailVerifiedAt: proved ? new Date() : null } });
  await prisma.account.create({ data: { eventId, email, name: `Zz ${who}`, role: "player" } });
  return { email, userId: user.id };
}

/** The code typed on the sign-in panel, and that it signed them in with the password they chose. */
async function typedAndIn(browser: Browser, email: string, code: string) {
  went.to = "";
  expect(await as(browser, () => verifyEmailCode(email, code))).toBeUndefined();
  expect(went.to).not.toBe("");
  expect(browser.jar.get("ng_session") ?? "").not.toBe("");
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  expect(verifyPasswordHash(PASSWORD, user.password)).toBe(true);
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
  orgId = org.id;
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
  eventId = event.id;
  // Entered the tournament with a code from their inbox: the address is proved, and no password was ever set.
  await inTheField("invited");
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

    await typedAndIn(browser, email, codesTo(email)[1].code);
  });

  /** Somebody whose address is proved, with the password they use every week, or with none yet (""). */
  async function proved(who: string, password: string) {
    const email = at(who);
    counted.push(email);
    const user = await prisma.user.create({
      data: { email, name: `Zz ${who}`, password: password && hashPassword(password), emailVerifiedAt: new Date() },
    });
    return { email, userId: user.id, stored: user.password };
  }

  /** Pressed once: one more mail, of the same kind as the first, and nothing is settled until it is typed. */
  async function pressedOnce(browser: Browser, email: string, purpose: string, stored: string) {
    expect(codesTo(email).map((m) => m.purpose)).toEqual([purpose]);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email).map((m) => m.purpose), "Send a new code said it was sent, and it was not").toEqual([purpose, purpose]);
    expect(browser.jar.has("ng_session")).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).password).toBe(stored);
    return codesTo(email)[1].code;
  }

  it("club staff signing in on a new browser: the second code arrives and signs them in, their password unchanged", async () => {
    const { email, userId, stored } = await proved("secretary", PASSWORD);
    await prisma.organizationMember.create({ data: { organizationId: orgId, userId, role: "admin" } });
    const browser = newBrowser(IP.resend);
    expect(await as(browser, () => signInWithPassword(email, PASSWORD))).toEqual({ ok: false, needsCode: true, codePurpose: "device" });

    await typedAndIn(browser, email, await pressedOnce(browser, email, "device", stored));
    expect((await as(browser, () => getSession()))?.userId).toBe(userId);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).password).toBe(stored);
  });

  it("somebody who signs up again with an account: the second code arrives and signs them in, the password they had unchanged", async () => {
    const { email, userId, stored } = await proved("again", PASSWORD);
    const browser = newBrowser(IP.resend);
    const form = () => signUp(`${MARK} Again`, email, "a-Newer-choice-forgotten-soon", "club");
    expect(await as(browser, form)).toEqual({ ok: false, needsCode: true });

    // `typedAndIn` signs in with the password they HAD: the one typed on the form sets nothing.
    await typedAndIn(browser, email, await pressedOnce(browser, email, "asked", stored));
    expect((await as(browser, () => getSession()))?.userId).toBe(userId);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).password).toBe(stored);
    // They asked for nothing but to be let in: no club is made of it.
    expect(await prisma.organizationMember.count({ where: { userId } })).toBe(0);
  });

  it("a sign-up by somebody who proved the address with an entry: the second code arrives, and what they filled in is kept", async () => {
    // Entered a tournament once, is in none now, and never chose a password.
    const { email, userId, stored } = await proved("newcomer", "");
    const browser = newBrowser(IP.resend);
    // The club a sign-up makes is named after the person, so the mark in the name is what sweeps it.
    const name = `${MARK} Newcomer`;
    expect(await as(browser, () => signUp(name, email, PASSWORD, "club"))).toEqual({ ok: false, needsCode: true });

    await typedAndIn(browser, email, await pressedOnce(browser, email, "signup", stored));
    expect((await as(browser, () => getSession()))?.userId).toBe(userId);
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).name).toBe(name);
    const clubs = await prisma.organizationMember.findMany({ where: { userId }, include: { organization: true } });
    expect(clubs.map((c) => [c.role, c.organization.kind, c.organization.name])).toEqual([["owner", "club", name]]);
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

describe("4: the hard cases", () => {
  /** A first password chosen, and its code on the way: what the person is looking at in every case below. */
  async function choosing(who: string, proved = true) {
    const { email, userId } = await inTheField(who, proved);
    const browser = newBrowser(IP.hard);
    expect(await as(browser, () => claimPassword(email, PASSWORD))).toEqual({ ok: false, needsCode: true });
    expect(codesTo(email)).toHaveLength(1);
    return { email, userId, browser };
  }

  it("the same code sent twice at the same moment is accepted once", async () => {
    const { email, browser } = await choosing("twice");
    const { code } = codesTo(email)[0];
    const answers = await Promise.all([1, 2].map(() => as(browser, () => checkEmailCode(email, code))));
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
  });

  it("a code that ran out while the screen was open is said to have expired, and the new one works", async () => {
    const { email, userId, browser } = await choosing("ran-out");
    await prisma.emailCode.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await as(browser, () => verifyEmailCode(email, codesTo(email)[0].code))).toEqual({ ok: false, error: refusal.expired });
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(2);
    await typedAndIn(browser, email, codesTo(email)[1].code);
  });

  it("two browsers: a new code for one leaves the other's alone, and neither takes the other's", async () => {
    const { email, browser: phone } = await choosing("two-browsers");
    const laptop = newBrowser(IP.hard);
    expect(await as(laptop, () => claimPassword(email, "another-Choice-made-here"))).toEqual({ ok: false, needsCode: true });
    expect(await as(laptop, () => resendEmailCode(email))).toEqual({ ok: true });
    const [phones, , laptops] = codesTo(email);
    expect(await as(phone, () => verifyEmailCode(email, laptops.code))).toEqual({ ok: false, error: refusal.wrong });
    await typedAndIn(phone, email, phones.code);
    // The password is set now, so nothing the laptop holds or asks for may replace it.
    expect(await as(laptop, () => verifyEmailCode(email, laptops.code))).toEqual({ ok: false, error: refusal.expired });
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(verifyPasswordHash(PASSWORD, user.password)).toBe(true);
  });

  it("a slow mail: an older send that finishes last does not spend the newest code", async () => {
    const { email, browser } = await choosing("slow-mail");
    let delivered = () => {};
    mail.hold = new Promise<void>((resolve) => void (delivered = resolve));
    const slow = as(browser, () => resendEmailCode(email));
    await vi.waitFor(() => expect(codesTo(email)).toHaveLength(2), { timeout: 10_000 });
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    delivered();
    expect(await slow).toEqual({ ok: true });

    const [, older, newest] = codesTo(email);
    expect(await as(browser, () => verifyEmailCode(email, older.code))).toEqual({ ok: false, error: refusal.wrong });
    await typedAndIn(browser, email, newest.code);
  });

  it("an answer lost after the code was accepted: the code is spent, and the password they chose signs them in", async () => {
    const { email, browser } = await choosing("lost-answer");
    const { code } = codesTo(email)[0];
    // The server took it; this copy of the browser is the one its answer went to, and the person's never saw it.
    const unheard: Browser = { jar: new Map(browser.jar), ip: browser.ip };
    await typedAndIn(unheard, email, code);
    expect(browser.jar.has("ng_session")).toBe(false);

    expect(await as(browser, () => verifyEmailCode(email, code))).toEqual({ ok: false, error: refusal.expired });
    expect(browser.jar.has("ng_session")).toBe(false);
    went.to = "";
    expect(await as(browser, () => signInWithPassword(email, PASSWORD))).toBeUndefined();
    expect(went.to).not.toBe("");
    expect(browser.jar.get("ng_session") ?? "").not.toBe("");
  });

  it("an entry code asked for in another tab does not hide the password being chosen here", async () => {
    const { email, userId, browser } = await choosing("entry-between");
    const entry = { userId, email, purpose: "entry" as const, pending: { entry: { token: `${MARK}-link`, person: {} } }, eventName: "Zz Open" };
    expect(await as(browser, () => sendEmailCode(entry))).toEqual({ ok: true });
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email).map((m) => m.purpose)).toEqual(["claim", "entry", "claim"]);
    await typedAndIn(browser, email, codesTo(email)[2].code);
  });

  it("a browser that asked only for an entry code has nothing for Send a new code to repeat", async () => {
    const { email, userId } = await inTheField("entry-only", false);
    const browser = newBrowser(IP.hard);
    const entry = { userId, email, purpose: "entry" as const, pending: { entry: { token: `${MARK}-link`, person: {} } }, eventName: "Zz Open" };
    expect(await as(browser, () => sendEmailCode(entry))).toEqual({ ok: true });
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email).map((m) => m.purpose)).toEqual(["entry"]);
  });
});

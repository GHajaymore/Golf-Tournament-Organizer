import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * THE EMAILED CODE STEP: every address is answered alike, and "Send a new code" works after a lost answer.
 * Against real rows. Written before the change it asks for, from the rules in `docs/claude/sign-ins.md`
 * ("one answer per address") and from what a person at the screen is owed.
 *
 *   1  whatever is asked and whatever is typed, an address a club invited, one nobody has used and one that has
 *      its password get the same words, the same cookies and an answer in about the same time
 *   2  the browser keeps its code cookie for an hour from its LAST ask, so the newest code works for its full life
 *   3  a mail that could not go: "Set your password" and "Send a new code" answer as they always do and the club's
 *      failure is recorded; sign-up and a new device, which mail every address, say it could not be sent
 *   4  the code was accepted and the answer lost: "Send a new code" sends one that signs the person in, and
 *      nothing chosen earlier is ever applied again
 *   5  while sign-ins are held, the hold is the first and only thing that happens
 *
 * A comparison between addresses answers true or false and prints neither side: read the walk, not the diff.
 * Each browser is its own cookie jar (AsyncLocalStorage) that lets a cookie go when its time is up. Time passes by
 * moving the rows and the jar back, never the clock, which the database keeps for itself. The mail provider is a
 * stand-in for the `resend` package, so every sentence and every recorded failure is the app's own.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type CookieSet = { name: string; options: Record<string, unknown>; length: number };
type Browser = { jar: Map<string, { value: string; until: number }>; sets: CookieSet[]; ip: string; everyReadTakes: number };
const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Browser>());
const went = vi.hoisted(() => ({ to: "" }));
const mail = vi.hoisted(() => ({
  codes: [] as Array<{ to: string; code: string }>,
  trouble: "" as "" | "refused" | "no answer",
  takes: 0,
}));
vi.hoisted(() => {
  // A provider is set up (the stand-in below). Not a key to anything.
  process.env.RESEND_API_KEY = "re_zz_not_a_key";
  for (const name of ["VERCEL", "VERCEL_ENV", "SIGNINS", "SIGNIN_ALLOW_EMAILS", "OWNER_EMAILS"]) delete process.env[name];
});

vi.mock("resend", () => ({
  Resend: class {
    emails = {
      send: async (message: { to: string; html: string }) => {
        if (mail.takes > 0) await new Promise((done) => setTimeout(done, mail.takes));
        if (mail.trouble === "no answer") throw new Error("zz the provider did not answer");
        if (mail.trouble === "refused") return { data: null, error: { name: "application_error", message: "zz the provider refused it", statusCode: 500 } };
        const code = />(\d{6})</.exec(message.html)?.[1];
        if (code) mail.codes.push({ to: message.to, code });
        return { data: { id: "zz" }, error: null };
      },
    };
  },
}));
vi.mock("next/headers", () => ({
  cookies: async () => {
    const browser = als.getStore()!;
    const { jar, sets } = browser;
    const held = (name: string) => {
      const cookie = jar.get(name);
      return cookie && cookie.until > performance.now() ? cookie.value : undefined;
    };
    return {
      get: (name: string) => {
        const value = held(name);
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string, options: Record<string, unknown> = {}) => {
        sets.push({ name, options, length: value.length });
        const seconds = typeof options.maxAge === "number" ? options.maxAge : Infinity;
        jar.set(name, { value, until: performance.now() + seconds * 1000 });
      },
      delete: (name: string) => void jar.delete(name),
    };
  },
  headers: async () => new Headers({ "user-agent": "zz-code-step", "x-forwarded-for": als.getStore()!.ip }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => void (went.to = to) }));
// The app's own client; for a browser that asks, every read and write takes a little longer, as it does far from the database.
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    prisma: real.prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          const wait = als.getStore()?.everyReadTakes ?? 0;
          if (wait > 0) await new Promise((done) => setTimeout(done, wait));
          return query(args);
        },
      },
    }),
  };
});

import { hashPassword, verifyPasswordHash } from "@/lib/auth";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import { clientKeyFor } from "@/lib/rate-limit";
import { SIGNINS_CLOSED_MESSAGE } from "@/lib/sign-in-gate";
import { claimPassword, resendEmailCode, resetPassword, signInWithPassword, signUp, verifyEmailCode } from "@/app/actions/auth";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();

const prisma = new PrismaClient();

const STEM = "zz-code-step";
const MARK = `${STEM}-${process.pid}`;
const PASSWORD = "seven-Iron-into-the-wind";
const LATER_PASSWORD = "nine-Iron-over-the-burn";
const OTHER_PASSWORD = "wedge-From-the-long-grass";
const CODE_COOKIE = "ng_code_browser";
const NETWORK = "198.51.100.";

let browsersMade = 0;
/** A browser nobody has used, on a connection of its own. */
const newBrowser = (): Browser => ({ jar: new Map(), sets: [], ip: `${NETWORK}${(browsersMade++ % 250) + 1}`, everyReadTakes: 0 });
const as = <T>(browser: Browser, f: () => Promise<T>) => als.run(browser, f);
const cookie = (browser: Browser, name: string) => browser.jar.get(name)?.value ?? "";
const codesTo = (to: string) => mail.codes.filter((m) => m.to === to).map((m) => m.code);
const newestCode = (to: string) => codesTo(to).at(-1) ?? "";
const userAt = (email: string) => prisma.user.findUnique({ where: { email } });

/** Six digits that are not the code in the inbox. */
const wrongFor = (email: string) => (newestCode(email) === "000000" ? "000001" : "000000");

/** Whether every address was answered the same. Deliberately says only yes or no. */
const alike = (answers: unknown[]) => new Set(answers.map((a) => JSON.stringify(a))).size === 1;
const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)];
/** How far apart the quickest and the slowest are, in milliseconds. */
const spread = (ms: number[]) => Math.max(...ms) - Math.min(...ms);
async function timed(f: () => Promise<unknown>): Promise<number> {
  const began = performance.now();
  await f();
  return performance.now() - began;
}

let organizationId = "";
let made = 0;
const addresses: string[] = [];
function newAddress(who: string): string {
  const email = `${MARK}-${++made}-${who}@example.invalid`;
  addresses.push(email);
  return email;
}

const KINDS = ["invited", "unknown", "claimed"] as const;
type Kind = (typeof KINDS)[number];
/** An address of this kind: a club invited it, nobody has used it, or it has a proved password already. */
async function addressThatIs(kind: Kind): Promise<string> {
  const email = newAddress(kind);
  if (kind === "unknown") return email;
  const claimed = kind === "claimed";
  await prisma.user.create({
    data: {
      email,
      name: "Zz Somebody",
      password: claimed ? hashPassword(OTHER_PASSWORD) : "",
      emailVerifiedAt: claimed ? new Date() : null,
      memberships: { create: { organizationId, role: "admin" } },
    },
  });
  return email;
}

async function clearLimiterFor(emails: string[]) {
  for (const email of emails) {
    await prisma.rateLimitHit.deleteMany({ where: { key: { contains: createHash("sha256").update(email).digest("hex") } } });
  }
}

/** This many minutes pass for these browsers and these addresses. */
async function later(minutes: number, browsers: Browser[], emails: string[]) {
  const ms = minutes * 60_000;
  const back = (d: Date) => new Date(d.getTime() - ms);
  for (const { jar } of browsers) for (const held of jar.values()) held.until -= ms;
  for (const row of await prisma.emailCode.findMany({ where: { user: { email: { in: emails } } } })) {
    await prisma.emailCode.update({
      where: { id: row.id },
      data: { createdAt: back(row.createdAt), expiresAt: back(row.expiresAt), ...(row.usedAt ? { usedAt: back(row.usedAt) } : {}) },
    });
  }
  // The limiter counts in quarter hours.
  if (minutes >= 15) await clearLimiterFor(emails);
}

/** Type this code and be signed in. */
async function typedAndIn(browser: Browser, email: string, code: string) {
  went.to = "";
  expect(await as(browser, () => verifyEmailCode(email, code))).toBeUndefined();
  expect(went.to).not.toBe("");
  expect(cookie(browser, "ng_session")).not.toBe("");
}

async function passwordIs(email: string, password: string): Promise<boolean> {
  return verifyPasswordHash(password, (await userAt(email))?.password ?? "");
}

async function sweep() {
  const people = await prisma.user.findMany({ where: { email: { startsWith: STEM } }, select: { id: true } });
  const seats = await prisma.organizationMember.findMany({ where: { userId: { in: people.map((p) => p.id) } }, select: { organizationId: true } });
  // By the mark, and by the seats as well: a person signing up makes a club under a name of its own.
  const marked = await prisma.organization.findMany({ where: { name: { startsWith: STEM } }, select: { id: true } });
  const ids = [...marked.map((c) => c.id), ...seats.map((s) => s.organizationId)];
  await prisma.emailFailure.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

beforeAll(async () => {
  await sweep();
  organizationId = (await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await clearLimiterFor(addresses);
    for (let i = 0; i < Math.min(browsersMade, 250); i++) {
      const key = clientKeyFor("code-send-client", `${NETWORK}${i + 1}`, Date.now());
      await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: key.slice(0, key.lastIndexOf(":") + 1) } } });
    }
    await sweep();
  } finally {
    await prisma.$disconnect();
  }
});

type Ask = (email: string) => Promise<unknown>;
const ASKS: Array<[string, Ask]> = [
  ["Set your password", (email) => claimPassword(email, PASSWORD)],
  ["Sign up", (email) => signUp("Zz Somebody", email, PASSWORD, "club")],
];

describe("1: an invited address, an unknown one and one with its password are answered alike", () => {
  for (const [door, ask] of ASKS) {
    it(`${door}: the same words at every step, from before the first ask to after the last`, async () => {
      const walks = [];
      for (const kind of KINDS) {
        const email = await addressThatIs(kind);
        const browser = newBrowser();
        const said: unknown[] = [];
        const type = async () => said.push(await as(browser, () => verifyEmailCode(email, wrongFor(email))));
        const press = async (f: () => Promise<unknown>) => said.push(await as(browser, f));

        await type();
        await press(() => ask(email));
        for (let i = 0; i < 7; i++) await type();
        await later(16, [browser], [email]);
        await type();
        await press(() => resendEmailCode(email));
        await type();
        await type();
        await press(() => ask(email));
        await type();
        await press(() => resendEmailCode(email));
        // The fourth inside a quarter of an hour.
        await press(() => resendEmailCode(email));
        await press(() => ask(email));
        await type();
        expect(cookie(browser, "ng_session")).toBe("");
        walks.push(said);
      }
      expect(walks.map((w) => w.length)).toEqual([19, 19, 19]);
      expect(alike(walks), "somebody was answered differently from the others").toBe(true);
    });

    it(`${door}: every ask sets the same cookies, by name and by how they are set`, async () => {
      const walks = [];
      for (const kind of KINDS) {
        const email = await addressThatIs(kind);
        const browser = newBrowser();
        await as(browser, () => ask(email));
        const first = browser.sets.length;
        await as(browser, () => resendEmailCode(email));
        const second = browser.sets.length;
        await as(browser, () => ask(email));
        walks.push({ sets: browser.sets, first, second });
      }
      expect(alike(walks), "somebody's browser was given something the others were not").toBe(true);
    });
  }

  it("a new code asked for by a browser that never asked before sets the same cookies too", async () => {
    const walks = [];
    for (const kind of KINDS) {
      const email = await addressThatIs(kind);
      const browser = newBrowser();
      expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
      walks.push(browser.sets);
    }
    expect(alike(walks), "somebody's browser was given something the others were not").toBe(true);
  });

  it("a refusal takes about as long for each of them: never asked, not right, used up, run out", async () => {
    const times: Record<string, number[]> = { "never asked": [], "not right": [], "used up": [], "run out": [] };
    for (const kind of KINDS) {
      const email = await addressThatIs(kind);
      const browser = newBrowser();
      // Every read and write takes 15 ms, so that each one more is there to be seen.
      const tries = async (state: string, n: number) => {
        browser.everyReadTakes = 15;
        const took: number[] = [];
        for (let i = 0; i < n; i++) took.push(await timed(() => as(browser, () => verifyEmailCode(email, wrongFor(email)))));
        browser.everyReadTakes = 0;
        times[state].push(median(took));
      };
      await tries("never asked", 3);
      await as(browser, () => claimPassword(email, PASSWORD));
      await tries("not right", 4);
      await as(browser, () => verifyEmailCode(email, wrongFor(email)));
      await tries("used up", 3);
      await as(browser, () => resendEmailCode(email));
      await later(16, [browser], [email]);
      await tries("run out", 3);
    }
    for (const [state, ms] of Object.entries(times)) {
      expect(ms, state).toHaveLength(KINDS.length);
      expect(spread(ms) < 30, `${state}: not answered in about the same time`).toBe(true);
    }
  });

  for (const takes of [0, 100]) {
    it(`an ask takes about as long for each of them when the provider answers in ${takes} ms`, async () => {
      const asked: number[] = [];
      const again: number[] = [];
      mail.takes = takes;
      try {
        for (const kind of KINDS) {
          const email = await addressThatIs(kind);
          const browser = newBrowser();
          const took: number[] = [];
          for (let i = 0; i < 3; i++) took.push(await timed(() => as(browser, () => claimPassword(email, PASSWORD))));
          asked.push(median(took));
          await later(16, [browser], [email]);
          const tookAgain: number[] = [];
          for (let i = 0; i < 3; i++) tookAgain.push(await timed(() => as(browser, () => resendEmailCode(email))));
          again.push(median(tookAgain));
        }
      } finally {
        mail.takes = 0;
      }
      expect(spread(asked) < 120, "Set your password: not answered in about the same time").toBe(true);
      expect(spread(again) < 120, "Send a new code: not answered in about the same time").toBe(true);
    });
  }
});

describe("2: the browser keeps its code cookie for an hour from its last ask", () => {
  it("every ask sets it again for the full hour, and its value never changes", async () => {
    const email = await addressThatIs("invited");
    const browser = newBrowser();
    await as(browser, () => claimPassword(email, PASSWORD));
    const value = cookie(browser, CODE_COOKIE);
    expect(value).not.toBe("");
    await later(20, [browser], [email]);
    await as(browser, () => resendEmailCode(email));
    await as(browser, () => claimPassword(email, PASSWORD));
    expect(cookie(browser, CODE_COOKIE)).toBe(value);
    const sets = browser.sets.filter((s) => s.name === CODE_COOKIE);
    expect(sets.length).toBe(3);
    expect(sets.every((s) => s.options.maxAge === 60 * 60 && s.options.httpOnly === true && s.options.sameSite === "lax")).toBe(true);
  });

  it("a code asked for in minute 55 still works in minute 62", async () => {
    const email = await addressThatIs("invited");
    const browser = newBrowser();
    await as(browser, () => claimPassword(email, PASSWORD));
    await later(55, [browser], [email]);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    await later(7, [browser], [email]);
    expect(codesTo(email)).toHaveLength(2);
    await typedAndIn(browser, email, newestCode(email));
    expect(await passwordIs(email, PASSWORD)).toBe(true);
  });
});

describe("3: a mail that could not go", () => {
  const failuresRecorded = () => prisma.emailFailure.count({ where: { organizationId, kind: "code" } });

  for (const trouble of ["refused", "no answer"] as const) {
    it(`Set your password (${trouble}): everybody gets the usual answer, and the club's failure is recorded`, async () => {
      const before = await failuresRecorded();
      const said: unknown[] = [];
      mail.trouble = trouble;
      try {
        for (const kind of KINDS) {
          const email = await addressThatIs(kind);
          const browser = newBrowser();
          const asked = await as(browser, () => claimPassword(email, PASSWORD));
          const typed = await as(browser, () => verifyEmailCode(email, "000000"));
          said.push([asked, typed]);
        }
      } finally {
        mail.trouble = "";
      }
      expect(await failuresRecorded()).toBe(before + 1);
      expect(alike([...said.map((s) => (s as unknown[])[0]), { ok: false, needsCode: true }])).toBe(true);
      expect(alike(said)).toBe(true);
    });

    it(`Send a new code (${trouble}): everybody gets the usual answer, the failure is recorded, and the code before it still works`, async () => {
      const said: unknown[] = [];
      let invited = { email: "", browser: newBrowser() };
      const before = await failuresRecorded();
      for (const kind of KINDS) {
        const email = await addressThatIs(kind);
        const browser = newBrowser();
        await as(browser, () => claimPassword(email, PASSWORD));
        mail.trouble = trouble;
        try {
          said.push(await as(browser, () => resendEmailCode(email)));
        } finally {
          mail.trouble = "";
        }
        if (kind === "invited") invited = { email, browser };
      }
      expect(await failuresRecorded()).toBe(before + 1);
      expect(codesTo(invited.email)).toHaveLength(1);
      await typedAndIn(invited.browser, invited.email, newestCode(invited.email));
      expect(alike([...said, { ok: true }])).toBe(true);
    });

    it(`Sign up (${trouble}): everybody is told it could not be sent`, async () => {
      mail.trouble = trouble;
      try {
        for (const kind of KINDS) {
          const email = await addressThatIs(kind);
          expect(await as(newBrowser(), () => signUp("Zz Somebody", email, PASSWORD, "club"))).toEqual({
            ok: false,
            error: EMAIL_CODE_WORDS.couldNotSend,
          });
        }
      } finally {
        mail.trouble = "";
      }
    });
  }

  it("a new device: somebody with the right password is told the code could not be sent", async () => {
    const email = await addressThatIs("claimed");
    mail.trouble = "refused";
    try {
      const answer = await as(newBrowser(), () => signInWithPassword(email, OTHER_PASSWORD));
      expect(answer).toMatchObject({ ok: false, error: EMAIL_CODE_WORDS.couldNotSend });
    } finally {
      mail.trouble = "";
    }
  });
});

describe("4: the code was accepted and the answer never came back", () => {
  /** A first password chosen, the code typed and taken; this browser never heard. */
  async function unheard(ask: Ask = (email) => claimPassword(email, PASSWORD), kind: Kind = "invited") {
    const email = await addressThatIs(kind);
    const browser = newBrowser();
    await as(browser, () => ask(email));
    expect(codesTo(email)).toHaveLength(1);
    const heard: Browser = { ...browser, jar: new Map([...browser.jar].map(([k, v]) => [k, { ...v }])), sets: [] };
    await typedAndIn(heard, email, newestCode(email));
    expect(cookie(browser, "ng_session")).toBe("");
    const answer = await as(browser, () => verifyEmailCode(email, newestCode(email)));
    expect(answer?.ok).toBe(false);
    const { id: userId } = (await userAt(email))!;
    return { email, browser, userId };
  }
  const newestRow = (userId: string) => prisma.emailCode.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: "desc" } });

  it("Set your password: the new code arrives, carries nothing, signs them in, and the password they chose stays", async () => {
    const { email, browser, userId } = await unheard();
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(2);
    const row = await newestRow(userId);
    expect([row.purpose, row.pending]).toEqual(["asked", null]);
    await typedAndIn(browser, email, newestCode(email));
    expect(await passwordIs(email, PASSWORD)).toBe(true);
  });

  it("Sign up: the same, and it makes no second club", async () => {
    const { email, browser, userId } = await unheard((e) => signUp("Zz Somebody New", e, PASSWORD, "club"), "unknown");
    const clubs = () => prisma.organizationMember.count({ where: { userId } });
    expect(await clubs()).toBe(1);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(2);
    expect((await newestRow(userId)).pending).toBeNull();
    await typedAndIn(browser, email, newestCode(email));
    expect(await clubs()).toBe(1);
    expect((await userAt(email))?.name).toBe("Zz Somebody New");
    expect(await passwordIs(email, PASSWORD)).toBe(true);
  });

  it("the answer to the new code is lost as well: the next one works", async () => {
    const { email, browser } = await unheard();
    await as(browser, () => resendEmailCode(email));
    expect(codesTo(email)).toHaveLength(2);
    const heard: Browser = { ...browser, jar: new Map([...browser.jar].map(([k, v]) => [k, { ...v }])), sets: [] };
    await typedAndIn(heard, email, newestCode(email));
    await as(browser, () => resendEmailCode(email));
    expect(codesTo(email)).toHaveLength(3);
    await typedAndIn(browser, email, newestCode(email));
  });

  it("the password was reset in between: they are signed in, and the reset password is the one that works", async () => {
    const { email, browser, userId } = await unheard();
    const token = randomBytes(16).toString("hex");
    await prisma.passwordResetToken.create({
      data: { userId, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 10 * 60_000) },
    });
    went.to = "";
    await as(newBrowser(), () => resetPassword(token, LATER_PASSWORD));
    expect(went.to).not.toBe("");

    await as(browser, () => resendEmailCode(email));
    expect(codesTo(email)).toHaveLength(2);
    await typedAndIn(browser, email, newestCode(email));
    expect(await passwordIs(email, LATER_PASSWORD)).toBe(true);
    expect(await passwordIs(email, PASSWORD)).toBe(false);
  });

  it("59 minutes on, the same browser is still sent one", async () => {
    const { email, browser } = await unheard();
    await later(59, [browser], [email]);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(2);
    await typedAndIn(browser, email, newestCode(email));
  });

  it("61 minutes on, the answer is the same and nothing is sent, even where the browser asked for another address since", async () => {
    const { email, browser, userId } = await unheard();
    await later(30, [browser], [email]);
    await as(browser, async () => claimPassword(await addressThatIs("invited"), PASSWORD));
    await later(31, [browser], [email]);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(1);
    expect(await prisma.emailCode.count({ where: { userId } })).toBe(1);
  });

  it("another browser, which never asked: the answer is the same, nothing is sent and no code is made", async () => {
    const { email, userId } = await unheard();
    expect(await as(newBrowser(), () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(1);
    expect(await prisma.emailCode.count({ where: { userId } })).toBe(1);
  });

  it("somebody else who chose a password for this address earlier: theirs is never applied and they are not signed in", async () => {
    const email = await addressThatIs("invited");
    const [owner, other] = [newBrowser(), newBrowser()];
    await as(other, () => claimPassword(email, OTHER_PASSWORD));
    const theirs = newestCode(email);
    await as(owner, () => claimPassword(email, PASSWORD));
    await typedAndIn(owner, email, newestCode(email));
    const { id: userId } = (await userAt(email))!;

    expect(await as(other, () => resendEmailCode(email))).toEqual({ ok: true });
    // Whatever was made since the address was proved carries nothing anybody chose.
    expect(await prisma.emailCode.count({ where: { userId, usedAt: null } })).toBeLessThanOrEqual(1);
    const open = await prisma.emailCode.findMany({ where: { userId, usedAt: null } });
    expect(open.every((row) => row.pending === null)).toBe(true);
    expect((await as(other, () => verifyEmailCode(email, theirs)))?.ok).toBe(false);
    expect(cookie(other, "ng_session")).toBe("");
    expect(await passwordIs(email, PASSWORD)).toBe(true);
  });

  it("the mail for the new code could not go: the usual answer, and the next press sends one", async () => {
    const { email, browser } = await unheard();
    mail.trouble = "refused";
    try {
      expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    } finally {
      mail.trouble = "";
    }
    expect(codesTo(email)).toHaveLength(1);
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(codesTo(email)).toHaveLength(2);
    await typedAndIn(browser, email, newestCode(email));
  });
});

describe("5: while sign-ins are held", () => {
  it("every one of them is told so, and nothing else happens: no cookie, no count, no code, no mail", async () => {
    for (const kind of KINDS) {
      const email = await addressThatIs(kind);
      const browser = newBrowser();
      process.env.SIGNIN_ALLOW_EMAILS = `${MARK}-let-in@example.invalid`;
      try {
        for (const press of [
          () => claimPassword(email, PASSWORD),
          () => resendEmailCode(email),
          () => verifyEmailCode(email, "000000"),
          () => signUp("Zz Somebody", email, PASSWORD, "club"),
        ]) {
          expect(await as(browser, press)).toEqual({ ok: false, error: SIGNINS_CLOSED_MESSAGE });
        }
      } finally {
        delete process.env.SIGNIN_ALLOW_EMAILS;
      }
      expect(browser.sets).toEqual([]);
      expect(codesTo(email)).toEqual([]);
      expect(await prisma.emailCode.count({ where: { user: { email } } })).toBe(0);
      const hash = createHash("sha256").update(email).digest("hex");
      expect(await prisma.rateLimitHit.count({ where: { key: { contains: hash } } })).toBe(0);
    }
  });
});

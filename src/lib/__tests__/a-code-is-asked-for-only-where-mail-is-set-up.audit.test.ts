import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * A SERVER WITH NO MAIL PROVIDER. On Vercel's production that is a fault of ours and nobody can be sent a code, so
 * everybody who asks for one is told it could not be sent: the same words whoever they are, before anybody is
 * looked up, and with nothing made. Anywhere else (a developer, CI, the browser suite) the code goes to the
 * server's log and the step works as it always did. Against real rows; the sibling of
 * `the-code-step-answers-every-address-alike.audit.test.ts`, in a file of its own because the provider is chosen
 * when the mail module loads.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Browser = { jar: Map<string, string>; looked: number };
const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Browser>());

vi.hoisted(() => {
  for (const name of ["RESEND_API_KEY", "VERCEL", "VERCEL_ENV", "SIGNINS", "SIGNIN_ALLOW_EMAILS", "OWNER_EMAILS"]) delete process.env[name];
});
vi.mock("next/headers", () => ({
  cookies: async () => {
    const { jar } = als.getStore()!;
    return {
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) as string } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
      delete: (name: string) => void jar.delete(name),
    };
  },
  headers: async () => new Headers({ "user-agent": "zz-mail-not-set-up", "x-forwarded-for": "203.0.113.91" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
// The app's own client, counting the times this browser's request looked somebody up by address.
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    prisma: real.prisma.$extends({
      query: {
        user: {
          async $allOperations({ args, query }) {
            const browser = als.getStore();
            if (browser) browser.looked++;
            return query(args);
          },
        },
      },
    }),
  };
});

import { hashPassword } from "@/lib/auth";
import { EMAIL_CODE_WORDS } from "@/lib/domain/email-code";
import { clientKeyFor } from "@/lib/rate-limit";
import { claimPassword, resendEmailCode } from "@/app/actions/auth";
import { pinTheLimiterClock } from "./limiter-clock";

// First hook of the file, so it runs before any hook below that counts or clears the limiter.
pinTheLimiterClock();

const prisma = new PrismaClient();
const STEM = "zz-mail-not-set-up";
const MARK = `${STEM}-${process.pid}`;
const PASSWORD = "seven-Iron-into-the-wind";
const KINDS = ["invited", "unknown", "claimed"] as const;

const addresses: string[] = [];
const newBrowser = (): Browser => ({ jar: new Map(), looked: 0 });
const as = <T>(browser: Browser, f: () => Promise<T>) => als.run(browser, f);

let organizationId = "";
async function addressThatIs(kind: (typeof KINDS)[number]): Promise<string> {
  const email = `${MARK}-${addresses.length}-${kind}@example.invalid`;
  addresses.push(email);
  if (kind === "unknown") return email;
  const claimed = kind === "claimed";
  await prisma.user.create({
    data: {
      email,
      name: "Zz Somebody",
      password: claimed ? hashPassword(PASSWORD) : "",
      emailVerifiedAt: claimed ? new Date() : null,
      orgMemberships: { create: { organizationId, role: "admin" } },
    },
  });
  return email;
}

async function sweep() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

async function clearTheConnection() {
  const key = clientKeyFor("code-send-client", "203.0.113.91", Date.now());
  await prisma.rateLimitHit.deleteMany({ where: { key: { startsWith: key.slice(0, key.lastIndexOf(":") + 1) } } });
}

beforeAll(async () => {
  await sweep();
  await clearTheConnection();
  organizationId = (await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    for (const email of addresses) {
      await prisma.rateLimitHit.deleteMany({ where: { key: { contains: createHash("sha256").update(email).digest("hex") } } });
    }
    await clearTheConnection();
    await sweep();
  } finally {
    await prisma.$disconnect();
  }
});

const ASKS = [
  ["Set your password", (email: string) => claimPassword(email, PASSWORD)],
  ["Send a new code", (email: string) => resendEmailCode(email)],
] as const;

describe("production with no mail provider", () => {
  for (const [door, ask] of ASKS) {
    it(`${door}: everybody is told it could not be sent, before anybody is looked up, and nothing is made`, async () => {
      for (const kind of KINDS) {
        const email = await addressThatIs(kind);
        const browser = newBrowser();
        // Asked while mail worked, so there is something to send again.
        if (door === "Send a new code") await as(browser, () => claimPassword(email, PASSWORD));
        const codes = await prisma.emailCode.count({ where: { user: { email } } });
        const people = await prisma.user.count({ where: { email } });
        browser.looked = 0;
        process.env.VERCEL_ENV = "production";
        let answer: unknown;
        try {
          answer = await as(browser, () => ask(email));
        } finally {
          delete process.env.VERCEL_ENV;
        }
        expect(JSON.stringify(answer) === JSON.stringify({ ok: false, error: EMAIL_CODE_WORDS.couldNotSend }), "not the answer everybody is owed").toBe(true);
        expect(browser.looked === 0, "somebody was looked up first").toBe(true);
        expect(await prisma.emailCode.count({ where: { user: { email } } })).toBe(codes);
        expect(await prisma.user.count({ where: { email } })).toBe(people);
      }
    });
  }
});

describe("anywhere else with no mail provider (a developer, CI, the browser suite)", () => {
  it("the step works as it always did: the usual answers, and a code is made for somebody a club invited", async () => {
    const email = await addressThatIs("invited");
    const browser = newBrowser();
    expect(await as(browser, () => claimPassword(email, PASSWORD))).toEqual({ ok: false, needsCode: true });
    expect(await as(browser, () => resendEmailCode(email))).toEqual({ ok: true });
    expect(await prisma.emailCode.count({ where: { user: { email } } })).toBe(2);
    expect(await as(newBrowser(), async () => claimPassword(await addressThatIs("unknown"), PASSWORD))).toEqual({ ok: false, needsCode: true });
  });
});

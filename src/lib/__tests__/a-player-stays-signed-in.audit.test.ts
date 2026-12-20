import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import { existsSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { PrismaClient } from "@prisma/client";

/**
 * A PLAYER STAYS SIGNED IN FOR THIRTY DAYS, CLUB STAFF FOR SEVEN. Against real rows, written before the change it
 * asks for, from what each person is owed:
 *
 *   1  a player opens the app thirty days after their last visit and is in; somebody who runs a club or a tournament,
 *      or the platform, is asked to sign in after seven. Which of the two somebody is, is asked when they come back,
 *      so a player made staff on day ten is out at the next screen
 *   2  visiting renews a player's sign-in (`POST /api/keep-signed-in`, answered 204 whoever asks): once a day at most,
 *      never for staff, and never beyond 180 days from the day they signed in
 *   3  a password reset or "Sign out everywhere" ends every earlier sign-in at whatever moment it lands, a renewal
 *      on its way included
 *   4  a renewal touches the sign-in and nothing else: the tournament somebody has open is theirs to change
 *   5  a press of their OWN that makes a player staff (a casual round, a first tournament, a course added for either)
 *      leaves them signed in where they were, with staff's seven days from that press. Somebody else's press does not
 *
 * The clock is the test's own (`Date` only), so thirty days pass in an instant. A browser is a cookie jar that drops a
 * cookie when its max-age is up. A request reads the cookies the browser sent when it STARTED, and what it sets
 * arrives when it ENDS, so two of them can overlap as they do on a slow phone. Every database call can be followed by
 * something else happening (`after`), which is how "at whatever moment" is asked rather than hoped for.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

type Held = { value: string; until: number };
type Change = { name: string; value: string | null; options: Record<string, unknown> };
type Browser = { jar: Map<string, Held>; sets: Change[] };
type Ask = { sent: Map<string, string>; changes: Change[]; reads: number; after?: (read: number) => Promise<void> };
const als = await vi.hoisted(async () => new (await import("node:async_hooks")).AsyncLocalStorage<Ask>());
vi.hoisted(() => {
  for (const name of ["VERCEL", "VERCEL_ENV", "SIGNINS", "SIGNIN_ALLOW_EMAILS", "OWNER_EMAILS"]) delete process.env[name];
});

vi.mock("next/headers", () => ({
  cookies: async () => {
    const ask = als.getStore()!;
    return {
      get: (name: string) => {
        const value = ask.sent.get(name);
        return value === undefined ? undefined : { name, value };
      },
      set: (name: string, value: string, options: Record<string, unknown> = {}) => {
        ask.sent.set(name, value);
        ask.changes.push({ name, value, options });
      },
      delete: (name: string) => {
        ask.sent.delete(name);
        ask.changes.push({ name, value: null, options: {} });
      },
    };
  },
  headers: async () => new Headers({ "user-agent": "zz-stay-signed-in" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({ redirect: () => {} }));
// The app's own client. After each call a request makes, whatever that request's test says happens next, happens.
vi.mock("@/lib/db", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...real,
    prisma: real.prisma.$extends({
      query: {
        async $allOperations({ args, query }) {
          const answer = await query(args);
          const ask = als.getStore();
          if (ask) {
            ask.reads++;
            await ask.after?.(ask.reads);
          }
          return answer;
        },
      },
    }),
  };
});

import { createSession, getSession, setActiveEvent, sign } from "@/lib/auth";
import { resetPassword, signOutAction, signOutEverywhereAction } from "@/app/actions/auth";
import { createMatch } from "@/app/actions/match-setup";
import { createEvent } from "@/app/actions/tournament";
import { importCourseFromDirectory } from "@/app/actions/courses";

const prisma = new PrismaClient();
const STEM = "zz-stay-signed-in";
const MARK = `${STEM}-${process.pid}`;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The day somebody signs in. Any day will do; not one the clocks change on. */
const SIGNED_IN = new Date("2026-11-10T09:00:00Z").getTime();
const NEW_PASSWORD = "nine-Iron-over-the-burn";

const at = (afterSigningIn: number) => vi.setSystemTime(new Date(SIGNED_IN + afterSigningIn));
const newBrowser = (): Browser => ({ jar: new Map(), sets: [] });
const held = (browser: Browser, name: string) => {
  const cookie = browser.jar.get(name);
  return cookie && cookie.until > Date.now() ? cookie.value : "";
};

function arrive(browser: Browser, changes: Change[]) {
  for (const change of changes) {
    browser.sets.push(change);
    const seconds = typeof change.options.maxAge === "number" ? change.options.maxAge : Infinity;
    if (change.value === null || seconds <= 0) browser.jar.delete(change.name);
    else browser.jar.set(change.name, { value: change.value, until: Date.now() + seconds * 1000 });
  }
}

/** One request from this browser: sent with what it holds now, its cookies arriving when it ends. */
async function request<T>(browser: Browser, f: () => Promise<T>, after?: Ask["after"]): Promise<{ answer: T; changes: Change[]; reads: number }> {
  const sent = new Map([...browser.jar].filter(([, c]) => c.until > Date.now()).map(([name, c]) => [name, c.value]));
  const ask: Ask = { sent, changes: [], reads: 0, after };
  const answer = await als.run(ask, f);
  arrive(browser, ask.changes);
  return { answer, changes: ask.changes, reads: ask.reads };
}

const signIn = async (browser: Browser, userId: string) => {
  expect((await request(browser, () => createSession(userId))).answer, "CONTROL: the sign-in itself failed").toBe(true);
};
const whoIsIn = async (browser: Browser) => (await request(browser, () => getSession())).answer?.userId ?? null;
const eventOpen = async (browser: Browser) => (await request(browser, () => getSession())).answer?.eventId ?? null;

/** Whoever holds this cookie after the browser itself would have dropped it: the server has to refuse it. */
const serverLetsIn = async (cookie: string) => {
  const copy = newBrowser();
  copy.jar.set("ng_session", { value: cookie, until: Infinity });
  return whoIsIn(copy);
};

const ROUTE = "src/app/api/keep-signed-in/route.ts";
type Route = Record<string, ((request: NextRequest) => Promise<Response>) | undefined>;
async function route(): Promise<Route> {
  expect(existsSync(join(process.cwd(), ROUTE)), `${ROUTE} is not written yet`).toBe(true);
  const path: string = "@/app/api/keep-signed-in/route";
  return vi.importActual<Route>(path);
}

/** The player's app calls on this browser's behalf. Returns the cookies the answer sets, by name. */
async function renew(browser: Browser, after?: Ask["after"]): Promise<{ set: string[]; reads: number }> {
  const post = (await route()).POST;
  expect(post, "the route does not answer a POST").toBeTypeOf("function");
  const { answer, changes, reads } = await request(
    browser,
    async () => {
      const cookie = [...als.getStore()!.sent].map(([name, value]) => `${name}=${value}`).join("; ");
      return post!(
        new NextRequest("https://app.example.invalid/api/keep-signed-in", {
          method: "POST",
          headers: { origin: "https://app.example.invalid", "sec-fetch-site": "same-origin", ...(cookie ? { cookie } : {}) },
        }),
      );
    },
    after,
  );
  // Whoever asks and whatever was done, the answer is the same.
  expect(answer.status).toBe(204);
  expect(await answer.text()).toBe("");
  // A cookie may be set on the answer itself as well as through `cookies()`.
  const onTheAnswer = answer.headers.getSetCookie().map((line): Change => {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    const age = attributes.map((a) => /^max-age=(-?\d+)$/i.exec(a)?.[1]).find((n) => n !== undefined);
    const equals = pair.indexOf("=");
    return { name: pair.slice(0, equals), value: decodeURIComponent(pair.slice(equals + 1)) || null, options: age ? { maxAge: Number(age) } : {} };
  });
  arrive(browser, onTheAnswer);
  return { set: [...new Set([...changes, ...onTheAnswer].map((c) => c.name))], reads };
}

let organizationId = "";
let events: string[] = [];
let made = 0;

async function somebody(name = "Zz Somebody"): Promise<{ id: string; email: string }> {
  return prisma.user.create({
    data: { email: `${MARK}-${++made}@example.invalid`, name, password: "x:unusable", emailVerifiedAt: new Date(SIGNED_IN - DAY) },
    select: { id: true, email: true },
  });
}
const entered = (email: string, eventId: string, role = "player") => prisma.account.create({ data: { eventId, email, name: "Zz Somebody", role } });
const seated = (userId: string, role: string) => prisma.organizationMember.create({ data: { organizationId, userId, role } });

/** A player entered in both tournaments, signed in on this browser at the start of the story. */
async function playerSignedIn() {
  const person = await somebody();
  for (const eventId of events) await entered(person.email, eventId);
  const phone = newBrowser();
  at(0);
  await signIn(phone, person.id);
  return { ...person, phone };
}

async function resetLink(userId: string): Promise<string> {
  const token = randomBytes(16).toString("hex");
  await prisma.passwordResetToken.create({
    data: { userId, tokenHash: createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 10 * MINUTE) },
  });
  return token;
}

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.event.deleteMany({ where: { organization: { name: { startsWith: STEM } } } });
  await prisma.courseCatalog.deleteMany({ where: { id: { startsWith: STEM } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

beforeAll(async () => {
  await sweep();
  organizationId = (await prisma.organization.create({ data: { name: `${MARK} Club`, kind: "club" } })).id;
  for (const name of ["Spring", "Autumn"]) {
    const event = await prisma.event.create({
      data: { organizationId, name: `${MARK} ${name}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${name}` },
    });
    events.push(event.id);
  }
  // Twice through the same module: the first load is slow, and not a test's business.
  if (existsSync(join(process.cwd(), ROUTE))) await route();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.OWNER_EMAILS;
  delete process.env.SIGNIN_ALLOW_EMAILS;
});
afterAll(async () => {
  try {
    await sweep();
  } finally {
    events = [];
    await prisma.$disconnect();
  }
});

/** Everybody who holds other people's details: a club's staff, a tournament's, and the platform's owner, who has no seat anywhere. */
const STAFF: Array<[string, (person: { id: string; email: string }) => Promise<unknown>]> = [
  ["a club's owner", (p) => seated(p.id, "owner")],
  ["a club's admin", (p) => seated(p.id, "admin")],
  ["somebody in a club's staff pool", (p) => seated(p.id, "member")],
  ["one tournament's admin", (p) => entered(p.email, events[0], "admin")],
  ["one tournament's assistant", (p) => entered(p.email, events[0], "assistant")],
  ["the platform's owner, with no seat anywhere", async (p) => void (process.env.OWNER_EMAILS = p.email)],
];

describe("1: how long a sign-in lasts", () => {
  it("a player is in after seven days and a minute", async () => {
    const { id, phone } = await playerSignedIn();
    const cookie = held(phone, "ng_session");
    at(7 * DAY + MINUTE);
    expect(await serverLetsIn(cookie)).toBe(id);
    expect(await whoIsIn(phone), "the server would let them in, and the browser has dropped the cookie").toBe(id);
  });

  it("a player is in after thirty days less a minute", async () => {
    const { id, phone } = await playerSignedIn();
    at(30 * DAY - MINUTE);
    expect(await whoIsIn(phone)).toBe(id);
  });

  it("a player is out after thirty days and a minute, whatever the browser kept", async () => {
    const { id, phone } = await playerSignedIn();
    const cookie = held(phone, "ng_session");
    expect(await serverLetsIn(cookie), "CONTROL").toBe(id);
    at(30 * DAY + MINUTE);
    expect(await serverLetsIn(cookie)).toBeNull();
    expect(await whoIsIn(phone)).toBeNull();
  });

  for (const [who, makeStaff] of STAFF) {
    it(`${who} is in after seven days less a minute and out a minute past them`, async () => {
      const person = await somebody();
      await makeStaff(person);
      const browser = newBrowser();
      await signIn(browser, person.id);
      const cookie = held(browser, "ng_session");
      at(7 * DAY - MINUTE);
      expect(await serverLetsIn(cookie)).toBe(person.id);
      at(7 * DAY + MINUTE);
      expect(await serverLetsIn(cookie)).toBeNull();
      expect(held(browser, "ng_session"), "the browser kept a staff sign-in past its seven days").toBe("");
    });
  }

  it("a player made staff on day ten is out at the next screen, and was in until then", async () => {
    const { id, email, phone } = await playerSignedIn();
    at(10 * DAY);
    expect(await whoIsIn(phone)).toBe(id);
    await prisma.account.update({ where: { eventId_email: { eventId: events[0], email } }, data: { role: "assistant" } });
    expect(await whoIsIn(phone)).toBeNull();
  });

  it("a player given a club seat on day three is in until day seven, and out after it", async () => {
    const { id, phone } = await playerSignedIn();
    const cookie = held(phone, "ng_session");
    at(3 * DAY);
    await seated(id, "admin");
    expect(await serverLetsIn(cookie)).toBe(id);
    at(7 * DAY - MINUTE);
    expect(await serverLetsIn(cookie)).toBe(id);
    at(7 * DAY + MINUTE);
    expect(await serverLetsIn(cookie)).toBeNull();
  });
});

describe("2: visiting renews a player's sign-in", () => {
  it("not in its first day; after that, once", async () => {
    const { phone } = await playerSignedIn();
    at(DAY - MINUTE);
    expect((await renew(phone)).set).toEqual([]);
    at(DAY + MINUTE);
    expect((await renew(phone)).set).toEqual(["ng_session"]);
    for (let i = 0; i < 9; i++) expect((await renew(phone)).set, "renewed again within the day").toEqual([]);
  });

  it("renewed on day 29, they are in on day 58 and out on day 60", async () => {
    const { id, phone } = await playerSignedIn();
    at(29 * DAY);
    expect((await renew(phone)).set).toEqual(["ng_session"]);
    const cookie = held(phone, "ng_session");
    at(58 * DAY);
    expect(await whoIsIn(phone)).toBe(id);
    at(60 * DAY);
    expect(await serverLetsIn(cookie)).toBeNull();
  });

  for (const [who, makeStaff] of STAFF) {
    it(`never for staff: ${who}`, async () => {
      const person = await somebody();
      const browser = newBrowser();
      await signIn(browser, person.id);
      at(2 * DAY);
      // CONTROL: the same person, still a player, is renewed.
      expect((await renew(browser)).set).toEqual(["ng_session"]);
      await makeStaff(person);
      at(4 * DAY);
      expect((await renew(browser)).set).toEqual([]);
      expect(await whoIsIn(browser), "still inside their seven days").toBe(person.id);
    });
  }

  /** Two who ran something and stop, by the row that made them staff. Neither is left with a seat anywhere. */
  const STOPPED: Array<[string, (p: { id: string; email: string }) => Promise<unknown>, (p: { id: string; email: string }) => Promise<unknown>]> = [
    ["a club's admin", (p) => seated(p.id, "admin"), (p) => prisma.organizationMember.deleteMany({ where: { userId: p.id } })],
    [
      "one tournament's assistant",
      (p) => entered(p.email, events[0], "assistant"),
      (p) => prisma.account.update({ where: { eventId_email: { eventId: events[0], email: p.email } }, data: { role: "player" } }),
    ],
  ];
  for (const [who, makeStaff, stop] of STOPPED) {
    it(`${who} who stops on day three and visits on day four has a player's thirty days from that visit`, async () => {
      const person = await somebody();
      await makeStaff(person);
      const browser = newBrowser();
      await signIn(browser, person.id);
      at(2 * DAY);
      expect((await renew(browser)).set, "CONTROL: still staff").toEqual([]);
      at(3 * DAY);
      await stop(person);
      at(4 * DAY);
      expect((await renew(browser)).set, "they are a player now").toEqual(["ng_session"]);
      const cookie = held(browser, "ng_session");
      at(33 * DAY);
      expect(await whoIsIn(browser)).toBe(person.id);
      at(35 * DAY);
      expect(await serverLetsIn(cookie)).toBeNull();
    });

    it(`${who} who stops on day three and does not visit is asked to sign in after the seven days they were given`, async () => {
      const person = await somebody();
      await makeStaff(person);
      const browser = newBrowser();
      await signIn(browser, person.id);
      at(3 * DAY);
      await stop(person);
      at(7 * DAY - MINUTE);
      expect(await whoIsIn(browser), "CONTROL").toBe(person.id);
      at(7 * DAY + MINUTE);
      expect(await whoIsIn(browser)).toBeNull();
    });
  }

  it("visited every 25 days, a sign-in still ends 180 days after it began", async () => {
    const { id, phone } = await playerSignedIn();
    for (let day = 25; day <= 175; day += 25) {
      at(day * DAY);
      expect((await renew(phone)).set, `day ${day}`).toEqual(["ng_session"]);
    }
    const cookie = held(phone, "ng_session");
    at(180 * DAY - 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBe(id);
    at(180 * DAY + 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBeNull();
    phone.jar.set("ng_session", { value: cookie, until: Infinity });
    expect((await renew(phone)).set).toEqual([]);
  });

  it("signing in again starts the 180 days again", async () => {
    const { id, phone } = await playerSignedIn();
    for (let day = 25; day <= 175; day += 25) {
      at(day * DAY);
      expect((await renew(phone)).set).toEqual(["ng_session"]);
    }
    await signIn(phone, id);
    at(200 * DAY);
    expect((await renew(phone)).set).toEqual(["ng_session"]);
    expect(await whoIsIn(phone)).toBe(id);
  });

  it("a cookie from before the change still signs its player in, is renewed, and its 180 days count from the day it was given", async () => {
    const { id } = await playerSignedIn();
    const phone = newBrowser();
    // As every cookie was written until now: who, and when, in seconds.
    phone.jar.set("ng_session", { value: sign(`${id}~${Math.floor(SIGNED_IN / 1000).toString(36)}`), until: Infinity });
    at(3 * DAY);
    expect(await whoIsIn(phone)).toBe(id);
    for (let day = 5; day <= 175; day += 17) {
      at(day * DAY);
      expect((await renew(phone)).set, `day ${day}`).toEqual(["ng_session"]);
    }
    const cookie = held(phone, "ng_session");
    at(180 * DAY - 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBe(id);
    at(180 * DAY + 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBeNull();
  });

  it("nothing for somebody with no session, a session that is over, an address no longer proved, or an account that is gone", async () => {
    const { id, phone } = await playerSignedIn();
    at(2 * DAY);
    const copy = (): Browser => ({ jar: new Map(phone.jar), sets: [] });
    expect((await renew(copy())).set, "CONTROL").toEqual(["ng_session"]);
    expect((await renew(newBrowser())).set).toEqual([]);

    const over = copy();
    over.jar.set("ng_session", { value: held(phone, "ng_session"), until: Infinity });
    at(31 * DAY);
    expect((await renew(over)).set).toEqual([]);

    at(2 * DAY);
    await prisma.user.update({ where: { id }, data: { emailVerifiedAt: null } });
    expect((await renew(copy())).set).toEqual([]);
    await prisma.user.update({ where: { id }, data: { emailVerifiedAt: new Date() } });
    await prisma.user.delete({ where: { id } });
    expect((await renew(copy())).set).toEqual([]);
  });

  it("nothing while sign-ins are held", async () => {
    const { phone } = await playerSignedIn();
    at(2 * DAY);
    process.env.SIGNIN_ALLOW_EMAILS = `${MARK}-let-in@example.invalid`;
    expect((await renew(phone)).set).toEqual([]);
    delete process.env.SIGNIN_ALLOW_EMAILS;
    expect((await renew(phone)).set, "CONTROL").toEqual(["ng_session"]);
  });

  it("only a POST: a link or a picture that names the address renews nobody", async () => {
    expect((await route()).GET).toBeUndefined();
  });
});

describe("3: a reset or Sign out everywhere ends every earlier sign-in, at whatever moment it lands", () => {
  type Story = { phone: Browser; laptop: Browser; id: string };
  const ENDINGS: Array<[string, (s: Story) => Promise<unknown>, "in" | "out"]> = [
    ["a password reset", async (s) => request(s.laptop, async () => resetPassword(await resetLink(s.id), NEW_PASSWORD)), "in"],
    ["Sign out everywhere", (s) => request(s.laptop, () => signOutEverywhereAction()), "out"],
  ];
  /** Two days in, with a laptop signed in as well. */
  async function twoBrowsers(): Promise<Story> {
    const { id, phone } = await playerSignedIn();
    const laptop = newBrowser();
    await signIn(laptop, id);
    at(2 * DAY);
    return { id, phone, laptop };
  }

  for (const [ending, end, laptopIs] of ENDINGS) {
    it(`${ending}, then the phone's renewal: nothing is set and the phone is out`, async () => {
      const control = await twoBrowsers();
      expect((await renew(control.phone)).set, "CONTROL").toEqual(["ng_session"]);
      const story = await twoBrowsers();
      await end(story);
      expect((await renew(story.phone)).set).toEqual([]);
      expect(await whoIsIn(story.phone)).toBeNull();
      expect(await whoIsIn(story.laptop)).toBe(laptopIs === "in" ? story.id : null);
    });

    // The clock the ending is written by, against the renewal's: the same second, later, and a server a little behind.
    for (const [when, apart] of [["in the same second", 0], ["two seconds later", 2_000], ["by a server 30 seconds behind", -30_000]] as const) {
      it(`${ending} ${when}, after each thing the phone's renewal reads in turn: the phone is out`, async () => {
        const reads = (await renew((await twoBrowsers()).phone)).reads;
        expect(reads, "CONTROL: the renewal read nothing").toBeGreaterThan(0);
        for (let read = 1; read <= reads; read++) {
          const story = await twoBrowsers();
          let landed = false;
          await renew(story.phone, async (n) => {
            if (n !== read || landed) return;
            landed = true;
            at(2 * DAY + apart);
            await end(story);
          });
          expect(landed, `CONTROL: the renewal never made read ${read}`).toBe(true);
          at(2 * DAY + 5_000);
          expect(await whoIsIn(story.phone), `it landed after read ${read} of ${reads} and the phone is still signed in`).toBeNull();
          expect(await whoIsIn(story.laptop), "the person's own browser").toBe(laptopIs === "in" ? story.id : null);
        }
      });
    }
  }
});

describe("4: a renewal leaves the open tournament alone", () => {
  /** The tournament this person would NOT be shown with none chosen, so that a lost choice is seen. */
  async function withTheOtherOneOpen() {
    const person = await playerSignedIn();
    const shownFirst = await eventOpen(person.phone);
    expect(events, "CONTROL").toContain(shownFirst);
    const other = events.find((id) => id !== shownFirst)!;
    await request(person.phone, () => setActiveEvent(other));
    expect(await eventOpen(person.phone)).toBe(other);
    return { ...person, shownFirst: shownFirst!, other };
  }

  it("the tournament they opened is still open after every renewal, for as long as they are signed in", async () => {
    const { phone, other } = await withTheOtherOneOpen();
    for (let day = 5; day <= 175; day += 17) {
      at(day * DAY);
      expect((await renew(phone)).set).toEqual(["ng_session"]);
      expect(await eventOpen(phone), `day ${day}`).toBe(other);
    }
  });

  it("another tournament opened while a renewal is on its way stays the one that is open", async () => {
    const { phone, shownFirst, other } = await withTheOtherOneOpen();
    at(2 * DAY);
    const { set } = await renew(phone, async (n) => {
      if (n === 1) await request(phone, () => setActiveEvent(shownFirst));
    });
    expect(set, "CONTROL: nothing was renewed").toContain("ng_session");
    expect(shownFirst).not.toBe(other);
    expect(await eventOpen(phone)).toBe(shownFirst);
  });

  it("signing in still clears it", async () => {
    const { id, phone, shownFirst } = await withTheOtherOneOpen();
    await signIn(phone, id);
    expect(await eventOpen(phone)).toBe(shownFirst);
  });

  it("signing out still clears it, from the browser itself", async () => {
    const { phone } = await withTheOtherOneOpen();
    expect(held(phone, "ng_active_event"), "CONTROL: the browser holds no open tournament to clear").not.toBe("");
    await request(phone, () => signOutAction());
    expect(held(phone, "ng_session"), "CONTROL: they were not signed out").toBe("");
    // Asked of the browser: signing in clears it as well, so the next person's first screen cannot tell the two apart.
    expect(held(phone, "ng_active_event"), "signing out left the open tournament behind").toBe("");
  });
});

describe("5: a press of their own that makes a player staff leaves them signed in", () => {
  /** Named with the mark: an organization made for a person is called after them, and the sweep finds it by its name. */
  async function nobodysStaff() {
    const person = await somebody(`${MARK} Somebody`);
    const phone = newBrowser();
    at(0);
    await signIn(phone, person.id);
    return { ...person, phone };
  }
  async function catalogued(): Promise<string> {
    const id = `${MARK}-links`;
    await prisma.courseCatalog.upsert({
      where: { id },
      update: {},
      create: {
        id,
        name: `${MARK} Links`,
        city: "Nowhere",
        par: 72,
        pars: JSON.stringify([4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5]),
        yards: JSON.stringify([400, 390, 170, 520, 410, 380, 160, 405, 530, 395, 175, 415, 510, 385, 400, 165, 420, 525]),
        strokeIndex: JSON.stringify([1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18]),
      },
    });
    return id;
  }
  const casualRound = () =>
    createMatch({
      name: `${MARK} Sunday game`,
      format: "Stroke Play",
      holes: 18,
      useHandicaps: false,
      players: [{ name: `${MARK} Somebody` }, { name: `${MARK} Guest` }],
    });
  const PRESSES: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
    ["a casual round", casualRound],
    ["their first tournament", () => createEvent(`${MARK} First Medal`, "custom", "single", `${MARK} Society`, undefined, true, "community")],
    ["a course added for the round they are setting up", async () => importCourseFromDirectory(await catalogued())],
  ];

  for (const [what, press] of PRESSES) {
    it(`${what}, pressed on day ten: they are in on the next screen, and for seven days from that press`, async () => {
      const { id, phone } = await nobodysStaff();
      at(10 * DAY);
      expect(await prisma.organizationMember.count({ where: { userId: id } }), "CONTROL: already staff").toBe(0);
      const { answer } = await request(phone, press);
      expect(answer.ok, answer.error).toBe(true);
      expect(await prisma.organizationMember.count({ where: { userId: id } }), "CONTROL: the press did not make them staff").toBe(1);
      expect(await whoIsIn(phone), "their own press signed them out").toBe(id);
      const cookie = held(phone, "ng_session");
      at(17 * DAY - 5 * MINUTE);
      expect(await serverLetsIn(cookie)).toBe(id);
      at(17 * DAY + 5 * MINUTE);
      expect(await serverLetsIn(cookie)).toBeNull();
    });
  }

  it("a course added on day ten, then the round it was added for: the round is made and is the one they have open", async () => {
    const { id, phone } = await nobodysStaff();
    at(10 * DAY);
    const course = (await request(phone, async () => importCourseFromDirectory(await catalogued()))).answer;
    expect(course.ok, course.error).toBe(true);
    const round = (await request(phone, casualRound)).answer;
    expect(round.ok, round.error).toBe(true);
    expect(await whoIsIn(phone)).toBe(id);
    expect(await eventOpen(phone)).toBe(round.eventId);
  });

  it("CONTROL: a club seat given by somebody else on day ten still asks them to sign in", async () => {
    const { id, phone } = await nobodysStaff();
    at(10 * DAY);
    expect(await whoIsIn(phone)).toBe(id);
    await seated(id, "member");
    expect(await whoIsIn(phone)).toBeNull();
    expect((await renew(phone)).set).toEqual([]);
  });

  it("a press of their own does not go past 180 days from the day they signed in", async () => {
    const { id, phone } = await nobodysStaff();
    for (let day = 25; day <= 175; day += 25) {
      at(day * DAY);
      expect((await renew(phone)).set, `day ${day}`).toEqual(["ng_session"]);
    }
    at(178 * DAY);
    const { answer } = await request(phone, casualRound);
    expect(answer.ok, answer.error).toBe(true);
    const cookie = held(phone, "ng_session");
    at(180 * DAY - 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBe(id);
    at(180 * DAY + 5 * MINUTE);
    expect(await serverLetsIn(cookie)).toBeNull();
  });
});

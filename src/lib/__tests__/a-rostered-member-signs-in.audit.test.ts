import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";

/**
 * A MEMBER ON THE CLUB'S ROSTER SIGNS IN TO THEIR CLUB (2026-12-14), on real rows.
 *
 * A secretary imports the members; one of them opens TourneyHQ for the first
 * time. Two doors were both wrong for them:
 *
 *   "Invited, and never set a password?"  answered "check your inbox" and sent
 *      nothing, because only an event seat or a staff seat was looked for
 *   "Sign up"  worked, and made them the owner of a new, empty club beside
 *      the one they belong to. The same for a player an organizer had entered
 *      by hand, who has a seat and no account yet
 *
 * Both now end in the club's own tournaments, with no second club. What must
 * not change is held here too: the two doors still answer every address alike,
 * a name already on an account is never overwritten, and an address nobody
 * knows still gets the club it asked for.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const browsers = vi.hoisted(() => ({ current: new Map<string, string>() }));
const went = vi.hoisted(() => ({ to: "" }));
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; code: string; purpose: string }> }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = browsers.current.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void browsers.current.set(name, value),
    delete: (name: string) => void browsers.current.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    went.to = to;
  },
}));
// The mailer: what the inbox would receive, and nothing else changed.
vi.mock("@/lib/email", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/email")>();
  return {
    ...real,
    sendEmailCodeEmail: async (to: string, code: string, purpose: string) => {
      mail.sent.push({ to, code, purpose });
      return { ok: true };
    },
  };
});

import { getSession } from "@/lib/auth";
import { claimPassword, enterTournament, signInWithPassword, signUp, verifyEmailCode } from "@/app/actions/auth";

const prisma = new PrismaClient();
/** Every row this file makes starts with this, so a killed run's rows are swept by the next. */
const STEM = "zz-rostered-in";
const MARK = `${STEM}-${process.pid}`;
const at = (who: string) => `${MARK}-${who}@example.invalid`;
const PASSWORD = "four-Putts-then-87-home";
const CHECK_YOUR_INBOX = { ok: false, needsCode: true };
const WHO = ["claims", "signs-up", "entered-by-hand", "named", "lapsed", "nobody", "new-here"];

/** A fresh browser: an empty cookie jar, and nowhere gone yet. */
function newBrowser() {
  browsers.current = new Map();
  went.to = "";
}
const mailTo = (to: string) => mail.sent.filter((m) => m.to === to);
/** The newest code the inbox of `to` holds. */
function lastCode(to: string): string {
  const mine = mailTo(to);
  expect(mine.length, `no code was emailed to ${to}`).toBeGreaterThan(0);
  return mine[mine.length - 1].code;
}
const userOf = (email: string) => prisma.user.findUniqueOrThrow({ where: { email } });
const seatsAtClubs = async (email: string) =>
  prisma.organizationMember.findMany({ where: { user: { email } }, select: { role: true, organizationId: true } });

let orgId = "";
let otherOrgId = "";
let open = "";
let elsewhere = "";

async function sweep() {
  await prisma.event.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: STEM } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: STEM } } });
}

const event = async (organizationId: string, name: string) =>
  (
    await prisma.event.create({
      data: { organizationId, name: `${MARK} ${name}`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${name}` },
      select: { id: true },
    })
  ).id;

beforeAll(async () => {
  await sweep();
  orgId = (await prisma.organization.create({ data: { name: `${MARK} Society`, kind: "society" } })).id;
  otherOrgId = (await prisma.organization.create({ data: { name: `${MARK} Other Club`, kind: "club" } })).id;
  open = await event(orgId, "Open");
  elsewhere = await event(otherOrgId, "Elsewhere");
  // The import: names and addresses on the club's list, and no account anywhere.
  // One address in capitals, as a club's own file has them.
  await prisma.member.createMany({
    data: [
      { organizationId: orgId, name: "Zz Rhona Fairway", email: at("claims").toUpperCase(), status: "active" },
      { organizationId: orgId, name: "Zz Listed Name", email: at("signs-up"), status: "active" },
      { organizationId: orgId, name: "Zz Listed Name", email: at("named"), status: "active" },
      { organizationId: orgId, name: "Zz Lapsed", email: at("lapsed"), status: "inactive" },
    ],
  });
  // A player an organizer entered by hand: a seat in one event, no account.
  await prisma.account.create({ data: { eventId: elsewhere, email: at("entered-by-hand"), name: "Zz Entered", role: "player" } });
  // Somebody who already has a name on an account and never set a password.
  await prisma.user.create({ data: { email: at("named"), name: "Zz Chosen Name" } });
});

afterAll(async () => {
  try {
    for (const k of WHO.map((w) => createHash("sha256").update(at(w)).digest("hex"))) {
      await prisma.rateLimitHit.deleteMany({ where: { key: { contains: k } } }).catch(() => {});
    }
    // Any club a sign-up here made: found through its owner, so nothing but this run's rows can be reached.
    const made = await prisma.organizationMember.findMany({ where: { user: { email: { startsWith: MARK } } }, select: { organizationId: true } });
    await prisma.event.deleteMany({ where: { id: { in: [open, elsewhere] } } });
    await prisma.organization.deleteMany({ where: { id: { in: [orgId, otherOrgId, ...made.map((m) => m.organizationId)] } } });
    await sweep();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a member known only to the club's roster", () => {
  it("sets their first password, types the code, and their club's tournament opens", async () => {
    newBrowser();
    const email = at("claims");
    expect(await claimPassword(email, PASSWORD)).toEqual(CHECK_YOUR_INBOX);
    expect(await getSession(), "nobody is signed in before the code").toBeNull();
    expect((await userOf(email)).name, "a name was filed before the address was proved").toBe("");

    await verifyEmailCode(email, lastCode(email));
    expect(went.to).toBe("/choose");
    expect((await userOf(email)).name, "the name the club has for them").toBe("Zz Rhona Fairway");
    expect(await getSession()).toMatchObject({ email, eventId: open, role: "player", viewRole: "player" });
    expect(await seatsAtClubs(email), "a seat at a club was made for a roster member").toEqual([]);

    // The press that was refused: "You don't have access to that tournament".
    await enterTournament(open);
    expect(went.to).toBe("/me");
    // CONTROL: another club's tournament is still refused.
    await expect(enterTournament(elsewhere)).rejects.toThrow("You don't have access to that tournament");
  });

  it("who signs up instead gets their club, not a new empty one", async () => {
    newBrowser();
    const email = at("signs-up");
    expect(await signUp("Zz Typed Name", email, PASSWORD, "club")).toEqual(CHECK_YOUR_INBOX);
    await verifyEmailCode(email, lastCode(email));
    expect(went.to).toBe("/choose");
    expect(await seatsAtClubs(email), "they were made the owner of a club of their own").toEqual([]);
    expect((await userOf(email)).name, "the name they typed, not the roster's").toBe("Zz Typed Name");
    expect(await getSession()).toMatchObject({ email, eventId: open, role: "player" });

    // And the password they chose is theirs: a second sign-in, same browser, no code.
    went.to = "";
    await signInWithPassword(email, PASSWORD);
    expect(went.to).toBe("/choose");
  });

  it("keeps a name already on the account", async () => {
    newBrowser();
    const email = at("named");
    expect(await claimPassword(email, PASSWORD)).toEqual(CHECK_YOUR_INBOX);
    await verifyEmailCode(email, lastCode(email));
    expect((await userOf(email)).name).toBe("Zz Chosen Name");
  });
});

describe("a player an organizer entered by hand", () => {
  it("who signs up gets that tournament, not a new empty club", async () => {
    newBrowser();
    const email = at("entered-by-hand");
    expect(await signUp("Zz Entered Player", email, PASSWORD, "club")).toEqual(CHECK_YOUR_INBOX);
    await verifyEmailCode(email, lastCode(email));
    expect(await seatsAtClubs(email)).toEqual([]);
    expect(await getSession()).toMatchObject({ email, eventId: elsewhere, role: "player" });
  });
});

describe("everybody else is answered as before", () => {
  it("a lapsed member and a stranger read the same words, and no code goes to either", async () => {
    for (const who of ["lapsed", "nobody"]) {
      newBrowser();
      expect(await claimPassword(at(who), PASSWORD), who).toEqual(CHECK_YOUR_INBOX);
      expect(mailTo(at(who)), `a code was sent to ${who}`).toEqual([]);
    }
  });

  it("CONTROL: an address no club knows still signs up to the club it asked for, as its owner", async () => {
    newBrowser();
    const email = at("new-here");
    expect(await signUp(`${STEM} Newcomer`, email, PASSWORD, "club")).toEqual(CHECK_YOUR_INBOX);
    await verifyEmailCode(email, lastCode(email));
    const seats = await seatsAtClubs(email);
    expect(seats.map((s) => s.role)).toEqual(["owner"]);
    expect([orgId, otherOrgId]).not.toContain(seats[0].organizationId);
  });
});

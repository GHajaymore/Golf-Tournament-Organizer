import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { completeAnyway } from "./complete-anyway";

/**
 * P1, THE CONTROLS: green on main (ba8eab5c9) and green after the cure.
 *
 * The red rows are in `a-free-event-keeps-its-last-day.audit.test.ts`; the rule is written out there. These
 * hold the other side of the club's midnight, so a cure that keeps every tournament a day longer — or a club
 * EAST of London a day longer than its fourteen — is caught as surely as the early removal.
 *
 * Worked by hand from the zone's offset:
 *
 *   New York: first round Sat 13 Mar 2027; UTC-4 from Sun 14 Mar. The club's Sat 27 Mar begins at
 *     2027-03-27T04:00Z. At 01:00 on the 27th (05:00Z) the tournament may go, and the sweep takes it.
 *   Pago Pago (UTC-11): first round Sat 6 Feb 2027; the club's 20 Feb begins at 2027-02-20T11:00Z. At 00:30
 *     on the 20th (11:30Z) the sweep takes it.
 *   Kiritimati (UTC+14 all year, the far east of the clock). First round Sat 6 Feb 2027; the club's 6 Feb
 *     began at 2027-02-05T10:00Z and its 20 Feb begins at 2027-02-19T10:00Z. At 23:30 on Fri 19 Feb
 *     (09:30Z) the tournament is still there; on Sat 20 Feb at the sweep's hour, 03:00Z (17:00 at the club),
 *     the club's fourteen days are over and it is taken. The dashboard names Sat 20 Feb.
 *
 * COMPLETED (the Golf Product Lead, 22 Dec 2026): kept through the whole of the club's C+15, gone once C+16 has
 * begun at the club, and never a day later. Kiritimati, completed Sat 6 Feb 2027 at 20:00 club time
 * (2027-02-06T06:00Z): C+16, Mon 22 Feb, begins at 2027-02-21T10:00Z.
 *   G6  the sweep's hour on Mon 22 Feb, 2027-02-22T03:00Z (17:00 at the club): GONE.
 *   G7  half an hour into Mon 22 Feb at the club, 2027-02-21T10:30Z: GONE. The other side of the club's midnight
 *       from R7 (23:30 on Sun 21 Feb, kept) in the red file; a cure that counted London's midnight would keep it
 *       until 2027-02-22T00:00Z, fourteen hours into the club's C+16.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p1c";
const session = { email: "", name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin", userId: "", accountId: "" };

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

const { stampParClocks, sweepClosedPar } = await import("@/lib/services/par-sweep");
const { createEvent, setEventStatus } = await import("@/app/actions/tournament");

const emailFor = (who: string) => `${TAG}-${who}@example.invalid`;

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** A free club in `zone`, its secretary signed in, one tournament of theirs launched (as the red file makes it). */
async function launchedIn(zone: string, who: string): Promise<string> {
  session.email = emailFor(who);
  session.eventId = "";
  const user = await prisma.user.create({ data: { email: session.email, name: `${TAG} ${who}` } });
  await prisma.organization.create({
    data: {
      name: `${TAG} ${who}`,
      kind: "club",
      timeZone: zone,
      subscription: { create: { plan: "free", planTermsApply: true } },
      members: { create: { userId: user.id, role: "owner" } },
    },
  });
  const made = await createEvent(`${TAG} ${who} medal`, "custom", "single");
  expect(made.ok, `PRECONDITION: the tournament was not made (${JSON.stringify(made)})`).toBe(true);
  const ev = await prisma.event.findFirstOrThrow({ where: { name: `${TAG} ${who} medal` }, select: { id: true } });
  await prisma.event.update({ where: { id: ev.id }, data: { status: "live", launchedAt: new Date() } });
  await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} Orla Penwick`, handicap: 12, seed: 1, status: "confirmed" } });
  session.eventId = ev.id;
  return ev.id;
}

/** Complete it, confirmed, with the clock at `instant` (only the Date is faked). */
async function completeAt(id: string, instant: Date) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(instant);
  const answer = await completeAnyway((yes) => setEventStatus(id, "completed", true, yes)).finally(() => vi.useRealTimers());
  expect(answer.ok, `PRECONDITION: completing was refused (${answer.error ?? ""})`).toBe(true);
  const ev = await prisma.event.findUniqueOrThrow({ where: { id }, select: { status: true, closesAt: true } });
  expect(ev.status, "PRECONDITION: the tournament is not completed").toBe("completed");
  expect(ev.closesAt, "PRECONDITION: completing stamped no closing moment, so this row proves nothing").not.toBeNull();
}

const clubs: Record<string, string> = {};

async function parClub(zone: string): Promise<string> {
  const org = await prisma.organization.create({
    data: {
      name: `${TAG} ${zone}`,
      kind: "club",
      timeZone: zone,
      subscription: { create: { plan: "free", planTermsApply: true } },
    },
    select: { id: true },
  });
  return org.id;
}

async function tournament(zone: string, name: string, firstRound: string): Promise<string> {
  const ev = await prisma.event.create({
    data: {
      organizationId: clubs[zone],
      name: `${TAG} ${name}`,
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      status: "live",
      shape: "series",
      shareToken: `${TAG}-${name}-${Math.random().toString(36).slice(2)}`.replace(/\s+/g, "-"),
      stages: { create: [{ position: 0, type: "Stroke Play Round", format: "Stroke Play", playedOn: firstRound }] },
    },
    select: { id: true },
  });
  return ev.id;
}

const exists = async (id: string) => (await prisma.event.count({ where: { id } })) === 1;

async function dayNamed(id: string, zone: string): Promise<string | null> {
  const at = (await prisma.event.findUnique({ where: { id }, select: { closesAt: true } }))?.closesAt ?? null;
  if (!at) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

const NEW_YORK = "America/New_York";
const PAGO_PAGO = "Pacific/Pago_Pago";
const KIRITIMATI = "Pacific/Kiritimati";

beforeAll(async () => {
  await scrub();
  for (const zone of [NEW_YORK, PAGO_PAGO, KIRITIMATI]) clubs[zone] = await parClub(zone);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("P1 controls: once the club's fourteenth day is over, the tournament goes; never later than that day's sweep", () => {
  it("G1 (New York): at 01:00 on Sat 27 Mar 2027, club time, the sweep takes it", async () => {
    const id = await tournament(NEW_YORK, "ny after", "2027-03-13");
    await stampParClocks(new Date("2027-03-13T16:00:00Z"));
    expect(await dayNamed(id, NEW_YORK), "the clock was never started, so this row proves nothing").not.toBeNull();
    await sweepClosedPar(new Date("2027-03-27T05:00:00Z"));
    expect(await exists(id), "a free tournament outlived its fourteen days in New York").toBe(false);
  });

  it("G2 (Pago Pago): at 00:30 on Sat 20 Feb 2027, club time, the sweep takes it", async () => {
    const id = await tournament(PAGO_PAGO, "pago after", "2027-02-06");
    await stampParClocks(new Date("2027-02-06T23:00:00Z"));
    expect(await dayNamed(id, PAGO_PAGO), "the clock was never started, so this row proves nothing").not.toBeNull();
    await sweepClosedPar(new Date("2027-02-20T11:30:00Z"));
    expect(await exists(id), "a free tournament outlived its fourteen days in Pago Pago").toBe(false);
  });

  it("G3 (Kiritimati, UTC+14): still there at 23:30 on Fri 19 Feb 2027, its fourteenth day, club time", async () => {
    const id = await tournament(KIRITIMATI, "kiri last day", "2027-02-06");
    // 15:00 on the round's day at the club.
    await stampParClocks(new Date("2027-02-06T01:00:00Z"));
    expect(await dayNamed(id, KIRITIMATI), "the clock was never started, so this row proves nothing").not.toBeNull();
    await sweepClosedPar(new Date("2027-02-19T09:30:00Z"));
    expect(await exists(id), "a free tournament in Kiritimati was deleted during its fourteenth day").toBe(true);
  });

  it("G4 (Kiritimati): taken by the sweep on Sat 20 Feb 2027, at 17:00 club time (03:00Z)", async () => {
    const id = await tournament(KIRITIMATI, "kiri after", "2027-02-06");
    await stampParClocks(new Date("2027-02-06T01:00:00Z"));
    expect(await dayNamed(id, KIRITIMATI), "the clock was never started, so this row proves nothing").not.toBeNull();
    await sweepClosedPar(new Date("2027-02-20T03:00:00Z"));
    expect(await exists(id), "a club east of London kept a free tournament past its fourteen days").toBe(false);
  });

  it("G5 (Kiritimati): the dashboard names Sat 20 Feb 2027 as the day it closes", async () => {
    const id = await tournament(KIRITIMATI, "kiri day named", "2027-02-06");
    await stampParClocks(new Date("2027-02-06T01:00:00Z"));
    expect(await dayNamed(id, KIRITIMATI)).toBe("2027-02-20");
  });
});

describe("P1 controls: a completed free tournament goes once the club's C+16 has begun, never a day later", () => {
  it("G6 (Kiritimati): completed 20:00 Sat 6 Feb 2027, taken by the sweep at 17:00 on Mon 22 Feb, club time (03:00Z)", async () => {
    const id = await launchedIn(KIRITIMATI, "g6-kiri");
    await completeAt(id, new Date("2027-02-06T06:00:00Z"));
    await sweepClosedPar(new Date("2027-02-22T03:00:00Z"));
    expect(await exists(id), "a club east of London kept a completed free tournament into its sixteenth day after completing").toBe(false);
  });

  it("G7 (Kiritimati): completed 20:00 Sat 6 Feb 2027, taken at 00:30 on Mon 22 Feb, club time (2027-02-21T10:30Z)", async () => {
    const id = await launchedIn(KIRITIMATI, "g7-kiri");
    await completeAt(id, new Date("2027-02-06T06:00:00Z"));
    await sweepClosedPar(new Date("2027-02-21T10:30:00Z"));
    expect(await exists(id), "a completed free tournament in Kiritimati outlived the club's midnight that began its sixteenth day after completing").toBe(false);
  });
});

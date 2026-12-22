import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * P1, HARD CASES WRITTEN BEFORE THE CURE: A FREE TOURNAMENT IS NEVER REMOVED A DAY EARLY.
 *
 * Expected RED on main (ba8eab5c9). The controls that must stay green are in
 * `a-free-event-keeps-its-last-day-controls.audit.test.ts`.
 *
 * The Par terms: a free tournament "is deleted 14 days after its first round is played" (Ajay, 2026-09-29;
 * `close-terms.ts`, LIFESPAN_DAYS). A DAY belongs to the club (`docs/claude/club-clock.md`): the fourteen days
 * are fourteen of the CLUB's days, so a tournament whose first round is on day D is still there for the whole
 * of the club's day D+13, and is removed once the club's D+14 has begun. What the dashboard says ("it closes
 * on X and is deleted then", `LifecycleBar`) is the day it happens: X is the club's D+14.
 *
 * Today `golfBeganAt` reads the round's date as midnight in LONDON (UTC), and `closesAtFrom` adds 14 x 24 hours,
 * so a club west of London loses its tournament while its fourteenth day is still running, and is told the
 * day before.
 *
 * EVERY EXPECTATION IS WORKED BY HAND from the zone's offset, never through the app's day helpers:
 *
 *   New York (H18 F3, the absolute row). First round Sat 13 Mar 2027. US clocks go forward at 02:00 on Sun
 *     14 Mar 2027 (the second Sunday of March), so from then New York is UTC-4. The fourteenth day is Fri
 *     26 Mar; the club's 27 Mar begins at 2027-03-27T04:00Z. The daily sweep runs at 03:00Z (`vercel.json`),
 *     which is 23:00 on Fri 26 Mar in New York: the tournament must still be there then.
 *   Pago Pago (UTC-11 all year, no summer time). First round Sat 6 Feb 2027; the fourteenth day is Fri
 *     19 Feb; the club's 20 Feb begins at 2027-02-20T11:00Z. At 23:30 on 19 Feb (2027-02-20T10:30Z) it must
 *     still be there.
 *
 * Through the app's own doors: `stampParClocks` and `sweepClosedPar`, which the daily cron calls in that order
 * (`api/cron/expire-rounds`). The sweep is handed the instant, as the cron's clock would read it.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p1";

const { stampParClocks, sweepClosedPar } = await import("@/lib/services/par-sweep");

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const clubs: Record<string, string> = {};

/** A club on the free plan's terms, in its own zone. */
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

/** A live tournament whose first round is on `firstRound` (yyyy-mm-dd), nothing else about it unusual. */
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

/** The club's calendar day of the stored closing moment: the day the dashboard names ("it closes on X"). */
async function dayNamed(id: string, zone: string): Promise<string | null> {
  const at = (await prisma.event.findUnique({ where: { id }, select: { closesAt: true } }))?.closesAt ?? null;
  if (!at) return null;
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

const NEW_YORK = "America/New_York";
const PAGO_PAGO = "Pacific/Pago_Pago";

beforeAll(async () => {
  await scrub();
  clubs[NEW_YORK] = await parClub(NEW_YORK);
  clubs[PAGO_PAGO] = await parClub(PAGO_PAGO);
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("P1: the fourteen days are the club's days (expected red on main)", () => {
  it("R1 (absolute row, New York): a tournament first played on Sat 13 Mar 2027 is still there at 23:00 on Fri 26 Mar, club time", async () => {
    const id = await tournament(NEW_YORK, "ny last day", "2027-03-13");
    // The cron's first pass after the round's day has come: 11:00 on the 13th in New York.
    await stampParClocks(new Date("2027-03-13T16:00:00Z"));
    expect(await dayNamed(id, NEW_YORK), "the clock was never started, so this row proves nothing").not.toBeNull();
    // The daily sweep at its hour, 03:00Z: 23:00 on Fri 26 Mar in New York, the fourteenth day.
    await sweepClosedPar(new Date("2027-03-27T03:00:00Z"));
    expect(
      await exists(id),
      "a free tournament in New York was deleted at 23:00 on its fourteenth day (26 Mar), club time: the 14 days were counted from midnight in London",
    ).toBe(true);
  });

  it("R2 (New York): the dashboard names Sat 27 Mar 2027 as the day it closes, not Fri 26 Mar", async () => {
    const id = await tournament(NEW_YORK, "ny day named", "2027-03-13");
    await stampParClocks(new Date("2027-03-13T16:00:00Z"));
    expect(await dayNamed(id, NEW_YORK), "the club is told the day BEFORE its tournament's fourteen days are up").toBe("2027-03-27");
  });

  it("R3 (Pago Pago, UTC-11): a tournament first played on Sat 6 Feb 2027 is still there at 23:30 on Fri 19 Feb, club time", async () => {
    const id = await tournament(PAGO_PAGO, "pago last day", "2027-02-06");
    // Noon on the round's day at the club.
    await stampParClocks(new Date("2027-02-06T23:00:00Z"));
    expect(await dayNamed(id, PAGO_PAGO), "the clock was never started, so this row proves nothing").not.toBeNull();
    // Half an hour before the club's midnight that ends 19 Feb.
    await sweepClosedPar(new Date("2027-02-20T10:30:00Z"));
    expect(
      await exists(id),
      "a free tournament in Pago Pago was deleted at 23:30 on its fourteenth day (19 Feb), club time, eleven and a half hours early",
    ).toBe(true);
  });

  it("R4 (Pago Pago): the dashboard names Sat 20 Feb 2027 as the day it closes, not Fri 19 Feb", async () => {
    const id = await tournament(PAGO_PAGO, "pago day named", "2027-02-06");
    await stampParClocks(new Date("2027-02-06T23:00:00Z"));
    expect(await dayNamed(id, PAGO_PAGO), "the club is told the day BEFORE its tournament's fourteen days are up").toBe("2027-02-20");
  });
});

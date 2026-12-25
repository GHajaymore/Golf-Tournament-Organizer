import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { completeAnyway } from "./complete-anyway";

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
 * COMPLETING (the Golf Product Lead's ruling, 22 Dec 2026, question 1): a free tournament completed on the club's
 * day C is kept, read-only, through the WHOLE of C+15 and deleted on C+16, and the screen names C+16. Today
 * completing stamps `closesAt` fifteen times 24 hours after the press, so a club that completes in the evening
 * west of London loses it during C+15. Worked by hand, the completion at 20:00 on a Saturday, club time:
 *
 *   New York: completed Sat 13 Mar 2027 20:00 EST (UTC-5) = 2027-03-14T01:00Z; US clocks go forward that night,
 *     so C+16, Mon 29 Mar, begins at 2027-03-29T04:00Z (EDT). The sweep's hour, 2027-03-29T03:00Z, is 23:00 on
 *     Sun 28 Mar, day C+15: KEPT. Today closesAt = 2027-03-29T01:00Z: deleted.
 *   Pago Pago (UTC-11): completed Sat 6 Feb 2027 20:00 = 2027-02-07T07:00Z; C+16, Mon 22 Feb, begins at
 *     2027-02-22T11:00Z. At 2027-02-22T10:30Z (23:30 on Sun 21 Feb, C+15): KEPT. Today closesAt 2027-02-22T07:00Z.
 *   Kiritimati (UTC+14): completed Sat 6 Feb 2027 20:00 = 2027-02-06T06:00Z; C+16, Mon 22 Feb, begins at
 *     2027-02-21T10:00Z. At 2027-02-21T09:30Z (23:30 on Sun 21 Feb, C+15): KEPT. Today closesAt 2027-02-21T06:00Z.
 *   The day named (R8): 2027-03-29, 2027-02-22, 2027-02-22.
 *
 * Completed through the door the dashboard presses (`setEventStatus`, confirmed), with the clock set to the
 * moment of the press: the door reads the clock itself, and only the Date is faked (the database is not).
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p1m";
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

/**
 * A free club in `zone` whose secretary is signed in, with one tournament of theirs launched — made through
 * `createEvent` as `free-tournament-deleted-on-close.audit.test.ts` makes one, so Complete is the press it meets.
 */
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
  expect(made.ok,`PRECONDITION: the tournament was not made (${JSON.stringify(made)})`).toBe(true);
  const ev = await prisma.event.findFirstOrThrow({ where: { name: `${TAG} ${who} medal` }, select: { id: true } });
  await prisma.event.update({ where: { id: ev.id }, data: { status: "live", launchedAt: new Date() } });
  await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} Orla Penwick`, handicap: 12, seed: 1, status: "confirmed" } });
  session.eventId = ev.id;
  return ev.id;
}

/** The secretary presses Complete and confirms, with the clock at `instant`. */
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

const KIRITIMATI = "Pacific/Kiritimati";

describe("P1: a completed free tournament is kept through the whole of its fifteenth club day (expected red on main)", () => {
  it("R5 (New York): completed at 20:00 on Sat 13 Mar 2027, it is still there at 23:00 on Sun 28 Mar, club time", async () => {
    const id = await launchedIn(NEW_YORK, "r5-ny");
    await completeAt(id, new Date("2027-03-14T01:00:00Z"));
    await sweepClosedPar(new Date("2027-03-29T03:00:00Z"));
    expect(
      await exists(id),
      "a free tournament completed on Sat 13 Mar in New York was deleted at 23:00 on Sun 28 Mar, its fifteenth day after, club time: fifteen times 24 hours from the press",
    ).toBe(true);
  });

  it("R6 (Pago Pago, UTC-11): completed at 20:00 on Sat 6 Feb 2027, it is still there at 23:30 on Sun 21 Feb, club time", async () => {
    const id = await launchedIn(PAGO_PAGO, "r6-pago");
    await completeAt(id, new Date("2027-02-07T07:00:00Z"));
    await sweepClosedPar(new Date("2027-02-22T10:30:00Z"));
    expect(await exists(id), "a free tournament completed on Sat 6 Feb in Pago Pago was deleted during Sun 21 Feb, its fifteenth day after, club time").toBe(true);
  });

  it("R7 (Kiritimati, UTC+14): completed at 20:00 on Sat 6 Feb 2027, it is still there at 23:30 on Sun 21 Feb, club time", async () => {
    const id = await launchedIn(KIRITIMATI, "r7-kiri");
    await completeAt(id, new Date("2027-02-06T06:00:00Z"));
    await sweepClosedPar(new Date("2027-02-21T09:30:00Z"));
    expect(await exists(id), "a free tournament completed on Sat 6 Feb in Kiritimati was deleted during Sun 21 Feb, its fifteenth day after, club time").toBe(true);
  });

  it("R8: the day it is deleted, as the club's calendar names it, is C+16 in each zone (29 Mar, 22 Feb, 22 Feb 2027)", async () => {
    const cases: Array<{ zone: string; who: string; at: string; day: string }> = [
      { zone: NEW_YORK, who: "r8-ny", at: "2027-03-14T01:00:00Z", day: "2027-03-29" },
      { zone: PAGO_PAGO, who: "r8-pago", at: "2027-02-07T07:00:00Z", day: "2027-02-22" },
      { zone: KIRITIMATI, who: "r8-kiri", at: "2027-02-06T06:00:00Z", day: "2027-02-22" },
    ];
    const named: Record<string, string | null> = {};
    for (const c of cases) {
      const id = await launchedIn(c.zone, c.who);
      await completeAt(id, new Date(c.at));
      named[c.zone] = await dayNamed(id, c.zone);
    }
    expect(named, "the day a completed free tournament is deleted is not the club's sixteenth day after completing").toEqual(
      Object.fromEntries(cases.map((c) => [c.zone, c.day])),
    );
  });
});

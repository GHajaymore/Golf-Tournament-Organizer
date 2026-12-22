import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";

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
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p1c";

const { stampParClocks, sweepClosedPar } = await import("@/lib/services/par-sweep");

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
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

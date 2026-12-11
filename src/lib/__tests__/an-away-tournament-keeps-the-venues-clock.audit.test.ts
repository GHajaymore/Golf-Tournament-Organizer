import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AN AWAY TOURNAMENT KEEPS THE VENUE'S CLOCK (P25, 2026-12-05).
 *
 * Until `Event.timeZone`, every tournament's day and wall clock were its CLUB's. A club in New York playing in
 * Scotland read the first tee at 12:00 Scottish time as 07:00, so every group out between 07:00 and noon showed as
 * "not begun", and the organizer could move a player out of a group already on the course; a west-coast club in
 * Japan saw Saturday's round as "tomorrow" until about 08:00 Saturday local.
 *
 * Both clubs and venues here are picked so the instant NOW puts them a whole calendar day apart whatever the hour:
 * the club is Pago Pago (UTC-11) and the venue Kiritimati (UTC+14), 25 hours apart, so the venue's date is always
 * the club's date plus one or two. A pair of fixed real zones (New York, London) would be on one date for most of
 * the day and prove nothing; this is the trick `a-deadline-ends-at-the-clubs-midnight.audit.test.ts` uses.
 *
 * The round is played TODAY AT THE VENUE; its one group goes out at 12:00 AM (minute 0, so by the venue's clock it
 * has begun at any hour). Then:
 *
 *   the venue's own zone      → `slotLocksFor` locks the group ("teed off"), `fieldRefusal(add)` says late
 *                               entries are closed, `todayForEvent` is the venue's day
 *   the same event, no zone   → (the CONTROL, the club's clock) nothing is locked, a late entry is open,
 *                               and `todayForEvent` is the club's day, a day behind
 *   a zone that is not a zone → `setEventTimeZone` refuses it in words and writes nothing; a stored value that
 *                               is not a zone falls through to the club's
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-away-tournament-keeps-the-venues-clock.audit.test.ts
 *
 * Needs migration A051 applied (the `Event.timeZone` column).
 */

const session = { email: "zz-away-clock@example.invalid", name: "zz-away-clock organizer", eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clubToday } = await import("@/lib/domain/club-clock");
const { slotLocksFor } = await import("@/lib/services/tee-sheet-locks");
const { zoneOfEvent, todayForEvent } = await import("@/lib/services/club-clock");
const { fieldRefusal } = await import("@/lib/services/field-change");
const { setEventTimeZone } = await import("@/app/actions/tournament");
const { parseTeeSheet } = await import("@/lib/domain/tee-sheet");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-AWAYCLOCK";
const CLUB = "Pacific/Pago_Pago";
const VENUE = "Pacific/Kiritimati";

let orgId = "";
let eventId = "";
let stageId = "";
let sheetText = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const setZone = (timeZone: string) => prisma.event.update({ where: { id: eventId }, data: { timeZone } });

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: CLUB } });
  orgId = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} away trip`,
      status: "live",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
    },
  });
  eventId = event.id;
  session.eventId = eventId;
  const players = await Promise.all(
    [1, 2, 3, 4].map((seed) =>
      prisma.player.create({ data: { eventId, name: `${TAG} P${seed}`, email: `${TAG}.p${seed}@example.invalid`.toLowerCase(), handicap: 10 + seed, seed, status: "confirmed" } }),
    ),
  );
  // Played TODAY AT THE VENUE, one group at minute 0 of that day.
  const stage = await prisma.stage.create({
    data: {
      eventId,
      position: 0,
      type: "Stroke Play Round",
      format: "Stroke Play",
      holes: 18,
      playedOn: clubToday(VENUE),
      teeSheetPublished: true,
      teeSheet: JSON.stringify({
        savedAt: "2026-12-05T09:00:00.000Z",
        startType: "tee",
        groups: [{ name: "Group 1", startHole: 1, time: "12:00 AM", playerIds: players.map((p) => p.id) }],
      }),
    },
  });
  stageId = stage.id;
  sheetText = stage.teeSheet;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the venue's clock, asked through the one resolver", () => {
  it("CONTROL: the club and the venue are on different calendar days right now", () => {
    expect(clubToday(VENUE) > clubToday(CLUB)).toBe(true);
  });

  it("an event with no zone of its own keeps the club's: the group has not begun and a late entry is open", async () => {
    await setZone("");
    expect(await zoneOfEvent(eventId)).toBe(CLUB);
    expect(await todayForEvent(eventId)).toBe(clubToday(CLUB));
    const locks = await slotLocksFor(eventId, stageId, parseTeeSheet(sheetText)!);
    expect(locks).toEqual({});
    expect(await fieldRefusal(eventId, "add")).toBeNull();
  });

  it("the same event played at the venue: today is the venue's, the group has teed off, late entries are closed", async () => {
    await setZone(VENUE);
    expect(await zoneOfEvent(eventId)).toBe(VENUE);
    expect(await todayForEvent(eventId)).toBe(clubToday(VENUE));
    const locks = await slotLocksFor(eventId, stageId, parseTeeSheet(sheetText)!);
    expect(locks[0]).toBe("Group 1 teed off at 12:00 AM.");
    expect(await fieldRefusal(eventId, "add")).toMatch(/Late entries are closed/);
  });

  it("a stored value that is not a zone falls through to the club's, so no screen can be broken by it", async () => {
    await setZone("Mars/Olympus_Mons");
    expect(await zoneOfEvent(eventId)).toBe(CLUB);
  });
});

describe("setEventTimeZone", () => {
  it("saves a zone and answers with the clock at the venue", async () => {
    const res = await setEventTimeZone(VENUE);
    expect(res.ok).toBe(true);
    expect(res.clock ?? "").not.toBe("");
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).timeZone).toBe(VENUE);
  });

  it("refuses a name that is not an IANA zone, in words, and writes nothing", async () => {
    await setZone(VENUE);
    for (const bad of ["Mars/Olympus_Mons", "not a zone", "UTC+5", "<script>"]) {
      const res = await setEventTimeZone(bad);
      expect(res.ok, bad).toBe(false);
      expect(res.error, bad).toMatch(/time zone/i);
    }
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).timeZone).toBe(VENUE);
  });

  it("an empty answer puts the tournament back on the club's clock", async () => {
    const res = await setEventTimeZone("");
    expect(res.ok).toBe(true);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).timeZone).toBe("");
    expect(await zoneOfEvent(eventId)).toBe(CLUB);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * "SAVE EVENT" SAVES THE CALENDAR DATES, NOT ONLY THEIR LABEL (2026-10-10).
 *
 * The tournament's own screen read "Oct 12 – 13, 2026" while every member's
 * Events list, the club calendar and the season filed it under "No dates
 * yet": "Save event" stored the label and left `startOn`/`endOn` empty, which
 * only the second, smaller "Save dates" button wrote. Found when a member's
 * finished two-round better-ball disappeared into a folded "No dates yet ·
 * 24 tournaments" on her phone.
 *
 * Since 12 Dec 2026 (the break hunt's group A) the sentence is written from the
 * stored days, on the server, whatever the browser sends; a finish before the
 * start is refused in words by both Saves, where it was quietly kept as one day
 * under a "Saved" that showed two; and the event's rounds move with it, in the same transaction, when the whole event moved and it is
 * no league.
 *
 * Control: a caller that sends no calendar dates leaves them, and their words, alone.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-SAVEDATES";
const EMAIL = `${TAG}.owner@example.invalid`.toLowerCase();
const session = { email: EMAIL, name: `${TAG} owner`, eventId: "", role: "admin" };
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
/** On: the rounds are sent to a day the database refuses (a NUL in text), which is a write failing after the event's own has gone in. */
const breaks = vi.hoisted(() => ({ rounds: false }));
vi.mock("@/lib/domain/event-days", async (original) => {
  const real = await original<typeof import("@/lib/domain/event-days")>();
  return {
    ...real,
    roundsWithTheEvent: (...a: Parameters<typeof real.roundsWithTheEvent>) => {
      const plan = real.roundsWithTheEvent(...a);
      return breaks.rounds ? { ...plan, moves: plan.moves.map((m) => ({ ...m, to: "\u0000" })) } : plan;
    },
  };
});

const { saveEntryTerms, saveEvent, setTournamentDates } = await import("@/app/actions/tournament");
const { eventDaysToSave } = await import("@/lib/services/event-days");
const { DAY_NOT_READ, LAST_BEFORE_FIRST, LAUNCHED_NEEDS_A_DAY } = await import("@/lib/domain/event-days");

let eventId = "";

async function scrub() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  eventId = (
    await prisma.event.create({
      data: { organizationId: org.id, name: `${TAG} better-ball`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}` },
    })
  ).id;
  session.eventId = eventId;
  await prisma.account.create({ data: { eventId, email: EMAIL, name: `${TAG} owner`, role: "admin" } });
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

const details = (extra: Record<string, string>) => ({
  name: `${TAG} better-ball`, dates: "Oct 12 – 13, 2026", format: "stroke", course: "", courseId: "", city: "",
  address: "", regDeadline: "", capacity: 0, playerCountMode: "registration", courseMode: "fixed", ...extra,
} as Parameters<typeof saveEvent>[0]);
const stored = async () => prisma.event.findUnique({ where: { id: eventId }, select: { startOn: true, endOn: true, dates: true } });

describe("Save event", () => {
  it("stores the calendar dates, and writes their words from them, whatever the browser said they were", async () => {
    const said = await saveEvent(details({ startOn: "2026-10-12", endOn: "2026-10-13", dates: "Oct 1, 0002" }));
    const kept = await stored();
    expect(kept).toMatchObject({ startOn: "2026-10-12", endOn: "2026-10-13" });
    expect(kept?.dates).toMatch(/^Oct 12\D+13, 2026$/);
    expect(said, "the screen is told what was kept").toEqual({ ok: true, kept });
  });

  it("CONTROL: an older caller that sends no calendar dates leaves them alone", async () => {
    const before = await stored();
    expect(await saveEvent(details({ dates: "Some other words" }))).toEqual({ ok: true });
    expect(await stored()).toEqual(before);
  });
});

/** Both Saves, the same rule: each case is pressed through each. */
for (const [door, save] of [
  ["Save event", (startOn: string, endOn: string) => saveEvent(details({ startOn, endOn }))],
  ["Save dates", (startOn: string, endOn: string) => setTournamentDates(startOn, endOn, false)],
] as const) {
  describe(`${door}: the days`, () => {
    const round = async (position: number, playedOn: string, deadline = "") =>
      (await prisma.stage.create({ data: { eventId, position, type: "Stroke Play Round", format: "Individual Stroke Play", playedOn, deadline } })).id;
    const dayOf = async (id: string) => prisma.stage.findUniqueOrThrow({ where: { id }, select: { playedOn: true, deadline: true } });

    beforeEach(async () => {
      await prisma.stage.deleteMany({ where: { eventId } });
      await prisma.event.update({ where: { id: eventId }, data: { status: "draft", startOn: "2027-12-21", endOn: "2027-12-21", dates: "Dec 21, 2027" } });
    });

    it("a finish before the start, and a year nobody plays in, are refused in words and nothing moves", async () => {
      const before = await stored();
      expect(await save("2027-12-21", "2027-12-14")).toEqual({ ok: false, error: LAST_BEFORE_FIRST });
      expect(await save("0002-12-21", "0002-12-21")).toEqual({ ok: false, error: DAY_NOT_READ });
      expect(await stored()).toEqual(before);
    });

    it("a first day alone is a one-day event; cleared, the day and its words go together", async () => {
      expect((await save("2027-12-28", "")).ok).toBe(true);
      expect(await stored()).toEqual({ startOn: "2027-12-28", endOn: "2027-12-28", dates: "Dec 28, 2027" });
      expect((await save("", "")).ok).toBe(true);
      expect(await stored()).toEqual({ startOn: "", endOn: "", dates: "" });
    });

    it("an event from before the days were kept keeps its own sentence", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { startOn: "", endOn: "", dates: "Spring meeting, first week" } });
      expect((await save("", "")).ok).toBe(true);
      expect((await stored())?.dates).toBe("Spring meeting, first week");
    });

    it("an event made without a day is given its closing day with its first one, and the press says it; one moved later keeps the organizer's (Q5)", async () => {
      const closes = async () => (await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { regDeadline: true } })).regDeadline;
      const fresh = { startOn: "", endOn: "", dates: "", regDeadline: "", registrationOpen: false };
      try {
        await prisma.event.update({ where: { id: eventId }, data: fresh });
        const said = await save("2027-12-28", "2027-12-28");
        expect(await closes(), "the day before the first day").toBe("2027-12-27");
        expect(said.said).toMatch(/Entries close .*27.*Change it on Entries\./);
        // Moved a week: the closing day is theirs now, and stays where it was.
        expect((await save("2028-01-04", "2028-01-04")).ok).toBe(true);
        expect(await closes()).toBe("2027-12-27");
        // CONTROL: entries the organizer opened with no closing day are never given one behind their back.
        await prisma.event.update({ where: { id: eventId }, data: { ...fresh, registrationOpen: true } });
        expect((await save("2027-12-28", "2027-12-28")).said ?? "").not.toContain("Entries close");
        expect(await closes()).toBe("");
      } finally {
        await prisma.event.update({ where: { id: eventId }, data: { regDeadline: "", registrationOpen: false } });
      }
    });

    it("the closing day it is given is never before entries open, and the window it makes is one Entries will save", async () => {
      const window = () => prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { regOpens: true, regDeadline: true } });
      const fresh = (regOpens: string) =>
        prisma.event.update({ where: { id: eventId }, data: { startOn: "", endOn: "", dates: "", regOpens, regDeadline: "", registrationOpen: false } });
      try {
        // Open on the first day itself: they close that day, not the day before they open.
        await fresh("2027-12-28");
        const said = await save("2027-12-28", "2027-12-28");
        expect(await window()).toEqual({ regOpens: "2027-12-28", regDeadline: "2027-12-28" });
        expect(said.said).toMatch(/Entries close .*28.*Change it on Entries\./);
        expect(await saveEntryTerms({ ...(await window()), capacity: 12 }), "Entries refuses the window the save made").toEqual({ ok: true });
        // The event brought forward: the window is the organizer's now, and stays as it is.
        expect((await save("2027-12-27", "2027-12-27")).said ?? "").not.toContain("Entries close");
        expect(await window()).toEqual({ regOpens: "2027-12-28", regDeadline: "2027-12-28" });
        // CONTROL: open well before it, they close the day before it.
        await fresh("2027-12-20");
        await save("2027-12-28", "2027-12-28");
        expect(await window()).toEqual({ regOpens: "2027-12-20", regDeadline: "2027-12-27" });
        // Open after the first day: no day can be right, so none is filled in and none is said.
        await fresh("2027-12-29");
        expect((await save("2027-12-28", "2027-12-28")).said ?? "").not.toContain("Entries close");
        expect(await window()).toEqual({ regOpens: "2027-12-29", regDeadline: "" });
      } finally {
        await prisma.event.update({ where: { id: eventId }, data: { regOpens: "", regDeadline: "", capacity: 0 } });
      }
    });

    it("moved a week on, its round goes with it and the press says so", async () => {
      const r = await round(0, "2027-12-21", "2027-12-23");
      const said = await save("2027-12-28", "2027-12-28");
      expect(said.said).toContain("Round 1 is now on Tue, Dec 28");
      expect(await dayOf(r)).toEqual({ playedOn: "2027-12-28", deadline: "2027-12-30" });
    });

    it("a round with a score stays on the day it was played, and is named", async () => {
      const r = await round(0, "2027-12-21");
      const player = await prisma.player.create({ data: { eventId, name: "Zz Scorer", email: `${TAG}.scorer@example.invalid`, handicap: 10, seed: 1, status: "confirmed" } });
      await prisma.scorecard.create({ data: { eventId, stageId: r, playerId: player.id, strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
      try {
        const said = await save("2027-12-28", "2027-12-28");
        expect(said.said).toContain("Round 1 is still on Tue, Dec 21");
        expect((await dayOf(r)).playedOn).toBe("2027-12-21");
      } finally {
        await prisma.scorecard.deleteMany({ where: { eventId } });
        await prisma.player.delete({ where: { id: player.id } });
      }
    });

    it("a card left by a round since removed does not hold the round there is", async () => {
      await prisma.scorecard.create({ data: { eventId, stageId: "zz-removed-round", playerId: "zz-removed-player", strokes: JSON.stringify([4, ...new Array(17).fill(null)]) } });
      try {
        const r = await round(0, "2027-12-21");
        await save("2027-12-28", "2027-12-28");
        expect((await dayOf(r)).playedOn).toBe("2027-12-28");
      } finally {
        await prisma.scorecard.deleteMany({ where: { eventId } });
      }
    });

    it("a league's weeks are never moved, the whole season moved or only its first day: the ones outside are named", async () => {
      await prisma.event.update({ where: { id: eventId }, data: { playKind: "league", endOn: "2028-01-04" } });
      try {
        const weeks = [await round(0, "2027-12-21", "2027-12-20"), await round(1, "2027-12-28"), await round(2, "2028-01-04")];
        const kept = async () => Promise.all(weeks.map(async (w) => (await dayOf(w)).playedOn));
        const whole = await save("2027-12-28", "2028-01-11");
        expect(await kept()).toEqual(["2027-12-21", "2027-12-28", "2028-01-04"]);
        expect(whole.said).toContain("Week 1 is still on Tue, Dec 21");
        await prisma.event.update({ where: { id: eventId }, data: { startOn: "2027-12-21", endOn: "2028-01-04" } });
        const first = await save("2027-12-28", "2028-01-04");
        expect(await kept()).toEqual(["2027-12-21", "2027-12-28", "2028-01-04"]);
        expect(first.said).toContain("Week 1 is still on Tue, Dec 21");
      } finally {
        await prisma.event.update({ where: { id: eventId }, data: { playKind: "" } });
      }
    });

    it("the event and its rounds move together or not at all, and the same press again moves both", async () => {
      const r = await round(0, "2027-12-21", "2027-12-23");
      const before = await stored();
      breaks.rounds = true;
      try {
        await expect(save("2027-12-28", "2027-12-28")).rejects.toThrow();
      } finally {
        breaks.rounds = false;
      }
      expect(await stored(), "the event moved and left its round behind").toEqual(before);
      expect((await save("2027-12-28", "2027-12-28")).said).toContain("Round 1 is now on Tue, Dec 28");
      expect((await dayOf(r)).playedOn).toBe("2027-12-28");
    });

    it("rounds that run on past the event's days are never moved", async () => {
      const weeks = [await round(0, "2027-12-21"), await round(1, "2027-12-28"), await round(2, "2028-01-04")];
      await save("2027-12-22", "2027-12-22");
      expect(await Promise.all(weeks.map(async (w) => (await dayOf(w)).playedOn))).toEqual(["2027-12-21", "2027-12-28", "2028-01-04"]);
    });
  });
}

describe("an opening day changed in another tab while the days are being saved", () => {
  it("stands, and is not given a closing day worked from the one before it", async () => {
    try {
      await prisma.event.update({
        where: { id: eventId },
        data: { status: "draft", startOn: "", endOn: "", dates: "", regOpens: "2027-12-01", regDeadline: "", registrationOpen: false },
      });
      const days = await eventDaysToSave(eventId, { startOn: "2027-12-28", endOn: "2027-12-28" });
      if (!days.ok) throw new Error(days.error);
      await prisma.event.update({ where: { id: eventId }, data: { regOpens: "2027-12-28" } });
      await days.keep((db) => db.event.update({ where: { id: eventId }, data: days.kept }));
      expect(await prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { startOn: true, regOpens: true, regDeadline: true } })).toEqual({
        startOn: "2027-12-28", regOpens: "2027-12-28", regDeadline: "",
      });
      expect(await days.tellRounds(), "it says a closing day it did not keep").not.toContain("Entries close");
    } finally {
      await prisma.event.update({ where: { id: eventId }, data: { regOpens: "", regDeadline: "" } });
    }
  });
});

describe("after launch", () => {
  it("Save dates still moves the event and its round, and will not leave a launched event with no day", async () => {
    await prisma.stage.deleteMany({ where: { eventId } });
    await prisma.event.update({ where: { id: eventId }, data: { status: "live", launchedAt: new Date(), startOn: "2027-12-21", endOn: "2027-12-21", dates: "Dec 21, 2027" } });
    const r = await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", playedOn: "2027-12-21" } });
    expect(await setTournamentDates("", "", false)).toEqual({ ok: false, error: LAUNCHED_NEEDS_A_DAY });
    expect((await stored())?.startOn).toBe("2027-12-21");
    const said = await setTournamentDates("2027-12-28", "2027-12-28", false);
    expect(said).toMatchObject({ ok: true, kept: { startOn: "2027-12-28", endOn: "2027-12-28", dates: "Dec 28, 2027" } });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: r.id } })).playedOn).toBe("2027-12-28");
  });
});

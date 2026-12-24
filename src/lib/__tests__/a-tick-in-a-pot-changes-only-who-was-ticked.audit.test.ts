import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * TWO PEOPLE TAKING STAKES AT TWO DESKS (row 58 of the serious count, slot 13b). Hard cases written before the build, by the Test
 * Engineer, not the builder. Real rows, through the three doors a tick is sent to.
 *
 * "In the pot" is a row of names to tick. One tick sent the WHOLE list as that page drew it, with one name changed, and the door put
 * that list in place of everybody who was in. So: the Birdie pot holds Perpetua. At the first desk Ambrose pays $10 and is ticked. At
 * the second, whose page was drawn before that, Lettice pays and is ticked. Ambrose is out: he paid, he cannot win, and the pot is a
 * stake short. No figure was typed and nobody is told.
 *
 * THE RULING (Golf Product Lead, 24 Dec 2026, third sheet, 1a): a save changes only the names this person ticked or unticked. A name
 * she touched is one that differs between what she sent and any list her page showed as in. Nothing is refused, no sentence. Who may be
 * ADDED (the field, the group, those who asked) is asked of the names added only.
 *
 * WHOEVER IS IN ALREADY IS NEVER A REASON TO REFUSE A TICK ON SOMEBODY ELSE (fourth sheet, 1d): withdrawn, disqualified, or drawn into
 * another group (WI-8, WI-11, WI-13, WI-14).
 *
 * PT-* are Golf's rows, word for word; WI-* are the Test Engineer's, worked from the same ruling. What must be as it is today, PT-3 to
 * PT-6 among it, is in `a-tick-in-a-pot-changes-only-who-was-ticked-controls.audit.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts a-tick-in-a-pot-changes-only-who-was-ticked
 */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));

import { setContestEntrants } from "@/app/actions/contests";
import { setSideGameEntrants } from "@/app/actions/side-games";
import { setSkinsEntrants } from "@/app/actions/skins";
import { prisma as appPrisma } from "@/lib/db";
import { landsFreely } from "./lands-in-between";
import { groupOne, potDoors, twoDesks } from "./who-is-in-fixture";
import { showed } from "./who-was-shown-as-in";

const prisma = new PrismaClient();
const MARK = "zz-whoisin-rows";
const desk = twoDesks(prisma, MARK, () => jar.clear());
const DOORS = potDoors(prisma, { setSideGameEntrants, setSkinsEntrants, setContestEntrants });

beforeAll(() => desk.open());
afterAll(async () => {
  try {
    await desk.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

for (const door of DOORS) {
  describe(door.name, () => {
    it("PT-1 Lettice ticked on a page that shows only Perpetua, Ambrose in since: all three are in", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
      expect(await door.press(pot, [d.Perpetua, d.Lettice], showed([d.Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "Ambrose paid at the other desk and was taken out by a tick on somebody else").toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("PT-2 Perpetua unticked on that same page: she is out, and Ambrose stays", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
      expect(await door.press(pot, [], showed([d.Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "one name was unticked and everybody was taken out").toEqual(["Ambrose"]);
    });

    it("PT-8 the other desk took Perpetua out; Lettice ticked on the old page: Perpetua stays out", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, []);
      expect(await door.press(pot, [d.Perpetua, d.Lettice], showed([d.Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "somebody given her money back was put in the pot again by a tick on somebody else").toEqual(["Lettice"]);
    });

    it("WI-1 after a lost answer, with Ambrose in since: Lettice unticked goes out, and Ambrose stays", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      // Her page showed Perpetua; she ticked Lettice, the answer was lost, but it arrived. Then the other desk took Ambrose's stake.
      const pot = await door.open(d.e, d.stageId, [Perpetua, Lettice, Ambrose]);
      expect(await door.press(pot, [Perpetua], showed([Perpetua, Lettice], [Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Perpetua"]);
    });

    it("WI-2 a page that showed nobody in, two ticked, Perpetua in since: all three are in", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, [d.Perpetua]);
      expect(await door.press(pot, [d.Ambrose, d.Lettice], showed([]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "a page that showed nobody was read as a page that says nothing").toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("WI-3 both desks save at the same moment, one ticking Ambrose and one Lettice: both are in, and both are told Saved", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      const said = await Promise.all([door.press(pot, [Perpetua, Ambrose], showed([Perpetua])), door.press(pot, [Perpetua, Lettice], showed([Perpetua]))]);
      expect(said).toMatchObject([{ ok: true }, { ok: true }]);
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("WI-4 at the same moment, one desk ticks Lettice and the other unticks Perpetua: Lettice is in and Perpetua is out", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      const said = await Promise.all([door.press(pot, [Perpetua, Lettice], showed([Perpetua])), door.press(pot, [], showed([Perpetua]))]);
      expect(said).toMatchObject([{ ok: true }, { ok: true }]);
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice"]);
    });

    it("WI-5 one tick pressed twice at the same moment: Saved both times, and Lettice is in once", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      const tick = () => door.press(pot, [Perpetua, Lettice], showed([Perpetua]));
      expect(await Promise.all([tick(), tick()])).toMatchObject([{ ok: true }, { ok: true }]);
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
    });

    it("WI-6 Ambrose is ticked in between this save's look at the pot and its write: he stays", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      const opened = appPrisma.$transaction.bind(appPrisma) as unknown as (...args: unknown[]) => Promise<unknown>;
      let landed = 0;
      const spy = vi.spyOn(appPrisma, "$transaction").mockImplementation((async (...args: unknown[]) => {
        if (landed++ === 0) await landsFreely(() => door.comesIn(pot, Ambrose));
        return opened(...args);
      }) as never);
      try {
        expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      } finally {
        spy.mockRestore();
      }
      expect(landed, "STAGING: the save opened no transaction, so nothing landed in between").toBeGreaterThan(0);
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("WI-7 a full field of thirty in the pot, Ambrose in since, Lettice ticked: thirty-two are in", async () => {
      const d = await desk.day();
      const { e, stageId, Ambrose, Lettice } = d;
      const members = Array.from({ length: 30 }, (_, n) => ({
        eventId: e.eventId, groupId: e.groupId, name: `${MARK} member ${n + 1}`, email: e.email(`member${n + 1}`), seed: 10 + n, status: "confirmed", handicap: 0,
      }));
      await prisma.player.createMany({ data: members });
      const thirty = (await prisma.player.findMany({ where: { eventId: e.eventId, seed: { gte: 10 } }, select: { id: true } })).map((p) => p.id);
      expect(thirty).toHaveLength(30);
      const pot = await door.open(e, stageId, [...thirty, Ambrose]);
      expect(await door.press(pot, [...thirty, Lettice], showed(thirty))).toMatchObject({ ok: true });
      const now = await d.whoIsIn(door, pot);
      expect(now.filter((n) => n !== "somebody else"), "a long list of who was shown was not read").toEqual(["Ambrose", "Lettice"]);
      expect(now).toHaveLength(32);
    });

    it.each(["withdrawn", "disqualified", "waitlisted"])("WI-8 Perpetua is %s since the page was drawn, her stake in: a tick on Lettice is taken, and both others stay", async (status) => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose]);
      await prisma.player.update({ where: { id: Perpetua }, data: { status } });
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua])), "a name nobody touched stopped a tick on somebody else").toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "a stake is paid or it is not: leaving the field is not a refund").toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it.each(["withdrawn", "disqualified"])("WI-14 Perpetua and Ambrose are both %s with their stakes in, Lettice in since; Perpetua is taken off: only she goes", async (status) => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose, Lettice]);
      await prisma.player.updateMany({ where: { id: { in: [Perpetua, Ambrose] } }, data: { status } });
      expect(await door.press(pot, [Ambrose], showed([Perpetua, Ambrose])), "one leaver's stake stopped another's being given back").toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice"]);
    });

    it("WI-9 a name from another tournament rides along: it is not in, Lettice is, and Ambrose stays", async () => {
      const stranger = (await desk.event()).id.Ann;
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose]);
      await door.press(pot, [Perpetua, Lettice, stranger], showed([Perpetua]));
      const rows = await door.rows(pot);
      expect(rows.map((r) => r.playerId), "somebody else's player was entered into this pot").not.toContain(stranger);
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("WI-10 the tournament's record says how many are in as the club holds it, not how many were sent", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, [d.Perpetua, d.Ambrose]);
      await door.press(pot, [d.Perpetua, d.Lettice], showed([d.Perpetua]));
      const line = await prisma.auditLog.findFirst({ where: { eventId: d.e.eventId, action: door.recordedAs }, orderBy: { createdAt: "desc" }, select: { detail: true } });
      expect(line?.detail).toMatch(/: 3 in$/);
    });
  });
}

for (const door of DOORS.filter((x) => x.hasGroups)) {
  describe(`${door.name}, a fourball's own pot`, () => {
    /** Off the group's sheet by a redraw (still `confirmed`), or because she has left. Ambrose is in since her page was drawn. */
    it.each([["tees off in another group now", "confirmed"], ["has withdrawn", "withdrawn"], ["is disqualified", "disqualified"]])(
      "WI-11 Perpetua, already in, %s: a tick on Lettice is taken, and Perpetua's stake stays",
      async (_, status) => {
        const d = await desk.day();
        const { Perpetua, Ambrose, Lettice } = d;
        const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose], "Group 1");
        await prisma.player.update({ where: { id: Perpetua }, data: { status } });
        await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet: groupOne([Ambrose, Lettice]) } });
        expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua])), "the group was asked of somebody nobody was adding").toMatchObject({ ok: true });
        expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
      },
    );

    it("WI-13 a game between friends, run by Ambrose from his phone; Perpetua taken out since: his tick on Lettice, who has asked, is taken, and Perpetua stays out", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Ambrose], "zz Friday four");
      await door.asks(pot, Lettice);
      await desk.asPlayer(d.e, "Ambrose");
      expect(await door.press(pot, [Perpetua, Ambrose, Lettice], showed([Perpetua, Ambrose])), "whether she has asked was asked of somebody nobody was adding").toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice"]);
    });
  });
}

describe("a contest somebody has won since", () => {
  it("WI-12 Ambrose was ticked in and named the winner at the other desk: a tick on Lettice leaves him in, and the winner", async () => {
    const contest = DOORS[2];
    const d = await desk.day();
    const { Perpetua, Ambrose, Lettice } = d;
    const pot = await contest.open(d.e, d.stageId, [Perpetua, Ambrose]);
    await prisma.contestEntry.updateMany({ where: { contestId: pot.id, playerId: Ambrose }, data: { won: true } });
    expect(await contest.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
    expect(await d.whoIsIn(contest, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
    const won = await prisma.contestEntry.findMany({ where: { contestId: pot.id, won: true }, select: { playerId: true } });
    expect(won.map((w) => w.playerId), "the winner went with him").toEqual([Ambrose]);
  });
});

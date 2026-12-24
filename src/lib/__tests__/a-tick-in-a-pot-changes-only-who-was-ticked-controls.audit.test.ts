import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * WHAT A TICK IN A POT MUST GO ON DOING (row 58, slot 13b): the controls of `a-tick-in-a-pot-changes-only-who-was-ticked`, whose
 * header holds the story and the ruling. Written before the build by the Test Engineer; every row here is green by reading on
 * 4869b4a9f, so a build that takes nobody out, refuses everything or forgets who may be added fails here, and a planted fault has a
 * green start. PT-* are the Golf Product Lead's rows (24 Dec 2026, third sheet, 1a); WC-* are the Test Engineer's.
 *
 *   npx vitest run --config vitest.audit.config.ts a-tick-in-a-pot-changes-only-who-was-ticked-controls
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
import { groupOne, potDoors, twoDesks, type Answer } from "./who-is-in-fixture";
import { showed } from "./who-was-shown-as-in";

const prisma = new PrismaClient();
const MARK = "zz-whoisin-controls";
const desk = twoDesks(prisma, MARK, () => jar.clear());
const DOORS = potDoors(prisma, { setSideGameEntrants, setSkinsEntrants, setContestEntrants });
const [SIDE_GAME, SKINS, CONTEST] = DOORS;
const NOT_THEIR_GROUP: Record<string, string> = {
  [SIDE_GAME.name]: "Somebody you picked isn't in this game's group.",
  [SKINS.name]: "1 of those players aren't in Group 1. A group's pot is for the group playing it.",
};
/** What rides after the names when a press does not say, in a way that can be read, who its page showed as in. */
const SAYS_NOTHING: [string, unknown[]][] = [
  ["nothing at all", []],
  ["an empty object", [{}]],
  ["saw: null", [{ saw: null }]],
  ["saw: a word", [{ saw: "Perpetua" }]],
  ["saw: no list in it", [{ saw: {} }]],
  ["saw: a list that is a word", [{ saw: { playerIds: "Perpetua" } }]],
  ["saw: no records", [{ saw: [] }]],
];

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
    it("PT-3 nobody else about: Lettice in, then Perpetua out, exactly as ticked", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose]);
      expect(await door.press(pot, [Perpetua, Ambrose, Lettice], showed([Perpetua, Ambrose]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
      expect(await door.press(pot, [Ambrose, Lettice], showed([Perpetua, Ambrose, Lettice]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice"]);
    });

    it("PT-4 the same tick sent twice: Lettice is in once", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      for (let sent = 0; sent < 2; sent += 1) expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
    });

    it("PT-5 Lettice ticked, the answer lost but arrived; unticked and saved, said with both lists: Lettice is out", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await door.press(pot, [Perpetua], showed([Perpetua, Lettice], [Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "a name differing from the list whose answer was lost is a name she touched").toEqual(["Perpetua"]);
    });

    it("PT-6 the page showed nobody in and three are sent: all three are in", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, []);
      expect(await door.press(pot, [Perpetua, Ambrose, Lettice], showed([]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice", "Perpetua"]);
    });

    it("WC-1 the answer was lost and the tick never arrived; sent again, said with both lists: Lettice is in", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua, Lettice], [Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "only the list whose answer was lost was read, so her tick was no change").toEqual(["Lettice", "Perpetua"]);
    });

    it("WC-2 both desks ticked Lettice: Saved, and she is in once", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Lettice]);
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
    });

    it("WC-3 Perpetua unticked when the other desk had already taken her out: Saved, and nobody is in", async () => {
      const d = await desk.day();
      const pot = await door.open(d.e, d.stageId, []);
      expect(await door.press(pot, [], showed([d.Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual([]);
    });

    it("WC-4 Ambrose and Lettice have asked to join; Lettice's money is taken by a tick: she is in, and he is still only asking", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      await door.asks(pot, Ambrose);
      await door.asks(pot, Lettice);
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
      expect((await door.rows(pot)).filter((r) => !r.confirmed).map((r) => r.playerId), "an ask was lost, or taken as paid").toEqual([Ambrose]);
    });

    it("WC-5 the round is closed and the tournament completed: who paid is the ledger's, so the tick is still taken", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      await prisma.stage.update({ where: { id: d.stageId }, data: { closedAt: new Date() } });
      await prisma.event.update({ where: { id: d.e.eventId }, data: { status: "completed" } });
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
    });

    it("WC-6 a player who is no organizer presses the field's pot: turned away, and nobody has moved", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      await desk.asPlayer(d.e, "Perpetua");
      const said = await door.press(pot, [Perpetua, Lettice], showed([Perpetua])).catch((): Answer => ({ ok: false }));
      expect(said.ok).toBe(false);
      expect(await d.whoIsIn(door, pot)).toEqual(["Perpetua"]);
    });

    it("WC-7 a name from another tournament, sent and said to be shown: never in this pot, and its own pot is as it was", async () => {
      const other = await desk.day();
      const theirs = await door.open(other.e, other.stageId, [other.Ambrose]);
      const d = await desk.day();
      const { Perpetua } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      await door.press(pot, [Perpetua, other.Ambrose], showed([Perpetua]));
      expect((await door.rows(pot)).map((r) => r.playerId)).toEqual([Perpetua]);
      await door.press(pot, [Perpetua], showed([Perpetua, other.Ambrose]));
      expect((await door.rows(pot)).map((r) => r.playerId)).toEqual([Perpetua]);
      expect(await other.whoIsIn(door, theirs)).toEqual(["Ambrose"]);
    });

    it.each(["withdrawn", "disqualified"])("WC-15 Perpetua is %s, her stake in, and is unticked because it was given back: she is out, and Ambrose stays", async (status) => {
      const d = await desk.day();
      const { Perpetua, Ambrose } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose]);
      await prisma.player.update({ where: { id: Perpetua }, data: { status } });
      expect(await door.press(pot, [Ambrose], showed([Perpetua, Ambrose]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot), "a stake given back could not be taken out").toEqual(["Ambrose"]);
    });

    /**
     * NOTHING SAID, OR NOTHING THAT CAN BE READ: the list is stored as sent, as it is today. No screen may do it (the sweep in
     * `a-pot-says-who-its-page-showed.test.tsx`), a dozen older tests press this way, and no club has an old page open before launch.
     * It must not throw, and it must not be read as "the page showed nobody".
     */
    it.each(SAYS_NOTHING)("WC-8 a press that says %s of what its page showed: the list as sent, and no error", async (_, trailing) => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose]);
      expect(await door.press(pot, [Ambrose, Lettice], ...trailing)).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Ambrose", "Lettice"]);
    });
  });
}

for (const door of [SIDE_GAME, SKINS]) {
  describe(`${door.name}, who may be added`, () => {
    it("WC-9 Lettice is not in Group 1: refused in today's words, and nobody has moved", async () => {
      const d = await desk.day();
      const { Perpetua, Ambrose, Lettice } = d;
      await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet: groupOne([Perpetua, Ambrose]) } });
      const pot = await door.open(d.e, d.stageId, [Perpetua, Ambrose], "Group 1");
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua, Ambrose]))).toEqual({ ok: false, error: NOT_THEIR_GROUP[door.name] });
      expect(await d.whoIsIn(door, pot), "a refused save wrote half of itself").toEqual(["Ambrose", "Perpetua"]);
    });

    it("WC-10 a player may not put in somebody who never asked, nor by saying she was shown as in", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua], "zz Friday four");
      await desk.asPlayer(d.e, "Perpetua");
      const said = await door.press(pot, [Perpetua, Lettice], showed([Perpetua]));
      expect(said.ok).toBe(false);
      expect(said.error).toContain("One of those players hasn't asked to join this game.");
      await door.press(pot, [Perpetua, Lettice], showed([Perpetua, Lettice]));
      expect(await d.whoIsIn(door, pot), "a stake was written that its player never agreed to").toEqual(["Perpetua"]);
    });

    it("WC-11 and once Lettice has asked, that player's tick puts her in", async () => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua], "zz Friday four");
      await door.asks(pot, Lettice);
      await desk.asPlayer(d.e, "Perpetua");
      expect(await door.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
      expect(await d.whoIsIn(door, pot)).toEqual(["Lettice", "Perpetua"]);
    });

    it.each(["withdrawn", "disqualified"])("WC-12 Lettice is %s since the page was drawn, never in: a tick puts no stake of hers in, and Perpetua stays", async (status) => {
      const d = await desk.day();
      const { Perpetua, Lettice } = d;
      const pot = await door.open(d.e, d.stageId, [Perpetua]);
      await prisma.player.update({ where: { id: Lettice }, data: { status } });
      await door.press(pot, [Perpetua, Lettice], showed([Perpetua]));
      expect(await d.whoIsIn(door, pot)).toEqual(["Perpetua"]);
    });
  });
}

describe("the skins, a pot that is not there", () => {
  it("WC-13 on a completed tournament, naming who is in would start a game: the money lock refuses it first, and none is made", async () => {
    const d = await desk.day();
    await prisma.event.update({ where: { id: d.e.eventId }, data: { status: "completed" } });
    const said = await SKINS.press({ id: "", eventId: d.e.eventId, stageId: d.stageId, groupKey: "" }, [d.Lettice], showed([]));
    expect(said).toMatchObject({ ok: false, lock: { scope: "money", by: "completed" } });
    expect(await prisma.skinsPot.count({ where: { eventId: d.e.eventId } })).toBe(0);
  });
});

describe("a contest with its winner on the page", () => {
  it("WC-14 Perpetua is named the winner: a tick on Lettice leaves her in, and the winner; Lettice has not won", async () => {
    const d = await desk.day();
    const { Perpetua, Lettice } = d;
    const pot = await CONTEST.open(d.e, d.stageId, [Perpetua]);
    await prisma.contestEntry.updateMany({ where: { contestId: pot.id, playerId: Perpetua }, data: { won: true } });
    expect(await CONTEST.press(pot, [Perpetua, Lettice], showed([Perpetua]))).toMatchObject({ ok: true });
    expect(await d.whoIsIn(CONTEST, pot)).toEqual(["Lettice", "Perpetua"]);
    const won = await prisma.contestEntry.findMany({ where: { contestId: pot.id, won: true }, select: { playerId: true } });
    expect(won.map((w) => w.playerId)).toEqual([Perpetua]);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A GROUP'S GAME KEPT THROUGH A REDRAW IS RUN BY ITS OWN PEOPLE (A2.5; Security Lead S1 and S2, 8 Dec 2026).
 *
 * A redraw that removes or re-peoples a group's name writes the game's people down (`SideGame.offeredTo`),
 * and its money then binds them alone. The security pass found the DOORS still asked the old question:
 * `requirePotAccess` answered the name from the sheet as it is NOW, so with "Group 3" gone any player in the
 * field could run Group 3's game, and with "Group 2" re-peopled the newcomers could. Either could re-price a
 * stake only other people pay, tick a kept player in as paid over their opt-out, or delete the game.
 *
 * THE WALK, through the real server actions, each pressed as the person who would:
 *
 *   the draw      six players in three twos: Group 1 Ann, Bea; Group 2 Cat, Dot; Group 3 Eve, Fay.
 *   the games     Group 2 and Group 3 each agree a $5 birdie pot among themselves, opt-out.
 *   the redraw    the organizer re-draws into two threes (the tee sheet's own Save): Group 1 Ann, Cat, Eve;
 *                 Group 2 Bea, Dot, Fay. Group 3 is GONE (its game keeps Eve and Fay); Group 2 is RE-PEOPLED
 *                 (its game keeps Cat and Dot; Bea is a newcomer to the group, never asked).
 *
 *   Ann, outside Group 3's game     may not tick Eve and Fay in, tick Fay in over her opt-out, re-price it, or
 *                                   delete it. Fay, kept and moved, may still opt out.
 *   Bea, the newcomer to Group 2    may not tick Cat in over his opt-out, re-tick the list (which would wipe
 *                                   Cat's opt-out row), re-price it, or delete it. She may still ASK in, and
 *                                   the organizer may tick her in.
 *   Cat, kept and moved             may still run his game (re-price it), though the sheet no longer puts him in
 *                                   Group 2.
 *
 * S2, through the desk's Replace: Ann does not turn up and Jon steps into her slot in Group 1, which has an
 * opt-out $5 birdie pot. Jon is offered it and is in only once ticked In (Golf Pro ruling 2): before he says
 * so he has $0 riding on it, while Bob, who agreed to it, still has $5.
 *
 * A057 adds the column, so this file's first run is CI's (the migration is applied to the development
 * database from the main checkout after the merge). Fixtures: zz-marked, invented names, @example.invalid.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-kept-group-game-is-run-by-its-own-people.audit.test.ts
 */

type Session = { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string };
let session: Session | null = null;
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => session,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveTeeSheet, replaceInTeeSheet } = await import("@/app/actions/tee-sheet");
const { saveSideGame, setSideGameEntrants, confirmSideGameEntry, removeSideGame, requestSideGameEntry } = await import("@/app/actions/side-games");
const { roundMoneyFor } = await import("@/lib/services/expenses");
const { clubToday } = await import("@/lib/domain/club-clock");

const prisma = new PrismaClient();
const TAG = "zz-audit-kept-game-doors";
const ZONE = "UTC";
const STAKE = 500;
const email = (w: string) => `${TAG}.${w}@example.invalid`;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";

async function makeEvent(name: string, extra: Record<string, string> = {}) {
  return (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} ${name}`,
        status: "live",
        dates: "",
        course: "Home",
        city: "",
        address: "",
        regDeadline: "",
        shareToken: `${TAG}-${name}-${process.pid}`,
        ...extra,
      },
    })
  ).id;
}

async function makePlayers(eventId: string, names: readonly string[]) {
  const out: Record<string, string> = {};
  for (const [i, w] of names.entries()) {
    out[w] = (await prisma.player.create({ data: { eventId, name: `${TAG} ${w}`, email: email(w), seed: i + 1, status: "confirmed", handicap: 10 + i } })).id;
  }
  return out;
}

const asStaff = (eventId: string) => {
  session = { eventId, email: email("organizer"), viewRole: "admin", name: `${TAG} Organizer`, role: "admin", userId: "", accountId: "" };
};
const asPlayer = (eventId: string, w: string) => {
  session = { eventId, email: email(w), viewRole: "player", name: `${TAG} ${w}`, role: "player", userId: "", accountId: "" };
};

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE } })).id;
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("S1: after a redraw, only a kept game's own people (and staff) may run it", () => {
  const NAMES = ["ann", "bea", "cat", "dot", "eve", "fay"] as const;
  let eventId = "";
  let stageId = "";
  let g2 = "";
  let g3 = "";
  let p: Record<string, string> = {};

  const sheet = (groups: string[][]) => ({
    savedAt: "2026-12-08T12:00:00.000Z",
    startType: "tee",
    groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${String(i * 10).padStart(2, "0")} AM`, playerIds: g.map((w) => p[w]) })),
  });
  const game = (id: string) => prisma.sideGame.findUnique({ where: { id }, select: { buyInCents: true, offeredTo: true } });
  const row = (sideGameId: string, w: string) =>
    prisma.sideGameEntry.findUnique({ where: { sideGameId_playerId: { sideGameId, playerId: p[w] } }, select: { confirmed: true, excluded: true } });

  beforeAll(async () => {
    eventId = await makeEvent("medal");
    p = await makePlayers(eventId, NAMES);
    stageId = (
      await prisma.stage.create({
        data: {
          eventId,
          position: 0,
          type: "Stroke Play Round",
          format: "Individual Stroke Play",
          holes: 18,
          scoringBasis: "gross",
          teeSheet: JSON.stringify(sheet([["ann", "bea"], ["cat", "dot"], ["eve", "fay"]])),
        },
      })
    ).id;
    g2 = (await prisma.sideGame.create({ data: { eventId, stageId, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out", groupKey: "Group 2" } })).id;
    g3 = (await prisma.sideGame.create({ data: { eventId, stageId, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out", groupKey: "Group 3" } })).id;

    asStaff(eventId);
    const saved = await saveTeeSheet(stageId, sheet([["ann", "cat", "eve"], ["bea", "dot", "fay"]]), false);
    if (!saved.ok) throw new Error(`the redraw was refused: ${saved.error}`);
  });

  it("control: the redraw kept Group 3's game with Eve and Fay, and Group 2's with Cat and Dot", async () => {
    expect([...((await game(g3))?.offeredTo ?? [])].sort()).toEqual([p.eve, p.fay].sort());
    expect([...((await game(g2))?.offeredTo ?? [])].sort()).toEqual([p.cat, p.dot].sort());
  });

  describe("Group 3 is gone from the sheet; Ann was never in its game", () => {
    it("Fay, kept and moved to Group 2, may still opt out of it", async () => {
      asPlayer(eventId, "fay");
      expect(await requestSideGameEntry(g3, false)).toEqual({ ok: true });
      expect(await row(g3, "fay")).toEqual({ confirmed: false, excluded: true });
    });

    it("Ann may not tick Eve and Fay in: nobody is staked, Fay's opt-out stands", async () => {
      asPlayer(eventId, "ann");
      expect((await setSideGameEntrants(g3, [p.eve, p.fay])).ok).toBe(false);
      expect(await prisma.sideGameEntry.count({ where: { sideGameId: g3, confirmed: true } })).toBe(0);
      expect(await row(g3, "fay")).toEqual({ confirmed: false, excluded: true });
    });

    it("Ann may not tick Fay in as paid over her opt-out", async () => {
      asPlayer(eventId, "ann");
      expect((await confirmSideGameEntry(g3, p.fay, true)).ok).toBe(false);
      expect(await row(g3, "fay")).toEqual({ confirmed: false, excluded: true });
    });

    it("Ann may not re-price it: still $5", async () => {
      asPlayer(eventId, "ann");
      expect((await saveSideGame(stageId, "birdies", 9900, "Group 3")).ok).toBe(false);
      expect((await game(g3))?.buyInCents).toBe(STAKE);
    });

    it("Ann may not delete it", async () => {
      asPlayer(eventId, "ann");
      expect((await removeSideGame(g3)).ok).toBe(false);
      expect(await game(g3)).not.toBeNull();
    });
  });

  describe("Group 2 is re-peopled; Bea is new to it and was never asked into its game", () => {
    it("Cat, kept and moved to Group 1, may still opt out of it", async () => {
      asPlayer(eventId, "cat");
      expect(await requestSideGameEntry(g2, false)).toEqual({ ok: true });
      expect(await row(g2, "cat")).toEqual({ confirmed: false, excluded: true });
    });

    it("Bea may not tick Cat in as paid over his opt-out", async () => {
      asPlayer(eventId, "bea");
      expect((await confirmSideGameEntry(g2, p.cat, true)).ok).toBe(false);
      expect(await row(g2, "cat")).toEqual({ confirmed: false, excluded: true });
    });

    it("Bea may not re-tick the list, which would wipe Cat's opt-out row", async () => {
      asPlayer(eventId, "bea");
      expect((await setSideGameEntrants(g2, [p.cat, p.dot])).ok).toBe(false);
      expect(await row(g2, "cat")).toEqual({ confirmed: false, excluded: true });
      expect(await prisma.sideGameEntry.count({ where: { sideGameId: g2, confirmed: true } })).toBe(0);
    });

    it("Bea may not re-price it, or delete it", async () => {
      asPlayer(eventId, "bea");
      expect((await saveSideGame(stageId, "birdies", 9900, "Group 2")).ok).toBe(false);
      expect((await game(g2))?.buyInCents).toBe(STAKE);
      expect((await removeSideGame(g2)).ok).toBe(false);
      expect(await game(g2)).not.toBeNull();
    });

    it("Bea may still ASK in, and the organizer may tick her in", async () => {
      asPlayer(eventId, "bea");
      expect(await requestSideGameEntry(g2, true)).toEqual({ ok: true });
      expect(await row(g2, "bea")).toEqual({ confirmed: false, excluded: false });
      asStaff(eventId);
      expect(await confirmSideGameEntry(g2, p.bea, true)).toEqual({ ok: true });
      expect(await row(g2, "bea")).toEqual({ confirmed: true, excluded: false });
    });

    it("Cat, kept though no longer in Group 2 on the sheet, may still run his game", async () => {
      asPlayer(eventId, "cat");
      expect((await saveSideGame(stageId, "birdies", 700, "Group 2")).ok).toBe(true);
      expect((await game(g2))?.buyInCents).toBe(700);
    });
  });
});

describe("S2: a substitute put into a group by Replace is offered its game, never in it by silence", () => {
  const NAMES = ["ann", "bob", "cat", "dan", "eve", "fay", "jon"] as const;
  const SAVED = "2026-12-08T09:00:00.000Z";
  let eventId = "";
  let stageId = "";
  let g1 = "";
  let p: Record<string, string> = {};

  const tomorrow = () => {
    const [y, m, d] = clubToday(ZONE).split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10);
  };
  const exposure = async (w: string) => (await roundMoneyFor(eventId, email(w))).stake.cents;

  beforeAll(async () => {
    // A league that asks each week, as the desk's own Replace audit uses: the absentee is marked out, the sub in.
    eventId = await makeEvent("week", { attendanceMode: "opt-out" });
    p = await makePlayers(eventId, NAMES);
    stageId = (
      await prisma.stage.create({
        data: {
          eventId,
          position: 0,
          type: "Stroke Play Round",
          format: "Stroke Play",
          holes: 18,
          playedOn: tomorrow(),
          teeSheetPublished: true,
          teeSheet: JSON.stringify({
            savedAt: SAVED,
            startType: "tee",
            groups: [
              { name: "Group 1", startHole: 1, time: "8:00 AM", playerIds: [p.ann, p.bob, p.cat, p.dan] },
              { name: "Group 2", startHole: 1, time: "8:10 AM", playerIds: [p.eve, p.fay] },
            ],
          }),
        },
      })
    ).id;
    g1 = (await prisma.sideGame.create({ data: { eventId, stageId, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out", groupKey: "Group 1" } })).id;
  });

  it("control: before the swap Bob has $5 on Group 1's pot and Jon, in no group, has nothing", async () => {
    expect(await exposure("bob")).toBe(STAKE);
    expect(await exposure("jon")).toBe(0);
  });

  describe("after the desk replaces Ann (no-show) with Jon", () => {
    beforeAll(async () => {
      asStaff(eventId);
      const res = await replaceInTeeSheet(stageId, SAVED, p.ann, { kind: "member", playerId: p.jon }, "no-show");
      if (!res.ok) throw new Error(`the replace was refused: ${res.error}`);
    });

    it("control: Jon is in Ann's slot on the sheet", async () => {
      const stored = JSON.parse((await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).teeSheet) as { groups: Array<{ playerIds: string[] }> };
      expect(stored.groups[0].playerIds).toEqual([p.jon, p.bob, p.cat, p.dan]);
    });

    it("S2: the game keeps the people who agreed to it, and Jon is not one of them", async () => {
      const kept = (await prisma.sideGame.findUniqueOrThrow({ where: { id: g1 }, select: { offeredTo: true } })).offeredTo;
      expect([...kept].sort()).toEqual([p.ann, p.bob, p.cat, p.dan].sort());
    });

    it("S2: Jon has $0 riding on it until he says he is in; Bob still has $5", async () => {
      expect(await exposure("jon")).toBe(0);
      expect(await exposure("bob")).toBe(STAKE);
    });

    it("Jon may ask in, through his own door", async () => {
      asPlayer(eventId, "jon");
      expect(await requestSideGameEntry(g1, true)).toEqual({ ok: true });
      expect(await prisma.sideGameEntry.findUnique({ where: { sideGameId_playerId: { sideGameId: g1, playerId: p.jon } }, select: { confirmed: true } })).toEqual({ confirmed: false });
    });
  });
});

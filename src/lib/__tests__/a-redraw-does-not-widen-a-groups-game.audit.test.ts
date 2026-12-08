import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A REDRAW DOES NOT WIDEN A GROUP'S GAME (PE money addendum A2.5, 8 Dec 2026).
 *
 * A group's side game is offered to the players in that group, read LIVE from the round's tee sheet
 * (`potAudience`, `domain/pot-audience.ts`), and in OPT-OUT mode the audience IS the membership:
 * nobody ticks anything. `potAudience` falls back to the WHOLE FIELD when the group's name is no
 * longer on the sheet. The suspected defect: the organizer redraws the sheet, "Group 3" is gone, and
 * a fourball's private birdie pot now enters and charges everybody playing.
 *
 * THE WALK, through the organizer's own Save on the tee sheet (`saveTeeSheet`), as staff:
 *
 *   the draw      six players in three twos: Group 1 Ann, Bea; Group 2 Cat, Dot; Group 3 Eve, Fay.
 *   the game      Group 3 agree a $5 birdie pot among themselves, opt-out (they are both in by
 *                 default). Nobody else is asked, and nobody else agrees to anything.
 *   the redraw    the organizer re-draws into two threes, Group 1 Ann, Cat, Eve; Group 2 Bea,
 *                 Dot, Fay. There is no Group 3 any more.
 *   the round     everybody plays; Eve makes the only birdie; the committee closes the round.
 *
 * WORKED FROM THE GAME: a side game binds the people who agreed to it. Eve and Fay agreed; a redraw
 * that moves where they tee off does not enter anybody else. So the pot is 2 x $5 = $10, Eve takes
 * it (+$5), Fay is down her $5, and Ann, Bea, Cat and Dot owe and are owed nothing ($0 each).
 * Before the round, nobody outside Eve and Fay has anything riding on it (exposure $0).
 *
 * The absolute row: Ann's standing $0, the pot $10 (1000 cents).
 *
 * The controls beside each finding hold what is true whatever the fix (the redraw saved, "Group 3"
 * gone from the sheet, the pot settled), so a broken fixture is red there and not hidden by `.fails`.
 *
 * WHAT IS FOUND ON MAIN (e74656071, 7 Dec 2026): THE DEFECT IS REAL. After the redraw every one of
 * the six has $5 riding on Group 3's pot (Ann, Bea, Cat and Dot included), and once the round is
 * closed the pot holds all six: $30, Eve +$25, Ann, Bea, Cat, Dot and Fay -$5 each. Four players are
 * charged for a game they were never asked into.
 *
 * FIXED (A2.5): the tee sheet's own Save writes down who a group's opt-out game was offered to
 * (`SideGame.offeredTo`), in the same transaction as the redraw (`keepGroupGamesWithTheirPlayers`,
 * `groupGameToKeep` in `domain/pot-audience.ts`); no paid row is written, so a no-show still owes
 * nothing (`a-no-show-owes-nothing-after-a-redraw.audit.test.ts`). Both findings are plain `it` now;
 * do not loosen the figures.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-redraw-does-not-widen-a-groups-game.audit.test.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => session,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveTeeSheet } = await import("@/app/actions/tee-sheet");
const { moneyFor, roundMoneyFor, sidePotOutcomes } = await import("@/lib/services/expenses");
const { parseTeeSheet } = await import("@/lib/domain/tee-sheet");

const prisma = new PrismaClient();
const TAG = "zz-audit-redraw-group-game";
const PARS = new Array(18).fill(4);
const NAMES = ["ann", "bea", "cat", "dot", "eve", "fay"] as const;
type Who = (typeof NAMES)[number];
const STAKE = 500;

let eventId = "";
let stageId = "";
let gameId = "";
const id = {} as Record<Who, string>;
const email = (w: Who) => `${TAG}.${w}@example.invalid`;

const sheet = (groups: Who[][]) => ({
  savedAt: "2026-12-08T12:00:00.000Z",
  startType: "tee",
  groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${String(i * 10).padStart(2, "0")} AM`, playerIds: g.map((w) => id[w]) })),
});

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      shape: "single",
      moneyMode: "split",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  for (const [i, w] of NAMES.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId, name: `${TAG} ${w}`, email: email(w), seed: i + 1, status: "confirmed", handicap: 0 },
      })
    ).id;
  }
  stageId = (
    await prisma.stage.create({
      data: {
        eventId,
        position: 0,
        type: "Stroke Play Round",
        format: "Individual Stroke Play",
        holes: 18,
        scoringBasis: "gross",
        // The first draw: three twos.
        teeSheet: JSON.stringify(sheet([["ann", "bea"], ["cat", "dot"], ["eve", "fay"]])),
      },
    })
  ).id;
  // Group 3's own birdie pot, opt-out: Eve and Fay are in without a tick; nobody else is asked.
  gameId = (
    await prisma.sideGame.create({ data: { eventId, stageId, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out", groupKey: "Group 3" } })
  ).id;
  session = { eventId, email: `${TAG}.organizer@example.invalid`, viewRole: "admin", name: "Organizer", role: "admin", userId: "", accountId: "" };
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** What each player has riding on the round still in play: their own Money screen's stake. */
const exposure = async (w: Who) => (await roundMoneyFor(eventId, email(w))).stake.cents;

describe("a fourball's opt-out birdie pot", () => {
  it("control: on the first draw it is Group 3's alone: Eve and Fay have $5 on it, Ann and Dot nothing", async () => {
    expect(await exposure("eve")).toBe(STAKE);
    expect(await exposure("fay")).toBe(STAKE);
    expect(await exposure("ann")).toBe(0);
    expect(await exposure("dot")).toBe(0);
  });

  describe("after the organizer re-draws the sheet into two threes", () => {
    beforeAll(async () => {
      const saved = await saveTeeSheet(stageId, sheet([["ann", "cat", "eve"], ["bea", "dot", "fay"]]), false);
      if (!saved.ok) throw new Error(`the redraw was refused: ${saved.error}`);
    });

    it("control: the redraw is saved and there is no Group 3 on the sheet", async () => {
      const row = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } });
      const names = parseTeeSheet(row.teeSheet ?? "")?.groups.map((g) => g.name);
      expect(names).toEqual(["Group 1", "Group 2"]);
    });

    it("A2.5: before the round, nobody outside Eve and Fay has anything on Group 3's pot", async () => {
      expect({
        ann: await exposure("ann"),
        bea: await exposure("bea"),
        cat: await exposure("cat"),
        dot: await exposure("dot"),
        eve: await exposure("eve"),
        fay: await exposure("fay"),
      }).toEqual({ ann: 0, bea: 0, cat: 0, dot: 0, eve: STAKE, fay: STAKE });
    });

    describe("once everybody has played, Eve made the only birdie and the round is closed", () => {
      beforeAll(async () => {
        for (const w of NAMES) {
          const strokes = PARS.map((p, i) => (w === "eve" && i === 0 ? p - 1 : p));
          await prisma.scorecard.create({ data: { eventId, stageId, playerId: id[w], strokes: JSON.stringify(strokes), status: "approved" } });
        }
        await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
      });

      it("control: the pot settles, and Eve is paid from it", async () => {
        const pot = (await sidePotOutcomes(eventId, stageId)).get(gameId);
        expect(pot, "the closed round's birdie pot is final").toBeDefined();
        expect(pot?.nets.find((n) => n.playerId === id.eve)?.netCents ?? 0).toBeGreaterThan(0);
      });

      it("A2.5: the pot charges only Eve and Fay: $10 in it, Ann's standing $0, Eve +$5", async () => {
        const pot = (await sidePotOutcomes(eventId, stageId)).get(gameId);
        const standing = new Map((await moneyFor(eventId, email("eve"))).standing.map((s) => [s.playerId, s.netCents]));
        const net = (w: Who) => standing.get(id[w]) ?? 0;
        expect({
          inThePot: [...(pot?.entrantIds ?? [])].sort(),
          potCents: pot?.potCents,
          ann: net("ann"),
          dot: net("dot"),
          eve: net("eve"),
          fay: net("fay"),
        }).toEqual({ inThePot: [id.eve, id.fay].sort(), potCents: 1000, ann: 0, dot: 0, eve: 500, fay: -500 });
      });
    });
  });
});

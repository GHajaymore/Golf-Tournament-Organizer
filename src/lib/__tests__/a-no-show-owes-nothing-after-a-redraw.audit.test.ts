import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A NO-SHOW OWES NOTHING, A REDRAW OR NOT (Golf Pro ruling 3 on A2.5, 8 Dec 2026).
 *
 * A group's opt-out side game keeps its players through a redraw (`keepGroupGamesWithTheirPlayers`,
 * `a-redraw-does-not-widen-a-groups-game.audit.test.ts`). The ruling on HOW: a player kept by silence
 * stays in by silence, so the opt-out rule "you pay for a round you played" (`potMembership`'s `played`)
 * still applies to them, and only a stake somebody actually recorded as paid stands without play. The
 * first build wrote every silent player a PAID row: a no-show was charged after the redraw who would
 * have owed nothing before it, and the record said cash had been taken that nobody took.
 *
 * THE WALK, through the organizer's own Save on the tee sheet (`saveTeeSheet`), as staff, twice:
 *
 *   the draw      six players in three twos; Group 3 is Eve and Fay.
 *   the game      Group 3's $5 birdie pot, opt-out.
 *   the redraw    two threes; there is no Group 3.
 *   the round     everybody but Fay plays; Eve makes a birdie; the round is closed.
 *
 * WORKED FROM THE RULING:
 *   - Fay never paid: she is out and owes $0; the pot is Eve's own $5, so Eve is square ($0).
 *   - CONTROL, Fay marked paid before the redraw: her $5 stays in the pot, $10, Eve +$5, Fay -$5.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-no-show-owes-nothing-after-a-redraw.audit.test.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => session,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveTeeSheet } = await import("@/app/actions/tee-sheet");
const { moneyFor, sidePotOutcomes } = await import("@/lib/services/expenses");

const prisma = new PrismaClient();
const TAG = "zz-audit-no-show-redraw";
const PARS = new Array(18).fill(4);
const NAMES = ["ann", "bea", "cat", "dot", "eve", "fay"] as const;
type Who = (typeof NAMES)[number];
const STAKE = 500;

interface Walk {
  eventId: string;
  stageId: string;
  gameId: string;
  id: Record<Who, string>;
}

const email = (case_: string, w: Who) => `${TAG}.${case_}.${w}@example.invalid`;

const sheet = (id: Record<Who, string>, groups: Who[][]) => ({
  savedAt: "2026-12-08T12:00:00.000Z",
  startType: "tee",
  groups: groups.map((g, i) => ({ name: `Group ${i + 1}`, startHole: 1, time: `8:${String(i * 10).padStart(2, "0")} AM`, playerIds: g.map((w) => id[w]) })),
});

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** The whole walk for one case: draw, game, (Fay's paid stake), redraw, round without Fay, closed. */
async function walk(case_: string, fayPaid: boolean): Promise<Walk> {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${case_} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${case_} medal`,
      status: "live",
      shape: "single",
      moneyMode: "split",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${case_}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const id = {} as Record<Who, string>;
  for (const [i, w] of NAMES.entries()) {
    id[w] = (
      await prisma.player.create({
        data: { eventId: event.id, name: `${TAG} ${case_} ${w}`, email: email(case_, w), seed: i + 1, status: "confirmed", handicap: 0 },
      })
    ).id;
  }
  const stageId = (
    await prisma.stage.create({
      data: {
        eventId: event.id,
        position: 0,
        type: "Stroke Play Round",
        format: "Individual Stroke Play",
        holes: 18,
        scoringBasis: "gross",
        teeSheet: JSON.stringify(sheet(id, [["ann", "bea"], ["cat", "dot"], ["eve", "fay"]])),
      },
    })
  ).id;
  const gameId = (
    await prisma.sideGame.create({ data: { eventId: event.id, stageId, kind: "birdies", buyInCents: STAKE, entryMode: "opt-out", groupKey: "Group 3" } })
  ).id;
  // The organizer recorded Fay's $5 as taken (an opt-out row, confirmed), before anything moved.
  if (fayPaid) await prisma.sideGameEntry.create({ data: { sideGameId: gameId, playerId: id.fay, confirmed: true } });

  session = { eventId: event.id, email: `${TAG}.organizer@example.invalid`, viewRole: "admin", name: "Organizer", role: "admin", userId: "", accountId: "" };
  const saved = await saveTeeSheet(stageId, sheet(id, [["ann", "cat", "eve"], ["bea", "dot", "fay"]]), false);
  if (!saved.ok) throw new Error(`the redraw was refused: ${saved.error}`);

  // Everybody but Fay plays; Eve makes the only birdie; the committee closes the round.
  for (const w of NAMES) {
    if (w === "fay") continue;
    const strokes = PARS.map((p, i) => (w === "eve" && i === 0 ? p - 1 : p));
    await prisma.scorecard.create({ data: { eventId: event.id, stageId, playerId: id[w], strokes: JSON.stringify(strokes), status: "approved" } });
  }
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  return { eventId: event.id, stageId, gameId, id };
}

async function settled(w: Walk, case_: string) {
  const pot = (await sidePotOutcomes(w.eventId, w.stageId)).get(w.gameId);
  const standing = new Map((await moneyFor(w.eventId, email(case_, "eve"))).standing.map((s) => [s.playerId, s.netCents]));
  return {
    inThePot: [...(pot?.entrantIds ?? [])].sort(),
    potCents: pot?.potCents,
    ann: standing.get(w.id.ann) ?? 0,
    eve: standing.get(w.id.eve) ?? 0,
    fay: standing.get(w.id.fay) ?? 0,
  };
}

let unpaid: Walk;
let paid: Walk;

beforeAll(async () => {
  await cleanup();
  unpaid = await walk("unpaid", false);
  paid = await walk("paid", true);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("Group 3's opt-out birdie pot, a redraw, and Fay does not play", () => {
  it("the redraw records no stake that nobody took: Fay has no paid row", async () => {
    const rows = await prisma.sideGameEntry.findMany({ where: { sideGameId: unpaid.gameId, confirmed: true } });
    expect(rows.map((r) => r.playerId)).toEqual([]);
  });

  it("the game stays opt-out: its kept players are in by silence, not by a paid row", async () => {
    const game = await prisma.sideGame.findUniqueOrThrow({ where: { id: unpaid.gameId } });
    expect(game.entryMode).toBe("opt-out");
  });

  it("Fay never paid: she is out and owes $0, and the pot is Eve's own $5", async () => {
    expect(await settled(unpaid, "unpaid")).toEqual({ inThePot: [unpaid.id.eve], potCents: STAKE, ann: 0, eve: 0, fay: 0 });
  });

  it("CONTROL: Fay's $5, recorded as paid before the redraw, stays in the pot: $10, Eve +$5, Fay -$5", async () => {
    expect(await settled(paid, "paid")).toEqual({
      inThePot: [paid.id.eve, paid.id.fay].sort(),
      potCents: 2 * STAKE,
      ann: 0,
      eve: STAKE,
      fay: -STAKE,
    });
  });
});

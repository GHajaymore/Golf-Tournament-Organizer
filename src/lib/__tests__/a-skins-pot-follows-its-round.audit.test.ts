import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
// Every press of the two money doors says what it is (piece D): a stake typed having seen nothing there, or what was there.
import { NOTHING_SEEN } from "@/lib/domain/game-press";
import { LEVEL, WHO, moneyClub, type Who } from "./money-fixture";

/**
 * RULING 10 ON REAL ROWS (14 Dec 2026): nine holes made eighteen, and what each person is then up or down on Money. The pot
 * is saved, filled and its round's holes changed by the app's own presses; the ledger is read as each player reads it. The
 * refusals, the put-back and the two presses at once are in `a-skins-pot-follows-its-round.test.ts`.
 *
 * Four in at $9, $36, net. Every hole is a par 4 and the stroke indexes run 1 to 18. Bea's index is 4.6 and the rest are
 * scratch, so at 100% she has five strokes, on holes 1 to 5. Level par all round but Ann's 3 on the 10th and Dot's on the 18th:
 *   1 to 5 Bea, one each (5) · 6 to 9 tied · 10 Ann (5) · 11 to 17 tied · 18 Dot (8): 18 skins at $2.
 *   Ann 10 - 9 = +1 · Bea 10 - 9 = +1 · Cat -9 · Dot 16 - 9 = +7. Left on the front nine, Bea took all $36.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-skins-pot-follows-its-round.audit.test.ts
 */
const TAG = `zz-skins-round-${process.pid}`;
const session = { email: "sec@example.invalid", name: "zz Sec", eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { saveSkinsPot, setSkinsEntrants } = await import("@/app/actions/skins");
const { setStageHoles } = await import("@/app/actions/tournament");
const { moneyFor } = await import("@/lib/services/expenses");
const { recentChanges } = await import("@/lib/services/recent-changes");

const prisma = new PrismaClient();
const club = moneyClub(prisma, TAG);
const SAID = "Skins is now played over all 18 holes.";

beforeAll(club.open, 60_000);
afterAll(async () => {
  try {
    await club.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

/** A nine-hole round with a net pot everybody is in, set up by the app's own presses. */
async function night(nine: "front" | "back", holes = 9, scope = "full") {
  const e = await club.event();
  session.eventId = e.eventId;
  await prisma.player.update({ where: { id: e.id.Bea }, data: { handicap: 4.6 } });
  const round = await e.stage({ holes, nine, scoringBasis: "net" });
  expect(await saveSkinsPot(round, { buyInCents: 900, net: true, scope, ...NOTHING_SEEN })).toMatchObject({ ok: true });
  expect(await setSkinsEntrants(round, true, scope, WHO.map((w) => e.id[w]))).toEqual({ ok: true });
  const mine = async (w: Who | "Eve") => {
    const view = await moneyFor(e.eventId, e.email(w));
    return { line: view.gameLines.map((l) => [l.label, l.cents]), note: view.sideGames.find((g) => g.kind === "skins")?.note, pot: view.sideGames.find((g) => g.kind === "skins")?.label };
  };
  const play = async (cards: Partial<Record<Who, (number | null)[]>>, length = 18) => {
    for (const w of WHO) await e.card(round, e.id[w], (cards[w] ?? LEVEL).slice(0, length));
    await prisma.stage.update({ where: { id: round }, data: { closedAt: new Date() } });
  };
  return { e, round, mine, play };
}
const par = (...birdies: number[]) => LEVEL.map((s, i) => (birdies.includes(i + 1) ? 3 : s));

describe("nine holes made eighteen, with a pot on them", () => {
  it.each(["front", "back"] as const)("the %s nine's pot pays all eighteen, and everybody in it is told on Money", async (nine) => {
    const { e, round, mine, play } = await night(nine);
    await e.player("Eve");
    const before = await prisma.skinsPot.findFirstOrThrow({ where: { stageId: round } });
    // Stored under its nine, and called what every other screen calls the only game of a nine-hole round.
    expect([before.scope, (await mine("Cat")).note, (await mine("Cat")).pot]).toEqual([nine, undefined, "Skins — net"]);

    expect(await setStageHoles(round, 18)).toEqual({ ok: true, said: SAID });
    const after = await prisma.skinsPot.findMany({ where: { stageId: round }, include: { entrants: true } });
    expect(after.map((p) => [p.id, p.scope, p.entrants.length, p.buyInCents])).toEqual([[before.id, "full", 4, 900]]);
    for (const w of WHO) expect((await mine(w)).note, w).toBe(SAID);
    expect((await mine("Eve")).note, "she is not in it").toBeUndefined();
    const line = (await recentChanges(e.eventId)).find((c) => c.what.includes("played over all 18"));
    expect(line).toMatchObject({ kind: "Money", actor: "zz Sec", what: "Skins (Net): the round was made 18 holes, so it is played over all 18" });

    await play({ Ann: par(10), Dot: par(18) });
    const cents = Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, (await mine(w)).line])));
    expect(cents).toEqual({ Ann: [["Skins (Net)", 100]], Bea: [["Skins (Net)", 100]], Cat: [["Skins (Net)", -900]], Dot: [["Skins (Net)", 700]] });
    // It has settled: there is nothing left to be told.
    expect((await mine("Cat")).note).toBeUndefined();
  });

  it.each(["front", "back"] as const)("left at nine, the %s nine: everybody's line on Money says Skins, never a nine nobody chose", async (nine) => {
    const { round, mine, play } = await night(nine);
    // Stored under its nine, which is the round's own and not a choice: an eighteen-hole round's "Front 9" is (below).
    expect((await prisma.skinsPot.findFirstOrThrow({ where: { stageId: round } })).scope).toBe(nine);
    // Ann and Dot tie the 1st with a birdie each, so neither has won it, and Bea's birdie takes the 2nd: the pot is hers.
    await play({ Ann: par(1), Bea: par(2), Dot: par(1) }, 9);
    const lines = Object.fromEntries(await Promise.all(WHO.map(async (w) => [w, (await mine(w)).line])));
    expect(lines).toEqual({ Ann: [["Skins (Net)", -900]], Bea: [["Skins (Net)", 2700]], Cat: [["Skins (Net)", -900]], Dot: [["Skins (Net)", -900]] });
  });

  it("made nine again: one pot on the nine it was, named Skins as every other screen names it, and nothing to tell", async () => {
    const { round, mine, play } = await night("back");
    await setStageHoles(round, 18);
    expect(await setStageHoles(round, 9)).toEqual({ ok: true });
    expect(await prisma.stage.findUniqueOrThrow({ where: { id: round }, select: { holes: true, nine: true } })).toEqual({ holes: 9, nine: "back" });
    expect(await prisma.skinsPot.count({ where: { stageId: round } })).toBe(1);
    expect(await mine("Cat")).toEqual({ line: [], note: undefined, pot: "Skins — net" });
    await play({ Ann: par(1), Bea: par(2), Dot: par(1) }, 9);
    expect((await mine("Cat")).line).toEqual([["Skins (Net)", -900]]);
  });
});

describe("a pot set to the Front 9 of an eighteen-hole round", () => {
  it("CONTROL: holes 10 to 18 are not in it: Bea's five skins take the pot", async () => {
    const { mine, play } = await night("front", 18, "front");
    await play({ Ann: par(10), Dot: par(18) });
    expect((await mine("Bea")).line).toEqual([["Front 9 Skins (Net)", 2700]]);
    expect((await mine("Dot")).line).toEqual([["Front 9 Skins (Net)", -900]]);
  });

  it("cut to the back nine is refused, and nothing is written", async () => {
    const { round } = await night("back", 18, "front");
    expect(await setStageHoles(round, 9)).toEqual({ ok: false, error: "Front 9 Skins has no holes on the back nine. Change or remove that game first." });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: round } })).holes).toBe(18);
    expect((await prisma.skinsPot.findFirstOrThrow({ where: { stageId: round } })).scope).toBe("front");
  });
});

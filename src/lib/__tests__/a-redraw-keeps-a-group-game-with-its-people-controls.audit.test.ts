import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-REDRAW-GAME, THE CONTROLS (Test Engineer, 22 Dec 2026): GREEN on main ba8eab5c9 and green after the build. The red
 * rows are in `a-redraw-keeps-a-group-game-with-its-people.audit.test.ts`; the ruling is the Golf Pro's of 8 Dec 2026.
 *
 * Group 3 (Eve and Fay) agreed an everyone-in birdie pot at $5. Eve's 3 on the 1st is the only birdie; par everywhere
 * else. Theirs alone: Eve +$5.00, Fay -$5.00.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-redraw-keeps-a-group-game-with-its-people-controls.audit.test.ts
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
vi.mock("@/lib/services/push", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/push")>()),
  sendPushTo: async () => {},
}));

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveTeeSheet } from "@/app/actions/tee-sheet";
import { moneyFor } from "@/lib/services/expenses";
import { clubToday } from "@/lib/domain/club-clock";
import type { TeeSheet } from "@/lib/domain/tee-sheet";
import { LEVEL, moneyClub, type MoneyEvent } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-money-five-drawok";
const club = moneyClub(prisma, TAG);
const SECRETARY = `${TAG}.secretary@example.invalid`;
let secretaryId = "";

const SIX = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay"] as const;
type Six = (typeof SIX)[number];
type Ids = Record<Six, string>;

async function dropUsers() {
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

beforeAll(async () => {
  await club.open();
  await prisma.organization.updateMany({ where: { name: { startsWith: TAG } }, data: { timeZone: "UTC" } });
  await dropUsers();
  secretaryId = (
    await prisma.user.create({
      data: { email: SECRETARY, name: `${TAG} secretary`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    })
  ).id;
}, 60_000);

afterAll(async () => {
  try {
    await club.scrub();
    await dropUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

const aWeekAhead = () => {
  const [y, m, d] = clubToday("UTC").split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 7, 12)).toISOString().slice(0, 10);
};
const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM", "8:30 AM"];
const sheetOf = (ids: Ids, groups: ReadonlyArray<readonly [string, readonly Six[]]>, savedAt = ""): TeeSheet => ({
  savedAt,
  startType: "tee",
  groups: groups.map(([name, who], i) => ({ name, startHole: 1, time: TIMES[i], playerIds: who.map((w) => ids[w]) })),
  byHand: [],
});
const AS_AGREED = (ids: Ids) =>
  sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Dot"]], ["Group 3", ["Eve", "Fay"]]], "2026-12-01T08:00:00.000Z");

async function aGame(o: { groupKey?: string; paid?: readonly Six[] } = {}) {
  const e = await club.event();
  const ids: Ids = { ...e.id, Eve: await e.player("Eve", { seed: 5 }), Fay: await e.player("Fay", { seed: 6 }) };
  const stageId = await e.stage({ playedOn: aWeekAhead(), teeSheet: JSON.stringify(AS_AGREED(ids)) });
  const gameId = await e.game(stageId, "birdies", { buyInCents: 500, groupKey: o.groupKey ?? "Group 3" });
  for (const w of o.paid ?? []) await prisma.sideGameEntry.create({ data: { sideGameId: gameId, playerId: ids[w], confirmed: true } });
  await prisma.account.create({ data: { eventId: e.eventId, email: SECRETARY, name: `${TAG} secretary`, role: "admin" } });
  jar.clear();
  await createSession(secretaryId);
  await setActiveEvent(e.eventId);
  return { e, ids, stageId, gameId };
}
async function redraw(stageId: string, sheet: TeeSheet) {
  const { teeSheet } = await prisma.stage.findUniqueOrThrow({ where: { id: stageId }, select: { teeSheet: true } });
  expect(await saveTeeSheet(stageId, sheet, false, JSON.parse(teeSheet).savedAt), "the desk's redraw was refused").toMatchObject({ ok: true });
}
async function playAndClose(e: MoneyEvent, ids: Ids, stageId: string, away: readonly Six[] = []) {
  for (const w of SIX) {
    if (away.includes(w)) continue;
    await e.card(stageId, ids[w], w === "Eve" ? LEVEL.map((s, i) => (i === 0 ? 3 : s)) : LEVEL);
  }
  await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
}
async function figures(e: MoneyEvent) {
  const out = {} as Record<Six, number>;
  for (const w of SIX) out[w] = (await moneyFor(e.eventId, e.email(w))).gamesCents;
  return out;
}
const THEIRS = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 500, Fay: -500 };

describe("what a redraw must leave as it is", () => {
  it("C1 no redraw: Eve +$5.00, Fay -$5.00, nobody else", async () => {
    const { e, ids, stageId } = await aGame();
    await playAndClose(e, ids, stageId);
    expect(await figures(e)).toEqual(THEIRS);
  });

  it("C2 a redraw that leaves Group 3 as Eve and Fay and swaps the others: the same", async () => {
    const { e, ids, stageId } = await aGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Cat"]], ["Group 2", ["Bea", "Dot"]], ["Group 3", ["Eve", "Fay"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e)).toEqual(THEIRS);
  });

  it("C3 drawn again twice, the second putting Eve and Fay back together as Group 3: the same", async () => {
    const { e, ids, stageId } = await aGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Dot"]], ["Group 3", ["Eve", "Fay"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e)).toEqual(THEIRS);
  });

  it("C4 no redraw, Fay recorded as paid and does not play: her $5 stays, Eve +$5.00, Fay -$5.00", async () => {
    const { e, ids, stageId } = await aGame({ paid: ["Fay"] });
    await playAndClose(e, ids, stageId, ["Fay"]);
    expect(await figures(e)).toEqual(THEIRS);
  });

  it("C5 no redraw, Fay never paid and does not play: she owes nothing, Eve's own $5 comes back, nobody moves", async () => {
    const { e, ids, stageId } = await aGame();
    await playAndClose(e, ids, stageId, ["Fay"]);
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0 });
  });

  it("C6 Dot moved into Group 3 by a redraw AND ticked In by the desk: three stakes, $15, Eve +$10.00", async () => {
    const { e, ids, stageId, gameId } = await aGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat"]], ["Group 3", ["Eve", "Fay", "Dot"]]]));
    // The desk ticks him In after the redraw: the one way into a game already agreed.
    await prisma.sideGameEntry.create({ data: { sideGameId: gameId, playerId: ids.Dot, confirmed: true } });
    await playAndClose(e, ids, stageId);
    expect(await figures(e)).toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: -500, Eve: 1000, Fay: -500 });
  });

  it("C7 the FIELD's own game through a redraw: everybody is in before and after, six stakes, Eve +$25.00", async () => {
    const { e, ids, stageId } = await aGame({ groupKey: "" });
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e)).toEqual({ Ann: -500, Bea: -500, Cat: -500, Dot: -500, Eve: 2500, Fay: -500 });
  });
});

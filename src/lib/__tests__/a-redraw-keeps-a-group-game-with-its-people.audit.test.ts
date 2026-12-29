import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * D19-REDRAW-GAME, HARD CASES WRITTEN BEFORE THE BUILD (Test Engineer, 22 Dec 2026). RED on main ba8eab5c9 for the
 * fault's reason; the controls are in `a-redraw-keeps-a-group-game-with-its-people-controls.audit.test.ts`.
 *
 * THE RULING (Golf Pro, 8 Dec 2026, on #1582): a side game is an agreement between people, not a property of a tee
 * time. A redraw moves tee times; it must not change who is in a game or what anybody owes.
 *   1. A redraw splits the group: the game stays with its entrants, wherever they tee off.
 *   2. A player put into the group after the game was agreed is OUT until ticked In; nobody is entered by silence.
 *   3. A no-show is out and owes nothing, unless the organizer had already recorded the stake as paid; that stays.
 *
 * THE FAULT ON MAIN: a group's game is read live off the tee sheet by the group's NAME (`potAudience`), so a redraw that
 * takes "Group 3" off the sheet gives the game to the whole field, and one that keeps the name with other people in it
 * gives it to them.
 *
 * The game: Group 3 (Eve and Fay) agreed an everyone-in birdie pot at $5 between themselves. Par 4s, scratch. Eve makes
 * the only birdie of the day (a 3 on the 1st); everybody else makes par everywhere. Worked by hand: two stakes, $10, all
 * to Eve's birdie: Eve +$5.00, Fay -$5.00, and nobody else is in it. Each redraw here is made BEFORE play, as the desk
 * does it, through `saveTeeSheet`; then the cards come in and the round is closed.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-redraw-keeps-a-group-game-with-its-people.audit.test.ts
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
const TAG = "zz-money-five-drawred";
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

/** A week ahead on the club's calendar, so no group has teed off when the desk redraws. */
const aWeekAhead = () => {
  const [y, m, d] = clubToday("UTC").split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 7, 12)).toISOString().slice(0, 10);
};
const TIMES = ["8:00 AM", "8:10 AM", "8:20 AM", "8:30 AM"];
/** A sheet of named groups, in tee order. */
const sheetOf = (ids: Ids, groups: ReadonlyArray<readonly [string, readonly Six[]]>, savedAt = ""): TeeSheet => ({
  savedAt,
  startType: "tee",
  groups: groups.map(([name, who], i) => ({ name, startHole: 1, time: TIMES[i], playerIds: who.map((w) => ids[w]) })),
  byHand: [],
});
const AS_AGREED = (ids: Ids) =>
  sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat", "Dot"]], ["Group 3", ["Eve", "Fay"]]], "2026-12-01T08:00:00.000Z");

/** The day as it stood when Eve and Fay agreed their game, the desk signed in. */
async function groupThreesGame(o: { fayPaid?: boolean } = {}) {
  const e = await club.event();
  const ids: Ids = { ...e.id, Eve: await e.player("Eve", { seed: 5 }), Fay: await e.player("Fay", { seed: 6 }) };
  const stageId = await e.stage({ playedOn: aWeekAhead(), teeSheet: JSON.stringify(AS_AGREED(ids)) });
  const gameId = await e.game(stageId, "birdies", { buyInCents: 500, groupKey: "Group 3" });
  if (o.fayPaid) await prisma.sideGameEntry.create({ data: { sideGameId: gameId, playerId: ids.Fay, confirmed: true } });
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
/** Everybody but `away` plays the round: Eve birdies the 1st, the rest par. Then the round is closed. */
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
/** Eve and Fay's game, between Eve and Fay alone. */
const THEIRS = { Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 500, Fay: -500 };

describe("ruling 1: a redraw that splits the group leaves the game with Eve and Fay", () => {
  it("R1 Group 3 is no longer on the sheet: the game is not handed to the whole field", async () => {
    const { e, ids, stageId } = await groupThreesGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e), "a redraw moved Group 3's game onto everybody in the field").toEqual(THEIRS);
  });

  it("R2 the name Group 3 is kept with two other people in it: the game does not move to them", async () => {
    const { e, ids, stageId } = await groupThreesGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Eve", "Cat"]], ["Group 2", ["Fay", "Dot"]], ["Group 3", ["Ann", "Bea"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e), "the game went to whoever is called Group 3 now").toEqual(THEIRS);
  });

  it("R3 drawn again twice, the second time a NEW Group 3 of Cat and Dot: still Eve and Fay's game", async () => {
    const { e, ids, stageId } = await groupThreesGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Eve"]], ["Group 2", ["Bea", "Fay"]], ["Group 3", ["Cat", "Dot"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e), "the second redraw handed the game to the new Group 3").toEqual(THEIRS);
  });
});

describe("ruling 2: somebody put into the group by a redraw is out until ticked In", () => {
  it("R6 Dot is moved into Group 3: he owes nothing to a game he never agreed", async () => {
    const { e, ids, stageId } = await groupThreesGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea"]], ["Group 2", ["Cat"]], ["Group 3", ["Eve", "Fay", "Dot"]]]));
    await playAndClose(e, ids, stageId);
    expect(await figures(e), "Dot was entered into a money game by silence").toEqual(THEIRS);
  });
});

describe("ruling 3: a no-show after a redraw", () => {
  it("R4 Fay does not play and never paid: out, owes $0.00; Eve's pot is her own $5, so nobody moves", async () => {
    const { e, ids, stageId } = await groupThreesGame();
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await playAndClose(e, ids, stageId, ["Fay"]);
    expect(await figures(e), "after the redraw the no-show's game charged the field").toEqual({ Ann: 0, Bea: 0, Cat: 0, Dot: 0, Eve: 0, Fay: 0 });
  });

  it("R5 Fay does not play but her $5 was recorded as paid before the redraw: it stays, Eve +$5.00, Fay -$5.00", async () => {
    const { e, ids, stageId } = await groupThreesGame({ fayPaid: true });
    await redraw(stageId, sheetOf(ids, [["Group 1", ["Ann", "Bea", "Eve"]], ["Group 2", ["Cat", "Dot", "Fay"]]]));
    await playAndClose(e, ids, stageId, ["Fay"]);
    expect(await figures(e)).toEqual(THEIRS);
  });
});

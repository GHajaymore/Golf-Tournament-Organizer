import "dotenv/config";
import { isValidElement, type ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SECOND SKINS GAME STARTED ON A CASUAL ROUND HAS A CARD OF ITS OWN (25 Dec 2026, found building the Golf Product Lead's ruling on the
 * skins card's Holes). Choosing Front 9 on the round's card starts a second game, and a casual round's starts with EVERYBODY in it. The
 * page asked for one pair only, the round's own, so the second game was in the settle-up and on no card: nobody could see it, change what
 * it was played for, say who had paid, or take it off. The groups' games had the same fault until 9 Oct 2026.
 *
 * On real rows, from the real door to the real page: what the page hands its cards is what is read, before any of them is drawn.
 *
 *   npx vitest run --config vitest.audit.config.ts a-casual-round-shows-every-skins-game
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

import { removeSkinsPot, saveSkinsPot, setSkinsEntrants } from "@/app/actions/skins";
import { GroupGames } from "@/components/money/GroupGames";
import { getSession } from "@/lib/auth";
import { NOTHING_SEEN } from "@/lib/domain/game-press";
import { roundPotKey, type SkinsScope } from "@/lib/domain/skins-pot";
import { groupOne, twoDesks, type Day } from "./who-is-in-fixture";

const prisma = new PrismaClient();
const desk = twoDesks(prisma, "zz-casual-skins", () => jar.clear());
beforeAll(() => desk.open());
afterAll(async () => {
  try {
    await desk.scrub();
  } finally {
    await prisma.$disconnect();
  }
});

type Part = ReactElement<Record<string, unknown>>;
function partsOf(node: unknown): Part[] {
  if (Array.isArray(node)) return node.flatMap((n) => partsOf(n));
  if (!isValidElement(node)) return [];
  const part = node as unknown as Part;
  return [part, ...Object.values(part.props).flatMap((value) => partsOf(value))];
}
/** The skins cards on Side games of this crew ("" is the round's own), as "Front 9, net" would read: the holes, and how many are in. */
async function cardsOf(d: Day, crew = "") {
  const session = await getSession();
  if (!session) throw new Error("STAGING: the secretary is not signed in");
  const parts = partsOf(await GroupGames({ session, round: d.stageId, asSection: false }));
  return parts
    .filter((p) => "view" in p.props && "rounds" in p.props && (p.props.groupKey ?? "") === crew)
    .map((p) => p.props.view as { scope: SkinsScope; net: boolean; buyInCents: number; entrantIds: string[] })
    .map((v) => [v.scope, v.buyInCents, v.entrantIds.length])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}
const start = (stageId: string, net: boolean, scope: SkinsScope, buyInCents: number, groupKey = "") => saveSkinsPot(stageId, { buyInCents, net, scope, groupKey, ...NOTHING_SEEN });

describe("a casual round's Side games", () => {
  /** A casual round of eighteen, its own game at $6 with everybody in, and how many that is. */
  const casual = async () => {
    const d = await desk.day({}, { shape: "match" });
    const { net, scope } = roundPotKey(await prisma.stage.findUniqueOrThrow({ where: { id: d.stageId }, select: { scoringBasis: true, nine: true, holes: true } }));
    expect(scope, "STAGING: the round is not eighteen holes").toBe("full");
    expect(await start(d.stageId, net, "full", 600)).toMatchObject({ ok: true });
    const everybody = await prisma.player.count({ where: { eventId: d.e.eventId, status: "confirmed" } });
    expect(everybody).toBeGreaterThan(2);
    return { d, net, everybody };
  };

  it("CS-1 Front 9 started beside the round's own game: a card for each, everybody in both; taken off, one card again", async () => {
    const { d, net, everybody } = await casual();
    expect(await cardsOf(d), "CONTROL: the round's own game, once").toEqual([["full", 600, everybody]]);
    expect(await start(d.stageId, net, "front", 800)).toMatchObject({ ok: true });
    expect(await cardsOf(d), "a game with everybody's stake in it is on no card").toEqual([["front", 800, everybody], ["full", 600, everybody]]);
    expect(await removeSkinsPot(d.stageId, net, "front", "")).toMatchObject({ ok: true });
    expect(await cardsOf(d)).toEqual([["full", 600, everybody]]);
  });

  it("CS-2 a game of the other scoring is shown too, and a row nobody plays for and nobody is in is not", async () => {
    const { d, net, everybody } = await casual();
    await prisma.skinsPot.create({ data: { eventId: d.e.eventId, stageId: d.stageId, net: !net, scope: "full", groupKey: "", buyInCents: 0, stakeNote: "a pint" } });
    await prisma.skinsPot.create({ data: { eventId: d.e.eventId, stageId: d.stageId, net, scope: "back", groupKey: "", buyInCents: 0 } });
    expect(await cardsOf(d)).toEqual([["full", 600, everybody], ["full", 0, 0]]);
  });

  it("CS-3 CONTROL a tournament: the field's games are on Prizes & side games, and none of them is drawn here", async () => {
    const d = await desk.day();
    expect(await start(d.stageId, false, "full", 600)).toMatchObject({ ok: true });
    expect(await start(d.stageId, false, "front", 600)).toMatchObject({ ok: true });
    expect(await cardsOf(d)).toEqual([]);
  });
});

describe("a fourball's second game", () => {
  it("CS-4 Front 9 started from the All 18 card, then three ticked on the All 18 card: All 18 has three, and Front 9 nobody (the ruling's case 3)", async () => {
    const d = await desk.day();
    await prisma.stage.update({ where: { id: d.stageId }, data: { teeSheet: groupOne([d.Perpetua, d.Ambrose, d.Lettice]) } });
    expect(await start(d.stageId, false, "full", 600, "Group 1")).toMatchObject({ ok: true });
    expect(await start(d.stageId, false, "front", 600, "Group 1")).toMatchObject({ ok: true });
    const three = [d.Perpetua, d.Ambrose, d.Lettice];
    expect(await setSkinsEntrants(d.stageId, false, "full", three, "Group 1", { saw: { playerIds: [] } })).toMatchObject({ ok: true });
    expect(await cardsOf(d, "Group 1")).toEqual([["front", 600, 0], ["full", 600, 3]]);
  });
});

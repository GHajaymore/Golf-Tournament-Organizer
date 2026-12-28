import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * TWO ENTRIES AT ONE ADDRESS START A GAME (Test Engineer, 28 Dec 2026; written before the build).
 *
 * A parent and a child can be entered under one address, and one sign-in then speaks for both entries. Whichever of the two the
 * start form names as "me", the game is started with that entry in it: the person pressing is in it either way.
 *
 * "The later entry" is the one of the two whose row id sorts last, so the row does not hang on which was made first.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/two-entries-at-one-address-start-a-game.audit.test.ts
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

import { createSession, setActiveEvent } from "@/lib/auth";
import { saveSideGame } from "@/app/actions/side-games";
import { moneyClub } from "./money-fixture";

const prisma = new PrismaClient();
const TAG = "zz-two-entries";
const club = moneyClub(prisma, TAG);
const FRIENDS = "zz friends";

async function dropUsers() {
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/** A round, Ann's address holding a second entry, and that address signed in. `earlier` and `later` are the two by row id. */
async function twoAtAnnsAddress() {
  const e = await club.event();
  const stageId = await e.stage();
  const second = await e.player("Ann the younger", { email: e.email("Ann"), seed: 9 });
  const [earlier, later] = [e.id.Ann, second].sort();
  await prisma.account.create({ data: { eventId: e.eventId, email: e.email("Ann"), name: `${TAG} Ann`, role: "player" } });
  await prisma.account.create({ data: { eventId: e.eventId, email: e.email("Bea"), name: `${TAG} Bea`, role: "player" } });
  const signIn = async (email: string) => {
    const { id } = await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name: `${TAG} person`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    });
    jar.clear();
    await createSession(id);
    await setActiveEvent(e.eventId);
  };
  await signIn(e.email("Ann"));
  return { e, stageId, earlier, later, signIn };
}

const start = (stageId: string, playerIds: string[]) => saveSideGame(stageId, "birdies", 500, FRIENDS, undefined, { start: { playerIds } });
const staked = async (stageId: string) =>
  (await prisma.sideGameEntry.findMany({ where: { confirmed: true, sideGame: { stageId, groupKey: FRIENDS } }, select: { playerId: true } })).map((r) => r.playerId);

beforeAll(async () => {
  await club.open();
  await dropUsers();
}, 60_000);

afterAll(async () => {
  try {
    await club.scrub();
    await dropUsers();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("one address holds two entries, and a game is started from it", () => {
  it("naming the later entry as the starter: started, with that entry's stake in it", async () => {
    const { stageId, later } = await twoAtAnnsAddress();
    expect(await start(stageId, [later])).toMatchObject({ ok: true });
    expect(await staked(stageId)).toEqual([later]);
  });

  it("CONTROL: naming the earlier entry as the starter: started, with that entry's stake in it", async () => {
    const { stageId, earlier } = await twoAtAnnsAddress();
    expect(await start(stageId, [earlier])).toMatchObject({ ok: true });
    expect(await staked(stageId)).toEqual([earlier]);
  });

  it("CONTROL: Bea's address holds one entry: she starts a game with herself in it", async () => {
    const { e, stageId, signIn } = await twoAtAnnsAddress();
    await signIn(e.email("Bea"));
    expect(await start(stageId, [e.id.Bea])).toMatchObject({ ok: true });
    expect(await staked(stageId)).toEqual([e.id.Bea]);
  });
});

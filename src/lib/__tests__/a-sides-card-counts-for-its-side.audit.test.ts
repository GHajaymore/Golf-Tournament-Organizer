import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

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
import { addContest, setContestEntrants, setContestWinners } from "@/app/actions/contests";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { setPotEntryMode } from "@/app/actions/money-setup";
import { openCorrection, removeSignup, saveTeamScorecard, setEventStatus, setRoundClosed, setStageScoreInput } from "@/app/actions/tournament";
import { moneyFor } from "@/lib/services/expenses";
import { completeAnyway } from "./complete-anyway";
import { LEVEL, moneyClub } from "./money-fixture";

/**
 * A SIDE'S CARD COUNTS FOR EVERYBODY ON THE SIDE (30 Dec 2026).
 *
 * A round kept on one card per side holds a card that names no player. A person whose side has a score has played the round,
 * so a contest everybody is in takes their stake once the round is over. The figures are worked by hand from that rule:
 * sixteen people, £5 a head, one winner who takes the pot. Three sides of four with a score are twelve in and £60: the winner
 * is £60 less their own £5, the other eleven are £5 down, and the four who did not play are at nought.
 *
 * A pot settled by the scores asks something else, whose own score it is, and one card for a side answers that for nobody.
 */
const prisma = new PrismaClient();
const TAG = "zz-side-card";
const club = moneyClub(prisma, TAG);
const DESK = `${TAG}.secretary@example.invalid`;
const FIELD = ["Ann", "Bea", "Cat", "Dot", "Eve", "Fay", "Gus", "Hal", "Ida", "Jem", "Kit", "Lou", "Mia", "Ned", "Oli", "Pam"] as const;
type Name = (typeof FIELD)[number];
const TWELVE = FIELD.slice(0, 12);
const BLANK: (number | null)[] = new Array(18).fill(null);
const SHAMBLE = { format: "Shamble", scoreInput: "side-only" };

beforeAll(async () => {
  await club.open();
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
});
afterAll(async () => {
  try {
    await club.scrub();
    await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** Sixteen in sides of `size`, on one round, with the secretary signed in. */
async function sixteen(round: Partial<Prisma.StageUncheckedCreateInput> = SHAMBLE, size = 4) {
  const e = await club.event();
  const id = { ...e.id } as Record<Name, string>;
  for (const [i, w] of FIELD.entries()) id[w] ??= await e.player(w, { seed: i + 1 });
  await prisma.account.create({ data: { eventId: e.eventId, email: DESK, name: `${TAG} desk`, role: "admin" } });
  const { id: userId } = await prisma.user.upsert({
    where: { email: DESK },
    update: {},
    create: { email: DESK, name: `${TAG} desk`, password: "x:unusable", emailVerifiedAt: new Date() },
    select: { id: true },
  });
  jar.clear();
  await createSession(userId);
  await setActiveEvent(e.eventId);
  const stageId = await e.stage(round);
  const pairs = Array.from({ length: FIELD.length / size }, (_, s) => FIELD.slice(s * size, (s + 1) * size).map((w) => id[w]));
  const sides = await e.sides(stageId, pairs);

  /** One card for each of the first `n` sides. */
  const cardsFor = async (n: number) => {
    for (const team of sides.slice(0, n)) expect(await saveTeamScorecard(team, "", "", [...LEVEL])).toMatchObject({ ok: true });
    const filed = await prisma.teamScorecard.findMany({ where: { stageId }, select: { playerId: true } });
    expect(filed.map((c) => c.playerId), "fixture: one card for each side, naming no player").toEqual(new Array(n).fill(""));
  };
  /** £5 a head, everybody in or only those ticked, and Fay named. */
  const pin = async (ticked?: readonly Name[]) => {
    const made = await addContest({ kind: "closest-pin", name: `${TAG} pin`, buyInCents: 500, stageId, hole: 7 });
    expect(made).toMatchObject({ ok: true });
    const contestId = made.id!;
    expect(ticked ? await setContestEntrants(contestId, ticked.map((w) => id[w])) : await setPotEntryMode("contest", contestId, "opt-out")).toMatchObject({ ok: true });
    expect(await setContestWinners(contestId, [id.Fay])).toMatchObject({ ok: true });
    return contestId;
  };
  const close = async () => expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
  const complete = async () => {
    expect(await completeAnyway((yes) => setEventStatus(e.eventId, "completed", true, yes))).toMatchObject({ ok: true });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.eventId } })).status).toBe("completed");
  };
  /** Who is in this pot, what it holds, and everybody's figure in pounds, each read as that person reads their own Money. */
  const read = async (pot: string) => {
    const inIt: Name[] = [];
    const pounds = {} as Record<Name, number>;
    const says = new Set<string>();
    for (const w of FIELD) {
      const mine = await moneyFor(e.eventId, e.email(w));
      const line = mine.contests.find((c) => c.id === pot) ?? mine.sideGames.find((g) => g.id === pot);
      if (line?.youConfirmed) inIt.push(w);
      if (line) says.add(`${line.entrants} in, £${line.potCents / 100}`);
      pounds[w] = mine.gamesCents / 100;
    }
    return { inIt, says: [...says], pounds, sum: Object.values(pounds).reduce((a, b) => a + b, 0) };
  };
  return { e, id, stageId, sides, cardsFor, pin, close, complete, read };
}

/** £5 from each of them, all of it to Fay, and nothing from anybody else. */
const settled = (inIt: readonly Name[]) => ({
  inIt: [...inIt],
  says: [`${inIt.length} in, £${inIt.length * 5}`],
  pounds: Object.fromEntries(FIELD.map((w) => [w, w === "Fay" ? inIt.length * 5 - 5 : inIt.includes(w) ? -5 : 0])),
  sum: 0,
});
/** Fay's own £5 back to her, and nobody else in it. */
const ONLY_THE_WINNER = settled(["Fay"]);

describe("a round kept on one card per side, and a contest everybody is in", () => {
  it("twelve of sixteen have a side's score: twelve are in, £60 to the winner, nothing from the four who did not play", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin();
    await m.close();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });

  it("opened again it counts the field and pays nobody; closed again it is the same twelve", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin();
    await m.close();
    expect(await setRoundClosed(m.stageId, false)).toMatchObject({ ok: true });
    expect(await m.read(pot)).toMatchObject({ says: ["16 in, £80"], pounds: Object.fromEntries(FIELD.map((w) => [w, 0])) });
    await m.close();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });

  it("the tournament completed with the round left open settles it the same", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin();
    await m.complete();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });

  it("a player withdrawn and a player disqualified after their side scored leave their stakes in", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin();
    expect(await removeSignup(m.id.Ann)).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await disqualifyPlayer(m.id.Ida, `${TAG} wrong ball`)).toMatchObject({ ok: true });
    // Mia's side has no card, so she had not played.
    expect(await removeSignup(m.id.Mia)).toMatchObject({ ok: true, outcome: "withdrawn" });
    const kept = await prisma.contestEntry.findMany({ where: { contestId: pot, confirmed: true, playerId: { not: m.id.Fay } }, select: { playerId: true } });
    expect(kept.map((k) => FIELD.find((w) => m.id[w] === k.playerId)).sort(), "whose stake was written down as taken").toEqual(["Ann", "Ida"]);
    await m.close();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });

  it.each([
    ["a gross Four-Ball, six pairs of eight", { format: "Four-Ball", scoreInput: "side-only" }, 2],
    ["a gross Best Ball", { format: "Best Ball", scoreInput: "side-only" }, 4],
    ["a Scramble, which has one ball a side", { format: "Scramble" }, 4],
  ] as const)("%s: the same twelve and the same £60", async (_title, round, size) => {
    const m = await sixteen(round, size);
    await m.cardsFor(12 / size);
    const pot = await m.pin();
    await m.close();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });
});

describe("what the same round does not change", () => {
  it("a side's card with nothing on it counts for nobody", async () => {
    const m = await sixteen();
    for (const team of m.sides) await m.e.ball(m.stageId, team, "", BLANK);
    const pot = await m.pin();
    await m.close();
    expect(await m.read(pot)).toEqual(ONLY_THE_WINNER);
  });

  it("with the twelve ticked in by hand it is those twelve", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin(TWELVE);
    await m.close();
    expect(await m.read(pot)).toEqual(settled(TWELVE));
  });

  it("where each partner keeps their own card, a partner with none is not in", async () => {
    const m = await sixteen({ format: "Shamble" });
    const eleven = TWELVE.filter((w) => w !== "Dot");
    for (const w of eleven) expect(await saveTeamScorecard(m.sides[Math.floor(FIELD.indexOf(w) / 4)], m.id[w], "", [...LEVEL])).toMatchObject({ ok: true });
    const pot = await m.pin();
    await m.close();
    expect(await m.read(pot)).toEqual(settled(eleven));
  });

  it("a side's card left behind when the round goes over to each partner's own card counts for nobody", async () => {
    const m = await sixteen({ format: "Four-Ball", scoreInput: "side-only" });
    await m.cardsFor(3);
    expect(await openCorrection("rounds", "The partners kept a card each")).toEqual({ ok: true });
    expect(await setStageScoreInput(m.stageId, "per-player")).toMatchObject({ ok: true });
    const eleven = TWELVE.filter((w) => w !== "Dot");
    for (const w of eleven) expect(await saveTeamScorecard(m.sides[Math.floor(FIELD.indexOf(w) / 4)], m.id[w], "", [...LEVEL])).toMatchObject({ ok: true });
    const pot = await m.pin();
    await m.close();
    expect(await prisma.teamScorecard.count({ where: { stageId: m.stageId, playerId: "" } }), "fixture: the sides' old cards are still there").toBe(3);
    expect(await m.read(pot)).toEqual(settled(eleven));
  });

  it.each([
    ["a member marked out of the round pays nothing when the rest of the side play it", "opt-out", TWELVE.filter((w) => w !== "Dot")],
    ["an old mark counts for nothing once the weekly sign-up is turned off: the member pays with the rest of the side", "everyone", TWELVE],
  ] as const)("%s", async (_title, attendanceMode, inIt) => {
    const m = await sixteen();
    await prisma.event.update({ where: { id: m.e.eventId }, data: { attendanceMode } });
    await prisma.roundAttendance.create({ data: { eventId: m.e.eventId, stageId: m.stageId, playerId: m.id.Dot, status: "out", decidedBy: `${TAG} desk` } });
    await m.cardsFor(3);
    const pot = await m.pin();
    await m.close();
    expect(await m.read(pot)).toEqual(settled(inIt));
  });

  it("a birdies pot everybody is in charges nobody, a player who left after their side scored included", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.e.game(m.stageId, "birdies", { buyInCents: 500 });
    expect(await removeSignup(m.id.Ann)).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect(await prisma.sideGameEntry.count({ where: { sideGameId: pot } }), "a stake was written down as taken").toBe(0);
    await m.close();
    // Who a pot settled by the scores takes a stake from is who has a score of their own: here, nobody.
    expect(await m.read(pot)).toMatchObject({ pounds: Object.fromEntries(FIELD.map((w) => [w, 0])), sum: 0 });
  });

  it("a tournament completed before 12 Dec 2026 keeps the pot it was read with", async () => {
    const m = await sixteen();
    await m.cardsFor(3);
    const pot = await m.pin();
    await m.complete();
    await prisma.event.update({ where: { id: m.e.eventId }, data: { completedAt: new Date("2026-12-01T12:00:00Z") } });
    expect(await m.read(pot)).toEqual(ONLY_THE_WINNER);
  });
});

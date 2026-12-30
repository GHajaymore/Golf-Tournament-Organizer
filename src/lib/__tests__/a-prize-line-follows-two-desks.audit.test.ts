import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { completeAnyway } from "./complete-anyway";
import { openCorrectionOn } from "./correction-fixture";

/**
 * A PRIZE LINE AND ITS FLIGHT KEEP ONE NAME, WITH TWO DESKS AT WORK AND AFTER A REOPENING (hard cases written before the build,
 * 20 Dec 2026), on real rows: what the in-memory tests of `a-prize-line-follows-every-rename` cannot show.
 *
 * Two people rename the same flight, or the same cup team, in the same moment. Either name may be the one that stays; the prize
 * line has to carry that one. And where the prize line cannot be written, the name is not kept either. A test named CONTROL is
 * right already and has to stay right.
 *
 * Throwaway club, invented names, `@example.invalid`, deleted before and after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-prize-line-follows-two-desks.audit.test.ts
 */

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { renameGroup, setEventStatus, setPrizeWinner } = await import("@/app/actions/tournament");
const { renameCupTeam } = await import("@/app/actions/cup");
const { EVENT_BUSY_REFUSAL } = await import("@/lib/services/round-cards");

const prisma = new PrismaClient();
const TAG = "zz-prizelines";
const RUN = randomBytes(4).toString("hex");
let orgId = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A tournament of the flights named, two players in each, and one prize line for each flight. */
async function tournament(flights: string[], lines: string[], o: { live: boolean; cup: boolean }) {
  made += 1;
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${made} ${RUN}`, status: o.live ? "live" : "draft", launchedAt: o.live ? new Date() : null, dates: "2026", format: o.cup ? "match" : "stroke",
      course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${made}-${RUN}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const stage = await prisma.stage.create({
    data: o.cup
      ? { eventId, position: 0, holes: 18, description: "Singles", type: "Team Session", format: "Match Play" }
      : { eventId, position: 0, holes: 18, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross", handicapAllowance: 100 },
  });
  const groups: string[] = [];
  const players: string[] = [];
  for (const [position, name] of flights.entries()) {
    const { id: groupId } = await prisma.group.create({ data: { eventId, name, position } });
    groups.push(groupId);
    for (const n of [0, 1]) {
      const seed = position * 2 + n + 1;
      const player = await prisma.player.create({
        data: { eventId, groupId, name: `${TAG} golfer ${seed}`, email: `${TAG}-${made}-${seed}-${RUN}@example.invalid`, seed, status: "confirmed", handicap: 0 },
      });
      players.push(player.id);
      // Level par and one more for each golfer, so nobody is level with anybody.
      if (!o.cup) await prisma.scorecard.create({ data: { eventId, stageId: stage.id, playerId: player.id, strokes: JSON.stringify([3 + seed, ...new Array(17).fill(4)]), status: "approved" } });
    }
  }
  for (const [i, category] of lines.entries()) await prisma.prize.create({ data: { eventId, position: i + 1, category, amount: 50 - i * 10 } });
  session = { eventId, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  return { eventId, groups, players };
}

const prizes = (eventId: string) => prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, category: true, amount: true, winnerId: true } });
const nameOf = async (id: string) => (await prisma.group.findUniqueOrThrow({ where: { id } })).name;
const winFor = (id: string, winnerId: string) => prisma.prize.update({ where: { id }, data: { winnerId } });

describe("two desks rename the same flight in the same moment", () => {
  it("a cup team: the prize line carries the name the team ends with, its winner and its amount as they were", async () => {
    const t = await tournament(["Aces", "Blues"], ["Aces — Winner", "Blues — Winner"], { live: false, cup: true });
    const [aces] = await prizes(t.eventId);
    await winFor(aces.id, t.players[0]);
    const pressed = await Promise.all([renameCupTeam(t.groups[0], "Albion"), renameCupTeam(t.groups[0], "Rovers")]);
    expect(pressed.some((p) => p.ok), JSON.stringify(pressed)).toBe(true);
    const ends = await nameOf(t.groups[0]);
    expect(["Albion", "Rovers"], "CONTROL: one of the two names is kept").toContain(ends);
    expect(await prizes(t.eventId)).toEqual([
      { ...aces, category: `${ends} — Winner`, winnerId: t.players[0] },
      expect.objectContaining({ category: "Blues — Winner", amount: 40, winnerId: null }),
    ]);
  }, 60_000);

  it("CONTROL: a flight of the field, the same", async () => {
    const t = await tournament(["A", "B", "C"], ["Flight A — Winner", "Flight C — Winner"], { live: false, cup: false });
    const [, c] = await prizes(t.eventId);
    const pressed = await Promise.all([renameGroup(t.groups[2], "Seniors"), renameGroup(t.groups[2], "Masters")]);
    expect(pressed.some((p) => p.ok), JSON.stringify(pressed)).toBe(true);
    const ends = await nameOf(t.groups[2]);
    expect(["Seniors", "Masters"]).toContain(ends);
    expect((await prizes(t.eventId)).map((p) => p.category)).toEqual(["Flight A — Winner", `${ends} — Winner`]);
    expect((await prizes(t.eventId))[1]).toMatchObject({ id: c.id, amount: 40, winnerId: null });
  }, 60_000);
});

const aMoment = () => new Promise((done) => setTimeout(done, 20));

/**
 * The press, made while another connection holds this prize's row, so that the database itself will not let the line be written.
 * `waitedOn` is the statement that was SEEN waiting for that row. The row is let go when the press has answered, or after 12
 * seconds: longer than a rename may take (10), so one that waits for as long as it can is over by then, and fails as well.
 */
async function whilePrizeIsHeld<T>(prizeId: string, press: () => Promise<T>): Promise<{ waitedOn: string; answered: T }> {
  const { waitedOn, pressed } = await prisma.$transaction(
    async (tx) => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await tx.$queryRaw`SELECT id FROM "Prize" WHERE id = ${prizeId} FOR UPDATE`;
      const pressed = press();
      const state = { over: false, waitedOn: "" };
      const over = () => {
        state.over = true;
      };
      pressed.then(over, over);
      for (const until = Date.now() + 12_000; !state.over && Date.now() < until; await aMoment()) {
        if (state.waitedOn) continue;
        const waiting = await prisma.$queryRaw<{ query: string }[]>`SELECT a.query FROM pg_stat_activity a WHERE ${pid}::int = ANY(pg_blocking_pids(a.pid))`;
        state.waitedOn = waiting[0]?.query ?? "";
      }
      return { waitedOn: state.waitedOn, pressed };
    },
    { maxWait: 5_000, timeout: 30_000 },
  );
  return { waitedOn, answered: await pressed };
}

describe("the prize line cannot be written", () => {
  it("CONTROL: a cup team keeps its old name with its prizes, and the same press goes through once they can be written", async () => {
    const t = await tournament(["Aces", "Blues"], ["Aces — Winner", "Blues — Winner"], { live: false, cup: true });
    const before = await prizes(t.eventId);
    const { waitedOn, answered } = await whilePrizeIsHeld(before[0].id, () => renameCupTeam(t.groups[0], "Albion"));
    expect(waitedOn, "CONTROL: the press got as far as writing the prize line, after the team's name").toMatch(/^\s*UPDATE [\s\S]*"Prize"/);
    expect(answered).toEqual({ ok: false, error: EVENT_BUSY_REFUSAL });
    expect({ team: await nameOf(t.groups[0]), prizes: await prizes(t.eventId) }, "the press was refused, so nothing of it is kept").toEqual({ team: "Aces", prizes: before });

    expect(await renameCupTeam(t.groups[0], "Albion")).toMatchObject({ ok: true });
    expect({ team: await nameOf(t.groups[0]), lines: (await prizes(t.eventId)).map((p) => p.category) }).toEqual({ team: "Albion", lines: ["Albion — Winner", "Blues — Winner"] });
  }, 60_000);
});

describe("finished, then reopened", () => {
  it("CONTROL: a finished medal refuses the rename; reopened, by a correction, the lines go and what was measured keeps its winner", async () => {
    const t = await tournament(["A", "B", "C"], ["Flight C — Winner", "Flight C — Nearest the pin, hole 7"], { live: true, cup: false });
    const [winner, pin] = await prizes(t.eventId);
    expect(await completeAnyway((yes) => setEventStatus(t.eventId, "completed", false, yes))).toEqual({ ok: true });
    expect(await setPrizeWinner(winner.id, t.players[4])).toEqual({ ok: true });
    expect(await setPrizeWinner(pin.id, t.players[5])).toEqual({ ok: true });
    expect(await renameGroup(t.groups[2], "Seniors")).toMatchObject({ ok: false, lock: { by: "completed" } });
    expect((await prizes(t.eventId)).map((p) => p.category)).toEqual([winner.category, pin.category]);

    expect(await setEventStatus(t.eventId, "live")).toEqual({ ok: true });
    await openCorrectionOn(prisma, t.eventId, "flights");
    const pressed = await renameGroup(t.groups[2], "Seniors");
    expect(pressed).toMatchObject({ ok: true });
    // A score decides the first, so reopening has already asked for its winner again. No card decides the second.
    expect(await prizes(t.eventId)).toEqual([
      { ...winner, category: "Seniors — Winner", winnerId: null },
      { ...pin, category: "Seniors — Nearest the pin, hole 7", winnerId: t.players[5] },
    ]);
    expect(pressed.said ?? "NOTHING WAS SAID beside the press").toContain("“Seniors — Nearest the pin, hole 7”");
  }, 60_000);

  it("a cup reopened, and a team renamed by a correction: its prize goes with it, won as it was, and the press says so", async () => {
    const t = await tournament(["Aces", "Blues"], ["Aces — Winner", "Blues — Winner"], { live: true, cup: true });
    const [aces, blues] = await prizes(t.eventId);
    await winFor(aces.id, t.players[1]);
    await openCorrectionOn(prisma, t.eventId, "cup");
    const pressed: { ok: boolean; error?: string; said?: string } = await renameCupTeam(t.groups[0], "Albion");
    expect(pressed).toMatchObject({ ok: true });
    expect(await prizes(t.eventId)).toEqual([{ ...aces, category: "Albion — Winner", winnerId: t.players[1] }, blues]);
    expect(pressed.said ?? "NOTHING WAS SAID beside the press").toContain("“Albion — Winner”");
  }, 60_000);
});

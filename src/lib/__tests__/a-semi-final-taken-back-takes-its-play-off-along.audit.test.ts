import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";

/**
 * A SEMI-FINAL TAKEN BACK, AND THE PLAY-OFF FOR THIRD MADE FROM ITS LOSER (QA's missing tests 1 and 2, 20 Dec 2026).
 *
 * The play-off is between the two beaten semi-finalists. Worked from that alone: a semi-final with no result has no beaten
 * player, so a play-off nobody has begun has nobody to be between. It is taken down, and the record says so and says where to
 * make it again. And a play-off with a stroke on it holds the semi-final, whenever the stroke landed, so the refusal always
 * carries the way to the play-off's card.
 *
 * The four players are a, b, c and d: a beat b, c beat d, so the play-off is b v d.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, setBracketWinner, createThirdPlaceMatch } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");

const prisma = new PrismaClient();
/** A second connection: a player's phone, saving at the same moment. */
const racer = new PrismaClient();
const TAG = "ZZ-AUDIT-SEMI-BACK";
let orgId = "";

/** A card with these scores on its first holes, and nothing after them. */
const card = (...first: number[]): string => JSON.stringify([...first, ...new Array<null>(18 - first.length).fill(null)]);

/** Four players, both semi-finals in (a beat b, c beat d) and the play-off for third made: b v d. */
async function bPlaysD() {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${stamp}`, dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      status: "live", shareToken: `audit-semi-back-${stamp}`, bracketMode: "single",
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
    },
  });
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "gross", thirdPlace: true },
  });
  for (let i = 0; i < 4; i += 1) {
    await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} P${i + 1}`, email: `${TAG.toLowerCase()}-${i}-${stamp}@example.invalid`, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
  }
  session = { eventId: event.id, email: `${TAG.toLowerCase()}-staff@example.invalid`, viewRole: "admin", name: `${TAG} Secretary`, role: "admin" };
  const [semi1, semi2] = (await loadEventState(event.id))!.brackets.winners.rounds[0].matches;
  const [a, b, c, d] = [semi1.a, semi1.b, semi2.a, semi2.b].map((s) => ({ id: s.playerId!, name: s.name }));
  for (const [key, players, winnerId] of [[semi1.key, [a.id, b.id], a.id], [semi2.key, [c.id, d.id], c.id]] as const) {
    expect((await recordTieResult({ key, players: [...players], winnerId, how: "played" })).ok).toBe(true);
  }
  expect(await createThirdPlaceMatch(stage.id)).toEqual({ ok: true });
  const eventId = event.id;
  const playoffs = async () => prisma.match.findMany({ where: { eventId, round: 0 }, select: { id: true, playerAId: true, playerBId: true } });
  const winners = async () => prisma.bracketWinner.findMany({ where: { eventId }, orderBy: { key: "asc" }, select: { key: true, winnerId: true } });
  /** What the record holds of one kind of change, oldest first. */
  const record = async (action: string) =>
    (await prisma.auditLog.findMany({ where: { eventId, action }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
  const [made] = await playoffs();
  expect([made.playerAId, made.playerBId].sort(), "the play-off is between the two beaten players").toEqual([b.id, d.id].sort());
  return { eventId, stageId: stage.id, semi1, semi2, a, b, c, d, made, playoffs, winners, record };
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
    await racer.$disconnect();
  }
});

describe("the winner tapped again on the draw, with nothing on the play-off", () => {
  // Either semi-final feeds the play-off, so either one taken back takes it down.
  it.each(["the first semi-final", "the second semi-final"])("%s has no result, so the play-off made from its loser is taken down, and the record says so", async (which) => {
    const { semi1, semi2, a, c, playoffs, winners, record } = await bPlaysD();
    const [back, stays] = which === "the first semi-final" ? [{ key: semi1.key, by: a }, { key: semi2.key, by: c }] : [{ key: semi2.key, by: c }, { key: semi1.key, by: a }];
    expect(await setBracketWinner(back.key, back.by.id)).toEqual({ ok: true });
    expect(await winners(), "that semi-final has no result, and the other is as it was").toEqual([{ key: stays.key, winnerId: stays.by.id }]);
    expect(await playoffs(), "a play-off was left with a semi-final that has no loser").toEqual([]);
    expect((await record("third-place")).at(-1)).toBe("Took down the play-off for third: a semi-final has no result now. Make it again on Rounds once both are played");
    expect((await record("knockout.undo")).at(-1)).toMatch(/: taken back on the draw$/);
  });

  it("then won by the other player: the play-off is made again on Rounds, between the two who are beaten now", async () => {
    const { stageId, semi1, a, b, d, playoffs } = await bPlaysD();
    expect(await setBracketWinner(semi1.key, a.id)).toEqual({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    expect(await createThirdPlaceMatch(stageId)).toEqual({ ok: true });
    const now = await playoffs();
    expect(now).toHaveLength(1);
    expect([now[0].playerAId, now[0].playerBId].sort()).toEqual([a.id, d.id].sort());
  });
});

describe("Undo on Score entry, with b's 4 landing on the play-off during the press", () => {
  it("is refused with the way to the play-off's card, and how many results to take back: one", async () => {
    const { eventId, semi1, a, b, d, made, playoffs, winners } = await bPlaysD();
    const before = await winners();
    const slot = made.playerAId === b.id ? "A" : "B";
    // His card is open and blank, so the press finds nothing on the play-off when it starts.
    const { id: blank } = await prisma.matchScorecard.create({ data: { eventId, matchId: made.id, slot, strokes: card() } });

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let saving!: (pid: number) => void;
    const inFlight = new Promise<number>((r) => (saving = r));
    const save = racer.$transaction(
      async (t) => {
        const [{ pid }] = await t.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
        await t.matchScorecard.update({ where: { id: blank }, data: { strokes: card(4) } });
        saving(pid);
        await gate;
      },
      { timeout: 20_000 },
    );
    save.catch(() => saving(0));
    try {
      const pid = await inFlight;
      expect(pid).toBeGreaterThan(0);
      const press = undoTieResult({ key: semi1.key, players: [a.id, b.id] });
      // The press is SEEN to wait on the phone's save (3 s at most, then this fails), and only then does the save land.
      const end = Date.now() + 3000;
      let waiting = 0;
      while (waiting === 0 && Date.now() < end) {
        const [row] = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity x WHERE ${pid}::int = ANY(pg_blocking_pids(x.pid))`;
        waiting = row.n;
        if (waiting === 0) await new Promise((r) => setTimeout(r, 25));
      }
      release();
      await save;
      const answer = await press;
      expect(waiting, "the press did not wait for the stroke, so this never asked about one that landed during it").toBeGreaterThan(0);
      expect(answer).toMatchObject({ ok: false, heldBy: "third-place", undoes: 1 });
      expect(answer.error).toContain(`Play-off for third: ${b.name} v ${d.name}`);
    } finally {
      release();
      await save.catch(() => {});
    }
    expect(await winners(), "the semi-final is as it was").toEqual(before);
    expect(await playoffs(), "the play-off is as it was").toEqual([made]);
  }, 30_000);
});

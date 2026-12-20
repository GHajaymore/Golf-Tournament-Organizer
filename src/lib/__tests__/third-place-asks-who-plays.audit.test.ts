import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadEventState } from "../services/tournament";

/**
 * STROKES BELONG TO THE PLAYER WHO PLAYED THEM, NEVER TO WHOEVER TAKES HIS PLACE (QA's question 8, 20 Dec 2026).
 *
 * The play-off for third is made from the two beaten semi-finalists. With a score on it and no hole decided yet, a
 * semi-final could still be changed under it: the other player came in, and the card stayed with the place. His first hole
 * was then worked against strokes somebody else had played.
 *
 * The figures are QA's and are worked by hand: a, b, c and d are the four players; a beat b, c beat d, so the play-off is
 * b v d, on gross scores. b has a 4 on hole 1 and d has nothing.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, setBracketWinner, createThirdPlaceMatch, clearMatch, saveMatchScorecard } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-THIRD-WHO";
let orgId = "";

/** A card with these scores on its first holes, and nothing after them. */
const card = (...first: number[]): (number | null)[] => [...first, ...new Array<null>(18 - first.length).fill(null)];

/** Four players, both semi-finals in (a beat b, c beat d) and the play-off for third made: b v d. */
async function bPlaysD() {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${stamp}`, dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      status: "live", shareToken: `audit-third-who-${stamp}`, bracketMode: "single",
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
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
  /** The play-off as it is stored: who is in it, the holes decided, and each player's strokes by name. */
  const playoff = async () => {
    const m = await prisma.match.findFirst({ where: { eventId: event.id, round: 0 }, include: { matchScorecards: { orderBy: { slot: "asc" } } } });
    if (!m) return null;
    const who = (slot: string) => [a, b, c, d].find((p) => p.id === (slot === "A" ? m.playerAId : m.playerBId))!.name;
    return {
      id: m.id,
      players: [m.playerAId, m.playerBId],
      decided: (JSON.parse(m.holes) as unknown[]).filter((h) => h !== null),
      cards: m.matchScorecards.map((s) => [who(s.slot), (JSON.parse(s.strokes) as (number | null)[]).filter((n) => n !== null)]),
    };
  };
  const winners = async () => prisma.bracketWinner.findMany({ where: { eventId: event.id }, orderBy: { key: "asc" }, select: { key: true, winnerId: true } });
  return { eventId: event.id, stageId: stage.id, semi1, semi2, a, b, c, d, playoff, winners };
}

/** The same, with b's 4 on hole 1 saved on the play-off's card. d has nothing. */
async function bHasAFour() {
  const f = await bPlaysD();
  const made = (await f.playoff())!;
  expect(made.players, "the play-off is b v d").toEqual([f.b.id, f.d.id]);
  expect(await saveMatchScorecard(made.id, "A", card(4))).toEqual({ ok: true });
  return { ...f, matchId: made.id };
}

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("QA's question 8: the play-off b v d, with b's 4 on hole 1 and nothing for d", () => {
  it("1. the semi-final changed so that a, not b, is its loser: refused, naming the play-off, and b's 4 is still b's", async () => {
    const { semi1, b, d, playoff, winners } = await bHasAFour();
    const before = await winners();
    const r = await setBracketWinner(semi1.key, b.id);
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`Play-off for third: ${b.name} v ${d.name}`);
    expect(await winners(), "the semi-final is as it was").toEqual(before);
    expect(await playoff()).toMatchObject({ players: [b.id, d.id], cards: [[b.name, [4]]] });
  });

  it("2. the play-off cleared, and the semi-final changed again: a v d, with no cards", async () => {
    const { semi1, matchId, a, b, d, playoff } = await bHasAFour();
    await setBracketWinner(semi1.key, b.id);
    expect(await clearMatch(matchId)).toEqual({ ok: true });
    expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    expect(await playoff()).toMatchObject({ players: [a.id, d.id], cards: [], decided: [] });
  });

  it("3. then d's 5 on hole 1: no hole is won, because a has played none", async () => {
    const { semi1, matchId, a, b, d, playoff } = await bHasAFour();
    // The press that gave a the 4, where it is not refused; then the way the refusal names.
    if (!(await setBracketWinner(semi1.key, b.id)).ok) {
      expect(await clearMatch(matchId)).toEqual({ ok: true });
      expect(await setBracketWinner(semi1.key, b.id)).toEqual({ ok: true });
    }
    const now = (await playoff())!;
    expect(now.players).toEqual([a.id, d.id]);
    expect(await saveMatchScorecard(now.id, "B", card(5))).toEqual({ ok: true });
    expect(await playoff()).toMatchObject({ decided: [], cards: [[d.name, [5]]] });
  });

  it("the semi-final taken back instead (Undo, on Score entry): refused the same way, and the 4 is not thrown away with the play-off", async () => {
    const { semi1, a, b, d, playoff, winners } = await bHasAFour();
    const before = await winners();
    const r = await undoTieResult({ key: semi1.key, players: [a.id, b.id] });
    expect(r.ok).toBe(false);
    expect(r.error).toContain(`Play-off for third: ${b.name} v ${d.name}`);
    expect(await winners()).toEqual(before);
    expect(await playoff()).toMatchObject({ players: [b.id, d.id], cards: [[b.name, [4]]] });
  });
});

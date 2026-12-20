import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "../domain/types";
import { loadEventState } from "../services/tournament";

/**
 * THE PLAY-OFF'S 2&1, WITH ONE SCORE PUT OVER IT (QA's missing test 5, 20 Dec 2026).
 *
 * The secretary enters b's 2&1 in the play-off for third, and then one score is put on b's card. While the score is there the
 * play-off has scores in. When it is taken off, what the secretary entered is the result again: nobody took the 2&1 back. A
 * semi-final rests under the play-off all the way through, so it is refused at every step.
 *
 * THE SECOND ROW NEEDS THE CHANGE THAT PUTS AN ENTRY BACK. Without it the score is written over the 2&1 and the 2&1 is gone,
 * so on a head that does not hold that change the second row is red, for that reason. Never skip it or bend it: on the head
 * that holds both it has to be green.
 *
 * 2&1 by hand: two up with one to play, so seventeen holes are played, the winner has two more of them than the other, and
 * the eighteenth is not played.
 *
 * Needs a live DATABASE_URL:
 *   npx vitest run --config vitest.audit.config.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { recordTieResult, setBracketWinner, createThirdPlaceMatch, keepMyMatchResult, saveMatchScorecard } = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");

/**
 * Score entry's save of one side's card: the card, the card it read, and the matches its screen may have started from, which
 * is how a screen that shows the 2&1 says it knows it is there.
 */
const saveCard: (matchId: string, slot: "A" | "B", strokes: (number | null)[], readCard: (number | null)[], startedFrom: HoleResult[][]) => Promise<{ ok: boolean; error?: string }> = saveMatchScorecard;

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-ENTRY-UNDER";
let orgId = "";

const EMPTY: (number | null)[] = new Array<null>(18).fill(null);
const FOUR: (number | null)[] = [4, ...new Array<null>(17).fill(null)];

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});

afterAll(async () => {
  try {
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
  }
});

/** a beat b and c beat d; the play-off b v d is made, b's 2&1 is entered as Score entry enters it, and his 4 on the 1st is put over it. */
async function aFourOverTheEntry() {
  const stamp = `${Date.now()}-${Math.random()}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${stamp}`, dates: "", course: "Home", city: "", address: "", regDeadline: "", capacity: 0,
      status: "live", shareToken: `audit-entry-under-${stamp}`, bracketMode: "single",
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      customYards: JSON.stringify(new Array(18).fill(400)),
    },
  });
  const eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18, scoringBasis: "gross", thirdPlace: true },
  });
  for (let i = 0; i < 4; i += 1) {
    await prisma.player.create({
      data: { eventId, name: `${TAG} P${i + 1}`, email: `${TAG.toLowerCase()}-${i}-${stamp}@example.invalid`, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
  }
  session = { eventId, email: `${TAG.toLowerCase()}-staff@example.invalid`, viewRole: "admin", name: `${TAG} Secretary`, role: "admin" };
  const [semi1, semi2] = (await loadEventState(eventId))!.brackets.winners.rounds[0].matches;
  const [a, b, c, d] = [semi1.a, semi1.b, semi2.a, semi2.b].map((s) => ({ id: s.playerId!, name: s.name }));
  for (const [key, players, winnerId] of [[semi1.key, [a.id, b.id], a.id], [semi2.key, [c.id, d.id], c.id]] as const) {
    expect((await recordTieResult({ key, players: [...players], winnerId, how: "played" })).ok).toBe(true);
  }
  expect(await createThirdPlaceMatch(stage.id)).toEqual({ ok: true });
  const made = await prisma.match.findFirstOrThrow({ where: { eventId, round: 0 }, select: { id: true, playerAId: true, playerBId: true } });
  expect([made.playerAId, made.playerBId], "the play-off is b v d, b on its first side").toEqual([b.id, d.id]);

  const holes = async () => JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: made.id }, select: { holes: true } })).holes) as HoleResult[];
  expect(await keepMyMatchResult(made.id, "A", "2&1", null, [[]])).toMatchObject({ ok: true });
  const entered = await holes();
  const won = (side: "A" | "B") => entered.filter((h) => h === side).length;
  expect({ up: won("A") - won("B"), played: entered.filter((h) => h !== null).length, last: entered[17] }, "what was entered is 2&1").toEqual({ up: 2, played: 17, last: null });

  expect(await saveCard(made.id, "A", FOUR, EMPTY, [entered]), "his 4, from a screen that shows the 2&1").toMatchObject({ ok: true });
  const strokes = async () =>
    (await prisma.matchScorecard.findMany({ where: { matchId: made.id }, select: { slot: true, strokes: true } }))
      .map((s) => [s.slot, (JSON.parse(s.strokes) as (number | null)[]).filter((n) => n !== null)] as const)
      .filter(([, scores]) => scores.length > 0);
  /** Both semi-finals pressed at both doors: every answer, in one list. */
  const pressed = async () => [
    await setBracketWinner(semi1.key, b.id),
    await setBracketWinner(semi2.key, d.id),
    await undoTieResult({ key: semi1.key, players: [a.id, b.id] }),
    await undoTieResult({ key: semi2.key, players: [c.id, d.id] }),
  ];
  const winners = async () => prisma.bracketWinner.findMany({ where: { eventId }, orderBy: { key: "asc" }, select: { key: true, winnerId: true } });
  return { matchId: made.id, b, d, entered, holes, strokes, pressed, winners };
}

describe("the play-off b v d: 2&1 entered, then b's 4 on hole 1 put over it", () => {
  it("while the 4 is there, both semi-finals are refused at both doors, and the 4 is still b's", async () => {
    const { b, d, strokes, pressed, winners } = await aFourOverTheEntry();
    const before = await winners();
    const said = `Play-off for third: ${b.name} v ${d.name} has scores in, between this tie's loser and the other semi-final's. Clear them first with Change result on the play-off's card, then change this one.`;
    for (const answer of await pressed()) expect(answer).toMatchObject({ ok: false, error: said });
    expect(await winners()).toEqual(before);
    expect(await strokes()).toEqual([["A", [4]]]);
  });

  it("the 4 taken off: the 2&1 is the result again, and both semi-finals are still refused, as under a play-off that has been played", async () => {
    const { matchId, b, d, entered, holes, strokes, pressed, winners } = await aFourOverTheEntry();
    const before = await winners();
    expect(await saveCard(matchId, "A", EMPTY, FOUR, [await holes()])).toMatchObject({ ok: true });
    expect(await strokes(), "CONTROL: no score is left on either card").toEqual([]);
    expect(await holes(), "the 2&1 the secretary entered did not come back").toEqual(entered);
    const said = `Play-off for third: ${b.name} v ${d.name} has been played, between this tie's loser and the other semi-final's. Take its result back first with Change result on the play-off's card, then change this one.`;
    for (const answer of await pressed()) expect(answer).toMatchObject({ ok: false, error: said });
    expect(await winners()).toEqual(before);
  });
});

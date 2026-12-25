import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A QUALIFYING CARD CORRECTED AFTER ITS ROUND IS CLOSED (PE review of train 42, M1, 12 Dec 2026), on real rows.
 *
 * One medal, then a bracket, top four. Ann 70, Bob 72, Cal 74, Dee 77, Eve 78: closing the round publishes Ann v Dee and
 * Bob v Cal. Eve's card was added up wrong and is a 71, which makes her second and Dee fifth.
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: unknown) => f }));

import { disputeScorecard, removeSignup, saveScorecard, setBracketWinner, setRoundClosed } from "@/app/actions/tournament";
import { disqualifyPlayer } from "@/app/actions/disqualify";
import { levelForTheLastPlace } from "../services/bracket-view";
import { loadEventStateUncached } from "../services/tournament";

const prisma = new PrismaClient();
const TAG = "zz-draw-again";
const ROUND = { Ann: 70, Bob: 72, Cal: 74, Dee: 77, Eve: 78 };
type Who = keyof typeof ROUND;
/** A whole card adding up to `total` on a par of 72: fours, with the odd strokes on the last holes. */
const card = (total: number) => Array.from({ length: 18 }, (_, i) => 4 + (17 - i < Math.abs(total - 72) ? Math.sign(total - 72) : 0));
let organizationId = "";
let n = 0;

async function closedMedal() {
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++n}`, status: "live", shape: "series", dates: "", course: "", city: "", address: "", regDeadline: "",
      format: "stroke", qualifyMode: "overall", qualifyOverall: 4, bracketMode: "single", shareToken: `${TAG}-${process.pid}-${n}`,
    },
    select: { id: true },
  });
  const groupId = (await prisma.group.create({ data: { eventId, name: "A", position: 0 } })).id;
  const medal = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross" } })).id;
  await prisma.stage.create({ data: { eventId, position: 1, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  const id = {} as Record<Who, string>;
  for (const [i, w] of (Object.keys(ROUND) as Who[]).entries()) {
    id[w] = (await prisma.player.create({ data: { eventId, groupId, name: `${TAG} ${w}`, email: `${TAG}.${n}.${w}@example.invalid`.toLowerCase(), handicap: 0, seed: i + 1, status: "confirmed" } })).id;
    await prisma.scorecard.create({ data: { eventId, stageId: medal, playerId: id[w], strokes: JSON.stringify(card(ROUND[w])) } });
  }
  session = { eventId, email: `${TAG}.staff@example.invalid`, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  expect((await setRoundClosed(medal, true, true)).ok).toBe(true);
  return { eventId, medal, id };
}
const draw = async (eventId: string) => {
  const state = (await loadEventStateUncached(eventId))!;
  return {
    ties: state.brackets.winners.rounds[0].matches.map((m) => [m.a.name, m.b.name].map((x) => x.replace(`${TAG} `, "")).join(" v ")),
    level: levelForTheLastPlace(state).some((g) => g.length > 1),
    written: state.event.bracketDraw !== "",
  };
};
const PUBLISHED = ["Ann v Dee", "Bob v Cal"];

beforeAll(async () => {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} org`, kind: "club" } })).id;
});
afterAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.$disconnect();
});

describe("a qualifying card corrected after its round is closed", () => {
  it("CONTROL: the cards add up as said, and closing the round published the draw", async () => {
    for (const t of Object.values(ROUND)) expect(card(t).reduce((a, b) => a + b, 0)).toBe(t);
    const { eventId } = await closedMedal();
    expect(await draw(eventId)).toEqual({ ties: PUBLISHED, level: false, written: true });
  });

  it("with nothing played, the draw follows it: Eve is in and Dee is out", async () => {
    const { eventId, medal, id } = await closedMedal();
    expect((await saveScorecard(medal, id.Eve, card(71))).ok).toBe(true);
    // Ann 70, Eve 71, Bob 72, Cal 74: first against fourth, second against third.
    expect(await draw(eventId)).toEqual({ ties: ["Ann v Cal", "Eve v Bob"], level: false, written: true });
  });

  it("with a tie played, the draw stands", async () => {
    const { eventId, medal, id } = await closedMedal();
    expect((await setBracketWinner("winners-0-0", id.Ann, [id.Ann, id.Dee], "")).ok).toBe(true);
    expect((await saveScorecard(medal, id.Eve, card(71))).ok).toBe(true);
    expect((await draw(eventId)).ties).toEqual(PUBLISHED);
  });

  it("leaving two level for the last place, no draw is written and the note says so", async () => {
    const { eventId, medal, id } = await closedMedal();
    // The same card as Dee's, hole for hole, so no countback parts them.
    expect((await saveScorecard(medal, id.Eve, card(77))).ok).toBe(true);
    expect(await draw(eventId)).toMatchObject({ level: true, written: false });
  });

  /**
   * G1 (Golf Product Lead, 13 Dec 2026): the round re-opened and closed again, after Cal has withdrawn. Neither press is a
   * reason to draw. Cal's 74 still ranks him third, so with no card changed who qualified has not changed: his tie is Bob's
   * walkover and Eve is not in it. Her 71 puts Dee out, and that is a change.
   */
  it("re-opened and closed with no card changed, after a withdrawal: the draw is as published", async () => {
    const { eventId, medal, id } = await closedMedal();
    const published = (await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).bracketDraw;
    expect(JSON.parse(published)).toEqual([id.Ann, id.Bob, id.Cal, id.Dee]);
    expect((await removeSignup(id.Cal)).ok).toBe(true);
    expect((await setRoundClosed(medal, false)).ok).toBe(true);
    expect((await draw(eventId)).ties, "open: the draw they were told").toEqual(PUBLISHED);
    expect(await setRoundClosed(medal, true, true)).toEqual({ ok: true, said: `The draw stands. ${TAG} Cal withdrew, so ${TAG} Bob has a walkover.` });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: eventId } })).bracketDraw).toBe(published);
  });

  it("re-opened, and Eve's card corrected: drawn again from the players still in the field", async () => {
    const { eventId, medal, id } = await closedMedal();
    expect((await removeSignup(id.Cal)).ok).toBe(true);
    expect((await setRoundClosed(medal, false)).ok).toBe(true);
    expect((await saveScorecard(medal, id.Eve, card(71))).ok).toBe(true);
    expect(await setRoundClosed(medal, true, true)).toEqual({ ok: true, said: "The draw has changed. Look at the Bracket and tell the players." });
    // Ann 70, Eve 71, Bob 72, Dee 77, Cal being out of the field.
    expect(await draw(eventId)).toEqual({ ties: ["Ann v Dee", "Eve v Bob"], level: false, written: true });
  });

  /** G1 addendum: he has no score in the medal (Rule 1.3c), so Ann 70, Bob 72, Dee 77 and Eve 78 are the four. Never by his going alone. */
  it("Cal disqualified for his medal card: nobody moves until the round is closed again, and then Eve is in for him", async () => {
    const { eventId, medal, id } = await closedMedal();
    expect(await disqualifyPlayer(id.Cal, "zz signed for a wrong score")).toMatchObject({
      ok: true, inDraw: { playerId: id.Cal, said: expect.stringContaining(`close it again: ${TAG} Eve comes in and the draw is made again.`), round: { stageId: medal, open: false } },
    });
    expect((await draw(eventId)).ties).toEqual(PUBLISHED);
    expect((await setRoundClosed(medal, false)).ok).toBe(true);
    expect(await setRoundClosed(medal, true, true)).toEqual({
      ok: true, said: `The draw has changed: ${TAG} Eve is in for ${TAG} Cal. Look at the Bracket and tell the players.`,
    });
    // First against fourth, second against third.
    expect(await draw(eventId)).toEqual({ ties: ["Ann v Eve", "Bob v Dee"], level: false, written: true });
  });

  it("a card put in dispute gives nobody a new opponent", async () => {
    const { eventId, medal, id } = await closedMedal();
    expect((await disputeScorecard(medal, id.Dee)).ok).toBe(true);
    expect((await draw(eventId)).ties).toEqual(PUBLISHED);
  });
});

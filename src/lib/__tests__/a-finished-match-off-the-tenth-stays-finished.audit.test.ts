import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A MATCH OFF THE 10TH, HANDED IN WHOLE BY ROUND CODE, AND KEPT AS IT FINISHED (12 Dec 2026). Rule 3.2a(3).
 *
 * The tournament takes the whole card at the end, and the round has no day. Off the 10th, by hand:
 *   10 to 14 to side A, 15 to 18 and 1 to 5 halved: after the 5th A is five up with four to play. 5&4.
 *   After the 4th it is five up with five to play: dormie, not over, so it is not handed in yet.
 * Read from the 1st both cards are "5 up, 4 to play" and worse: never over, so the phone could not hand either in.
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-STAYSWON";

let session: Record<string, string> | null = null;
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { savePlayMatchHoles, savePlayMatchResult, confirmPlayMatch } = await import("@/app/actions/play");
const { saveTeeSheet, moveInTeeSheet } = await import("@/app/actions/tee-sheet");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { roundOutcomesFor } = await import("@/lib/services/tournament-result");
const { nassauBoard } = await import("@/lib/services/points-standings");
const { slotLocksFor } = await import("@/lib/services/tee-sheet-locks");
const { FINAL_RESULT_ELSEWHERE } = await import("@/lib/services/tapped-holes-write");

const card = (s: string): HoleResult[] => [...s].map((c) => (c === "." ? null : (c as HoleResult)));
const NONE = card(".".repeat(18));
const DORMIE = card("HHHH....." + "AAAAA" + "HHHH");
const WON = card("HHHHH...." + "AAAAA" + "HHHH");
/** 3&2 written out from the 1st, as a final result is stored. */
const THREE_AND_TWO = card("HHHHHHHHHHHHHAAA..");

const ids = { org: "", event: "", stage: "", four: "", match: "", fourMatch: "", group: "", a: "", b: "", c: "", d: "", e: "", f: "", sideA: "", sideB: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const sheet = (startA: number, startB = 1) => ({
  savedAt: "2026-12-10T18:00:00.000Z",
  startType: "shotgun",
  groups: [
    { name: "Group 1", startHole: startA, time: "9:00 AM", half: "" as const, playerIds: [ids.a, ids.b] },
    { name: "Group 2", startHole: startB, time: "9:00 AM", half: "" as const, playerIds: [ids.c, ids.d] },
  ],
  byHand: [],
});
const row = () => prisma.match.findUniqueOrThrow({ where: { id: ids.match } });
const holesNow = async () => JSON.parse((await row()).holes) as HoleResult[];
const startOfA = async () => JSON.parse((await prisma.stage.findUniqueOrThrow({ where: { id: ids.stage } })).teeSheet).groups.find((g: { playerIds: string[] }) => g.playerIds.includes(ids.a)).startHole;

beforeAll(async () => {
  await cleanup();
  ids.org = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  const event = await prisma.event.create({
    data: {
      organizationId: ids.org, name: `${TAG} matchplay`, status: "live", format: "match", dates: "", course: "Home", city: "", address: "", regDeadline: "",
      scoreEntryBy: "players", scoreEntryWindow: "after", playerAccess: "code",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  session = { eventId: event.id, email: `${TAG}-sec@example.invalid`, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: "", accountId: "" };
  ids.group = (await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } })).id;
  for (const [i, k] of (["a", "b", "c", "d", "e", "f"] as const).entries()) {
    ids[k] = (
      await prisma.player.create({ data: { eventId: event.id, groupId: ids.group, name: `${TAG} ${k}`, email: `${TAG}-${k}@example.invalid`.toLowerCase(), status: "confirmed", seed: i + 1, handicap: 0 } })
    ).id;
  }
  ids.stage = (
    await prisma.stage.create({
      data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18, scoreKeeping: "group", endCheck: "on" },
    })
  ).id;
  ids.match = (
    await prisma.match.create({ data: { eventId: event.id, stageId: ids.stage, groupId: ids.group, round: 1, playerAId: ids.a, playerBId: ids.b, holes: JSON.stringify(NONE) } })
  ).id;
  // A four-ball week: its match names two sides and no player.
  ids.four = (await prisma.stage.create({ data: { eventId: event.id, position: 1, type: "Round Robin", format: "Four-Ball", scoringBasis: "gross", holes: 18 } })).id;
  const side = async (name: string, who: string[]) =>
    (await prisma.team.create({ data: { eventId: event.id, stageId: ids.four, name, members: { create: who.map((playerId, position) => ({ playerId, position })) } } })).id;
  ids.sideA = await side(`${TAG} blues`, [ids.a, ids.b]);
  ids.sideB = await side(`${TAG} whites`, [ids.e, ids.f]);
  ids.fourMatch = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: ids.four, groupId: ids.group, round: 1, playerAId: "", playerBId: "", teamAId: ids.sideA, teamBId: ids.sideB, holes: JSON.stringify(NONE) },
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  play = { eventId: ids.event, stageId: ids.stage, playerId: ids.a, playerName: `${TAG} a`, roundLabel: "Round 1" };
  await prisma.stage.update({ where: { id: ids.stage }, data: { teeSheet: JSON.stringify(sheet(10)), scoreKeeping: "each" } });
  await prisma.match.updateMany({ where: { eventId: ids.event }, data: { holes: JSON.stringify(NONE), resultOnly: "", scoredAt: null, scoreStatus: "pending", enteredById: "", enteredBy: "", attestedBy: "[]" } });
  await prisma.matchScorecard.deleteMany({ where: { eventId: ids.event } });
  await prisma.teamScorecard.deleteMany({ where: { eventId: ids.event } });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a phone that hands in the whole match", () => {
  for (const [page, opts] of [["that says what it read", { readHoles: NONE }], ["from an older page", undefined]] as const) {
    it(`${page}: won on the 5th green is taken, and dormie after the 4th is not finished`, async () => {
      expect(await savePlayMatchHoles(ids.match, DORMIE, opts)).toEqual({ ok: false, error: "Enter the full round, then submit it.", writeNo: expect.any(Number) });
      expect(await holesNow()).toEqual(NONE);
      expect(await savePlayMatchHoles(ids.match, WON, opts)).toMatchObject({ ok: true, holes: WON });
      expect((await row()).scoredAt).not.toBeNull();
    });
  }

  it("CONTROL: the same card off the 1st has four holes to play, and is refused", async () => {
    await prisma.stage.update({ where: { id: ids.stage }, data: { teeSheet: JSON.stringify(sheet(1)) } });
    expect(await savePlayMatchHoles(ids.match, WON, { readHoles: NONE })).toEqual({ ok: false, error: "Enter the full round, then submit it.", writeNo: expect.any(Number) });
  });

  it("the other side may then confirm it, and the round's line and the Nassau board read it as over", async () => {
    await savePlayMatchHoles(ids.match, WON, { readHoles: NONE });
    play = { ...play!, playerId: ids.b, playerName: `${TAG} b` };
    await prisma.stage.update({ where: { id: ids.stage }, data: { scoreKeeping: "group" } });
    const said = await confirmPlayMatch(ids.match, await asShown(ids.match));
    expect(said.ok, said.ok ? "" : said.error).toBe(true);
    const state = (await loadEventStateUncached(ids.event))!;
    const line = (await roundOutcomesFor(state)).map((r) => r.outcome).find((r) => r.kind === "match");
    expect(line).toMatchObject({ winner: `${TAG} a`, margin: "5&4" });
    const overall = (await nassauBoard(ids.event, ids.stage))[0].outcome.segments.find((s) => s.key === "overall")!;
    expect(overall.result).toMatchObject({ complete: true, resultText: "5&4" });
  });
});

describe("a final result is not holes to add to", () => {
  it("a phone still holding its own taps is refused, told why, and nothing is mixed", async () => {
    await prisma.event.update({ where: { id: ids.event }, data: { scoreEntryWindow: "during" } });
    try {
      const mine = card("AH" + ".".repeat(16));
      expect(await savePlayMatchHoles(ids.match, mine, { readHoles: NONE })).toMatchObject({ ok: true });
      expect((await savePlayMatchResult(ids.match, "A", "3&2")).ok).toBe(true);
      expect(await holesNow()).toEqual(THREE_AND_TWO);
      expect(await savePlayMatchHoles(ids.match, card("AHA" + ".".repeat(15)), { readHoles: mine })).toEqual({ ok: false, error: FINAL_RESULT_ELSEWHERE, writeNo: expect.any(Number) });
      expect(await holesNow()).toEqual(THREE_AND_TWO);
      // A card opened on the result starts blank, and its first tap is the whole card.
      const first = card("B" + ".".repeat(17));
      expect(await savePlayMatchHoles(ids.match, first, { readHoles: THREE_AND_TWO })).toMatchObject({ ok: true, holes: first });
      expect(await holesNow()).toEqual(first);
    } finally {
      await prisma.event.update({ where: { id: ids.event }, data: { scoreEntryWindow: "after" } });
    }
  });
});

describe("the sheet a match is read from stays as it was once the match has a hole in", () => {
  it("a re-draw that moves its group is refused, and one that keeps it is saved", async () => {
    await savePlayMatchHoles(ids.match, WON, { readHoles: NONE });
    const moved = await saveTeeSheet(ids.stage, sheet(1), false, sheet(10).savedAt);
    expect(moved).toMatchObject({ ok: false, error: expect.stringContaining("Group 1 has a card in.") });
    expect(await startOfA()).toBe(10);
    expect(await saveTeeSheet(ids.stage, sheet(10, 5), false, sheet(10).savedAt)).toMatchObject({ ok: true });
    expect(await startOfA()).toBe(10);
  });

  it("and so is a move of the group", async () => {
    await savePlayMatchHoles(ids.match, WON, { readHoles: NONE });
    expect((await moveInTeeSheet(ids.stage, sheet(10).savedAt, [{ kind: "group", from: 0, to: 1 }])).ok).toBe(false);
    expect(await startOfA()).toBe(10);
  });

  it("CONTROL: before a hole is in, the sheet may be drawn again", async () => {
    expect(await saveTeeSheet(ids.stage, sheet(1), false, sheet(10).savedAt)).toMatchObject({ ok: true });
    expect(await startOfA()).toBe(1);
  });

  it("strokes kept on the match, a four-ball match between sides, and a side's own card count the same", async () => {
    const locked = async (stageId: string) => Object.keys(await slotLocksFor(ids.event, stageId, sheet(10)));
    expect(await locked(ids.stage)).toEqual([]);
    expect(await locked(ids.four)).toEqual([]);

    await prisma.matchScorecard.create({ data: { eventId: ids.event, matchId: ids.match, slot: "A", strokes: JSON.stringify([4]) } });
    expect(await locked(ids.stage)).toEqual(["0"]);

    await prisma.match.update({ where: { id: ids.fourMatch }, data: { holes: JSON.stringify(card("A" + ".".repeat(17))) } });
    expect(await locked(ids.four)).toEqual(["0"]);
    await prisma.match.update({ where: { id: ids.fourMatch }, data: { holes: JSON.stringify(NONE) } });
    expect(await locked(ids.four)).toEqual([]);

    await prisma.teamScorecard.create({ data: { eventId: ids.event, stageId: ids.four, teamId: ids.sideA, matchId: ids.fourMatch, strokes: JSON.stringify(new Array(18).fill(null)), pickedUp: JSON.stringify([true]) } });
    expect(await locked(ids.four)).toEqual(["0"]);
  });
});

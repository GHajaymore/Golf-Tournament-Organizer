import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A MATCH SENT OFF THE 10TH IS OVER WHERE ITS PLAYERS FINISHED IT, ON EVERY SCREEN (12 Dec 2026). Rule 3.2a(3).
 *
 * Two members, one round robin match, the round's sheet sending them off the 10th. By hand:
 *   10 to 14 to side A, 15 to 18 and 1 to 5 halved. After the 5th: fourteen holes played, A five up, four to play: 5&4.
 *   After the 4th it was five up with five to play: dormie, and not over.
 *   Side B then wins 6 to 9 walking in: nobody's holes. Still 5&4, five holes won and none lost.
 * With no sheet the same two cards are read from the 1st: "5 up, four to play", and 1 UP with four holes lost.
 */

const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-OFFTENTH";

let session: Record<string, string> | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveMatchHoles, importScores } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");
const { liveBoard } = await import("@/lib/services/live-board");
const { meetingsFor } = await import("@/lib/services/head-to-head");
const { matchCardFor } = await import("@/lib/services/match-card");
const { tournamentFactsFor } = await import("@/lib/services/tournament-facts");

const card = (s: string): HoleResult[] => [...s].map((c) => (c === "." ? null : (c as HoleResult)));
const DORMIE = card("HHHH....." + "AAAAA" + "HHHH");
const WON = card("HHHHH...." + "AAAAA" + "HHHH");
const WALKED_IN = card("HHHHHBBBB" + "AAAAA" + "HHHH");

const ids = { org: "", event: "", stage: "", match: "", a: "", b: "", memberA: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const sheetOff = (startHole: number | null) =>
  prisma.stage.update({
    where: { id: ids.stage },
    data: {
      teeSheet:
        startHole === null
          ? ""
          : JSON.stringify({ savedAt: "2026-12-10T18:00:00.000Z", startType: "shotgun", groups: [{ name: "Group 1", startHole, time: "9:00 AM", playerIds: [ids.a, ids.b] }] }),
    },
  });
const store = (holes: HoleResult[]) =>
  prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(holes), scoreStatus: "confirmed", scoredAt: new Date() } });
const scoredAt = async () => (await prisma.match.findUniqueOrThrow({ where: { id: ids.match } })).scoredAt;

/** What each screen says of the one match: the table's line for side A, the board's counts, the crowd's, the members' record. */
async function screens() {
  const state = (await loadEventStateUncached(ids.event))!;
  const a = state.overall.find((r) => r.player.id === ids.a)!.stats;
  const facts = (await tournamentFactsFor(ids.event, "2026-12-12"))!;
  const meetings = await meetingsFor(ids.org, ids.memberA);
  return {
    table: [a.played, a.wins, a.holesWon, a.holesLost],
    finished: state.boardProgress.certified,
    factsOver: facts.rounds[0].matchesOver,
    allIn: (await liveBoard(ids.event))!.allIn,
    record: meetings.map((m) => m.margin),
    note: state.standingsNotes.filter((n) => n.startsWith("Points corrected")),
  };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  ids.org = org.id;
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} matchplay`,
      status: "live",
      format: "match",
      createdAt: new Date("2026-12-01T09:00:00Z"),
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  ids.event = event.id;
  session = { eventId: event.id, email: `${TAG}-sec@example.invalid`, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: "", accountId: "" };
  const group = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} flight`, position: 0 } });
  ids.stage = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Match Play", scoringBasis: "gross", holes: 18 } })
  ).id;
  for (const [k, who, seed] of [["a", "Ainsley", 1], ["b", "Brody", 2]] as const) {
    const member = await prisma.member.create({ data: { organizationId: org.id, name: `${TAG} ${who}` } });
    if (k === "a") ids.memberA = member.id;
    ids[k] = (
      await prisma.player.create({
        data: { eventId: event.id, groupId: group.id, name: `${TAG} ${who}`, email: `${TAG}-${k}@example.invalid`.toLowerCase(), status: "confirmed", seed, handicap: 0, memberId: member.id },
      })
    ).id;
  }
  ids.match = (
    await prisma.match.create({
      data: { eventId: event.id, stageId: ids.stage, groupId: group.id, round: 1, playerAId: ids.a, playerBId: ids.b, holes: JSON.stringify(new Array(18).fill(null)) },
    })
  ).id;
}, 120_000);

beforeEach(async () => {
  await prisma.event.update({ where: { id: ids.event }, data: { status: "live", completedAt: null } });
  await prisma.match.update({ where: { id: ids.match }, data: { holes: JSON.stringify(new Array(18).fill(null)), scoredAt: null, scoreStatus: "pending" } });
  await sheetOff(10);
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const NOTE = ["Points corrected: a match is over when the lead is more than the holes its group had left to play."];

describe("the table, the counts, the crowd's board and the members' record", () => {
  it("have it won 5&4 on the 5th green", async () => {
    await store(WON);
    expect(await screens()).toEqual({ table: [1, 1, 5, 0], finished: 1, factsOver: 1, allIn: true, record: ["5&4"], note: NOTE });
  });

  it("still have it 5&4, with no hole lost, once the last four are walked in", async () => {
    await store(WALKED_IN);
    expect(await screens()).toEqual({ table: [1, 1, 5, 0], finished: 1, factsOver: 1, allIn: true, record: ["5&4"], note: NOTE });
  });

  it("have it in play at five up with five to play", async () => {
    await store(DORMIE);
    expect(await screens()).toMatchObject({ finished: 0, factsOver: 0, allIn: false, record: [], note: [] });
  });

  it("CONTROL: with no sheet it is read from the 1st, and nothing is said", async () => {
    await sheetOff(null);
    await store(WON);
    expect(await screens()).toMatchObject({ finished: 0, factsOver: 0, allIn: false, record: [], note: [] });
    await store(WALKED_IN);
    expect(await screens()).toMatchObject({ table: [1, 1, 5, 4], record: ["1 UP"], note: [] });
  });

  it("a tournament completed before the rule keeps the table it published, and one completed on the day does not", async () => {
    await store(WALKED_IN);
    const done = (day: string) => prisma.event.update({ where: { id: ids.event }, data: { status: "completed", completedAt: new Date(day) } });
    await done("2026-12-11T23:59:59Z");
    expect(await screens()).toMatchObject({ table: [1, 1, 5, 4], record: ["1 UP"], note: [] });
    await done("2026-12-12T00:00:00Z");
    expect(await screens()).toMatchObject({ table: [1, 1, 5, 0], record: ["5&4"], note: NOTE });
  });
});

describe("a save and a file", () => {
  it("stamp the match as scored on the 5th green, and not on the 4th", async () => {
    await saveMatchHoles(ids.match, DORMIE);
    expect(await scoredAt()).toBeNull();
    await saveMatchHoles(ids.match, WON);
    expect(await scoredAt()).not.toBeNull();
  });

  it("CONTROL: off the 1st the same card is not finished", async () => {
    await sheetOff(null);
    await saveMatchHoles(ids.match, WON);
    expect(await scoredAt()).toBeNull();
  });

  it("read off a file, the same", async () => {
    await importScores(ids.stage, "hole-results", [{ aId: ids.a, bId: ids.b, holes: DORMIE }]);
    expect(await scoredAt()).toBeNull();
    await importScores(ids.stage, "hole-results", [{ aId: ids.a, bId: ids.b, holes: WON }]);
    expect(await scoredAt()).not.toBeNull();
  });
});

describe("the card they keep", () => {
  it("is told the hole they went off", async () => {
    const at = async () => (await matchCardFor({ match: await prisma.match.findUniqueOrThrow({ where: { id: ids.match } }) })).match.startHole;
    expect(await at()).toBe(10);
    await sheetOff(null);
    expect(await at()).toBe(1);
  });
});

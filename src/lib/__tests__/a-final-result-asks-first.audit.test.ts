import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A FINAL RESULT NEVER REPLACES ANOTHER PHONE'S HOLES UNASKED (H9 F6, 13 Dec 2026), against real rows, at the three doors:
 * the round code, the player app, and the desk.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */
const prisma = new PrismaClient();
const TAG = "ZZ-AUDIT-RESULTASKS";
const n = null;
const BLANK: HoleResult[] = new Array(18).fill(n);
const FOUR: HoleResult[] = ["A", "B", "A", "H", ...new Array(14).fill(n)];

let signedIn: { eventId: string; email: string; viewRole: string; name: string; role: string } | null = null;
let code: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => signedIn }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => code, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { applyMatchResult, importScores, keepMyMatchHoles, keepMyMatchResult, saveMatchHoles, saveMatchScorecard } = await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult } = await import("@/app/actions/play");
const { marginToHoles } = await import("@/lib/domain/match");
const { SIGNED_OFF_MATCH_REFUSAL } = await import("@/lib/domain/pending-card");
const { NO_NINES, resultOnlyColumn } = await import("@/lib/domain/result-only");

let eventId = "";
let stageId = "";
let groupId = "";
let matchId = "";
const ids: string[] = [];
const email = (who: string) => `${TAG}.${who}@example.invalid`.toLowerCase();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: `${TAG} singles`, status: "live", scoreEntryBy: "players", scoreEntryWindow: "during", playerAccess: "code",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${process.pid}`,
    },
  });
  eventId = event.id;
  stageId = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 } })).id;
  groupId = (await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } })).id;
  for (const [i, who] of ["ann", "ben"].entries()) {
    ids.push((await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: email(who), seed: i + 1, status: "confirmed" } })).id);
  }
});
beforeEach(async () => {
  await prisma.match.deleteMany({ where: { eventId } });
  matchId = (await prisma.match.create({ data: { eventId, stageId, groupId, round: 1, playerAId: ids[0], playerBId: ids[1], holes: JSON.stringify(FOUR), attestedBy: JSON.stringify([ids[1]]) } })).id;
  signedIn = { eventId, email: email("ann"), viewRole: "player", name: "Ann", role: "player" };
  code = { eventId, stageId, playerId: ids[0], playerName: "Ann", roundLabel: "Round 1" };
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});
const row = async () => {
  const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
  return { holes: JSON.parse(m.holes) as HoleResult[], attestedBy: JSON.parse(m.attestedBy) as string[], scoreStatus: m.scoreStatus };
};
const staff = () => (signedIn = { eventId, email: `${TAG}.desk@example.invalid`.toLowerCase(), viewRole: "admin", name: "Desk", role: "admin" });

/** `drew`: whose concession the page drew. Left out by a page from before 24 Dec 2026. */
const DOORS = {
  "the round code": (read: HoleResult[], drew?: string) => savePlayMatchResult(matchId, "A", "3&2", { startedFrom: [read], concession: drew }),
  "the round code, a page from before 19 Dec 2026": (read: HoleResult[], _drew?: string) => savePlayMatchResult(matchId, "A", "3&2", { readHoles: read }),
  "the player app": (read: HoleResult[], drew?: string) => keepMyMatchResult(matchId, "A", "3&2", null, [read], undefined, undefined, drew),
  "the desk": (read: HoleResult[], drew?: string) => (staff(), applyMatchResult(matchId, "A", "3&2", null, [read], undefined, drew)),
};

describe.each(Object.entries(DOORS))("%s", (_door, save) => {
  it("is refused over four holes it had not seen, is told what they are, and writes once it has", async () => {
    const res = await save(BLANK);
    expect(res).toMatchObject({ ok: false, changed: { holes: FOUR, result: false } });
    expect((await row()).holes).toEqual(FOUR);
    expect((await save(FOUR)).ok).toBe(true);
    expect((await row()).holes).toEqual(marginToHoles("A", "3&2", 18));
  });
  it("sent again when its answer was lost, it is already there, and a signature given since stands", async () => {
    expect((await save(FOUR)).ok).toBe(true);
    await prisma.match.update({ where: { id: matchId }, data: { attestedBy: JSON.stringify([ids[1]]) } });
    expect((await save(FOUR)).ok).toBe(true);
    expect((await row()).attestedBy).toEqual([ids[1]]);
  });
});

/**
 * THE RESULT GOES BACK OVER THIS PHONE'S OWN HOLE (19 Dec 2026). Ann taps the 1st over a 3&2 and takes it off. The hole had
 * landed, so the club holds it and not the result, and her phone sends the result again naming both. The round code passed on
 * only the first, so she was asked about her own tap and the 3&2 was gone. By hand: she knew both, so the 3&2 is written.
 */
const LISTS: Array<[string, (from: unknown) => Promise<{ ok: boolean }>]> = [
  ["the round code", (from) => savePlayMatchResult(matchId, "A", "3&2", { startedFrom: from as never })],
  ["the player app", (from) => keepMyMatchResult(matchId, "A", "3&2", null, from as never)],
  ["the desk", (from) => (staff(), applyMatchResult(matchId, "A", "3&2", null, from as never))],
];
describe.each(LISTS)("%s: every card this phone may have left at the club", (_door, save) => {
  const RESULT = marginToHoles("A", "3&2", 18);
  const ONE: HoleResult[] = ["B", ...new Array(17).fill(n)];
  beforeEach(async () => {
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(ONE), resultOnly: resultOnlyColumn(RESULT, NO_NINES) } });
  });
  it("the result and the hole sent over it are both named, so the result goes back", async () => {
    expect(await save([RESULT]), "CONTROL: the result alone is not what the club holds").toMatchObject({ ok: false, changed: { holes: ONE, result: false } });
    expect((await row()).holes).toEqual(ONE);
    expect((await save([RESULT, ONE])).ok).toBe(true);
    expect((await row()).holes).toEqual(RESULT);
  });
  it("anything that is not one to twenty cards has read nothing: the person is asked, and nothing is written", async () => {
    for (const from of [ONE, [], null, "B", [ONE, "B"], [ONE, [1]], new Array(21).fill(ONE)]) {
      expect(await save(from), JSON.stringify(from)?.slice(0, 60)).toMatchObject({ ok: false, changed: { holes: ONE } });
    }
    expect((await row()).holes).toEqual(ONE);
  });
});

/**
 * A CONDITION OF THE RESULTS TRAIN (QA's gate on #1777, 13 Dec 2026): the same result over a concession, at all three doors.
 * Without `undoesConcession` the desk answers "already there" and the match goes on standing as conceded under "Saved". Since
 * 24 Dec 2026 (Golf Product Lead) only the desk takes one off: a player's own result, already in, is there and changes nothing.
 */
describe.each(Object.entries(DOORS))("%s: the same result over a concession", (door, save) => {
  const saved = marginToHoles("A", "3&2", 18);
  const conceded = async () => (await prisma.match.findUniqueOrThrow({ where: { id: matchId } })).forfeitedBy;
  it(`${door === "the desk" ? "takes the concession off" : "it is already there, and the concession stands"}; at the next press it is already there, and a signature stands`, async () => {
    expect((await save(FOUR)).ok).toBe(true);
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: ids[1] } });
    expect(await save(saved, ids[1])).toMatchObject({ ok: true });
    expect([await conceded(), (await row()).holes]).toEqual([door === "the desk" ? "" : ids[1], saved]);
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: "", attestedBy: JSON.stringify([ids[1]]) } });
    expect((await save(saved)).ok).toBe(true);
    expect((await row()).attestedBy).toEqual([ids[1]]);
  });
  it("in a cup the concession is the organizer's, and stands", async () => {
    expect((await save(FOUR)).ok).toBe(true);
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: ids[1], attestedBy: JSON.stringify([ids[1]]) } });
    await prisma.stage.update({ where: { id: stageId }, data: { type: "Team Session", lineupPublished: true } });
    try {
      expect((await save(saved)).ok).toBe(true);
      expect([await conceded(), (await row()).attestedBy]).toEqual([ids[1], [ids[1]]]);
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { type: "Round Robin", lineupPublished: false } });
    }
  });
});

/**
 * A HOLE OR A STROKE IS NOT A RESULT (C1 of the train's review, 14 Dec 2026): a concession is final (Rule 3.2b(1)), so it
 * stands, with its day, until the card itself is won. On the rows, at every door that saves one; the same on paper and in
 * memory in `a-concession-stands-until-the-card-is-won.test.ts`.
 */
describe("a score sent over a concession", () => {
  const SETTLED = new Date("2026-06-06T15:00:00Z");
  const LATE: HoleResult[] = [...FOUR.slice(0, 4), "B", ...new Array(13).fill(n)];
  const LEVEL: HoleResult[] = ["A", "B", ...new Array(16).fill("H")];
  const WON: HoleResult[] = ["A", "B", "A", ...new Array(15).fill("H")];
  const FOURS = new Array<number>(18).fill(4);
  /** Ben's card beside Ann's fours that gives those holes. */
  const ben = (h: HoleResult[]) => h.map((r) => (r === null ? null : r === "A" ? 5 : r === "B" ? 3 : 4));
  type Send = [string, (h: HoleResult[]) => Promise<{ ok: boolean; error?: string }>];
  /** The committee's two doors, from a screen that drew the concession. */
  const COMMITTEE: Send[] = [
    ["the desk's holes", (h) => (staff(), saveMatchHoles(matchId, h, [FOUR], undefined, undefined, ids[1]))],
    ["a stroke card", (h) => (staff(), saveMatchScorecard(matchId, "B", ben(h), undefined, undefined, undefined, undefined, ids[1]))],
  ];
  const PAGES: Send[] = [
    ["the desk's holes, the page not showing it", (h) => (staff(), saveMatchHoles(matchId, h, [FOUR]))],
    ["a stroke card, the page not showing it", (h) => (staff(), saveMatchScorecard(matchId, "B", ben(h)))],
    ["the player app, an older page", (h) => keepMyMatchHoles(matchId, h)],
    ["a round code, an older page", (h) => savePlayMatchHoles(matchId, h)],
  ];
  const SENDS: Send[] = [
    ...COMMITTEE,
    ...PAGES,
    ["a file of holes", (h) => (staff(), importScores(stageId, "hole-results", [{ aId: ids[0], bId: ids[1], holes: h }]))],
  ];
  const now = async () => {
    const m = await prisma.match.findUniqueOrThrow({ where: { id: matchId } });
    return { holes: JSON.parse(m.holes) as HoleResult[], forfeitedBy: m.forfeitedBy, scoredAt: m.scoredAt };
  };
  beforeEach(async () => {
    await prisma.match.update({ where: { id: matchId }, data: { forfeitedBy: ids[1], scoredAt: SETTLED } });
    await prisma.matchScorecard.create({ data: { eventId, matchId, slot: "A", strokes: JSON.stringify(FOURS) } });
  });
  it.each(SENDS)("%s: one hole more, or a card level after eighteen, leaves it standing with its day", async (_door, send) => {
    expect(await send(LATE)).toMatchObject({ ok: true });
    expect(await now()).toEqual({ holes: LATE, forfeitedBy: ids[1], scoredAt: SETTLED });
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(FOUR) } });
    await prisma.matchScorecard.deleteMany({ where: { matchId, slot: "B" } });
    expect(await send(LEVEL)).toMatchObject({ ok: true });
    expect(await now()).toEqual({ holes: LEVEL, forfeitedBy: ids[1], scoredAt: SETTLED });
  });
  it.each(COMMITTEE)("%s: a card that is won decides, and the concession comes off", async (_door, send) => {
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(await now()).toMatchObject({ holes: WON, forfeitedBy: "" });
  });
  it.each(PAGES)("%s: a card that is won is kept, and the concession still decides (Golf's ruling, 24 Dec 2026)", async (_door, send) => {
    expect(await send(WON)).toMatchObject({ ok: true });
    expect(await now()).toEqual({ holes: WON, forfeitedBy: ids[1], scoredAt: SETTLED });
  });
  it("CONTROL: in a cup it is the organizer's, and a won card leaves it", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { type: "Team Session", lineupPublished: true } });
    try {
      staff();
      expect(await saveMatchHoles(matchId, WON, [FOUR], undefined, undefined, ids[1])).toMatchObject({ ok: true });
      expect(await now()).toMatchObject({ holes: WON, forfeitedBy: ids[1] });
    } finally {
      await prisma.stage.update({ where: { id: stageId }, data: { type: "Round Robin", lineupPublished: false } });
    }
  });
});

it("a result signed off since is refused as before, in the sign-off's words", async () => {
  await prisma.match.update({ where: { id: matchId }, data: { scoreStatus: "confirmed" } });
  expect(await keepMyMatchResult(matchId, "A", "3&2", null, [FOUR])).toEqual({ ok: false, error: SIGNED_OFF_MATCH_REFUSAL });
  expect((await row()).holes).toEqual(FOUR);
});

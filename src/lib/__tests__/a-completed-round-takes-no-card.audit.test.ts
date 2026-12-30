import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A COMPLETED TOURNAMENT TAKES NO NEW CARD, CLEARS NO ROUND-FINISHED TICK, REISSUES NO ROUND CODE (WA-7, WA-37).
 *
 * The walk found a completed medal's score entry offering every live control. Completing closes every round and
 * freezes the result (Rule 20.2e), but three presses asked no completion lock: a card for a player who had returned
 * none (the write refuses only an APPROVED card), the round-finished tick (`setRoundClosed(stage, false)` took the
 * close back, so the result was no longer final), and `regenerateRoundCode`. Each now asks the `rounds` scope
 * COMPLETION-ONLY, and Reopen is the way out.
 *
 * Driven through the real actions against real rows. The CONTROL runs first on the launched, live event: all three
 * go through and write, so the lock is not a press that refuses everything. Then completed: each is refused in the
 * machine's words and nothing is written. Then reopened: they go through again.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-completed-round-takes-no-card.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-completed-card";
const PARS = new Array(18).fill(4);

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecard, setRoundClosed, saveMatchHoles, applyMatchResult, forfeitMatch, clearMatch, saveMatchScorecard, saveTeamScorecard, importScores, importTeamScores } =
  await import("@/app/actions/tournament");
const { savePlayMatchHoles, savePlayMatchResult, savePlayMatchCard } = await import("@/app/actions/play");
const { regenerateRoundCode } = await import("@/app/actions/settings");

let eventId = "";
let stageId = "";
let played = "";
let newcomer = "";
let unapproved = "";
let teamStage = "";
let matchStage = "";
let matchId = "";
let teamId = "";
let dee = "";
let eli = "";
const staffEmail = `${TAG}.staff@example.invalid`;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
const setStatus = (status: "live" | "completed") =>
  prisma.event.update({ where: { id: eventId }, data: { status, completedAt: status === "completed" ? new Date() : null } });

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      scoreEntryBy: "players",
      launchedAt: new Date(),
      shape: "single",
      dates: "", course: "Home", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  eventId = event.id;
  const stage = await prisma.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, accessCode: `ZZC${process.pid}` },
  });
  stageId = stage.id;
  played = (await prisma.player.create({ data: { eventId, name: `${TAG} Ann`, email: `${TAG}.ann@example.invalid`, seed: 1, status: "confirmed" } })).id;
  newcomer = (await prisma.player.create({ data: { eventId, name: `${TAG} Bea`, email: `${TAG}.bea@example.invalid`, seed: 2, status: "confirmed" } })).id;
  unapproved = (await prisma.player.create({ data: { eventId, name: `${TAG} Cy`, email: `${TAG}.cy@example.invalid`, seed: 3, status: "confirmed" } })).id;
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: played, strokes: JSON.stringify(PARS), status: "approved" } });
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: unapproved, strokes: JSON.stringify(PARS), status: "entered" } });
  teamStage = (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Four-Ball", holes: 18, scoringBasis: "net" } })).id;
  teamId = (
    await prisma.team.create({ data: { eventId, stageId: teamStage, name: `${TAG} side`, members: { create: [{ playerId: played }, { playerId: newcomer }] } } })
  ).id;
  matchStage = (await prisma.stage.create({ data: { eventId, position: 2, type: "Team Session", format: "Match Play", holes: 18, lineupPublished: true } })).id;
  dee = (await prisma.player.create({ data: { eventId, name: `${TAG} Dee`, email: `${TAG}.dee@example.invalid`, seed: 4, status: "confirmed" } })).id;
  eli = (await prisma.player.create({ data: { eventId, name: `${TAG} Eli`, email: `${TAG}.eli@example.invalid`, seed: 5, status: "confirmed" } })).id;
  const group = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } });
  matchId = (await prisma.match.create({ data: { eventId, stageId: matchStage, groupId: group.id, round: 1, playerAId: dee, playerBId: eli } })).id;
  await prisma.account.create({ data: { eventId, name: "zz staff", email: staffEmail, role: "admin" } });
  session = { eventId, email: staffEmail, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const cardCount = () => prisma.scorecard.count({ where: { stageId, playerId: newcomer } });
const closedAt = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).closedAt;
const codeNow = async () => (await prisma.stage.findUniqueOrThrow({ where: { id: stageId } })).accessCode;

describe("CONTROL: on the launched, live event all three presses go through and write", () => {
  it("a new card, the round-finished tick on and off, a new round code", async () => {
    expect((await saveScorecard(stageId, newcomer, PARS)).ok).toBe(true);
    expect(await cardCount()).toBe(1);
    await prisma.scorecard.deleteMany({ where: { stageId, playerId: newcomer } });

    // An edit to a card that is not yet approved is accepted live.
    const edited = PARS.map((p, i) => (i === 0 ? p + 1 : p));
    expect((await saveScorecard(stageId, unapproved, edited)).ok).toBe(true);
    expect(JSON.parse((await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: unapproved } })).strokes)[0]).toBe(5);

    expect(await setRoundClosed(stageId, true, true)).toMatchObject({ ok: true });
    expect(await closedAt()).not.toBeNull();
    expect(await setRoundClosed(stageId, false)).toMatchObject({ ok: true });
    expect(await closedAt()).toBeNull();

    const before = await codeNow();
    expect(await regenerateRoundCode(stageId)).toEqual({ ok: true });
    expect(await codeNow()).not.toBe(before);
  });
});

describe("completed: each press is refused in the machine's words and nothing is written", () => {
  it("saveScorecard for a player with no card", async () => {
    await setStatus("completed");
    try {
      await expect(saveScorecard(stageId, newcomer, PARS)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      expect(await cardCount()).toBe(0);
    } finally {
      await setStatus("live");
    }
  });

  it("an edit to a card not yet approved, and an edit to an approved one (Golf Pro: every staff write is refused)", async () => {
    const edited = PARS.map((p, i) => (i === 0 ? p + 1 : p));
    const strokesOf = async (id: string) => (await prisma.scorecard.findFirstOrThrow({ where: { stageId, playerId: id } })).strokes;
    const unapprovedBefore = await strokesOf(unapproved);
    const approvedBefore = await strokesOf(played);
    await setStatus("completed");
    try {
      await expect(saveScorecard(stageId, unapproved, edited)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      await expect(saveScorecard(stageId, played, edited)).rejects.toThrow(
        "Locked because the tournament is completed. Reopen it on the dashboard to correct a card.",
      );
      expect(await strokesOf(unapproved)).toBe(unapprovedBefore);
      expect(await strokesOf(played)).toBe(approvedBefore);
    } finally {
      await setStatus("live");
    }
  });

  it("setRoundClosed(stage, false) leaves the round closed", async () => {
    await prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
    await setStatus("completed");
    try {
      const res = (await setRoundClosed(stageId, false)) as { ok: boolean; error?: string };
      expect(res.ok).toBe(false);
      expect(res.error).toBe("Locked because the tournament is completed. Reopen it on the dashboard to change a round's finished mark.");
      expect(await closedAt()).not.toBeNull();
    } finally {
      await setStatus("live");
      await prisma.stage.update({ where: { id: stageId }, data: { closedAt: null } });
    }
  });

  it("regenerateRoundCode leaves the code as it was", async () => {
    const before = await codeNow();
    await setStatus("completed");
    try {
      const res = (await regenerateRoundCode(stageId)) as { ok: boolean; error?: string };
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/Locked because the tournament is completed/);
      expect(await codeNow()).toBe(before);
    } finally {
      await setStatus("live");
    }
  });
});

/**
 * THE SIX OTHER WRITERS (QA gate on #1485, Golf Pro Q3): a completed competition refuses EVERY score write, not only the
 * console's stroke card. Each press asks the one shared check (`refuseScoreWriteIfCompleted`); each case is driven live
 * first (the control: it writes), then completed (refused in words, nothing written).
 */
describe("the six other score writers", () => {
  const COMPLETED = /Locked because the tournament is completed\. Reopen it on the dashboard to /;
  const holesOf = () => prisma.match.findUniqueOrThrow({ where: { id: matchId } }).then((m) => m.holes);
  const resetMatch = () => prisma.match.update({ where: { id: matchId }, data: { holes: "[]", scoreStatus: "pending" } });
  const message = async (press: () => Promise<unknown>): Promise<string> => {
    try {
      const res = (await press()) as { ok?: boolean; error?: string } | undefined;
      return res && res.ok === false ? (res.error ?? "not ok") : "";
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  const live = async (press: () => Promise<unknown>, written: () => Promise<unknown>, undo: () => Promise<unknown>) => {
    expect(await message(press), "CONTROL: the live event takes it").toBe("");
    expect(await written(), "CONTROL: and writes").toBeTruthy();
    await undo();
  };
  const refused = async (press: () => Promise<unknown>, unchanged: () => Promise<unknown>) => {
    const before = await unchanged();
    await setStatus("completed");
    try {
      expect(await message(press)).toMatch(COMPLETED);
      expect(await unchanged(), "nothing was written").toEqual(before);
    } finally {
      await setStatus("live");
    }
  };
  const teamCards = () => prisma.teamScorecard.count({ where: { eventId } });
  const strokes = PARS.map((par, h) => (h % 3 === 0 ? par + 1 : par));
  const clearTeam = () => prisma.teamScorecard.deleteMany({ where: { eventId } });

  it("saveMatchHoles", async () => {
    const taps = PARS.map((_, h) => (h === 0 ? "A" : null)) as never;
    await live(() => saveMatchHoles(matchId, taps), async () => (await holesOf()) !== "[]", resetMatch);
    await refused(() => saveMatchHoles(matchId, taps), holesOf);
  });
  it("applyMatchResult", async () => {
    await live(() => applyMatchResult(matchId, "A", "2&1"), async () => (await holesOf()) !== "[]", resetMatch);
    await refused(() => applyMatchResult(matchId, "A", "2&1"), holesOf);
  });
  it("saveMatchScorecard", async () => {
    const cards = () => prisma.matchScorecard.count({ where: { matchId } });
    const clear = async () => {
      await prisma.matchScorecard.deleteMany({ where: { matchId } });
      await resetMatch();
    };
    await live(() => saveMatchScorecard(matchId, "A", strokes), cards, clear);
    await refused(() => saveMatchScorecard(matchId, "A", strokes), cards);
  });
  it("saveTeamScorecard", async () => {
    await live(() => saveTeamScorecard(teamId, newcomer, "", strokes), teamCards, clearTeam);
    await refused(() => saveTeamScorecard(teamId, newcomer, "", strokes), teamCards);
  });
  it("importScores", async () => {
    const rows = [{ playerId: newcomer, strokes: PARS }];
    await live(() => importScores(stageId, "strokes", rows), cardCount, () => prisma.scorecard.deleteMany({ where: { stageId, playerId: newcomer } }));
    await refused(() => importScores(stageId, "strokes", rows), cardCount);
  });
  it("importTeamScores", async () => {
    const rows = [{ playerId: newcomer, teamId, strokes: PARS }];
    await live(() => importTeamScores(teamStage, rows), teamCards, clearTeam);
    await refused(() => importTeamScores(teamStage, rows), teamCards);
  });
  it("forfeitMatch", async () => {
    const forfeited = () => prisma.match.findUniqueOrThrow({ where: { id: matchId } }).then((m) => m.forfeitedBy);
    await live(() => forfeitMatch(matchId, dee), forfeited, () => forfeitMatch(matchId, ""));
    await refused(() => forfeitMatch(matchId, dee), forfeited);
  });
  it("clearMatch", async () => {
    const onScreen = PARS.map((_, h) => (h === 0 ? ("A" as const) : null));
    const tapped = JSON.stringify(onScreen);
    const setTapped = () => prisma.match.update({ where: { id: matchId }, data: { holes: tapped } });
    await setTapped();
    await live(() => clearMatch(matchId, undefined, [onScreen]), async () => (await holesOf()) !== tapped, setTapped);
    await refused(() => clearMatch(matchId, undefined, [onScreen]), holesOf);
    await resetMatch();
  });
  describe("the player's own round-code surface", () => {
    const asDee = () => {
      play = { eventId, stageId: matchStage, playerId: dee, playerName: `${TAG} Dee`, roundLabel: "Round 1" };
    };
    it("savePlayMatchHoles", async () => {
      asDee();
      const taps = PARS.map((_, h) => (h === 0 ? "A" : null)) as never;
      await live(() => savePlayMatchHoles(matchId, taps), async () => (await holesOf()) !== "[]", resetMatch);
      await refused(() => savePlayMatchHoles(matchId, taps), holesOf);
    });
    it("savePlayMatchResult", async () => {
      asDee();
      await live(() => savePlayMatchResult(matchId, "A", "2&1"), async () => (await holesOf()) !== "[]", resetMatch);
      await refused(() => savePlayMatchResult(matchId, "A", "2&1"), holesOf);
    });
    it("savePlayMatchCard", async () => {
      asDee();
      const cards = () => prisma.matchScorecard.count({ where: { matchId } });
      const clear = async () => {
        await prisma.matchScorecard.deleteMany({ where: { matchId } });
        await resetMatch();
      };
      await live(() => savePlayMatchCard(matchId, strokes), cards, clear);
      await refused(() => savePlayMatchCard(matchId, strokes), cards);
    });
  });
  it("Reopen restores writing", async () => {
    await setStatus("completed");
    expect(await message(() => saveTeamScorecard(teamId, newcomer, "", strokes))).toMatch(COMPLETED);
    await setStatus("live");
    expect(await message(() => saveTeamScorecard(teamId, newcomer, "", strokes))).toBe("");
    expect(await message(() => applyMatchResult(matchId, "A", "2&1"))).toBe("");
  });
});

describe("reopened (back to live): the same presses go through again", () => {
  it("a card, and the tick, after Reopen", async () => {
    await setStatus("completed");
    await expect(saveScorecard(stageId, newcomer, PARS)).rejects.toThrow(/completed/);
    await setStatus("live");
    expect((await saveScorecard(stageId, newcomer, PARS)).ok).toBe(true);
    expect(await regenerateRoundCode(stageId)).toEqual({ ok: true });
  });
});

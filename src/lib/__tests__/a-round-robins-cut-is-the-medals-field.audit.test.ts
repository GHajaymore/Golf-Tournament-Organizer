import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * THE QUALIFIERS OF A ROUND ROBIN ARE THE FIELD OF THE MEDAL IT IS CUT INTO, FOR EVERY READER (N-RRCUT, 12 Dec 2026).
 *
 * By hand. Four players, each match won by the lower number: p1 beats all, p2 beats p3 and p4, p3 beats p4. "Top two play
 * the medal" is the Terms of the Competition (Committee Procedures, 5A), so p1 and p2 are its field (Rule 3.3) from the
 * moment its cards are given out, and everybody asks one answer: the card, the round code, the board, the tee sheet, the
 * phone, the events list and the pots. Until the cards are given out no cut is made and the round is everybody's.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-round-robins-cut-is-the-medals-field.audit.test.ts
 */
const prisma = new PrismaClient();
const TAG = "zz-rr-cut-field";
const session = { email: "", name: "", eventId: "", role: "admin", viewRole: "admin" };
const asStaff = () => Object.assign(session, { email: `${TAG}@example.invalid`, name: `${TAG} organizer`, role: "admin", viewRole: "admin" });
asStaff();
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => play, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { generateNextRound, saveScorecard } = await import("@/app/actions/tournament");
const { savePlayCard } = await import("@/app/actions/play");
const { strokeCutField } = await import("@/lib/services/stroke-cut");
const { cutNowOf } = await import("@/lib/services/cut-now");
const { regenerateGroupsAndSchedule } = await import("@/lib/services/regroup");
const { sheetFieldFor } = await import("@/lib/services/sheet-field");
const { loadEventState } = await import("@/lib/services/tournament");
const { meFor } = await import("@/lib/services/me");
const { clubEventsFor } = await import("@/lib/services/club-events");
const { sidePotStates } = await import("@/lib/services/expenses");
const { correctionColumns } = await import("./correction-fixture");

let orgId = "";
async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const FULL = [3, ...new Array(17).fill(4)];
const WON_BY = (side: "A" | "B") => JSON.stringify([side, ...new Array(17).fill("H")]);

async function roundRobinThenMedal(medalFormat = "Individual Stroke Play") {
  const name = `${TAG} ${randomBytes(3).toString("hex")}`;
  const { id: eventId } = await prisma.event.create({
    data: {
      name, organizationId: orgId, status: "live", launchedAt: new Date(), format: "match", scoreApproval: "players",
      scoreEntryBy: "players", playerAccess: "code",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"), registrationToken: randomBytes(8).toString("hex"),
      customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      ...correctionColumns(name, "rounds"),
    },
    select: { id: true },
  });
  asStaff();
  session.eventId = eventId;
  const r1 = (await prisma.stage.create({ data: { eventId, position: 0, type: "Round Robin", format: "Match Play", holes: 18 }, select: { id: true } })).id;
  const r2 = (
    await prisma.stage.create({
      data: { eventId, position: 1, type: "Stroke Play Round", format: medalFormat, holes: 18, scoringBasis: "gross", cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2 },
      select: { id: true },
    })
  ).id;
  const groupId = (await prisma.group.create({ data: { eventId, name: "Flight A", position: 0 }, select: { id: true } })).id;
  const p: string[] = [];
  for (const i of [1, 2, 3, 4]) {
    p.push((await prisma.player.create({ data: { eventId, name: `${TAG} p${i}`, email: `${TAG}.p${i}@example.invalid`, seed: i, status: "confirmed", handicap: 0, groupId }, select: { id: true } })).id);
  }
  for (const [a, b] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) {
    await prisma.match.create({ data: { eventId, stageId: r1, groupId, round: 1, playerAId: p[a], playerBId: p[b], holes: WON_BY("A") } });
  }
  return { eventId, r1, r2, p };
}
type T = Awaited<ReturnType<typeof roundRobinThenMedal>>;
const numbers = (t: T, ids: Iterable<string>) => [...ids].map((id) => t.p.indexOf(id) + 1).sort();
const field = async (t: T) => {
  const ids = await strokeCutField(t.eventId, t.r2);
  return ids && numbers(t, ids);
};
const mail = (n: number) => `${TAG}.p${n}@example.invalid`;
const giveOut = async (t: T) => expect(await generateNextRound(t.r2)).toEqual({ ok: true });
const typed = (t: T, n: number) => prisma.scorecard.updateMany({ where: { stageId: t.r2, playerId: t.p[n - 1] }, data: { strokes: JSON.stringify(FULL), status: "certified" } });

describe("once the medal's cards are given out, its field is the qualifiers", () => {
  it("the board, the tee sheet, the count of the round, the phone and the events list", async () => {
    const t = await roundRobinThenMedal();
    expect(await field(t), "no cut made yet: everybody's").toBeNull();
    expect(numbers(t, (await sheetFieldFor(t.eventId, t.r2))!.ids)).toEqual([1, 2, 3, 4]);

    await giveOut(t);
    expect(await field(t)).toEqual([1, 2]);
    expect(numbers(t, (await sheetFieldFor(t.eventId, t.r2))!.ids)).toEqual([1, 2]);
    const given = (await loadEventState(t.eventId))!;
    expect(given.roundFieldSize(t.r2)).toBe(2);
    expect(given.cutMade(t.r2)).toBe(true);

    // The first card in puts the medal on the board (until then it shows the round robin's table).
    await typed(t, 1);
    const state = (await loadEventState(t.eventId))!;
    expect(state.boardStage?.id).toBe(t.r2);
    const out = state.strokeStandings.filter((s) => s.missedCut);
    expect([numbers(t, out.map((s) => s.player.id)), [...new Set(out.map((s) => s.missedCut))]]).toEqual([[3, 4], ["Round 1"]]);

    expect((await meFor(state, mail(3))).round?.cutOut).toBe("Round 1");
    expect((await meFor(state, mail(1))).round?.cutOut, "control: a qualifier").toBe("");
    for (const n of [1, 3]) await prisma.account.create({ data: { eventId: t.eventId, email: mail(n), name: `${TAG} p${n}`, role: "player" } });
    const row = async (n: number) => (await clubEventsFor(mail(n))).find((e) => e.eventId === t.eventId)?.cutOut;
    expect([await row(1), await row(3)]).toEqual([false, true]);
  });

  it("a card: refused to a player it left out, signed in or with the round's code, and taken from a qualifier", async () => {
    const t = await roundRobinThenMedal();
    await giveOut(t);
    const code = (n: number) => ({ eventId: t.eventId, stageId: t.r2, playerId: t.p[n - 1], playerName: "zz", roundLabel: "Round 2" });
    play = code(3);
    expect(await savePlayCard(FULL)).toMatchObject({ ok: false, error: "Only the players who made the cut have a card for this round." });
    play = code(1);
    expect(await savePlayCard(FULL)).toMatchObject({ ok: true });
    try {
      Object.assign(session, { email: mail(4), name: "zz p4", role: "player", viewRole: "player" });
      await expect(saveScorecard(t.r2, t.p[3], FULL)).rejects.toThrow("Only the players who made the cut have a card for this round.");
    } finally {
      asStaff();
    }
    expect(await field(t)).toEqual([1, 2]);
  });

  it("MONEY: a pot waits for both qualifiers, and for nobody who did not make it", async () => {
    const t = await roundRobinThenMedal();
    await giveOut(t);
    const pot = await prisma.sideGame.create({ data: { eventId: t.eventId, stageId: t.r2, kind: "birdies", buyInCents: 500, entryMode: "opt-in", createdBy: "zz" } });
    await prisma.sideGameEntry.createMany({ data: [t.p[0], t.p[1]].map((playerId) => ({ sideGameId: pot.id, playerId, confirmed: true })) });
    await typed(t, 1);
    expect((await sidePotStates(t.eventId, t.r2)).results.size, "one card of two").toBe(0);
    await typed(t, 2);
    expect((await sidePotStates(t.eventId, t.r2)).results.size, "both in: settled, with p3 and p4 owing nothing").toBe(1);
  });

  it("into a four-ball medal the press is refused: players are not cut into sides (ruling 7), and nothing is recorded", async () => {
    const t = await roundRobinThenMedal("Four-Ball");
    expect(await generateNextRound(t.r2)).toEqual({
      ok: false,
      error:
        "Round 2 is played by sides and Round 1 by single players. A cut sends on the players or sides of the round before, so it cannot be made here. Change the format of one of them, or leave Round 2 without a cut.",
    });
    expect(await prisma.scorecard.count({ where: { stageId: t.r2 } })).toBe(0);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: t.r2 } })).cutMadeAt).toBeNull();
    expect(await field(t)).toBeNull();
  });
});

describe("the round robin changes after the cards are given out", () => {
  /** p3 in truth beat p2, and p4 lost to everybody: p1 three wins, p3 two, p2 one. Through: p1 and p3. */
  const correctTheResult = (t: T) => prisma.match.updateMany({ where: { stageId: t.r1, playerAId: t.p[1], playerBId: t.p[2] }, data: { holes: WON_BY("B") } });

  it("a result corrected: said by name, and the cards given out again make the cut on it", async () => {
    const t = await roundRobinThenMedal();
    await giveOut(t);
    expect(await cutNowOf(t.eventId)).toBeNull();
    await correctTheResult(t);
    expect(await cutNowOf(t.eventId)).toMatchObject({
      says: `${TAG} p3 goes through and has no Round 2 card, and ${TAG} p2 does not.`,
      kind: "table", feederName: "Round 1", nextName: "Round 2", nextUnplayed: true,
    });
    expect(await field(t), "nobody is moved until the committee presses").toEqual([1, 2]);
    await giveOut(t);
    expect(await field(t)).toEqual([1, 3]);
    expect(await cutNowOf(t.eventId)).toBeNull();
  });

  it("a qualifier who withdrew keeps the place when the cards are given out again", async () => {
    const t = await roundRobinThenMedal();
    await giveOut(t);
    await prisma.player.update({ where: { id: t.p[0] }, data: { status: "withdrawn" } });
    await giveOut(t);
    expect(await field(t)).toEqual([1, 2]);
  });

  it("cleared whole, or drawn afresh: no cut stands on it, until the medal has a score of its own", async () => {
    const t = await roundRobinThenMedal();
    await giveOut(t);
    expect(await clearRoundScores(t.r1)).toMatchObject({ ok: true });
    expect(await field(t), "cleared").toBeNull();

    const drawn = await roundRobinThenMedal();
    await giveOut(drawn);
    await regenerateGroupsAndSchedule(drawn.eventId);
    expect(await field(drawn), "drawn afresh").toBeNull();

    const played = await roundRobinThenMedal();
    await giveOut(played);
    await typed(played, 1);
    expect(await clearRoundScores(played.r1)).toMatchObject({ ok: true });
    expect(await field(played), "they were told they were in it, and played").toEqual([1, 2]);
  });
});

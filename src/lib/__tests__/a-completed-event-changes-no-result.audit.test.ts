import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { asListed, asShown } from "./as-shown";
import { PrismaClient } from "@prisma/client";
import { cardAsShown } from "./card-as-shown";
import { loadEventState } from "../services/tournament";
import { reportOnThePage } from "./report-on-the-page";

/**
 * A COMPLETED EVENT'S RESULT CANNOT BE CHANGED, CLEARED, DISPUTED OR DISQUALIFIED OUT OF THE BOARD
 * (data audit, 6 Dec 2026, items 4 and 5; Rule 20.2e: the result is final, and Reopen is the way back).
 *
 * #1485 closed the SCORE writers of a completed tournament. These are the other writers of a RESULT: a knockout's winner
 * and its margin (the final's champion could be tapped again to clear it, which reopened the draw), a reported result's
 * approval, a dispute, a reopen, a card's approval, a disqualification, a round's handicap figure. Each is driven through
 * the real action against real rows, live FIRST (the control: it goes through and writes), then completed (refused in the
 * machine's own words, where the press was, and nothing is written), then reopened (it goes through again). The money
 * LEDGER is not here and never locks (Ajay, 19 Nov).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-completed-event-changes-no-result.audit.test.ts
 */

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId?: string; accountId?: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
let play: { eventId: string; stageId: string; playerId: string; playerName: string; roundLabel: string } | null = null;
vi.mock("@/lib/play-auth", () => ({
  getPlaySession: async () => play,
  createPlaySession: async () => {},
  destroyPlaySession: async () => {},
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const {
  recordTieResult, setBracketWinner, setBracketResult, approveBracketReport, rejectBracketReport, reportBracketResult,
  disputeMatch, reopenMatch, confirmMatch, confirmMatches, approveScorecard, approveRound, reopenScorecard, disputeScorecard, certifyScorecard,
  setRoundHandicapOverride, applyRoundHandicapToRest,
} = await import("@/app/actions/tournament");
const { undoTieResult } = await import("@/app/actions/knockout-results");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");
const { confirmPlayMatch, disputePlayMatch, disputePlayCard, certifyPlayCard } = await import("@/app/actions/play");

const prisma = new PrismaClient();
const TAG = "zz-completed-result";
const PARS = new Array(18).fill(4);
const staffEmail = `${TAG}.staff@example.invalid`;
const closed = (what: string) => `Locked because the tournament is completed. Reopen it on the dashboard to ${what}.`;

let orgId = "";
const eventIds: string[] = [];

const setStatus = (eventId: string, status: "live" | "completed") =>
  prisma.event.update({ where: { id: eventId }, data: { status, completedAt: status === "completed" ? new Date() : null } });

const asStaff = (eventId: string) => {
  session = { eventId, email: staffEmail, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
};

/** What a press said: its refusal, or "" when it went through (a throw is read as its message). */
async function said(press: () => Promise<unknown>): Promise<string> {
  try {
    const res = (await press()) as { ok?: boolean; error?: string } | undefined;
    return res && res.ok === false ? (res.error ?? "not ok") : "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** The press is refused, in these words, and `unchanged()` reads the same after as before. */
async function refusedWhileCompleted(eventId: string, press: () => Promise<unknown>, unchanged: () => Promise<unknown>, words: string | RegExp) {
  const before = await unchanged();
  await setStatus(eventId, "completed");
  try {
    const refusal = await said(press);
    if (typeof words === "string") expect(refusal).toBe(words);
    else expect(refusal).toMatch(words);
    expect(await unchanged(), "nothing was written").toEqual(before);
  } finally {
    await setStatus(eventId, "live");
  }
}

beforeAll(async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } })).id;
  await prisma.account.deleteMany({ where: { email: staffEmail } });
}, 120_000);

afterAll(async () => {
  try {
    await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  } finally {
    await prisma.$disconnect();
  }
});

/* ── The knockout ───────────────────────────────────────────────────────── */

async function seedKnockout() {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} knockout ${stamp}`, dates: "", course: "", city: "", address: "", regDeadline: "",
      capacity: 0, status: "live", launchedAt: new Date(), shareToken: `${TAG}-ko-${stamp}`, bracketMode: "single",
    },
  });
  eventIds.push(event.id);
  await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Bracket Stage", format: "Match Play", holes: 18 } });
  for (let i = 0; i < 4; i += 1) {
    await prisma.player.create({
      data: { eventId: event.id, name: `${TAG} P${i + 1}`, email: `${TAG}.p${i}.${stamp}@example.invalid`, handicap: 5 + i, seed: i + 1, status: "confirmed" },
    });
  }
  asStaff(event.id);
  const view = (await loadEventState(event.id))!.brackets.winners;
  return { eventId: event.id, view };
}
const pairOf = (m: { a: { playerId: string | null }; b: { playerId: string | null } }) => [m.a.playerId!, m.b.playerId!];
const winnerRows = (eventId: string) =>
  prisma.bracketWinner.findMany({ where: { eventId }, select: { key: true, winnerId: true, result: true }, orderBy: { key: "asc" } });
const reportRows = (eventId: string) => prisma.bracketReport.findMany({ where: { eventId }, select: { key: true, winnerId: true } });

describe("a completed knockout keeps its result", () => {
  it("the final: tapping the champion again, naming the other finalist, a margin, and Undo are all refused; Reopen opens them", async () => {
    const { eventId, view } = await seedKnockout();
    const [first, second] = view.rounds[0].matches;
    // CONTROL: live, each semi-final and the final go through and write.
    expect((await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", margin: "2 up", showed: "" })).ok).toBe(true);
    expect((await recordTieResult({ key: second.key, players: pairOf(second), winnerId: second.b.playerId!, how: "played", margin: "1 up", showed: "" })).ok).toBe(true);
    const final = (await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0];
    const champion = first.a.playerId!;
    const runnerUp = second.b.playerId!;
    expect((await recordTieResult({ key: final.key, players: pairOf(final), winnerId: champion, how: "played", margin: "3&2", showed: "" })).ok).toBe(true);
    expect(await winnerRows(eventId)).toHaveLength(3);

    await refusedWhileCompleted(eventId, () => setBracketWinner(final.key, champion, pairOf(final), champion), () => winnerRows(eventId), closed("change a tie's result"));
    await refusedWhileCompleted(eventId, () => setBracketWinner(final.key, runnerUp, pairOf(final), champion), () => winnerRows(eventId), closed("change a tie's result"));
    await refusedWhileCompleted(eventId, () => setBracketResult(final.key, "9 up", champion, { saw: { result: "3&2" } }), () => winnerRows(eventId), closed("change a tie's result"));
    await refusedWhileCompleted(eventId, () => undoTieResult({ key: final.key, players: pairOf(final), showed: champion }), () => winnerRows(eventId), closed("take back a tie's result"));
    expect((await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0].winnerId, "the draw still has its champion").toBe(champion);

    // Reopened: the same presses go through again (Undo, then the margin the secretary meant).
    expect((await undoTieResult({ key: final.key, players: pairOf(final), showed: champion })).ok).toBe(true);
    expect((await recordTieResult({ key: final.key, players: pairOf(final), winnerId: runnerUp, how: "played", margin: "1 up", showed: "" })).ok).toBe(true);
    expect((await setBracketResult(final.key, "2 up", runnerUp, { saw: { result: "1 up" } })).ok).toBe(true);
    expect((await winnerRows(eventId)).find((r) => r.key === final.key)).toMatchObject({ winnerId: runnerUp, result: "2 up" });
  });

  it("an unplayed tie takes no result, and a reported result is neither approved, turned down nor made", async () => {
    const { eventId, view } = await seedKnockout();
    const [first, second] = view.rounds[0].matches;
    await recordTieResult({ key: first.key, players: pairOf(first), winnerId: first.a.playerId!, how: "played", margin: "", showed: "" });
    await recordTieResult({ key: second.key, players: pairOf(second), winnerId: second.b.playerId!, how: "played", margin: "", showed: "" });
    const final = (await loadEventState(eventId))!.brackets.winners.rounds[1].matches[0];
    const reporter = await prisma.player.findFirstOrThrow({ where: { id: first.a.playerId! } });
    const report = { eventId, key: final.key, winnerId: first.a.playerId!, result: "1 up", reportedById: reporter.id, reportedBy: reporter.name };
    await prisma.bracketReport.create({ data: report });

    const page = await reportOnThePage(prisma, eventId, final.key);
    // recordTieResult on the unplayed final, approving and rejecting the pending report: all refused, nothing moves.
    const state = async () => ({ winners: await winnerRows(eventId), reports: await reportRows(eventId) });
    await refusedWhileCompleted(
      eventId,
      () => recordTieResult({ key: final.key, players: pairOf(final), winnerId: first.a.playerId!, how: "played", margin: "", showed: "" }),
      state,
      closed("record a tie's result"),
    );
    await refusedWhileCompleted(eventId, () => approveBracketReport(final.key, page), state, closed("approve a reported result"));
    await refusedWhileCompleted(eventId, () => rejectBracketReport(final.key, page), state, closed("turn down a reported result"));
    // A player's own report of a result is refused too: nothing for the committee to approve after the close.
    await prisma.bracketReport.deleteMany({ where: { eventId } });
    session = { eventId, email: reporter.email, viewRole: "player", name: reporter.name, role: "player" };
    // A player is told to ask the Organizer to reopen it, in the machine's words for a reader who is not staff.
    await refusedWhileCompleted(eventId, () => reportBracketResult(final.key, first.a.playerId!, "1 up", pairOf(final)), state, /^Locked because the tournament is completed. .*reopen it on the dashboard to report a result.$/);
    // CONTROL, live: the same report is taken, then approved by the committee.
    expect(await said(() => reportBracketResult(final.key, first.a.playerId!, "1 up", pairOf(final)))).toBe("");
    expect(await reportRows(eventId)).toHaveLength(1);
    asStaff(eventId);
    expect(await said(async () => approveBracketReport(final.key, await reportOnThePage(prisma, eventId, final.key)))).toBe("");
    expect((await winnerRows(eventId)).some((r) => r.key === final.key)).toBe(true);
  });
});

/* ── Matches, cards, handicaps and disqualification ─────────────────────── */

describe("a completed event's sign-off, disputes, approvals, figures and disqualifications are closed", () => {
  let eventId = "";
  let strokeStage = "";
  let handicapStage = "";
  let laterStage = "";
  let matchStage = "";
  let matchId = "";
  let ann = "";
  let bea = "";
  let cy = "";
  let dee = "";
  let eli = "";

  beforeAll(async () => {
    const stamp = `${Date.now()}`;
    const event = await prisma.event.create({
      data: {
        organizationId: orgId, name: `${TAG} medal ${stamp}`, status: "live", scoreEntryBy: "players", launchedAt: new Date(), shape: "single",
        dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${TAG}-m-${stamp}`,
        customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
      },
    });
    eventId = event.id;
    eventIds.push(eventId);
    strokeStage = (await prisma.stage.create({ data: { eventId, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, accessCode: `ZZR${process.pid}` } })).id;
    handicapStage = (await prisma.stage.create({ data: { eventId, position: 1, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18 } })).id;
    laterStage = (await prisma.stage.create({ data: { eventId, position: 2, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18 } })).id;
    matchStage = (await prisma.stage.create({ data: { eventId, position: 3, type: "Team Session", format: "Match Play", holes: 18, lineupPublished: true } })).id;
    const mk = async (name: string, seed: number) =>
      (await prisma.player.create({ data: { eventId, name: `${TAG} ${name}`, email: `${TAG}.${name.toLowerCase()}.${stamp}@example.invalid`, seed, status: "confirmed" } })).id;
    ann = await mk("Ann", 1);
    bea = await mk("Bea", 2);
    cy = await mk("Cy", 3);
    dee = await mk("Dee", 4);
    eli = await mk("Eli", 5);
    await prisma.scorecard.create({ data: { eventId, stageId: strokeStage, playerId: ann, strokes: JSON.stringify(PARS), status: "approved" } });
    await prisma.scorecard.create({ data: { eventId, stageId: strokeStage, playerId: bea, strokes: JSON.stringify(PARS), status: "entered" } });
    await prisma.scorecard.create({ data: { eventId, stageId: strokeStage, playerId: cy, strokes: JSON.stringify(PARS), status: "certified" } });
    const group = await prisma.group.create({ data: { eventId, name: `${TAG} flight`, position: 0 } });
    matchId = (await prisma.match.create({ data: { eventId, stageId: matchStage, groupId: group.id, round: 1, playerAId: dee, playerBId: eli, holes: JSON.stringify(PARS.map(() => "A")) } })).id;
    await prisma.account.create({ data: { eventId, name: "zz staff", email: staffEmail, role: "admin" } });
    asStaff(eventId);
  }, 120_000);

  const matchStatus = () => prisma.match.findUniqueOrThrow({ where: { id: matchId } }).then((m) => m.scoreStatus);
  const setMatchStatus = (scoreStatus: string) => prisma.match.update({ where: { id: matchId }, data: { scoreStatus } });
  const cardStatus = (playerId: string) => prisma.scorecard.findFirstOrThrow({ where: { stageId: strokeStage, playerId } }).then((c) => c.status);
  const setCardStatus = (playerId: string, status: string) => prisma.scorecard.updateMany({ where: { stageId: strokeStage, playerId }, data: { status } });
  const playerStatus = (id: string) => prisma.player.findUniqueOrThrow({ where: { id } }).then((p) => p.status);
  const override = (stageId: string) => prisma.roundHandicap.findFirst({ where: { stageId, playerId: ann } }).then((r) => r?.override ?? null);

  it("disputeMatch (a dispute would take the result off every board)", async () => {
    await setMatchStatus("pending");
    await refusedWhileCompleted(eventId, async () => disputeMatch(matchId, await asShown(matchId)), matchStatus, closed("dispute a result"));
    expect(await said(async () => disputeMatch(matchId, await asShown(matchId))), "CONTROL: live it disputes").toBe("");
    expect(await matchStatus()).toBe("disputed");
    await setMatchStatus("pending");
  });

  it("confirmMatch and confirmMatches", async () => {
    await setMatchStatus("pending");
    await refusedWhileCompleted(eventId, async () => confirmMatch(matchId, await asShown(matchId)), matchStatus, closed("confirm a result"));
    await refusedWhileCompleted(eventId, async () => confirmMatches(await asListed(matchId)), matchStatus, closed("approve results"));
    expect(await said(async () => confirmMatches(await asListed(matchId))), "CONTROL: live it confirms").toBe("");
    expect(await matchStatus()).toBe("confirmed");
  });

  it("reopenMatch (the way back for a signed-off result is Reopen on the dashboard)", async () => {
    await setMatchStatus("confirmed");
    await refusedWhileCompleted(eventId, () => reopenMatch(matchId), matchStatus, closed("reopen a result"));
    expect(await said(() => reopenMatch(matchId)), "CONTROL: live it reopens").toBe("");
    expect(await matchStatus()).toBe("pending");
  });

  it("the player's round-code sign-off: disputePlayMatch, confirmPlayMatch, disputePlayCard", async () => {
    await setMatchStatus("pending");
    play = { eventId, stageId: matchStage, playerId: dee, playerName: `${TAG} Dee`, roundLabel: "Round 1" };
    await refusedWhileCompleted(eventId, async () => disputePlayMatch(matchId, await asShown(matchId)), matchStatus, closed("dispute a result"));
    await refusedWhileCompleted(eventId, async () => confirmPlayMatch(matchId, await asShown(matchId)), matchStatus, closed("confirm a result"));
    play = { eventId, stageId: strokeStage, playerId: bea, playerName: `${TAG} Bea`, roundLabel: "Round 1" };
    await refusedWhileCompleted(eventId, () => disputePlayCard(), () => cardStatus(bea), closed("dispute a card"));
    play = null;
  });

  it("approveScorecard, approveRound and reopenScorecard", async () => {
    await refusedWhileCompleted(eventId, async () => approveScorecard(strokeStage, bea, await cardAsShown(prisma, strokeStage, bea)), () => cardStatus(bea), closed("approve a card"));
    await refusedWhileCompleted(
      eventId,
      () => approveRound(strokeStage),
      async () => [await cardStatus(bea), await cardStatus(cy)],
      closed("approve a round"),
    );
    await refusedWhileCompleted(eventId, () => reopenScorecard(strokeStage, ann), () => cardStatus(ann), closed("reopen a card"));
    // CONTROL: live, each goes through.
    expect(await said(async () => approveScorecard(strokeStage, bea, await cardAsShown(prisma, strokeStage, bea)))).toBe("");
    expect(await cardStatus(bea)).toBe("approved");
    expect(await said(() => approveRound(strokeStage))).toBe("");
    expect(await cardStatus(cy)).toBe("approved");
    expect(await said(() => reopenScorecard(strokeStage, ann))).toBe("");
    expect(await cardStatus(ann)).toBe("entered");
    await setCardStatus(ann, "approved");
  });

  it("disputeScorecard", async () => {
    await setCardStatus(bea, "entered");
    await refusedWhileCompleted(eventId, () => disputeScorecard(strokeStage, bea), () => cardStatus(bea), closed("dispute a card"));
  });

  it("certifyScorecard and the round code's certifyPlayCard (a signed card is an accepted card)", async () => {
    await setCardStatus(bea, "entered");
    await refusedWhileCompleted(eventId, () => certifyScorecard(strokeStage, bea), () => cardStatus(bea), closed("certify a card"));
    play = { eventId, stageId: strokeStage, playerId: bea, playerName: `${TAG} Bea`, roundLabel: "Round 1" };
    await refusedWhileCompleted(eventId, () => certifyPlayCard(), () => cardStatus(bea), closed("certify a card"));
    // CONTROL: live, each signs; reopened (completed, then live again), each signs again.
    expect(await said(() => certifyScorecard(strokeStage, bea)), "live: the console's door signs").toBe("");
    expect(await cardStatus(bea)).toBe("certified");
    await setCardStatus(bea, "entered");
    expect(await said(() => certifyPlayCard()), "live: the round code signs").toBe("");
    expect(await cardStatus(bea)).toBe("certified");
    await setCardStatus(bea, "entered");
    play = null;
    await setStatus(eventId, "completed");
    await setStatus(eventId, "live");
    expect(await said(() => certifyScorecard(strokeStage, bea)), "reopened: signs again").toBe("");
    expect(await cardStatus(bea)).toBe("certified");
    await setCardStatus(bea, "entered");
  });

  it("disqualifyPlayer and reinstatePlayer (after the close a ruling goes through Reopen, on the record)", async () => {
    await refusedWhileCompleted(eventId, () => disqualifyPlayer(cy, "Signed for a lower score"), () => playerStatus(cy), closed("disqualify a player"));
    expect(await said(() => disqualifyPlayer(cy, "Signed for a lower score")), "CONTROL: live it disqualifies").toBe("");
    expect(await playerStatus(cy)).toBe("disqualified");
    await refusedWhileCompleted(eventId, () => reinstatePlayer(cy), () => playerStatus(cy), closed("reinstate a player"));
    expect(await said(() => reinstatePlayer(cy)), "reopened: reinstated").toBe("");
    expect(await playerStatus(cy)).toBe("confirmed");
  });

  it("setRoundHandicapOverride and applyRoundHandicapToRest", async () => {
    await refusedWhileCompleted(eventId, () => setRoundHandicapOverride(handicapStage, ann, 7), () => override(handicapStage), closed("change a round's handicap"));
    expect(await said(() => setRoundHandicapOverride(handicapStage, ann, 7)), "CONTROL: live it gives the figure").toBe("");
    expect(await override(handicapStage)).toBe(7);
    await refusedWhileCompleted(eventId, () => applyRoundHandicapToRest(handicapStage, ann), () => override(laterStage), closed("change a round's handicap"));
    expect(await said(() => applyRoundHandicapToRest(handicapStage, ann)), "CONTROL: live it carries the figure on").toBe("");
  });
});

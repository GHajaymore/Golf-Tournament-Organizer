import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * AFTER A COMMITTEE REOPENS, CLEARS OR CORRECTS, NOTHING OLD IS LEFT STANDING (fix group 5, U1 to U4, 12 Dec 2026).
 *
 * Real actions on real rows. Every expectation is worked by hand from the Rules before the code is asked:
 *
 *   U1  a corrected score decides the competition (Rules 3.3b and 20.2e(2)), so the champion and the prize winners declared
 *       from the old one are confirmed again; a prize measured on the course and the ledger do not move.
 *   U2  a concession is a match result (Rule 3.2b), so clearing a match clears it.
 *   U3  a cleared match holds no card, so the next stroke is hole one of a new match, not the old match again.
 *   U4  a round with no card in it has been played off nothing, so a changed index is followed (Rule 3.3b(4)).
 *
 *   npx vitest run --config vitest.audit.config.ts a-reopened-result-leaves-nothing-standing
 */

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
// Held for later (29 Dec 2026): two rows here load a score file, so that door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));

const { clearAsShown: clearRoundScores } = await import("./clear-as-shown");
const { applyMatchResult, clearMatch, forfeitMatch, importScores, importTeamScores, reopenMatch, reopenScorecard, saveMatchHoles, saveMatchScorecard, saveScorecard, saveTeamScorecard, setEventStatus, setPrizeWinner, setRoundClosed } =
  await import("@/app/actions/tournament");
const { confirmChampion } = await import("@/app/actions/roster");
const { disqualifyPlayer, reinstatePlayer } = await import("@/app/actions/disqualify");
const { honoursBoard, championSuggestions } = await import("@/lib/services/honours");
const { prizesToConfirmAgain } = await import("@/lib/services/confirm-again");
const { freezeRoundHandicaps, handicapsFollowAgain } = await import("@/lib/services/round-handicap");
const { eventReport } = await import("@/lib/services/event-report");
const { loadEventState } = await import("@/lib/services/tournament");
const { writeTeamCard } = await import("@/lib/services/team-card-write");
const { correctionColumns } = await import("./correction-fixture");
const { tournamentStatusNow } = await import("@/lib/services/tournament-status");
const { playStatusOf } = await import("@/lib/domain/play-status");

const prisma = new PrismaClient();
const TAG = "zz-undo";
let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

/** A live tournament of one round, its players in one flight, signed in to as its Organizer. */
async function tournament(label: string, people: Array<[string, number]>, round: { type: string; format: string; scoringBasis: string }) {
  const name = `${TAG} ${label}`;
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name, status: "live", launchedAt: new Date(), dates: "2026",
      ...correctionColumns(name, "rounds"),
      format: round.format === "Match Play" ? "match" : "stroke",
      course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${label}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)),
      customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const flight = await prisma.group.create({ data: { eventId: event.id, name: `${TAG} A`, position: 0 } });
  const ids: Record<string, string> = {};
  for (const [i, [who, handicap]] of people.entries()) {
    ids[who] = (
      await prisma.player.create({ data: { eventId: event.id, groupId: flight.id, name: `${TAG} ${who}`, email: `${TAG}-${label}-${i}@example.invalid`, seed: i + 1, status: "confirmed", handicap } })
    ).id;
  }
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, holes: 18, description: "Round 1", handicapAllowance: 100, ...round } });
  session = { eventId: event.id, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  return { eventId: event.id, stageId: stage.id, groupId: flight.id, ids };
}

/** Eighteen 4s with the first hole changed: a gross of 68 + `first`. */
const gross = (first: number) => JSON.stringify([first, ...new Array(17).fill(4)]);
const MEDAL = { type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross" };
const SINGLES = { type: "Round Robin", format: "Match Play", scoringBasis: "gross" };
const winnerOf = async (id: string) => (await prisma.prize.findUniqueOrThrow({ where: { id } })).winnerId;
const trail = async (eventId: string, action: string) => (await prisma.auditLog.findMany({ where: { eventId, action } })).map((l) => l.detail);

/** Ada 72 (4 at the first), Bo 71 (3), Cy 75 (7): Bo wins by one. */
async function medal(label: string) {
  const f = await tournament(label, [["Ada", 0], ["Bo", 0], ["Cy", 0]], MEDAL);
  for (const [who, first] of [["Ada", 4], ["Bo", 3], ["Cy", 7]] as const) {
    await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageId, playerId: f.ids[who], strokes: gross(first), status: "approved" } });
  }
  const prize = async (position: number, category: string) =>
    (await prisma.prize.create({ data: { eventId: f.eventId, position, category, amount: 50 } })).id;
  return { ...f, winner: await prize(1, "Winner"), pin: await prize(2, "Nearest the pin, hole 7") };
}

describe("U1: reopening a result takes its winners back to confirm again", () => {
  it("Bo won, then his first is corrected from 3 to 5: 73, so Ada's 72 wins, and nothing is printed under Bo", async () => {
    const f = await medal("medal");
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect(await confirmChampion(f.eventId)).toMatchObject({ ok: true, championName: `${TAG} Bo` });
    expect(await setPrizeWinner(f.winner, f.ids.Bo)).toEqual({ ok: true });
    expect(await setPrizeWinner(f.pin, f.ids.Cy)).toEqual({ ok: true });
    // The ledger beside it: a payment recorded, and a contest won.
    await prisma.settlement.create({ data: { eventId: f.eventId, fromPlayerId: f.ids.Ada, toPlayerId: f.ids.Bo, cents: 5000 } });
    await prisma.contest.create({ data: { eventId: f.eventId, name: `${TAG} pin`, entrants: { create: { playerId: f.ids.Cy, won: true } } } });

    expect(await setEventStatus(f.eventId, "live")).toEqual({ ok: true });
    expect(await winnerOf(f.winner), "the winner's prize").toBeNull();
    expect((await honoursBoard(orgId)).flatMap((y) => y.entries).filter((e) => e.eventId === f.eventId), "the board").toEqual([]);
    // What no card decides, and what is a record of money, has not moved.
    expect(await winnerOf(f.pin), "nearest the pin").toBe(f.ids.Cy);
    expect(await prisma.settlement.findMany({ where: { eventId: f.eventId }, select: { cents: true } })).toEqual([{ cents: 5000 }]);
    expect(await prisma.contestEntry.count({ where: { contest: { eventId: f.eventId }, won: true } })).toBe(1);
    // The organizer sees why, on the line and on the record.
    const prizes = await prisma.prize.findMany({ where: { eventId: f.eventId } });
    expect([...(await prizesToConfirmAgain(f.eventId, prizes))]).toEqual([[f.winner, `Was ${TAG} Bo until the tournament was reopened. Confirm the winner again.`]]);
    expect(await trail(f.eventId, "honours.confirm-again")).toEqual([`Champion: ${TAG} Bo, until the tournament was reopened. Confirm the winner again.`]);

    await prisma.scorecard.updateMany({ where: { stageId: f.stageId, playerId: f.ids.Bo }, data: { strokes: gross(5) } });
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect((await eventReport(f.eventId))!.first?.names, "the report").toEqual([`${TAG} Ada`]);
    const pending = (await championSuggestions(orgId)).find((p) => p.eventId === f.eventId)!;
    expect(pending.suggestion).toMatchObject({ ok: true, name: `${TAG} Ada` });
    expect(pending.confirmAgain).toBe(`Was ${TAG} Bo until the tournament was reopened. Confirm the winner again.`);
    // Confirmed again, from the corrected result.
    expect(await confirmChampion(f.eventId)).toMatchObject({ ok: true, championName: `${TAG} Ada` });
    expect(await setPrizeWinner(f.winner, f.ids.Ada)).toEqual({ ok: true });
    expect((await prizesToConfirmAgain(f.eventId, await prisma.prize.findMany({ where: { eventId: f.eventId } }))).size).toBe(0);
  }, 60_000);

  it("opening the round again, or one card, after the prizes were given at the end of play does the same", async () => {
    const f = await medal("round");
    const award = async () => {
      await prisma.stage.update({ where: { id: f.stageId }, data: { closedAt: new Date() } });
      expect(await setPrizeWinner(f.winner, f.ids.Bo)).toEqual({ ok: true });
      expect(await setPrizeWinner(f.pin, f.ids.Cy)).toEqual({ ok: true });
    };
    const why = async () => (await prizesToConfirmAgain(f.eventId, await prisma.prize.findMany({ where: { eventId: f.eventId } }))).get(f.winner);
    await award();
    expect(await setRoundClosed(f.stageId, false)).toEqual({ ok: true });
    expect([await winnerOf(f.winner), await winnerOf(f.pin)]).toEqual([null, f.ids.Cy]);
    expect(await why()).toBe(`Was ${TAG} Bo until Round 1 was reopened. Confirm the winner again.`);
    await award();
    expect(await reopenScorecard(f.stageId, f.ids.Bo)).toEqual({ ok: true });
    expect([await winnerOf(f.winner), await winnerOf(f.pin)]).toEqual([null, f.ids.Cy]);
    expect(await why()).toBe(`Was ${TAG} Bo until a scorecard was reopened. Confirm the winner again.`);
  }, 60_000);

  it("Bo's prize goes back when Bo is disqualified, and Ada's when he is reinstated; the pin stays", async () => {
    const f = await medal("disqualified");
    await prisma.stage.update({ where: { id: f.stageId }, data: { closedAt: new Date() } });
    const why = async () => (await prizesToConfirmAgain(f.eventId, await prisma.prize.findMany({ where: { eventId: f.eventId } }))).get(f.winner);
    expect(await setPrizeWinner(f.winner, f.ids.Bo)).toEqual({ ok: true });
    expect(await setPrizeWinner(f.pin, f.ids.Cy)).toEqual({ ok: true });
    // Refused: nothing moves.
    expect(await disqualifyPlayer(f.ids.Bo, "  ")).toMatchObject({ ok: false });
    expect(await winnerOf(f.winner), "CONTROL: a refused ruling takes nothing back").toBe(f.ids.Bo);
    expect(await disqualifyPlayer(f.ids.Bo, "wrong card")).toMatchObject({ ok: true });
    expect([await winnerOf(f.winner), await winnerOf(f.pin)]).toEqual([null, f.ids.Cy]);
    expect(await why()).toBe(`Was ${TAG} Bo until a player was disqualified. Confirm the winner again.`);
    // Given to Ada (72, the best card left). Bo's 71 comes back, so hers is asked again.
    expect(await setPrizeWinner(f.winner, f.ids.Ada)).toEqual({ ok: true });
    expect(await reinstatePlayer(f.ids.Bo)).toEqual({ ok: true });
    expect([await winnerOf(f.winner), await winnerOf(f.pin)]).toEqual([null, f.ids.Cy]);
    expect(await why()).toBe(`Was ${TAG} Ada until a player was reinstated. Confirm the winner again.`);
  }, 60_000);

  it("CONTROL: closing a round takes nothing back, and a reopening with nothing awarded writes no line", async () => {
    const f = await medal("control");
    await prisma.stage.update({ where: { id: f.stageId }, data: { closedAt: new Date() } });
    expect(await setPrizeWinner(f.winner, f.ids.Bo)).toEqual({ ok: true });
    expect(await setRoundClosed(f.stageId, true)).toEqual({ ok: true });
    expect(await winnerOf(f.winner)).toBe(f.ids.Bo);
    expect(await setPrizeWinner(f.winner, "")).toEqual({ ok: true });
    expect(await setRoundClosed(f.stageId, false)).toEqual({ ok: true });
    expect(await trail(f.eventId, "prize.confirm-again")).toEqual([]);
  }, 60_000);
});

/** Two singles of one round: One v Two and Three v Four. */
async function singles(label: string) {
  const f = await tournament(label, [["One", 0], ["Two", 0], ["Three", 0], ["Four", 0]], SINGLES);
  const match = async (a: string, b: string) =>
    (await prisma.match.create({
      data: { eventId: f.eventId, stageId: f.stageId, groupId: f.groupId, round: 1, playerAId: f.ids[a], playerBId: f.ids[b], holes: JSON.stringify(new Array(18).fill(null)) },
    })).id;
  return { ...f, oneTwo: await match("One", "Two"), threeFour: await match("Three", "Four") };
}
const stored = (id: string) => prisma.match.findUniqueOrThrow({ where: { id } });
const holesWith = async (id: string) => (JSON.parse((await stored(id)).holes) as unknown[]).filter((h) => h !== null).length;

describe("G4: a result corrected on a closed round, with nothing reopened, takes its prize back too", () => {
  const closed = (stageId: string) => prisma.stage.update({ where: { id: stageId }, data: { closedAt: new Date() } });
  const why = async (eventId: string, prizeId: string) => (await prizesToConfirmAgain(eventId, await prisma.prize.findMany({ where: { eventId } }))).get(prizeId);

  it("Bo's 71 won; corrected to 73, Ada's 72 leads and the prize asks for its winner again. Saved as it was, it stands", async () => {
    const f = await medal("corrected");
    // Closed over cards nobody approved: an approved one is locked, and reopening it takes the award back already.
    await prisma.scorecard.updateMany({ where: { stageId: f.stageId }, data: { status: "entered" } });
    await closed(f.stageId);
    expect(await setPrizeWinner(f.winner, f.ids.Bo)).toEqual({ ok: true });
    expect(await setPrizeWinner(f.pin, f.ids.Cy)).toEqual({ ok: true });
    for (const [who, first] of [["Ada", 4], ["Bo", 3], ["Cy", 7]] as const) {
      expect(await saveScorecard(f.stageId, f.ids[who], JSON.parse(gross(first)))).toMatchObject({ ok: true });
    }
    expect(await winnerOf(f.winner), "a group saved again, nothing changed").toBe(f.ids.Bo);
    expect(await saveScorecard(f.stageId, f.ids.Bo, JSON.parse(gross(5)))).toMatchObject({ ok: true });
    expect([await winnerOf(f.winner), await winnerOf(f.pin)]).toEqual([null, f.ids.Cy]);
    expect(await why(f.eventId, f.winner)).toBe(`Was ${TAG} Bo until a score was corrected. Confirm the winner again.`);
  }, 60_000);

  /**
   * THE SAME AGAIN MOVES NOTHING, AT EVERY DOOR THAT SAVES A SCORE (28 Dec 2026). A round scored before its handicaps were
   * stored (or released since) is frozen by the next card saved. That freeze writes down what the round was already played
   * off, so it is no change: saved again as it was, each card left the prize where it was until the handicaps became part
   * of what a prize stands on, and then every one of these took it back. A score that does change still takes it.
   */
  const neverFrozen = (stageId: string) => prisma.roundHandicap.deleteMany({ where: { stageId } });
  const frozenRows = (stageId: string) => prisma.roundHandicap.count({ where: { stageId, frozen: { not: null } } });
  const givenTo = async (eventId: string, winnerId: string) => (await prisma.prize.create({ data: { eventId, position: 1, category: "Winner", winnerId } })).id;

  it("a file of the same cards, in a round whose handicaps were never stored: the prize stands; with one score changed it goes back", async () => {
    const f = await medal("file");
    await prisma.prize.update({ where: { id: f.winner }, data: { winnerId: f.ids.Bo } });
    expect(await frozenRows(f.stageId), "fixture: nothing is frozen").toBe(0);
    expect(await importScores(f.stageId, "strokes", [{ playerId: f.ids.Bo, strokes: JSON.parse(gross(3)) }])).toMatchObject({ ok: true });
    expect(await winnerOf(f.winner), "the same card again").toBe(f.ids.Bo);
    expect(await importScores(f.stageId, "strokes", [{ playerId: f.ids.Bo, strokes: JSON.parse(gross(5)) }])).toMatchObject({ ok: true, written: 1 });
    expect(await winnerOf(f.winner)).toBeNull();
  }, 60_000);

  it("a match's card and its tapped holes saved again as they were: the prize stands; a changed card takes it back", async () => {
    const f = await singles("again");
    const four = new Array<number | null>(18).fill(4);
    const five = new Array<number | null>(18).fill(5);
    expect(await saveMatchScorecard(f.oneTwo, "A", four)).toMatchObject({ ok: true });
    expect(await saveMatchScorecard(f.oneTwo, "B", five)).toMatchObject({ ok: true });
    const tapped: ("A" | "B" | "H" | null)[] = ["A", "A", "A", ...new Array<"H">(15).fill("H")];
    expect(await saveMatchHoles(f.threeFour, tapped)).toMatchObject({ ok: true });
    const prize = await givenTo(f.eventId, f.ids.One);
    await neverFrozen(f.stageId);
    expect(await saveMatchScorecard(f.oneTwo, "A", four)).toMatchObject({ ok: true });
    expect(await frozenRows(f.stageId), "CONTROL: that save froze the round").toBeGreaterThan(0);
    expect(await winnerOf(prize), "the same card again").toBe(f.ids.One);
    expect(await saveMatchHoles(f.threeFour, tapped)).toMatchObject({ ok: true });
    expect(await winnerOf(prize), "the same holes again").toBe(f.ids.One);
    expect(await saveMatchScorecard(f.oneTwo, "A", [6, ...four.slice(1)])).toMatchObject({ ok: true });
    expect(await winnerOf(prize)).toBeNull();
  }, 60_000);

  it("a side's one card saved again as it was, from the desk and from a file: the prize stands; a changed card takes it back", async () => {
    const f = await tournament("side-again", [["Ann", 15], ["Ben", 20]], { type: "Stroke Play Round", format: "Foursomes", scoringBasis: "net" });
    const team = await prisma.team.create({ data: { eventId: f.eventId, stageId: f.stageId, name: `${TAG} pair`, members: { create: [{ playerId: f.ids.Ann, position: 0 }, { playerId: f.ids.Ben, position: 1 }] } } });
    const fives = new Array<number | null>(18).fill(5);
    expect(await saveTeamScorecard(team.id, "", "", fives)).toMatchObject({ ok: true });
    const prize = await givenTo(f.eventId, f.ids.Ann);
    await neverFrozen(f.stageId);
    expect(await saveTeamScorecard(team.id, "", "", fives)).toMatchObject({ ok: true });
    expect(await frozenRows(f.stageId), "CONTROL: that save froze the round").toBeGreaterThan(0);
    expect(await winnerOf(prize), "the same card again").toBe(f.ids.Ann);
    await neverFrozen(f.stageId);
    expect(await importTeamScores(f.stageId, [{ teamId: team.id, strokes: fives }])).toMatchObject({ ok: true });
    expect(await winnerOf(prize), "the same card again, from a file").toBe(f.ids.Ann);
    expect(await saveTeamScorecard(team.id, "", "", [4, ...fives.slice(1)])).toMatchObject({ ok: true });
    expect(await winnerOf(prize)).toBeNull();
  }, 60_000);

  it("a match result corrected does the same, and the same result again does not", async () => {
    const f = await singles("result");
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 1, category: "Winner" } });
    await applyMatchResult(f.oneTwo, "A", "3&2");
    await applyMatchResult(f.threeFour, "A", "2&1");
    await closed(f.stageId);
    expect(await setPrizeWinner(prize.id, f.ids.One)).toEqual({ ok: true });
    await applyMatchResult(f.oneTwo, "A", "3&2");
    expect(await winnerOf(prize.id)).toBe(f.ids.One);
    await applyMatchResult(f.oneTwo, "B", "1 UP");
    expect(await winnerOf(prize.id)).toBeNull();
  }, 60_000);

  it("so does a concession; one on a match already won on its card is refused and moves nothing", async () => {
    const f = await singles("late");
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 1, category: "Winner" } });
    // One beat Two 5&4. Three and Four stopped after eleven, Three 2 up, and the round was closed.
    const holes = (s: string) => JSON.stringify([...s.padEnd(18, ".")].map((h) => (h === "." ? null : h)));
    await prisma.match.update({ where: { id: f.oneTwo }, data: { holes: holes("AAAAAHHHHHHHHH") } });
    await prisma.match.update({ where: { id: f.threeFour }, data: { holes: holes("AAHHHHHHHHH") } });
    await closed(f.stageId);
    expect(await setPrizeWinner(prize.id, f.ids.One)).toEqual({ ok: true });
    const won = await forfeitMatch(f.oneTwo, f.ids.One);
    expect(won.ok).toBe(false);
    expect(won.error).toMatch(/already won on its card/);
    expect((await stored(f.oneTwo)).forfeitedBy).toBe("");
    expect(await winnerOf(prize.id), "a refused press takes nothing back").toBe(f.ids.One);
    expect(await forfeitMatch(f.threeFour, f.ids.Three)).toEqual({ ok: true });
    expect(await winnerOf(prize.id)).toBeNull();
    expect(await why(f.eventId, prize.id)).toBe(`Was ${TAG} One until a concession was recorded. Confirm the winner again.`);
  }, 60_000);
});

describe("U2: clearing scores clears a concession", () => {
  it("Two concedes to One before a hole is played: One has won 1. Cleared, nobody has played a match", async () => {
    const f = await singles("concede");
    const record = async (who: string) => {
      const r = (await loadEventState(f.eventId))!.overall.find((x) => x.player.id === f.ids[who]);
      return [r?.stats.played, r?.stats.wins];
    };
    expect(await forfeitMatch(f.oneTwo, f.ids.Two)).toMatchObject({ ok: true });
    expect(await forfeitMatch(f.threeFour, f.ids.Four)).toMatchObject({ ok: true });
    expect(await record("One"), "won by concession").toEqual([1, 1]);
    // Taken back on its own, a concession takes a prize given on it back too.
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 1, category: "Winner", winnerId: f.ids.One } });
    expect(await forfeitMatch(f.oneTwo, "")).toMatchObject({ ok: true });
    expect(await winnerOf(prize.id)).toBeNull();
    expect(await forfeitMatch(f.oneTwo, f.ids.Two)).toMatchObject({ ok: true });

    // One's match only: the other concession stands.
    expect(await clearRoundScores(f.stageId, [f.ids.One])).toMatchObject({ ok: true, cleared: 1 });
    expect((await stored(f.oneTwo)).forfeitedBy).toBe("");
    expect(await record("One")).toEqual([0, 0]);
    expect((await stored(f.threeFour)).forfeitedBy).toBe(f.ids.Four);
    // The whole round: that one too, counted and on the record.
    expect(await clearRoundScores(f.stageId)).toMatchObject({ ok: true, cleared: 1 });
    expect((await stored(f.threeFour)).forfeitedBy).toBe("");
    expect(await record("Three")).toEqual([0, 0]);
    expect((await trail(f.eventId, "clear-round-scores")).length).toBe(2);
  }, 60_000);
});

describe("U3: a cleared match keeps no card", () => {
  it("the next stroke starts a new match: one card with one score decides no hole", async () => {
    const f = await singles("cards");
    const four = new Array<number | null>(18).fill(4);
    const five = new Array<number | null>(18).fill(5);
    await saveMatchScorecard(f.oneTwo, "A", four);
    await saveMatchScorecard(f.oneTwo, "B", five);
    await saveMatchScorecard(f.threeFour, "A", four);
    expect(await holesWith(f.oneTwo), "CONTROL: the two cards decided the match").toBeGreaterThan(0);

    const decided = JSON.parse((await stored(f.oneTwo)).holes) as ("A" | "B" | "H" | null)[];
    expect(await clearMatch(f.oneTwo, undefined, [decided], "", { A: [four], B: [five] })).toMatchObject({ ok: true });
    expect(await prisma.matchScorecard.count({ where: { matchId: f.oneTwo } }), "its cards").toBe(0);
    expect(await prisma.matchScorecard.count({ where: { matchId: f.threeFour } }), "CONTROL: another match's card").toBe(1);
    expect(await holesWith(f.oneTwo)).toBe(0);

    await saveMatchScorecard(f.oneTwo, "A", [4, ...new Array<null>(17).fill(null)]);
    expect(await holesWith(f.oneTwo), "Two has no score yet, so no hole is decided").toBe(0);
  }, 60_000);

  it("a signed-off match is refused and keeps its cards; reopened, its prize goes back to be confirmed again", async () => {
    const f = await singles("signed");
    await prisma.matchScorecard.create({ data: { eventId: f.eventId, matchId: f.oneTwo, slot: "A", strokes: gross(4) } });
    await prisma.match.update({ where: { id: f.oneTwo }, data: { scoreStatus: "confirmed", confirmedBy: "Zz Organizer" } });
    expect(await clearMatch(f.oneTwo)).toMatchObject({ ok: false });
    expect(await prisma.matchScorecard.count({ where: { matchId: f.oneTwo } })).toBe(1);
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 1, category: "Winner", winnerId: f.ids.One } });
    expect(await reopenMatch(f.oneTwo)).toEqual({ ok: true });
    expect(await winnerOf(prize.id)).toBeNull();
  }, 60_000);
});

describe("U4: a round with no card left in it follows the index again", () => {
  const NET = { ...MEDAL, scoringBasis: "net" };
  const plays = async (f: { eventId: string; stageId: string }, player: string) => (await loadEventState(f.eventId))!.strokeHandicapFor(player, f.stageId);
  const oneStroke = [4, ...new Array<null>(17).fill(null)];
  const blank = new Array<null>(18).fill(null);
  const to12 = (id: string) => prisma.player.update({ where: { id }, data: { handicap: 12 } });

  it("one stroke by mistake, cleared by name: 15 cut to 12 plays off 12", async () => {
    const f = await tournament("follow", [["Ann", 15], ["Ben", 20]], NET);
    await prisma.roundHandicap.create({ data: { eventId: f.eventId, stageId: f.stageId, playerId: f.ids.Ben, override: 9 } });
    expect(await saveScorecard(f.stageId, f.ids.Ann, oneStroke)).toMatchObject({ ok: true });
    await to12(f.ids.Ann);
    expect(await plays(f, f.ids.Ann), "CONTROL: a card is in, so the round keeps 15").toBe(15);
    expect(await clearRoundScores(f.stageId, [f.ids.Ann])).toMatchObject({ ok: true });
    expect(await plays(f, f.ids.Ann)).toBe(12);
    expect(await plays(f, f.ids.Ben), "the committee's own figure stays").toBe(9);
    // And the next card freezes it again, at the figure it is played off.
    expect(await saveScorecard(f.stageId, f.ids.Ann, oneStroke)).toMatchObject({ ok: true });
    await prisma.player.update({ where: { id: f.ids.Ann }, data: { handicap: 3 } });
    expect(await plays(f, f.ids.Ann)).toBe(12);
  }, 60_000);

  it("the same when the stroke is rubbed out on the card itself", async () => {
    const f = await tournament("rubbed", [["Ann", 15]], NET);
    expect(await saveScorecard(f.stageId, f.ids.Ann, oneStroke)).toMatchObject({ ok: true });
    expect(await saveScorecard(f.stageId, f.ids.Ann, blank)).toMatchObject({ ok: true });
    await to12(f.ids.Ann);
    expect(await plays(f, f.ids.Ann)).toBe(12);
  }, 60_000);

  it("and in a net match, when the match is cleared", async () => {
    const f = await tournament("match", [["Ann", 15], ["Ben", 20]], { ...SINGLES, scoringBasis: "net" });
    const m = await prisma.match.create({ data: { eventId: f.eventId, stageId: f.stageId, groupId: f.groupId, round: 1, playerAId: f.ids.Ann, playerBId: f.ids.Ben } });
    await saveMatchScorecard(m.id, "A", oneStroke);
    const frozen = () => prisma.roundHandicap.count({ where: { stageId: f.stageId, frozen: { not: null } } });
    expect(await frozen()).toBe(2);
    expect(await clearMatch(m.id, undefined, undefined, "", { A: [oneStroke], B: [] })).toMatchObject({ ok: true });
    expect(await frozen()).toBe(0);
  }, 60_000);

  it("and on a side's one card, when its only stroke is rubbed out", async () => {
    const f = await tournament("side", [["Ann", 15], ["Ben", 20]], { type: "Stroke Play Round", format: "Foursomes", scoringBasis: "net" });
    const team = await prisma.team.create({ data: { eventId: f.eventId, name: `${TAG} side`, members: { create: [{ playerId: f.ids.Ann, position: 0 }, { playerId: f.ids.Ben, position: 1 }] } } });
    const card = { eventId: f.eventId, round: { id: f.stageId, format: "Foursomes" }, matchId: "", teamId: team.id, playerId: "", holes: 18, firstHole: 1, over: null, byPlayer: false };
    const frozen = () => prisma.roundHandicap.count({ where: { stageId: f.stageId, frozen: { not: null } } });
    expect(await writeTeamCard({ ...card, strokes: oneStroke })).toMatchObject({ ok: true });
    expect(await frozen(), "CONTROL: a card is in, so the round is frozen").toBe(2);
    expect(await writeTeamCard({ ...card, strokes: blank })).toMatchObject({ ok: true });
    expect(await frozen()).toBe(0);
  }, 60_000);

  it("CONTROL: while one card is left, the round keeps what it was played off", async () => {
    const f = await tournament("kept", [["Ann", 15], ["Ben", 20]], NET);
    for (const who of ["Ann", "Ben"]) expect(await saveScorecard(f.stageId, f.ids[who], oneStroke)).toMatchObject({ ok: true });
    await to12(f.ids.Ann);
    expect(await clearRoundScores(f.stageId, [f.ids.Ann])).toMatchObject({ ok: true });
    expect(await plays(f, f.ids.Ann)).toBe(15);
    expect(await handicapsFollowAgain(f.eventId, f.stageId)).toBe(false);
    expect(await freezeRoundHandicaps(f.eventId, f.stageId), "nobody was released").toBe(0);
  }, 60_000);
});

/**
 * COMPLETING ENDS A SUSPENSION (Golf's ruling 4, 28 Dec 2026). Worked from Rule 5.7: a suspension stops play that is to be
 * resumed; a competition whose result is final has no play to resume, so it is not suspended, nobody is told to play on,
 * and reopening it to correct a card does not bring the storm back.
 */
describe("ruling 4: a completed tournament is not suspended, and reopening does not bring the suspension back", () => {
  const stored = (eventId: string) =>
    prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { status: true, playSuspendedAt: true, playSuspendedNote: true } });
  const playLines = async (eventId: string) =>
    (await prisma.auditLog.findMany({ where: { eventId, action: { startsWith: "play-" } }, orderBy: { createdAt: "asc" }, select: { action: true, detail: true } }));
  const suspendedNow = async (eventId: string) => (await tournamentStatusNow(eventId))!.facts.playSuspended;

  it("live and suspended, then completed: the suspension ends in that write, with one line and no Play resumed; reopened, still not suspended", async () => {
    const f = await medal("stopped");
    await prisma.event.update({ where: { id: f.eventId }, data: { playSuspendedAt: new Date(), playSuspendedNote: "zz lightning" } });
    // CONTROL: while live it IS suspended, by both readings.
    expect(await suspendedNow(f.eventId), "CONTROL: the machine").toBe(true);
    expect(playStatusOf(await stored(f.eventId)), "CONTROL: the banner").toEqual({ suspended: true, note: "zz lightning" });

    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect(await stored(f.eventId)).toEqual({ status: "completed", playSuspendedAt: null, playSuspendedNote: "" });
    expect(await suspendedNow(f.eventId)).toBe(false);
    expect(await playLines(f.eventId), "the record").toEqual([{ action: "play-suspension-ended", detail: "Suspension ended: the tournament was completed" }]);

    expect(await setEventStatus(f.eventId, "live")).toEqual({ ok: true });
    expect(await stored(f.eventId)).toEqual({ status: "live", playSuspendedAt: null, playSuspendedNote: "" });
    expect(await suspendedNow(f.eventId), "reopening brought the suspension back").toBe(false);
    expect((await playLines(f.eventId)).map((l) => l.action), "nobody was told to play on").toEqual(["play-suspension-ended"]);
  }, 60_000);

  it("completed before this day with a suspension still stored: read as not suspended, and cleared without a line when reopened", async () => {
    const f = await medal("old");
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    await prisma.event.update({ where: { id: f.eventId }, data: { playSuspendedAt: new Date(), playSuspendedNote: "zz lightning" } });
    expect(await suspendedNow(f.eventId), "the machine reads the column by itself").toBe(false);
    expect(playStatusOf(await stored(f.eventId)), "the banner reads the column by itself").toEqual({ suspended: false, note: "" });

    expect(await setEventStatus(f.eventId, "live")).toEqual({ ok: true });
    expect(await stored(f.eventId)).toEqual({ status: "live", playSuspendedAt: null, playSuspendedNote: "" });
    expect(await suspendedNow(f.eventId)).toBe(false);
    expect(await playLines(f.eventId), "a suspension that ended at completion was recorded as ending now").toEqual([]);
  }, 60_000);

  it("CONTROL: completing a tournament that was never suspended leaves no suspension line", async () => {
    const f = await medal("calm");
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect(await playLines(f.eventId)).toEqual([]);
  }, 60_000);
});

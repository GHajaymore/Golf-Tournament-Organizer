import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A PLAY-OFF FOR FIRST, AND A PAIR'S TITLE, ON REAL ROWS (rulings 1 and F5, 14 Dec 2026). The real presses; every figure
 * worked by hand, par 72, everybody scratch:
 *
 *   FLIGHT A  Ann 36 and 36, Bea 37 and 35: both 72, and Bea's last nine of 35 is the better. Ann won the play-off.
 *   FLIGHT B  Cat 37 and 37, Dot 38 and 36: both 74, and Dot's last nine of 36 is the better. Cat won theirs.
 *   Overall it was Bea, Ann, Dot, Cat. After both: Ann, Bea, Dot, Cat, for Cat's play-off was for her flight.
 *   A FOURSOMES  Ann and Cat 36 and 36, Bea and Dot 37 and 35: both 72, and Bea and Dot's last nine of 35 is the better.
 *   Ann and Cat won the play-off, so each of them is first, and Bea and Dot, two players behind two, are third.
 *
 *   npx vitest run --config vitest.audit.config.ts a-play-off-for-first-on-real-rows
 */
let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { settleFirstPlace } = await import("@/app/actions/first-place");
const { setEventStatus, setPrizeWinner } = await import("@/app/actions/tournament");
const { confirmChampion } = await import("@/app/actions/roster");
const { championSuggestions, honoursBoard } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { flightStandings } = await import("@/lib/services/me");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport } = await import("@/lib/services/event-report");
const { loadEventState } = await import("@/lib/services/tournament");

const prisma = new PrismaClient();
const TAG = "zz-first-place";
const PEOPLE = ["Ann", "Bea", "Cat", "Dot"] as const;
type Who = (typeof PEOPLE)[number];
let orgId = "";
const members = {} as Record<Who, string>;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } } })).id;
  for (const who of PEOPLE) members[who] = (await prisma.member.create({ data: { organizationId: orgId, name: `${TAG} ${who}`, email: `${TAG}-${who}@example.invalid`.toLowerCase() } })).id;
}, 60_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

/** Nine holes of 4 with the first changed: 35 is a 3 there, 38 a 6. */
const nine = (n: number) => [n - 32, ...new Array(8).fill(4)];
const round = (out: number, back: number) => JSON.stringify([...nine(out), ...nine(back)]);

async function tournament(label: string, format: string) {
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${label}`, status: "live", launchedAt: new Date(), dates: "2026", format: "stroke", course: "", city: "", address: "", regDeadline: "",
      shareToken: `${TAG}-${label}-${Date.now()}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const [a, b] = [0, 1].map((position) => prisma.group.create({ data: { eventId: event.id, name: "AB"[position], position } }));
  const groups = [(await a).id, (await b).id];
  const id = {} as Record<Who, string>;
  for (const [i, who] of PEOPLE.entries()) {
    id[who] = (
      await prisma.player.create({
        data: { eventId: event.id, groupId: groups[i < 2 ? 0 : 1], memberId: members[who], name: `${TAG} ${who}`, email: `${TAG}-${label}-${i}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 },
      })
    ).id;
  }
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format, holes: 18, description: "Round 1", scoringBasis: "gross", handicapAllowance: 100, closedAt: new Date() },
  });
  session = { eventId: event.id, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  const name = (playerId: string) => PEOPLE.find((w) => id[w] === playerId) ?? "?";
  return { eventId: event.id, stageId: stage.id, groups, id, name };
}

async function medal(label: string) {
  const f = await tournament(label, "Stroke Play");
  for (const [who, out, back] of [["Ann", 36, 36], ["Bea", 37, 35], ["Cat", 37, 37], ["Dot", 38, 36]] as const)
    await prisma.scorecard.create({ data: { eventId: f.eventId, stageId: f.stageId, playerId: f.id[who], strokes: round(out, back), status: "approved" } });
  const board = async () => (await liveBoard(f.eventId))!.rows.map((r) => `${r.rank} ${f.name(r.id)}`);
  const flights = async () => flightStandings((await loadEventState(f.eventId))!).map((g) => g.rows.map((r) => `${r.rank} ${f.name(r.id)}`).join(", "));
  const won = (who: Who | "", groupId = "", endedAt = "") => settleFirstPlace([{ groupId, winnerId: who ? f.id[who] : "", endedAt }]);
  return { ...f, board, flights, won };
}
const trail = async (eventId: string, action: string) => (await prisma.auditLog.findMany({ where: { eventId, action }, orderBy: { createdAt: "asc" } })).map((l) => l.detail);

describe("a play-off for first, on real rows", () => {
  it("the tournament's and one flight's, said at the same moment on two phones: both are kept, and every reader follows", async () => {
    const f = await medal("medal");
    expect([await f.board(), await f.flights()], "CONTROL: countback").toEqual([["1 Bea", "2 Ann", "3 Dot", "4 Cat"], ["1 Bea, 2 Ann", "1 Dot, 2 Cat"]]);

    expect(await Promise.all([f.won("Ann", "", "2nd extra hole"), f.won("Cat", f.groups[1])])).toEqual([{ ok: true }, { ok: true }]);
    expect([await f.board(), await f.flights()]).toEqual([["1 Ann", "2 Bea", "3 Dot", "4 Cat"], ["1 Ann, 2 Bea", "1 Cat, 2 Dot"]]);
    expect((await trail(f.eventId, "first-place.play-off")).sort()).toEqual([
      `First place: ${TAG} Ann won the play-off (${TAG} Bea led on countback).`,
      `Flight B: ${TAG} Cat won the play-off (${TAG} Dot led on countback).`,
    ]);

    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect((await finishOrderFor(f.eventId))!.finishers.map((p) => [PEOPLE.find((w) => members[w] === p.memberId), p.rank])).toEqual([["Ann", 1], ["Bea", 2], ["Dot", 3], ["Cat", 4]]);
    expect(await confirmChampion(f.eventId)).toEqual({ ok: true, championName: `${TAG} Ann` });
    expect((await honoursBoard(orgId)).flatMap((y) => y.entries).find((e) => e.eventId === f.eventId)).toMatchObject({ championName: `${TAG} Ann`, note: "Won the play-off at the 2nd extra hole" });
    // Final: it goes through Reopen, like every result.
    expect(await f.won("")).toMatchObject({ ok: false });
    expect(await f.board()).toEqual(["1 Ann", "2 Bea", "3 Dot", "4 Cat"]);
  }, 90_000);

  it("the winner's prize given on the countback goes back to be confirmed, and Cat's is left alone", async () => {
    const f = await medal("prizes");
    const prize = async (position: number, category: string, who: Who) => {
      const { id } = await prisma.prize.create({ data: { eventId: f.eventId, position, category, amount: 50 } });
      expect(await setPrizeWinner(id, f.id[who])).toEqual({ ok: true });
      return id;
    };
    const winner = await prize(1, "Winner", "Bea");
    const pin = await prize(2, "Nearest the pin, hole 7", "Ann");
    const third = await prize(3, "Third", "Cat");
    expect(await f.won("Ann")).toEqual({ ok: true });
    const holders = async () => Promise.all([winner, pin, third].map(async (id) => (await prisma.prize.findUniqueOrThrow({ where: { id } })).winnerId));
    expect(await holders()).toEqual([null, f.id.Ann, f.id.Cat]);
    expect(await trail(f.eventId, "prize.confirm-again")).toEqual([`Winner: ${f.id.Bea}, until the play-off result was recorded. Confirm the winner again.`]);
  }, 60_000);

  it("Bea's card corrected to 73: the play-off drops out, and Ann has won by a stroke", async () => {
    const f = await medal("corrected");
    expect(await f.won("Bea")).toEqual({ ok: true });
    await prisma.scorecard.updateMany({ where: { stageId: f.stageId, playerId: f.id.Bea }, data: { strokes: round(37, 36) } });
    expect(await f.board()).toEqual(["1 Ann", "2 Bea", "3 Dot", "4 Cat"]);
    expect((await liveBoard(f.eventId))!.totalNote).toBe("");
  }, 60_000);
});

describe("a foursomes, on real rows", () => {
  async function foursomes(label: string, cards: Array<[[Who, Who], number, number]>) {
    const f = await tournament(label, "Foursomes");
    for (const [i, [members_, out, back]] of cards.entries()) {
      const team = await prisma.team.create({ data: { eventId: f.eventId, stageId: f.stageId, name: members_.map((w) => `${TAG} ${w}`).join(" / "), seed: i + 1 } });
      for (const [position, w] of members_.entries()) await prisma.teamMember.create({ data: { teamId: team.id, playerId: f.id[w], position } });
      await prisma.teamScorecard.create({ data: { eventId: f.eventId, stageId: f.stageId, teamId: team.id, playerId: "", strokes: round(out, back) } });
    }
    return f;
  }

  it("the pair goes on the board by their names, and each of them takes the same points", async () => {
    const f = await foursomes("foursomes", [[["Ann", "Cat"], 36, 36], [["Bea", "Dot"], 36, 34]]);
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    const pending = (await championSuggestions(orgId)).find((p) => p.eventId === f.eventId)!;
    expect(pending.suggestion).toMatchObject({ ok: true, playerId: "", name: `${TAG} Bea & ${TAG} Dot`, side: { figure: "70 gross" } });
    expect(await confirmChampion(f.eventId)).toEqual({ ok: true, championName: `${TAG} Bea & ${TAG} Dot` });
    expect((await finishOrderFor(f.eventId))!.finishers.map((p) => [PEOPLE.find((w) => members[w] === p.memberId), p.rank]).sort()).toEqual([["Ann", 3], ["Bea", 1], ["Cat", 3], ["Dot", 1]]);
  }, 60_000);

  it("two pairs level: the play-off is said as two players' is, and the board, the season, the honours and a prize follow", async () => {
    const f = await foursomes("pairs-play-off", [[["Ann", "Cat"], 36, 36], [["Bea", "Dot"], 37, 35]]);
    const board = async () => (await liveBoard(f.eventId))!.teamRows.map((r) => `${r.place} ${r.memberIds.map(f.name).join("+")}`);
    expect(await board(), "CONTROL: countback").toEqual(["1 Bea+Dot", "2 Ann+Cat"]);
    const prize = await prisma.prize.create({ data: { eventId: f.eventId, position: 1, category: "Winner", amount: 50 } });
    expect(await setPrizeWinner(prize.id, f.id.Dot)).toEqual({ ok: true });

    const pair = [f.id.Ann, f.id.Cat].sort().join("|");
    expect(await settleFirstPlace([{ groupId: "", winnerId: f.id.Ann, endedAt: "" }]), "one of the two is not the side").toMatchObject({ ok: false });
    expect(await settleFirstPlace([{ groupId: "", winnerId: pair, endedAt: "19th" }])).toEqual({ ok: true });
    expect(await board()).toEqual(["1 Ann+Cat", "2 Bea+Dot"]);
    expect((await liveBoard(f.eventId))!.totalNote).toBe(`${TAG} Ann & ${TAG} Cat won the play-off for first.`);
    expect((await prisma.prize.findUniqueOrThrow({ where: { id: prize.id } })).winnerId, "Dot's prize was given on the countback").toBeNull();
    expect(await trail(f.eventId, "first-place.play-off")).toEqual([`First place: ${TAG} Ann & ${TAG} Cat won the play-off (${TAG} Bea & ${TAG} Dot led on countback).`]);

    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    expect((await finishOrderFor(f.eventId))!.finishers.map((p) => [PEOPLE.find((w) => members[w] === p.memberId), p.rank]).sort()).toEqual([["Ann", 1], ["Bea", 3], ["Cat", 1], ["Dot", 3]]);
    expect(await confirmChampion(f.eventId)).toEqual({ ok: true, championName: `${TAG} Ann & ${TAG} Cat` });
    expect((await honoursBoard(orgId)).flatMap((y) => y.entries).find((e) => e.eventId === f.eventId)).toMatchObject({ note: "Won the play-off at the 19th" });
    const r = (await eventReport(f.eventId))!;
    expect(r.lead[0].lines.map((l) => [l.place, l.names.join(), l.how])).toEqual([
      ["Winner", expect.stringContaining(`${TAG} Ann`), "won the play-off at the 19th"],
      ["Second", expect.stringContaining(`${TAG} Bea`), "lost the play-off"],
    ]);
  }, 90_000);
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * VIEWING A DEMO PAGE CATCHES THE DEMO UP — THE DEMO ONLY, ONCE PER INTERVAL — AGAINST REAL ROWS
 * (2026-12-08; docs/claude/demo-club.md).
 *
 * A public page view now writes to the database (`services/demo-catch-up.ts`), so what keeps it safe is
 * held here on real rows, each with its control:
 *
 *   the demo only   a demo-flagged zz- club is played up to the minute; a NON-demo zz- club that carries
 *                   a demo's name and its medal's board token, with a card already on it, is never
 *                   written — asked at the writer, so it holds whatever the caller passes
 *   once a window   a second view inside the interval writes nothing although holes are due by then;
 *                   the first view after the interval writes exactly those holes; half an hour of
 *                   views every 20 s wins the claim once per interval; a far-future row is taken over
 *   concurrency     five views at the same instant: one runs, four are refused (the one-statement claim)
 *   never idle      on the app's own board reader, at every hour a visitor came (the first view of a new
 *                   day included), somebody has played a hole and nobody's round is complete for all
 *
 * The rule and the idempotence without a database: `demo-catch-up.test.ts`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-demo-club-catch-up.audit.test.ts
 */
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

import { buildDemoClub } from "@/lib/services/demo-club";
import { catchUpDemoReplay, claimDemoCatchUp } from "@/lib/services/demo-catch-up";
import { DEMO_CATCH_UP_EVERY_MINUTES, demoCatchUpKey } from "@/lib/domain/demo-catch-up";
import { demoClubName, demoShareTokens } from "@/lib/domain/demo-club";
import { liveBoard } from "@/lib/services/live-board";
import { removeDemoClub, demoTestMark } from "../../../e2e/demo-fixture.mjs";

const prisma = new PrismaClient();
const MARK = `${demoTestMark()}-catchup`;
/** A mark whose demo name and board token are held by a club WITHOUT the demo flag. */
const NOT_DEMO = `${MARK}-notdemo`;
/** A mark with no club at all: its claim is asked and nothing can be played. */
const CLAIM_ONLY = `${MARK}-claim`;
const ZONE = "America/New_York";
const NOT_DEMO_STROKES = [4, 5, 4, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];

/** An instant by the demo club's wall clock, on a Wednesday years ahead (New York is UTC-4 then). */
function atClub(hhmmss: string, day = "2031-03-12"): Date {
  return new Date(`${day}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}-04:00`);
}
/** The same, from minutes after the club's midnight. */
function atMinute(m: number, day = "2031-03-12"): Date {
  return atClub(`${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`, day);
}

/**
 * The holes due at a minute of the club's day, worked here from the rule, not by asking the app: the day
 * is stretched over the round (midnight = 8:14, the first group's first hole; 23:59 = 15:41, a minute
 * before the 11:30 group's last), eight threes off 8:00 to 11:30, a hole every fourteen minutes.
 */
function holesAt(clubMinute: number): number {
  const round = 494 + Math.floor((clubMinute * (941 - 494 + 1)) / 1440);
  let holes = 0;
  for (let g = 0; g < 8; g += 1) holes += 3 * Math.max(0, Math.min(18, Math.floor((round - (480 + 30 * g)) / 14)));
  return holes;
}
/** From nine o'clock, the first minute whose next minute brings a hole: the views below straddle it. */
const R = (() => {
  for (let m = 9 * 60; m < 23 * 60; m += 1) if (holesAt(m + 1) > holesAt(m)) return m;
  throw new Error("no hole falls due in the day: the rule above is wrong");
})();

let demoEventId = "";
const notDemo = { orgId: "", eventId: "", stageId: "", cardId: "" };

async function cleanup() {
  await removeDemoClub(prisma, MARK);
  // By the mark: the control club's name starts with it (the demo's does too, and `removeDemoClub` took that one).
  const orgs = await prisma.organization.findMany({ where: { name: { startsWith: MARK }, isDemo: false }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  await prisma.rateLimitHit.deleteMany({ where: { key: { in: [demoCatchUpKey(MARK), demoCatchUpKey(NOT_DEMO), demoCatchUpKey(CLAIM_ONLY)] } } });
}

beforeAll(async () => {
  await cleanup();
  // The demo, built at seven in the morning at the club: nobody off, no cards.
  const built = await buildDemoClub({ mark: MARK, at: atClub("07:00") });
  expect(built.ok, JSON.stringify(built)).toBe(true);
  demoEventId = (await prisma.event.findUniqueOrThrow({ where: { shareToken: demoShareTokens(MARK).today }, select: { id: true } })).id;

  // The control: a club that is NOT the demo, holding a demo's name and its medal's board token, with a
  // round dated yesterday and a card on it — everything a writer that forgot to ask `isDemo` would reset.
  const org = await prisma.organization.create({ data: { name: demoClubName(NOT_DEMO), kind: "club", timeZone: ZONE, isDemo: false } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id, name: "zz catch-up control medal", dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: demoShareTokens(NOT_DEMO).today, status: "live", startOn: "2031-03-11", endOn: "2031-03-11",
    },
  });
  const players = [];
  for (const [seed, name] of ["zz Ottoline Brack", "zz Perrin Quaye", "zz Selwyn Tarrow"].entries()) {
    players.push(await prisma.player.create({ data: { eventId: event.id, name, handicap: 12, seed: seed + 1, status: "confirmed" } }));
  }
  const stage = await prisma.stage.create({
    data: { eventId: event.id, position: 0, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", holes: 18, nine: "full", playedOn: "2031-03-11" },
  });
  const card = await prisma.scorecard.create({
    data: { eventId: event.id, stageId: stage.id, playerId: players[0].id, strokes: JSON.stringify(NOT_DEMO_STROKES) },
  });
  Object.assign(notDemo, { orgId: org.id, eventId: event.id, stageId: stage.id, cardId: card.id });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function demoHoles() {
  const cards = await prisma.scorecard.findMany({ where: { eventId: demoEventId }, select: { strokes: true } });
  return cards.reduce((n, c) => n + (JSON.parse(c.strokes) as (number | null)[]).filter((s) => typeof s === "number").length, 0);
}

async function notDemoUntouched() {
  const cards = await prisma.scorecard.findMany({ where: { eventId: notDemo.eventId } });
  expect(cards.map((c) => c.id), "the non-demo club's cards were cleared or added to").toEqual([notDemo.cardId]);
  expect(JSON.parse(cards[0].strokes), "the non-demo club's card was rewritten").toEqual(NOT_DEMO_STROKES);
  const stage = await prisma.stage.findUniqueOrThrow({ where: { id: notDemo.stageId } });
  expect(stage.playedOn, "the non-demo club's round was re-dated").toBe("2031-03-11");
  const event = await prisma.event.findUniqueOrThrow({ where: { id: notDemo.eventId } });
  expect([event.startOn, event.endOn], "the non-demo club's tournament was re-dated").toEqual(["2031-03-11", "2031-03-11"]);
}

describe("a view catches up the demo, and only the demo", () => {
  it("plays the demo-flagged club up to the minute, and never writes the club without the flag", async () => {
    // Built at seven: the round already under way to that minute.
    expect(await demoHoles()).toBe(holesAt(7 * 60));

    const demo = await catchUpDemoReplay({ mark: MARK, at: atMinute(R) });
    expect(demo, JSON.stringify(demo)).toMatchObject({ ran: true, replay: { ok: true, reset: false } });
    expect(holesAt(R)).toBeGreaterThan(holesAt(7 * 60));
    expect(await demoHoles()).toBe(holesAt(R));

    // The same view for the mark whose name and board token a non-demo club holds: the claim is taken
    // (it is the caller's), and the WRITER finds no demo, so nothing of that club is written.
    const control = await catchUpDemoReplay({ mark: NOT_DEMO, at: atMinute(R) });
    expect(control).toEqual({ ran: true, replay: { ok: false, reason: "no demo" } });
    await notDemoUntouched();
  });
});

describe("a view catches up at most once an interval", () => {
  it("a second view inside the interval writes nothing, though holes are due; the next interval writes them", async () => {
    // The clock times below are chosen for a two-minute interval.
    expect(DEMO_CATCH_UP_EVERY_MINUTES).toBe(2);
    const before = await prisma.scorecard.findMany({ where: { eventId: demoEventId }, select: { id: true, strokes: true, status: true }, orderBy: { id: "asc" } });

    // A minute after the first view a hole has fallen due (that is how R was chosen), and it is not
    // written: the first view holds the claim for two minutes.
    expect(holesAt(R + 1)).toBeGreaterThan(holesAt(R));
    const inside = await catchUpDemoReplay({ mark: MARK, at: atMinute(R + 1) });
    expect(inside).toEqual({ ran: false, why: "claimed recently" });
    const after = await prisma.scorecard.findMany({ where: { eventId: demoEventId }, select: { id: true, strokes: true, status: true }, orderBy: { id: "asc" } });
    expect(after, "a view inside the interval wrote to the demo").toEqual(before);

    // The interval passed: exactly the holes played since the first view.
    const next = await catchUpDemoReplay({ mark: MARK, at: atMinute(R + 2) });
    expect(next).toMatchObject({ ran: true, replay: { ok: true, holesWritten: holesAt(R + 2) - holesAt(R) } });
    expect(await demoHoles()).toBe(holesAt(R + 2));
    await notDemoUntouched();
  });

  it("a view every twenty seconds for half an hour takes the claim once per interval, and a bad row does not shut it", async () => {
    // The claim alone, under a mark that has no demo: nothing is played, only the statement is asked.
    const mark = CLAIM_ONLY;
    const start = atClub("15:00");
    let won = 0;
    for (let s = 0; s < 30 * 60; s += 20) {
      if (await claimDemoCatchUp(mark, new Date(start.getTime() + s * 1000))) won += 1;
    }
    expect(won).toBe(30 / DEMO_CATCH_UP_EVERY_MINUTES);

    // A row that expires a day ahead (a clock far ahead, a hand edit) is taken over, not obeyed.
    await prisma.rateLimitHit.update({ where: { key: demoCatchUpKey(mark) }, data: { expiresAt: atClub("16:00", "2031-03-13") } });
    expect(await claimDemoCatchUp(mark, atClub("16:00"))).toBe(true);
    expect(await claimDemoCatchUp(mark, atClub("16:01")), "and then it holds again").toBe(false);
  });

  it("five views at the same instant: one plays the demo, four are refused", async () => {
    const at = atMinute(R + 10);
    const results = await Promise.all(Array.from({ length: 5 }, () => catchUpDemoReplay({ mark: MARK, at })));
    expect(results.filter((r) => r.ran), JSON.stringify(results)).toHaveLength(1);
    expect(results.filter((r) => !r.ran && r.why === "claimed recently")).toHaveLength(4);
    const row = await prisma.rateLimitHit.findUniqueOrThrow({ where: { key: demoCatchUpKey(MARK) } });
    expect(row.expiresAt.toISOString(), "the claim expires an interval after the view, in UTC").toBe(
      new Date(at.getTime() + DEMO_CATCH_UP_EVERY_MINUTES * 60_000).toISOString(),
    );
  });
});

describe("the demo's board, on the app's own reader, is never 'Live' with nobody started", () => {
  it("at every hour a visitor might come, the next day included, somebody has played and somebody is out", async () => {
    // 7 Dec: 19:37 and 20:15 ET read Live, "updated just now", all 24 "not started". The first of
    // these is the first view of a NEW day at the club: the medal starts again and has a hole in at once.
    const visits = [0, 3 * 60, 8 * 60 + 5, 12 * 60, 19 * 60 + 37, 20 * 60 + 15, 23 * 60 + 59];
    for (const m of visits) {
      const at = atMinute(m, "2031-03-13");
      const view = await catchUpDemoReplay({ mark: MARK, at });
      expect(view, `the view at minute ${m}`).toMatchObject({ ran: true, replay: { ok: true, day: "2031-03-13" } });
      const board = await liveBoard(demoEventId);
      const thru = (board?.rows ?? []).map((r) => r.thru ?? 0);
      expect(thru.some((t) => t > 0), `minute ${m}: Live with nobody started`).toBe(true);
      expect(board?.allIn, `minute ${m}: everybody in, no round in progress`).toBe(false);
      expect(await demoHoles(), `minute ${m}`).toBe(holesAt(m));
    }
  });
});

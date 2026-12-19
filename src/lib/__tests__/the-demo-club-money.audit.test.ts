import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE DEMO CLUB'S MONEY, AGAINST REAL ROWS (Ajay, 2026-12-08: "yes add money to the demo club";
 * docs/claude/demo-club.md, docs/claude/money.md).
 *
 * The demo is built by the owner's own function (`buildDemoClub`) under this file's `zz-demo` mark and taken down in
 * a `finally`. Every figure asserted here is read through the app's own money readers, never worked out by this file
 * and never typed into the demo:
 *
 *   it adds up      on the finished championship every player's net comes to zero across the field, the fewest
 *                   payments clear every one of them, and each part (skins, contests, the field's and the groups'
 *                   side games, the shared costs) is there and balances on its own
 *   one answer      the public report's settle-up IS the ledger's, line for line
 *   final only      the medal playing now carries stakes and no amount: the skins pot is provisional, the ledger
 *                   moves nobody, the report holds its side games back, the live board and its contest name nobody
 *                   — and, as the CONTROL, the finished event at the same instant shows all of it
 *   the replay      a new day re-derives the same money; a demo built without money is given it once, never twice
 *   the demo only   the writer refuses a tournament that is not the demo's, and writes nothing
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/the-demo-club-money.audit.test.ts
 */

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { advanceDemoReplay, buildDemoClub } from "@/lib/services/demo-club";
import { DEMO_MONEY_NOT_DEMO, offerDemoMoney } from "@/lib/services/demo-money";
import { DEMO_FIELD, demoShareTokens } from "@/lib/domain/demo-club";
import { DEMO_MONEY } from "@/lib/domain/demo-money";
import { moneyFor, sidePotOutcomes } from "@/lib/services/expenses";
import { skinsPotFor } from "@/lib/services/skins-pot";
import { eventReport } from "@/lib/services/event-report";
import { contestBoard } from "@/lib/services/contest-board";
import { liveBoard } from "@/lib/services/live-board";
import { formattingForEvent } from "@/lib/services/organization";
import { formatMoney } from "@/lib/domain/locale";
import { EventReport } from "@/components/EventReport";
import { removeDemoClub, demoTestMark } from "../../../e2e/demo-fixture.mjs";

const prisma = new PrismaClient();
const MARK = `${demoTestMark()}-money`;
const REAL = `${MARK} real`;
const STAFF = { kind: "staff" as const, email: `${MARK}-staff@example.invalid` };
/** An amount on a page: a dollar sign and a digit. */
const AMOUNT = /\$\d/;

/** An instant by the demo club's wall clock, on a Wednesday years ahead (New York is UTC-4 after 9 March 2031). */
function atClub(hhmm: string, day = "2031-03-12"): Date {
  return new Date(`${day}T${hhmm}:00-04:00`);
}

async function cleanup() {
  await removeDemoClub(prisma, MARK);
  const real = await prisma.organization.findMany({ where: { name: { startsWith: REAL } }, select: { id: true } });
  const ids = real.map((o) => o.id);
  await prisma.event.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.subscription.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
}

beforeAll(async () => {
  await cleanup();
  // 13:00 at the club: the first group is in, the last is on its 3rd hole.
  const built = await buildDemoClub({ mark: MARK, at: atClub("13:00") });
  if (!built.ok) throw new Error(built.error);
}, 180_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function demoEvent(which: "today" | "finished") {
  return prisma.event.findUniqueOrThrow({
    where: { shareToken: demoShareTokens(MARK)[which] },
    include: { stages: { orderBy: { position: "asc" } } },
  });
}

const total = (nets: ReadonlyArray<{ netCents: number }>) => nets.reduce((s, n) => s + n.netCents, 0);

/** The money rows a tournament carries, by kind. */
async function moneyRows(eventId: string) {
  const [pots, contests, games, costs] = await Promise.all([
    prisma.skinsPot.count({ where: { eventId } }),
    prisma.contest.count({ where: { eventId } }),
    prisma.sideGame.count({ where: { eventId } }),
    prisma.expense.count({ where: { eventId } }),
  ]);
  return { pots, contests, games, costs };
}

describe("the finished championship's money adds up to zero across the players", () => {
  it("every net sums to zero, and the fewest payments clear every one", async () => {
    const finished = await demoEvent("finished");
    const view = await moneyFor(finished.id, "");
    expect(view.standing.length, "the finished demo has no money on it").toBeGreaterThan(0);
    expect(total(view.standing), "the demo's money does not add up: somebody is owed money nobody owes").toBe(0);
    expect(view.transfers.length, "nobody pays anybody").toBeGreaterThan(0);
    for (const s of view.standing) {
      const paid = view.transfers.filter((t) => t.fromPlayerId === s.playerId).reduce((a, t) => a + t.cents, 0);
      const received = view.transfers.filter((t) => t.toPlayerId === s.playerId).reduce((a, t) => a + t.cents, 0);
      expect(s.netCents - received + paid, `${s.name} is not square once the payments are made`).toBe(0);
    }
    // Invented people only: every name in the ledger is one of the demo's own.
    const invented = new Set(DEMO_FIELD.map(([name]) => name));
    for (const s of view.standing) expect(invented.has(s.name), `${s.name} is not one of the demo's invented players`).toBe(true);
  });

  it("each part is there and balances on its own: skins, contests, the field's and the groups' side games, the costs", async () => {
    const finished = await demoEvent("finished");
    const [r1, r2] = finished.stages;
    const offer = DEMO_MONEY.finished;

    // The skins: everybody in, a whole pot, won, and settled.
    const skins = await skinsPotFor(finished.id, r2.id, true, "full", "");
    expect(skins?.entrantIds.length).toBe(DEMO_FIELD.length);
    expect(skins?.result?.provisional, "the finished round's skins are still provisional").toBe(false);
    expect(skins?.result?.potCents).toBe(offer.skins[0].buyInCents * DEMO_FIELD.length);
    expect(skins?.result?.claimedSkins ?? 0, "nobody won a skin").toBeGreaterThan(0);
    expect(total(skins?.result?.shares ?? []), "the skins pot does not add up").toBe(0);

    // The side games the cards settle: the field's twos and Group 1's birdie pot in round 1, Group 2's low net in round 2.
    const round1 = await sidePotOutcomes(finished.id, r1.id);
    const round2 = await sidePotOutcomes(finished.id, r2.id);
    const games = await prisma.sideGame.findMany({ where: { eventId: finished.id }, select: { id: true, kind: true, groupKey: true } });
    expect(games.map((g) => `${g.kind}:${g.groupKey}`).sort()).toEqual(["birdies:Group 1", "low-net:Group 2", "twos:"]);
    for (const g of games) {
      const outcome = round1.get(g.id) ?? round2.get(g.id);
      expect(outcome, `${g.kind} ${g.groupKey} has no result on a finished round`).toBeDefined();
      expect(total(outcome?.nets ?? []), `${g.kind} ${g.groupKey} does not add up`).toBe(0);
      // A group's game is among that group's three only; the field's is the field's.
      expect(outcome?.entrants).toBe(g.groupKey ? 3 : DEMO_FIELD.length);
    }
    const lowNet = games.find((g) => g.kind === "low-net");
    expect(round2.get(lowNet!.id)?.nets.some((n) => n.netCents > 0), "nobody won Group 2's low net").toBe(true);

    // The contests: a winner each, read off the cards, and a pot of the whole field's stakes.
    const view = await moneyFor(finished.id, "");
    expect(view.contests.map((c) => c.name).sort()).toEqual(["Closest to the pin, 3rd", "Long drive, 17th"]);
    for (const c of view.contests) {
      expect(c.decided, `${c.name} has no winner`).toBe(true);
      expect(c.potCents).toBe(200 * DEMO_FIELD.length);
    }

    // The shared costs: the entry fee, Group 1's cart and the dinner, each split exactly, each paid by one of the field.
    expect(view.expenses.map((e) => e.description).sort()).toEqual(["Cart, Group 1", "Dinner after the final round", "Entry fees, paid to the club"]);
    for (const e of view.expenses) {
      expect(e.shares.reduce((s, x) => s + x.cents, 0), `${e.description} is not split to the cent`).toBe(e.amountCents);
      expect(e.paidByName, `${e.description} has no payer`).not.toBe("");
    }
    expect(view.expenses.find((e) => e.description.startsWith("Cart"))?.shares).toHaveLength(3);
  });

  it("the public report's settle-up is the ledger's, line for line, with its costs and side games", async () => {
    const finished = await demoEvent("finished");
    const report = await eventReport(finished.id, { kind: "public" });
    const view = await moneyFor(finished.id, "");
    const f = await formattingForEvent(finished.id);
    expect(report?.moneyPending, "the finished report holds its side games back").toBe("");
    expect(report?.settleUp?.lines).toEqual(view.transfers.map((t) => ({ from: t.fromName, to: t.toName, amount: formatMoney(t.cents, f) })));
    expect(report?.costs?.lines.map((l) => l.what).sort()).toEqual(view.expenses.map((e) => e.description).sort());
    expect(report?.skins.length).toBe(1);
    expect(report?.onTheCourse.map((c) => c.what)).toEqual(expect.arrayContaining(["Closest to the pin, 3rd", "Long drive, 17th"]));
    const html = renderToStaticMarkup(createElement(EventReport, { report: report! }));
    for (const words of ["Side games", "Twos and contests", "Entry fees and costs", "Settle up", "Where everybody ends up"]) {
      expect(html, `the visitor's report has no "${words}"`).toContain(words);
    }
    expect(html).toMatch(AMOUNT);
    expect(html.toLowerCase(), "a demo page says bet").not.toMatch(/\bbets?\b|\bbetting\b/);
  });
});

describe("final only, never live: the medal playing now shows stakes and no amount", () => {
  it("its skins pot is provisional and its ledger moves nobody, while the finished event at the same instant settles", async () => {
    const today = await demoEvent("today");
    const pot = await skinsPotFor(today.id, today.stages[0].id, true, "full", "");
    expect(pot?.entrantIds.length, "the medal's pot has lost its stakes").toBe(DEMO_FIELD.length);
    expect(pot?.buyInCents).toBe(DEMO_MONEY.today.skins[0].buyInCents);
    expect(pot?.result?.provisional, "the medal's skins pot reads as settled with groups still out").toBe(true);
    expect(pot?.transfers).toEqual([]);

    const live = await moneyFor(today.id, "");
    expect(live.transfers, "the live medal's ledger tells somebody to pay").toEqual([]);
    expect(live.standing.every((s) => s.netCents === 0), "the live medal's ledger gives somebody money").toBe(true);

    // CONTROL: the same readers on the finished event, at the same instant, do pay.
    const finished = await demoEvent("finished");
    expect((await moneyFor(finished.id, "")).transfers.length).toBeGreaterThan(0);
  });

  it("its report holds its side games back, even the organizer's copy, and draws no amount", async () => {
    const today = await demoEvent("today");
    for (const audience of [{ kind: "public" as const }, STAFF]) {
      const report = await eventReport(today.id, audience);
      expect(report?.skins, `${audience.kind}: the live medal's report pays skins`).toEqual([]);
      expect(report?.settleUp, `${audience.kind}: the live medal's report has a settle-up`).toBeNull();
      expect(report?.moneyPending, `${audience.kind}: the live medal's report does not say its side games wait`).not.toBe("");
      const html = renderToStaticMarkup(createElement(EventReport, { report: report! }));
      expect(html, `${audience.kind}: the live medal's report draws an amount`).not.toMatch(AMOUNT);
    }
    // CONTROL: the organizer's copy of the finished report does draw amounts.
    const finished = await demoEvent("finished");
    const done = await eventReport(finished.id, STAFF);
    expect(renderToStaticMarkup(createElement(EventReport, { report: done! }))).toMatch(AMOUNT);
  });

  it("its live board carries no amount, and its contest names nobody", async () => {
    const today = await demoEvent("today");
    const board = await liveBoard(today.id);
    expect(board, "the medal has no board").not.toBeNull();
    expect(JSON.stringify(board), "the live board carries an amount").not.toMatch(AMOUNT);
    const contests = await contestBoard(today.id, today.stages[0].id);
    expect(contests.lines.map((l) => l.title).join(" ")).toContain("Closest to the pin");
    expect(contests.lines.flatMap((l) => l.winners), "a contest on the live medal has a winner").toEqual([]);
  });
});

describe("the replay keeps the money and re-derives it", () => {
  it("a new day leaves the finished money exactly as it was, and the medal's stakes in place", async () => {
    const finished = await demoEvent("finished");
    const before = (await moneyFor(finished.id, "")).standing;
    const r = await advanceDemoReplay({ mark: MARK, at: atClub("13:00", "2031-03-13") });
    expect(r.ok && r.reset, JSON.stringify(r)).toBe(true);
    expect((await moneyFor(finished.id, "")).standing, "the replay changed the finished money").toEqual(before);
    const today = await demoEvent("today");
    expect((await skinsPotFor(today.id, today.stages[0].id, true, "full", ""))?.entrantIds.length).toBe(DEMO_FIELD.length);
  });

  it("a demo built without money is given it on its next new day, the same money, and never twice", async () => {
    const finished = await demoEvent("finished");
    const today = await demoEvent("today");
    const before = (await moneyFor(finished.id, "")).standing;
    const rowsBefore = { finished: await moneyRows(finished.id), today: await moneyRows(today.id) };
    // As production's demo was before this: no money on either tournament.
    for (const id of [finished.id, today.id]) {
      await prisma.skinsPot.deleteMany({ where: { eventId: id } });
      await prisma.contest.deleteMany({ where: { eventId: id } });
      await prisma.sideGame.deleteMany({ where: { eventId: id } });
      await prisma.expense.deleteMany({ where: { eventId: id } });
    }
    expect((await moneyFor(finished.id, "")).transfers).toEqual([]);

    await advanceDemoReplay({ mark: MARK, at: atClub("13:00", "2031-03-14") });
    expect((await moneyFor(finished.id, "")).standing, "the money given back is not the money the build gives").toEqual(before);
    expect({ finished: await moneyRows(finished.id), today: await moneyRows(today.id) }).toEqual(rowsBefore);

    await advanceDemoReplay({ mark: MARK, at: atClub("13:00", "2031-03-15") });
    expect({ finished: await moneyRows(finished.id), today: await moneyRows(today.id) }, "a second new day doubled the money").toEqual(rowsBefore);
  });
});

describe("the writer writes only the demo's money", () => {
  it("refuses a real club's tournament and writes nothing; the demo's own is answered (CONTROL)", async () => {
    const org = await prisma.organization.create({ data: { name: `${REAL} club`, kind: "club", timeZone: "America/New_York" } });
    const event = await prisma.event.create({
      data: { organizationId: org.id, name: `${REAL} medal`, dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-real-medal` },
    });
    await expect(offerDemoMoney({ eventId: event.id, which: "finished" })).rejects.toThrow(DEMO_MONEY_NOT_DEMO);
    expect(await moneyRows(event.id)).toEqual({ pots: 0, contests: 0, games: 0, costs: 0 });
    const real = await prisma.event.findUniqueOrThrow({ where: { id: event.id }, select: { moneyMode: true, reportAmounts: true } });
    expect(real.moneyMode, "the refused write still changed the real tournament").toBe("");

    const finished = await demoEvent("finished");
    expect(await offerDemoMoney({ eventId: finished.id, which: "finished" })).toBe("already offered");
  });
});

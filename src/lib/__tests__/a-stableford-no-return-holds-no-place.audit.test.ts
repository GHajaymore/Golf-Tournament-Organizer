import "dotenv/config";
import { describe, it, expect, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A MULTI-ROUND STABLEFORD THE COMMITTEE MADE ONE COMPETITION: NO CARD FOR A CLOSED ROUND, NO TOTAL AND NO PLACE (B152-c), against real rows.
 *
 * The Golf Pro's ruling (Q1, 29 Nov 2026): Rule 21.1 makes the Stableford winner the player who completes ALL rounds with the
 * most points, as Rule 3.3a asks of strokes. A round never started is not a round of zero points (zero belongs to a HOLE that
 * was played), so EVERY player with no card at all for a closed round (a late entrant, ill on day one, a no-show) holds no
 * total, no place, cannot make the cut and cannot take an overall place. His own round results stand. A SHORT card stays
 * ranked on the points it holds. A SEASON, or an event nobody asked (`Event.standingsOver` ""), keeps its table. Never the kind word. Never a disqualification.
 *
 * Scratch handicaps, par 4 on every hole, so a card is its own arithmetic: eighteen pars are 36 points, eighteen bogeys 18,
 * eighteen birdies 54, twelve pars and six holes with no score are 24.
 *
 *   R1 (closed):  a 36   b 35 (one bogey)   c 34 (two)   d 18 (all bogeys)   e 0 (all sixes)    L no card
 *   R2:           a 18   b 18   c 18   d 18   e 18        L 54 (eighteen birdies: he wins Round 2 on its own)
 *   after R2:     a 54   b 53   c 52   d 36   e 18        L holds none. Summed with a 0 he would be 54, level with a for 1st.
 *   a cut to the top two into Round 3: a and b. With him counted: a and L (level on 54, "and ties"; b is third).
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-stableford-no-return-holds-no-place.audit.test.ts
 */

const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

import { createSession, setActiveEvent } from "@/lib/auth";
import { addStage, setRoundClosed } from "@/app/actions/tournament";
import { loadEventState, standingRows } from "@/lib/services/tournament";
import { prizeFieldFor } from "@/lib/services/prize-field";
import { closedRoundsMissedBy } from "@/lib/services/field-change";

const prisma = new PrismaClient();
const TAG = "zz-b152c";
const lower = TAG.toLowerCase();
const PARS = new Array(18).fill(4);
const all = (g: number): (number | null)[] => new Array(18).fill(g);
/** Pars with a bogey on each of the last `over` holes. */
const pars = (over: number): (number | null)[] => PARS.map((p, i) => (i >= 18 - over ? p + 1 : p));
const TWELVE_PARS: (number | null)[] = PARS.map((p, i) => (i < 12 ? p : null));

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: lower } } });
}
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

interface Built {
  eventId: string;
  stages: string[];
  id: Record<string, string>;
  admin: string;
}

/** Three rounds of Stableford (a cut to the top two into Round 3); `late` is who has no Round 1 card, `r1short` gives him twelve holes of it. */
async function build(opts: { name: string; standingsOver?: "" | "competition" | "season"; word?: string; withLate?: boolean; r1short?: boolean }): Promise<Built> {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${opts.name} club`, kind: "club" }, select: { id: true } });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${opts.name}`, organizationId: org.id, status: "live", format: "stroke", playKind: opts.word ?? "tournament", standingsOver: opts.standingsOver ?? "competition",
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${TAG}-${opts.name}-share`,
      customPars: JSON.stringify(PARS), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  const base = { eventId: ev.id, type: "Stroke Play Round", format: "Stableford", holes: 18, scoringBasis: "net" };
  const stages = [
    (await prisma.stage.create({ data: { ...base, position: 0, description: "Round 1" }, select: { id: true } })).id,
    (await prisma.stage.create({ data: { ...base, position: 1, description: "Round 2" }, select: { id: true } })).id,
    (await prisma.stage.create({ data: { ...base, position: 2, description: "Round 3", cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2 }, select: { id: true } })).id,
  ];
  const R1: Record<string, (number | null)[]> = { a: pars(0), b: pars(1), c: pars(2), d: all(5), e: all(6) };
  if (opts.withLate && opts.r1short) R1.L = TWELVE_PARS;
  const R2: Record<string, (number | null)[]> = { a: all(5), b: all(5), c: all(5), d: all(5), e: all(5) };
  if (opts.withLate) R2.L = all(3);
  const id: Record<string, string> = {};
  const who = [...Object.keys(R2)];
  for (const [i, n] of who.entries()) {
    id[n] = (await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} ${opts.name} ${n}`, email: `${lower}-${opts.name}-${n}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 0 }, select: { id: true } })).id;
    if (R1[n]) await prisma.scorecard.create({ data: { eventId: ev.id, stageId: stages[0], playerId: id[n], strokes: JSON.stringify(R1[n]), status: "approved" } });
    await prisma.scorecard.create({ data: { eventId: ev.id, stageId: stages[1], playerId: id[n], strokes: JSON.stringify(R2[n]), status: "approved" } });
  }
  const email = `${lower}-${opts.name}-admin@example.invalid`;
  const admin = (await prisma.user.create({ data: { email, name: `${TAG} admin`, password: "x:unusable", emailVerifiedAt: new Date() }, select: { id: true } })).id;
  await prisma.account.create({ data: { eventId: ev.id, name: `${TAG} admin`, email, role: "admin" } });
  return { eventId: ev.id, stages, id, admin };
}

const rowsOf = async (b: Built) => standingRows((await loadEventState(b.eventId))!);
const rowOf = async (b: Built, who: string) => (await rowsOf(b)).find((r) => r.id === b.id[who])!;
async function asAdmin(b: Built) {
  jar.clear();
  await createSession(b.admin);
  await setActiveEvent(b.eventId);
}

describe("a one-competition Stableford with a closed Round 1 (B152-c)", () => {
  it("a player with no Round 1 card holds no total and no place, and the five who played are placed by their points", async () => {
    await cleanup();
    const b = await build({ name: "plain", withLate: true });
    try {
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
      const late = await rowOf(b, "L");
      expect([late.ranked, late.rank, late.missedRound]).toEqual([false, 0, "Round 1"]);
      // By hand: a 54, b 53, c 52, d 36, e 18. He is on the sheet beneath them, never in the middle of them.
      const rows = await rowsOf(b);
      expect(rows.filter((r) => r.ranked).map((r) => [r.id, r.rank])).toEqual(["a", "b", "c", "d", "e"].map((n, i) => [b.id[n], i + 1]));
      expect(rows[rows.length - 1].id).toBe(b.id.L);
      // The overall prize is not his; the picker still lists him.
      const field = prizeFieldFor((await loadEventState(b.eventId))!, { step: "completed" });
      expect(field.players.find((p) => p.id === b.id.L)!.place).toBeNull();
      expect(field.players.find((p) => p.id === b.id.a)!.place).toBe(1);
      expect(field.players.some((p) => p.id === b.id.L)).toBe(true);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("a cut into Round 3 is the same with or without him, and he is not among who goes through", async () => {
    await cleanup();
    const withHim = await build({ name: "cut", withLate: true });
    const without = await build({ name: "cutwo", withLate: false });
    try {
      const through = async (b: Built, leftOut?: string) => {
        await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
        await asAdmin(b);
        // A player with no card for Round 1 is named and asked about before the cut leaves him out (H7 F1); one question, then the cut.
        if (leftOut) {
          expect(await setRoundClosed(b.stages[1], true)).toMatchObject({
            ok: false,
            needsUnsignedConfirm: true,
            error: expect.stringContaining(`${leftOut} has no full card for Round 1, so Round 2's cut leaves that player out.`),
          });
          expect(await prisma.scorecard.count({ where: { eventId: b.eventId, stageId: b.stages[2] } }), "nothing is cut before the answer").toBe(0);
        }
        expect(await setRoundClosed(b.stages[1], true, !!leftOut)).toEqual({ ok: true });
        const cards = await prisma.scorecard.findMany({ where: { eventId: b.eventId, stageId: b.stages[2] }, select: { playerId: true } });
        const names = Object.entries(b.id).filter(([, pid]) => cards.some((c) => c.playerId === pid)).map(([n]) => n);
        return names.sort();
      };
      // By hand: a 54 and b 53 are the top two of the five who completed the rounds.
      expect(await through(without)).toEqual(["a", "b"]);
      expect(await through(withHim, `${TAG} cut L`), "his 54 summed with 0 would tie a and bring him through").toEqual(["a", "b"]);
      const late = await rowOf(withHim, "L");
      expect([late.ranked, late.rank, late.missedRound]).toEqual([false, 0, "Round 1"]);
    } finally {
      await cleanup();
    }
  }, 90000);

  it("CONTROL: a SHORT card in Round 1 stays ranked on the points it holds (twelve pars are 24)", async () => {
    await cleanup();
    const b = await build({ name: "short", withLate: true, r1short: true });
    try {
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
      const late = await rowOf(b, "L");
      // 24 + 54 = 78 beats a's 54: he leads, because holes not played score nothing and the card counts.
      expect([late.ranked, late.rank, late.missedRound]).toEqual([true, 1, ""]);
      // B161 F-h: and Entries agrees with the board: a short Stableford card is a return, no round is named.
      expect((await closedRoundsMissedBy(b.eventId, [b.id.L])).get(b.id.L)).toEqual([]);
    } finally {
      await cleanup();
    }
  }, 60000);

  // CONTROLS for the Committee's answer (QA ruling of 30 Nov 2026): "season" and "" (never asked) keep the table, which is
  // what main did before B152-c. By hand: a 54 (36 + 18), L has Round 2 only: 54, so he is level with a for 1st.
  for (const answer of ["season", ""] as const) {
    it(`CONTROL: standingsOver "${answer}" keeps its table: the player with no card for a closed week stays in it on the weeks played`, async () => {
      await cleanup();
      const b = await build({ name: `kept${answer || "unasked"}`, withLate: true, standingsOver: answer });
      try {
        await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
        const late = await rowOf(b, "L");
        expect([late.ranked, late.missedRound], "a season ranks everybody who turned up at all, and names the round he missed").toEqual([true, "Round 1"]);
        expect(late.points, "his own Round 2 points are the total: no zero is added for a round he never started").toBe(54);
        expect(late.rank, "level with a on 54").toBe(1);
      } finally {
        await cleanup();
      }
    }, 60000);
  }

  it("THE WORD IS NOT THE RULE: kind 'league' with one competition is unranked, kind 'championship' with a season is ranked", async () => {
    await cleanup();
    const asLeague = await build({ name: "wordleague", withLate: true, word: "league", standingsOver: "competition" });
    const asChampionship = await build({ name: "wordchamp", withLate: true, word: "championship", standingsOver: "season" });
    try {
      for (const b of [asLeague, asChampionship]) await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
      expect((await rowOf(asLeague, "L")).ranked, "the answer decides, not the word league").toBe(false);
      expect((await rowOf(asChampionship, "L")).ranked, "the answer decides, not the word championship").toBe(true);
    } finally {
      await cleanup();
    }
  }, 90000);

  it("W2: the rounds each player missed are HIS own, so the question before placing him is true of him", async () => {
    await cleanup();
    const b = await build({ name: "missed", withLate: true });
    try {
      // Round 1 and Round 2 closed. L has no Round 1 card; the rest hold both; e has Round 1 but we take his Round 2 card away.
      await prisma.stage.updateMany({ where: { id: { in: [b.stages[0], b.stages[1]] } }, data: { closedAt: new Date() } });
      await prisma.scorecard.deleteMany({ where: { eventId: b.eventId, stageId: b.stages[1], playerId: b.id.e } });
      const missed = await closedRoundsMissedBy(b.eventId, [b.id.L, b.id.e, b.id.a]);
      expect([missed.get(b.id.L), missed.get(b.id.e), missed.get(b.id.a)]).toEqual([["Round 1"], ["Round 2"], []]);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("F-a: a card of ALL PICK-UPS (0 points on every hole) is a RETURN and keeps its place; no card at all is not", async () => {
    await cleanup();
    const b = await build({ name: "pickup", withLate: true });
    try {
      // `e`'s Round 1 is eighteen sixes on par 4 at scratch: net double bogey, the figure a Stableford pick-up is recorded as, 0 points a hole.
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { closedAt: new Date() } });
      const state = (await loadEventState(b.eventId))!;
      const e = state.strokeStandings.find((s) => s.player.id === b.id.e)!;
      const l = state.strokeStandings.find((s) => s.player.id === b.id.L)!;
      // e: 0 points in Round 1 + 18 in Round 2, thirty-six holes returned; ranked 5th of the five who returned a card.
      expect([e.points, e.thru, e.ranked, e.rank, e.missedRound]).toEqual([18, 36, true, 5, ""]);
      // L: no card at all in Round 1, so no total and no place.
      expect([l.ranked, l.rank, l.missedRound]).toEqual([false, 0, "Round 1"]);
      const missed = await closedRoundsMissedBy(b.eventId, [b.id.e, b.id.L]);
      expect([missed.get(b.id.e), missed.get(b.id.L)]).toEqual([[], ["Round 1"]]);
    } finally {
      await cleanup();
    }
  }, 60000);

  it("CONTROL (gate): a STROKE-play round added on a weekly cadence stores nothing, as on main; a Stableford one stores a season", async () => {
    await cleanup();
    const b = await build({ name: "gate", standingsOver: "" });
    try {
      await asAdmin(b);
      const weekly = { count: 2, startDate: "2031-05-06", intervalDays: 7 };
      expect(await addStage("Stroke Play Round", { ...weekly, format: "Stroke Play" })).toMatchObject({ id: expect.any(String) });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: b.eventId } })).standingsOver, "a stroke-play round was never asked about").toBe("");
      expect(await addStage("Stroke Play Round", { ...weekly, format: "Stableford" })).toMatchObject({ id: expect.any(String) });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: b.eventId } })).standingsOver).toBe("season");
    } finally {
      await cleanup();
    }
  }, 60000);

  it("a night of matches added to a medal a week later stores a season: the form asks it, for it says which of the two wins", async () => {
    await cleanup();
    const b = await build({ name: "mixed", standingsOver: "" });
    const answer = async () => (await prisma.event.findUniqueOrThrow({ where: { id: b.eventId } })).standingsOver;
    try {
      await asAdmin(b);
      // One medal on 6 May 2031, and no round of Stableford.
      await prisma.stage.deleteMany({ where: { eventId: b.eventId, id: { in: b.stages.slice(1) } } });
      await prisma.stage.update({ where: { id: b.stages[0] }, data: { format: "Stroke Play", playedOn: "2031-05-06" } });
      expect(await addStage("Stroke Play Round", { count: 1, startDate: "2031-05-13", format: "Stroke Play" })).toMatchObject({ id: expect.any(String) });
      expect(await answer(), "CONTROL: two medals are asked nothing").toBe("");
      expect(await addStage("Round Robin", { count: 1, startDate: "2031-05-20", format: "Match Play" })).toMatchObject({ id: expect.any(String) });
      expect(await answer()).toBe("season");
    } finally {
      await cleanup();
    }
  }, 60000);

  it("while Round 1 is still OPEN a player with no card yet is simply not in: nothing is unranked", async () => {
    await cleanup();
    const b = await build({ name: "open", withLate: true });
    try {
      const late = await rowOf(b, "L");
      expect(late.missedRound).toBe("");
    } finally {
      await cleanup();
    }
  }, 60000);
});

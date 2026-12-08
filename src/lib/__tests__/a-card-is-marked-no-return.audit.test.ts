import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

// The board is `unstable_cache`d in production. Identity here, so each read
// reflects the rows as they stand.
vi.mock("next/cache", () => ({
  revalidatePath: () => {},
  revalidateTag: () => {},
  unstable_cache: (fn: unknown) => fn,
}));

import { loadEventState } from "@/lib/services/tournament";
import { strokeCutOutcomeOf, strokeCutField, strokeCutRefusal } from "@/lib/services/stroke-cut";
import { markNoReturn, clearNoReturn } from "@/lib/services/no-return";

/**
 * THE NR MARK ON REAL ROWS (the Golf Pro's ruling "started-mark", 8 Dec 2026).
 *
 * The committee marks a card NR: started, no card returned. Before a percentage
 * cut is made the mark counts the player as a starter; after it is made it
 * never moves the cut. A mark may create a blank card, but never in a round a
 * cut has been made into for a player the cut left out (a card row there is
 * how the app records who made it). Undo never deletes a row. Each change is
 * one audit line; a repeat press writes none.
 *
 * Needs the A058 columns: run on CI's fresh database, or after the main session
 * applies the migration.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-no-return";
const PARS = new Array(18).fill(4);
const BLANK = JSON.stringify(new Array(18).fill(null));
const card = (last: number, thru = 18) => JSON.stringify(PARS.map((p, i) => (i >= thru ? null : i === 17 ? last : p)));
const BY = { email: `${TAG}-committee@example.invalid`, name: `${TAG} Committee` };
const AT = new Date("2026-12-08T15:00:00Z");
const sortedIds = (s: Set<string> | null) => [...(s ?? [])].sort();

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

let orgId = "";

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

/** Two rounds, a 50% cut into round 2; round 1 closed. */
async function event(name: string) {
  const ev = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      status: "live",
      format: "stroke",
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}-${Math.random()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
    select: { id: true },
  });
  const base = { eventId: ev.id, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross" };
  const r1 = (await prisma.stage.create({ data: { ...base, position: 0, description: "Round 1", closedAt: new Date() }, select: { id: true } })).id;
  const r2 = (
    await prisma.stage.create({
      data: { ...base, position: 1, description: "Round 2", cutEnabled: true, cutScope: "overall", cutMode: "percent", cutPercent: 50, cutTies: "ties" },
      select: { id: true },
    })
  ).id;
  const ids: Record<string, string> = {};
  const player = async (label: string, status = "confirmed") => {
    ids[label] = (
      await prisma.player.create({
        data: { eventId: ev.id, name: `${TAG} ${label}`, email: `${TAG}-${name}-${label}@example.invalid`.toLowerCase(), seed: Object.keys(ids).length + 1, status },
        select: { id: true },
      })
    ).id;
    return ids[label];
  };
  const score = (stageId: string, playerId: string, strokes: string, status = "approved") =>
    prisma.scorecard.create({ data: { eventId: ev.id, stageId, playerId, strokes, status } });
  const row = (stageId: string, playerId: string) => prisma.scorecard.findFirst({ where: { eventId: ev.id, stageId, playerId } });
  const lines = (action: string) => prisma.auditLog.findMany({ where: { eventId: ev.id, action } });
  return { eventId: ev.id, r1, r2, ids, player, score, row, lines };
}

describe("before the cut: the mark counts a blank card as a starter", () => {
  it("20 started, 4 with nothing entered: 8 go through unmarked, 10 once the 4 are marked NR", async () => {
    const e = await event("before-cut");
    // Sixteen ranked cards, 70 to 85: no two level, so "and ties" adds nobody.
    for (let i = 1; i <= 16; i += 1) await e.score(e.r1, await e.player(`s${i}`), card(1 + i));
    for (const n of ["n1", "n2", "n3", "n4"]) await e.player(n);

    // Unmarked: 16 started, ceil(16 x 50 / 100) = 8.
    const unmarked = (await strokeCutOutcomeOf(e.eventId, e.r1))!;
    expect(unmarked.state.cutStarters).toHaveLength(16);
    expect(unmarked.outcome.through.size).toBe(8);
    const refusalBefore = await strokeCutRefusal(e.eventId, e.r1);
    const standingBefore = unmarked.state.strokeStandings.find((s) => s.player.id === e.ids.n1);

    for (const n of ["n1", "n2", "n3", "n4"]) expect(await markNoReturn(e.eventId, e.r1, e.ids[n], BY, AT)).toEqual({ ok: true, changed: true });

    // The mark created the blank card a cut writes, carrying the mark, and touched nothing else.
    const made = await e.row(e.r1, e.ids.n1);
    expect(made?.strokes).toBe(BLANK);
    expect(made?.status).toBe("entered");
    expect(made?.noReturnAt?.toISOString()).toBe(AT.toISOString());
    expect(made?.noReturnBy).toBe(BY.email);

    // 20 started: ceil(20 x 50 / 100) = 10, all from the 16 ranked cards.
    const marked = (await strokeCutOutcomeOf(e.eventId, e.r1))!;
    expect(marked.state.cutStarters).toHaveLength(20);
    expect(marked.outcome.through.size).toBe(10);
    for (const n of ["n1", "n2", "n3", "n4"]) expect(marked.outcome.through.has(e.ids[n])).toBe(false);
    // A blank marked card moves no standing and no "cards in" count.
    expect(await strokeCutRefusal(e.eventId, e.r1)).toBe(refusalBefore);
    const standingAfter = marked.state.strokeStandings.find((s) => s.player.id === e.ids.n1);
    expect(standingAfter?.ranked ?? false).toBe(standingBefore?.ranked ?? false);
    expect(standingAfter?.thru ?? 0).toBe(standingBefore?.thru ?? 0);

    // The audit line names the card: the player's id (Recent changes prints the name) and the round.
    const lines = await e.lines("card.no-return");
    expect(lines).toHaveLength(4);
    expect(lines.find((l) => l.detail.startsWith(e.ids.n1))?.detail).toBe(`${e.ids.n1}'s Round 1 card marked NR: started, no card returned`);
    expect(lines[0].actor).toBe(BY.name);

    // Undo two: 18 started, 9.
    for (const n of ["n3", "n4"]) expect(await clearNoReturn(e.eventId, e.r1, e.ids[n], BY)).toEqual({ ok: true, changed: true });
    const undone = (await strokeCutOutcomeOf(e.eventId, e.r1))!;
    expect(undone.state.cutStarters).toHaveLength(18);
    expect(undone.outcome.through.size).toBe(9);
  });
});

describe("the write rule", () => {
  it("an approved card and a complete card are refused, and nothing is written", async () => {
    const e = await event("refused");
    await e.score(e.r1, await e.player("ok"), card(4, 9), "approved");
    await e.score(e.r1, await e.player("full"), card(4), "entered");
    const a = await markNoReturn(e.eventId, e.r1, e.ids.ok, BY, AT);
    const b = await markNoReturn(e.eventId, e.r1, e.ids.full, BY, AT);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect((await e.row(e.r1, e.ids.ok))?.noReturnAt).toBeNull();
    expect((await e.row(e.r1, e.ids.full))?.noReturnAt).toBeNull();
    expect(await e.lines("card.no-return")).toHaveLength(0);
  });

  it("an incomplete card keeps its holes when marked", async () => {
    const e = await event("incomplete");
    const nine = card(4, 9);
    await e.score(e.r1, await e.player("half"), nine, "entered");
    expect((await markNoReturn(e.eventId, e.r1, e.ids.half, BY, AT)).ok).toBe(true);
    const r = await e.row(e.r1, e.ids.half);
    expect(r?.strokes).toBe(nine);
    expect(r?.status).toBe("entered");
  });

  it("a player waiting for a place, a round of another tournament: refused, nothing created", async () => {
    const e = await event("outsiders");
    const other = await event("outsiders-other");
    await e.player("wait", "waitlisted");
    await e.player("p");
    expect((await markNoReturn(e.eventId, e.r1, e.ids.wait, BY, AT)).ok).toBe(false);
    expect((await markNoReturn(e.eventId, other.r1, e.ids.p, BY, AT)).ok).toBe(false);
    expect(await e.row(e.r1, e.ids.wait)).toBeNull();
    expect(await prisma.scorecard.count({ where: { playerId: e.ids.p } })).toBe(0);
  });

  it("a second mark changes nothing and writes no second audit line; Undo leaves the row", async () => {
    const e = await event("repeat");
    await e.player("p");
    expect(await markNoReturn(e.eventId, e.r1, e.ids.p, BY, AT)).toEqual({ ok: true, changed: true });
    expect(await markNoReturn(e.eventId, e.r1, e.ids.p, BY, new Date("2026-12-08T16:00:00Z"))).toEqual({ ok: true, changed: false });
    expect(await e.lines("card.no-return")).toHaveLength(1);
    expect((await e.row(e.r1, e.ids.p))?.noReturnAt?.toISOString()).toBe(AT.toISOString());

    expect(await clearNoReturn(e.eventId, e.r1, e.ids.p, BY)).toEqual({ ok: true, changed: true });
    const kept = await e.row(e.r1, e.ids.p);
    expect(kept, "Undo never deletes the row").not.toBeNull();
    expect(kept?.noReturnAt).toBeNull();
    expect(kept?.noReturnBy).toBeNull();
    expect(await clearNoReturn(e.eventId, e.r1, e.ids.p, BY)).toEqual({ ok: true, changed: false });
    const undo = await e.lines("card.no-return.undo");
    expect(undo).toHaveLength(1);
    expect(undo[0].detail).toBe(`${e.ids.p}'s Round 1 card: the NR mark was taken off`);
  });
});

describe("after the cut is made: a mark never moves it", () => {
  async function madeCut(name: string) {
    const e = await event(name);
    for (let i = 1; i <= 6; i += 1) await e.score(e.r1, await e.player(`s${i}`), card(1 + i));
    // The cut has been made into round 2: s1-s3 went through and hold the blank card it wrote.
    await prisma.stage.update({ where: { id: e.r2 }, data: { cutMadeAt: new Date("2026-12-08T12:00:00Z") } });
    for (const s of ["s1", "s2", "s3"]) await e.score(e.r2, e.ids[s], BLANK, "entered");
    return e;
  }

  it("a player the cut left out cannot be marked into round 2: refused by name, and no row is created", async () => {
    const e = await madeCut("left-out");
    const res = await markNoReturn(e.eventId, e.r2, e.ids.s5, BY, AT);
    expect(res).toEqual({ ok: false, error: `${TAG} s5 did not make the cut into Round 2, so there is no card to mark.` });
    expect(await e.row(e.r2, e.ids.s5), "a row here would put them back in the field").toBeNull();
    expect((await strokeCutField(e.eventId, e.r2))?.size).toBe(3);
  });

  it("marking a survivor's round 2 card, or a round 1 card, leaves the made cut and its field as they were", async () => {
    const e = await madeCut("after");
    const madeAt = (await prisma.stage.findUnique({ where: { id: e.r2 }, select: { cutMadeAt: true } }))?.cutMadeAt;
    expect((await markNoReturn(e.eventId, e.r2, e.ids.s3, BY, AT)).ok).toBe(true);
    // A player with no round 1 card, marked after the cut: round 1 has no cut made into it, so it may be
    // marked, as a record — and the made cut out of round 1 does not move.
    await e.player("late");
    expect((await markNoReturn(e.eventId, e.r1, e.ids.late, BY, AT)).ok).toBe(true);
    expect(sortedIds(await strokeCutField(e.eventId, e.r2))).toEqual(["s1", "s2", "s3"].map((s) => e.ids[s]).sort());
    expect((await prisma.stage.findUnique({ where: { id: e.r2 }, select: { cutMadeAt: true } }))?.cutMadeAt?.toISOString()).toBe(madeAt?.toISOString());
    // The next phase's starters are the made field who started round 2: s3 (NR) only — nobody re-admitted.
    const next = (await loadEventState(e.eventId, e.r2))!;
    expect(next.cutStarters.map((p) => p.id)).toEqual([e.ids.s3]);
  });
});

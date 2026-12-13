import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { marginToHoles } from "@/lib/domain/match";
import type { HoleResult } from "@/lib/domain/types";

/**
 * A CUP CUT SHORT IS SETTLED ON THE POINTS PLAYED, AND EVERY READER SAYS SO (N-CUPFIN, 12 Dec 2026).
 *
 * The fault: a cup whose last session was never played, made final by the Committee, read "open" for ever. No winner on the
 * board, no season places, no final report, and "Reopen tournament" its only words. `matrix-cup-cut-short.test.ts` holds the
 * arithmetic and the words; this presses Make results final on real rows and asks each reader in turn.
 *
 * By hand (Friday singles, one point each, then a Saturday never announced):
 *   won       2½–1½            Oaks, whoever holds it; a match left 8 up with ten to play is nobody's (Rule 3.2a(3))
 *   kept      2–2, Pines hold  Pines keep it; nobody is its champion
 *   shared    2–2, no holder   shared
 *   nothing   no point         refused; made final some other way it has no result at all
 *
 *   npx vitest run --config vitest.audit.config.ts a-cup-cut-short-is-settled
 */

let session: Record<string, string> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { setEventStatus } = await import("@/app/actions/tournament");
const { CUP_SETTLED_FROM } = await import("@/lib/domain/rule-dates");
const { cupBoard, cupResult } = await import("@/lib/services/cup");
const { reportFor, reportCardInput } = await import("@/lib/services/event-report");
const { championFor } = await import("@/lib/services/honours");
const { seriesTable } = await import("@/lib/services/series");
const { NO_CUP_RESULT } = await import("@/lib/domain/cup");

const prisma = new PrismaClient();
const TAG = "zz-cup-cut-short";
const AFTER = "Saturday singles was not played. The cup was decided on the points played.";
let orgId = "";

const holes = (s: string): HoleResult[] => [...s.padEnd(18, "-")].map((c) => (c === "-" ? null : (c as HoleResult)));
const A = holes("AAAAAAAAAA");
const B = holes("BBBBBBBBBB");
const H = holes("H".repeat(18));
const STOPPED = holes("AAAAAAAA");
const UNPLAYED = holes("");

/** A live cup: Friday's matches as given, confirmed; Saturday's session made and never announced. */
async function cup(label: string, friday: HoleResult[][], opts: { holder?: "oak" | "pine"; typed?: number } = {}) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const series = await prisma.series.create({ data: { organizationId: orgId, name: `${TAG} season ${label}` } });
  const event = await prisma.event.create({
    data: {
      organizationId: orgId, seriesId: series.id, name: `${TAG} ${label} cup`, status: "live", format: "match", dates: "2026",
      course: "", city: "", address: "", regDeadline: "", capacity: 0, shareToken: `${TAG}-${stamp}`, cupPointsToWin: opts.typed ?? 0,
    },
  });
  const eventId = event.id;
  const oak = await prisma.group.create({ data: { eventId, name: `${TAG} Oaks`, position: 0 } });
  const pine = await prisma.group.create({ data: { eventId, name: `${TAG} Pines`, position: 1 } });
  if (opts.holder) await prisma.event.update({ where: { id: eventId }, data: { cupHolderGroupId: opts.holder === "oak" ? oak.id : pine.id } });
  const fri = await prisma.stage.create({
    data: { eventId, position: 0, type: "Team Session", format: "Match Play", holes: 18, description: "Friday singles", lineupPublished: true },
  });
  const sat = await prisma.stage.create({
    data: { eventId, position: 1, type: "Team Session", format: "Match Play", holes: 18, description: "Saturday singles" },
  });
  const carrier = await prisma.group.create({ data: { eventId, stageId: fri.id, isCarrier: true, name: "Match Play — cup session", position: 10 } });
  let seed = 0;
  const entrant = async (team: string, i: number, groupId: string) => {
    const name = `${TAG} ${team} ${i + 1}`;
    const email = `${TAG}-${team}${i}-${stamp}@example.invalid`;
    const member = await prisma.member.create({ data: { organizationId: orgId, name, email } });
    return prisma.player.create({ data: { eventId, name, email, handicap: 10, seed: ++seed, status: "confirmed", groupId, memberId: member.id } });
  };
  for (const [i, h] of friday.entries()) {
    const o = await entrant("Oak", i, oak.id);
    const p = await entrant("Pine", i, pine.id);
    await prisma.match.create({
      data: { eventId, stageId: fri.id, groupId: carrier.id, round: i + 1, playerAId: o.id, playerBId: p.id, holes: JSON.stringify(h), scoreStatus: "confirmed" },
    });
  }
  session = { eventId, email: `${TAG}-sec@example.invalid`, name: `${TAG} secretary`, role: "admin", viewRole: "admin", userId: "", accountId: "" };
  return { eventId, seriesId: series.id, friday: fri.id, saturday: sat.id };
}

/** What every reader says of one cup. */
async function readers(f: { eventId: string; seriesId: string }) {
  const b = await cupBoard(f.eventId);
  if (!b.ok) throw new Error(`no cup board: ${b.reason}`);
  const found = await reportFor(f.eventId);
  if (found && found.kind !== "cup") throw new Error("the report is not a cup's");
  const table = (await seriesTable(f.seriesId))!;
  const places = (team: string) => table.standings.filter((s) => s.name.startsWith(`${TAG} ${team} `)).map((s) => s.finishes.join()).filter(Boolean);
  return {
    board: b.board,
    result: (await cupResult(f.eventId))!,
    report: found?.report ?? null,
    card: found ? reportCardInput(found) : null,
    champion: (await championFor(orgId, f.eventId))?.suggestion ?? null,
    oaks: places("Oak"),
    pines: places("Pine"),
  };
}

const finish = async (eventId: string) => {
  const asked = await setEventStatus(eventId, "completed");
  expect(await setEventStatus(eventId, "completed", false, true), "Complete anyway").toEqual({ ok: true });
  // A cup completed before the day the rule begins keeps the old reading (the M2 cell below), and this run may be before it.
  await prisma.event.updateMany({ where: { id: eventId, completedAt: { lt: CUP_SETTLED_FROM } }, data: { completedAt: CUP_SETTLED_FROM } });
  return asked;
};

const clear = async () => {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
};
beforeAll(async () => {
  await clear();
  orgId = (
    await prisma.organization.create({
      data: { name: `${TAG} club`, kind: "club", subscription: { create: { plan: "club", planTermsApply: true } } },
    })
  ).id;
});
afterAll(async () => {
  try {
    await clear();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a cup cut short", () => {
  it("won 2½–1½ with a typed 14½: open while live, won everywhere once final, open again when reopened", async () => {
    const f = await cup("won", [A, A, B, H, STOPPED, UNPLAYED], { holder: "pine", typed: 14.5 });
    const live = await readers(f);
    expect([live.board.settled, live.board.verdict.kind, live.result.outcome, live.report?.verdict.kind]).toEqual([false, "open", "open", "open"]);
    expect([live.oaks, live.pines]).toEqual([[], []]);
    // The part-played match is on the course until the results are final.
    expect(live.board.tally.inPlay).toBe(1);

    expect(await finish(f.eventId)).toEqual({
      ok: false,
      needsUnplayedConfirm: true,
      error:
        `2 matches in Friday singles and Saturday singles were never played. Making results final settles the cup on the points played: ` +
        `${TAG} Oaks 2½, ${TAG} Pines 1½. ${TAG} Oaks win the cup. The 14½ points to win no longer apply, because not every match was played.`,
    });

    const done = await readers(f);
    const said = "2 matches in Friday singles and Saturday singles were not played. The cup was decided on the points played.";
    const won = { kind: "won", by: "A" };
    expect([done.board.settled, done.board.verdict, done.board.target, done.board.tally.inPlay, done.board.settlement.decidedOn]).toEqual([true, won, 0, 0, said]);
    expect([done.result.outcome, done.result.scoreLine, done.result.decidedOn]).toEqual(["won", `${TAG} Oaks 2½–1½`, said]);
    expect([done.report!.verdict, done.report!.score, done.report!.decidedOn, done.report!.progress.clinch]).toEqual([won, [2.5, 1.5], said, ""]);
    expect([done.card!.completed, done.card!.cup!.score]).toEqual([true, "2½–1½"]);
    expect(done.card!.cup!.verdict).toContain("Oaks");
    expect(done.champion).toMatchObject({ ok: true, playerId: "", name: `${TAG} Oaks` });
    // Five Oaks played and share first, so the five Pines who played are sixth; the two whose only match never started hold no place.
    expect(done.oaks).toEqual(["1", "1", "1", "1", "1"]);
    expect(done.pines).toEqual(["6", "6", "6", "6", "6"]);

    expect(await setEventStatus(f.eventId, "live")).toEqual({ ok: true });
    const again = await readers(f);
    expect([again.board.settled, again.board.verdict.kind, again.result.outcome, again.result.decidedOn ?? "", again.oaks]).toEqual([false, "open", "open", "", []]);
  }, 120_000);

  it.each([
    ["kept by the holder", "pine" as const, { kind: "retained", by: "B" }],
    ["shared with no holder", undefined, { kind: "tied" }],
  ])("2–2, %s: never won, everybody placed level", async (label, holder, verdict) => {
    const f = await cup(label, [A, A, B, B], { holder });
    expect((await readers(f)).board.verdict.kind, "live").toBe("open");
    expect((await finish(f.eventId)).error).toContain(holder ? `${TAG} Pines hold the cup and keep it.` : "The cup is shared.");
    const done = await readers(f);
    expect([done.board.verdict, done.report!.verdict]).toEqual([verdict, verdict]);
    expect([done.result.outcome, done.result.champion, done.result.decidedOn, done.report!.decidedOn]).toEqual(["halved", null, AFTER, AFTER]);
    expect(done.champion).toMatchObject({ ok: false, reason: "cup-halved" });
    expect([...done.oaks, ...done.pines]).toEqual(Array(8).fill("1"));
  }, 120_000);

  it("no point played: refused, and a cup that is completed all the same has no result, no report and no places", async () => {
    const f = await cup("nothing", [STOPPED]);
    expect(await setEventStatus(f.eventId, "completed", false, true)).toEqual({ ok: false, error: NO_CUP_RESULT });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: f.eventId } })).status).toBe("live");
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: CUP_SETTLED_FROM } });
    const done = await readers(f);
    expect([done.result.outcome, done.report, done.oaks, done.pines]).toEqual(["not-played", null, [], []]);
    expect(done.champion).toMatchObject({ ok: false, reason: "cup-not-played" });
  }, 120_000);

  it("completed before the correction, it reads as it was published until it is reopened and made final again (M2)", async () => {
    const f = await cup("older", [A, A, B]);
    await prisma.event.update({ where: { id: f.eventId }, data: { status: "completed", completedAt: new Date("2026-12-01T18:00:00Z") } });
    const before = await readers(f);
    expect([before.board.settled, before.board.verdict.kind, before.result.outcome, before.oaks]).toEqual([false, "open", "open", []]);
    expect(await setEventStatus(f.eventId, "live")).toEqual({ ok: true });
    expect((await finish(f.eventId)).error).toContain(`${TAG} Oaks win the cup.`);
    const after = await readers(f);
    expect([after.board.settled, after.board.verdict]).toEqual([true, { kind: "won", by: "A" }]);
  }, 120_000);

  it("a shotgun sheet sends the first match off the 10th: 5&4 on the 5th green is a point on the board, and the same card off the 1st is in play", async () => {
    // By hand (Rule 3.2a(3)): Oak 1 wins 10 to 14, 15 to 18 and 1 to 5 are halved. Five up, 6 to 9 to play: 5&4. Pine 2 does
    // the same off the 1st, where 6 to 9 are blanks in the middle of the card and not the holes left.
    const a = holes("HHHHH----AAAAAHHHH");
    const b = holes("HHHHH----BBBBBHHHH");
    // Pine 3 went off the 10th as well, and the result was typed: 3&2.
    const f = await cup("shotgun", [a, b, marginToHoles("B", "3&2", 18)]);
    const rows = await prisma.match.findMany({ where: { stageId: f.friday }, orderBy: { round: "asc" } });
    const groups = rows.map((m, i) => ({ name: `Group ${i + 1}`, time: "09:00", startHole: i === 1 ? 1 : 10, playerIds: [m.playerAId, m.playerBId] }));
    await prisma.stage.update({ where: { id: f.friday }, data: { teeSheet: JSON.stringify({ groups }) } });
    const r = await readers(f);
    const session = r.board.sessions.find((s) => s.matches.length > 0)!;
    expect(session.matches.map((m) => [m.state.status, m.state.points])).toEqual([["final", [1, 0]], ["in-play", [0, 0]], ["final", [0, 1]]]);
    expect([session.matches[0].state.label, session.matches[2].state.label]).toEqual(["5&4", "3&2"]);
    expect([r.board.tally.a, r.board.tally.b]).toEqual([1, 1]);
  });

  it("every match played: completes with no question and nothing under the result", async () => {
    const f = await cup("whole", [A, A, B]);
    await prisma.stage.delete({ where: { id: f.saturday } });
    expect(await setEventStatus(f.eventId, "completed")).toEqual({ ok: true });
    const done = await readers(f);
    expect([done.board.verdict, done.board.target, done.board.settlement.decidedOn, done.report!.decidedOn]).toEqual([{ kind: "won", by: "A" }, 2, "", ""]);
  }, 120_000);
});

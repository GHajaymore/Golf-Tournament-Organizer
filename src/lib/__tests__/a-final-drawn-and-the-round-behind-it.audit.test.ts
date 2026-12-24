import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { STAMPED } from "@/lib/domain/drawn-as-seen";

/**
 * A FINAL SEEDED FROM THE STANDINGS: WHICH STANDING, AND WHAT HAPPENS TO IT ONCE IT IS DRAWN (12 Dec 2026).
 *
 * Against real rows, because all of it is wiring: the rule is held by
 * `domain/__tests__/a-drawn-final-and-the-cards-behind-it.test.ts`.
 *
 *   - The final read the standing of the round on the BOARD, and the board moves to the final itself on the day of the
 *     final and as soon as its match is made. So on the morning it was to be drawn it said "only 0 players have a score
 *     so far", and once drawn nothing could ever be said about it.
 *   - Ties were counted back on the final's own empty card where the two rounds shared a unit.
 *   - Reopening the qualifying round after the final was drawn, or a finalist withdrawing, told the secretary to "clear
 *     the match and create it again", which no press did.
 *
 * THE CARDS, BY HAND (par 4 on all eighteen, gross):
 *   Ann 72 · Bea 73 (37 out, 36 home) · Cat 73 (36 out, 37 home) · Dan 80
 *   Level on 73, the last nine decides: Bea 36, Cat 37. So Ann v Bea.
 *   Cat's card corrected to 71: Cat 1st, Ann 2nd. So Cat v Ann.
 */

const prisma = new PrismaClient();
const TAG = "zz-final-behind";
const PARS = new Array(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);
const staffEmail = `${TAG}.secretary@example.invalid`;

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("@/lib/play-auth", () => ({ getPlaySession: async () => null, createPlaySession: async () => {}, destroyPlaySession: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { createSingleMatch, setRoundClosed } = await import("@/app/actions/tournament");
const { singleMatchFor } = await import("@/lib/services/single-match");

/** Level fours with `over` on the named holes (1 to 18), each one shot more. */
const card = (...over: number[]) => JSON.stringify(PARS.map((p, i) => p + (over.includes(i + 1) ? 1 : 0)));
const ANN = card();
const BEA = card(3);
const CAT = card(12);
const DAN = card(1, 2, 3, 4, 5, 6, 7, 8);
const CAT_71 = JSON.stringify(PARS.map((p, i) => (i === 0 ? 3 : p)));
const BLANK = JSON.stringify(new Array(18).fill(null));

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Round = { type?: string; format?: string; playedOn?: string };

async function eventWith(name: string, opts: { format?: string; qualifier?: Round; final?: Round; who?: string[]; flights?: number }) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: "live",
      launchedAt: new Date(),
      shape: "single",
      format: opts.format ?? "stroke",
      dates: "",
      course: `${TAG} course`,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${process.pid}-${Date.now()}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
  const r1 = await prisma.stage.create({
    data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "gross", ...opts.qualifier },
  });
  const final = await prisma.stage.create({
    data: {
      eventId: event.id,
      position: 1,
      type: "Single Match Stage",
      format: "Match Play",
      holes: 18,
      scoringBasis: "gross",
      singleMatchRule: JSON.stringify({ kind: "seeds", a: 1, b: 2 }),
      ...opts.final,
    },
  });
  const flights = [];
  for (let f = 0; f < (opts.flights ?? 1); f += 1) flights.push(await prisma.group.create({ data: { eventId: event.id, name: `Flight ${f + 1}`, position: f } }));
  const ids: Record<string, string> = {};
  for (const [i, who] of (opts.who ?? ["ann", "bea", "cat", "dan"]).entries()) {
    const p = await prisma.player.create({
      data: { eventId: event.id, groupId: flights[i % flights.length].id, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, seed: i + 1, handicap: 10, status: "confirmed" },
    });
    ids[who] = p.id;
  }
  await prisma.account.create({ data: { eventId: event.id, email: staffEmail, name: `${TAG} secretary`, role: "admin" } });
  session = { eventId: event.id, email: staffEmail, viewRole: "admin", name: `${TAG} secretary`, role: "admin", userId: `${TAG}-user`, accountId: "" };
  const put = (who: string, strokes: string, status = "approved") =>
    prisma.scorecard.upsert({
      where: { stageId_playerId: { stageId: r1.id, playerId: ids[who] } },
      create: { eventId: event.id, stageId: r1.id, playerId: ids[who], strokes, status },
      update: { strokes, status },
    });
  const four = async () => {
    for (const [who, c] of [["ann", ANN], ["bea", BEA], ["cat", CAT], ["dan", DAN]] as const) await put(who, c);
  };
  return { eventId: event.id, r1: r1.id, finalId: final.id, flights: flights.map((g) => g.id), ids, put, four, look: async () => (await singleMatchFor(event.id, final.id))! };
}

beforeAll(cleanup, 60_000);
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("which standing the final reads", () => {
  it("the day of the final: the board has moved to it, and the medal before it still seeds it", async () => {
    // Both days are past, so the final is the round the tournament is on whenever this runs.
    const e = await eventWith("dated", { qualifier: { playedOn: "2020-06-06" }, final: { playedOn: "2020-06-07" } });
    await e.four();
    const view = await e.look();
    expect(view.resolution.problem).toBe("");
    expect(view.resolution.pairing).toEqual({ playerAId: e.ids.ann, playerBId: e.ids.bea });
  });

  it("level on 73, the last nine of the MEDAL decides, though the final is played at strokes too", async () => {
    const e = await eventWith("countback", { final: { format: "Stroke Play" } });
    await e.four();
    expect((await e.look()).resolution).toEqual({ pairing: { playerAId: e.ids.ann, playerBId: e.ids.bea }, problem: "" });
  });

  it("CONTROL: the same two cards hole for hole: a tie nobody broke, so the committee is asked and nobody is made to play", async () => {
    const e = await eventWith("level", {});
    await e.four();
    await e.put("cat", BEA);
    const view = await e.look();
    expect(view.resolution.pairing).toBeNull();
    expect(view.resolution.problem).toContain(`${TAG} bea and ${TAG} cat share 2nd place`);
    const refused = await createSingleMatch(e.finalId);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("share 2nd place");
    expect(await prisma.match.count({ where: { eventId: e.eventId } })).toBe(0);
  });

  it("a medal in a tournament set to match play is read on its cards", async () => {
    const e = await eventWith("match event", { format: "match" });
    await e.four();
    expect((await e.look()).resolution.pairing).toEqual({ playerAId: e.ids.ann, playerBId: e.ids.bea });
  });

  it("three flights of matches: three winners level are nobody's pick; one of them a hole worse, and the two level on 1st play", async () => {
    const who = ["ann", "bea", "cat", "dan", "eve", "fay"];
    // Round the flights in entry order: Ann v Dan, Bea v Eve, Cat v Fay. Each winner 10 up with 8 to play.
    const e = await eventWith("three flights", { qualifier: { type: "Round Robin", format: "Match Play" }, who, flights: 3 });
    const won = JSON.stringify([...new Array(10).fill("A"), ...new Array(8).fill(null)]);
    const rows = [];
    for (const [i, [a, b]] of [["ann", "dan"], ["bea", "eve"], ["cat", "fay"]].entries()) {
      rows.push(await prisma.match.create({ data: { eventId: e.eventId, stageId: e.r1, groupId: e.flights[i], round: 1, playerAId: e.ids[a], playerBId: e.ids[b], holes: won } }));
    }
    const level = await e.look();
    expect(level.resolution.pairing, "a winner was left out by flight order").toBeNull();
    expect(level.resolution.problem).toContain(`${TAG} ann, ${TAG} bea and ${TAG} cat share 1st place`);

    // Bea 2 up at the last instead of 10 up: behind the other two on holes, who now share the two seats exactly.
    await prisma.match.update({ where: { id: rows[1].id }, data: { holes: JSON.stringify(["A", "A", ...new Array(16).fill("H")]) } });
    const two = await e.look();
    expect(two.resolution.problem).toBe("");
    expect([two.resolution.pairing!.playerAId, two.resolution.pairing!.playerBId].sort()).toEqual([e.ids.ann, e.ids.cat].sort());

    // One of them not over after all: held.
    await prisma.match.update({ where: { id: rows[2].id }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]) } });
    expect((await e.look()).resolution.problem).toMatch(/^1 match isn't over yet in Round 1\./);
  });
});

describe("the final drawn, then the round behind it reopened", () => {
  let e: Awaited<ReturnType<typeof eventWith>>;
  let matchId = "";
  const players = async () => {
    const all = await prisma.match.findMany({ where: { eventId: e.eventId, stageId: e.finalId } });
    expect(all, "the final has one match").toHaveLength(1);
    expect(all[0].id, "the same match, so its tee time stays").toBe(matchId);
    return [all[0].playerAId, all[0].playerBId];
  };

  it("drawn off the finished medal, it is the match the rule gives and nothing more is said", async () => {
    e = await eventWith("reopened", {});
    await e.four();
    expect(await setRoundClosed(e.r1, true)).toEqual({ ok: true });
    expect(await createSingleMatch(e.finalId)).toEqual({ ok: true });
    matchId = (await prisma.match.findFirstOrThrow({ where: { stageId: e.finalId } })).id;
    expect(await players()).toEqual([e.ids.ann, e.ids.bea]);
    const view = await e.look();
    expect(view.resolution.problem, "the medal no longer seeds the final it was just drawn from").toBe("");
    expect(view.drawn).toBeNull();
  });

  it("Round 1 reopened and Cat's card being corrected: the match is named and held, not drawn again", async () => {
    expect(await setRoundClosed(e.r1, false)).toEqual({ ok: true });
    await e.put("cat", CAT_71, "entered");
    const view = await e.look();
    expect(view.resolution.pairing).toBeNull();
    expect(view.drawn).toMatchObject({ state: "unsettled", made: `${TAG} ann v ${TAG} bea` });
    expect((await createSingleMatch(e.finalId, true)).ok, "drawn again while the cards are out").toBe(false);
    expect(await players()).toEqual([e.ids.ann, e.ids.bea]);
  });

  it("Cat 71 approved and Round 1 finished again: both pairs named, and only the press that says so draws it again", async () => {
    await e.put("cat", CAT_71);
    expect(await setRoundClosed(e.r1, true)).toEqual({ ok: true });
    const view = await e.look();
    expect(view.resolution.pairing).toEqual({ playerAId: e.ids.cat, playerBId: e.ids.ann });
    expect(view.drawn?.state).toBe("redraw");
    expect(view.drawn?.notice).toContain(`The rule now gives ${TAG} cat v ${TAG} ann.`);

    expect((await createSingleMatch(e.finalId)).error).toMatch(/already has its match/);
    expect((await createSingleMatch(e.finalId, "yes" as unknown as boolean)).error).toMatch(/already has its match/);
    expect(await players(), "a press that did not ask changed who plays").toEqual([e.ids.ann, e.ids.bea]);

    // An entry kept under scores is about the two it was drawn for. No press leaves one on a match nobody has begun, so it is put there.
    await prisma.match.update({ where: { id: matchId }, data: { under: "{}" } });
    expect(await createSingleMatch(e.finalId, true)).toEqual({ ok: true });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: matchId }, select: { under: true } })).under, "kept under another two players' match").toBe("");
    expect(await players()).toEqual([e.ids.cat, e.ids.ann]);
    expect((await e.look()).drawn).toBeNull();
    const line = await prisma.auditLog.findFirst({ where: { eventId: e.eventId, action: "single-match", matchId }, orderBy: { createdAt: "desc" } });
    expect(line?.detail).toContain(`${TAG} cat v ${TAG} ann (it was ${TAG} ann v ${TAG} bea)`);
    expect((await createSingleMatch(e.finalId, true)).error).toMatch(/already between the two players/);
  });

  it("a finalist withdraws before it starts: named, the walkover offered, and the next player may be drawn", async () => {
    await prisma.player.update({ where: { id: e.ids.cat }, data: { status: "withdrawn" } });
    const view = await e.look();
    expect(view.drawn?.state).toBe("redraw");
    expect(view.drawn?.notice).toContain(`${TAG} cat is no longer in the field.`);
    expect(view.drawn?.notice).toContain("record the walkover on Score entry");
    expect(await createSingleMatch(e.finalId, true)).toEqual({ ok: true });
    expect(await players()).toEqual([e.ids.ann, e.ids.bea]);
  });

  it("once a hole is played it stands, whatever the standings then say (Rule 20.2e(2))", async () => {
    // Drawn again twice by now: the database takes a result on it only from a write that carries the stamp (A075), as every door's does.
    await prisma.match.update({ where: { id: matchId }, data: { holes: JSON.stringify(["A", ...new Array(17).fill(null)]), ...STAMPED } });
    await prisma.player.update({ where: { id: e.ids.cat }, data: { status: "confirmed" } });
    const view = await e.look();
    expect(view.resolution.pairing).toEqual({ playerAId: e.ids.cat, playerBId: e.ids.ann });
    expect(view.drawn?.state).toBe("begun");
    const refused = await createSingleMatch(e.finalId, true);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("it stands");
    expect(await players()).toEqual([e.ids.ann, e.ids.bea]);
  });

  it("ruling 1: once the tournament is completed, the final that was played is not questioned and not offered again", async () => {
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: new Date() } });
    const view = await e.look();
    expect(view.resolution.pairing, "CONTROL: the standings do give another pair").toEqual({ playerAId: e.ids.cat, playerBId: e.ids.ann });
    expect(view.drawn).toBeNull();
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "live", completedAt: null } });
  });

  it("and on a completed tournament nobody is drawn", async () => {
    await prisma.match.update({ where: { id: matchId }, data: { holes: BLANK, ...STAMPED } });
    await prisma.event.update({ where: { id: e.eventId }, data: { status: "completed", completedAt: new Date() } });
    const refused = await createSingleMatch(e.finalId, true);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/completed/i);
    expect(await players()).toEqual([e.ids.ann, e.ids.bea]);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * P2, HARD CASES WRITTEN BEFORE THE CURE: A CASUAL ROUND IS NEVER REMOVED WHILE IT IS BEING SCORED.
 *
 * Expected RED on main (ba8eab5c9). The controls that must stay green are in
 * `a-casual-round-is-kept-while-it-is-scored-controls.audit.test.ts`.
 *
 * The rule (done-means, 18 Dec; fix groups 12 Dec, "the day runs from the last score saved"): a casual round
 * is still there for a full day after its last score, however long the round took. Today its day runs from
 * when it was SET UP (`expiryFrom`, written once by `createMatch`), so a round set up at 07:00 on Saturday and
 * still being scored at 07:00 on Sunday — or one set up the evening before — is deleted by the next sweep with
 * its last card on the phone. On the free plan nobody can press Keep (`casualKeepRefusal`), so there is no way
 * out at all.
 *
 * Both orders of "a score is saved" and "the sweep removes it" are played through the doors the app uses:
 * the host's card goes in through `saveScorecards` (the casual card's one request, `StrokePlayEntry`) or
 * `saveMatchHoles` (a match's taps), and the sweep is `sweepExpiredRounds`, or its two halves `dueRounds` and
 * `deleteIfStillDue`, which `round-sweep.ts` exports so that a test can sit in the gap between them.
 *
 *   R1  score, then the sweep: set up 23 h 59 min ago, a hole is saved, the sweep 23 hours later finds it there
 *   R2  the sweep has read its list, THEN a score lands, then the sweep deletes: it must not
 *   R3  R1 for a casual MATCH, scored by its hole taps
 *
 * The third order (the sweep removes it first, then a phone sends a score) is a control: nothing may be written.
 *
 *   npx vitest run --config vitest.audit.config.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-removal-admin-p2m";
const HOST = `${TAG}.host@example.invalid`;

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;

vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { saveScorecards, saveMatchHoles } = await import("@/app/actions/tournament");
const { sweepExpiredRounds, dueRounds, deleteIfStillDue } = await import("@/lib/services/round-sweep");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST_HOLE = [4, ...Array.from({ length: 17 }, () => null)];
let orgId = "";

async function scrub() {
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

type Round = { id: string; stageId: string; host: string; partner: string; matchId: string };

/**
 * A casual round as `createMatch` leaves it — live, shape "match", the host its staff — whose day ends at
 * `expiresAt`. Writing the column is how a test says "set up 23 h 59 min ago": the clock cannot be wound back.
 */
async function casualRound(name: string, expiresAt: Date, format: "Stroke Play" | "Match Play" = "Stroke Play"): Promise<Round> {
  const ev = await prisma.event.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${name}`,
      status: "live",
      shape: "match",
      scoreEntryBy: "players",
      scoreEntryWindow: "during",
      expiresAt,
      dates: "",
      course: "Home",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${name}-${Math.random().toString(36).slice(2)}`.replace(/\s+/g, "-"),
    },
    select: { id: true },
  });
  await prisma.account.create({ data: { eventId: ev.id, email: HOST, name: `${TAG} host`, role: "admin" } });
  const stage = await prisma.stage.create({
    data: { eventId: ev.id, position: 0, type: format === "Match Play" ? "Round Robin" : "Stroke Play Round", format, holes: 18, scoringBasis: "gross" },
    select: { id: true },
  });
  const host = await prisma.player.create({ data: { eventId: ev.id, name: `${TAG} Ilse Varga`, email: HOST, seed: 1, status: "confirmed" }, select: { id: true } });
  const partner = await prisma.player.create({
    data: { eventId: ev.id, name: `${TAG} Joss Penhallow`, email: `${TAG}.partner@example.invalid`, seed: 2, status: "confirmed" },
    select: { id: true },
  });
  let matchId = "";
  if (format === "Match Play") {
    const group = await prisma.group.create({ data: { eventId: ev.id, name: "A", position: 0 }, select: { id: true } });
    matchId = (
      await prisma.match.create({
        data: { eventId: ev.id, stageId: stage.id, groupId: group.id, round: 1, playerAId: host.id, playerBId: partner.id, holes: JSON.stringify(Array(18).fill(null)) },
        select: { id: true },
      })
    ).id;
  }
  session = { eventId: ev.id, email: HOST, viewRole: "admin", name: `${TAG} host`, role: "admin", userId: "zz", accountId: "" };
  return { id: ev.id, stageId: stage.id, host: host.id, partner: partner.id, matchId };
}

const exists = async (id: string) => (await prisma.event.count({ where: { id } })) === 1;

/** The host saves hole 1 as the casual card does, and the save is said to be kept. */
async function saveFirstHole(r: Round) {
  const res = await saveScorecards(r.stageId, [{ playerId: r.host, strokes: FIRST_HOLE }]);
  expect(res[0]?.ok, `PRECONDITION: the host's hole was refused (${JSON.stringify(res[0])}), so this row proves nothing`).toBe(true);
}

beforeAll(async () => {
  await scrub();
  const org = await prisma.organization.create({
    data: { name: `${TAG} own`, kind: "personal", subscription: { create: { plan: "free", planTermsApply: true } } },
    select: { id: true },
  });
  orgId = org.id;
});

afterAll(async () => {
  try {
    await scrub();
  } finally {
    await prisma.$disconnect();
  }
});

describe("P2: a casual round's day runs from its last score (expected red on main)", () => {
  it("R1 score, then the sweep: set up 23 h 59 min ago, a hole saved now, still there when the sweep runs 23 hours later", async () => {
    const r = await casualRound("scored late", new Date(Date.now() + MINUTE));
    await saveFirstHole(r);
    await sweepExpiredRounds(new Date(Date.now() + 23 * HOUR));
    expect(
      await exists(r.id),
      "a casual round was deleted 23 hours after its last score: its day still ran from when it was set up",
    ).toBe(true);
    const card = await prisma.scorecard.findFirst({ where: { stageId: r.stageId, playerId: r.host }, select: { strokes: true } });
    expect(card && JSON.parse(card.strokes)[0], "the hole the host saved is not on the card").toBe(4);
  });

  it("R2 the sweep has read its list, a score lands, then its delete: the round is not deleted", async () => {
    // Its day from set-up ended a minute ago, and the sweep has not reached it yet.
    const r = await casualRound("scored in the gap", new Date(Date.now() - MINUTE));
    const listed = await dueRounds(new Date());
    expect(listed, "PRECONDITION: the sweep did not list the round, so the gap was never reached").toContain(r.id);
    // The scorer's tap lands between the sweep's read and its delete.
    await saveFirstHole(r);
    const removed = await deleteIfStillDue(r.id, new Date());
    expect(removed, "the sweep deleted a casual round whose score was saved after it read its list").toBe(false);
    expect(await exists(r.id), "a casual round scored a moment ago is gone").toBe(true);
  });

  it("R3 a casual MATCH: set up 23 h 59 min ago, a hole tapped now, still there when the sweep runs 23 hours later", async () => {
    const r = await casualRound("match scored late", new Date(Date.now() + MINUTE), "Match Play");
    const taps: ("A" | "B" | "H" | null)[] = ["A", ...Array.from({ length: 17 }, () => null)];
    const res = await saveMatchHoles(r.matchId, taps);
    expect(res.ok, `PRECONDITION: the hole was refused (${JSON.stringify(res)}), so this row proves nothing`).toBe(true);
    await sweepExpiredRounds(new Date(Date.now() + 23 * HOUR));
    expect(await exists(r.id), "a casual match was deleted 23 hours after its last hole: its day still ran from set-up").toBe(true);
  });
});

/**
 * THE GOLF PRODUCT LEAD'S RULING, 22 Dec 2026 (questions 2 and 3).
 *
 *   R5 (REQUIRED) however long the round took, the day runs from the LAST score that reached the club. The clock is
 *      set for each save (only the Date is faked; the database's own clock is not), so the first and the last save
 *      are seven hours apart: first save at t0, last at t0+7h; the sweep at t0+7h+23h finds it KEPT, and the sweep at
 *      t0+7h+24h+5min finds it GONE. Set up a minute before t0. Today its day ends at set-up + 24 h = t0+23h59m: deleted.
 *      If the cure stamps the database's clock rather than the server's, this row must hand it that clock instead.
 *   R4 a score that reaches a round the sweep already took is answered `ok: false` with the score pad's words, never
 *      a thrown error: "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was
 *      saved. Your scores stay on this phone until you press Done." (If the cure answers with a code the pad words
 *      that way, this row reads the pad's words for that code instead.) Today the save throws.
 */
const ROUND_DELETED_LINE =
  "Nobody had scored on it for a day, so it was removed before this score arrived. Nothing was saved. Your scores stay on this phone until you press Done.";

describe("P2: the day runs from the last score, and a score after the sweep is told so (expected red on main)", () => {
  it("R5 a round scored over seven hours is kept 23 hours after its LAST score and gone a day and five minutes after it", async () => {
    const t0 = Date.now();
    const r = await casualRound("a long round", new Date(t0 + 24 * HOUR - MINUTE));
    const clockAt = async <T>(at: number, f: () => Promise<T>): Promise<T> => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(at));
      return f().finally(() => vi.useRealTimers());
    };
    const first = await clockAt(t0, () => saveScorecards(r.stageId, [{ playerId: r.host, strokes: FIRST_HOLE }]));
    expect(first[0]?.ok, `PRECONDITION: the first hole was refused (${JSON.stringify(first[0])})`).toBe(true);
    const lastCard = [4, 5, ...Array.from({ length: 16 }, () => null)];
    const last = await clockAt(t0 + 7 * HOUR, () => saveScorecards(r.stageId, [{ playerId: r.host, strokes: lastCard }]));
    expect(last[0]?.ok, `PRECONDITION: the second hole, seven hours on, was refused (${JSON.stringify(last[0])})`).toBe(true);

    await sweepExpiredRounds(new Date(t0 + 7 * HOUR + 23 * HOUR));
    expect(
      await exists(r.id),
      "a casual round was deleted 23 hours after its LAST score, 30 hours after its first: its day ran from the first save or from set-up",
    ).toBe(true);
    await sweepExpiredRounds(new Date(t0 + 7 * HOUR + 24 * HOUR + 5 * MINUTE));
    expect(await exists(r.id), "a casual round outlived a full day after its last score").toBe(false);
  });

  it("R4 a score that reaches a round the sweep already took: saveScorecards and saveMatchHoles answer ok:false in the pad's words, never a throw", async () => {
    const card = await casualRound("swept before the card", new Date(Date.now() - MINUTE));
    const match = await casualRound("swept before the tap", new Date(Date.now() - MINUTE), "Match Play");
    await sweepExpiredRounds(new Date());
    expect(await exists(card.id), "PRECONDITION: the sweep did not take the round").toBe(false);
    expect(await exists(match.id), "PRECONDITION: the sweep did not take the match").toBe(false);

    const answered = <T>(p: Promise<T>) => p.then((res) => ({ res, threw: "" }), (e: unknown) => ({ res: null, threw: String(e) }));
    const words = (x: unknown) => String((x as { error?: unknown } | null)?.error ?? "").replace(/\u2019/g, "'");

    session = { ...session!, eventId: card.id };
    const a = await answered(saveScorecards(card.stageId, [{ playerId: card.host, strokes: FIRST_HOLE }]));
    expect(a.threw, "saveScorecards threw on a deleted round: the pad shows a general error, not the truth").toBe("");
    const first = Array.isArray(a.res) ? a.res[0] : a.res;
    expect((first as { ok?: unknown } | null)?.ok, "a score for a deleted round was said to be saved").toBe(false);
    expect(words(first), "saveScorecards on a deleted round did not answer in the score pad's words").toBe(ROUND_DELETED_LINE);

    session = { ...session!, eventId: match.id };
    const taps: ("A" | "B" | "H" | null)[] = ["A", ...Array.from({ length: 17 }, () => null)];
    const b = await answered(saveMatchHoles(match.matchId, taps));
    expect(b.threw, "saveMatchHoles threw on a deleted round: the pad shows a general error, not the truth").toBe("");
    expect((b.res as { ok?: unknown } | null)?.ok, "a hole for a deleted match was said to be saved").toBe(false);
    expect(words(b.res), "saveMatchHoles on a deleted round did not answer in the score pad's words").toBe(ROUND_DELETED_LINE);

    expect(await prisma.scorecard.count({ where: { stageId: card.stageId } }), "a card was written for a round that is gone").toBe(0);
    expect(await exists(card.id), "the late score brought a deleted round back").toBe(false);
  });
});

import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { cardAsShown } from "./card-as-shown";

/**
 * A STROKE CARD WITH A HOLE MISSING, APPROVED, IS STILL NAMED WHEN ITS ROUND IS CLOSED (finding F6 of the launch check of
 * 28 Dec 2026, MODERATE proposed; Golf rulings of 27 Dec 2026, sheet c, no. 2 and no. 17). HARD CASES WRITTEN BEFORE THE
 * BUILD (Test Engineer, 28 Dec 2026).
 *
 * THE RULES AND THE RULINGS, not the code. In stroke play every hole must be holed out (Rule 3.3c) and the round's
 * score is the total of its holes (Rule 3.3a). Ruling 17, of a medal card with one hole blank: "Closing the round and
 * Make results final name the player (no. 2); once closed he has no score for the round and no place", and "the winner
 * is the best complete card". Ruling 2: Make results final asks, naming the same people closing the round names.
 *
 * THE FAULT ON LIVE (0a0f222e5): "Approve anyway" is offered on a card with a hole missing and the door takes it. Once
 * approved the card is no longer "not approved", so closing the round asks nothing and names nobody, and Make results
 * final says nothing either; he then holds no place, untold. No figure is wrong.
 *
 * WHAT THE RULINGS DO NOT SETTLE, pinned here as it is today and marked: whether "Approve anyway" should take such a
 * card at all. Ruling 17 gives Certify's refusal ("Hole 7 has no score. In stroke play every hole must be holed out
 * before the card is certified.") and says nothing of the committee's own approval. The rows that are red stage the
 * approved card by writing the row, so they hold whichever way that is ruled: a card approved before the cure stays.
 *
 * THE FIXTURE, by hand. Par 72 (holes: 4 4 3 5 4 4 3 5 4 | 4 4 3 5 4 4 3 5 4), a gross board, one round.
 *   zz-Abe Roe   74   complete, approved   1st
 *   zz-Bea Lin   76   complete, approved   2nd
 *   zz-Dee Voss  80   complete, approved   3rd
 *   zz-Cy Ode    3 3 3 5 4 4 [blank] 5 4 out, level par in: 31 over eight holes and 36 in, 67 through 17. The par of
 *                the seventeen holes he holds is 72 less the 7th's 3, 69: two under through 17, so he LEADS the open
 *                board. Closed: 17 of 18 holes, no score for the round, no place.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-approved-card-with-a-hole-missing-is-still-named.audit.test.ts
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
import { approveScorecard, setEventStatus, setRoundClosed } from "@/app/actions/tournament";
import { loadEventState } from "@/lib/services/tournament";

const prisma = new PrismaClient();
const TAG = "zz-f6-approved-short-card";

const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4];
const SI = [1, 11, 17, 3, 7, 13, 15, 5, 9, 2, 12, 18, 4, 8, 14, 16, 6, 10];

/** A complete card of `total`: shots under par come off the first holes, shots over go on the last. */
const cardOf = (total: number): (number | null)[] => {
  const c: (number | null)[] = [...PARS];
  let diff = total - 72;
  for (let i = 0; diff < 0; i += 1, diff += 1) c[i] = PARS[i] - 1;
  for (let i = 17; diff > 0; i -= 1, diff -= 1) c[i] = PARS[i] + 1;
  return c;
};
/** Birdies at the first two, the 7th never holed out, par everywhere else: 67 through 17. */
const SEVENTEEN_HOLES: (number | null)[] = cardOf(70).map((s, i) => (i === 6 ? null : s));

type Who = "Abe" | "Bea" | "Cy" | "Dee";
const FIELD: { who: Who; name: string; card: (number | null)[] }[] = [
  { who: "Abe", name: "zz-Abe Roe", card: cardOf(74) },
  { who: "Bea", name: "zz-Bea Lin", card: cardOf(76) },
  { who: "Cy", name: "zz-Cy Ode", card: SEVENTEEN_HOLES },
  { who: "Dee", name: "zz-Dee Voss", card: cardOf(80) },
];

type Built = { eventId: string; r1: string; id: Record<Who, string> };
let orgId = "";
let adminUser = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TAG } } });
}

/**
 * A live one-round medal where staff approve: three complete cards approved, and Cy's as `cy` says. The desk is signed in on it.
 * `cutAfter`: a Round 2 follows that the best two of Round 1 are cut into, so closing Round 1 makes the cut.
 */
async function medal(cy: { card?: (number | null)[]; status: "entered" | "approved"; cutAfter?: boolean }): Promise<Built> {
  const n = ++made;
  const course = await prisma.course.create({
    data: {
      organizationId: orgId,
      name: `${TAG} ${n} links`,
      city: "",
      pars: JSON.stringify(PARS),
      yards: JSON.stringify(new Array(18).fill(400)),
      strokeIndex: JSON.stringify(SI),
    },
    select: { id: true },
  });
  const tee = await prisma.tee.create({
    data: { courseId: course.id, name: "Medal", position: 0, courseRating: 71.4, slopeRating: 128, par: 72 },
    select: { id: true },
  });
  const ev = await prisma.event.create({
    data: {
      name: `${TAG} ${n} medal`,
      organizationId: orgId,
      status: "live",
      launchedAt: new Date(),
      format: "stroke",
      dates: "",
      course: "",
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}-${n}`,
      customPars: JSON.stringify(PARS),
      customStrokeIndex: JSON.stringify(SI),
      customYards: JSON.stringify(new Array(18).fill(400)),
      defaultTeeId: tee.id,
      scoreApproval: "staff",
    },
    select: { id: true },
  });
  await prisma.eventCourse.create({ data: { eventId: ev.id, courseId: course.id } });
  const r1 = (
    await prisma.stage.create({
      data: { eventId: ev.id, position: 0, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 95 },
      select: { id: true },
    })
  ).id;
  if (cy.cutAfter) {
    await prisma.stage.create({
      data: {
        eventId: ev.id, position: 1, type: "Stroke Play Round", format: "Individual Stroke Play", holes: 18, scoringBasis: "gross", handicapAllowance: 95,
        cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2,
      },
    });
  }
  const id = {} as Record<Who, string>;
  for (const [i, f] of FIELD.entries()) {
    const p = await prisma.player.create({
      data: { eventId: ev.id, name: f.name, email: `${TAG}-${n}-${f.who.toLowerCase()}@example.invalid`, seed: i + 1, status: "confirmed", handicap: 8.4 },
      select: { id: true },
    });
    id[f.who] = p.id;
    const mine = f.who === "Cy";
    const approved = !mine || cy.status === "approved";
    await prisma.scorecard.create({
      data: {
        eventId: ev.id, stageId: r1, playerId: p.id, strokes: JSON.stringify(mine ? (cy.card ?? f.card) : f.card),
        status: approved ? "approved" : "entered",
        ...(approved ? { approvedBy: "zz committee", approvedAt: new Date() } : {}),
      },
    });
  }
  await prisma.account.create({ data: { eventId: ev.id, name: `${TAG} Admin`, email: `${TAG}-admin@example.invalid`, role: "admin" } });
  jar.clear();
  await createSession(adminUser);
  await setActiveEvent(ev.id);
  return { eventId: ev.id, r1, id };
}

const cardStatus = async (b: Built, who: Who) => (await prisma.scorecard.findFirstOrThrow({ where: { stageId: b.r1, playerId: b.id[who] }, select: { status: true } })).status;
const closedAt = async (b: Built) => (await prisma.stage.findUniqueOrThrow({ where: { id: b.r1 }, select: { closedAt: true } })).closedAt;
const status = async (b: Built) => (await prisma.event.findUniqueOrThrow({ where: { id: b.eventId }, select: { status: true } })).status;

beforeAll(async () => {
  await cleanup();
  orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } })).id;
  adminUser = (
    await prisma.user.create({
      data: { email: `${TAG}-admin@example.invalid`, name: `${TAG} Admin`, password: "x:unusable", emailVerifiedAt: new Date() },
      select: { id: true },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
}, 60_000);

describe("a stroke card with a hole missing that the committee approved", () => {
  it("Close Round 1 still names him: the secretary is asked about zz-Cy Ode’s card, with a hole missing, before the round is closed", async () => {
    const b = await medal({ status: "approved" });
    const asked = await setRoundClosed(b.r1, true);
    expect(asked.ok, "the round was closed over a card with a hole missing, and nobody was named").toBe(false);
    expect(asked.error ?? "", "the question does not name the player who then holds no place").toContain("zz-Cy Ode");
    expect(await closedAt(b), "asked, and closed anyway").toBeNull();
  }, 120_000);

  it("Make results final still names him: the secretary is asked about zz-Cy Ode’s card before the result is final", async () => {
    const b = await medal({ status: "approved" });
    const asked = await setEventStatus(b.eventId, "completed", true);
    expect(asked.ok, "the result was declared final over a card with a hole missing, and nobody was named").toBe(false);
    expect(asked.error ?? "", "the question does not name the player who then holds no place").toContain("zz-Cy Ode");
    expect(await status(b)).toBe("live");
    expect(await closedAt(b)).toBeNull();
  }, 120_000);

  it("CONTROL (green today): the same card not approved: Close Round 1 asks, naming him", async () => {
    const b = await medal({ status: "entered" });
    expect(await setRoundClosed(b.r1, true)).toEqual({
      ok: false,
      needsUnsignedConfirm: true,
      // Named once, for the hole and what it costs, never again as not approved (ruling 2 of sheet h; the signed words C1 and C14).
      error: "zz-Cy Ode’s card has a hole with no score, so that player will have no place in Round 1. Close Round 1 anyway?",
    });
    expect(await closedAt(b)).toBeNull();
  }, 120_000);

  it("CONTROL (green today): his card complete and approved: Close Round 1 asks nothing and closes", async () => {
    const b = await medal({ card: cardOf(70), status: "approved" });
    expect(await setRoundClosed(b.r1, true)).toEqual({ ok: true });
    expect(await closedAt(b)).not.toBeNull();
  }, 120_000);

  /**
   * A CUT COMES OUT OF THE ROUND (design A1 and A15; the correction list's point 7). The cut has its own sentence for a
   * player with no full card, so the FIRST close, which makes the cut, leaves the naming to it: he is named once in the
   * whole question, never by both sentences. A cut made AGAIN (the round opened and closed again) says nothing of a short
   * card, so there the close's own sentence names him, once.
   */
  const times = (said: string, name: string) => said.split(name).length - 1;

  it("a FIRST cut follows: he is named once in the whole question, by the cut's own sentence", async () => {
    const b = await medal({ status: "approved", cutAfter: true });
    const asked = await setRoundClosed(b.r1, true);
    expect([asked.ok, asked.needsUnsignedConfirm], "the round was closed and its cut made over a short card, unasked").toEqual([false, true]);
    const said = asked.error ?? "";
    expect(times(said, "zz-Cy Ode"), `named ${times(said, "zz-Cy Ode")} times in: ${said}`).toBe(1);
    expect(said).toContain("zz-Cy Ode has no full card for Round 1");
    expect(said, "the close's own sentence was said as well as the cut's").not.toContain("hole with no score");
    expect(await closedAt(b)).toBeNull();
  }, 120_000);

  it("the cut made AGAIN: opened and closed again, he is named once, by the close's own sentence", async () => {
    const b = await medal({ status: "approved", cutAfter: true });
    expect(await setRoundClosed(b.r1, true, true), "STAGING: Close anyway, and the cut is made").toEqual({ ok: true });
    expect((await setRoundClosed(b.r1, false)).ok, "STAGING: the round is opened again").toBe(true);
    const asked = await setRoundClosed(b.r1, true);
    expect([asked.ok, asked.needsUnsignedConfirm], "the round was closed again over a short card, unasked").toEqual([false, true]);
    const said = asked.error ?? "";
    expect(times(said, "zz-Cy Ode"), `named ${times(said, "zz-Cy Ode")} times in: ${said}`).toBe(1);
    expect(said).toContain("zz-Cy Ode’s card has a hole with no score, so that player will have no place in Round 1.");
    expect(said).not.toContain("no full card");
    expect(await closedAt(b)).toBeNull();
    expect(await setRoundClosed(b.r1, true, true)).toEqual({ ok: true });
    expect(await closedAt(b)).not.toBeNull();
  }, 120_000);

  it("GREEN TODAY, ruling 17: closed, he has no score for the round and no place, and the winner is the best complete card", async () => {
    const b = await medal({ status: "approved" });
    const open = (await loadEventState(b.eventId))!.strokeStandings.find((s) => s.player.id === b.id.Cy)!;
    // 67 through 17 against a par of 69 for the holes he holds.
    expect([open.ranked, open.rank, open.thru, open.gross, open.toPar], "STAGING: while the round is open he is in play, and leads").toEqual([true, 1, 17, 67, -2]);
    // Whatever the close asks once cured, the committee says yes.
    expect(await setRoundClosed(b.r1, true, true), "STAGING: Close anyway").toEqual({ ok: true });
    const state = (await loadEventState(b.eventId))!;
    const who = (playerId: string) => (Object.keys(b.id) as Who[]).find((k) => b.id[k] === playerId)!;
    const placed = state.strokeStandings
      .filter((s) => s.ranked)
      .sort((x, y) => x.rank - y.rank)
      .map((s) => ({ who: who(s.player.id), rank: s.rank, gross: s.gross }));
    expect(placed, "an approved card of 17 holes was ranked among finished totals (Rule 3.3c)").toEqual([
      { who: "Abe", rank: 1, gross: 74 },
      { who: "Bea", rank: 2, gross: 76 },
      { who: "Dee", rank: 3, gross: 80 },
    ]);
    const cy = state.strokeStandings.find((s) => s.player.id === b.id.Cy);
    expect(cy, "the short card vanished from the board").toBeTruthy();
    expect([cy!.ranked, cy!.rank, cy!.thru, cy!.holesOwed]).toEqual([false, 0, 17, 18]);
  }, 120_000);

  it("PINS TODAY, NOT RULED (a question for Golf): “Approve anyway” takes the card with a hole missing, and it reads approved", async () => {
    // Ruling 17 gives Certify's refusal of this card and is silent on the committee's approval. If Golf rules that the
    // approval is refused too, this row is rewritten to the refusal's words; until then it says what is true.
    const b = await medal({ status: "entered" });
    expect(await approveScorecard(b.r1, b.id.Cy, await cardAsShown(prisma, b.r1, b.id.Cy))).toEqual({ ok: true });
    expect(await cardStatus(b, "Cy")).toBe("approved");
  }, 120_000);
});

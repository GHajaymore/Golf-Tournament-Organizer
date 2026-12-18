import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * THE EVENT'S OWN CARD DOES NOT CHANGE UNDER A SCORED CARD (D8).
 *
 * Par and stroke index decide Stableford points, net scores, the net double
 * bogey cap and where the strokes fall (Rules of Golf, Rule 21.1 and the Rules of
 * Handicapping on stroke allocation by stroke index). A card rewritten
 * after somebody has played on it silently re-scores a finished competition.
 *
 * The rule, decided by the product and read by the Golf Pro: the event's own
 * card follows the tee doors (`setEventDefaultTee` is refused once a round of
 * cards is scored). Once a card is scored on it, a change of par or stroke
 * index is refused in words and nothing is written; a completed event always
 * refuses until results are reopened; the SAME values sent again are no change
 * and are let through. A committee that printed a wrong index corrects it
 * through the reopen path, on the record, never silently.
 *
 * `saveCustomCourse` asks the rule (`eventCardRefusal`, `domain/round-change.ts`)
 * before it writes. The two refusal cells were pinned with `it.fails` while the
 * defect stood and are plain tests since the fix; the controls were green
 * before it and stay green.
 *
 *   npx vitest run --config vitest.audit.config.ts custom-course-card-after-play
 */

const prisma = new PrismaClient();
const TAG = "zz-d8-cardplay";
const email = `${TAG}.staff@example.invalid`;

let session: { eventId: string; email: string; viewRole: string; name: string; role: string; userId: string; accountId: string } | null = null;

vi.mock("@/lib/auth", () => ({ getSession: async () => session }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));

const { saveCustomCourse } = await import("@/app/actions/tournament");

// A valid 18-hole card (par 72), stroke index 1..18 each once.
const PARS = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const YARDS = [380, 365, 160, 520, 400, 390, 175, 410, 505, 385, 370, 150, 530, 405, 395, 180, 415, 500];
const SI = [7, 11, 17, 3, 9, 1, 15, 5, 13, 8, 12, 18, 4, 10, 2, 16, 6, 14];
// Different par (hole 1 becomes a par 5, hole 4 a par 4: still par 72) and a swapped index.
const OTHER_PARS = [5, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5];
const OTHER_SI = [11, 7, 17, 3, 9, 1, 15, 5, 13, 8, 12, 18, 4, 10, 2, 16, 6, 14];
const COURSE = `${TAG} links`;
const FULL = [4, 5, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 5, 4, 3, 4, 4];

// The Golf Pro's words (ruling of 9 Dec 2026). The cells pin the REFUSAL in these words and an unchanged
// card, never the way out, so the later correct-and-re-score door can replace the clear-scores route.
const SCORED_WORDS = "Round 1 has scores worked out on this card, so its par and stroke index are held. Clear Round 1’s scores on Score entry first.";
const COMPLETED_WORDS = "The tournament is completed, so its course card is final. An Organizer can reopen it on the dashboard.";

const ids = { org: "", event: "", stage: "", player: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function stored() {
  const e = await prisma.event.findUnique({ where: { id: ids.event }, select: { customPars: true, customStrokeIndex: true, customYards: true } });
  return { pars: JSON.parse(e?.customPars || "[]"), si: JSON.parse(e?.customStrokeIndex || "[]"), yards: JSON.parse(e?.customYards || "[]") };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} medal`,
      status: "live",
      dates: "",
      course: COURSE,
      city: "",
      address: "",
      regDeadline: "",
      shareToken: `${TAG}-${process.pid}`,
    },
  });
  await prisma.account.create({ data: { eventId: event.id, email, name: "zz staff", role: "admin" } });
  const stage = await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18 } });
  const player = await prisma.player.create({ data: { eventId: event.id, name: `${TAG} golfer`, email: `${TAG}.p@example.invalid`, seed: 1, status: "confirmed" } });
  Object.assign(ids, { org: org.id, event: event.id, stage: stage.id, player: player.id });
});

beforeEach(async () => {
  session = { eventId: ids.event, email, viewRole: "admin", name: "zz staff", role: "admin", userId: "zz", accountId: "" };
  await prisma.scorecard.deleteMany({ where: { eventId: ids.event } });
  await prisma.event.update({
    where: { id: ids.event },
    data: {
      status: "live",
      completedAt: null,
      course: COURSE,
      customPars: JSON.stringify(PARS),
      customYards: JSON.stringify(YARDS),
      customStrokeIndex: JSON.stringify(SI),
    },
  });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

async function scoreOneCard() {
  await prisma.scorecard.create({ data: { eventId: ids.event, stageId: ids.stage, playerId: ids.player, strokes: JSON.stringify(FULL) } });
}

describe("the event's own card under scored cards (D8)", () => {
  // ── The refusals (D8). ───────────────────────────────────────────────────
  it("refuses a different par or stroke index once a card is scored, in words, and leaves the stored card alone", async () => {
    await scoreOneCard();
    const res = await saveCustomCourse(COURSE, "", OTHER_PARS, YARDS, OTHER_SI);
    expect(res.ok).toBe(false);
    expect(res.error).toBe(SCORED_WORDS);
    const now = await stored();
    expect(now.pars).toEqual(PARS);
    expect(now.si).toEqual(SI);
  });

  it("a completed event always refuses a changed card, until results are reopened", async () => {
    await scoreOneCard();
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed", completedAt: new Date() } });
    const res = await saveCustomCourse(COURSE, "", OTHER_PARS, YARDS, OTHER_SI);
    expect(res.ok).toBe(false);
    expect(res.error).toBe(COMPLETED_WORDS);
    const now = await stored();
    expect(now.pars).toEqual(PARS);
    expect(now.si).toEqual(SI);
  });

  // ── Controls: green before the fix, green after it. ──────────────────────
  it("control: with no card scored, a changed card saves", async () => {
    const res = await saveCustomCourse(COURSE, "", OTHER_PARS, YARDS, OTHER_SI);
    expect(res.ok).toBe(true);
    const now = await stored();
    expect(now.pars).toEqual(OTHER_PARS);
    expect(now.si).toEqual(OTHER_SI);
  });

  it("control: the same values sent again are no change, even with a card scored", async () => {
    await scoreOneCard();
    const res = await saveCustomCourse(COURSE, "", PARS, YARDS, SI);
    expect(res.ok).toBe(true);
    const now = await stored();
    expect(now.pars).toEqual(PARS);
    expect(now.si).toEqual(SI);
  });

  it("control: a completed event's own card sent again with no lengths is no change (blank lengths are stored as none)", async () => {
    const none = new Array<number>(18).fill(0);
    expect((await saveCustomCourse(COURSE, "", PARS, none, SI)).ok).toBe(true);
    const row = await prisma.event.findUniqueOrThrow({ where: { id: ids.event }, select: { customYards: true } });
    expect(row.customYards, "blank lengths are no longer stored as none: this cell proves nothing").toBe("[]");
    await scoreOneCard();
    await prisma.event.update({ where: { id: ids.event }, data: { status: "completed", completedAt: new Date() } });
    const again = await saveCustomCourse(COURSE, "", PARS, none, SI);
    expect(again.error).toBeUndefined();
    expect(again.ok).toBe(true);
  });

  it("control: a FIRST card where the event had none is open even with a round played (nothing was worked out on no card)", async () => {
    await scoreOneCard();
    await prisma.event.update({ where: { id: ids.event }, data: { customPars: "", customYards: "", customStrokeIndex: "" } });
    const res = await saveCustomCourse(COURSE, "", PARS, YARDS, SI);
    expect(res.ok).toBe(true);
    const now = await stored();
    expect(now.pars).toEqual(PARS);
    expect(now.si).toEqual(SI);
  });

  it("control: the fixture really holds a scored card (a refusal cell cannot pass on an empty event)", async () => {
    await scoreOneCard();
    const n = await prisma.scorecard.count({ where: { eventId: ids.event } });
    expect(n).toBe(1);
    const e = await prisma.event.findUnique({ where: { id: ids.event }, select: { status: true } });
    expect(e?.status).toBe("live");
  });
});

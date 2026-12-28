import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * AN ENTRY'S HANDICAP EDITED ON A CASUAL ROUND WITH A PRIZE ALREADY GIVEN (placed by the QA Director, 27 Dec 2026, section 22 (c)).
 * Test Engineer, 28 Dec 2026, written before the build, on real rows, pressed at the app's own door.
 *
 * A casual round takes a corrected handicap at once: the figure the round froze for that player is let go, and the round reads
 * the new one (`casual-handicap-correction.audit.test.ts`). Once a prize has been given on the round, the strokes it was given on
 * stay: the frozen figure is not let go by an edit of the entry, so the net score the prize stands on does not move under it.
 *
 * BY HAND (net is the gross less the whole playing handicap, Rule 3.3; no tees, so 100% of the index):
 *   Ann plays off 10.  Thirteen fives and five fours are 65 + 20 = 85: net 75.
 *   Bea plays off 10.  Ten fives and eight fours are 50 + 32 = 82: net 72.  Low net is Bea's by three.
 *   The host then types 4 for Bea. Read off 4 she would be net 78 and three behind Ann.
 *     Prize given:  Bea still plays this round off 10 (net 72), and the prize is still hers.
 *     No prize yet: Bea plays this round off 4, as today.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/an-entry-edit-leaves-a-prized-rounds-strokes.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));

const { updateSignup } = await import("@/app/actions/tournament");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

const watch = new PrismaClient();
const MARK = "zz-edit-prize";
const RUN = randomBytes(4).toString("hex");
const FIVES = new Array<number>(18).fill(5);
/** Thirteen fives and five fours: 85. */
const ANNS = FIVES.map((s, i) => (i < 13 ? s : 4));
/** Ten fives and eight fours: 82. */
const BEAS = FIVES.map((s, i) => (i < 10 ? s : 4));
let made = 0;

async function cleanup() {
  const clubs = (await watch.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
  await watch.event.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

interface Casual {
  eventId: string;
  stageId: string;
  ann: string;
  bea: string;
}

/** A casual net round, both cards in and both players frozen at 10 for it, the host at the desk. `prize`: low net given to Bea. */
async function casual(prize: boolean): Promise<Casual> {
  made += 1;
  const { id: organizationId } = await watch.organization.create({ data: { name: `${MARK} club ${made} ${RUN}`, kind: "club" } });
  const email = `${MARK}.host.${made}.${RUN}@example.invalid`;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name: `${MARK} round ${made} ${RUN}`, shape: "match", status: "live",
      dates: "", course: "Home", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${made}-${RUN}`,
    },
  });
  await watch.account.create({ data: { eventId, email, name: `${MARK} host`, role: "admin" } });
  const { id: stageId } = await watch.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const player = async (who: string, seed: number, strokes: number[]) => {
    const { id } = await watch.player.create({
      data: { eventId, name: `${MARK} ${who}`, email: `${MARK}.${made}.${RUN}.${who}@example.invalid`.toLowerCase(), seed, status: "confirmed", handicap: 10 },
    });
    await watch.scorecard.create({ data: { eventId, stageId, playerId: id, strokes: JSON.stringify(strokes) } });
    await watch.roundHandicap.create({ data: { eventId, stageId, playerId: id, frozen: 10, frozenAt: new Date() } });
    return id;
  };
  const ann = await player("Ann", 1, ANNS);
  const bea = await player("Bea", 2, BEAS);
  if (prize) await watch.prize.create({ data: { eventId, position: 0, category: "Low net", winnerId: bea } });
  session = { eventId, email, viewRole: "admin", name: `${MARK} host`, role: "admin", userId: `${MARK}-user`, accountId: "" };
  return { eventId, stageId, ann, bea };
}

const frozenOf = async (t: Casual, playerId: string) => (await watch.roundHandicap.findFirst({ where: { stageId: t.stageId, playerId } }))?.frozen ?? null;
/** The strokes each plays this round off, as every screen of the round reads them. */
const playsOff = async (t: Casual) => {
  const state = (await loadEventStateUncached(t.eventId))!;
  return { Ann: state.strokeHandicapFor(t.ann, t.stageId), Bea: state.strokeHandicapFor(t.bea, t.stageId) };
};
/** The Golf Product Lead's sentence of 28 Dec 2026, letter for letter. */
const HAS_A_WINNER = "This round already has a winner, so its handicaps stay as they were played. Take the winner off first, then change the handicap.";
const entryOf = async (playerId: string) => (await watch.player.findUniqueOrThrow({ where: { id: playerId }, select: { handicap: true } })).handicap;
const lowNet = async (t: Casual) => (await watch.prize.findFirst({ where: { eventId: t.eventId, category: "Low net" }, select: { winnerId: true } }))?.winnerId ?? null;

beforeAll(cleanup);
afterAll(async () => {
  try {
    session = null;
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("the host types 4 for Bea on a casual round scored off 10", () => {
  it("CONTROL: the fixture is the case worked by hand: 85 and 82, both off 10", async () => {
    expect(ANNS.reduce((a, b) => a + b, 0)).toBe(85);
    expect(BEAS.reduce((a, b) => a + b, 0)).toBe(82);
    const t = await casual(true);
    expect(await playsOff(t)).toEqual({ Ann: 10, Bea: 10 });
    expect(await lowNet(t)).toBe(t.bea);
  });

  it("low net was given to Bea: refused in the ruled words, her entry still reads 10, the round's figure for her stays frozen at 10, she still plays it off 10, and the prize is hers", async () => {
    const t = await casual(true);
    expect(await updateSignup(t.bea, { handicap: 4 })).toEqual({ ok: false, error: HAS_A_WINNER });
    expect(await entryOf(t.bea), "nothing of a refused edit is written").toBe(10);
    expect(await frozenOf(t, t.bea)).toBe(10);
    expect(await playsOff(t)).toEqual({ Ann: 10, Bea: 10 });
    expect(await lowNet(t)).toBe(t.bea);
  });

  it("CONTROL: no prize given: saved, her figure for the round is let go, and the round plays her off 4 as today", async () => {
    const t = await casual(false);
    expect(await updateSignup(t.bea, { handicap: 4 })).toMatchObject({ ok: true });
    expect(await frozenOf(t, t.bea)).toBeNull();
    expect(await playsOff(t)).toEqual({ Ann: 10, Bea: 4 });
    expect(await frozenOf(t, t.ann), "and nobody else's figure moves").toBe(10);
  });

  it("CONTROL: low net was given and it is Bea's NAME that is edited: saved, and nothing of the round moves", async () => {
    const t = await casual(true);
    expect(await updateSignup(t.bea, { name: `${MARK} Bea B` })).toMatchObject({ ok: true });
    expect(await frozenOf(t, t.bea)).toBe(10);
    expect(await lowNet(t)).toBe(t.bea);
  });

  it("no prize, and Bea is the champion on the club's board: refused in the same words, and her figure stays frozen at 10", async () => {
    const t = await casual(false);
    const { organizationId, name } = await watch.event.findUniqueOrThrow({ where: { id: t.eventId }, select: { organizationId: true, name: true } });
    await watch.honoursEntry.create({ data: { organizationId, eventId: t.eventId, eventName: name, playerId: t.bea, championName: `${MARK} Bea` } });
    expect(await updateSignup(t.bea, { handicap: 4 })).toEqual({ ok: false, error: HAS_A_WINNER });
    expect(await entryOf(t.bea)).toBe(10);
    expect(await frozenOf(t, t.bea)).toBe(10);
  });

  it("CONTROL: low net was given and the host types the 10 she has: saved, and nothing of the round moves", async () => {
    const t = await casual(true);
    expect(await updateSignup(t.bea, { handicap: 10 })).toMatchObject({ ok: true });
    expect(await frozenOf(t, t.bea)).toBe(10);
    expect(await lowNet(t)).toBe(t.bea);
  });

  it("CONTROL: only nearest the pin was given, which no score decides: saved, and the round plays her off 4", async () => {
    const t = await casual(false);
    await watch.prize.create({ data: { eventId: t.eventId, position: 0, category: "Nearest the pin", winnerId: t.ann } });
    expect(await updateSignup(t.bea, { handicap: 4 })).toMatchObject({ ok: true });
    expect(await frozenOf(t, t.bea)).toBeNull();
    expect(await playsOff(t)).toEqual({ Ann: 10, Bea: 4 });
  });
});

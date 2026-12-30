import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A ROUND'S SCORES CLEARED UNDER A PRIZE ALREADY GIVEN (placed by the QA Director, 27 Dec 2026, section 22 (c)). Test Engineer,
 * 28 Dec 2026, written before the build, on real rows, pressed at the app's own door.
 *
 * A prize a score decides stands on the scores it was given on. Clear scores takes those scores away, so the prize goes back to
 * be confirmed, with one line on the record, as it does at every other door that changes a result (golf ruling of 27 Dec 2026,
 * no. 4: "did anything the prize stood on change"). A prize no score decides (nearest the pin) stays. With no prize given, the
 * clear is what it was.
 *
 * BY HAND (net is the gross less the whole playing handicap, Rule 3.3; no tees, so 100% of the figure given):
 *   Cal has no handicap index, and the committee gave him 18.  Eighteen fives are 90: net 72.
 *   Dee plays off 10.  Eleven fives and seven fours are 55 + 28 = 83: net 73.
 *   Low net is Cal's by one. With the round cleared there is no net score at all for the prize to stand on.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-cleared-round-asks-its-prizes-again.audit.test.ts
 */
let session: Record<string, unknown> | null = null;
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { clearAsShown } = await import("./clear-as-shown");
const { correctionColumns } = await import("./correction-fixture");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { loadEventStateUncached } = await import("@/lib/services/tournament");

const watch = new PrismaClient();
const MARK = "zz-clear-prize";
const RUN = randomBytes(4).toString("hex");
const FIVES = new Array<number>(18).fill(5);
/** Eleven fives and seven fours: 83. */
const DEES = FIVES.map((s, i) => (i < 11 ? s : 4));
let made = 0;

async function cleanup() {
  const clubs = (await watch.organization.findMany({ where: { name: { startsWith: MARK } }, select: { id: true } })).map((o) => o.id);
  await watch.event.deleteMany({ where: { organizationId: { in: clubs } } });
  await watch.organization.deleteMany({ where: { name: { startsWith: MARK } } });
}

interface Medal {
  eventId: string;
  stageId: string;
  cal: string;
  dee: string;
}

/** One net medal round with both cards in, open, and the Organizer at the desk. `given`: the prize lines Cal holds; nearest the pin is Dee's. */
async function medal(given: readonly string[], nearestThePin = true): Promise<Medal> {
  made += 1;
  const { id: organizationId } = await watch.organization.create({ data: { name: `${MARK} club ${made} ${RUN}`, kind: "club" } });
  const name = `${MARK} medal ${made} ${RUN}`;
  const { id: eventId } = await watch.event.create({
    data: {
      organizationId, name, status: "live", shape: "series", format: "stroke", ...correctionColumns(name, "rounds"),
      dates: "", course: "", city: "", address: "", regDeadline: "", shareToken: `${MARK}-${made}-${RUN}`,
      customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: JSON.stringify([7, 15, 3, 11, 1, 17, 5, 13, 9, 10, 4, 16, 2, 12, 8, 18, 6, 14]),
    },
  });
  const { id: stageId } = await watch.stage.create({
    data: { eventId, position: 0, type: "Stroke Play Round", format: "Stroke Play", holes: 18, scoringBasis: "net", handicapAllowance: 100 },
  });
  const player = async (who: string, seed: number, handicap: number, handicapSource: string) =>
    (await watch.player.create({
      data: { eventId, name: `${MARK} ${who}`, email: `${MARK}.${made}.${RUN}.${who}@example.invalid`.toLowerCase(), handicap, handicapSource, seed, status: "confirmed" },
    })).id;
  const cal = await player("Cal", 1, 0, "none");
  const dee = await player("Dee", 2, 10, "manual");
  await watch.roundHandicap.create({ data: { eventId, stageId, playerId: cal, override: 18 } });
  await watch.scorecard.create({ data: { eventId, stageId, playerId: cal, strokes: JSON.stringify(FIVES), status: "entered" } });
  await watch.scorecard.create({ data: { eventId, stageId, playerId: dee, strokes: JSON.stringify(DEES), status: "entered" } });
  await freezeRoundHandicaps(eventId, stageId);
  for (const [position, category] of given.entries()) await watch.prize.create({ data: { eventId, position, category, winnerId: cal } });
  if (nearestThePin) await watch.prize.create({ data: { eventId, position: given.length, category: "Nearest the pin", winnerId: dee } });
  session = { eventId, email: `${MARK}.staff@example.invalid`, viewRole: "admin", name: `${MARK} staff`, role: "admin", userId: `${MARK}-user`, accountId: "" };
  return { eventId, stageId, cal, dee };
}

const nets = async (t: Medal) => {
  const rows = (await loadEventStateUncached(t.eventId))!.strokeStandings;
  return Object.fromEntries(rows.map((s) => [s.player.name.replace(`${MARK} `, ""), s.net]));
};
const holders = async (t: Medal) =>
  Object.fromEntries((await watch.prize.findMany({ where: { eventId: t.eventId }, orderBy: { position: "asc" }, select: { category: true, winnerId: true } })).map((p) => [p.category, p.winnerId]));
const takenBack = async (t: Medal) =>
  (await watch.auditLog.findMany({ where: { eventId: t.eventId, action: "prize.confirm-again" }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((l) => l.detail);
const cardsLeft = (t: Medal) => watch.scorecard.count({ where: { stageId: t.stageId } });
const cals = async (t: Medal) =>
  watch.roundHandicap.findUniqueOrThrow({ where: { stageId_playerId: { stageId: t.stageId, playerId: t.cal } }, select: { frozen: true, override: true } });
/** The record's line for a prize taken back: the line, who held it, the cause as ruled (Golf Product Lead, 28 Dec 2026), and the words every such line ends on. */
const lineFor = (category: string, winnerId: string) => new RegExp(`^${category}: ${winnerId}, until scores in the round were cleared\\. Confirm the winner again\\.$`);

beforeAll(cleanup);
afterAll(async () => {
  try {
    session = null;
    await cleanup();
  } finally {
    await watch.$disconnect();
  }
});

describe("the Organizer clears a round's scores after low net was given to Cal", () => {
  it("CONTROL: the fixture is the case worked by hand: 72 and 73, Cal holds low net and plays off the committee's 18", async () => {
    expect(FIVES.reduce((a, b) => a + b, 0)).toBe(90);
    expect(DEES.reduce((a, b) => a + b, 0)).toBe(83);
    const t = await medal(["Low net"]);
    expect(await nets(t)).toEqual({ Cal: 72, Dee: 73 });
    expect(await holders(t)).toEqual({ "Low net": t.cal, "Nearest the pin": t.dee });
    expect(await cals(t)).toEqual({ frozen: 18, override: 18 });
  });

  it("the whole round: both cards go, low net is empty with one line that says why, and nearest the pin stands", async () => {
    const t = await medal(["Low net"]);
    expect(await clearAsShown(t.stageId)).toMatchObject({ ok: true, cleared: 2 });
    expect(await cardsLeft(t)).toBe(0);
    expect(await holders(t)).toEqual({ "Low net": null, "Nearest the pin": t.dee });
    const lines = await takenBack(t);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(lineFor("Low net", t.cal));
  });

  it("Dee's card only: the scores the prize was given on are not all there, so low net goes back too", async () => {
    const t = await medal(["Low net"]);
    expect(await clearAsShown(t.stageId, [t.dee])).toMatchObject({ ok: true, cleared: 1 });
    expect(await cardsLeft(t)).toBe(1);
    expect(await holders(t)).toEqual({ "Low net": null, "Nearest the pin": t.dee });
    expect(await takenBack(t)).toHaveLength(1);
  });

  it("low gross as well: every prize a score decides goes back together, one line each", async () => {
    const t = await medal(["Low net", "Low gross"]);
    expect(await clearAsShown(t.stageId)).toMatchObject({ ok: true, cleared: 2 });
    expect(await holders(t)).toEqual({ "Low net": null, "Low gross": null, "Nearest the pin": t.dee });
    const lines = await takenBack(t);
    expect(lines).toHaveLength(2);
    expect(lines.some((l) => lineFor("Low net", t.cal).test(l)) && lines.some((l) => lineFor("Low gross", t.cal).test(l))).toBe(true);
  });
});

describe("what the same press leaves as it was", () => {
  it("CONTROL: no prize given: the round is cleared, the figures it froze are let go, the committee's 18 stays, and nothing is said of prizes", async () => {
    const t = await medal([], false);
    expect(await clearAsShown(t.stageId)).toMatchObject({ ok: true, cleared: 2 });
    expect(await cardsLeft(t)).toBe(0);
    expect(await cals(t)).toEqual({ frozen: null, override: 18 });
    expect(await takenBack(t)).toEqual([]);
  });

  it("CONTROL: only nearest the pin was given: the round is cleared and the prize stays Dee's, with no line", async () => {
    const t = await medal([]);
    expect(await clearAsShown(t.stageId)).toMatchObject({ ok: true, cleared: 2 });
    expect(await holders(t)).toEqual({ "Nearest the pin": t.dee });
    expect(await takenBack(t)).toEqual([]);
  });
});

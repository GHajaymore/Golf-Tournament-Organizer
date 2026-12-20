import "dotenv/config";
import { isValidElement } from "react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { clubToday } from "@/lib/domain/club-clock";
import { PRIZE_CONFIRM_AGAIN, TOURNAMENT_REOPENED, prizeTakenBackDetail } from "@/lib/domain/confirm-again";

/**
 * A PRIZE LIST OPENED IS A PRIZE LIST UNCHANGED (rows P1 and P2 of the QA rulings of 20 Dec 2026), on real rows.
 *
 * How a prize line's words are read is about to change. Reading is not storing: a tournament whose prizes are already won has to
 * come through the release with every prize, every winner and every amount as it was, and not one new line on its record. So the
 * screens that show a prize are opened as Next opens them, over a tournament with play over and one completed, and the rows are
 * read before and after. What each screen hands over for drawing is worked out by hand below, never read back from the code.
 *
 * EVERY TEST HERE IS A CONTROL: green before the change and green after it. That is the before and after the ruling asks for.
 *
 * Throwaway club, invented names, `@example.invalid`, deleted before and after.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-prize-list-opened-changes-nothing.audit.test.ts
 */

/** Who is looking, and which redesigned screens they are shown. A redirect is a failure that names the address. */
const asked = vi.hoisted(() => ({ viewer: {} as object, shown: [] as string[] }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (f: (...a: unknown[]) => unknown) => f }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/page-helpers", async (original) => ({
  ...(await original<object>()),
  requireScreen: async () => asked.viewer,
  requirePlayingViewer: async () => asked.viewer,
  requireAccountViewer: async () => asked.viewer,
}));
vi.mock("@/lib/services/screens-shown", async (original) => ({
  ...(await original<object>()),
  screensShownFor: async () => new Set(asked.shown),
  previewModeNow: async () => null,
  keepingPreview: async (path: string) => path,
}));

const { prizeAwardWhenNow } = await import("@/lib/services/prize-field");
const { secretaryHomeFor } = await import("@/lib/services/whats-next");
const { eventNextFor } = await import("@/lib/services/event-next");

const prisma = new PrismaClient();
const TAG = "zz-prizeopen";
const RUN = randomBytes(4).toString("hex");
const ZONE = "Europe/London";
let orgId = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}
beforeAll(async () => {
  await cleanup();
  orgId = (
    await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: ZONE, subscription: { create: { plan: "club", planTermsApply: true } } } })
  ).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const FLIGHTS: Array<[flight: string, golfers: string[]]> = [
  ["A", ["a1", "a2"]],
  ["B", ["b1", "b2"]],
  ["C", ["c1", "c2"]],
  ["Gross division", ["g1", "g2"]],
];
const called = (golfer: string) => `${TAG} ${golfer}`;

/**
 * The prizes as a club left them: what each is called, its amount and who holds it. b1 is not in Flight C and "Seniors" is no
 * flight at all: the committee gave those prizes, and nothing that opens a page may have a second opinion. The last was c2's
 * until the tournament was reopened, and waits to be confirmed again.
 */
const PRIZES: Array<{ category: string; detail: string; amount: number; holder: string | null }> = [
  { category: "C — Winner", detail: "The Founders' Salver", amount: 50, holder: "b1" },
  { category: "Flight  C — Best net", detail: "", amount: 40, holder: "c1" },
  { category: "Gross division — Winner", detail: "", amount: 30, holder: "g1" },
  { category: "Seniors — Winner", detail: "", amount: 25, holder: "a1" },
  { category: "Skins — Winner", detail: "", amount: 20, holder: null },
  { category: "Flight C Gold medal", detail: "", amount: 15, holder: null },
  { category: "Flight C — Best gross", detail: "", amount: 10, holder: null },
];

type Stage = "play over" | "completed";

/** Two rows open a tournament at the same stage, and a share link belongs to one event: each is given its own number. */
let made = 0;
async function tournament(stage: Stage) {
  const nth = (made += 1);
  const mark = `${TAG}-${stage === "completed" ? "done" : "over"}-${nth}-${RUN}`;
  const today = clubToday(ZONE);
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId: orgId, name: `${TAG} ${stage} ${nth} ${RUN}`, status: stage === "completed" ? "completed" : "live", launchedAt: new Date(),
      completedAt: stage === "completed" ? new Date() : null, shape: "single", dates: "", startOn: today, endOn: today, format: "stroke",
      course: "", city: "", address: "", regDeadline: "", shareToken: mark,
      customPars: JSON.stringify(new Array(18).fill(4)), customYards: JSON.stringify(new Array(18).fill(400)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const round = await prisma.stage.create({
    data: {
      eventId, position: 0, holes: 18, description: "Round 1", type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "gross",
      handicapAllowance: 100, playedOn: today, closedAt: new Date(),
    },
  });
  const ids = new Map<string, string>();
  for (const [position, [name, golfers]] of FLIGHTS.entries()) {
    const flight = await prisma.group.create({ data: { eventId, name, position } });
    for (const golfer of golfers) {
      const seed = ids.size + 1;
      const email = `${mark}-${golfer}@example.invalid`;
      const player = await prisma.player.create({ data: { eventId, groupId: flight.id, name: called(golfer), email, seed, status: "confirmed", handicap: 0 } });
      await prisma.account.create({ data: { eventId, name: called(golfer), email, role: "player" } });
      ids.set(golfer, player.id);
      // Level par, and a shot more for each golfer after the first, so nobody is level with anybody.
      await prisma.scorecard.create({
        data: { eventId, stageId: round.id, playerId: player.id, strokes: JSON.stringify(Array.from({ length: 18 }, (_, hole) => (hole < seed - 1 ? 5 : 4))), status: "approved" },
      });
    }
  }
  const desk = `${mark}-desk@example.invalid`;
  await prisma.account.create({ data: { eventId, name: called("secretary"), email: desk, role: "admin" } });
  for (const [i, { holder, ...line }] of PRIZES.entries())
    await prisma.prize.create({ data: { ...line, eventId, position: i + 1, winnerId: holder ? ids.get(holder)! : null } });
  await prisma.auditLog.create({
    data: { eventId, actor: called("secretary"), action: PRIZE_CONFIRM_AGAIN, detail: prizeTakenBackDetail("Flight C — Best gross", ids.get("c2")!, TOURNAMENT_REOPENED) },
  });

  const staff = { eventId, email: desk, name: called("secretary"), role: "admin" as const, viewRole: "admin" as const, userId: "", accountId: "", guest: null };
  const player = (golfer: string) => ({
    eventId, email: `${mark}-${golfer}@example.invalid`, name: called(golfer), role: "player" as const, viewRole: "player" as const, userId: "", accountId: "", guest: null,
  });
  return { eventId, staff, player };
}

type Part = { props: Record<string, unknown> };
/** Every element a page answers with, and what each was handed. Its parts are not drawn. */
function partsOf(node: unknown, out: Part[] = []): Part[] {
  if (Array.isArray(node)) for (const n of node) partsOf(n, out);
  else if (isValidElement(node)) {
    const part = node as unknown as Part;
    out.push(part);
    for (const value of Object.values(part.props)) partsOf(value, out);
  }
  return out;
}
type Row = Record<string, unknown>;
/** The list of prizes a page hands to whatever draws it: the first part with one that carries this column. */
function listOn(page: unknown, from: (props: Record<string, unknown>) => unknown, column: string): Row[] {
  for (const { props } of partsOf(page)) {
    const list = from(props);
    if (Array.isArray(list) && list.length > 0 && column in (list[0] as Row)) return list as Row[];
  }
  throw new Error(`the screen draws no list of prizes with a "${column}" in it`);
}
const only = (rows: Row[], ...columns: string[]) => rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));

type Fixture = Awaited<ReturnType<typeof tournament>>;

/** The five screens, opened one after another as the person each is for, and What's next worked out for the secretary. */
async function openEverything(t: Fixture, golfer: string) {
  const [{ default: Prizes }, { default: Money }, { default: Report }, { default: Board }, { default: Season }] = await Promise.all([
    import("@/app/(app)/prizes/page"),
    import("@/app/(app)/money/page"),
    import("@/app/(app)/reports/final/page"),
    import("@/app/(player)/me/board/page"),
    import("@/app/(player)/me/season/page"),
  ]);
  const nothingAsked = () => Promise.resolve({});
  asked.viewer = t.staff;
  asked.shown = [];
  const prizes = await Prizes({ searchParams: nothingAsked() });
  asked.shown = ["money"];
  const money = await Money({ searchParams: nothingAsked() });
  asked.shown = [];
  const report = await Report({ searchParams: nothingAsked() });
  asked.viewer = t.player(golfer);
  const board = await Board({ searchParams: nothingAsked() });
  const season = await Season();
  const home = await secretaryHomeFor(t.staff);
  const next = await eventNextFor(t.eventId, clubToday(ZONE));
  return { prizes, money, report, board, season, home, next };
}

/** Every column of every prize, and every line of the record. */
const stored = async (eventId: string) => ({
  prizes: await prisma.prize.findMany({ where: { eventId }, orderBy: { position: "asc" } }),
  record: await prisma.auditLog.findMany({ where: { eventId }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
});

describe.each<[stage: Stage, step: string, seasonAmount: string]>([
  ["play over", "play-over", ""],
  ["completed", "completed", "$50.00"],
])("a tournament with its prizes given, %s", (stage, step, seasonAmount) => {
  it("CONTROL (P1): every screen that shows a prize is opened, and not one prize, winner, amount or line of the record has moved", async () => {
    const t = await tournament(stage);
    expect((await prizeAwardWhenNow(t.eventId)).step, "CONTROL: where the tournament is").toBe(step);
    const before = await stored(t.eventId);
    expect(before.prizes).toHaveLength(7);
    expect(before.record).toHaveLength(1);

    const screens = await openEverything(t, "b1");
    // CONTROL: the two that could write are the real screens, with the seven prizes on them and the one to confirm again read.
    for (const screen of [screens.prizes, screens.money]) {
      const listed = listOn(screen, (p) => p.prizes, "confirmAgain");
      expect(listed.map((p) => p.category)).toEqual(PRIZES.map((p) => p.category));
      expect(String(listed[6].confirmAgain)).toContain(called("c2"));
    }
    expect(screens.home.today).toBe(clubToday(ZONE));
    expect(screens.next, "CONTROL: What's next has an answer for this tournament").not.toBeNull();

    expect(await stored(t.eventId)).toEqual(before);
  }, 120_000);

  it("CONTROL (P2): the player's list, the report and My season say the same prize, winner and amount", async () => {
    const t = await tournament(stage);
    const { board, report, season } = await openEverything(t, "b1");

    expect(only(listOn(board, (p) => p.prizes, "winner"), "category", "detail", "amount", "winner")).toEqual([
      { category: "C — Winner", detail: "The Founders' Salver", amount: 50, winner: "zz-prizeopen b1" },
      { category: "Flight  C — Best net", detail: "", amount: 40, winner: "zz-prizeopen c1" },
      { category: "Gross division — Winner", detail: "", amount: 30, winner: "zz-prizeopen g1" },
      { category: "Seniors — Winner", detail: "", amount: 25, winner: "zz-prizeopen a1" },
      { category: "Skins — Winner", detail: "", amount: 20, winner: null },
      { category: "Flight C Gold medal", detail: "", amount: 15, winner: null },
      { category: "Flight C — Best gross", detail: "", amount: 10, winner: null },
    ]);
    // The report prints the prizes that are won, in the secretary's copy with what each is worth.
    expect(only(listOn(report, (p) => (p.report as Row | undefined)?.prizes, "winners"), "what", "winners", "amount")).toEqual([
      { what: "C — Winner", winners: ["zz-prizeopen b1"], amount: "$50.00" },
      { what: "Flight  C — Best net", winners: ["zz-prizeopen c1"], amount: "$40.00" },
      { what: "Gross division — Winner", winners: ["zz-prizeopen g1"], amount: "$30.00" },
      { what: "Seniors — Winner", winners: ["zz-prizeopen a1"], amount: "$25.00" },
    ]);
    // A member's season carries his own prize only, and what it is worth once the tournament is completed.
    expect(only(listOn(season, (p) => (p.event as Row | undefined)?.prizes, "what"), "what", "amount")).toEqual([{ what: "C — Winner", amount: seasonAmount }]);
  }, 120_000);
});

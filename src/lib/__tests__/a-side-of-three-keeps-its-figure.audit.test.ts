import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";

/**
 * A SIDE OF THREE THAT KEEPS A FOUR'S FIGURE, AND ONE THAT DOES NOT, ON REAL ROWS AND EVERY SCREEN (N-BB2, 12 Dec 2026).
 *
 * Best Ball, best 1 at stroke play, unrated, so the index IS the Course Handicap. Appendix C prices a four at 75%; it
 * has no row for a three, which plays 85% by club convention. A side that has scored keeps its figure (golfpro-f1515-1), so
 * a four that loses a partner after its own first score is a THREE AT 75%, beside a three drawn as one at 85%. Two
 * sides of one size at two figures is where a screen that asks the size, and not the side's rows, says the wrong one.
 *
 * Rules of Handicapping 6.2a, in whole numbers: tenths x percent is an exact count of thousandths, a half upwards.
 *
 *     index    75%            85%
 *     12.4      9.300 ->  9   10.540 -> 11
 *     18.7     14.025 -> 14   15.895 -> 16
 *      5.2      3.900 ->  4    4.420 ->  4
 *     14.6     10.950 -> 11   12.410 -> 12
 *
 * Then a player steps in for one of the three. The tee sheet's Replace refuses: the side has a score in, so its group has
 * started. On Teams & pairs he takes the side's 75%, and the press says the side keeps it. Then the committee sets one figure, and Recent changes says
 * what each side played before it, not the format's one 85%.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-side-of-three-keeps-its-figure.audit.test.ts
 */

const TAG = "zz-audit-three-keeps";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addTeamMember, removeTeamMember, setStageAllowance } = await import("@/app/actions/teams");
const { replaceInTeeSheet } = await import("@/app/actions/tee-sheet");
const { bestBallSheetFacts, freezeRoundHandicaps, roundHandicapsFor } = await import("@/lib/services/round-handicap");
const { sideReworkLinesFor } = await import("@/lib/services/side-rework-lines");
const { teamsForStage } = await import("@/lib/services/teams");
const { bestBallAllowanceSaid, teamAllowanceShort, teamAllowanceWords } = await import("@/lib/round-allowance");
const { clubToday } = await import("@/lib/domain/club-clock");
const { scoreForASide } = await import("./side-card-fixture");

const prisma = new PrismaClient();
const FIVES = JSON.stringify(new Array(18).fill(5));
const INDEX = { k1: 12.4, k2: 18.7, k3: 5.2, k4: 14.6, t1: 12.4, t2: 18.7, t3: 5.2, sub: 14.6, next: 14.6, first: 20.3 } as const;
type Who = keyof typeof INDEX;
const byHand = (who: Who, pct: number) => Math.floor((Math.round(INDEX[who] * 10) * pct + 500) / 1000);

let eventId = "";
let stageId = "";
const p = {} as Record<Who, string>;
const side = { kept: "", three: "" };

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.member.deleteMany({ where: { organization: { name: { startsWith: TAG } } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const theRound = () => prisma.stage.findUniqueOrThrow({ where: { id: stageId } });
/** What each player of a side is priced at, as the round's own list has it. */
async function priced(who: Who[]) {
  const rows = await roundHandicapsFor(eventId, stageId);
  return who.map((w) => {
    const row = rows.find((r) => r.playerId === p[w]);
    return { allowance: row?.allowance, playing: row?.playing };
  });
}
const at = (who: Who[], pct: number) => who.map((w) => ({ allowance: pct, playing: byHand(w, pct) }));
/** The same, as the board and Teams & pairs build the side. */
const onTheBoard = async (teamId: string) =>
  (await teamsForStage(eventId, stageId, "Best Ball", 0, 18, [], null)).find((t) => t.id === teamId)!.members.map((m) => m.playing);

beforeAll(async () => {
  await cleanup();
  const orgId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
  eventId = (
    await prisma.event.create({
      data: {
        organizationId: orgId,
        name: `${TAG} open`,
        status: "draft",
        format: "stroke",
        dates: "",
        course: "",
        city: "",
        address: "",
        regDeadline: "",
        capacity: 0,
        shareToken: `${TAG}-${process.pid}-${Date.now()}`,
        registrationToken: `${TAG}r-${process.pid}-${Date.now()}`,
      },
    })
  ).id;
  session.eventId = eventId;
  for (const [i, [who, handicap]] of Object.entries(INDEX).entries()) {
    p[who as Who] = (
      await prisma.player.create({ data: { eventId, name: `${TAG} ${who}`, email: `${TAG}.${who}@example.invalid`, handicap, seed: i + 1, status: "confirmed" } })
    ).id;
  }
  const [y, m, d] = clubToday("UTC").split("-").map(Number);
  stageId = (
    await prisma.stage.create({
      data: {
        eventId,
        position: 0,
        type: "Stroke Play Round",
        format: "Best Ball",
        scoringBasis: "net",
        holes: 18,
        countBest: 1,
        playedOn: new Date(Date.UTC(y, m - 1, d + 1, 12)).toISOString().slice(0, 10),
        teeSheet: JSON.stringify({
          savedAt: "2026-12-11T08:00:00.000Z",
          startType: "tee",
          groups: [
            { name: "Group 1", startHole: 1, time: "7:00 AM", playerIds: [p.k1, p.k2, p.k3, p.k4] },
            { name: "Group 2", startHole: 1, time: "7:10 AM", playerIds: [p.t1, p.t2, p.t3] },
          ],
        }),
      },
    })
  ).id;
  const make = async (name: string, who: Who[]) => {
    const team = await prisma.team.create({ data: { eventId, stageId, name: `${TAG} ${name}`, seed: 1 } });
    await prisma.teamMember.createMany({ data: who.map((w, position) => ({ teamId: team.id, playerId: p[w], position })) });
    return team.id;
  };
  side.kept = await make("Team 7", ["k1", "k2", "k3", "k4"]);
  side.three = await make("Team 8", ["t1", "t2", "t3"]);
  // The round's first card, from a player on no side: it freezes everybody at his side's figure.
  await prisma.scorecard.create({ data: { eventId, stageId, playerId: p.first, strokes: FIVES } });
  await freezeRoundHandicaps(eventId, stageId);
  // Team 7 is out: its own first score is in, so it has a figure to keep. Team 8 has yet to tee off.
  await scoreForASide({ eventId, stageId, teamId: side.kept, playerId: p.k1 });
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("a four loses a partner after its own first score", () => {
  beforeAll(async () => {
    expect(await priced(["k1", "k2", "k3", "k4"])).toEqual(at(["k1", "k2", "k3", "k4"], 75));
    const gone = await removeTeamMember(side.kept, p.k4);
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
  });

  it("the three left keep 75% (9, 14, 4); the side drawn as a three plays 85% (11, 16, 4); list and board agree", async () => {
    expect(await priced(["k1", "k2", "k3"])).toEqual(at(["k1", "k2", "k3"], 75));
    expect(await priced(["t1", "t2", "t3"])).toEqual(at(["t1", "t2", "t3"], 85));
    expect(await onTheBoard(side.kept)).toEqual([9, 14, 4]);
    expect(await onTheBoard(side.three)).toEqual([11, 16, 4]);
  });

  it("the round's card and Teams & pairs, the print and the report, and the rules sheet each name both figures", async () => {
    const round = await theRound();
    const facts = await bestBallSheetFacts(eventId, round);
    expect(bestBallAllowanceSaid(round, facts)).toEqual({
      figure: "set for each side",
      rest: ": 85% for sides of 3, 75% kept by a side of 3.",
      ownFigures: "each side's own figure",
    });
    expect(teamAllowanceShort(round, facts)).toBe("85% for sides of 3, 75% kept by a side of 3");
    expect(teamAllowanceWords(round, facts)).toBe("Of each player's handicap. Sides of 3: 75%, the figure this side keeps. Sides of 3: 85%, club convention.");
  });

  it("its row says it keeps 75%; the other three's row says nothing", async () => {
    const lines = await sideReworkLinesFor(eventId, stageId, true);
    expect(lines[side.kept]?.line).toContain(`${TAG} Team 7 keeps 75% in this round. A side of 3 counting 1 ball plays 85%.`);
    expect(lines[side.three]).toBeUndefined();
  });
});

describe("a substitute steps into the three", () => {
  const status = (to: "live" | "draft") => prisma.event.update({ where: { id: eventId }, data: { status: to } });

  it("never through the tee sheet: the side has a score in, so its group has started, and nobody's figure moves", async () => {
    await status("live");
    const { savedAt } = JSON.parse((await theRound()).teeSheet) as { savedAt: string };
    const done = await replaceInTeeSheet(stageId, savedAt, p.k3, { kind: "member", playerId: p.sub }, "no-show");
    expect(done.ok).toBe(false);
    expect(done.error).toContain("Group 1 has a card in. A group that has started can’t have a player swapped in.");
    expect(await priced(["k1", "k2", "k3"])).toEqual(at(["k1", "k2", "k3"], 75));
  });

  it("CONTROL: into the side that plays its own figure, the press says nothing of a figure", async () => {
    const { savedAt } = JSON.parse((await theRound()).teeSheet) as { savedAt: string };
    const done = await replaceInTeeSheet(stageId, savedAt, p.t3, { kind: "member", playerId: p.next }, "no-show");
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await priced(["t1", "t2", "next"])).toEqual(at(["t1", "t2", "next"], 85));
    expect(done.said).not.toContain("%");
  });

  it("on Teams & pairs, with the sides open, he takes the side's 75% (14.6 plays 11, not 12), and the press says the side keeps it", async () => {
    await status("draft");
    const gone = await removeTeamMember(side.kept, p.k3);
    expect(gone.ok, JSON.stringify(gone)).toBe(true);
    const done = await addTeamMember(side.kept, p.sub);
    expect(done.ok, JSON.stringify(done)).toBe(true);
    expect(await priced(["k1", "k2", "sub"])).toEqual(at(["k1", "k2", "sub"], 75));
    expect(byHand("sub", 75)).toBe(11);
    expect(done.keptFigure).toContain(`${TAG} Team 7 keeps 75% in this round. A side of 3 counting 1 ball plays 85%.`);
    await status("live");
  });
});

describe("the committee sets one figure for every side, with a card in", () => {
  const recorded = async () =>
    (await prisma.auditLog.findMany({ where: { eventId, action: "round.recomputed" }, orderBy: { createdAt: "asc" }, select: { detail: true } })).map((r) => r.detail);

  it("Recent changes says what each side played before and after, not the format's one 85%", async () => {
    const asked = await setStageAllowance(stageId, 80);
    expect(asked.needsConfirm, JSON.stringify(asked)).toBe(true);
    expect((await setStageAllowance(stageId, 80, true)).ok).toBe(true);
    expect((await setStageAllowance(stageId, 0, true)).ok).toBe(true);
    const lines = await recorded();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("handicap allowance 85% for sides of 3, 75% kept by a side of 3 → 80%");
    expect(lines[1]).toContain("handicap allowance 80% → 85% for sides of 3, 75% kept by a side of 3");
  });
});

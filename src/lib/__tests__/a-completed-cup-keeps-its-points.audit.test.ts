import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A COMPLETED TEAM CUP KEEPS ITS POINTS AND ITS LINEUP; A LIVE OR REOPENED ONE TAKES THEM (B56).
 *
 * The lineup and the points are the day's work, so the launch lock never reached them, and nothing else did either: a
 * COMPLETED cup's points could be added, awarded or removed, and its matches added, removed, announced or taken back, and
 * the board re-scored a final result. Once the committee closes the competition its result is final (Rule 20.2e), so the
 * seven presses ask the `cup` scope COMPLETION-ONLY (`refuseIfCompleted`) and Reopen is the way out.
 *
 * Driven through the real actions against real rows: on the launched, live cup every press goes through and writes (the
 * control: the lock is not a press that refuses everything); completed, each is refused in the machine's words with its
 * lock, nobody is told of a lineup, and nothing is written; reopened (back to live), the same presses go through again.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-completed-cup-keeps-its-points.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-cup-completed";

const session = {
  email: `${TAG}@example.invalid`,
  name: `${TAG} organizer`,
  eventId: "",
  role: "admin" as "admin" | "assistant",
  viewRole: "admin",
};
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
const told = vi.hoisted(() => ({ lineups: 0 }));
vi.mock("@/lib/services/cup-notify", () => ({
  notifyLineupPublished: async () => {
    told.lineups += 1;
  },
}));

const { addCupMatch, removeCupMatch, publishCupLineup, hideCupLineup, addCupPoint, awardCupPoint, removeCupPoint, nameCupSession, saveReportRecap } =
  await import("@/app/actions/cup");
const { lockRefusalWords } = await import("@/lib/domain/tournament-status");

const team: string[] = [];
const p: Record<string, string> = {};
/** The session whose lineup is still a draft, and the one already announced. */
let draft = "";
let announced = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

const setStatus = (status: "live" | "completed") => prisma.event.update({ where: { id: session.eventId }, data: { status } });

/** Everything the seven presses could change, as one comparable value. */
async function snapshot() {
  const [matches, sides, stages, points] = await Promise.all([
    prisma.match.findMany({ where: { eventId: session.eventId }, orderBy: { id: "asc" }, select: { id: true, stageId: true, playerAId: true, playerBId: true } }),
    prisma.team.count({ where: { eventId: session.eventId } }),
    prisma.stage.findMany({ where: { eventId: session.eventId }, orderBy: { position: "asc" }, select: { id: true, lineupPublished: true } }),
    prisma.cupPoint.findMany({ where: { eventId: session.eventId }, orderBy: { id: "asc" }, select: { id: true, label: true, points: true, groupId: true } }),
  ]);
  return { matches, sides, stages, points };
}

beforeAll(async () => {
  await cleanup();
  const org = await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club" }, select: { id: true } });
  // LAUNCHED and live: the state a cup is in on the day, the one the completion lock must not refuse.
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} cup`,
      status: "live",
      launchedAt: new Date(),
      format: "match",
      shape: "single",
      dates: "", course: "", city: "", address: "", regDeadline: "",
      shareToken: randomBytes(12).toString("hex"),
    },
    select: { id: true },
  });
  session.eventId = event.id;
  for (const [i, name] of [`${TAG} Oaks`, `${TAG} Pines`].entries()) {
    team.push((await prisma.group.create({ data: { eventId: event.id, name, position: i }, select: { id: true } })).id);
  }
  let seed = 0;
  for (const [side, who] of [[0, "A1"], [0, "A2"], [0, "A3"], [1, "B1"], [1, "B2"], [1, "B3"]] as const) {
    p[who] = (
      await prisma.player.create({
        data: {
          eventId: event.id,
          name: `${TAG} ${who}`,
          email: `${TAG}.${who}@example.invalid`.toLowerCase(),
          handicap: 10,
          seed: ++seed,
          status: "confirmed",
          groupId: team[side],
        },
        select: { id: true },
      })
    ).id;
  }
  const stage = (position: number, description: string) =>
    prisma.stage.create({ data: { eventId: event.id, position, type: "Team Session", format: "Match Play", holes: 18, description }, select: { id: true } });
  draft = (await stage(0, "Saturday singles")).id;
  announced = (await stage(1, "Sunday singles")).id;
}, 120_000);

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("CONTROL: on the launched, live cup the seven presses go through and write", () => {
  it("add, announce, take back and remove a match; add, award and remove a point", async () => {
    expect(await addCupMatch(draft, [p.A1], [p.B1])).toEqual({ ok: true });
    expect(await prisma.match.count({ where: { stageId: draft } })).toBe(1);
    expect(await publishCupLineup(draft)).toEqual({ ok: true });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: draft } })).lineupPublished).toBe(true);
    expect(await hideCupLineup(draft)).toEqual({ ok: true });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: draft } })).lineupPublished).toBe(false);
    const match = await prisma.match.findFirstOrThrow({ where: { stageId: draft }, select: { id: true } });
    expect(await removeCupMatch(match.id)).toEqual({ ok: true });
    expect(await prisma.match.count({ where: { stageId: draft } })).toBe(0);

    expect(await addCupPoint("Team net total", 1)).toEqual({ ok: true });
    const point = await prisma.cupPoint.findFirstOrThrow({ where: { eventId: session.eventId }, select: { id: true } });
    expect(await awardCupPoint(point.id, team[0])).toEqual({ ok: true });
    expect((await prisma.cupPoint.findUniqueOrThrow({ where: { id: point.id } })).groupId).toBe(team[0]);
    expect(await removeCupPoint(point.id)).toEqual({ ok: true });
    expect(await prisma.cupPoint.count({ where: { eventId: session.eventId } })).toBe(0);
  });
});

describe("completed: each press is refused in the machine's words, with its lock, and nothing is written", () => {
  it("the seven presses, on a cup with a draft session, an announced one and a point still to be decided", async () => {
    // Set up while live: a match in each session, the second announced, and a point nobody has yet.
    expect(await addCupMatch(draft, [p.A1], [p.B1])).toEqual({ ok: true });
    expect(await addCupMatch(announced, [p.A2], [p.B2])).toEqual({ ok: true });
    expect(await publishCupLineup(announced)).toEqual({ ok: true });
    expect(await addCupPoint("Team net total", 1)).toEqual({ ok: true });
    const point = await prisma.cupPoint.findFirstOrThrow({ where: { eventId: session.eventId }, select: { id: true } });
    const unplayed = await prisma.match.findFirstOrThrow({ where: { stageId: draft }, select: { id: true } });
    const before = await snapshot();
    const lineupsBefore = told.lineups;
    await setStatus("completed");
    try {
      const presses: [string, string, () => Promise<{ ok: boolean; error?: string; lock?: { by: string; scope: string } }>][] = [
        ["add a match", "addCupMatch", () => addCupMatch(draft, [p.A3], [p.B3])],
        ["remove a match", "removeCupMatch", () => removeCupMatch(unplayed.id)],
        ["announce a lineup", "publishCupLineup", () => publishCupLineup(draft)],
        ["take a lineup back", "hideCupLineup", () => hideCupLineup(announced)],
        ["add a point", "addCupPoint", () => addCupPoint("Longest drive", 1)],
        ["award a point", "awardCupPoint", () => awardCupPoint(point.id, team[1])],
        ["remove a point", "removeCupPoint", () => removeCupPoint(point.id)],
      ];
      for (const [what, name, press] of presses) {
        const res = await press();
        expect(res, name).toMatchObject({ ok: false, lock: { scope: "cup", by: "completed" } });
        expect(res.error, name).toBe(lockRefusalWords(res.lock as never, what, "organizer"));
        expect(res.error, name).toBe(`Locked because the tournament is completed. Reopen it on the dashboard to ${what}.`);
      }
      expect(await snapshot()).toEqual(before);
      expect(told.lineups, "a player was told of a lineup on a completed cup").toBe(lineupsBefore);
    } finally {
      await setStatus("live");
    }
  });

  it("an assistant is told to ask the Organizer to reopen it", async () => {
    const point = await prisma.cupPoint.findFirstOrThrow({ where: { eventId: session.eventId }, select: { id: true } });
    await setStatus("completed");
    session.role = "assistant";
    try {
      const res = await awardCupPoint(point.id, team[0]);
      expect(res).toMatchObject({ ok: false, lock: { by: "completed" } });
      expect(res.error).toBe("Locked because the tournament is completed. Ask the Organizer to reopen it on the dashboard to award a point.");
    } finally {
      session.role = "admin";
      await setStatus("live");
    }
  });

  it("the session's name and the report's story stay open on a completed cup: neither moves a point", async () => {
    await setStatus("completed");
    try {
      expect(await nameCupSession(draft, "Saturday singles")).toEqual({ ok: true });
      expect(await saveReportRecap("Oaks kept the cup.")).toEqual({ ok: true });
      expect((await prisma.event.findUniqueOrThrow({ where: { id: session.eventId } })).reportRecap).toBe("Oaks kept the cup.");
    } finally {
      await setStatus("live");
    }
  });
});

describe("reopened (back to live): the same presses go through again", () => {
  it("refused while completed, then each writes once the cup is reopened", async () => {
    const point = await prisma.cupPoint.findFirstOrThrow({ where: { eventId: session.eventId }, select: { id: true } });
    await setStatus("completed");
    expect(await awardCupPoint(point.id, team[1])).toMatchObject({ ok: false, lock: { by: "completed" } });
    await setStatus("live");
    expect(await awardCupPoint(point.id, team[1])).toEqual({ ok: true });
    expect((await prisma.cupPoint.findUniqueOrThrow({ where: { id: point.id } })).groupId).toBe(team[1]);
    expect(await addCupMatch(draft, [p.A3], [p.B3])).toEqual({ ok: true });
    expect(await publishCupLineup(draft)).toEqual({ ok: true });
    expect(await hideCupLineup(announced)).toEqual({ ok: true });
    const added = await prisma.match.findFirstOrThrow({ where: { stageId: draft, playerAId: p.A3 }, select: { id: true } });
    expect(await removeCupMatch(added.id)).toEqual({ ok: true });
    expect(await addCupPoint("Longest drive", 1)).toEqual({ ok: true });
    expect(await removeCupPoint(point.id)).toEqual({ ok: true });
  });
});

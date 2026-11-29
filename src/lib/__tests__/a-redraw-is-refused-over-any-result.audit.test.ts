import "dotenv/config";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";

/**
 * A REDRAW OVER ANY RECORDED RESULT IS REFUSED, WHICHEVER TABLE HOLDS IT (B115b, PR B).
 *
 * `drawLeagueWeek` and `generateTeamMatches` each kept a private copy of "has this round a score": a team card with a
 * stroke. A week kept by tapping holes writes `Match.holes` and no team card at all, and a stroke-card match writes a
 * `MatchScorecard`; the redraw deleted both in silence. Both now ask the one rule, `redrawRefusalFor` (the rule
 * `generateCutRound` asks): `enteredCardCount`, which unions the stroke, team and match cards that hold a stroke and the
 * matches that hold a tapped hole, in `redrawRefusal`'s words.
 *
 * Each action gets the same four presses: a tapped hole and NO card is refused (same ids, same holes); a match card with a
 * stroke is refused; and two CONTROLS, an untouched drawn round and one holding only all-null cards, redraw.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/a-redraw-is-refused-over-any-result.audit.test.ts
 */

const prisma = new PrismaClient();
const TAG = "zz-redraw-any-result";

const session = {
  email: `${TAG}@example.invalid`,
  name: `${TAG} organizer`,
  eventId: "",
  role: "admin",
  viewRole: "admin",
};
vi.mock("@/lib/auth", () => ({ getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { drawLeagueWeek } = await import("@/app/actions/league");
const { generateTeamMatches, autoDrawTeams } = await import("@/app/actions/teams");
const { prisma: appPrisma } = await import("@/lib/db");

const EMPTY = JSON.stringify(new Array(18).fill(null));
const TAPPED = JSON.stringify(["A", ...new Array(17).fill(null)]);
const ONE_STROKE = JSON.stringify([4, ...new Array(17).fill(null)]);
// The word each fixture deserves: the league week says Week, the plain team round Round (B133).
const refusalIn = (word: "Week" | "Round") => new RegExp(`^${word} [0-9]+ has scores — clear them on Score entry first[.]$`);

let leagueEvent = "";
let leagueWeek = "";
let plainEvent = "";
let plainRound = "";

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

async function makeEvent(name: string, leaguePoints: string) {
  const org = await prisma.organization.create({ data: { name: `${TAG} ${name} club`, kind: "club" }, select: { id: true } });
  const event = await prisma.event.create({
    data: {
      organizationId: org.id,
      name: `${TAG} ${name}`,
      status: leaguePoints ? "live" : "draft",
      launchedAt: leaguePoints ? new Date() : null,
      shape: leaguePoints ? "series" : "tournament",
      format: "stroke",
      formationRule: "balanced",
      leaguePoints,
      dates: "", course: "", city: "", address: "", regDeadline: "", capacity: 0,
      shareToken: randomBytes(12).toString("hex"),
      registrationToken: randomBytes(8).toString("hex"),
    },
    select: { id: true },
  });
  const stage = (
    await prisma.stage.create({ data: { eventId: event.id, position: 0, type: "Round Robin", format: "Four-Ball", holes: 18 }, select: { id: true } })
  ).id;
  return { eventId: event.id, stageId: stage };
}

beforeAll(async () => {
  await cleanup();
  // A league week: two clubs, two pairs each.
  const league = await makeEvent("league", "match");
  leagueEvent = league.eventId;
  leagueWeek = league.stageId;
  const clubs: string[] = [];
  for (let c = 0; c < 2; c += 1) {
    clubs.push((await prisma.group.create({ data: { eventId: leagueEvent, name: `${TAG} club ${c}`, position: c }, select: { id: true } })).id);
  }
  for (let c = 0; c < 2; c += 1) {
    for (let p = 0; p < 2; p += 1) {
      await prisma.team.create({
        data: { eventId: leagueEvent, stageId: leagueWeek, clubGroupId: clubs[c], name: `${TAG} c${c} p${p}`, seed: p + 1 },
      });
    }
  }
  // A plain team round robin: four event-wide sides, no league.
  const plain = await makeEvent("plain", "");
  plainEvent = plain.eventId;
  plainRound = plain.stageId;
  for (let i = 1; i <= 4; i += 1) {
    await prisma.team.create({ data: { eventId: plainEvent, name: `${TAG} side ${i}`, seed: i } });
  }
});

afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

const cases = [
  {
    door: "drawLeagueWeek",
    eventId: () => leagueEvent,
    stageId: () => leagueWeek,
    draw: (replace: boolean) => drawLeagueWeek(leagueWeek, replace),
  },
  {
    door: "generateTeamMatches",
    eventId: () => plainEvent,
    stageId: () => plainRound,
    draw: (replace: boolean) => generateTeamMatches(plainRound, replace),
  },
];

for (const c of cases) {
  describe(`${c.door}: a redraw over a recorded result`, () => {
    const matches = () =>
      prisma.match.findMany({ where: { eventId: c.eventId(), stageId: c.stageId() }, select: { id: true, holes: true }, orderBy: { id: "asc" } });

    it("CONTROL: the first draw, then an untouched drawn round, redraws on a yes", async () => {
      session.eventId = c.eventId();
      expect(await c.draw(false)).toMatchObject({ ok: true });
      const first = await matches();
      expect(first.length).toBeGreaterThan(0);
      expect(await c.draw(true)).toMatchObject({ ok: true });
      const second = await matches();
      expect(second.length).toBe(first.length);
      // A real redraw: the old rows are gone.
      expect(second.map((m) => m.id)).not.toEqual(first.map((m) => m.id));
    });

    it("CONTROL: a round holding only all-null cards (placeholders, no result) redraws", async () => {
      session.eventId = c.eventId();
      const [first] = await matches();
      const team = await prisma.team.findFirstOrThrow({ where: { eventId: c.eventId() }, select: { id: true } });
      await prisma.teamScorecard.create({ data: { eventId: c.eventId(), stageId: c.stageId(), teamId: team.id, strokes: EMPTY } });
      await prisma.matchScorecard.create({ data: { eventId: c.eventId(), matchId: first.id, slot: "A", strokes: EMPTY } });
      try {
        expect(await c.draw(true)).toMatchObject({ ok: true });
      } finally {
        await prisma.teamScorecard.deleteMany({ where: { eventId: c.eventId() } });
      }
    });

    it("a tapped hole and NO card is refused in the one rule's words, and the matches and holes stand", async () => {
      session.eventId = c.eventId();
      const [first] = await matches();
      await prisma.match.update({ where: { id: first.id }, data: { holes: TAPPED } });
      expect(await prisma.teamScorecard.count({ where: { eventId: c.eventId() } })).toBe(0);
      try {
        const before = await matches();
        const res = await c.draw(true);
        expect(res).toEqual({ ok: false, error: expect.stringMatching(refusalIn(c.door === "drawLeagueWeek" ? "Week" : "Round")) });
        expect(await matches()).toEqual(before);
        expect(before.find((m) => m.id === first.id)?.holes).toBe(TAPPED);
      } finally {
        await prisma.match.update({ where: { id: first.id }, data: { holes: EMPTY } });
      }
    });

    it("a hole tapped AFTER the first check and BEFORE the write is caught by the re-check on the transaction", async () => {
      session.eventId = c.eventId();
      const [first] = await matches();
      const real = appPrisma.$transaction.bind(appPrisma);
      // The gap: the pre-check has passed (nothing recorded); a hole is tapped as the transaction is about to open.
      vi.spyOn(appPrisma, "$transaction").mockImplementation(((fn: unknown, ...rest: unknown[]) => {
        if (typeof fn !== "function") return (real as (...a: unknown[]) => unknown)(fn, ...rest);
        return (async () => {
          await prisma.match.update({ where: { id: first.id }, data: { holes: TAPPED } });
          return (real as (...a: unknown[]) => unknown)(fn, ...rest);
        })();
      }) as never);
      try {
        const before = (await matches()).map((m) => m.id);
        const res = await c.draw(true);
        expect(res).toEqual({ ok: false, error: expect.stringMatching(refusalIn(c.door === "drawLeagueWeek" ? "Week" : "Round")) });
        expect((await matches()).map((m) => m.id)).toEqual(before);
        expect((await matches()).find((m) => m.id === first.id)?.holes).toBe(TAPPED);
      } finally {
        vi.restoreAllMocks();
        await prisma.match.update({ where: { id: first.id }, data: { holes: EMPTY } });
      }
    });

    it("a match card holding a stroke and NO team card is refused, and the matches stand", async () => {
      session.eventId = c.eventId();
      const [first] = await matches();
      const card = await prisma.matchScorecard.upsert({
        where: { matchId_slot: { matchId: first.id, slot: "A" } },
        create: { eventId: c.eventId(), matchId: first.id, slot: "A", strokes: ONE_STROKE },
        update: { strokes: ONE_STROKE },
      });
      try {
        const before = await matches();
        expect(await c.draw(true)).toEqual({ ok: false, error: expect.stringMatching(refusalIn(c.door === "drawLeagueWeek" ? "Week" : "Round")) });
        expect(await matches()).toEqual(before);
      } finally {
        await prisma.matchScorecard.delete({ where: { id: card.id } });
      }
    });
  });
}

describe("autoDrawTeams: replacing a round's sides over a recorded result", () => {
  let stageId = "";
  let matchId = "";
  const sideIds = async () =>
    (await prisma.team.findMany({ where: { eventId: plainEvent, stageId }, select: { id: true }, orderBy: { id: "asc" } })).map((t) => t.id);

  beforeAll(async () => {
    stageId = (
      await prisma.stage.create({ data: { eventId: plainEvent, position: 5, type: "Round Robin", format: "Four-Ball", holes: 18 }, select: { id: true } })
    ).id;
    for (let i = 0; i < 4; i += 1) {
      await prisma.player.create({
        data: { eventId: plainEvent, name: `${TAG} auto p${i}`, email: `${TAG}-auto${i}@example.invalid`, handicap: i, seed: i + 1, status: "confirmed" },
      });
    }
    const a = await prisma.team.create({ data: { eventId: plainEvent, stageId, name: `${TAG} auto a`, seed: 1 }, select: { id: true } });
    const b = await prisma.team.create({ data: { eventId: plainEvent, stageId, name: `${TAG} auto b`, seed: 2 }, select: { id: true } });
    const group = await prisma.group.create({ data: { eventId: plainEvent, stageId, isCarrier: true, name: `${TAG} auto carrier`, position: 9 }, select: { id: true } });
    matchId = (
      await prisma.match.create({
        data: { eventId: plainEvent, stageId, groupId: group.id, round: 1, playerAId: "", playerBId: "", teamAId: a.id, teamBId: b.id, holes: TAPPED },
        select: { id: true },
      })
    ).id;
  });

  it("a match holding a tapped hole and NO team card: the replace is refused and the sides stand", async () => {
    session.eventId = plainEvent;
    const before = await sideIds();
    expect(before).toHaveLength(2);
    expect(await autoDrawTeams(stageId, true)).toEqual({ ok: false, error: expect.stringMatching(refusalIn("Round")) });
    expect(await sideIds()).toEqual(before);
  });

  it("CONTROL: with the hole cleared, the same replace redraws the sides", async () => {
    session.eventId = plainEvent;
    const before = await sideIds();
    await prisma.match.update({ where: { id: matchId }, data: { holes: EMPTY } });
    expect(await autoDrawTeams(stageId, true)).toMatchObject({ ok: true });
    const after = await sideIds();
    expect(after.length).toBeGreaterThan(0);
    expect(after.some((id) => before.includes(id))).toBe(false);
  });
});

import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient, type Prisma } from "@prisma/client";

/**
 * EVERY DOOR THAT CAN CHANGE A TEAM CUP'S LINEUP, ON REAL ROWS (H10, 14 Dec 2026).
 *
 * The lineup has one door, Team cup. Each other press that would reach it is made here, and the rows read back as they
 * were; and each press that may change it asks again once it holds the event, because somebody else may have picked the
 * match, or tapped a hole, while it waited. The waiting is real: a colleague's transaction holds the row, and the press
 * is seen waiting for it.
 *
 * Two teams of three, Aces and Blues, and three sessions: foursomes, four-ball and singles. The words themselves, and the
 * whole cup of twelve matches, are in `the-cup-lineup-has-one-door.test.tsx`.
 *
 *   npx vitest run --config vitest.audit.config.ts src/lib/__tests__/every-door-that-changes-a-lineup.audit.test.ts
 */
const TAG = "zz-one-door";
const session = { email: `${TAG}@example.invalid`, name: `${TAG} secretary`, eventId: "", role: "admin", viewRole: "admin" };
vi.mock("@/lib/auth", async (original) => ({ ...(await original<typeof import("@/lib/auth")>()), getSession: async () => session, setActiveEvent: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));

const { addCupMatch, hideCupLineup, publishCupLineup, removeCupMatch, setCupPlayerTeam } = await import("@/app/actions/cup");
const { addTeamMember, createTeam, deleteTeam, removeTeamMember, renameTeam } = await import("@/app/actions/teams");
const { applyManualCount, movePlayerToGroup, placeInFlight, regenGroups, removeSignup, setStageFormat, setStageHoles } = await import("@/app/actions/tournament");
const { disqualifyPlayer } = await import("@/app/actions/disqualify");
const { cupBoard } = await import("@/lib/services/cup");

const prisma = new PrismaClient();
const OK = { ok: true };
const PAIRS_DOOR = "These pairs are the cup lineup. Change them on Team cup.";
const HAS_SCORES = "That match has scores in it, so it stays. Clear its scores first.";
const UNDER_WAY = "That session is under way, so its lineup stays announced.";
const ANNOUNCED = "The lineup is announced. Take it back on Team cup first.";
const named = (who: string) => `${TAG} ${who}`;
const inSingles = `${named("A1")} is in the singles lineup. Remove that match on Team cup first, then move them.`;
const refused = (error: string) => ({ ok: false, error });

let organizationId = "";
let made = 0;

async function cleanup() {
  await prisma.event.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.organization.deleteMany({ where: { name: { startsWith: TAG } } });
}

/** A cup with its two teams, nobody lined up. The session's event is this one from here on. */
async function makeCup(status = "draft") {
  const { id: eventId } = await prisma.event.create({
    data: {
      organizationId, name: `${TAG} ${++made}`, status, shape: "tournament", format: "match", dates: "", course: "", city: "", address: "", regDeadline: "",
      capacity: 0, shareToken: `${TAG}-${process.pid}-${made}-${Date.now()}`, customPars: JSON.stringify(new Array(18).fill(4)),
      customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    },
  });
  const team: Record<string, string> = {};
  const p: Record<string, string> = {};
  for (const [position, t] of ["A", "B"].entries()) {
    team[t] = (await prisma.group.create({ data: { eventId, name: t === "A" ? "Aces" : "Blues", position } })).id;
    for (const n of [1, 2, 3]) {
      const who = `${t}${n}`;
      p[who] = (
        await prisma.player.create({
          data: { eventId, name: named(who), email: `${TAG}.${made}.${who}@example.invalid`.toLowerCase(), handicap: 0, seed: position * 3 + n, status: "confirmed", groupId: team[t] },
        })
      ).id;
    }
  }
  const s: Record<string, string> = {};
  for (const [position, [key, format]] of Object.entries({ foursomes: "Foursomes", fourball: "Four-Ball", singles: "Match Play" }).entries()) {
    s[key] = (
      await prisma.stage.create({ data: { eventId, position, type: "Team Session", format, description: key, holes: 18, scoringBasis: "net", matchKeptBy: "holes", scoreInput: "hole-results" } })
    ).id;
  }
  session.eventId = eventId;
  return { eventId, team, p, s };
}
type Cup = Awaited<ReturnType<typeof makeCup>>;

const lineUp = async (c: Cup, key: string, a: string[], b: string[]) => {
  expect(await addCupMatch(c.s[key], a.map((w) => c.p[w]), b.map((w) => c.p[w]))).toEqual(OK);
  return prisma.match.findFirstOrThrow({ where: { eventId: c.eventId, stageId: c.s[key] }, orderBy: { round: "desc" } });
};

/** Every row a lineup is made of, as it is now. */
async function lineupRows(eventId: string) {
  const [matches, pairs, members, cards, players, stages] = await Promise.all([
    prisma.match.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    prisma.team.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, stageId: true, clubGroupId: true, name: true } }),
    prisma.teamMember.findMany({ where: { team: { eventId } }, orderBy: [{ teamId: "asc" }, { position: "asc" }], select: { teamId: true, playerId: true } }),
    prisma.matchScorecard.findMany({ where: { eventId }, orderBy: { id: "asc" } }),
    prisma.player.findMany({ where: { eventId }, orderBy: { id: "asc" }, select: { id: true, groupId: true, status: true } }),
    prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, format: true, holes: true, lineupPublished: true } }),
  ]);
  return { matches, pairs, members, cards, players, stages };
}

/** The press is answered with this, and no row of the lineup has moved. */
async function changesNothing(c: Cup, what: string, press: () => Promise<unknown>, answer: unknown) {
  const before = await lineupRows(c.eventId);
  expect(await press(), what).toEqual(answer);
  expect(await lineupRows(c.eventId), what).toEqual(before);
}

/**
 * The press, made while a colleague holds the event and then changes something: its first checks pass (nothing is
 * committed yet), it is SEEN waiting for the event's lock, and only then is the change made and committed.
 */
async function pressedWhile<T>(eventId: string, press: () => Promise<T>, change: (tx: Prisma.TransactionClient) => Promise<unknown>): Promise<T> {
  let pressed: Promise<T> | null = null;
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      pressed = press();
      pressed.catch(() => {});
      let waiting = 0;
      for (let i = 0; i < 200 && waiting === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        [{ n: waiting }] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
      }
      expect(waiting, "the press never waited for the event's lock").toBeGreaterThan(0);
      await change(tx);
    },
    { timeout: 15_000 },
  );
  return pressed!;
}

const oneStroke = JSON.stringify([5, ...new Array(17).fill(null)]);
const holesOf = (first: string | null) => JSON.stringify([first, ...new Array(17).fill(null)]);

beforeAll(async () => {
  await cleanup();
  organizationId = (await prisma.organization.create({ data: { name: `${TAG} club`, kind: "club", timeZone: "UTC" } })).id;
});
afterAll(async () => {
  try {
    await cleanup();
  } finally {
    await prisma.$disconnect();
  }
});

describe("the presses on other screens", () => {
  it("Teams & pairs: none of its five presses touches a pair of the lineup, before launch or live", async () => {
    for (const status of ["draft", "live"]) {
      const c = await makeCup(status);
      const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
      const presses: [string, () => Promise<unknown>][] = [
        ["Remove team", () => deleteTeam(m.teamAId)],
        ["Name the pair", () => renameTeam(m.teamAId, "zz another name")],
        ["Remove a player", () => removeTeamMember(m.teamAId, c.p.A1, true)],
        ["Add a player", () => addTeamMember(m.teamAId, c.p.A3)],
        ["Add team", () => createTeam("Third pair", c.s.fourball)],
      ];
      for (const [what, press] of presses) await changesNothing(c, `${what}, ${status}`, press, refused(PAIRS_DOOR));
    }
  });

  it("Flights and Entries: a player in the singles stays on his team, and nobody's flight is drawn again", async () => {
    const c = await makeCup();
    await lineUp(c, "singles", ["A1"], ["B1"]);
    for (const anyway of [false, true]) await changesNothing(c, "Flights", () => movePlayerToGroup(c.p.A1, c.team.B, anyway), refused(inSingles));
    await changesNothing(c, "Team cup", () => setCupPlayerTeam(c.p.A1, c.team.B), refused(inSingles));
    await changesNothing(c, "off his team", () => setCupPlayerTeam(c.p.A1, ""), refused(inSingles));
    const holds = (then: string) => refused(`This cup's lineup is picked from these teams. Remove its matches on Team cup first, then ${then}.`);
    await changesNothing(c, "Make the flights again", () => regenGroups("balanced", "count", 2, true, 99), holds("make the flights again"));
    await changesNothing(c, "a new field limit", () => applyManualCount(4, true), holds("change the field limit"));
    // Somebody already in no flight, from before the rule: Entries puts him back on his own team only.
    await prisma.player.update({ where: { id: c.p.A1 }, data: { groupId: null } });
    await changesNothing(c, "Entries, the other team", () => placeInFlight(c.p.A1, c.team.B), refused(inSingles));
    expect(await placeInFlight(c.p.A1, c.team.A)).toMatchObject(OK);
    const read = await cupBoard(c.eventId, { staff: true });
    expect(read.ok && [read.board.sessions[2].matches.length, read.board.unplaced.length]).toEqual([1, 0]);
  });

  it("a match added while Make the flights again waited: refused, and nobody has changed team", async () => {
    const c = await makeCup();
    const teams = () => prisma.player.findMany({ where: { eventId: c.eventId }, orderBy: { id: "asc" }, select: { id: true, groupId: true } });
    const before = await teams();
    const answer = await pressedWhile(
      c.eventId,
      () => regenGroups("balanced", "count", 2, true, 99),
      (tx) => tx.match.create({ data: { eventId: c.eventId, stageId: c.s.singles, groupId: c.team.A, round: 1, playerAId: c.p.A1, playerBId: c.p.B1, holes: holesOf(null) } }),
    );
    expect(answer).toEqual(refused("This cup's lineup is picked from these teams. Remove its matches on Team cup first, then make the flights again."));
    expect(await teams()).toEqual(before);
  });

  it("CONTROL: with no lineup, the same player moves by either door", async () => {
    const c = await makeCup();
    expect(await movePlayerToGroup(c.p.A1, c.team.B)).toEqual(OK);
    expect(await setCupPlayerTeam(c.p.A1, c.team.A)).toEqual(OK);
    expect((await prisma.player.findUniqueOrThrow({ where: { id: c.p.A1 } })).groupId).toBe(c.team.A);
  });

  it("Withdraw and Disqualify leave the match as it is, and name it", async () => {
    const c = await makeCup("live");
    await lineUp(c, "singles", ["A1"], ["B1"]);
    await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    const matches = (await lineupRows(c.eventId)).matches;
    const gone = await removeSignup(c.p.A1);
    expect(gone).toMatchObject({ ok: true, outcome: "withdrawn" });
    expect((gone as { said: string }).said).toContain(
      `${named("A1")} is in the four-ball: ${named("A1")} & ${named("A2")} v ${named("B1")} & ${named("B2")} and the singles: ${named("A1")} v ${named("B1")}. ` +
        `Replace them or concede them on Team cup. ${named("A2")} may play alone (Rule 23.4).`,
    );
    const dq = await disqualifyPlayer(c.p.B2, "zz reason");
    expect((dq as { said?: string }).said).toContain(`${named("B2")} is in the four-ball: `);
    expect((await lineupRows(c.eventId)).matches).toEqual(matches);
  });
});

describe("Team cup's own presses", () => {
  it("two presses at once with one player in both: one match, and the other is told he has one", async () => {
    const c = await makeCup();
    for (const [key, one, two] of [
      ["singles", [["A1"], ["B1"]], [["A1"], ["B2"]]],
      ["fourball", [["A1", "A2"], ["B1", "B2"]], [["A1", "A3"], ["B3", "B2"]]],
    ] as [string, string[][], string[][]][]) {
      const press = ([a, b]: string[][]) => addCupMatch(c.s[key], a.map((w) => c.p[w]), b.map((w) => c.p[w]));
      const both = await Promise.all([press(one), press(two)]);
      expect(both.filter((r) => r.ok), `${key}: ${JSON.stringify(both)}`).toHaveLength(1);
      expect(both.find((r) => !r.ok)?.error, key).toMatch(/already has a match in this session\.$/);
      expect(await prisma.match.count({ where: { stageId: c.s[key] } }), key).toBe(1);
    }
    // One row to file each session's matches under, however many pressed; and none for a press that is refused.
    const filedUnder = (key: string) => prisma.group.count({ where: { eventId: c.eventId, stageId: c.s[key], isCarrier: true } });
    expect(await addCupMatch(c.s.foursomes, [c.p.A1, c.p.A2], [c.p.A3, c.p.B1])).toEqual(refused("Each side has to come from its own team: Aces v Blues."));
    expect([await filedUnder("singles"), await filedUnder("fourball"), await filedUnder("foursomes")]).toEqual([1, 1, 0]);
    // Both pairs of the one four-ball, and no pair of the press that was refused.
    expect(await prisma.team.count({ where: { eventId: c.eventId } })).toBe(2);
  });

  it("moved to the other team while the match waited: the match is refused, and not made", async () => {
    const c = await makeCup();
    await lineUp(c, "singles", ["A2"], ["B2"]);
    const r = await pressedWhile(
      c.eventId,
      () => addCupMatch(c.s.singles, [c.p.A1], [c.p.B1]),
      (tx) => tx.player.update({ where: { id: c.p.A1 }, data: { groupId: c.team.B } }),
    );
    expect(r).toEqual(refused("Each side has to come from its own team: Aces v Blues."));
    expect(await prisma.match.count({ where: { eventId: c.eventId } })).toBe(1);
  });

  it("put in a match while his move waited: the move is refused, at both doors", async () => {
    for (const door of ["Team cup", "Flights"]) {
      const c = await makeCup();
      const r = await pressedWhile(
        c.eventId,
        () => (door === "Flights" ? movePlayerToGroup(c.p.A1, c.team.B) : setCupPlayerTeam(c.p.A1, c.team.B)),
        (tx) => tx.match.create({ data: { eventId: c.eventId, stageId: c.s.singles, groupId: c.team.A, round: 1, playerAId: c.p.A1, playerBId: c.p.B1, holes: holesOf(null) } }),
      );
      expect(r, door).toEqual(refused(inSingles));
      expect((await prisma.player.findUniqueOrThrow({ where: { id: c.p.A1 } })).groupId, door).toBe(c.team.A);
    }
  });

  it("one stroke on either singles card, and Remove and Take the announcement back are refused", async () => {
    const c = await makeCup("live");
    const m = await lineUp(c, "singles", ["A1"], ["B1"]);
    expect(await publishCupLineup(c.s.singles)).toEqual(OK);
    for (const slot of ["A", "B"]) {
      await prisma.matchScorecard.create({ data: { eventId: c.eventId, matchId: m.id, slot, strokes: oneStroke } });
      await changesNothing(c, `Remove, card ${slot}`, () => removeCupMatch(m.id), refused(HAS_SCORES));
      await changesNothing(c, `Take back, card ${slot}`, () => hideCupLineup(c.s.singles), refused(UNDER_WAY));
      await prisma.matchScorecard.deleteMany({ where: { matchId: m.id } });
    }
    // CONTROL: with no stroke in it, both are taken.
    expect(await hideCupLineup(c.s.singles)).toEqual(OK);
    expect(await removeCupMatch(m.id)).toEqual(OK);
    expect(await prisma.match.count({ where: { eventId: c.eventId } })).toBe(0);
  });

  it("a hole tapped while Remove, or Take the announcement back, waited: refused, and the hole is there", async () => {
    const c = await makeCup("live");
    const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    expect(await publishCupLineup(c.s.fourball)).toEqual(OK);
    for (const [press, says] of [
      [() => removeCupMatch(m.id), HAS_SCORES],
      [() => hideCupLineup(c.s.fourball), UNDER_WAY],
    ] as [() => Promise<unknown>, string][]) {
      await prisma.match.update({ where: { id: m.id }, data: { holes: holesOf(null) } });
      const r = await pressedWhile(c.eventId, press, (tx) => tx.match.update({ where: { id: m.id }, data: { holes: holesOf("A") } }));
      expect(r).toEqual(refused(says));
      expect((await prisma.match.findUniqueOrThrow({ where: { id: m.id } })).holes).toBe(holesOf("A"));
    }
    expect(await prisma.team.count({ where: { eventId: c.eventId } })).toBe(2);
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: c.s.fourball } })).lineupPublished).toBe(true);
  });

  it("a match taken out takes its two pairs with it", async () => {
    const c = await makeCup();
    const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    expect(await removeCupMatch(m.id)).toEqual(OK);
    expect(await lineupRows(c.eventId)).toMatchObject({ matches: [], pairs: [], members: [] });
  });

  it("gone from the field while the announcement waited: refused for the singles and the foursomes; the four-ball goes out", async () => {
    const answer: Record<string, unknown> = {
      singles: refused(`${named("A1")} is out of the event and is in this lineup. Remove that match and pick another player, then announce it.`),
      foursomes: refused(`${named("A1")} is out of the event and is in this lineup. Remove that match and pick another player, then announce it.`),
      fourball: OK,
    };
    for (const key of ["singles", "foursomes", "fourball"]) {
      const c = await makeCup();
      await lineUp(c, key, key === "singles" ? ["A1"] : ["A1", "A2"], key === "singles" ? ["B1"] : ["B1", "B2"]);
      const r = await pressedWhile(
        c.eventId,
        () => publishCupLineup(c.s[key]),
        (tx) => tx.player.update({ where: { id: c.p.A1 }, data: { status: "withdrawn" } }),
      );
      expect(r, key).toEqual(answer[key]);
      expect((await prisma.stage.findUniqueOrThrow({ where: { id: c.s[key] } })).lineupPublished, key).toBe(key === "fourball");
    }
  });
});

describe("Rounds & formats, over a session with a lineup", () => {
  it("pairs to singles: asked with the number, and cleared on the yes, pairs and players with it", async () => {
    const c = await makeCup();
    await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    await changesNothing(c, "asked", () => setStageFormat(c.s.fourball, "Match Play"), {
      ok: false, needsConfirm: true, matches: 1,
      headline: "This makes the session singles.",
      says: "Its 1 match is for pairs, so it is taken out and you pick again.",
      confirmLabel: "Change and clear the lineup",
      keepLabel: "Four-Ball",
    });
    expect(await setStageFormat(c.s.fourball, "Match Play", true, 1)).toMatchObject(OK);
    expect(await lineupRows(c.eventId)).toMatchObject({ matches: [], pairs: [], members: [] });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: c.s.fourball } })).format).toBe("Match Play");
  });

  it("announced: refused, yes or no; and a hole tapped while the yes waited keeps the lineup", async () => {
    const c = await makeCup();
    const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    expect(await publishCupLineup(c.s.fourball)).toEqual(OK);
    await changesNothing(c, "announced", () => setStageFormat(c.s.fourball, "Match Play", true, 1), refused(ANNOUNCED));
    expect(await hideCupLineup(c.s.fourball)).toEqual(OK);
    const r = await pressedWhile(
      c.eventId,
      () => setStageFormat(c.s.fourball, "Match Play", true, 1),
      (tx) => tx.match.update({ where: { id: m.id }, data: { holes: holesOf("A") } }),
    );
    expect(r).toMatchObject({ ok: false });
    expect((r as { needsConfirm?: boolean }).needsConfirm).toBeUndefined();
    expect(await prisma.match.findUnique({ where: { id: m.id } })).toMatchObject({ holes: holesOf("A") });
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: c.s.fourball } })).format).toBe("Four-Ball");
  });

  it("the same number a side: the pairs stay. New holes: the matches are as long as the session", async () => {
    const c = await makeCup();
    const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
    expect(await setStageFormat(c.s.fourball, "Foursomes")).toMatchObject(OK);
    expect(await prisma.match.findUnique({ where: { id: m.id } })).toMatchObject({ teamAId: m.teamAId, teamBId: m.teamBId });
    for (const holes of [9, 18]) {
      expect(await setStageHoles(c.s.fourball, holes)).toEqual(OK);
      expect(JSON.parse((await prisma.match.findUniqueOrThrow({ where: { id: m.id } })).holes)).toEqual(new Array(holes).fill(null));
    }
  });

  it("a hole tapped while the new number of holes waited: refused, and the hole and the length stay", async () => {
    const c = await makeCup();
    const m = await lineUp(c, "singles", ["A1"], ["B1"]);
    const r = await pressedWhile(
      c.eventId,
      () => setStageHoles(c.s.singles, 9),
      (tx) => tx.match.update({ where: { id: m.id }, data: { holes: holesOf("A") } }),
    );
    expect(r).toMatchObject({ ok: false });
    expect((await prisma.match.findUniqueOrThrow({ where: { id: m.id } })).holes).toBe(holesOf("A"));
    expect((await prisma.stage.findUniqueOrThrow({ where: { id: c.s.singles } })).holes).toBe(18);
  });

  it("a ball picked up while new holes, or a new format, waited: refused, and the card is there", async () => {
    for (const press of ["holes", "format"]) {
      const c = await makeCup();
      const m = await lineUp(c, "fourball", ["A1", "A2"], ["B1", "B2"]);
      const r = await pressedWhile(
        c.eventId,
        () => (press === "holes" ? setStageHoles(c.s.fourball, 9) : setStageFormat(c.s.fourball, "Match Play", true, 1)),
        (tx) =>
          tx.teamScorecard.create({
            data: {
              eventId: c.eventId, stageId: c.s.fourball, teamId: m.teamAId, matchId: m.id, playerId: c.p.A1,
              strokes: holesOf(null), pickedUp: JSON.stringify([true, ...new Array(17).fill(false)]),
            },
          }),
      );
      expect(r, press).toEqual(refused("A match in this session has scores in it. Clear its scores on Score entry first."));
      expect(await prisma.teamScorecard.count({ where: { eventId: c.eventId } }), press).toBe(1);
      expect(await prisma.stage.findUniqueOrThrow({ where: { id: c.s.fourball } }), press).toMatchObject({ holes: 18, format: "Four-Ball" });
    }
  });
});

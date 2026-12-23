import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * A COURSE SOMETHING WAS PLAYED ON STAYS ON THE EVENT (13 Dec 2026).
 *
 * Unticking one put its rounds and matches back on the event's own course. A played match's strokes and league points then
 * moved to that card while its stored result stayed as it was worked on the old one. The press is refused in words, nothing
 * is written, and a course nothing was played on comes off as before. The action itself runs, on rows held in memory.
 */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ t: {} as Record<string, Row[]>, writes: [] as string[], role: "admin" }));
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ email: "zz-venues@example.invalid", name: "zz organizer", eventId: "e", role: db.role, viewRole: db.role }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/board-refresh", () => ({ boardChanged: () => {} }));
vi.mock("@/lib/services/club-archive", async (orig) => ({ ...(await orig<object>()), assertEventWritable: async () => {} }));
vi.mock("@/lib/services/round-cards", async (orig) => ({ ...(await orig<object>()), lockEventFirst: async () => {} }));
vi.mock("@/lib/db", () => {
  const holds = (value: unknown, asked: unknown): boolean => {
    if (asked === null || typeof asked !== "object") return asked === undefined || (value ?? null) === asked;
    const a = asked as { in?: unknown[]; notIn?: unknown[]; not?: unknown };
    if (!("in" in a) && !("notIn" in a) && !("not" in a)) return true; // a relation, not asked of rows in memory
    return (!a.in || a.in.includes(value)) && (!a.notIn || !a.notIn.includes(value)) && (!("not" in a) || (value ?? null) !== a.not);
  };
  const stored = (model: string, where: Row = {}) => (db.t[model] ?? []).filter((r) => Object.entries(where).every(([k, v]) => holds(r[k], v)));
  /** The tournament with everything on it, as it is read once it is locked. The rows themselves are never changed by reading them. */
  const withItsRows = (e: Row): Row => {
    const course = (id: unknown) => db.t.course.find((c) => c.id === id) ?? null;
    const at = (model: string) => (db.t[model] ?? []).map((r) => ({ closedAt: null, forfeitedBy: null, ...r, course: course(r.courseId) }));
    return {
      ...e, courseRef: course(e.courseId), courses: (e.courses as Row[]).map((c) => ({ ...c, course: course(c.courseId) })),
      stages: at("stage"), matches: at("match"), scorecards: at("scorecard"), teamScorecards: at("teamScorecard"), bracketWinners: at("bracketWinner"),
    };
  };
  const rows = (model: string, where: Row = {}) => (model === "event" ? stored(model, where).map(withItsRows) : stored(model, where));
  const client: Record<string, unknown> = new Proxy({}, {
    get: (_t, model: string) => {
      if (model === "$transaction") return async (run: (tx: unknown) => Promise<unknown>) => run(client);
      if (model === "$queryRaw") return async () => [];
      return {
        findMany: async (a: { where?: Row }) => rows(model, a?.where),
        findFirst: async (a: { where?: Row }) => rows(model, a?.where)[0] ?? null,
        findUnique: async (a: { where?: Row }) => rows(model, a?.where)[0] ?? null,
        updateMany: async (a: { where?: Row; data: Row }) => { const hit = rows(model, a.where); hit.forEach((r) => Object.assign(r, a.data)); if (hit.length) db.writes.push(`${model} updateMany`); return { count: hit.length }; },
        deleteMany: async (a: { where?: Row }) => { const hit = rows(model, a.where); db.t[model] = db.t[model].filter((r) => !hit.includes(r)); if (hit.length) db.writes.push(`${model} deleteMany`); return { count: hit.length }; },
        upsert: async () => ({}),
      };
    },
  });
  return { prisma: client };
});

const { setEventCourses } = await import("@/app/actions/courses");

const CARD = JSON.stringify([5, 4, null]);
const DECIDED = JSON.stringify(["A", "H", null]);
/** A whole card, so that a round put on it can be scored. */
const WHOLE = { pars: JSON.stringify(new Array(18).fill(4)), strokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), source: "custom", verifiedAt: null, tees: [] };
const match = (over: Row = {}): Row => ({ id: "m", eventId: "e", stageId: "r2", courseId: "away", teeId: "aw", holes: "[]", matchScorecards: [], ...over });
const round = (id: string, description: string, over: Row = {}): Row => ({ id, eventId: "e", description, type: "Round Robin", format: "Match Play", scoringBasis: "net", position: 1, courseId: null, teeId: null, ...over });

beforeEach(() => {
  db.writes = [];
  db.role = "admin";
  db.t = {
    event: [{
      id: "e", organizationId: "o", name: "zz Cup", status: "live", shape: "series", archivedAt: null, createdAt: new Date(0), playKind: "", leaguePoints: "", attendanceMode: "everyone",
      course: "", courseId: "home", customPars: "", customStrokeIndex: "", courseMode: "fixed", defaultTeeId: null, courses: [{ courseId: "home" }, { courseId: "away" }],
    }],
    course: [{ id: "home", organizationId: "o", name: "zz Home", ...WHOLE }, { id: "away", organizationId: "o", name: "zz Away", ...WHOLE }],
    eventCourse: [{ eventId: "e", courseId: "home" }, { eventId: "e", courseId: "away" }],
    stage: [round("r1", "Round 1"), round("r2", "Round 2")],
    match: [], scorecard: [], matchScorecard: [], teamScorecard: [], bracketWinner: [],
  };
});

const stays = async (said: RegExp) => {
  const before = JSON.stringify(db.t);
  const r = await setEventCourses(["home"]);
  expect(r.ok).toBe(false);
  expect(r.error).toMatch(said);
  expect(db.writes).toEqual([]);
  expect(JSON.stringify(db.t)).toBe(before);
};

describe("a course a match was played on", () => {
  for (const [what, over] of [
    ["a result given or worked from its cards", { holes: DECIDED }],
    ["one player's card, no hole decided yet", { matchScorecards: [{ strokes: CARD }] }],
  ] as const) {
    it(`stays, with ${what}`, async () => {
      db.t.match = [match(over)];
      await stays(/^A match in Round 2 was played at zz Away.*Keep zz Away ticked, or change where that match was played/);
    });
  }
  it("stays, with one side's shared card in and no hole decided yet", async () => {
    db.t.match = [match()];
    db.t.teamScorecard = [{ eventId: "e", stageId: "r2", matchId: "m", strokes: CARD }];
    await stays(/^A match in Round 2 was played at zz Away/);
  });
  it("comes off when nothing was played there, with its tees, as it always did", async () => {
    db.t.match = [match(), match({ id: "m2", courseId: null, teeId: null, holes: DECIDED })];
    expect(await setEventCourses(["home"])).toEqual({ ok: true });
    expect(db.t.match.map((m) => [m.courseId, m.teeId])).toEqual([[null, null], [null, null]]);
    expect(db.t.eventCourse).toEqual([{ eventId: "e", courseId: "home" }]);
  });
  it("CONTROL: played there and left ticked, another course comes off", async () => {
    db.t.course.push({ id: "third", organizationId: "o", name: "zz Third", ...WHOLE });
    db.t.eventCourse.push({ eventId: "e", courseId: "third" });
    db.t.match = [match({ holes: DECIDED })];
    expect(await setEventCourses(["home", "away"])).toEqual({ ok: true });
    expect(db.t.match[0]).toMatchObject({ courseId: "away", teeId: "aw" });
    expect(db.t.eventCourse).toHaveLength(2);
  });
});

describe("a course a round was played on", () => {
  for (const [what, table, row] of [
    ["a player's card", "scorecard", { strokes: CARD }],
    ["a match decided in it, which names no course of its own", "match", { id: "m", courseId: null, teeId: null, holes: DECIDED, matchScorecards: [] }],
  ] as const) {
    it(`stays, with ${what}`, async () => {
      Object.assign(db.t.stage[1], { courseId: "away", teeId: "aw" });
      db.t[table] = [{ eventId: "e", stageId: "r2", ...row }];
      await stays(/^Round 2 was played at zz Away, and its scores are worked out from that card\. Keep zz Away ticked, or clear that round’s scores/);
    });
  }
  it("comes off when the round has no score", async () => {
    Object.assign(db.t.stage[1], { courseId: "away", teeId: "aw" });
    db.t.scorecard = [{ eventId: "e", stageId: "r1", strokes: CARD }, { eventId: "e", stageId: "r2", strokes: "[null,null]" }];
    expect(await setEventCourses(["home"])).toEqual({ ok: true });
    expect(db.t.stage[1]).toMatchObject({ courseId: null, teeId: null });
  });
  it("stays where it is the only course of an event that names none: every round is scored on it", async () => {
    Object.assign(db.t.event[0], { courseId: null, courses: [{ courseId: "away" }] });
    db.t.eventCourse = [{ eventId: "e", courseId: "away" }];
    db.t.scorecard = [{ eventId: "e", stageId: "r1", strokes: CARD }];
    await stays(/^Round 1 was played at zz Away/);
  });
});

/** The own course is what every round that names none is scored on, so it is never off the list (19 Dec 2026). */
describe("the tournament's own course", () => {
  const without = async (said: RegExp) => {
    const before = JSON.stringify(db.t);
    const r = await setEventCourses(["away"]);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(said);
    expect(db.writes).toEqual([]);
    expect(JSON.stringify(db.t)).toBe(before);
  };
  it("stays with nothing played, and says where it is changed", async () => {
    await without(/^zz Home is the tournament’s own course, .* Keep zz Home ticked, or choose another course on Event details first\.$/);
  });
  it("stays on a tournament that has no round yet", async () => {
    db.t.stage = [];
    await without(/^zz Home is the tournament’s own course/);
  });
  it("stays where every round names another course: the next round added would be scored on it", async () => {
    for (const r of db.t.stage) r.courseId = "away";
    await without(/^zz Home is the tournament’s own course/);
  });
  it("with a card in on a round that follows it, says that round was played there", async () => {
    db.t.scorecard = [{ eventId: "e", stageId: "r1", strokes: CARD }];
    await without(/^Round 1 was played at zz Home, .* or clear that round’s scores/);
  });
  it("of a completed tournament: its rounds are final", async () => {
    db.t.event[0].status = "completed";
    await without(/^The tournament is completed, so its rounds are final/);
  });
});

it("the only course stays where the tournament has pars typed on it and no stroke index: that is no card, and the course is read", async () => {
  Object.assign(db.t.event[0], { courseId: null, customPars: JSON.stringify(new Array(18).fill(4)), customStrokeIndex: "", courses: [{ courseId: "away" }] });
  db.t.eventCourse = [{ eventId: "e", courseId: "away" }];
  db.t.scorecard = [{ eventId: "e", stageId: "r1", strokes: CARD }];
  await stays(/^Round 1 was played at zz Away/);
});

describe("a completed tournament with no course", () => {
  const given = async (stage: Row) => {
    Object.assign(db.t.event[0], { status: "completed", courseId: null, courses: [] });
    db.t.eventCourse = [];
    db.t.stage = [round("r1", "Round 1", stage)];
    return setEventCourses(["home"]);
  };
  it("is not given its first one here: every round would then be scored on it", async () => {
    expect(await given({ type: "Stroke Play Round", format: "Stroke Play", scoringBasis: "net" })).toMatchObject({ ok: false, error: expect.stringMatching(/^The tournament is completed, so its rounds are final/) });
    expect(db.writes).toEqual([]);
  });
  it("CONTROL: where no round needs a card it may be", async () => {
    expect(await given({ format: "Match Play", scoringBasis: "gross" })).toEqual({ ok: true });
  });
});

/** What there is to clear, and where, is said of the round as it is: open or finished, strokes or a tie on the Bracket (20 Dec 2026). */
describe("the way out, and that it leads out", () => {
  const CLEARED = "take zz Away off here.";
  const atAway = (over: Row = {}) => Object.assign(db.t.stage[1], { courseId: "away", teeId: "aw", ...over });
  const tie = { id: "w", eventId: "e", key: "0-0", winnerId: "p1" };
  const off = async () => {
    expect(await setEventCourses(["home"])).toEqual({ ok: true });
    expect(db.t.stage[1]).toMatchObject({ courseId: null, teeId: null });
  };

  it("a knockout tie decided on the Bracket, with no card in: the course stays, and the words say the Bracket", async () => {
    atAway({ type: "Bracket Stage" });
    db.t.bracketWinner = [tie];
    await stays(/^Round 2 was played at zz Away, and its results are worked out from that card\. Keep zz Away ticked, or clear Round 2's results on the Bracket first\.$/);
    db.t.bracketWinner = [];
    await off();
  });

  for (const [what, type, table, row, said] of [
    ["stroke play", "Stroke Play Round", "scorecard", { eventId: "e", stageId: "r2", strokes: CARD }, "its scores are worked out from that card. Keep zz Away ticked. If it is the wrong course, untick “This round is finished” on Round 2 first. Then clear Round 2's scores on Score entry and "],
    ["a knockout", "Bracket Stage", "bracketWinner", tie, "its results are worked out from that card. Keep zz Away ticked. If it is the wrong course, untick “This round is finished” on Round 2 first. Then clear Round 2's results on the Bracket and "],
  ] as const) {
    it(`${what}, finished: untick it, clear it, and the course comes off`, async () => {
      atAway({ type, format: type === "Bracket Stage" ? "Match Play" : "Stroke Play", closedAt: new Date(0) });
      db.t[table] = [row];
      const refused = { ok: false, error: `Round 2 was played at zz Away, and ${said}${CLEARED}` };
      expect(await setEventCourses(["home"])).toEqual(refused);
      db.t.stage[1].closedAt = null;
      expect(await setEventCourses(["home"]), "unticked and not cleared").toMatchObject({ ok: false, error: expect.stringMatching(/^Round 2 was played at zz Away/) });
      expect(db.writes).toEqual([]);
      db.t[table] = [];
      await off();
    });
  }
});

it("a completed tournament's rounds are final, played there or not", async () => {
  db.t.event[0].status = "completed";
  db.t.match = [match()];
  await stays(/^The tournament is completed, so its rounds are final/);
});

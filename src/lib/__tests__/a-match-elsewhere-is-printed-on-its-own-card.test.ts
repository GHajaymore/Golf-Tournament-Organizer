import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A MATCH AT ITS OWN COURSE IS PRINTED ON THAT COURSE'S CARD (13 Dec 2026, the last half of H4).
 *
 * The result slips, the cup match cards and the signs were dealt on the ROUND's card at the round's handicaps. A match that
 * had said it was played somewhere else went out on paper with strokes its phone and its result did not give.
 *
 * Every figure here is written down by hand. Home is ranked 1 to 18 in hole order and Away is ranked 18 to 1, so N strokes at
 * Home are holes 1 to N and at Away the LAST N: no working of the code's is needed to say where a dot goes. What each side or
 * player plays off is handed in (it has its own tests, and `print-kit-paper-equals-screen.audit.test.ts` prices it on rows).
 */

const HOME_SI = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
const AWAY_SI = [...HOME_SI].reverse();
const PARS = [4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 3, 5, 4, 4];
const AWAY_PARS = [5, 4, 4, 4, 3, 4, 4, 3, 5, 4, 4, 5, 3, 4, 4, 3, 4, 4];
const row = (id: string, name: string, pars: number[], si: number[]) => ({
  id, name, city: "", address: "", pars: JSON.stringify(pars), yards: JSON.stringify(pars.map((p) => p * 100)), strokeIndex: JSON.stringify(si), holeDifficulty: "[]",
});
const HOME = row("home", "Home", PARS, HOME_SI);
const AWAY = row("away", "Away", AWAY_PARS, AWAY_SI);

const db = { matches: [] as unknown[] };
vi.mock("@/lib/db", () => ({
  prisma: {
    match: { findMany: async () => db.matches },
    course: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => [HOME, AWAY].filter((c) => where.id.in.includes(c.id)) },
  },
}));
/** What each side plays off, by match: the sides of one round, met at two courses, are two different pairs of figures. */
const sides = new Map<string, Map<string, unknown>>();
vi.mock("@/lib/services/teams", async (real) => ({ ...(await real<object>()), teamsByMatch: async () => (id: string) => sides.get(id) }));
vi.mock("@/lib/services/handicaps", async (real) => ({
  ...(await real<object>()),
  teesForEvent: async () => [],
  teeForPlay: (_: unknown, chain: { matchTeeId?: string | null }) => chain.matchTeeId ?? null,
  teeNamesForRound: async (_: string, __: number, tee: string | null) => new Map(["ann", "bob", "cat", "dan"].map((id) => [id, tee === "away-white" ? "White" : "?"])),
}));

const { matchesOnPaper } = await import("@/lib/services/print-matches");

type State = Parameters<typeof matchesOnPaper>[0];
type Stage = Parameters<typeof matchesOnPaper>[1];
const stage = (over: object = {}) =>
  ({ id: "s", type: "Single Match Stage", format: "Match Play", scoringBasis: "net", holes: 18, nine: "full", courseId: "home", teeId: null, handicapAllowance: 0, allowanceWeights: null, ...over }) as unknown as Stage;
/** What each player plays off, by match. */
const plays: Record<string, Record<string, number>> = {};
const state = { event: { id: "e", course: "Home", courseId: "home", defaultTeeId: null }, matchHandicapFor: (p: string, m: string) => plays[m][p] } as unknown as State;
const match = (id: string, over: object) => ({ id, teamAId: "", teamBId: "", playerAId: "", playerBId: "", courseId: null, teeId: null, courseKept: false, nine: "full", ...over });
const paperOf = (s: Stage) => matchesOnPaper(state, s, HOME as unknown as Parameters<typeof matchesOnPaper>[2]);

const none = (n = 18) => new Array(n).fill(0);
/** The first N holes, or the last N: the hardest of Home, and of Away. */
const first = (n: number, of = 18) => none(of).map((_, h) => (h < n ? 1 : 0));
const last = (n: number, of = 18) => none(of).map((_, h) => (h >= of - n ? 1 : 0));

beforeEach(() => {
  db.matches = [];
  sides.clear();
});

describe("singles", () => {
  beforeEach(() => {
    // Ann and Bob drawn twice in the round: at Home 5 v 7, and at Away 6 v 9.
    db.matches = [match("h", { playerAId: "ann", playerBId: "bob" }), match("a", { playerAId: "ann", playerBId: "bob", courseId: "away", teeId: "away-white" })];
    plays.h = { ann: 5, bob: 7 };
    plays.a = { ann: 6, bob: 9 };
  });

  it("each match gives its own strokes, on the hardest holes of the course it is played at", async () => {
    const paper = await paperOf(stage());
    expect(paper.get("h")!.players.get("bob")).toEqual({ playing: 7, matchStrokes: 2, shots: first(2), tee: "" });
    expect(paper.get("a")!.players.get("bob")).toEqual({ playing: 9, matchStrokes: 3, shots: last(3), tee: "White" });
    for (const id of ["h", "a"]) expect(paper.get(id)!.players.get("ann")).toMatchObject({ matchStrokes: 0, shots: none() });
  });

  it("the one elsewhere carries that course's card and says where; the one at the round's course says nothing", async () => {
    const paper = await paperOf(stage());
    expect(paper.get("a")).toMatchObject({ at: "Away", course: "Away", full: { pars: AWAY_PARS, strokeIndex: AWAY_SI }, holes: HOME_SI });
    expect(paper.get("h")).toMatchObject({ at: "", course: "", full: { pars: PARS, strokeIndex: HOME_SI } });
  });

  it("naming the round's own course is not being elsewhere", async () => {
    db.matches = [match("h", { playerAId: "ann", playerBId: "bob", courseId: "home" })];
    expect((await paperOf(stage())).get("h")).toMatchObject({ at: "", course: "" });
  });

  it("a gross match gives nobody a stroke, wherever it is", async () => {
    const paper = await paperOf(stage({ scoringBasis: "gross" }));
    for (const m of paper.values()) for (const p of m.players.values()) expect(p).toMatchObject({ matchStrokes: 0, shots: none() });
  });

  it("over the other nine than its round: that nine's holes, ranked among themselves, and the paper says which", async () => {
    db.matches = [match("h", { playerAId: "ann", playerBId: "bob", nine: "back" }), match("a", { playerAId: "ann", playerBId: "bob", courseId: "away", nine: "back" })];
    const paper = await paperOf(stage({ holes: 9, nine: "front" }));
    const back = [10, 11, 12, 13, 14, 15, 16, 17, 18];
    expect(paper.get("h")).toMatchObject({ at: "Home (back nine)", course: "", holes: back });
    expect(paper.get("a")).toMatchObject({ at: "Away (back nine)", course: "Away", holes: back });
    expect(paper.get("h")!.players.get("bob")!.shots).toEqual(first(2, 9));
    expect(paper.get("a")!.players.get("bob")!.shots).toEqual(last(3, 9));
  });
});

describe("sides", () => {
  const side = (id: string, playingHandicap: number, members: Array<[string, number | null]>) =>
    [id, { id, name: id, playingHandicap, members: members.map(([playerId, playing]) => ({ playerId, name: playerId, playing })) }] as const;
  const met = [match("h", { teamAId: "x", teamBId: "y" }), match("a", { teamAId: "x", teamBId: "y", courseId: "away" })];

  it("a shared ball: the difference between the two sides at that course, and each partner carries the side's", async () => {
    db.matches = met;
    sides.set("h", new Map([side("x", 12, [["ann", null], ["bob", null]]), side("y", 25, [["cat", null], ["dan", null]])]));
    sides.set("a", new Map([side("x", 9, [["ann", null], ["bob", null]]), side("y", 20, [["cat", null], ["dan", null]])]));
    const paper = await paperOf(stage({ format: "Foursomes" }));
    expect(paper.get("h")!.sides.get("y")).toMatchObject({ playingHandicap: 25, matchStrokes: 13, shots: first(13) });
    expect(paper.get("a")!.sides.get("y")).toMatchObject({ playingHandicap: 20, matchStrokes: 11, shots: last(11) });
    // Nobody in a foursomes receives a stroke of their own: 11 for the side is 11 for each of them, never each one's own figure.
    for (const id of ["cat", "dan"]) expect(paper.get("a")!.players.get(id)).toMatchObject({ playing: 20, matchStrokes: 11, shots: last(11) });
    for (const id of ["ann", "bob"]) expect(paper.get("a")!.players.get(id)).toMatchObject({ playing: 9, matchStrokes: 0, shots: none() });
  });

  it("a four-ball: every ball off the lowest of the four at that course", async () => {
    db.matches = met;
    sides.set("h", new Map([side("x", 0, [["ann", 9], ["bob", 14]]), side("y", 0, [["cat", 20], ["dan", 26]])]));
    sides.set("a", new Map([side("x", 0, [["ann", 6], ["bob", 10]]), side("y", 0, [["cat", 16], ["dan", 21]])]));
    const paper = await paperOf(stage({ format: "Four-Ball" }));
    const given = (m: string) => ["ann", "bob", "cat", "dan"].map((id) => paper.get(m)!.players.get(id)!.matchStrokes);
    expect(given("h")).toEqual([0, 5, 11, 17]);
    expect(given("a")).toEqual([0, 4, 10, 15]);
    expect(paper.get("a")!.players.get("cat")!.shots).toEqual(last(10));
  });

  it("a round that is not head to head has no matches to print", async () => {
    db.matches = met;
    expect((await paperOf(stage({ type: "Stroke Play Round", format: "Stroke Play" }))).size).toBe(0);
  });
});

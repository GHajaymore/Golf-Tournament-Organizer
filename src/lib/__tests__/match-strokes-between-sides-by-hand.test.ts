import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * THE STROKES OF A MATCH, AND THE CARD THEY FALL ON, WORKED BY HAND (13 Dec 2026).
 *
 * The services run against rows held in memory, so what is asserted is the result the app STORES, the dots the player's
 * phone draws and the points the league table gives. Every figure comes from the Rules of Handicapping (6.1, 6.2a,
 * Appendix C) worked on paper, never from the app's own functions.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- rows in memory, of every model at once */
type Row = Record<string, any>;
const db = vi.hoisted(() => ({ t: {} as Record<string, Record<string, any>[]>, beforeWrite: null as null | (() => void), afterWrite: null as null | (() => void), atTheLock: null as null | (() => void) }));
const matches = (r: Row, w: Row = {}): boolean =>
  Object.entries(w).every(([k, v]) => {
    if (k === "matchId_slot") return r.matchId === v.matchId && r.slot === v.slot;
    if (k === "OR") return (v as Row[]).some((x) => matches(r, x));
    if (v && typeof v === "object" && "in" in v) return v.in.includes(r[k]);
    if (v && typeof v === "object" && "not" in v) return (r[k] ?? null) !== v.not;
    if (v === null || typeof v !== "object") return v === undefined || (r[k] ?? null) === v;
    return true; // relation filter
  });
vi.mock("@/lib/db", () => {
  // One set of rows, in a transaction and outside it. Locking the event (`$queryRaw`) is when what another desk did is seen.
  const locked = async () => { const f = db.atTheLock; db.atTheLock = null; f?.(); return []; };
  const inOne = (tx: unknown) => async (work: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>)) => (typeof work === "function" ? work(tx) : Promise.all(work));
  const prisma: any = new Proxy({}, {
    get: (_t, model: string, itself: unknown): any => model === "$transaction" ? inOne(itself) : model === "$queryRaw" ? locked : model === "$executeRaw" ? async () => 0 : ({
      createMany: async (a: Row) => { (db.t[model] ??= []).push(...a.data.map((d: Row) => ({ override: null, ...d }))); return { count: a.data.length }; },
      findMany: async (a: Row = {}) => (db.t[model] ?? []).filter((r) => matches(r, a.where)),
      // A copy, as a database answers: what a caller read stays as it was read, whatever is written after.
      findFirst: async (a: Row = {}) => { const row = (db.t[model] ?? []).find((r) => matches(r, a.where)); return row ? { ...row } : null; },
      findUnique: async (a: Row = {}) => (db.t[model] ?? []).find((r) => matches(r, a.where)) ?? null,
      findUniqueOrThrow: async (a: Row = {}) => (db.t[model] ?? []).find((r) => matches(r, a.where))!,
      count: async (a: Row = {}) => (db.t[model] ?? []).filter((r) => matches(r, a.where)).length,
      update: async (a: Row) => Object.assign((db.t[model] ?? []).find((r) => matches(r, a.where))!, a.data),
      updateMany: async (a: Row) => {
        const once = (k: "beforeWrite" | "afterWrite") => { const f = db[k]; db[k] = null; f?.(); };
        once("beforeWrite");
        const rows = (db.t[model] ?? []).filter((r) => matches(r, a.where));
        rows.forEach((r) => Object.assign(r, a.data));
        once("afterWrite");
        return { count: rows.length };
      },
    }),
  });
  return { prisma };
});
// Asked only for the words of a refusal: an Organizer is told one thing and the rest of the staff another.
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/services/tournament", () => ({ loadEventState: async () => ({ matchHandicapFor: () => 0 }) }));
const { recomputeTeamMatch, deriveMatchFromItsCards, moveMatchTo, workAgainOnTheNewCard, CARDS_NEED_A_FULL_CARD } = await import("@/lib/services/match-from-cards");
const { leagueMeetings } = await import("@/lib/services/league");
const { matchCardFor } = await import("@/lib/services/match-card");
const { teamsForStage, teamStandings } = await import("@/lib/services/teams");
const { freezeRoundHandicaps } = await import("@/lib/services/round-handicap");
const { resolveMatch } = await import("@/lib/domain");
const { MATCH_KEPT_COMPLETED, matchKeptClosed } = await import("@/lib/domain/course-after-scores-words");
const { matchesFollowingTheRound } = await import("@/lib/domain/venue");

// Home 71/124/70.3, away 72/138/73.6, forward 73/118/71.6.
const HP = [4, 4, 4, 3, 5, 3, 4, 4, 4, 4, 4, 5, 3, 4, 4, 4, 4, 4];
const AP = [4, 4, 4, 3, 5, 3, 4, 4, 5, 4, 4, 5, 3, 4, 4, 4, 4, 4];
const HSI = [7, 11, 3, 15, 1, 17, 9, 5, 13, 8, 12, 4, 16, 2, 18, 10, 6, 14];
const ASI = [18, 4, 12, 2, 16, 6, 14, 8, 10, 17, 3, 11, 1, 15, 5, 13, 7, 9];
const J = JSON.stringify;
const HOLES = Array.from({ length: 18 }, (_, i) => i + 1);

function rowsFor(stage: Row, match: Row, idx: Record<string, number>) {
  const home = { id: "home", name: "zz Home", city: "", pars: J(HP), yards: "[]", strokeIndex: J(HSI) };
  const away = { id: "away", name: "zz Away", city: "", pars: J(AP), yards: "[]", strokeIndex: J(ASI) };
  const tee = (id: string, c: Row, courseRating: number, slopeRating: number, par: number, position: number, own: Row = {}) => ({
    id, courseId: c.id, course: c, name: id, gender: "", courseRating, slopeRating, par, position, pars: "[]", yards: "[]", strokeIndex: "[]", ...own,
  });
  const players = Object.entries(idx).map(([id, handicap]) => ({ id, name: `zz ${id}`, eventId: "e", status: "confirmed", handicap, handicapType: "18", teeId: null, gender: "", groupId: null, group: null }));
  db.t = {
    course: [home, away],
    event: [{ id: "e", status: "live", completedAt: null, createdAt: new Date("2026-12-12T12:00:00Z"), organizationId: "o", course: "zz Home", city: "", courseId: "home", courseRef: home, courses: [], customPars: "", customYards: "", customStrokeIndex: "", defaultTeeId: "hw", teePolicy: "own", settings: "{}", playKind: "", leaguePoints: "", attendanceMode: "everyone" }],
    tee: [tee("hw", home, 70.3, 124, 71, 0), tee("aw", away, 73.6, 138, 72, 1)],
    stage: [{ id: "s", eventId: "e", holes: 18, nine: "full", courseId: null, teeId: null, type: "Round Robin", scoringBasis: "net", format: "Foursomes", handicapAllowance: 0, allowanceWeights: [], countBest: 0, scoreInput: "", teeSheet: "", ...stage }],
    match: [{ id: "m", eventId: "e", stageId: "s", playerAId: "", playerBId: "", teamAId: "TA", teamBId: "TB", holes: "[]", forfeitedBy: "", courseId: null, teeId: null, courseKept: false, nine: "", resultOnly: "", under: "", absentSide: "", enteredBy: "", enteredById: "", scoreStatus: "", scoredAt: null, ...match }],
    player: players,
    group: [], roundHandicap: [],
    team: [{ id: "TA", name: "zz A", eventId: "e", stageId: "s", seed: 1 }, { id: "TB", name: "zz B", eventId: "e", stageId: "s", seed: 2 }],
    teamMember: [], teamScorecard: [], matchScorecard: [],
  };
  const m = (teamId: string, playerId: string, position: number) => ({ teamId, playerId, position, player: players.find((p) => p.id === playerId) });
  if (!db.t.match[0].playerAId) db.t.teamMember = [m("TA", "a1", 0), m("TA", "a2", 1), m("TB", "b1", 0), m("TB", "b2", 1)];
  for (const t of db.t.team) t.members = db.t.teamMember.filter((x) => x.teamId === t.id);
}
const returnCard = (teamId: string, strokes: number[], playerId = "") => db.t.teamScorecard.push({ id: `${teamId}${playerId}`, eventId: "e", stageId: "s", matchId: "m", teamId, playerId, strokes: J(strokes), pickedUp: "[]" });
const storedHoles = async () => {
  const stage = db.t.stage[0];
  await recomputeTeamMatch("e", db.t.match[0] as any, stage.format, 18, { name: "zz", playerId: "", by: "staff", drew: "" });
  return JSON.parse(db.t.match[0].holes) as ("A" | "B" | "H" | null)[];
};
const holesWon = (h: (string | null)[]) => ({ A: HOLES.filter((n) => h[n - 1] === "A"), B: HOLES.filter((n) => h[n - 1] === "B") });

/**
 * A 3.7 and 15.2, B 9.6 and +1.8, off the AWAY tees: exact 6.12 + 20.16 = 26.28, half 13.14 = 13; 13.32 - 0.60 = 12.73, half 6.36 = 6.
 * A receives 7, on the away card's S.I. 1 to 7: holes 13 4 11 2 15 6 17.
 */
const IDX = { a1: 3.7, a2: 15.2, b1: 9.6, b2: -1.8 };
const fives = (over: Record<number, number>) => HOLES.map((n) => over[n] ?? 5);
const CARD_A = fives({ 2: 6, 4: 6, 6: 6, 11: 6, 13: 6, 15: 6, 17: 6, 1: 7, 3: 7, 5: 7, 8: 4, 12: 4, 14: 4, 7: 4 });
const AWAY = { courseId: "away", teeId: "aw", courseKept: false };

describe("a tie of sides at its own course", () => {
  beforeEach(() => rowsFor({}, AWAY, IDX));
  it("CONTROL: the round itself at the away course: A 1 up", async () => {
    rowsFor({ courseId: "away", teeId: "aw" }, {}, IDX);
    returnCard("TA", CARD_A); returnCard("TB", fives({}));
    const h = await storedHoles();
    expect(holesWon(h)).toEqual({ A: [7, 8, 12, 14], B: [1, 3, 5] });
    expect(resolveMatch(h)).toMatchObject({ winner: "A", resultText: "1 UP" });
  });
  it("the fixture names the away course: A 1 up, holes as the away card", async () => {
    returnCard("TA", CARD_A); returnCard("TB", fives({}));
    const h = await storedHoles();
    expect({ ...holesWon(h), r: resolveMatch(h).winner + resolveMatch(h).resultText }).toEqual({ A: [7, 8, 12, 14], B: [1, 3, 5], r: "A1 UP" });
  });
  it("the phone's dots for that fixture are on the away card's 1 to 7", async () => {
    const d = await matchCardFor({ match: db.t.match[0] as any });
    const a = d.match.sideShots!.find((s) => s.playerId === "a1")!;
    expect(HOLES.filter((n) => a.perHole[n - 1] > 0)).toEqual([2, 4, 6, 11, 13, 15, 17]);
  });
  it("singles CONTROL at the away course: 15.2 gets 7 from 9.6 on the away card", async () => {
    rowsFor({ format: "Match Play" }, { ...AWAY, playerAId: "x", playerBId: "y", teamAId: "", teamBId: "" }, { x: 15.2, y: 9.6 });
    db.t.matchScorecard = [{ matchId: "m", slot: "A", strokes: J(fives({})) }, { matchId: "m", slot: "B", strokes: J(fives({})) }];
    await deriveMatchFromItsCards("e", db.t.match[0] as any, { name: "zz", playerId: "", by: "staff", drew: "" });
    expect(holesWon(JSON.parse(db.t.match[0].holes)).A).toEqual([2, 4, 6, 11, 13, 15, 17]);
  });
});

describe("a gross round of sides gives no strokes", () => {
  for (const format of ["Foursomes", "Greensomes", "Four-Ball", "Scramble"]) {
    it(`${format}: level gross is a halved match`, async () => {
      rowsFor({ scoringBasis: "gross", format }, {}, { a1: 3.7, a2: 9.6, b1: 15.2, b2: 24.8 });
      if (format === "Four-Ball") { returnCard("TA", fives({}), "a1"); returnCard("TB", fives({}), "b1"); } else { returnCard("TA", fives({})); returnCard("TB", fives({})); }
      const h = await storedHoles();
      expect(holesWon(h)).toEqual({ A: [], B: [] });
    });
  }
});

const shotgunSheet = (startHole: number, ids: string[]) => J({ savedAt: "", startType: "shotgun", groups: [{ name: "1", startHole, time: "9:00", playerIds: ids }] });
const FOUR = ["a1", "a2", "b1", "b2"];
const singlesHoles = async (fmt: string, type: string, idx: Record<string, number>, a: (number | null)[], b: (number | null)[], more: { stage?: Row; match?: Row; tune?: () => void } = {}) => {
  rowsFor({ format: fmt, type, ...more.stage }, { playerAId: "x", playerBId: "y", teamAId: "", teamBId: "", ...more.match }, idx);
  more.tune?.();
  db.t.matchScorecard = [{ matchId: "m", slot: "A", strokes: J(a) }, { matchId: "m", slot: "B", strokes: J(b) }];
  await deriveMatchFromItsCards("e", db.t.match[0] as any, { name: "zz", playerId: "", by: "staff", drew: "" });
  return holesWon(JSON.parse(db.t.match[0].holes));
};
const holesUpToIndex = (si: number[], n: number) => HOLES.filter((h) => si[h - 1] <= n);
const addForwardTee = () => {
  const home = db.t.course[0];
  db.t.tee.push({ id: "fw", courseId: "home", course: home, name: "fw", gender: "", courseRating: 71.6, slopeRating: 118, par: 73, position: 2, pars: J(HP.map((p, i) => (i === 3 || i === 5 ? 4 : p))), yards: "[]", strokeIndex: J(HSI) });
};

describe("singles, by hand", () => {
  for (const type of ["Round Robin", "Bracket Stage", "Team Session", "Single Match"]) {
    it(`${type}: 15.2 v 9.6, same tee, 6 on S.I. 1-6; forward tee of par 73, still 6`, async () => {
      expect(await singlesHoles("Match Play", type, { x: 15.2, y: 9.6 }, fives({}), fives({}))).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
      expect(await singlesHoles("Match Play", type, { x: 15.2, y: 9.6 }, fives({}), fives({}), { tune: () => { addForwardTee(); db.t.player[0].teeId = "fw"; } })).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
    });
  }
  it("plus 1.8 v 3.7: six to the 3.7", async () => {
    expect(await singlesHoles("Match Play", "Round Robin", { x: -1.8, y: 3.7 }, fives({}), fives({}))).toEqual({ A: [], B: holesUpToIndex(HSI, 6) });
  });
  for (const fmt of ["Stroke Play", "Stableford", "Skins"]) {
    it(`old row, ${fmt} on a round robin: 24.8 v 3.7 is 27 - 3 = 24, two on S.I. 1-6`, async () => {
      // A one worse everywhere: A wins where it has two (S.I. 1-6), halves the rest.
      const r = await singlesHoles(fmt, "Round Robin", { x: 24.8, y: 3.7 }, fives({}).map((s) => s + 1), fives({}));
      expect(r).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
    });
  }
  for (const [fmt, basis] of [["Match Play", "net"], ["Stableford", "net"], ["Stroke Play", "stableford"]] as const) {
    it(`${fmt}, ${basis}: 15.2 off the par 73 forward tee v 9.6 is 14 + 2 - 10 = 6, on S.I. 1-6`, async () => {
      const r = await singlesHoles(fmt, "Round Robin", { x: 15.2, y: 9.6 }, fives({}), fives({}), { stage: { scoringBasis: basis }, tune: () => { addForwardTee(); db.t.player[0].teeId = "fw"; } });
      expect(r).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
    });
  }
  it("nine holes on the back nine: 8 v 5, three on 14, 12 and 17", async () => {
    const r = await singlesHoles("Match Play", "Round Robin", { x: 15.2, y: 9.6 }, fives({}).slice(0, 9), fives({}).slice(0, 9), { stage: { holes: 9, nine: "back" } });
    expect(r).toEqual({ A: [3, 5, 8], B: [] });
  });
  it("a net tournament whose only venue is in its course list, with no course chosen on it", async () => {
    const r = await singlesHoles("Match Play", "Round Robin", { x: 15.2, y: 9.6 }, fives({}), fives({}), {
      tune: () => Object.assign(db.t.event[0], { courseId: null, courseRef: null, course: "", courses: [{ course: db.t.course[0] }] }),
    });
    expect(r).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
  });
});

describe("sides, by hand", () => {
  it("four-ball 90%: 3 24 v 9 14, off the low 0 21 6 11, singly", async () => {
    for (const [pid, team, n] of [["a2", "TA", 21], ["b1", "TB", 6], ["b2", "TB", 11]] as const) {
      rowsFor({ format: "Four-Ball" }, {}, { a1: 3.7, a2: 24.8, b1: 9.6, b2: 15.2 });
      const other = team === "TA" ? "b1" : "a1";
      const ot = team === "TA" ? "TB" : "TA";
      // n - low's own strokes: against a1 (0) directly; a2 is measured against b1 (6).
      returnCard(team, fives({}), pid); returnCard(ot, fives({}), other);
      const h = holesWon(await storedHoles());
      const mine = team === "TA" ? h.A : h.B;
      const want = other === "a1" ? holesUpToIndex(HSI, n) : HOLES.filter((x) => 1 + (HSI[x - 1] <= 3 ? 1 : 0) > (HSI[x - 1] <= 6 ? 1 : 0));
      expect(mine).toEqual(want);
    }
  });
  it("foursomes 15 v 13 gives 2; greensomes 13 v 12 gives 1", async () => {
    rowsFor({ format: "Foursomes" }, {}, { a1: 3.7, a2: 24.8, b1: 9.6, b2: 15.2 });
    returnCard("TA", fives({})); returnCard("TB", fives({}));
    expect(holesWon(await storedHoles())).toEqual({ A: holesUpToIndex(HSI, 2), B: [] });
    rowsFor({ format: "Greensomes" }, {}, { a1: 3.7, a2: 24.8, b1: 9.6, b2: 15.2 });
    returnCard("TA", fives({})); returnCard("TB", fives({}));
    // 60% of 3.36 + 40% of 26.51 = 12.62 = 13; 60% of 9.83 + 40% of 15.98 = 12.29 = 12
    expect(holesWon(await storedHoles())).toEqual({ A: holesUpToIndex(HSI, 1), B: [] });
  });
  it("nine holes, the fixture on the back nine and the round on the front", async () => {
    rowsFor({ format: "Foursomes", holes: 9, nine: "front" }, { nine: "back" }, { a1: 3.7, a2: 24.8, b1: 15.2, b2: 24.8 });
    db.t.course[0].strokeIndex = J([7, 11, 3, 15, 1, 17, 9, 5, 13, 18, 16, 14, 12, 10, 8, 6, 4, 2]);
    returnCard("TA", fives({}).slice(0, 9)); returnCard("TB", fives({}).slice(0, 9));
    await recomputeTeamMatch("e", db.t.match[0] as any, "Foursomes", 9, { name: "zz", playerId: "", by: "staff", drew: "" });
    const b = holesWon(JSON.parse(db.t.match[0].holes)).B;
    const d = await matchCardFor({ match: db.t.match[0] as any });
    expect(b).toEqual(d.match.sideShots!.find((s) => s.playerId === "b1")!.perHole.flatMap((n, i) => (n > 0 ? [i + 1] : [])));
    // By hand: B receives 4, and that card's hardest four of the back nine are the 15th to the 18th.
    expect(b).toEqual([6, 7, 8, 9]);
  });
  for (const [start, blanks, last] of [[10, [8, 9], 7], [14, [12, 13], 11]] as const) {
    it(`off the ${start}: 3 up with two to play is over on the ${last}th`, async () => {
      rowsFor({ format: "Foursomes", scoringBasis: "net", teeSheet: shotgunSheet(start, FOUR) }, {}, { a1: 9.6, a2: 9.6, b1: 9.6, b2: 9.6 });
      const wins = { 15: 4, 16: 4, [last]: 4 };
      const cut = (c: number[]) => c.map((s, i) => ((blanks as readonly number[]).includes(i + 1) ? null : s)) as number[];
      returnCard("TA", cut(fives(wins))); returnCard("TB", cut(fives({})));
      const h = await storedHoles();
      expect(resolveMatch(h, start)).toMatchObject({ winner: "A", resultText: "3&2" });
      expect(db.t.match[0].scoredAt).not.toBeNull();
    });
  }
});

/**
 * THE ROUND'S FIRST CARD IS IN, so everybody's handicap is frozen at the ROUND's course (13 Dec 2026, the review's M2).
 *
 * Frozen by the app's own freeze, which every card door runs before it works a result. The match is played away, so its
 * strokes are worked there, from the index the round froze:
 *   15.2 at home 15.98 = 16, away 18.56 + 1.6 = 20.16 = 20.    9.6 at home 9.83 = 10, away 11.72 + 1.6 = 13.32 = 13.
 * Six strokes at home, seven away. The seventh falls on the 17th.
 */
describe("a match at its own course, in a round whose first card has frozen the handicaps", () => {
  const SEVEN = [2, 4, 6, 11, 13, 15, 17];
  const XY = { x: 15.2, y: 9.6 };
  const frozen = () => freezeRoundHandicaps("e", "s");
  const row = (id: string) => db.t.roundHandicap.find((r) => r.playerId === id)!;
  const tuned = (after: () => void = () => {}, stage: Row = {}) => async (idx: Record<string, number> = XY) => {
    rowsFor({ format: "Match Play", ...stage }, { ...AWAY, playerAId: "x", playerBId: "y", teamAId: "", teamBId: "" }, idx);
    await frozen();
    after();
    const n = stage.holes ?? 18;
    db.t.matchScorecard = [["A", fives({}).map((s) => s + (n === 9 ? 1 : 0))], ["B", fives({})]].map(([slot, s]) => ({ matchId: "m", slot, strokes: J((s as number[]).slice(0, n)) }));
    await deriveMatchFromItsCards("e", db.t.match[0] as any, { name: "zz", playerId: "", by: "staff", drew: "" });
    return holesWon(JSON.parse(db.t.match[0].holes));
  };

  it("the freeze keeps the round's own course figure, and the index beside it", async () => {
    rowsFor({}, AWAY, { a1: 15.2, b1: 9.6, a2: 3.7, b2: -1.8 });
    Object.assign(db.t.player[0], { handicap: 7.6, handicapType: "9" });
    await frozen();
    // A nine-hole index of 7.6 is 15.2 over eighteen. The figures are the HOME course's.
    expect(["a1", "b1", "a2", "b2"].map((id) => [row(id).frozen, row(id).frozenIndex])).toEqual([[16, 15.2], [10, 9.6], [3, 3.7], [-3, -1.8]]);
  });
  it("singles: seven strokes, not the round's six", async () => {
    expect(await tuned()()).toEqual({ A: SEVEN, B: [] });
  });
  it("an index changed after the freeze moves nothing", async () => {
    expect(await tuned(() => { db.t.player[0].handicap = 24.8; db.t.player[1].handicap = 0; })()).toEqual({ A: SEVEN, B: [] });
  });
  it("a committee's own figure stands wherever the match is played, given before the card or after it", async () => {
    // 12 given to the 15.2 for the round, against 13 at the away course: the other man receives one, on S.I. 1, the 13th.
    rowsFor({ format: "Match Play" }, {}, XY);
    db.t.roundHandicap = [{ eventId: "e", stageId: "s", playerId: "x", override: 12, frozen: null }];
    await frozen();
    expect([row("x").frozen, row("x").frozenIndex]).toEqual([12, 15.2]);
    expect(await tuned(() => Object.assign(row("x"), { override: 12, frozen: 12, frozenExact: null }))()).toEqual({ A: [], B: [13] });
  });
  it("a round frozen before the index was kept: the match keeps the round's own figure, on the away card", async () => {
    expect(await tuned(() => db.t.roundHandicap.forEach((r) => { r.frozenIndex = null; }))()).toEqual({ A: SEVEN.filter((n) => n !== 17), B: [] });
  });
  it("the strokes for the round's own pars do not follow a player to another course", async () => {
    // Frozen off the forward set of par 73 he holds 2 for the pars. There is no such set away: 7, not 9.
    const at = tuned();
    rowsFor({}, {}, XY);
    const r = async () => {
      rowsFor({ format: "Match Play" }, { ...AWAY, playerAId: "x", playerBId: "y", teamAId: "", teamBId: "" }, XY);
      addForwardTee(); db.t.player[0].teeId = "fw";
      await frozen();
      expect(row("x").frozenParStrokes).toBe(2);
      db.t.matchScorecard = ["A", "B"].map((slot) => ({ matchId: "m", slot, strokes: J(fives({})) }));
      await deriveMatchFromItsCards("e", db.t.match[0] as any, { name: "zz", playerId: "", by: "staff", drew: "" });
      return holesWon(JSON.parse(db.t.match[0].holes));
    };
    expect(await r()).toEqual(await at());
    expect(await r()).toEqual({ A: SEVEN, B: [] });
  });
  it("nine holes: 24.8 v 5.0 is 16 - 4 = 12 away, where the round froze 13 - 2 = 11", async () => {
    // Half the indexes, 12.4 and 2.5; away 36.8 / 138 / 36: 15.14 + 0.8 and 3.05 + 0.8. Two strokes on the nine's S.I. 1 to 3:
    // the 4th, the 2nd and the 6th. A is one worse on every hole, so those three are what he wins.
    expect(await tuned(() => expect([row("x").frozen, row("y").frozen]).toEqual([13, 2]), { holes: 9, nine: "front" })({ x: 24.8, y: 5 })).toEqual({ A: [2, 4, 6], B: [] });
  });
  it("foursomes: A 1 up in the stored match, the league table and on the phone, as with nothing frozen", async () => {
    rowsFor({}, AWAY, IDX);
    await frozen();
    returnCard("TA", CARD_A); returnCard("TB", fives({}));
    const h = await storedHoles();
    expect({ ...holesWon(h), r: resolveMatch(h).winner + resolveMatch(h).resultText }).toEqual({ A: [7, 8, 12, 14], B: [1, 3, 5], r: "A1 UP" });
    const a = (await matchCardFor({ match: db.t.match[0] as any })).match.sideShots!.find((s) => s.playerId === "a1")!;
    expect(HOLES.filter((n) => a.perHole[n - 1] > 0)).toEqual(SEVEN);
    // The side's figures on Score entry: 13 v 6 in this match, 10 v 4 in the round's other matches.
    expect((await teamsForStage("e", "s", "Foursomes", 0, 18, [], AWAY)).map((t) => t.playingHandicap)).toEqual([13, 6]);
    expect((await teamsForStage("e", "s", "Foursomes", 0, 18, [], null)).map((t) => t.playingHandicap)).toEqual([10, 4]);
    db.t.team.forEach((t, i) => Object.assign(t, { clubGroupId: "c" + i, club: { id: "c" + i, name: "zz club " + i } }));
    db.t.stage[0].closedAt = new Date("2026-12-12T20:00:00Z");
    const [m] = (await leagueMeetings("e", "s", "match" as any, 0)) as any[];
    expect([m.pointsA, m.pointsB]).toEqual([1, 0]);
  });
  it("four-ball at 90%: 15.2 v 3.7 is 18 - 6 = 12 away, where the round froze 14 - 3 = 11", async () => {
    rowsFor({ format: "Four-Ball" }, AWAY, { a1: 15.2, a2: 24.8, b1: 3.7, b2: 24.8 });
    await frozen();
    returnCard("TA", fives({}), "a1"); returnCard("TB", fives({}), "b1");
    expect(holesWon(await storedHoles())).toEqual({ A: holesUpToIndex(ASI, 12), B: [] });
  });
});

/**
 * B, 9.6 and 15.2, both off the forward set of par 73 (8.62, 14.47: half of 23.10 is 11.55, and two for the pars, 13.55 = 14)
 * against the same two indexes off the home set of par 71 (9.83, 15.98: 12.91 = 13). B receives one, on the hole of S.I. 1.
 */
describe("a side sharing one ball off tees of a higher par", () => {
  const MIXED = { a1: 9.6, a2: 15.2, b1: 9.6, b2: 15.2 };
  const bForward = () => { addForwardTee(); for (const p of db.t.player) if (p.id.startsWith("b")) p.teeId = "fw"; };
  const side = async () => (await teamsForStage("e", "s", "Foursomes", 0, 18, [], null)).map((t) => t.playingHandicap);
  // Left on points the match is the same match (ruling 3, P3): its holes are won on the lower net score (Rule 6.2b(i)).
  for (const basis of ["net", "stableford", "modified-stableford"]) {
    it(`${basis}: 13 v 14 on the Teams screen, the stored match and the phone`, async () => {
      rowsFor({ scoringBasis: basis }, {}, MIXED); bForward();
      expect(await side()).toEqual([13, 14]);
      returnCard("TA", fives({})); returnCard("TB", fives({}));
      const h = holesWon(await storedHoles());
      expect(h).toEqual({ A: [], B: [5] });
      const shots = (await matchCardFor({ match: db.t.match[0] as any })).match.sideShots!;
      const dots = (id: string) => shots.find((s) => s.playerId === id)!.perHole.flatMap((n, i) => (n > 0 ? [i + 1] : []));
      expect({ A: dots("a1"), B: dots("b1") }).toEqual(h);
    });
  }
  it("a tournament completed before the rule was corrected keeps the side figures it published", async () => {
    rowsFor({}, {}, MIXED); bForward();
    Object.assign(db.t.event[0], { status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") });
    expect(await side()).toEqual([13, 12]);
    db.t.event[0].completedAt = new Date("2026-12-20T12:00:00Z");
    expect(await side()).toEqual([13, 14]);
  });
});

/**
 * A FOUR-BALL MATCH IN A ROUND LEFT ON POINTS (Golf Product Lead, ruling 3, 13 Dec 2026). A hole is won on the lower net score,
 * so a ball off tees of a higher par takes the difference in pars, whatever the round was left on. At 90%, by hand:
 *   B's 15.2 off the forward set of par 73: 14.47257 x 0.9 = 13.02531, and 2 = 15.02531 = 15.
 *   A's 9.6 off the home set of par 71: 9.83451 x 0.9 = 8.85106 = 9, the lowest of the four. B's ball receives 6, not 4.
 */
describe("a four-ball match off tees of a higher par, whatever its round was left on", () => {
  const FOUR_OFF = { a1: 9.6, a2: 24.8, b1: 15.2, b2: 24.8 };
  const b1Forward = () => { addForwardTee(); db.t.player.find((p) => p.id === "b1")!.teeId = "fw"; };
  const playing = async (format = "Four-Ball", allowance = 0) =>
    Object.fromEntries((await teamsForStage("e", "s", format, allowance, 18, [], null)).flatMap((t) => t.members.map((m) => [m.playerId, m.playing])));
  for (const format of ["Four-Ball", "Best Ball"]) {
    for (const basis of ["stableford", "net", "both"]) {
      it(`${format}, ${basis}: 15 v 9, six strokes, on S.I. 1 to 6, in the stored match`, async () => {
        rowsFor({ format, scoringBasis: basis, countBest: 1 }, {}, FOUR_OFF); b1Forward();
        expect(await playing(format)).toMatchObject({ a1: 9, b1: 15 });
        returnCard("TA", fives({}), "a1"); returnCard("TB", fives({}), "b1");
        expect(holesWon(await storedHoles())).toEqual({ A: [], B: holesUpToIndex(HSI, 6) });
      });
    }
  }
  it("the league table: B loses by a hole on four strokes and wins by one on six, and the table says why its points moved", async () => {
    // A one better on the five holes after S.I. 6, so it wins five of them outright; B wins its stroke holes.
    const seven = holesUpToIndex(HSI, 11).filter((n) => HSI[n - 1] > 6);
    const table = async (event: Row = {}) => {
      rowsFor({ format: "Four-Ball", scoringBasis: "stableford" }, {}, FOUR_OFF); b1Forward();
      Object.assign(db.t.event[0], event);
      db.t.team.forEach((t, i) => Object.assign(t, { clubGroupId: "c" + i, club: { id: "c" + i, name: "zz club " + i } }));
      returnCard("TA", fives(Object.fromEntries(seven.map((n) => [n, 4]))), "a1"); returnCard("TB", fives({}), "b1");
      db.t.stage[0].closedAt = new Date("2026-12-20T20:00:00Z");
      const [m] = (await leagueMeetings("e", "s", "match" as any, 0)) as any[];
      return [m.pointsA, m.pointsB, m.pairings[0].corrected];
    };
    // Six holes to five: B's match. With four strokes it was five to four the other way.
    expect(await table()).toEqual([0, 1, ["side-pars"]]);
    expect(await table({ status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") })).toEqual([1, 0, []]);
  });
  it("CONTROL (P4): a four-ball Stableford medal gives none, at 90% 13 and 9, and at its own 85% 12 and 8", async () => {
    rowsFor({ format: "Four-Ball", type: "Stroke Play Round", scoringBasis: "stableford" }, {}, FOUR_OFF); b1Forward();
    expect(await playing("Four-Ball", 90)).toMatchObject({ a1: 9, b1: 13 });
    expect(await playing()).toMatchObject({ a1: 8, b1: 12 });
  });
  it("and a points board counted over a match round gives none either: the side is on 12 there and 14 in its match", async () => {
    rowsFor({ scoringBasis: "stableford" }, {}, { a1: 9.6, a2: 15.2, b1: 9.6, b2: 15.2 }); addForwardTee();
    for (const p of db.t.player) if (p.id.startsWith("b")) p.teeId = "fw";
    db.t.stage[0].event = db.t.event[0];
    returnCard("TA", fives({})); returnCard("TB", fives({}));
    const rows = await teamStandings("e", "s", "Foursomes", HP, HSI, "stableford");
    expect(Object.fromEntries(rows.map((r: any) => [r.teamId ?? r.id, r.playingHandicap]))).toEqual({ TA: 13, TB: 12 });
    expect((await teamsForStage("e", "s", "Foursomes", 0, 18, [], null)).map((t) => t.playingHandicap)).toEqual([13, 14]);
  });
});

describe("the league table", () => {
  const meeting = async (stage: Row, match: Row, idx: Record<string, number>, a: number[], b: number[], event: Row = {}, forward = false) => {
    rowsFor(stage, match, idx);
    if (forward) { addForwardTee(); for (const p of db.t.player) if (p.id.startsWith("b")) p.teeId = "fw"; }
    Object.assign(db.t.event[0], event);
    db.t.team.forEach((t, i) => Object.assign(t, { clubGroupId: "c" + i, club: { id: "c" + i, name: "zz club " + i } }));
    returnCard("TA", a); returnCard("TB", b);
    db.t.stage[0].closedAt = new Date("2026-12-12T20:00:00Z");
    const r = await leagueMeetings("e", "s", "match" as any, 0);
    return r[0] as any;
  };
  it("fixture at the away course: club A won its match", async () => {
    const c = await meeting({ courseId: "away", teeId: "aw" }, {}, IDX, CARD_A, fives({}));
    const r = await meeting({}, AWAY, IDX, CARD_A, fives({}));
    expect([r.pointsA, r.pointsB]).toEqual([c.pointsA, c.pointsB]);
  });
  it("foursomes, level cards, club B on the par 73 set: B wins by its one stroke, and the table says what was corrected", async () => {
    const idx = { a1: 9.6, a2: 15.2, b1: 9.6, b2: 15.2 };
    const now = await meeting({}, {}, idx, fives({}), fives({}), {}, true);
    expect([now.pointsA, now.pointsB]).toEqual([0, 1]);
    expect(now.pairings[0].corrected).toEqual(["side-pars"]);
    // Published before: 13 against 12, so A had the stroke.
    const finished = { status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") };
    const then = await meeting({}, {}, idx, fives({}), fives({}), finished, true);
    expect([then.pointsA, then.pointsB]).toEqual([1, 0]);
    expect(then.pairings[0].corrected).toEqual([]);
  });
  it("gross week, level cards: the match is halved", async () => {
    const r = await meeting({ scoringBasis: "gross" }, {}, { a1: 3.7, a2: 9.6, b1: 15.2, b2: 24.8 }, fives({}), fives({}));
    expect([r.pointsA, r.pointsB]).toEqual([0.5, 0.5]);
    expect(r.pairings[0].corrected).toEqual(["gross"]);
  });
  it("a gross season completed before the rule was corrected keeps the table it published", async () => {
    const finished = { status: "completed", completedAt: new Date("2026-12-01T12:00:00Z") };
    const r = await meeting({ scoringBasis: "gross" }, {}, { a1: 3.7, a2: 9.6, b1: 15.2, b2: 24.8 }, fives({}), fives({}), finished);
    expect([r.pointsA, r.pointsB]).toEqual([0, 1]);
    expect(r.pairings[0].corrected).toEqual([]);
  });
});
describe("a match made by Play a match at the away course, then the round moved home", () => {
  // The rows as createMatch used to write them: the course on BOTH. The round's press then moves the match with it.
  const moveHome = () => {
    const [stage, match] = [db.t.stage[0], db.t.match[0]];
    const next = { courseId: "home", nine: "full" };
    for (const m of matchesFollowingTheRound(true, stage as any, next, [match as any])) Object.assign(match, m.data);
    Object.assign(stage, next);
  };
  const MADE_AWAY = { stage: { courseId: "away" }, match: { courseId: "away" } };
  it("singles: 15.2 gets 6 on the HOME card", async () => {
    const r = await singlesHoles("Match Play", "Round Robin", { x: 15.2, y: 9.6 }, fives({}), fives({}), { ...MADE_AWAY, tune: moveHome });
    expect(r).toEqual({ A: holesUpToIndex(HSI, 6), B: [] });
  });
  it("greensomes: A 13, B 12 on the home card, one stroke on the 5th", async () => {
    rowsFor({ format: "Greensomes", ...MADE_AWAY.stage }, MADE_AWAY.match, { a1: 3.7, a2: 24.8, b1: 9.6, b2: 15.2 });
    moveHome();
    returnCard("TA", fives({})); returnCard("TB", fives({}));
    const s = holesWon(await storedHoles());
    const d = await matchCardFor({ match: db.t.match[0] as any });
    expect({ stored: s.A, phone: HOLES.filter((n) => d.match.sideShots!.find((x) => x.playerId === "a1")!.perHole[n - 1] > 0) }).toEqual({ stored: [5], phone: [5] });
  });
});

/**
 * CORRECTING WHERE A MATCH WAS PLAYED (F5). 15.2 (A) v 9.6 (B). At home 16 - 10 = 6 strokes, S.I. 1 to 6: holes 5 14 3 12 8 17.
 * Away 20 - 13 = 7, S.I. 1 to 7: holes 13 4 11 2 15 6 17. Fives against fives, and B a 3 on 3, 5, 8, 12 and 14, where a stroke
 * cannot save A. Home: A wins the 17th only, B 5&4. Away: A wins its seven stroke holes to B's five, 2&1. The winner changes.
 */
describe("correcting where a match was played, after its cards are in", () => {
  const MOVER = { name: "zz mover", playerId: "x" };
  const TO_AWAY = { courseId: "away", teeId: "aw", nine: "full" };
  const B_CARD = fives({ 3: 3, 5: 3, 8: 3, 12: 3, 14: 3 });
  const AT_HOME = { A: [17], B: [3, 5, 8, 12, 14] };
  const AT_AWAY = { A: [2, 4, 6, 11, 13, 15, 17], B: [3, 5, 8, 12, 14] };
  const row = () => db.t.match[0];
  const won = () => holesWon(JSON.parse(row().holes));
  const playedAtHome = async (b = B_CARD, stage: Row = {}) => {
    expect(await singlesHoles("Match Play", "Round Robin", { x: 15.2, y: 9.6 }, fives({}), b, { stage })).toEqual(b === B_CARD ? AT_HOME : expect.anything());
    Object.assign(row(), { scoreStatus: "confirmed", confirmedBy: "zz pro", confirmedById: "y", attestedBy: J(["y"]), enteredBy: "zz", enteredById: "" });
  };
  beforeEach(() => Object.assign(db, { beforeWrite: null, afterWrite: null, atTheLock: null }));

  it("singles: the winner is worked again on the new card, and the old signatures go", async () => {
    await playedAtHome();
    const was = resolveMatch(JSON.parse(row().holes));
    expect([was.winner, was.resultText]).toEqual(["B", "5&4"]);
    const r = await moveMatchTo("e", "m", TO_AWAY, MOVER, false);
    expect(won()).toEqual(AT_AWAY);
    const now = resolveMatch(JSON.parse(row().holes));
    expect([now.winner, now.resultText]).toEqual(["A", "2&1"]);
    expect(r).toEqual({ ok: true, holes: JSON.parse(row().holes) });
    expect(row()).toMatchObject({ ...TO_AWAY, scoreStatus: "pending", confirmedBy: "", confirmedById: null, attestedBy: "[]", enteredBy: "zz mover", enteredById: "x" });
    // And back again: the same cards give the first result.
    await moveMatchTo("e", "m", { courseId: null, teeId: null, nine: "full" }, MOVER, false);
    expect(won()).toEqual(AT_HOME);
  });

  it("the same once the round has frozen: home's six strokes, then away's seven", async () => {
    await playedAtHome();
    await freezeRoundHandicaps("e", "s");
    expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
    expect(won()).toEqual(AT_AWAY);
    await moveMatchTo("e", "m", { courseId: null, teeId: null, nine: "full" }, MOVER, false);
    expect(won()).toEqual(AT_HOME);
  });

  it("sides: 10 v 4 at home is six strokes, 13 v 6 away is seven, each on its own card", async () => {
    rowsFor({}, {}, IDX);
    returnCard("TA", CARD_A); returnCard("TB", fives({}));
    expect(holesWon(await storedHoles())).toEqual({ A: [7, 8, 12, 14], B: [1, 2, 3, 4, 5, 6, 11, 13, 15] });
    expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
    expect(won()).toEqual({ A: [7, 8, 12, 14], B: [1, 3, 5] });
  });

  it("a hole won by the Committee's word, a Final result and a match with no cards stay as given: only the course moves", async () => {
    await playedAtHome();
    const ruled = JSON.parse(row().holes); ruled[0] = "A";
    row().holes = J(ruled);
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: true });
    expect(row()).toMatchObject({ ...TO_AWAY, holes: J(ruled), scoreStatus: "confirmed", confirmedBy: "zz pro" });

    // Typed as B 5&4 over the cards, hole for hole what they give: still a result somebody gave.
    await playedAtHome();
    row().resultOnly = J({ card: JSON.parse(row().holes), front: null, back: null });
    const typed = row().holes;
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: true });
    expect(row()).toMatchObject({ ...TO_AWAY, holes: typed, scoreStatus: "confirmed" });

    await playedAtHome();
    db.t.matchScorecard = [];
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: true });
    expect(row()).toMatchObject({ ...TO_AWAY, holes: typed, scoreStatus: "confirmed" });
  });

  it("a conceded match with its cards in and no holes stays conceded, with no holes", async () => {
    await playedAtHome();
    Object.assign(row(), { holes: J(new Array(18).fill(null)), forfeitedBy: "x" });
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: true });
    expect(row()).toMatchObject({ holes: J(new Array(18).fill(null)), forfeitedBy: "x" });
  });

  it("the same holes on both cards: the sign-off stands", async () => {
    await playedAtHome(fives({}).map(() => 3));
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: true });
    expect(row()).toMatchObject({ ...TO_AWAY, scoreStatus: "confirmed", confirmedBy: "zz pro" });
  });

  it("a course with no stroke index cannot score a net match that has its cards in: refused, and nothing written", async () => {
    await playedAtHome();
    db.t.course[1].strokeIndex = "[]"; db.t.tee[1].course = db.t.course[1];
    const before = J(row());
    expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).toEqual({ ok: false, error: CARDS_NEED_A_FULL_CARD });
    expect(J(row())).toBe(before);
  });

  it("cards saved before a net match had a course: naming it gives the result", async () => {
    await playedAtHome();
    Object.assign(db.t.event[0], { courseId: null, courseRef: null, course: "", courses: [], defaultTeeId: null });
    Object.assign(row(), { holes: "[]", scoreStatus: "pending", confirmedBy: "", confirmedById: null });
    expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
    expect(won()).toEqual(AT_AWAY);
  });

  it("a card saved while the course is being corrected is in the result", async () => {
    await playedAtHome();
    // B's 3 at the 3rd becomes a 7 as the move is written: A wins that hole too.
    db.afterWrite = () => { db.t.matchScorecard[1].strokes = J(B_CARD.map((s, i) => (i === 2 ? 7 : s))); };
    expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
    expect(won()).toEqual({ A: [2, 3, 4, 6, 11, 13, 15, 17], B: [5, 8, 12, 14] });
  });

  it("a hole tapped while the course is being corrected is not written over", async () => {
    await playedAtHome();
    const tapped = JSON.parse(row().holes); tapped[17] = "A";
    db.beforeWrite = () => { row().holes = J(tapped); };
    expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
    expect(row()).toMatchObject({ ...TO_AWAY, holes: J(tapped) });
  });

  /**
   * RULE 20.2e: ONCE A TOURNAMENT IS COMPLETED ITS RESULTS ARE FINAL. The door asked before this was called, so each of these lands the
   * completion, or the closing, as the event is locked. B won 5&4 at home and A would win 2&1 away: the row is kept to the letter.
   */
  describe("and what lands as it is written", () => {
    const completed = () => { db.t.event[0].status = "completed"; };
    const closed = () => { db.t.stage[0].closedAt = new Date(0); };

    it.each<[string, () => void, boolean, string]>([
      ["the tournament is completed, a player pressing", completed, true, MATCH_KEPT_COMPLETED],
      ["the tournament is completed, staff pressing", completed, false, MATCH_KEPT_COMPLETED],
      ["the round is closed, a player pressing", closed, true, matchKeptClosed("Round 1")],
    ])("%s: the match stays where it was, with its result and its signatures", async (_, lands, byAPlayer, error) => {
      await playedAtHome();
      const before = J(row());
      db.atTheLock = lands;
      expect(await moveMatchTo("e", "m", TO_AWAY, MOVER, byAPlayer)).toEqual({ ok: false, error });
      expect(db.atTheLock, "CONTROL: it landed, so the event was locked").toBeNull();
      expect(J(row())).toBe(before);
    });

    it("the round is closed and staff are pressing: they may still correct it", async () => {
      await playedAtHome();
      db.atTheLock = closed;
      expect((await moveMatchTo("e", "m", TO_AWAY, MOVER, false)).ok).toBe(true);
      expect(won()).toEqual(AT_AWAY);
    });

    it("leaving its course for the round's is the same press: refused once completed", async () => {
      await playedAtHome();
      await moveMatchTo("e", "m", TO_AWAY, MOVER, true);
      const before = J(row());
      db.atTheLock = completed;
      expect(await moveMatchTo("e", "m", { courseId: null, teeId: null, nine: "full" }, MOVER, true)).toEqual({ ok: false, error: MATCH_KEPT_COMPLETED });
      expect(J(row())).toBe(before);
    });

    it("a match worked again on a corrected card: the new result, and none once the tournament is completed", async () => {
      // Home's stroke index is put right to the away card's: A's six strokes fall on 13 4 11 2 15 and 6.
      const worked = async (lands: null | (() => void)) => {
        await playedAtHome();
        const was = { eventId: "e", stageId: "s", matchId: "m", holes: row().holes };
        db.t.course[0].strokeIndex = J(ASI);
        db.atTheLock = lands;
        const before = J(row());
        return { answer: await workAgainOnTheNewCard(was), same: J(row()) === before };
      };
      expect(await worked(null)).toEqual({ answer: { disputeEnded: false }, same: false });
      expect(won()).toEqual({ A: [2, 4, 6, 11, 13, 15], B: AT_HOME.B });
      expect(await worked(completed)).toEqual({ answer: { completed: true }, same: true });
    });
  });
});

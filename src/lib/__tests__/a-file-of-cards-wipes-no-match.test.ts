import { beforeEach, describe, expect, it, vi } from "vitest";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, resultOnlyColumn } from "@/lib/domain/result-only";

/**
 * A FILE OF CARDS CHANGES A MATCH ONLY WHERE IT SCORES ONE (QA's gate on #1777, 13 Dec 2026).
 *
 * A secretary imports the night's cards with Ann's row blank, or Ann's card and not Ben's. No hole then has a winner, and
 * the match was worked again from that: the 3&2 she had signed off, a concession, the holes tapped on a phone were stored
 * blank under "Imported 1 row". The real import and the real working of a match from its cards run here, on a stand-in
 * database of one match; `imported-cards-score-the-match.audit.test.ts` does it on rows.
 */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({ stage: {} as Record<string, unknown>, match: {} as Record<string, unknown>, cards: [] as Record<string, unknown>[], sides: [] as Record<string, unknown>[], writes: 0 }));
// Held for later (29 Dec 2026): this file is about score files, so their door is open here (`domain/held-for-later.ts`).
vi.mock("@/lib/domain/held-for-later", async (original) => ({ ...(await original<object>()), SCORE_FILES_HELD: false }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => {
  const people = ["ann", "ben", "cat", "dee"].map((id) => ({ id, name: `${id[0].toUpperCase()}${id.slice(1)} Zz`, status: "confirmed", handicap: 0, handicapType: "", teeId: null, gender: "", groupId: null }));
  const teams = () => [{ id: "t1", name: "Oaks", of: ["ann", "cat"] }, { id: "t2", name: "Pines", of: ["ben", "dee"] }].map((t) => ({ ...t, eventId: "e", stageId: "s", rounds: [], members: t.of.map((playerId) => ({ playerId, teamId: t.id, player: people.find((p) => p.id === playerId) })) }));
  const pars = JSON.stringify(new Array(18).fill(4));
  const put = (list: Record<string, unknown>[], is: (c: Record<string, unknown>) => boolean, a: { update: object; create: object }) => {
    const held = list.find(is);
    if (held) return Object.assign(held, a.update);
    list.push({ id: `c${list.length}`, pickedUp: "", ...a.create });
    return list[list.length - 1];
  };
  const answers: Record<string, (a: never) => unknown> = {
    "event.findUnique": () => ({ id: "e", organizationId: "o", status: "live", course: "", city: "", customPars: pars, customYards: JSON.stringify(new Array(18).fill(400)), customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)), courseRef: null, courseId: null }),
    "stage.findFirst": () => db.stage,
    "stage.findUnique": () => db.stage,
    "player.findMany": () => people,
    "player.findUnique": (a: { where: { id: string } }) => people.find((p) => p.id === a.where.id),
    "team.findMany": () => teams(),
    "teamMember.findMany": (a: { where?: { teamId?: string } }) => teams().flatMap((t) => (a.where?.teamId && a.where.teamId !== t.id ? [] : t.members)),
    "match.findMany": () => [{ ...db.match }],
    "match.findFirst": () => ({ ...db.match }),
    "match.findUnique": () => ({ ...db.match, stage: db.stage }),
    "match.update": (a: { data: object }) => ((db.writes += 1), Object.assign(db.match, a.data)),
    "match.updateMany": (a: { data: object }) => ((db.writes += 1), Object.assign(db.match, a.data), { count: 1 }),
    "matchScorecard.findMany": () => db.cards.map((c) => ({ ...c })),
    "matchScorecard.findUnique": (a: { where: { matchId_slot: { slot: string } } }) => db.cards.find((c) => c.slot === a.where.matchId_slot.slot) ?? null,
    "matchScorecard.upsert": (a: { where: { matchId_slot: { slot: string } }; update: object; create: object }) => put(db.cards, (c) => c.slot === a.where.matchId_slot.slot, a),
    "teamScorecard.findMany": (a: { where: { teamId?: string } }) => db.sides.filter((c) => !a.where.teamId || c.teamId === a.where.teamId).map((c) => ({ ...c })),
    "teamScorecard.upsert": (a: { where: { stageId_matchId_teamId_playerId: { teamId: string; playerId: string } }; update: object; create: object }) => {
      const key = a.where.stageId_matchId_teamId_playerId;
      put(db.sides, (c) => c.teamId === key.teamId && c.playerId === key.playerId, a);
    },
    // A file writes only over the card it read (D19): the swap lands while the row still holds what was read, and a first card is an insert.
    "teamScorecard.updateMany": (a: { where: { teamId: string; playerId: string; strokes: string }; data: object }) => {
      const held = db.sides.find((c) => c.teamId === a.where.teamId && c.playerId === a.where.playerId && c.strokes === a.where.strokes);
      if (held) Object.assign(held, a.data);
      return { count: held ? 1 : 0 };
    },
    "teamScorecard.createMany": (a: { data: Record<string, unknown>[] }) => {
      const row = a.data[0];
      if (db.sides.some((c) => c.teamId === row.teamId && c.playerId === row.playerId)) return { count: 0 };
      db.sides.push({ id: `c${db.sides.length}`, pickedUp: "", ...row });
      return { count: 1 };
    },
  } as never;
  const model = (name: string) =>
    new Proxy({}, { get: (_t, op: string) => async (a: never) => (answers[`${name}.${op}`] ? answers[`${name}.${op}`](a) : op === "findMany" ? [] : op.endsWith("Many") ? { count: 0 } : op === "count" ? 0 : null) });
  const prisma: object = new Proxy({}, { get: (_t, name: string) => (name === "$transaction" ? async (f: ((d: object) => unknown) | unknown[]) => (typeof f === "function" ? f(prisma) : Promise.all(f)) : name === "$queryRaw" ? async () => [] : name === "$executeRaw" ? async () => 1 : name === "then" ? undefined : model(name)) });
  return { prisma };
});
vi.mock("@/lib/auth", () => ({ getSession: async () => ({ eventId: "e", email: "zz-desk@example.invalid", name: "Desk", role: "admin", viewRole: "admin", userId: "", accountId: "" }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/services/tournament-status", async (orig) => ({ ...(await orig<object>()), refuseScoreWriteIfCompleted: async () => null }));
vi.mock("@/lib/services/round-handicap", async (orig) => ({ ...(await orig<object>()), freezeRoundHandicaps: async () => {}, handicapsFollowAgain: async () => false }));
const { importScores, importTeamScores } = await import("@/app/actions/tournament");

const n = null;
const BLANK = new Array(18).fill(n);
const FOURS = new Array(18).fill(4);
/** Five on the 1st and a three on the 2nd: the other side wins the 1st, this one the 2nd, the rest are halved. */
const FIVE_THREE = [5, 3, ...new Array(16).fill(4)];
const BY_HAND = ["A", "B", ...new Array(16).fill("H")];
/** Ann wins the 3rd as well: won 1 up. Level after eighteen is not won, and takes no concession off. */
const ANN_WON = ["A", "B", "A", ...new Array(15).fill("H")];
const THREE_AND_TWO = marginToHoles("A", "3&2", 18);
const base: Row = { id: "m", eventId: "e", stageId: "s", groupId: null, round: 1, playerAId: "ann", playerBId: "ben", teamAId: "", teamBId: "", courseId: null, teeId: null, courseKept: false, nine: null, resultOnly: "", forfeitedBy: "", scoreStatus: "pending", confirmedById: n, confirmedBy: "", scoredAt: new Date(0), enteredBy: "Ann Zz", enteredById: "ann", attestedBy: '["ben"]' };
const result: Row = { holes: JSON.stringify(THREE_AND_TWO), resultOnly: resultOnlyColumn(THREE_AND_TWO, NO_NINES) };
const HELD: [string, Row][] = [
  ["a final result signed off", { ...base, ...result, scoreStatus: "confirmed", confirmedById: "u", confirmedBy: "Desk" }],
  ["a match conceded", { ...base, ...result, forfeitedBy: "ben" }],
  ["holes tapped on a phone", { ...base, holes: JSON.stringify(["A", "B", "H", ...new Array(15).fill(n)]) }],
];
const SIDES = { playerAId: "", playerBId: "", teamAId: "t1", teamBId: "t2" };
const round = (type: string, format: string) => ({ id: "s", eventId: "e", position: 0, type, format, holes: 18, nine: "", scoringBasis: "gross", scoreInput: "", matchKeptBy: "", closedAt: null, courseId: null, teeId: null, handicapAllowance: 100, allowanceWeights: "", countBest: 0 });
const start = (type: string, format: string, match: Row) => Object.assign(db, { stage: round(type, format), match: { ...match }, cards: [], sides: [], writes: 0 });
const holes = () => JSON.parse(db.match.holes as string);
const NO_SCORE = "1 row has no score filled in, so nothing was changed for it.";
const NOT_BOTH = "1 match has no hole scored by both sides yet, so it was left as it is. The cards in the file are saved.";
beforeEach(() => start("Round Robin", "Match Play", base));

describe.each(HELD)("over %s", (_what, held) => {
  it("singles, a blank row: nothing is written, and it is said", async () => {
    start("Round Robin", "Match Play", held);
    const res = await importScores("s", "strokes", [{ playerId: "ann", strokes: BLANK }]);
    expect(res).toEqual({ ok: false, written: 0, problems: [NO_SCORE] });
    expect([db.match, db.cards, db.writes]).toEqual([held, [], 0]);
  });
  it("singles, one full card and not the other's: the card is kept, the match is as it was, and it is said", async () => {
    start("Round Robin", "Match Play", held);
    const res = await importScores("s", "strokes", [{ playerId: "ann", strokes: FOURS }, { playerId: "ben", strokes: BLANK }]);
    expect(res).toEqual({ ok: true, written: 1, problems: [NO_SCORE, NOT_BOTH] });
    expect([db.match, db.writes]).toEqual([held, 0]);
    expect(db.cards.map((c) => [c.slot, c.strokes])).toEqual([["A", JSON.stringify(FOURS)]]);
  });
  it("a side match: the same, for a blank row and for one side's card", async () => {
    const sides = { ...held, ...SIDES };
    start("Round Robin", "Foursomes", sides);
    expect(await importTeamScores("s", [{ teamId: "t1", strokes: BLANK }])).toEqual({ ok: false, written: 0, problems: [NO_SCORE] });
    expect([db.match, db.sides]).toEqual([sides, []]);
    expect(await importTeamScores("s", [{ teamId: "t1", strokes: FOURS }])).toEqual({ ok: true, written: 1, problems: [NOT_BOTH] });
    expect([db.match, db.writes, db.sides.length]).toEqual([sides, 0, 1]);
  });
  it("a four-ball, one partner's card and none of the other side's: the match is as it was", async () => {
    const sides = { ...held, ...SIDES };
    start("Round Robin", "Four-Ball", sides);
    const res = await importTeamScores("s", [{ playerId: "ann", strokes: FOURS }]);
    expect(res).toEqual({ ok: true, written: 1, problems: [NOT_BOTH] });
    expect(db.match).toEqual(sides);
  });
  it("CONTROL: both cards in, the match is scored from them, singles and sides", async () => {
    start("Round Robin", "Match Play", held);
    const singles = await importScores("s", "strokes", [{ playerId: "ann", strokes: FOURS }, { playerId: "ben", strokes: FIVE_THREE }]);
    expect(singles).toEqual({ ok: true, written: 2, problems: undefined });
    expect([holes(), db.match.forfeitedBy, db.match.scoreStatus], "all square, so a concession stands").toEqual([BY_HAND, held.forfeitedBy, "pending"]);
    start("Round Robin", "Foursomes", { ...held, ...SIDES });
    const sides = await importTeamScores("s", [{ teamId: "t1", strokes: FOURS }, { teamId: "t2", strokes: FIVE_THREE }]);
    expect(sides).toEqual({ ok: true, written: 2, problems: undefined });
    expect([holes(), db.match.forfeitedBy]).toEqual([BY_HAND, held.forfeitedBy]);
    start("Round Robin", "Match Play", held);
    await importScores("s", "strokes", [{ playerId: "ann", strokes: FOURS }, { playerId: "ben", strokes: [5, 3, 5, ...new Array(15).fill(4)] }]);
    expect([holes(), db.match.forfeitedBy], "won on the cards, and a file takes no concession off").toEqual([ANN_WON, held.forfeitedBy]);
  });
});

it("a blank row whose card is already in: the opponent's card scores the match with it", async () => {
  db.cards.push({ slot: "A", strokes: JSON.stringify(FOURS) });
  const res = await importScores("s", "strokes", [{ playerId: "ann", strokes: BLANK }, { playerId: "ben", strokes: FIVE_THREE }]);
  expect(res).toEqual({ ok: true, written: 1, problems: [NO_SCORE] });
  expect(holes()).toEqual(BY_HAND);
});

describe("a concession, and a file", () => {
  const conceded = { ...base, holes: JSON.stringify(BLANK), forfeitedBy: "ben" };
  const RESULT = { aId: "ann", bId: "ben", winner: "A" as const, margin: "3&2" };
  const HOLES = { aId: "ann", bId: "ben", holes: ANN_WON as ("A" | "B" | "H")[] };

  it("a file of results names no page that drew it, so it never takes it off: left as it was, and listed (Golf Product Lead, 24 Dec 2026)", async () => {
    start("Round Robin", "Match Play", conceded);
    expect(await importScores("s", "match-results", [RESULT])).toEqual({
      ok: false, written: 0, problems: ["Ann Zz v Ben Zz: left as it was, because Ben Zz conceded this match. If the file is right, undo the concession and import again."],
    });
    expect([db.match, db.writes]).toEqual([conceded, 0]);
  });
  it("and the same of a pair that did not turn up, in words that say so: nobody conceded", async () => {
    start("Round Robin", "Match Play", { ...conceded, absentSide: "ben" });
    expect(await importScores("s", "match-results", [RESULT])).toEqual({
      ok: false, written: 0, problems: ["Ann Zz v Ben Zz: left as it was, because Ben Zz did not turn up for this match. If the file is right, clear the match and import again."],
    });
    expect([db.match, db.writes]).toEqual([{ ...conceded, absentSide: "ben" }, 0]);
  });
  it("a file of holes that would win the card does not either: the row is left out and listed (Golf's ruling, 24 Dec 2026)", async () => {
    start("Round Robin", "Match Play", conceded);
    expect(await importScores("s", "hole-results", [HOLES])).toEqual({
      ok: false, written: 0, problems: ["Ann Zz v Ben Zz: left as it was, because Ben Zz conceded this match. If the file is right, undo the concession and import again."],
    });
    expect([db.match, db.writes]).toEqual([conceded, 0]);
  });
  it("CONTROL: holes that win nothing are imported, and it stands", async () => {
    start("Round Robin", "Match Play", conceded);
    expect(await importScores("s", "hole-results", [{ ...HOLES, holes: BY_HAND as ("A" | "B" | "H")[] }])).toMatchObject({ ok: true, written: 1 });
    expect([holes(), db.match.forfeitedBy]).toEqual([BY_HAND, "ben"]);
  });
  it("a file of stroke cards is imported, and where they make the one who conceded the winner it is said", async () => {
    start("Round Robin", "Match Play", conceded);
    const THREES = [3, 3, 3, ...new Array<number>(15).fill(4)];
    expect(await importScores("s", "strokes", [{ playerId: "ann", strokes: FOURS }, { playerId: "ben", strokes: THREES }])).toEqual({
      ok: true, written: 2, problems: ["Ann Zz v Ben Zz: the cards are in. Ben Zz conceded this match, so Ann Zz is still the winner. If the cards are right, undo the concession."],
    });
    expect([holes(), db.match.forfeitedBy]).toEqual([["B", "B", "B", ...new Array(15).fill("H")], "ben"]);
  });
  it("in a cup either is stored beside it", async () => {
    for (const [shape, row, stored] of [["match-results", RESULT, THREE_AND_TWO], ["hole-results", HOLES, ANN_WON]] as const) {
      start("Team Session", "Match Play", conceded);
      expect((await importScores("s", shape, [row])).ok, shape).toBe(true);
      expect([holes(), db.match.forfeitedBy], shape).toEqual([stored, "ben"]);
    }
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { courseHandicapExact, type CourseHandicaps } from "../domain/handicap";
import { roundHandicapKey } from "../domain/round-handicap";
import { playingHandicapInRound } from "../round-allowance";
import {
  bestBallChangeNotice,
  roundsToKeepAtTheFigureTheyBeganAt,
  roundsToMoveToTheRules,
  type BestBallRoundAtChange,
} from "../domain/best-ball-at-change";

/**
 * AN EVENT UNDER WAY WHEN BEST BALL WENT PER SIDE KEEPS ITS STARTING FIGURE (Golf Product Lead ruling 9,
 * 9 Dec 2026). Migration A061 marks, once, every unplayed Best Ball round of an event with a played one "kept";
 * such a round plays 85% (90% in a match) for every side until the committee presses "Use the Rules' figure",
 * which moves only the unplayed rounds. An event made afterwards takes Appendix C.
 *
 * Worked BY HAND, from decimal indexes, by a route the code does not take. Tee: Slope 131, Course Rating 72.4,
 * par 72, so the exact Course Handicap is index x 131 / 113 + 0.4; the allowance is taken of the EXACT figure
 * and rounded once, a half up. A side of four, best 1 of 4, stroke play: Appendix C 75%; before, 85%.
 *
 *   index   exact CH        x 0.85            x 0.75
 *    1.1    1.6752        1.424 ->  1       1.256 ->  1
 *   11.8   14.0796       11.968 -> 12      10.560 -> 11
 *   19.4   22.8903       19.457 -> 19      17.168 -> 17
 *   27.3   32.0487       27.241 -> 27      24.037 -> 24
 */

const TEE = { courseRating: 72.4, slopeRating: 131, par: 72 };
const INDEX: Record<string, number> = { "zz-p1": 1.1, "zz-p2": 11.8, "zz-p3": 19.4, "zz-p4": 27.3 };
const IDS = Object.keys(INDEX);
const AT_85 = [1, 12, 19, 27];
const AT_75 = [1, 11, 17, 24];

type Stage = {
  id: string;
  position: number;
  type: string;
  format: string;
  countBest: number;
  holes: number;
  scoringBasis: string;
  handicapAllowance: number;
  bestBallAtChange: string;
};
type Row = {
  stageId: string;
  playerId: string;
  override: number | null;
  frozen: number | null;
  frozenExact: number | null;
  frozenParStrokes: number | null;
  frozenIndex: number | null;
  frozenAllowance: number | null;
};

const db = vi.hoisted(() => ({
  stages: [] as Stage[],
  rows: [] as Row[],
  teamCards: [] as { stageId: string; strokes: string }[],
  audit: [] as { action: string; detail: string; actor: string }[],
}));
vi.mock("server-only", () => ({}));
vi.mock("../auth", () => ({ getSession: async () => null }));
vi.mock("../db", () => {
  const inStage = (where: { stageId?: string | { in: string[] } }, stageId: string) =>
    where.stageId === undefined || (typeof where.stageId === "string" ? where.stageId === stageId : where.stageId.in.includes(stageId));
  return {
    prisma: {
      // One side of four for the whole event (no round has sides of its own).
      team: {
        findMany: async () => [
          { id: "zz-t1", stageId: null, members: ["zz-p1", "zz-p2", "zz-p3", "zz-p4"].map((playerId) => ({ playerId, player: { status: "confirmed" } })) },
        ],
      },
      event: { findUnique: async () => ({ playKind: "tournament", leaguePoints: "", attendanceMode: "everyone" }) },
      stage: {
        findFirst: async ({ where }: { where: { id: string } }) => db.stages.find((s) => s.id === where.id) ?? null,
        findMany: async () => [...db.stages].sort((a, b) => a.position - b.position),
        updateMany: async ({ where, data }: { where: { id: { in: string[] }; bestBallAtChange: string }; data: { bestBallAtChange: string } }) => {
          const hit = db.stages.filter((s) => where.id.in.includes(s.id) && s.bestBallAtChange === where.bestBallAtChange);
          for (const s of hit) s.bestBallAtChange = data.bestBallAtChange;
          return { count: hit.length };
        },
      },
      roundHandicap: {
        findMany: async ({ where }: { where: { stageId?: string | { in: string[] }; frozen?: unknown } }) =>
          db.rows.filter((r) => inStage(where, r.stageId) && (where.frozen === undefined || r.frozen !== null)),
      },
      scorecard: { findMany: async () => [] },
      teamScorecard: { findMany: async ({ where }: { where: { stageId: { in: string[] } } }) => db.teamCards.filter((c) => inStage(where, c.stageId)) },
      matchScorecard: { findMany: async () => [] },
      match: { findMany: async () => [] },
      auditLog: { create: async ({ data }: { data: { action: string; detail: string; actor: string } }) => void db.audit.push(data) },
    },
  };
});

import { prisma } from "../db";
import { allowanceToFreezeFor, bestBallSheetFacts, eventRoundHandicapRows, roundHandicapRows } from "../services/round-handicap";
import { strokeHandicapResolver } from "../services/tournament";
import { bestBallChangeNoticeFor, keepBestBallFigure, moveBestBallToTheRules } from "../services/best-ball-at-change";

const exactOf = (id: string) => courseHandicapExact(INDEX[id], TEE);
const courseHcp = Object.assign(new Map(IDS.map((id) => [id, Math.round(exactOf(id))])), {
  exact: (id: string) => exactOf(id),
  parStrokes: () => 0,
}) as unknown as CourseHandicaps;

const round = (id: string, position: number, bestBallAtChange: string, type = "Stroke Play Round"): Stage => ({
  id,
  position,
  type,
  format: "Best Ball",
  countBest: 1,
  holes: 18,
  scoringBasis: "net",
  handicapAllowance: 0,
  bestBallAtChange,
});
/** Round 1 played before the change: every player frozen with no figure written (the code's own pin). */
const playedBefore = (stageId: string): Row[] =>
  IDS.map((playerId) => ({ stageId, playerId, override: null, frozen: Math.round(exactOf(playerId)), frozenExact: exactOf(playerId), frozenParStrokes: 0, frozenIndex: null, frozenAllowance: null }));

/** Each player's playing handicap in a round, read the board's way AND the player's card's way; they must agree. */
async function playsOff(stageId: string): Promise<number[]> {
  const stage = db.stages.find((s) => s.id === stageId)!;
  const board = await roundHandicapRows("zz-e1", stageId);
  const state = await eventRoundHandicapRows("zz-e1", db.stages, db.rows);
  const card = strokeHandicapResolver({
    stageById: new Map(db.stages.map((s) => [s.id, s])) as never,
    courseHcp9: courseHcp,
    courseHcp18: courseHcp,
    fallback: new Map(),
    roundHandicapFor: (playerId, id) => state.get(roundHandicapKey(id, playerId)) ?? null,
  });
  const member = (id: string) => ({ whole: Math.round(exactOf(id)), exact: exactOf(id), parStrokes: 0 });
  const onBoard = IDS.map((id) => playingHandicapInRound(stage, board.get(id) ?? null, member(id)));
  const onCard = IDS.map((id) => card(id, stageId));
  expect(onCard, `${stageId}: the player's card and the board disagree`).toEqual(onBoard);
  return onBoard;
}

beforeEach(() => {
  db.stages = [round("zz-r1", 0, ""), round("zz-r2", 1, "kept")];
  db.rows = playedBefore("zz-r1");
  db.teamCards = [{ stageId: "zz-r1", strokes: JSON.stringify([5, 4, 6, ...new Array(15).fill(null)]) }];
  db.audit = [];
});

describe("a Best Ball event under way when the figure went per side keeps 85% for its remaining rounds", () => {
  it("CONTROL: by hand, 85% gives 1, 12, 19, 27 and 75% gives 1, 11, 17, 24", () => {
    const at = (pct: number) => IDS.map((id) => Math.floor((exactOf(id) * pct) / 100 + 0.5 + 1e-9));
    expect(at(85)).toEqual(AT_85);
    expect(at(75)).toEqual(AT_75);
  });

  it("round 1 played at 85 keeps 85; round 2, not yet played, keeps 85 too (board and card)", async () => {
    expect(await playsOff("zz-r1")).toEqual(AT_85);
    expect(await playsOff("zz-r2")).toEqual(AT_85);
  });

  it("the rules sheet, the print and the report say 85% for round 2 (pinned), and its first card freezes the old way", async () => {
    expect((await bestBallSheetFacts("zz-e1", db.stages[1]))?.pinned).toBe(true);
    // Null is the pin a frozen row carries, so once played round 2 stays at 85 whatever the event's mark becomes.
    expect(await allowanceToFreezeFor(prisma, "zz-e1", "zz-r2", "zz-p1")).toBeNull();
  });

  it("the committee's press moves round 2 to the Rules' figure (75) and never touches round 1", async () => {
    const before = await bestBallChangeNoticeFor("zz-e1");
    expect(before?.press).toBe("Use the Rules' figure from Round 2");
    const out = await moveBestBallToTheRules("zz-e1", "zz-organizer");
    expect(out.moved).toBe(1);
    expect(out.said).toBe(
      "From Round 2, Best Ball handicaps follow the Rules: 75% for sides of 4 with 1 ball counting. Rounds already played keep the figure they were played at.",
    );
    expect(db.stages.map((s) => s.bestBallAtChange)).toEqual(["", ""]);
    expect(await playsOff("zz-r2")).toEqual(AT_75);
    expect(await playsOff("zz-r1")).toEqual(AT_85);
    expect(await allowanceToFreezeFor(prisma, "zz-e1", "zz-r2", "zz-p1")).toBe(75);
    expect(db.audit).toEqual([
      { eventId: "zz-e1", matchId: null, actor: "zz-organizer", action: "round.recomputed", detail: "Best Ball: Round 2 moved from 85% to the Rules' figure for each side" },
    ]);
    // The notice is gone, and a second press moves nothing.
    expect(await bestBallChangeNoticeFor("zz-e1")).toBeNull();
    expect((await moveBestBallToTheRules("zz-e1", "zz-organizer")).moved).toBe(0);
  });

  it("a kept round that has since been played is not moved by the press (it keeps the figure it was played at)", async () => {
    db.stages.push(round("zz-r3", 2, "kept"));
    db.rows.push(...playedBefore("zz-r2"));
    const out = await moveBestBallToTheRules("zz-e1", "zz-organizer");
    expect(out.moved).toBe(1);
    expect(db.stages.map((s) => s.bestBallAtChange)).toEqual(["", "kept", ""]);
    expect(await playsOff("zz-r2")).toEqual(AT_85);
    expect(await playsOff("zz-r3")).toEqual(AT_75);
  });

  it("an event whose round 1 was a stroke-play medal is under way: its Best Ball round 2 (kept) plays 85 until the press, then 75", async () => {
    // A061 counts ANY played round of the event (PE review of #1701, M1); this is the round it marks "kept".
    db.stages = [{ ...round("zz-r1", 0, ""), format: "Stroke Play" }, round("zz-r2", 1, "kept")];
    db.rows = [];
    db.teamCards = [];
    expect(await playsOff("zz-r2")).toEqual(AT_85);
    expect((await bestBallChangeNoticeFor("zz-e1"))?.press).toBe("Use the Rules' figure from Round 2");
    expect((await moveBestBallToTheRules("zz-e1", "zz-organizer")).moved).toBe(1);
    expect(await playsOff("zz-r2")).toEqual(AT_75);
  });

  it("a new event (nothing marked) takes Appendix C, 75, and sees no notice", async () => {
    db.stages = [round("zz-r1", 0, ""), round("zz-r2", 1, "")];
    db.rows = [];
    db.teamCards = [];
    expect(await playsOff("zz-r1")).toEqual(AT_75);
    expect(await playsOff("zz-r2")).toEqual(AT_75);
    expect(await bestBallChangeNoticeFor("zz-e1")).toBeNull();
  });

  it("an event set up with nothing played takes 75 and is told once; Keep 85% puts its rounds back at 85", async () => {
    db.stages = [round("zz-r1", 0, "moved"), round("zz-r2", 1, "moved")];
    db.rows = [];
    db.teamCards = [];
    expect(await playsOff("zz-r1")).toEqual(AT_75);
    const notice = await bestBallChangeNoticeFor("zz-e1");
    expect(notice?.text).toBe(
      "Best Ball handicaps now follow the Rules: 75% for sides of 4 with 1 ball counting. It was 85%. If you have handed out the rules sheet, print it again.",
    );
    expect(notice?.press).toBe("Keep 85%");
    const out = await keepBestBallFigure("zz-e1", "zz-organizer");
    expect(out).toEqual({ kept: 2, said: "Best Ball rounds keep 85%, the figure this event was set up with." });
    expect(await playsOff("zz-r1")).toEqual(AT_85);
    expect(await playsOff("zz-r2")).toEqual(AT_85);
  });

  it("Keep 85% is refused once a round has been played at the new figure", async () => {
    db.stages = [round("zz-r1", 0, "moved"), round("zz-r2", 1, "moved")];
    db.rows = IDS.map((playerId) => ({ ...playedBefore("zz-r1").find((r) => r.playerId === playerId)!, frozenAllowance: 75 }));
    expect((await keepBestBallFigure("zz-e1", "zz-organizer")).kept).toBe(0);
    expect(await playsOff("zz-r1")).toEqual(AT_75);
    expect(await playsOff("zz-r2")).toEqual(AT_75);
    expect(await bestBallChangeNoticeFor("zz-e1")).toBeNull();
  });
});

describe("the notice's words (the Golf Product Lead's, exactly) and which rounds a press moves", () => {
  const r = (over: Partial<BestBallRoundAtChange>): BestBallRoundAtChange => ({
    id: "zz-r",
    label: "Round 2",
    type: "Stroke Play Round",
    countBest: 1,
    handicapAllowance: 0,
    atChange: "kept",
    played: false,
    sizes: [4, 4],
    ...over,
  });
  const playedOne = r({ id: "zz-r1", label: "Round 1", atChange: "", played: true });

  it("an event under way: keeps 85%, names the Rules' figure, offers it from the first unplayed round", () => {
    expect(bestBallChangeNotice([playedOne, r({ id: "zz-r2" }), r({ id: "zz-r3", label: "Round 3" })], false)).toEqual({
      kind: "kept",
      title: "This event keeps 85% for Best Ball",
      text: "This event keeps 85% for its remaining Best Ball rounds, the figure it started at. The Rules' figure is 75% for sides of 4 with 1 ball counting.",
      press: "Use the Rules' figure from Round 2",
      roundIds: ["zz-r2", "zz-r3"],
    });
  });

  it("a league says weeks", () => {
    const n = bestBallChangeNotice([r({ id: "w1", label: "Week 1", atChange: "", played: true }), r({ id: "w2", label: "Week 2" })], true);
    expect(n?.text).toBe(
      "This league keeps 85% for its remaining Best Ball weeks, the figure it started at. The Rules' figure is 75% for sides of 4 with 1 ball counting.",
    );
    expect(n?.press).toBe("Use the Rules' figure from Week 2");
  });

  it("a side of three is a club convention, said as one", () => {
    expect(bestBallChangeNotice([playedOne, r({ sizes: [3, 3], countBest: 3 })], false)?.text).toBe(
      "This event keeps 85% for its remaining Best Ball rounds, the figure it started at. The figure for its sides is 100% for sides of 3 with 3 balls counting, a club convention where the Rules give none.",
    );
  });

  it("nothing is said where nothing would change, or where the committee set the figure", () => {
    // A four counting two at stroke play is 85% either way; a four in a match is 90% either way.
    expect(bestBallChangeNotice([playedOne, r({ countBest: 2 })], false)).toBeNull();
    expect(bestBallChangeNotice([playedOne, r({ type: "Round Robin" })], false)).toBeNull();
    expect(bestBallChangeNotice([playedOne, r({ handicapAllowance: 80 })], false)).toBeNull();
    // Rounds made since the change carry no mark.
    expect(bestBallChangeNotice([r({ atChange: "" }), r({ atChange: "" })], false)).toBeNull();
  });

  it("the press moves only unplayed kept rounds; Keep moves nothing once anything is played", () => {
    const rounds = [r({ id: "a", played: true }), r({ id: "b" }), r({ id: "c", atChange: "" })];
    expect(roundsToMoveToTheRules(rounds).map((x) => x.id)).toEqual(["b"]);
    const set = [r({ id: "m1", atChange: "moved" }), r({ id: "m2", atChange: "moved" })];
    expect(roundsToKeepAtTheFigureTheyBeganAt(set).map((x) => x.id)).toEqual(["m1", "m2"]);
    expect(roundsToKeepAtTheFigureTheyBeganAt([{ ...set[0], played: true }, set[1]])).toEqual([]);
  });

  it("an event set up and not started: told it was 85%, offered Keep 85%; nothing said before sides are drawn", () => {
    const set = [r({ id: "m1", label: "Round 1", atChange: "moved" }), r({ id: "m2", atChange: "moved" })];
    expect(bestBallChangeNotice(set, false)).toEqual({
      kind: "moved",
      title: "Best Ball handicaps now follow the Rules",
      text: "Best Ball handicaps now follow the Rules: 75% for sides of 4 with 1 ball counting. It was 85%. If you have handed out the rules sheet, print it again.",
      press: "Keep 85%",
      roundIds: ["m1", "m2"],
    });
    expect(bestBallChangeNotice(set.map((x) => ({ ...x, sizes: [] })), false)).toBeNull();
  });
});

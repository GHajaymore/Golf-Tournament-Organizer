import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * FV1 (QA sweep 2, 8 Dec 2026): THE CLUBS' HEAD-TO-HEAD OVER TWO MEETINGS, WORKED BY HAND.
 *
 * `league-order.test.ts` hands `orderClubs` a ready head-to-head map; nothing built one from a double round robin.
 * The map is built inside `leagueTable` (services/league.ts, `met`), so this drives `leagueTable` ITSELF from real
 * meetings: the only thing faked is the database (a few rows per week), and every hole is scored by the real
 * `leagueMeetings` -> `matchHolesOffTheLow` -> `meetingPoints`. The expectations below are typed in from the paper
 * working beside each cell, never read back from the code.
 *
 * THE RULE (Golf Pro, 8 Dec 2026, RULING FB1 / FB4; the Rules leave a league's ties to the Terms of the Competition,
 * Committee Procedures 5A(6), and county/interclub leagues print: points, then head-to-head, then holes):
 *   - head-to-head over two meetings ADDS them: a win +1, a loss -1, a halve 0. 1-1 is level and goes on to the
 *     next step; a win and a halve is +1 and the win stands; a later meeting never overwrites an earlier one.
 *   - the table prints the places the chain gives (2, 3, never "T2, T2"); "T" only where the whole chain could not
 *     separate; the note never says "then by name".
 *
 * Match-play league points: a won meeting is 1 point, a halved one 1/2 each. One 18-hole pairing a meeting.
 * Chain: head-to-head, holes won less lost, fewest holes lost. Four-ball, handicaps off (scratch cards), so a hole is won by
 * the lower gross. A meeting is given as holes won by each side; the rest are halved, and the leader's holes come
 * first so nobody is ever more holes up than there are holes left (Rule 3.2a(3): the match runs the full 18).
 *
 * FINDING FB1 / FB4 cells are `it.fails`: they pass today because the code does NOT do this, and go red the day it
 * does; the fix PR turns each into `it`.
 */

type Meeting = { week: number; a: string; b: string; aHoles: number; bHoles: number };

const state = vi.hoisted(() => ({
  clubs: [] as { id: string; name: string }[],
  meetings: [] as Array<{ week: number; a: string; b: string; aHoles: number; bHoles: number }>,
  chain: [] as string[],
}));

vi.mock("../db", () => {
  const stageIds = () => [...new Set(state.meetings.map((m) => m.week))].sort((x, y) => x - y).map((w) => `zz-wk${w}`);
  const week = (where: { stageId?: string }) => Number(String(where?.stageId ?? "").replace("zz-wk", ""));
  const inWeek = (w: number) => state.meetings.map((m, i) => ({ m, i })).filter(({ m }) => m.week === w);
  const holesOf = (m: { aHoles: number; bHoles: number }): ("A" | "B" | "H")[] => {
    const aLeads = m.aHoles >= m.bHoles;
    const [lead, trail] = aLeads ? [m.aHoles, m.bHoles] : [m.bHoles, m.aHoles];
    const L = aLeads ? "A" : "B";
    const T = aLeads ? "B" : "A";
    const out: ("A" | "B" | "H")[] = [];
    for (let i = 0; i < trail; i++) out.push(L, T);
    for (let i = 0; i < lead - trail; i++) out.push(L);
    while (out.length < 18) out.push("H");
    return out;
  };
  const event = {
    id: "zz-event",
    leaguePlayoffClubs: 0,
    leaguePairs: 1,
    // An invented course: eighteen par 4s, stroke index 1..18. Handicaps are off, so the card only has to exist.
    course: "Zz Links",
    city: "",
    customPars: JSON.stringify(Array(18).fill(4)),
    customYards: JSON.stringify(Array(18).fill(350)),
    customStrokeIndex: JSON.stringify(Array.from({ length: 18 }, (_, i) => i + 1)),
    get tiebreakers() {
      return JSON.stringify(state.chain);
    },
  };
  const prisma = new Proxy(
    {},
    {
      get: (_t, model: string) =>
        new Proxy(
          {},
          {
            get: (_m, method: string) => async (args?: { where?: Record<string, unknown> }) => {
              const key = `${model}.${method}`;
              const where = (args?.where ?? {}) as { stageId?: string };
              switch (key) {
                case "group.findMany":
                  return state.clubs.map((c) => ({ ...c }));
                case "event.findUnique":
                  return event;
                case "stage.findMany":
                  return stageIds().map((id) => ({ id, format: "Four-Ball" }));
                case "stage.findUnique":
                  return {
                    id: where.stageId ?? (args?.where as { id?: string })?.id,
                    format: "Four-Ball",
                    type: "stroke",
                    scoringBasis: "net",
                    handicapAllowance: 100,
                    allowanceWeights: null,
                    countBest: 1,
                    courseId: null,
                    holes: 18,
                    nine: null,
                  };
                case "team.findMany":
                  return inWeek(week(where)).flatMap(({ m, i }) =>
                    (["a", "b"] as const).map((side) => {
                      const club = state.clubs.find((c) => c.id === m[side])!;
                      return {
                        id: `t${i}${side}`,
                        name: `${club.name} pair`,
                        clubGroupId: club.id,
                        club: { id: club.id, name: club.name },
                        members: [{ playerId: `p${i}${side}`, player: { status: "active" } }],
                      };
                    }),
                  );
                case "match.findMany":
                  return inWeek(week(where)).map(({ i }) => ({ id: `m${i}`, teamAId: `t${i}a`, teamBId: `t${i}b`, scoreStatus: null }));
                case "teamScorecard.findMany":
                  return inWeek(week(where)).flatMap(({ m, i }) => {
                    const h = holesOf(m);
                    return (["a", "b"] as const).map((side) => ({
                      teamId: `t${i}${side}`,
                      playerId: `p${i}${side}`,
                      // 3 for the side that took the hole, 4 for the other, 4 each for a halve.
                      strokes: JSON.stringify(h.map((r) => (r === "H" ? 4 : (r === "A") === (side === "a") ? 3 : 4))),
                    }));
                  });
                default:
                  return method.startsWith("find") && method !== "findMany" ? null : [];
              }
            },
          },
        ),
    },
  );
  return { prisma };
});

import { leagueTable } from "../services/league";
import { LeagueTable } from "@/components/LeagueTable";

const CHAIN = ["head-to-head", "holes-won-ratio", "fewest-holes-lost"];
const clubOf = (name: string) => ({ id: `zz-${name.toLowerCase()}`, name: `Zz ${name}` });

async function table(names: string[], meetings: Meeting[], chain: string[] = CHAIN) {
  state.clubs = names.map(clubOf);
  state.meetings = meetings.map((m) => ({ ...m, a: clubOf(m.a).id, b: clubOf(m.b).id }));
  state.chain = chain;
  return leagueTable("zz-event", "match");
}

/** The place column exactly as the screen prints it, by rendering the real component. */
function printedPlaces(t: Awaited<ReturnType<typeof leagueTable>>): string[] {
  const html = renderToStaticMarkup(createElement(LeagueTable, { rows: t.rows, pointsLabel: "Pts", orderNote: t.orderNote }));
  const body = html.slice(html.indexOf("<tbody>"));
  return [...body.matchAll(/<tr[^>]*><td[^>]*>([^<]+)<\/td>/g)].map((m) => m[1]);
}

const order = (t: Awaited<ReturnType<typeof leagueTable>>) => t.rows.map((r) => r.name.replace("Zz ", ""));
const row = (t: Awaited<ReturnType<typeof leagueTable>>, n: string) => t.rows.find((r) => r.name === `Zz ${n}`)!;
const permutations = <T>(xs: T[]): T[][] =>
  xs.length <= 1 ? [xs] : xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));



const M = (week: number, a: string, b: string, aHoles: number, bHoles: number): Meeting => ({ week, a, b, aHoles, bHoles });
const every = async (names: string[], meetings: Meeting[], check: (t: Awaited<ReturnType<typeof leagueTable>>) => void) => {
  for (const n of permutations(names)) check(await table(n, meetings));
};

/**
 * CELL 1 — the Golf Pro's example: a double round robin of FOUR clubs over six weeks; one pair splits 1-1.
 * Zz North = "Ardlui", Zz South = "Balfron", Zz East = "Dunoon" (clear above), Zz West below. Holes are "won-lost"
 * from the first-named club's side; every other hole is halved.
 *   wk1 North b South 6-2      East b West 4-2
 *   wk2 North v East 3-3 (H)   South b West 4-2
 *   wk3 North b West 5-1       South v East 2-2 (H)
 *   wk4 South b North 4-3      East b West 3-1 (West named first: 1-3)
 *   wk5 East b North 4-1       South b West 5-2 (West named first: 2-5)
 *   wk6 North b West 3-2 (West first: 2-3)   East b South 4-2
 * Points (win 1, halve 1/2), each club's six meetings:
 *   North 1 + 0 + 1/2 + 0 + 1 + 1 = 3.5    South 0 + 1 + 1 + 1 + 1/2 + 0 = 3.5
 *   East  1 + 1/2 + 1/2 + 1 + 1 + 1 = 5     West  0                          (3.5 + 3.5 + 5 + 0 = 12 = 12 meetings)
 * Head-to-head North v South: +1 (wk1) and -1 (wk4) = 0. Level, so the next step: holes won less lost.
 *   North won 6+3+5+3+1+3 = 21, lost 2+3+1+4+4+2 = 16: +5.   South won 2+4+2+4+5+2 = 19, lost 6+2+2+3+2+4 = 19: 0.
 * The table: East (1), North (2) through on holes, South (3), West (4). Today the second meeting OVERWRITES the first
 * (`met`, services/league.ts), South "beat" North, and the wrong club is in the final.
 */
const WEST = "West";
const DOUBLE_ROBIN: Meeting[] = [
  M(1, "North", "South", 6, 2), M(1, "East", WEST, 4, 2),
  M(2, "North", "East", 3, 3), M(2, "South", WEST, 4, 2),
  M(3, "North", WEST, 5, 1), M(3, "South", "East", 2, 2),
  M(4, "South", "North", 4, 3), M(4, WEST, "East", 1, 3),
  M(5, "East", "North", 4, 1), M(5, WEST, "South", 2, 5),
  M(6, WEST, "North", 2, 3), M(6, "East", "South", 4, 2),
];
const FOUR = ["North", "South", "East", "West"];

describe("FV1 cell 1: two clubs split 1-1 in a double round robin are level and go on to holes", () => {
  it("the season reads as worked on paper (points, played, holes: absolute rows)", async () => {
    const t = await table(FOUR, DOUBLE_ROBIN);
    expect(["East", "North", "South", "West"].map((n) => row(t, n).points)).toEqual([5, 3.5, 3.5, 0]);
    expect(row(t, "North")).toMatchObject({ played: 6, won: 3, holesWon: 21, holesLost: 16 });
    expect(row(t, "South")).toMatchObject({ played: 6, won: 3, holesWon: 19, holesLost: 19 });
  });

  it.fails("FINDING FB1 (QA sweep 2; Golf Pro 8 Dec): North (+5 on holes) is 2nd and South 3rd, in every entry order", async () => {
    await every(FOUR, DOUBLE_ROBIN, (t) => expect(order(t)).toEqual(["East", "North", "South", "West"]));
  });

  it.fails("FINDING FB4 (QA sweep 2; Golf Pro 8 Dec): the table prints 1, 2, 3, 4 - the chain separated them - never 1, T2, T2, 4", async () => {
    expect(printedPlaces(await table(FOUR, DOUBLE_ROBIN))).toEqual(["1", "2", "3", "4"]);
  });
});

/**
 * CELL 2 — a win and a halve is +1: the win STANDS. Three clubs, six weeks, one meeting a week (one club sits out).
 *   wk1 North b South 5-4   wk2 North b East 4-3   wk3 South b East 8-1
 *   wk4 South v North 3-3 (H)   wk5 East b North 5-2   wk6 South b East 8-1
 * Points: North 1 + 1 + 1/2 + 0 = 2.5; South 0 + 1 + 1/2 + 1 = 2.5; East 0 + 0 + 1 + 0 = 1.  Level: North, South.
 * Head-to-head North v South: +1 (win) + 0 (halve) = +1. North is above. (Holes are the OTHER way: North 5-4, 4-3, 3-3, 2-5
 * = +1 +1 +0 -3 = -1; South -1 +7 +0 +7 = +13 - which is what a halve that wipes the win would let decide.)
 */
const WIN_AND_HALVE: Meeting[] = [
  M(1, "North", "South", 5, 4), M(2, "North", "East", 4, 3), M(3, "South", "East", 8, 1),
  M(4, "South", "North", 3, 3), M(5, "East", "North", 5, 2), M(6, "South", "East", 8, 1),
];
const THREE = ["North", "South", "East"];

describe("FV1 cell 2: a win and a halve is +1, the win stands", () => {
  it("the season reads as worked on paper", async () => {
    const t = await table(THREE, WIN_AND_HALVE);
    expect([row(t, "North").points, row(t, "South").points, row(t, "East").points]).toEqual([2.5, 2.5, 1]);
    expect(row(t, "North").holesWon - row(t, "North").holesLost).toBe(-1);
    expect(row(t, "South").holesWon - row(t, "South").holesLost).toBe(13);
  });

  it.fails("FINDING FB1 (QA sweep 2; Golf Pro 8 Dec): North above South on head-to-head +1, whatever the holes, in every entry order", async () => {
    await every(THREE, WIN_AND_HALVE, (t) => expect(order(t)).toEqual(["North", "South", "East"]));
  });
});

/**
 * CELL 3 — halve + halve: 0 + 0 = level. Two clubs, two meetings, both halved: points 1 each, head-to-head 0, so the
 * next step (holes won less lost) decides: wk1 3-3, wk2 3-3 -> 0 each, and every step is level, so they SHARE the place
 * (printed T1 twice: nothing in the chain separated them; the order on the page is display only).
 */
describe("FV1 cell 3: halve + halve is level on head-to-head and, level on everything, shares the place", () => {
  const BOTH_HALVED = [M(1, "North", "South", 3, 3), M(2, "South", "North", 3, 3)];
  it("both on 1 point, T1 and T1, in either entry order", async () => {
    await every(["North", "South"], BOTH_HALVED, (t) => {
      expect(t.rows.map((r) => r.points)).toEqual([1, 1]);
      expect(printedPlaces(t)).toEqual(["T1", "T1"]);
    });
  });
});

/**
 * CELL 4 — a 1-1 split, then holes. Two clubs, two meetings, each wins one: points 1 each.
 *   wk1 North b South 5-3        wk2 South b North 4-3
 * Head-to-head +1 - 1 = 0: level. Holes: North won 5+3 = 8, lost 3+4 = 7: +1. South won 7, lost 8: -1. North 1st, South 2nd.
 * Today South is above (the last meeting wins) and the table prints T1, T1 on points.
 */
describe("FV1 cell 4: two clubs, one win each, holes decide and the places are 1 and 2", () => {
  const SPLIT = [M(1, "North", "South", 5, 3), M(2, "South", "North", 4, 3)];
  it("absolute rows", async () => {
    const t = await table(["North", "South"], SPLIT);
    expect(row(t, "North")).toMatchObject({ points: 1, holesWon: 8, holesLost: 7 });
    expect(row(t, "South")).toMatchObject({ points: 1, holesWon: 7, holesLost: 8 });
  });
  it.fails("FINDING FB1 (QA sweep 2; Golf Pro 8 Dec): North above South in either entry order", async () => {
    await every(["North", "South"], SPLIT, (t) => expect(order(t)).toEqual(["North", "South"]));
  });
  it.fails("FINDING FB4 (QA sweep 2; Golf Pro 8 Dec): printed 1 and 2, not T1 and T1", async () => {
    expect(printedPlaces(await table(["North", "South"], SPLIT))).toEqual(["1", "2"]);
  });
  it("level on EVERYTHING (6-4 then 5-3: each won 9, lost 9) they share the place: T1, T1", async () => {
    const LEVEL = [M(1, "North", "South", 6, 4), M(2, "South", "North", 5, 3)];
    await every(["North", "South"], LEVEL, (t) => {
      expect(t.rows.map((r) => [r.holesWon, r.holesLost])).toEqual([[9, 9], [9, 9]]);
      expect(printedPlaces(t)).toEqual(["T1", "T1"]);
    });
  });
});

/**
 * CELL 5 — a THREE-club cycle over two meetings each, every club on 2 points.
 *   wk1 North b South 6-1   wk2 South b East 3-2   wk3 North b East 5-2
 *   wk4 South b North 3-2   wk5 East b South 5-1   wk6 East b North 5-3
 * Points: North W W L L = 2; South L W W L = 2; East L L W W = 2.  Head-to-head, pair by pair: North v South +1 -1 = 0,
 * South v East +1 -1 = 0, North v East +1 -1 = 0: every club's mini-league is 0, so all three are level and the chain goes
 * on to holes. (Today's overwrite keeps only the LAST meeting - South b North, East b South, East b North - and
 * invents East +2, South 0, North -2.) Holes won less lost:
 *   North (wk1 +5, wk3 +3, wk4 -1, wk6 -2) = +5     East -1 -3 +4 +2 = +2     South -5 +1 +1 -4 = -7
 * Order: North, East, South; places 1, 2, 3 (the holes separated all three, so no T).
 */
const CYCLE: Meeting[] = [
  M(1, "North", "South", 6, 1), M(2, "South", "East", 3, 2), M(3, "North", "East", 5, 2),
  M(4, "South", "North", 3, 2), M(5, "East", "South", 5, 1), M(6, "East", "North", 5, 3),
];
describe("FV1 cell 5: a three-club cycle across two meetings is level on head-to-head; holes then separate it", () => {
  it("absolute rows: 2 points each; holes +5, +2, -7", async () => {
    const t = await table(THREE, CYCLE);
    expect(t.rows.map((r) => r.points)).toEqual([2, 2, 2]);
    expect(["North", "East", "South"].map((n) => row(t, n).holesWon - row(t, n).holesLost)).toEqual([5, 2, -7]);
  });
  it.fails("FINDING FB1 (QA sweep 2; Golf Pro 8 Dec): North, East, South in every entry order", async () => {
    await every(THREE, CYCLE, (t) => expect(order(t)).toEqual(["North", "East", "South"]));
  });
  it.fails("FINDING FB4 (QA sweep 2; Golf Pro 8 Dec): printed 1, 2, 3", async () => {
    expect(printedPlaces(await table(THREE, CYCLE))).toEqual(["1", "2", "3"]);
  });
  it("the same cycle with every meeting won 4-3 is level on EVERY step: one shared place, T1 x 3", async () => {
    const FLAT = CYCLE.map((m) => ({ ...m, aHoles: 4, bHoles: 3 }));
    await every(THREE, FLAT, (t) => {
      expect(t.rows.map((r) => [r.points, r.holesWon - r.holesLost, r.holesLost])).toEqual([[2, 0, 14], [2, 0, 14], [2, 0, 14]]);
      expect(printedPlaces(t)).toEqual(["T1", "T1", "T1"]);
    });
  });
});

describe("FB4: what the table says decided the order", () => {
  it.fails("FINDING FB4 (QA sweep 2; Golf Pro 8 Dec): the note never says 'then by name' - a club's name decides no place", async () => {
    const t = await table(FOUR, DOUBLE_ROBIN);
    expect(t.orderNote).not.toMatch(/by name/i);
  });
  it.fails("FINDING FB4 (QA sweep 2; Golf Pro 8 Dec): nor when the chain holds nothing a club has (a countback only)", async () => {
    const t = await table(FOUR, DOUBLE_ROBIN, ["lower-handicap"]);
    expect(t.orderNote).not.toMatch(/by name/i);
  });
  it("it does name the steps that were used, in the committee's order", async () => {
    const t = await table(FOUR, DOUBLE_ROBIN);
    const note = t.orderNote.toLowerCase();
    expect(note.indexOf("head-to-head")).toBeGreaterThan(-1);
    expect(note.indexOf("head-to-head")).toBeLessThan(note.indexOf("holes"));
  });
});

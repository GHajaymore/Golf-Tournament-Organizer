import { beforeEach, describe, expect, it, vi } from "vitest";
import { CLOSED, FIVE, ONE, SCRATCH, TWENTY1, TWO, c, roundsFixture } from "./rounds-fixture";

/**
 * WHO LEADS A SEASON, AND WHO WON A TWO-DAY EVENT (H5, 13 Dec 2026, and rulings 1 to 3 of the same day). The real services
 * over a database in memory, every reader of a total asked the same question.
 *
 * EVERY FIGURE HERE IS A SUM DONE BY HAND, from the pars in `rounds-fixture.ts`. Course one is par 71, course two par 72.
 * A player off scratch who is two over has gross 73, net 73 and 36 - 2 = 34 Stableford points, because the strokes over
 * are one to a hole: each bogey is one point where a par is two.
 *
 * Committee Procedures 5A: the competition is the total of its rounds, and a tie is counted back on the last round first.
 * Nothing in the Rules adds points to strokes.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
const { clear, base, stage, player, field, card, side } = roundsFixture(fake);

const { loadEventState, standingRows } = await import("@/lib/services/tournament");
const { standingsThroughRound } = await import("@/lib/services/standings-through");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport } = await import("@/lib/services/event-report");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { weekViewFor } = await import("@/lib/services/week-view");
const { championSuggestions } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { meFor } = await import("@/lib/services/me");
const { resultLinesFor } = await import("@/lib/services/tournament-result");

type Fig = "points" | "net" | "gross";
const load = async () => (await loadEventState("e"))!;
const report = async () => (await eventReport("e", { kind: "staff" } as never))!;
/** "bea 1 120", "cat - 0": a board's rows, with the figure asked for. */
const rows = (list: readonly { name: string; ranked: boolean; rank: number; points: number; net: number; gross: number }[], fig: Fig) =>
  list.map((r) => `${r.name.slice(3)} ${r.ranked ? r.rank : "-"} ${r[fig]}`);
const board = async (round: string | undefined, fig: Fig) => rows((await liveBoard("e", round))!.rows, fig);
const through = async (round: string) => (await standingsThroughRound("e", round))!.rows.map((r) => `${r.playerId} ${r.rank} ${r.value}`);
const sheet = async (round: string) => {
  const w = (await weekViewFor("e", round))!;
  return {
    week: w.results.map((r) => `${r.playerId} ${r.position ?? "-"} ${w.basis === "stableford" ? r.points : w.basis === "gross" ? r.gross : r.net}`),
    table: w.standings.map((r) => `${r.playerId} ${r.position ?? "-"} ${r.value}`),
    ownResult: w.ownResult,
    note: w.totalNote,
  };
};
/** The champion, as each of the five places that name one names him. */
const champion = async () => {
  const state = await load();
  const [h] = await championSuggestions("o");
  const prize = prizeFieldFor(state, { step: "completed" } as never);
  return {
    board: (await liveBoard("e"))!.rows[0]?.name,
    report: (await report()).first?.names.join(),
    honours: h?.suggestion.ok ? h.suggestion.name : "nobody",
    places: state.confirmed.find((p) => p.id === finishingPositions(state)[0]?.playerId)?.name,
    prizes: prize.players.find((p) => p.place === 1)?.name,
    season: (await finishOrderFor("e"))?.finishers[0]?.name,
  };
};
const everywhere = (name: string) => ({ board: name, report: name, honours: name, places: name, prizes: name, season: name });
const phone = async (id: string) => {
  const s = (await meFor(await load(), `${id}@example.invalid`)).standing;
  return s && [s.position, s.scoreText, s.scoreLabel];
};
beforeEach(clear);

describe("ruling 1: scores add only with scores of the same kind", () => {
  const CALM = "Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result.";
  /** Three Stableford weeks of 40, 34 and 30: Bea 120, Ann 102, Cat 90. Then a medal week. */
  const league = () => {
    base({ standingsOver: "season", endOn: "2026-06-27" });
    ["w1", "w2", "w3"].forEach((w, i) => stage(w, i + 1, { format: "Stableford", closedAt: CLOSED, playedOn: `2026-06-0${i + 1}` }));
    stage("w4", 4, { playedOn: "2026-06-06" });
    field(SCRATCH, "ann", "bea", "cat");
    for (const w of ["w1", "w2", "w3"]) {
      card(w, "ann", c(ONE, 2));
      card(w, "bea", c(ONE, -4));
      card(w, "cat", c(ONE, 6));
    }
  };
  const SEASON = ["bea 1 120", "ann 2 102", "cat 3 90"];

  it("1-a: a medal week on the board with no card yet leaves the season and every week before it as they were", async () => {
    league();
    expect(await board(undefined, "points")).toEqual(SEASON);
    expect((await liveBoard("e"))!.totalNote).toBe(CALM);
    const w3 = await sheet("w3");
    expect(w3.week).toEqual(["bea 1 40", "ann 2 34", "cat 3 30"]);
    expect(w3.table).toEqual(SEASON);
    const w4 = await sheet("w4");
    expect([w4.ownResult, w4.note, w4.table]).toEqual([true, CALM, SEASON]);
    expect(await through("w2")).toEqual(["bea 1 80", "ann 2 68", "cat 3 60"]);
  });

  it("1-b: the medal cards come in: the medal has its own winner and the season does not move", async () => {
    league();
    card("w4", "cat", c(ONE, -1)); // 70
    card("w4", "ann", c(ONE, 2)); // 73
    expect(await board("overall", "points")).toEqual(SEASON);
    const w4 = await sheet("w4");
    expect(w4.week.slice(0, 2)).toEqual(["cat 1 70", "ann 2 73"]);
    expect(w4.table).toEqual(SEASON);
    expect((await sheet("w1")).week).toEqual(["bea 1 40", "ann 2 34", "cat 3 30"]);
    expect((await board("w4", "net")).slice(0, 2)).toEqual(["cat 1 70", "ann 2 73"]);
    expect(await phone("bea")).toEqual(["1", "120", expect.any(String)]);
  });

  /** Two days. Stableford 40, 36, 30; net medal Ann 70, Cat 72, Bea 75. */
  const twoDays = (done: boolean, third = false) => {
    base(done ? { status: "completed" } : {});
    stage("r1", 1, { format: "Stableford", closedAt: CLOSED });
    stage("r2", 2, { closedAt: done ? CLOSED : null });
    field(SCRATCH, "ann", "bea", "cat");
    card("r1", "ann", c(ONE, 0));
    card("r1", "bea", c(ONE, -4));
    card("r1", "cat", c(ONE, 6));
    if (done) {
      card("r2", "ann", c(ONE, -1));
      card("r2", "bea", c(ONE, 4));
      card("r2", "cat", c(ONE, 1));
    }
    if (third) stage("r3", 3, { closedAt: null });
  };

  it("1-c: level counts go to the first day, and six places name the same champion", async () => {
    twoDays(true);
    expect(await champion()).toEqual(everywhere("zz bea"));
    const r = await report();
    expect(r.first).toEqual({ names: ["zz bea"], figure: "40 points" });
    expect(r.rounds.map((x) => [x.label, x.result])).toEqual([["Round 1 (Stableford)", "zz bea · 40 pts"], ["Round 2 (Medal, net)", "zz ann · 70"]]);
    expect(r.story.join(" ")).not.toContain("zz ann won");
    expect((await resultLinesFor(await load())).map((l) => l.result)).toEqual(["zz bea · 40 pts", "zz ann · 70 net"]);
    expect((await finishOrderFor("e"))!.finishers.map((f) => `${f.name} ${f.rank}`)).toEqual(["zz bea 1", "zz ann 2", "zz cat 3"]);
  });

  it("1-c: between the days Bea's phone says 40 points and no to-par (F9)", async () => {
    twoDays(false);
    const [place, score, label] = (await phone("bea"))!;
    expect([place, score]).toEqual(["1", "40"]);
    expect(label).not.toMatch(/gross|net/);
  });

  it("1-d: a round picked on the board is read in its own unit, even where the total is of the others", async () => {
    twoDays(true, true); // Stableford, medal, medal: the total is the medals', and Round 1 is picked
    fake.db.Event[0].status = "live"; // the last medal is still to play: completed without it, it is a round of nothing
    expect(await board("r1", "points")).toEqual(["bea 1 40", "ann 2 36", "cat 3 30"]);
    expect((await liveBoard("e", "r1"))!.isStableford).toBe(true);
    expect(await board("overall", "net")).toEqual(["ann 1 70", "cat 2 72", "bea 3 75"]);
  });

  it("1-e: a medal and then a scramble has one champion, the medal's (F5)", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { format: "Scramble", scoringBasis: "gross", closedAt: CLOSED });
    const ids = ["x1", "x2", "y1", "y2", "z1", "z2"];
    field(SCRATCH, ...ids);
    ids.forEach((p, i) => card("r1", p, c(ONE, 6 - i))); // x1 77 down to z2 72
    side("r2", "X", ["x1", "x2"], c(ONE, -9), true); // 62
    side("r2", "Y", ["y1", "y2"], c(ONE, -2), true); // 69
    side("r2", "Z", ["z1", "z2"], c(ONE, -1), true); // 70
    expect(await champion()).toEqual(everywhere("zz z2"));
    const r = await report();
    expect(r.rounds.map((x) => [x.label, x.result])).toEqual([["Round 1 (Medal, net)", "zz z2 · 72"], ["Round 2 (Scramble)", "Pair X · 62 gross"]]);
    expect(r.totalNote).toBe("The overall result is Round 1's (Medal, net). Round 2 (Scramble) has its own result.");
  });

  for (const [first, basis] of [["Scramble", "net"], ["Foursomes", "gross"], ["Four-Ball", "net"]] as const)
    it(`CONTROL: a ${first} and then a medal: everybody with a medal card keeps his place`, async () => {
      base({ status: "completed" });
      stage("r1", 1, { format: first, scoringBasis: basis, closedAt: CLOSED });
      stage("r2", 2, { closedAt: CLOSED });
      field(SCRATCH, "x1", "x2", "y1", "y2");
      side("r1", "X", ["x1", "x2"], c(ONE, -6), first !== "Four-Ball");
      side("r1", "Y", ["y1", "y2"], c(ONE, -3), first !== "Four-Ball");
      card("r2", "x1", c(ONE, -1));
      card("r2", "y1", c(ONE, 4));
      card("r2", "y2", c(ONE, 1));
      expect((await board(undefined, "net")).slice(0, 3)).toEqual(["x1 1 70", "y2 2 72", "y1 3 75"]);
    });
});

describe("ruling 2: gross and net are both strokes, and the total is on one of them", () => {
  /** Net weeks of 74 for Ann off 5 (79) and 70 for Bea off 21 (91), then a gross week. */
  const weeks = () => {
    base({ standingsOver: "season" });
    stage("w1", 1, { closedAt: CLOSED });
    stage("w2", 2, { closedAt: CLOSED });
    stage("w3", 3, { scoringBasis: "gross" });
    player("ann", FIVE, 1);
    player("bea", TWENTY1, 2);
    for (const w of ["w1", "w2"]) {
      card(w, "ann", c(ONE, 4, 4));
      card(w, "bea", c(ONE, 10, 10));
    }
    card("w3", "ann", c(ONE, 4, 3)); // 78 gross, 73 net
  };

  it("2-a: a gross week does not turn two net weeks into gross", async () => {
    weeks();
    expect(await through("w2")).toEqual(["bea 1 140", "ann 2 148"]);
    const ann = standingRows(await load()).find((r) => r.name === "zz ann")!;
    expect(ann.net).toBe(221); // 74 + 74 + 73
    expect((await load()).strokeUnitLabel).toBe("net strokes");
  });

  it("2-b: both in: the season is net and the week's own sheet is gross", async () => {
    weeks();
    card("w3", "bea", c(ONE, 11, 10)); // 92 gross, 71 net
    expect(await board(undefined, "net")).toEqual(["bea 1 211", "ann 2 221"]);
    const w3 = await sheet("w3");
    expect(w3.week).toEqual(["ann 1 78", "bea 2 92"]);
    expect([w3.table, w3.ownResult]).toEqual([["bea 1 211", "ann 2 221"], false]);
    expect(await board("w3", "gross")).toEqual(["ann 1 78", "bea 2 92"]);
  });

  it("2-c: level: the first day's basis, and each day's line on its own", async () => {
    base({ status: "completed" });
    stage("r1", 1, { scoringBasis: "gross", closedAt: CLOSED });
    stage("r2", 2, { closedAt: CLOSED });
    player("ann", FIVE, 1);
    player("bea", TWENTY1, 2);
    card("r1", "ann", c(ONE, 6)); // 77
    card("r1", "bea", c(ONE, 9, 9)); // 89, net 68
    card("r2", "ann", c(ONE, 7)); // 78, net 73
    card("r2", "bea", c(ONE, 10, 10)); // 91, net 70
    expect(await board(undefined, "gross")).toEqual(["ann 1 155", "bea 2 180"]);
    expect(await champion()).toEqual(everywhere("zz ann"));
    const r = await report();
    expect(r.rounds.map((x) => [x.label, x.result])).toEqual([["Round 1 (Medal, gross)", "zz ann · 77"], ["Round 2 (Medal, net)", "zz bea · 70"]]);
    expect(JSON.stringify(r)).toContain("zz ann led after Round 1 on gross 77.");
    expect(JSON.stringify(r)).not.toContain("net 68");
  });
});

describe("ruling 3: one week's card cleared is that week only", () => {
  it("3-a: 34, 36, 38, 35 with week three cleared is 105 over three weeks, and nobody else moves", async () => {
    const weeks = ["w1", "w2", "w3", "w4"];
    const season = (cleared: boolean) => {
      base({ standingsOver: "season" });
      weeks.forEach((w, i) => stage(w, i + 1, { format: "Stableford", closedAt: CLOSED }));
      field(SCRATCH, "ann", "bea");
      [2, 0, -2, 1].forEach((over, i) => {
        if (!(cleared && i === 2)) card(weeks[i], "ann", c(ONE, over));
        card(weeks[i], "bea", c(ONE, 3)); // 33 a week
      });
    };
    season(false);
    const before = await Promise.all(["w1", "w2", "w4"].map(async (w) => (await sheet(w)).week));
    expect(await board(undefined, "points")).toEqual(["ann 1 143", "bea 2 132"]);
    season(true);
    expect(await board(undefined, "points")).toEqual(["bea 1 132", "ann 2 105"]);
    expect(await Promise.all(["w1", "w2", "w4"].map(async (w) => (await sheet(w)).week))).toEqual(before);
    expect((await sheet("w3")).week[0]).toBe("bea 1 33");
    expect((await sheet("w3")).week.join()).not.toContain("38");
  });
});

describe("F4: two rounds of Modified Stableford are won on the total", () => {
  it("nine birdies and a bogey is 17, and the board a club sends out says so", async () => {
    base({ status: "completed", standingsOver: "competition" });
    for (const [i, r] of ["r1", "r2"].entries()) stage(r, i + 1, { format: "Modified Stableford", closedAt: CLOSED });
    field(SCRATCH, "ann", "bea");
    // Birdie 2, bogey -1. Ann 9 x 2 = 18 then -1. Bea 3 x -1 = -3 then 2 x 2 = 4.
    card("r1", "ann", c(ONE, -9));
    card("r2", "ann", c(ONE, 1));
    card("r1", "bea", c(ONE, 3));
    card("r2", "bea", c(ONE, -2));
    const table = async (round?: string) => (await liveBoard("e", round))!.modStableford!.map((r) => [r.name, r.points]);
    expect(await table()).toEqual([["zz ann", 17], ["zz bea", 1]]);
    expect(await table("r2"), "Round 2 picked is Round 2").toEqual([["zz bea", 4], ["zz ann", -1]]);
    expect((await report()).first?.names).toEqual(["zz ann"]);
  });
});

describe("F6: a share carried, level to the last decimal", () => {
  it("80% of 6 and 80% of 1: both have 6.8, and the match between them decides", async () => {
    base({ format: "match", winPts: 2, tiePts: 1, lossPts: 0, holeRatioPts: 0, bonusPts: 0, playPts: 0, maxPerMatch: 0 });
    fake.add("Group", { id: "g", eventId: "e", name: "Flight I", position: 1 });
    ["ann", "bea", "cat", "dan"].forEach((p, i) => player(p, 0, i + 1, { groupId: "g" }));
    stage("r1", 1, { type: "Round Robin", format: "Match Play", closedAt: CLOSED });
    stage("r2", 2, { type: "Round Robin", format: "Match Play", carryForwardAsked: true, carryForwardEnabled: true, carryForwardPct: 80 });
    const m = (s: string, a: string, b: string, w: "A" | "B" | "H") =>
      fake.add("Match", { id: `${s}${a}${b}`, eventId: "e", stageId: s, groupId: "g", playerAId: a, playerBId: b, holes: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i === 0 ? w : "H"))), round: 1, scoreStatus: "confirmed" });
    // Round one: Ann wins three, 6. Bea halves one, 1. Round two: Ann 4.8 + 2. Bea 0.8 + 6, having beaten her.
    m("r1", "ann", "bea", "A"); m("r1", "ann", "cat", "A"); m("r1", "ann", "dan", "A"); m("r1", "bea", "cat", "H"); m("r1", "bea", "dan", "B"); m("r1", "cat", "dan", "H");
    m("r2", "bea", "ann", "A"); m("r2", "bea", "cat", "A"); m("r2", "bea", "dan", "A"); m("r2", "ann", "cat", "A"); m("r2", "ann", "dan", "B"); m("r2", "cat", "dan", "H");
    const s = await load();
    expect(s.overall.slice(0, 2).map((r) => [r.player.id, r.rank, r.stats.totalPoints])).toEqual([["bea", 1, 6.8], ["ann", 2, 6.8]]);
  });
});

describe("F6: a point carried beside tenths of a point a hole", () => {
  it("0.5 + 2 holes and 7 holes are both 0.7, and level is level", async () => {
    // A club that gives a tenth of a point for each hole won and nothing for the match. In a computer 0.5 + 2 x 0.1 is
    // 0.7 and 7 x 0.1 is 0.7000000000000001, which placed Bea above Ann on the same points.
    base({ format: "match", winPts: 0, tiePts: 0, lossPts: 0, holeRatioPts: 0.1, bonusPts: 0, playPts: 0, maxPerMatch: 0, tiebreakers: "[]" });
    fake.add("Group", { id: "g", eventId: "e", name: "Flight I", position: 1 });
    ["ann", "bea", "cat", "dan"].forEach((p, i) => player(p, 0, i + 1, { groupId: "g" }));
    stage("r1", 1, { type: "Round Robin", format: "Match Play", closedAt: CLOSED });
    stage("r2", 2, { type: "Round Robin", format: "Match Play", carryForwardAsked: true, carryForwardEnabled: true, carryForwardPct: 50 });
    const m = (s: string, a: string, b: string, won: number) =>
      fake.add("Match", { id: `${s}${a}${b}`, eventId: "e", stageId: s, groupId: "g", playerAId: a, playerBId: b, holes: JSON.stringify(Array.from({ length: 18 }, (_, i) => (i < won ? "A" : "H"))), round: 1, scoreStatus: "confirmed" });
    m("r1", "ann", "cat", 5); // five up with the rest halved until it was won: 0.5, half of it 0.25
    m("r2", "bea", "dan", 7);
    m("r2", "ann", "cat", 2);
    const points = async () => Object.fromEntries((await load()).overall.map((r) => [r.player.id, [r.rank, r.stats.totalPoints]]));
    expect((await points()).ann).toEqual([2, 0.45]); // 0.25 + 0.2, against Bea's 0.7
    fake.db.Stage[1].carryForwardPct = 100;
    const { ann, bea } = await points();
    expect([ann, bea]).toEqual([[1, 0.7], [1, 0.7]]);
  });
});

describe("F7: the prize list is by the place, not by the line", () => {
  it("two level on 72 are joint winners, and the next is third", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    card("r1", "ann", c(ONE, 1));
    card("r1", "bea", c(ONE, 1));
    card("r1", "cat", c(ONE, 3));
    expect((await report()).lead[0].lines.map((l) => [l.place, l.names.length])).toEqual([["Joint winners", 2], ["Third", 1]]);
  });

  it("the same in a flight", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    for (const [i, id] of ["f1", "f2"].entries()) fake.add("Group", { id, eventId: "e", name: `Flight ${i + 1}`, position: i + 1 });
    // Flight 1: 70. Flight 2: 72, 72, 74.
    [["ann", "f1", -1], ["bea", "f1", 5], ["cat", "f2", 1], ["dan", "f2", 1], ["eve", "f2", 3]].forEach(([id, groupId, over], i) => {
      player(id as string, SCRATCH, i + 1, { groupId });
      card("r1", id as string, c(ONE, over as number));
    });
    const two = (await report()).lead[2];
    expect(two.lines.map((l) => [l.place, l.names.length])).toEqual([["Joint winners", 2], ["Third", 1]]);
  });
});

describe("F10: a leg has no winner to break a tie for", () => {
  it("level after round one is level in the finished report, as it was on the board that night", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { closedAt: CLOSED });
    field(SCRATCH, "ann", "bea");
    card("r1", "ann", c(ONE, 1, -1)); // 71, better back nine
    card("r1", "bea", c(ONE, -1, 1)); // 71
    card("r2", "ann", c(ONE, 1));
    card("r2", "bea", c(ONE, 3));
    expect(await through("r1")).toEqual(["ann 1 71", "bea 1 71"]);
    expect(JSON.stringify(await report())).not.toContain("countback");
    expect((await resultLinesFor(await load()))[0].result).toBe("Tied: zz ann and zz bea · 71 net");
  });

  it("a last round nobody played, in a finished event, is not played and not waiting to be settled", async () => {
    base({ status: "completed" });
    for (const [i, r] of ["r1", "r2", "r3"].entries()) stage(r, i + 1, { closedAt: CLOSED });
    field(SCRATCH, "ann", "bea");
    card("r1", "ann", c(ONE, 1));
    card("r2", "ann", c(ONE, 3));
    card("r1", "bea", c(ONE, 3));
    card("r2", "bea", c(ONE, 1));
    // 72 + 74 against 74 + 72: level on 146, and the last round PLAYED is Bea's.
    expect(await board(undefined, "net")).toEqual(["bea 1 146", "ann 2 146"]);
    expect((await resultLinesFor(await load()))[2].result).toBe("Not played");
  });
});

describe("CONTROL: what H5 found right, unchanged", () => {
  it("27 holes: the last round is nine, and a tie is decided on those nine", async () => {
    base({ status: "completed" });
    const g = { scoringBasis: "gross", closedAt: CLOSED };
    stage("r1", 1, g);
    stage("r2", 2, { ...g, holes: 9, nine: "front" });
    field(0, "ann", "bea");
    card("r1", "ann", c(ONE, 4, 3)); // 78
    card("r2", "ann", c(ONE, 2).slice(0, 9)); // 38
    card("r1", "bea", c(ONE, 2, 2)); // 75
    card("r2", "bea", c(ONE, 5).slice(0, 9)); // 41
    expect(await board(undefined, "gross")).toEqual(["ann 1 116", "bea 2 116"]);
  });

  it("63 holes: four rounds, the second of nine, on two courses", async () => {
    base({ status: "completed" });
    const g = { scoringBasis: "gross", closedAt: CLOSED };
    stage("r1", 1, g);
    stage("r2", 2, { ...g, holes: 9, nine: "front" });
    stage("r3", 3, { ...g, courseId: "c2", teeId: "t2" });
    stage("r4", 4, g);
    field(0, "ann", "bea", "cat");
    const four = (id: string, a: [number, number], nine: number, b: [number, number], d: [number, number]) => {
      card("r1", id, c(ONE, ...a));
      card("r2", id, c(ONE, nine).slice(0, 9));
      card("r3", id, c(TWO, ...b));
      card("r4", id, c(ONE, ...d));
    };
    four("ann", [2, 2], 3, [2, 2], [0, 3]); // 75 + 39 + 76 + 74 = 264, +14
    four("bea", [2, 1], 4, [2, 1], [4, 0]); // 74 + 40 + 75 + 75 = 264: Ann's 74 last
    four("cat", [2, 0], 2, [2, 0], [5, 4]); // 73 + 38 + 74 + 80 = 265
    const s = await load();
    expect(s.strokeStandings.map((r) => [r.player.id, r.rank, r.gross, r.toParShown, r.thru])).toEqual([["ann", 1, 264, 14, 63], ["bea", 2, 264, 14, 63], ["cat", 3, 265, 15, 63]]);
    expect(await champion()).toEqual(everywhere("zz ann"));
    expect((await report()).totalNote).toBe("");
  });

  /**
   * FOUR FULL ROUNDS, 72 HOLES, which H5 did not reach. Par 71 + 72 + 71 + 72 = 286.
   *   Cat  72 72 72 72 = 288, +2, first
   *   Bea  70 75 73 71 = 289, and a 71 to finish
   *   Ann  73 74 70 72 = 289, and a 72: second place is Bea's on the last round
   *   Dan  69 72 70 and no card on Sunday: 211, and no place (Rule 3.3a)
   * On Saturday night Dan led on 211, then Cat 216, Ann 217, Bea 218.
   */
  for (const basis of ["gross", "net"] as const)
    it(`72 holes, ${basis}: four medals on two courses`, async () => {
      base({ status: "completed" });
      const days: [string, readonly number[], string, string][] = [["r1", ONE, "c1", "t1"], ["r2", TWO, "c2", "t2"], ["r3", ONE, "c1", "t1"], ["r4", TWO, "c2", "t2"]];
      days.forEach(([id, , courseId, teeId], i) => stage(id, i + 1, { scoringBasis: basis, closedAt: CLOSED, courseId, teeId }));
      // SCRATCH plays off 0 on course one; on course two 0.64 x 132/113 + 0.8 = 1.55, x .95 = 1.47: one stroke.
      const give = basis === "net" ? 1 : 0;
      field(SCRATCH, "ann", "bea", "cat", "dan");
      const scores: Record<string, (number | null)[]> = { ann: [73, 74, 70, 72], bea: [70, 75, 73, 71], cat: [72, 72, 72, 72], dan: [69, 72, 70, null] };
      for (const [id, four] of Object.entries(scores))
        four.forEach((want, i) => {
          if (want === null) return;
          const [round, pars, courseId] = days[i];
          card(round, id, c(pars, want + (courseId === "c2" ? give : 0) - (courseId === "c2" ? 72 : 71)));
        });
      expect(await board(undefined, basis)).toEqual(["cat 1 288", "bea 2 289", "ann 3 289", expect.stringMatching(/^dan - /)]);
      expect(await through("r3")).toEqual(["dan 1 211", "cat 2 216", "ann 3 217", "bea 4 218"]);
      expect(await champion()).toEqual(everywhere("zz cat"));
      expect((await report()).first?.figure).toBe(`${basis} 288`);
    });

  it("72 holes of Stableford: 144 is four pars a hole over, and it is a sum of four", async () => {
    base({ status: "completed" });
    for (let i = 1; i <= 4; i++) stage(`r${i}`, i, { format: "Stableford", closedAt: CLOSED });
    field(SCRATCH, "ann", "bea");
    [0, 1, -1, 0].forEach((over, i) => card(`r${i + 1}`, "ann", c(ONE, over))); // 36 35 37 36 = 144
    [2, -1, 1, -1].forEach((over, i) => card(`r${i + 1}`, "bea", c(ONE, over))); // 34 37 35 37 = 143
    expect(await board(undefined, "points")).toEqual(["ann 1 144", "bea 2 143"]);
    expect(await champion()).toEqual(everywhere("zz ann"));
  });
});

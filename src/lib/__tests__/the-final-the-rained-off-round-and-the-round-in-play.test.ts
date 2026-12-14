import { beforeEach, describe, expect, it, vi } from "vitest";
import { halved, won } from "./cut-fixture";
import { CLOSED, ONE, SCRATCH, TWENTY1, c, roundsFixture, type Card } from "./rounds-fixture";

/**
 * A CUT INTO A FINAL SCORED ANOTHER WAY, A ROUND RAINED OFF, AND THE ROUND BEING PLAYED (rulings A1 and A2 of 13 Dec 2026, and
 * the review of the totals the same day). The real services over a database in memory.
 *
 * BY HAND, course one, par 71, everybody off nought: a card so many over, one a hole, is 71 plus them on strokes and 36 less
 * them on Stableford points.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
const { clear, base, stage, player, field, card, side } = roundsFixture(fake);

const { computeHighlights, cutLineNote, loadEventState, overallView, standingRows, titleMatch, withBoardRound } = await import("@/lib/services/tournament");
const { finishingPositions } = await import("@/lib/services/finish-order");
const { liveBoard } = await import("@/lib/services/live-board");
const { eventReport } = await import("@/lib/services/event-report");
const { prizeFieldFor } = await import("@/lib/services/prize-field");
const { championSuggestions } = await import("@/lib/services/honours");
const { finishOrderFor } = await import("@/lib/services/series");
const { meFor } = await import("@/lib/services/me");
const { resultLinesFor } = await import("@/lib/services/tournament-result");
const { resultsCard, rowsForBoardKind } = await import("@/lib/domain/results-card");
const { unrankedNote } = await import("@/components/LeaderboardTable");
const { exportRank, exportStatus } = await import("@/lib/domain/csv-export");

const load = async () => (await loadEventState("e"))!;
const report = async () => (await eventReport("e", { kind: "staff" } as never))!;
const view = async (round?: string) => (await liveBoard("e", round))!;
type Fig = "points" | "net";
/** "bea 1 74", "cat 3 Missed the cut (68 points)": the place, and what the row prints for it. */
const board = async (round: string | undefined, fig: Fig) =>
  (await view(round)).rows.map((r) => `${r.name.slice(3)} ${r.ranked ? r.rank : "-"} ${unrankedNote(r) || r[fig]}`);
const phone = async (id: string) => {
  const s = (await meFor(await load(), `${id}@example.invalid`)).standing!;
  return { place: s.position, figure: s.scoreText, label: s.scoreLabel, note: s.note };
};
const said = async (round?: string) => computeHighlights(withBoardRound(await load(), round)).map((h) => h.text);
/** Who each of the places that name a champion names. */
const champion = async () => {
  const state = await load();
  const [h] = await championSuggestions("o");
  return {
    board: (await view()).rows.find((r) => r.ranked && r.rank === 1)?.name,
    report: (await report()).first?.names.join(),
    honours: h?.suggestion.ok ? h.suggestion.name : "nobody",
    places: state.confirmed.find((p) => p.id === finishingPositions(state)[0]?.playerId)?.name,
    prizes: prizeFieldFor(state, { step: "completed" } as never).players.find((p) => p.place === 1)?.name,
    season: (await finishOrderFor("e"))?.finishers[0]?.name,
  };
};
const everywhere = (name: string | undefined) => ({ board: name, report: name, honours: name ?? "nobody", places: name, prizes: name, season: name });
/** What a club sends to a chat, top line first. */
const shared = async () => {
  const b = await view();
  const kind = rowsForBoardKind(b as never, false);
  return resultsCard({ ...b, ...(kind.rows ? { rows: kind.rows } : {}) } as never, "public", "zz club") as { rows: { place: string; name: string; score: string }[]; subtitle: string };
};
const toNine = (k: Card): Card => k.map((v, i) => (i < 9 ? v : null));
const S = { format: "Stableford" };
beforeEach(clear);

describe("a round rained off neither decides the event nor takes its champion away", () => {
  const points = () => {
    card("r2", "ann", c(ONE, 2)); // 34
    card("r2", "bea", c(ONE, -4)); // 40
    card("r2", "cat", c(ONE, 6)); // 30
  };

  it("the medal day washed out, the Stableford played: its winner has won", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { ...S, closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    points();
    expect(await champion()).toEqual(everywhere("zz bea"));
    const r = await report();
    expect([r.first, r.totalNote]).toEqual([{ names: ["zz bea"], figure: "40 points" }, ""]);
    expect(await board(undefined, "points")).toEqual(["bea 1 40", "ann 2 34", "cat 3 30"]);
  });

  it("two medal days washed out and one Stableford played", async () => {
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { ...S, closedAt: CLOSED });
    stage("r3", 3);
    field(SCRATCH, "ann", "bea", "cat");
    points();
    expect(await champion()).toEqual(everywhere("zz bea"));
  });

  it("a medal day washed out, then a Stableford and a medal played: the washed-out day does not make strokes the most", async () => {
    // One round of each was played, so the counts are level and the earlier, the Stableford, decides. Counted, the washed-out
    // medal would make it two medals to one and hand the event to Ann's 71 in round 3.
    base({ status: "completed" });
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { ...S, closedAt: CLOSED });
    stage("r3", 3, { closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    points();
    card("r3", "ann", c(ONE, 0)); // 71
    card("r3", "bea", c(ONE, 5)); // 76
    card("r3", "cat", c(ONE, 8)); // 79
    const { lead, rainedOff } = (await load()).overallRounds;
    expect([lead?.id, rainedOff.map((r) => r.id)]).toEqual(["r2", ["r1"]]);
  });

  it("CONTROL: the medal still to be played, it is the earliest of two level counts and nobody has won yet", async () => {
    base();
    stage("r1", 1);
    stage("r2", 2, { ...S, closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    points();
    expect((await load()).overallRounds.lead?.id).toBe("r1");
    expect((await report()).first).toBeNull();
  });
});

describe("A1: a cut into a final scored another way: the final decides", () => {
  const WORDS = "Rounds 1 and 2 (Stableford) decide who makes the cut. Round 3 (Medal, net) decides the event.";
  /** Two Stableford rounds, Ann 72, Bea 70, Cat 68; a cut to two; a medal. */
  const event = (final: Partial<Record<"ann" | "bea", Card>> | null, done = false) => {
    base(done ? { status: "completed" } : {});
    stage("r1", 1, { ...S, closedAt: CLOSED });
    stage("r2", 2, { ...S, closedAt: CLOSED });
    stage("r3", 3, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutTies: "ties", cutMadeAt: CLOSED, closedAt: done ? CLOSED : null });
    field(SCRATCH, "ann", "bea", "cat");
    for (const r of ["r1", "r2"]) {
      card(r, "ann", c(ONE, 0)); // 36
      card(r, "bea", c(ONE, 1)); // 35
      card(r, "cat", c(ONE, 2)); // 34
    }
    if (final) for (const p of ["ann", "bea"] as const) card("r3", p, final[p] ?? new Array(18).fill(null));
  };
  const FINAL = { bea: c(ONE, 3), ann: c(ONE, 5) }; // 74 and 76

  it("A1-a: Bea's 74 is the event, Ann is second on 76, and Cat third, marked, on every reader", async () => {
    event(FINAL, true);
    const CAT = "Missed the cut (68 points)";
    expect(await board(undefined, "net")).toEqual(["bea 1 74", "ann 2 76", `cat 3 ${CAT}`]);
    expect((await view()).totalNote).toBe(WORDS);
    expect(await champion()).toEqual(everywhere("zz bea"));
    expect(await phone("cat")).toMatchObject({ place: "3", figure: "–", label: CAT });
    const r = await report();
    expect(r.first).toEqual({ names: ["zz bea"], figure: "net 74" });
    expect(r.rows.map((x) => [x.place, x.name, x.note])).toEqual([["1", "zz bea", ""], ["2", "zz ann", ""], ["3", "zz cat", CAT]]);
    expect(r.rows[2].cells.join("")).toBe("");
    expect(r.lead[0].lines.map((l) => [l.place, l.names.join(), l.figure])).toEqual([["Winner", "zz bea", expect.stringContaining("74")], ["Second", "zz ann", expect.stringContaining("76")], ["Third", "zz cat", CAT]]);
    const state = await load();
    expect(finishingPositions(state).map((p) => `${p.name} ${p.rank}`)).toEqual(["zz bea 1", "zz ann 2", "zz cat 3"]);
    expect(prizeFieldFor(state, { step: "completed" } as never).players.map((p) => `${p.name} ${p.place}`)).toEqual(["zz bea 1", "zz ann 2", "zz cat 3"]);
    const cat = standingRows(overallView(state)).find((x) => x.name === "zz cat")!;
    expect([exportRank(cat), exportStatus(cat)]).toEqual(["3", CAT]);
    expect((await shared()).rows.map((x) => `${x.place} ${x.name} ${x.score}`)).toEqual(["1 zz bea +3", "2 zz ann +5", "3 zz cat Missed the cut"]);
  });

  it("two cuts (B3): the finalists, then who missed the second cut, then who missed the first, on every reader", async () => {
    base({ status: "completed" });
    const cut = { cutEnabled: true, cutScope: "overall", cutMode: "count", cutTies: "ties", cutMadeAt: CLOSED, closedAt: CLOSED };
    stage("r1", 1, { ...S, closedAt: CLOSED });
    stage("r2", 2, { ...cut, cutCount: 3 });
    stage("r3", 3, { ...cut, cutCount: 2 });
    field(SCRATCH, "ann", "bea", "cat", "dan");
    for (const [i, p] of ["ann", "bea", "cat", "dan"].entries()) card("r1", p, c(ONE, i)); // 36, 35, 34, 33
    card("r2", "ann", c(ONE, 3)); // 74
    card("r2", "bea", c(ONE, 1)); // 72
    card("r2", "cat", c(ONE, 5)); // 76
    card("r3", "ann", c(ONE, 3)); // 74, so 148
    card("r3", "bea", c(ONE, 3)); // 74, so 146
    expect(await board(undefined, "net")).toEqual(["bea 1 146", "ann 2 148", "cat 3 Missed the cut (net 76)", "dan 4 Missed the cut (33 points)"]);
    const places = ["zz bea 1", "zz ann 2", "zz cat 3", "zz dan 4"];
    expect(finishingPositions(await load()).map((p) => `${p.name} ${p.rank}`)).toEqual(places);
    expect(prizeFieldFor(await load(), { step: "completed" } as never).players.map((p) => `${p.name} ${p.place}`)).toEqual(places);
    expect((await report()).rows.map((x) => `${x.name} ${x.place}`)).toEqual(places);
    expect([(await phone("cat")).place, (await phone("dan")).place]).toEqual(["3", "4"]);
    // While the second cut is still to be made there is one, and Cat is in the field.
    fake.db.Event[0].status = "live";
    Object.assign(fake.db.Stage[1], { closedAt: null });
    Object.assign(fake.db.Stage[2], { closedAt: null, cutMadeAt: null });
    fake.db.Scorecard = fake.db.Scorecard.filter((k) => k.stageId !== "r3");
    expect(await board(undefined, "net")).toEqual(["bea 1 72", "ann 2 74", "cat 3 76", "dan 4 Missed the cut (33 points)"]);
  });

  it("second place missed the cut: the sentence names them and gives no score (T4)", async () => {
    base({ status: "completed" });
    stage("r1", 1, { ...S, closedAt: CLOSED });
    stage("r2", 2, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutTies: "ties", cutMadeAt: CLOSED, closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat", "dan");
    for (const [p, over] of [["ann", 0], ["bea", 1], ["cat", 2], ["dan", 2]] as const) card("r1", p, c(ONE, over));
    card("r2", "ann", c(ONE, 3)); // 74
    card("r2", "bea", new Array(18).fill(null)); // no return: no place
    const r = await report();
    expect(r.story[0]).toBe("zz ann won on net 74. zz cat and zz dan shared second.");
    expect(r.rows.map((x) => [x.name, x.place, x.note])).toEqual([["zz ann", "1", ""], ["zz cat", "T2", "Missed the cut (34 points)"], ["zz dan", "T2", "Missed the cut (34 points)"], ["zz bea", "", expect.any(String)]]);
  });

  it("the final stopped by weather with nobody round: nobody has won, and nobody who missed the cut is first", async () => {
    event({ bea: toNine(FINAL.bea), ann: toNine(FINAL.ann) }, true);
    expect(await champion()).toEqual(everywhere(undefined));
    expect(finishingPositions(await load())).toEqual([]);
    // CONTROL: one of them round, she has won.
    fake.db.Scorecard = fake.db.Scorecard.filter((k) => k.stageId !== "r3");
    card("r3", "bea", FINAL.bea);
    card("r3", "ann", toNine(FINAL.ann));
    expect(await champion()).toEqual(everywhere("zz bea"));
  });

  it("the final being played: everybody in it is ahead of those who are not, card or no card", async () => {
    event({ bea: FINAL.bea });
    expect(await board(undefined, "net")).toEqual(["bea 1 74", "ann - 0", "cat 3 Missed the cut (68 points)"]);
    expect((await said())[0]).toBe("zz bea leads at +3 (net 74).");
  });

  it("before the final is begun: the two rounds' own total, the line in their points, and nobody leading the event", async () => {
    event({});
    expect(await board(undefined, "points")).toEqual(["ann 1 72", "bea 2 70", "cat 3 68"]);
    expect((await view()).totalNote).toBe(WORDS);
    expect((await said()).join(" ")).not.toMatch(/leads|won/);
    expect((await report()).first).toBeNull();
    // And while the second round is being played, the board is the race for the cut, not that round alone.
    event(null);
    fake.db.Stage[1].closedAt = null;
    fake.db.Stage[2].cutMadeAt = null;
    expect(await board(undefined, "points")).toEqual(["ann 1 72", "bea 2 70", "cat 3 68"]);
    expect(await said()).toEqual(["zz bea holds the final qualifying spot at 70 pts.", "zz cat is 2 points outside qualification."]);
  });

  it("CONTROL: the final scored the same way: the totals carry through the cut, and who missed it has no place", async () => {
    event(FINAL, true);
    Object.assign(fake.db.Stage[2], S); // Ann 72 + 31 = 103, Bea 70 + 33 = 103, and Bea had the better last round
    expect(await board(undefined, "points")).toEqual(["bea 1 103", "ann 2 103", "cat - Missed the cut after Round 2"]);
    expect((await view()).totalNote).toBe("");
  });

  it("CONTROL: no cut: most rounds decide, level or not (1-c)", async () => {
    event(FINAL, true);
    fake.db.Stage[2].cutEnabled = false;
    expect((await champion()).honours).toBe("zz ann");
  });

  it("A1-b: the weeks that make the season are still to come: the table is what has been played, and nobody leads it", async () => {
    base({ standingsOver: "season" });
    stage("w1", 1, { ...S, closedAt: CLOSED });
    stage("w2", 2, { ...S, closedAt: CLOSED });
    for (const n of [3, 4, 5]) stage(`w${n}`, n);
    field(SCRATCH, "ann", "bea");
    for (const w of ["w1", "w2"]) {
      card(w, "bea", c(ONE, -4)); // 40
      card(w, "ann", c(ONE, 1)); // 35
    }
    const told = "Weeks 3 to 5 (Medal, net) will make the season total. Weeks 1 and 2 (Stableford) have their own result.";
    expect(await board(undefined, "points")).toEqual(["bea 1 80", "ann 2 70"]);
    expect((await view()).totalNote).toBe(told);
    expect(await said()).toEqual([]);
    const r = await report();
    expect([r.first, r.lead, r.totalNote]).toEqual([null, [], told]);
    expect(r.story.join(" ")).not.toMatch(/lead|led|won/);
    const state = await load();
    expect(finishingPositions(state)).toEqual([]);
    expect(prizeFieldFor(state, { step: "completed" } as never).players.map((p) => p.place)).toEqual([null, null]);
    expect((await phone("bea")).figure).toBe("80");
  });
});

describe("A2: the board opens on the round being played", () => {
  const SEASON = ["bea 1 120", "ann 2 102", "cat 3 90"];
  /** Three Stableford weeks, Bea 120, Ann 102, Cat 90, and a medal with Cat one under through nine. */
  const medalNight = () => {
    base({ standingsOver: "season" });
    for (const n of [1, 2, 3]) stage(`w${n}`, n, { ...S, closedAt: CLOSED });
    stage("w4", 4);
    field(SCRATCH, "ann", "bea", "cat");
    for (const w of ["w1", "w2", "w3"]) {
      card(w, "ann", c(ONE, 2));
      card(w, "bea", c(ONE, -4));
      card(w, "cat", c(ONE, 6));
    }
    card("w4", "cat", toNine(c(ONE, -1))); // 35, par 36
  };

  it("A2-a: the medal in play: its live table under its heading, and the season one press away", async () => {
    medalNight();
    const b = await view();
    expect(b.ownResult).toBe("Round 4, Medal (net). Own result, not in the total.");
    expect([b.rows[0].name, b.rows[0].rank, b.rows[0].net, b.rows[0].thru, b.shownStageId]).toEqual(["zz cat", 1, 35, 9, "w4"]);
    const total = await view("overall");
    expect([await board("overall", "points"), total.ownResult, total.roundLabel]).toEqual([SEASON, "", "Overall"]);
    // The phone's Board tab is this view, so the place on it is the place in the table it shows.
    const tab = withBoardRound(await load(), undefined);
    expect(standingRows(tab).filter((r) => r.ranked).map((r) => r.name)).toEqual(["zz cat"]);
  });

  it("A2-a: the phone's Today keeps the season's place, and counts the cards of the weeks that make it", async () => {
    medalNight();
    const during = await phone("bea");
    expect([during.place, during.figure]).toEqual(["1", "120"]);
    expect(during.note).not.toMatch(/1 of 3|will change/);
    fake.db.Scorecard = fake.db.Scorecard.filter((x) => x.stageId !== "w4");
    expect(await phone("bea"), "what the medal night changed").toEqual(during);
  });

  it("A2-b: the medal closed: the season again, with the medal in the picker", async () => {
    medalNight();
    fake.db.Stage[3].closedAt = CLOSED;
    const b = await view();
    expect([await board(undefined, "points"), b.ownResult, b.shownStageId]).toEqual([SEASON, "", "overall"]);
    expect(b.rounds.map((r) => r.stageId)).toEqual(["overall", "w1", "w2", "w3", "w4"]);
    // Picked, it says what it is.
    expect((await view("w4")).ownResult).toBe("Round 4, Medal (net). Own result, not in the total.");
  });

  it("CONTROL: a week that counts, being played, is the season as it moves", async () => {
    medalNight();
    Object.assign(fake.db.Stage[3], S);
    const b = await view();
    expect([b.ownResult, b.rows[0].name, b.rows[0].points]).toEqual(["", "zz bea", 120]);
  });

  it("a medal and then a scramble: the scramble while it is played, the medal's champion when it is over, card and report alike", async () => {
    base();
    stage("r1", 1, { closedAt: CLOSED });
    stage("r2", 2, { format: "Scramble", scoringBasis: "gross" });
    field(SCRATCH, "x1", "x2", "y1", "y2");
    ["x1", "x2", "y1", "y2"].forEach((p, i) => card("r1", p, c(ONE, 6 - i))); // 77 down to 74, y2
    side("r2", "X", ["x1", "x2"], c(ONE, -9), true); // 62
    side("r2", "Y", ["y1", "y2"], c(ONE, -2), true);
    const playing = await view();
    expect([playing.ownResult, playing.teamRows[0].name]).toEqual(["Round 2, Scramble. Own result, not in the total.", "Pair X"]);
    Object.assign(fake.db.Event[0], { status: "completed", completedAt: new Date("2026-12-20T20:00:00Z") });
    fake.db.Stage[1].closedAt = CLOSED;
    const sent = await shared();
    expect([sent.rows[0].name, sent.rows[0].score]).toEqual(["zz y2", "+3"]);
    expect((await report()).first?.names).toEqual(["zz y2"]);
  });
});

describe("the cut watch is worded from the table the cut is taken on", () => {
  /** Stableford, then a medal with a cut to two on it, then a Stableford. On the medal: Cat 70, Dan 71, Ann 74, Bea 75. */
  const event = () => {
    base();
    stage("r1", 1, { ...S, closedAt: CLOSED });
    stage("r2", 2);
    stage("r3", 3, { ...S, cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 2, cutTies: "ties" });
    field(SCRATCH, "ann", "bea", "cat", "dan");
    const over = { ann: [0, 3], bea: [1, 4], cat: [6, -1], dan: [7, 0] };
    for (const [p, [one, two]] of Object.entries(over)) {
      card("r1", p, c(ONE, one));
      card("r2", p, c(ONE, two));
    }
  };

  it("the medal's line, in the medal's strokes, on the medal's board", async () => {
    event();
    expect(await said()).toEqual(expect.arrayContaining(["zz dan holds the final qualifying spot at net 71.", "zz ann is 3 shots outside qualification."]));
    expect((await view()).rows.filter((r) => r.advancing).map((r) => r.name)).toEqual(["zz cat", "zz dan"]);
  });

  it("over the first round's points: the round is named, and no row is lit by a line that is not on the table", async () => {
    event();
    expect(await said("r1")).toEqual([
      "zz ann leads on 36 Stableford pts from 18 holes.",
      "Cut after Round 2 (Medal, net): zz dan holds the final qualifying spot at net 71.",
      "Cut after Round 2 (Medal, net): zz ann is 3 shots outside qualification.",
    ]);
    const one = await view("r1");
    expect(one.rows.filter((r) => r.advancing || r.tiedAtCut)).toEqual([]);
    expect(one.cutNote).toBe("Cut after Round 2 (Medal, net): zz ann is 3 shots outside qualification.");
    expect(cutLineNote(withBoardRound(await load(), "r1"))).toBe(one.cutNote);
  });

  it("once the cut is made, who it sent through is lit on the medal and on no other round's board, and nothing is at stake at the line", async () => {
    event();
    Object.assign(fake.db.Stage.find((s) => s.id === "r2")!, { closedAt: CLOSED });
    Object.assign(fake.db.Stage.find((s) => s.id === "r3")!, { cutMadeAt: CLOSED });
    // The cards the cut gave out, nothing on them yet. Dan has since gone home: nobody is lit in his place.
    for (const p of ["cat", "dan"]) card("r3", p, new Array(18).fill(null));
    fake.db.Player.find((p) => p.id === "dan")!.status = "withdrawn";
    const litOn = async (round: string) => (await view(round)).rows.filter((r) => r.advancing || r.tiedAtCut).map((r) => r.name);
    expect(await litOn("r2")).toEqual(["zz cat"]);
    expect(await litOn("r1")).toEqual([]);
    for (const round of ["r1", "r2"]) expect((await said(round)).filter((t) => /qualif|Cut after/.test(t)), round).toEqual([]);
  });
});

/**
 * A FINALIST WHO IS OUT IS PLACED BY WHAT HE PLAYS OFF, where the club parts level players on the lower handicap and nothing else.
 *
 * A Course Handicap is the Index x Slope / 113 + (Course Rating - par), to the nearest whole number (Rules of Handicapping,
 * Rule 6.1a). Course one is rated 70.2 with a slope of 125, par 71, so 0.8 comes off:
 *   bea  Index 19.9   2487.5 / 113 = 22.01, less 0.8 = 21.21, plays off 21
 *   cat  Index 20.9   2612.5 / 113 = 23.12, less 0.8 = 22.32, plays off 22
 *   cat  Index 18.0   2250.0 / 113 = 19.91, less 0.8 = 19.11, plays off 19
 * The round robin, two points a win and one a half: ann 6, bea 3, cat 3, dan 0. bea and cat halved their own match, so the lower
 * handicap has second. cat's Index of 20.9 is under bea's 21, and no table is ordered on that.
 * Then ann and cat, chosen by the committee, halve a match, and cat is disqualified.
 */
describe("a finalist disqualified since is put back on his Course Handicap", () => {
  const event = (catIndex: number) => {
    base({ status: "completed", format: "match", matchTiebreakers: '["lower-handicap"]' });
    fake.add("Group", { id: "A", eventId: "e", name: "A", position: 0 });
    stage("r1", 1, { type: "Round Robin", format: "Match Play", closedAt: CLOSED });
    stage("r2", 2, { type: "Single Match Stage", format: "Match Play", singleMatchRule: JSON.stringify({ kind: "named", a: "ann", b: "cat" }), closedAt: CLOSED });
    for (const [i, [id, index]] of ([["ann", 10], ["bea", 19.9], ["cat", catIndex], ["dan", 12]] as const).entries()) player(id, index, i + 1, { groupId: "A" });
    const met = (stageId: string, round: number, playerAId: string, playerBId: string, holes: string) =>
      fake.add("Match", { eventId: "e", stageId, groupId: "A", round, playerAId, playerBId, holes, scoreStatus: "approved" });
    met("r1", 1, "ann", "bea", won("A"));
    met("r1", 1, "cat", "dan", won("A"));
    met("r1", 2, "ann", "cat", won("A"));
    met("r1", 2, "bea", "dan", won("A"));
    met("r1", 3, "ann", "dan", won("A"));
    met("r1", 3, "bea", "cat", halved);
    met("r2", 1, "ann", "cat", halved);
    Object.assign(fake.db.Player.find((p) => p.id === "cat")!, { status: "disqualified" });
  };
  /** Whether that match was the final, and who each reader of the result has first. */
  const says = async () => {
    const { report: first, honours, places, prizes, season } = await champion();
    return [titleMatch(await load())?.is ?? "no final", first, honours, places, prizes, season];
  };

  it("off 22 he was third, behind bea's 21: it was no final, and ann is first", async () => {
    event(TWENTY1);
    expect(await says()).toEqual(["no final", "zz ann", "zz ann", "zz ann", "zz ann", "zz ann"]);
  });

  it("and his match keeps the strokes he played it off, though he returned no card: out of the field, as he was in it", async () => {
    event(TWENTY1);
    const his = fake.db.Match.find((m) => m.stageId === "r1" && m.playerAId === "cat")!.id as string;
    const cat = fake.db.Player.find((p) => p.id === "cat")!;
    for (const status of ["confirmed", "disqualified", "withdrawn"]) {
      Object.assign(cat, { status });
      // 20.9 x 125/113 - 0.8 = 22.32, x .95 = 21.20.
      expect((await load()).matchHandicapFor("cat", his), status).toBe(21);
    }
  });

  it("CONTROL: off 19 he was second, ahead of bea's 21: it was the final, the two halved it, and nobody is first", async () => {
    event(18);
    expect(await says()).toEqual(["vacant", undefined, "nobody", undefined, undefined, undefined]);
  });
});

describe("one Modified Stableford round of two is a leg, and level is level", () => {
  it("the table of Round 1 and the report's line of it share the place", async () => {
    base({ status: "completed", standingsOver: "competition" });
    for (const [i, r] of ["r1", "r2"].entries()) stage(r, i + 1, { format: "Modified Stableford", closedAt: CLOSED });
    field(SCRATCH, "ann", "bea", "cat");
    // Birdie 2. Both one birdie in Round 1: Ann's going out and Bea's coming in, so the countback would part them.
    card("r1", "ann", c(ONE, -1, 0));
    card("r1", "bea", c(ONE, 0, -1));
    card("r1", "cat", c(ONE, 0));
    card("r2", "ann", c(ONE, -2));
    card("r2", "bea", c(ONE, 0));
    card("r2", "cat", c(ONE, 0));
    const table = async (round?: string) => (await view(round)).modStableford!.map((r) => `${r.name.slice(3)} ${r.place} ${r.points}`).sort();
    expect(await table("r1")).toEqual(["ann 1 2", "bea 1 2", "cat 3 0"]);
    expect((await resultLinesFor(await load()))[0].result).toBe("Tied: zz ann and zz bea · 2 pts");
    expect(await table()).toEqual(["ann 1 6", "bea 2 2", "cat 3 0"]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cutFixture, PARS, round, SECRETARY, through } from "./cut-fixture";

/**
 * THE CUT, AND WHO PLAYS NEXT (hunt H7, 13 Dec 2026): a cut on cards, made by marking the round finished, then everything
 * a committee does to it afterwards. The real actions over a database in memory; every expected field is worked by hand
 * from the totals typed here, never by the code under test.
 *
 * GOLD  g1 68, g2 70, g3 71, g4 72, g5 72, g6 75, g7 76, g8 80.   SILVER  s1 69, s2 71, s3 73, s4 74, s5 77, s6 81.
 * Top 4 of each flight and ties: g1 to g5 (g4 and g5 level on 72) and s1 to s4.
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
const who = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/lib/services/course-not-chosen", async (orig) => ({ ...(await orig<object>()), courseNotChosenRefusal: async () => null }));
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => who.session, setActiveEvent: async () => {} }));
vi.mock("@/lib/services/push", async (real) => ({ ...(await real<object>()), sendPushTo: async () => {} }));

const { generateNextRound, saveScorecard, setRoundClosed, setStageCut, settleCutTie } = await import("@/app/actions/tournament");
const { computeHighlights, loadEventState, standingRows } = await import("@/lib/services/tournament");
const { cutNowOf } = await import("@/lib/services/cut-now");
const { strokeCutJudged } = await import("@/lib/services/stroke-cut");
const { sheetFieldFor } = await import("@/lib/services/sheet-field");
const { liveBoard } = await import("@/lib/services/live-board");
const { meFor } = await import("@/lib/services/me");

const F = cutFixture(fake);
beforeEach(() => {
  F.clear();
  who.session = SECRETARY;
});
const CLOSED = new Date("2026-06-06T18:00:00Z");
const close = (s: string) => setRoundClosed(s, true, true);
const open = (s: string) => setRoundClosed(s, false);
const sheet = async (s: string) => [...(await sheetFieldFor("e", s)).ids].sort();
const error = (r: object) => ("error" in r ? (r.error as string) : "");
const state = async (upTo?: string) => (await loadEventState("e", upTo))!;
const logged = () => (fake.db.AuditLog ?? []).map((a) => a.detail as string);
/** Who the public board of a round shows as going through. */
const lit = async (s: string) => (await liveBoard("e", s))!.rows.filter((r) => r.advancing).map((r) => r.name.replace("zz ", "")).sort();

const GOLD: Record<string, number> = { g1: 68, g2: 70, g3: 71, g4: 72, g5: 72, g6: 75, g7: 76, g8: 80 };
const SILVER: Record<string, number> = { s1: 69, s2: 71, s3: 73, s4: 74, s5: 77, s6: 81 };
const IN = ["g1", "g2", "g3", "g4", "g5", "s1", "s2", "s3", "s4"];
const without = (...x: string[]) => IN.filter((p) => !x.includes(p));
type More = Record<string, unknown>;

/** Fourteen in two flights, top 4 of each and ties into round two. */
function twoFlights(more: More = {}) {
  F.base();
  F.flight("G", "Gold", 0);
  F.flight("S", "Silver", 1);
  F.stage("r1", 0);
  F.stage("r2", 1, { cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutCount: 4, cutTies: "ties", ...more });
  Object.entries(GOLD).forEach(([p, v], i) => { F.player(p, i + 1, { groupId: "G" }); F.card("r1", p, round(v)); });
  Object.entries(SILVER).forEach(([p, v], i) => { F.player(p, i + 9, { groupId: "S" }); F.card("r1", p, round(v)); });
}
/** The eight of Gold, with a cut across the field: top 3 is g1, g2, g3. */
function eight(more: More = {}) {
  F.base();
  F.stage("r1", 0);
  F.stage("r2", 1, { cutEnabled: true, cutScope: "overall", cutMode: "count", cutCount: 3, cutTies: "ties", ...more });
  Object.entries(GOLD).forEach(([p, v], i) => { F.player(p, i + 1); F.card("r1", p, round(v)); });
}

describe("the cut made, and made again after the committee changed something", () => {
  it("nine go through: the cards, the sheet's field and the board say the same", async () => {
    twoFlights();
    expect([...(await state()).advancingIds].sort()).toEqual(IN);
    expect(await close("r1")).toEqual({ ok: true });
    expect([F.holders("r2"), await sheet("r2"), await lit("r1")]).toEqual([IN, IN, IN]);
  });

  it("a qualifier withdraws: nobody is called up, on the sheet, on Home or on round one's board", async () => {
    twoFlights({ cutScope: "overall", cutCount: 5 }); // 68 69 70 71 71
    await close("r1");
    expect(F.holders("r2")).toEqual(["g1", "g2", "g3", "s1", "s2"]);
    F.set("Player", "g1", { status: "withdrawn" });
    expect(await sheet("r2")).toEqual(["g2", "g3", "s1", "s2"]);
    expect(await cutNowOf("e")).toBeNull();
    expect(await lit("r1")).toEqual(["g2", "g3", "s1", "s2"]);
    await open("r1");
    await close("r1");
    expect(await sheet("r2")).toEqual(["g2", "g3", "s1", "s2"]);
  });

  it.each([
    ["g4 corrected from 72 to 77 goes out", () => F.card("r1", "g4", round(77)), without("g4")],
    ["g6 corrected from 75 to 71 comes in, and 72 is then fifth", () => F.card("r1", "g6", round(71)), ["g1", "g2", "g3", "g6", "s1", "s2", "s3", "s4"]],
    ["the count put down to three", () => F.set("Stage", "r2", { cutCount: 3 }), ["g1", "g2", "g3", "s1", "s2", "s3"]],
  ])("%s", async (_, change, field) => {
    twoFlights();
    await close("r1");
    change();
    expect(await cutNowOf("e"), "Home says it no longer matches").not.toBeNull();
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(field);
  });

  it("a card handed in late, 72 in Silver, comes in and 74 goes out", async () => {
    twoFlights();
    F.player("s7", 15, { groupId: "S" });
    await close("r1");
    expect(await sheet("r2")).toEqual(IN);
    F.card("r1", "s7", round(72));
    await close("r1");
    expect(await sheet("r2")).toEqual([...without("s4"), "s7"]);
  });

  it("a play-off settles the last place, and its winner then withdraws: nobody takes his place", async () => {
    twoFlights({ cutTies: "playoff" });
    expect(error(await close("r1"))).toContain("zz g4 and zz g5 are level for the last place.");
    expect(await settleCutTie("r1", ["g4", "g5"], ["g4"])).toEqual({ ok: true });
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(without("g5"));
    F.set("Player", "g4", { status: "withdrawn" });
    await open("r1");
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(without("g4", "g5"));
  });

  it("three play off for the last place and a loser then withdraws: the play-off stands, and taking it back still works", async () => {
    twoFlights({ cutTies: "playoff" });
    F.card("r1", "g6", round(72)); // g4, g5 and g6 level for fourth
    expect(await settleCutTie("r1", ["g4", "g5", "g6"], ["g4"])).toEqual({ ok: true });
    expect(await close("r1")).toEqual({ ok: true });
    F.set("Player", "g6", { status: "withdrawn" });
    expect(await cutNowOf("e"), "Home does not ask about a cut that still fits").toBeNull();
    await open("r1");
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(without("g5"));
    // Recorded again for the two who are left: the new answer is the only one.
    await open("r1");
    expect(await settleCutTie("r1", ["g4", "g5"], ["g5"])).toEqual({ ok: true });
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(without("g4"));
  });

  it("40% of the eleven who started is five places, before and after two withdrawals", async () => {
    F.base();
    F.stage("r1", 0);
    F.stage("r2", 1, { cutEnabled: true, cutMode: "percent", cutPercent: 40, cutScope: "overall", cutTies: "ties" });
    [70, 72, 74, 75, 76, 78, 79, 81].forEach((v, i) => { F.player(`p${i + 1}`, i + 1); F.card("r1", `p${i + 1}`, round(v)); });
    // A card with a hole missing, a withdrawal after nine and a disqualification all teed off: 8 + 3 = 11, and 40% is 4.4.
    F.player("nr", 9); F.card("r1", "nr", round(80).map((v, i) => (i === 16 ? null : v)));
    F.player("wd", 10, { status: "withdrawn" }); F.card("r1", "wd", through(72, 9));
    F.player("dq", 11, { status: "disqualified" }); F.card("r1", "dq", round(69));
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["p1", "p2", "p3", "p4", "p5"]);
    expect(await lit("r1"), "and the board of round one lights those five, not 40% of the five").toEqual(["p1", "p2", "p3", "p4", "p5"]);
    F.set("Player", "p8", { status: "withdrawn" });
    F.set("Player", "p2", { status: "withdrawn" });
    expect(await cutNowOf("e")).toBeNull();
    expect(await lit("r1")).toEqual(["p1", "p3", "p4", "p5"]);
    await open("r1");
    await close("r1");
    expect(await sheet("r2")).toEqual(["p1", "p3", "p4", "p5"]);
  });

  it("two a group to a medal, and a qualifier of group A withdraws: third place is not lit as going through", async () => {
    F.twoGroups({});
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(await lit("r1")).toEqual(["a1", "a2", "b1", "b2"]);
    F.set("Player", "a1", { status: "withdrawn" });
    expect([await lit("r1"), await sheet("r2")]).toEqual([["a2", "b1", "b2"], ["a2", "b1", "b2"]]);
  });

  it("once a play-off is recorded and the cut made, round one's board no longer says the app has not decided", async () => {
    eight({ cutCount: 4, cutTies: "playoff" }); // g4 and g5 level on 72 for the one place
    const said = async () => {
      const s = await state("r1");
      return [computeHighlights(s).some((h) => h.kind === "cut"), standingRows(s).filter((r) => r.tiedAtCut).map((r) => r.name)];
    };
    expect(await said()).toEqual([true, ["zz g4", "zz g5"]]);
    await settleCutTie("r1", ["g4", "g5"], ["g4"]);
    expect(await close("r1")).toEqual({ ok: true });
    expect(await said()).toEqual([false, []]);
    expect(await lit("r1")).toEqual(["g1", "g2", "g3", "g4"]);
    // Round one opened again: the board is a forecast once more, by the scores and the play-off as recorded.
    await open("r1");
    F.card("r1", "g3", round(79));
    expect([...(await state("r1")).advancingIds].sort()).toEqual(["g1", "g2", "g4", "g5"]);
  });

  it("round one corrected after round two is finished: the cut is left as it was played, and Home does not ask for it", async () => {
    eight();
    await close("r1");
    ["g1", "g2", "g3"].forEach((p) => F.card("r2", p, round(72)));
    await close("r2");
    F.card("r1", "g8", round(70)); // would have gone through
    expect([await cutNowOf("e"), await sheet("r2")]).toEqual([null, ["g1", "g2", "g3"]]);
  });

  // x: six birdies and three doubles, 72, 36 points, +3 modified. y: one birdie, 71, 37 points, +2.
  it.each([["Stroke Play", "y"], ["Stableford", "y"], ["Modified Stableford", "x"]])("the winner of each flight at %s", async (format, wins) => {
    const basis = format === "Stroke Play" ? "gross" : "net";
    F.base();
    ["F", "H"].forEach((f, i) => F.flight(f, f, i));
    F.stage("r1", 0, { format, scoringBasis: basis });
    F.stage("r2", 1, { format, scoringBasis: basis, cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutCount: 1, cutTies: "ties" });
    ["F", "H"].forEach((f, i) => {
      F.player(`${f}x`, i * 2 + 1, { groupId: f });
      F.player(`${f}y`, i * 2 + 2, { groupId: f });
      F.card("r1", `${f}x`, PARS.map((p, h) => (h < 6 ? p - 1 : h < 9 ? p + 2 : p)));
      F.card("r1", `${f}y`, PARS.map((p, h) => (h < 1 ? p - 1 : p)));
    });
    expect(await close("r1")).toEqual({ ok: true });
    expect([F.holders("r2"), await lit("r1")]).toEqual([[`F${wins}`, `H${wins}`], [`F${wins}`, `H${wins}`]]);
  });

  it("the winner of each flight on net: 80 off ten beats 72 off nothing", async () => {
    F.base();
    ["F", "H"].forEach((f, i) => F.flight(f, f, i));
    F.stage("r1", 0, { scoringBasis: "net" });
    F.stage("r2", 1, { scoringBasis: "net", cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutCount: 1, cutTies: "ties" });
    ["F", "H"].forEach((f, i) => {
      F.player(`${f}p`, i * 2 + 1, { groupId: f, handicap: 10 });
      F.player(`${f}q`, i * 2 + 2, { groupId: f });
      F.card("r1", `${f}p`, round(80));
      F.card("r1", `${f}q`, round(72));
    });
    await close("r1");
    expect(F.holders("r2")).toEqual(["Fp", "Hp"]);
  });

  it("a second cut, half of the five who started round two, one of them with no return and one withdrawn: three", async () => {
    F.base();
    F.flight("G", "Gold", 0);
    F.stage("r1", 0);
    F.stage("r2", 1, { cutEnabled: true, cutMode: "count", cutCount: 5, cutTies: "ties" });
    F.stage("r3", 2, { cutEnabled: true, cutMode: "percent", cutPercent: 50, cutScope: "perFlight", cutTies: "ties" });
    for (let i = 1; i <= 8; i++) { F.player(`q${i}`, i, { groupId: "G" }); F.card("r1", `q${i}`, round(70 + i)); }
    await close("r1");
    for (let i = 1; i <= 3; i++) F.card("r2", `q${i}`, round(70 + i));
    F.card("r2", "q4", through(74, 13));
    F.card("r2", "q5", through(75, 9));
    F.set("Player", "q5", { status: "withdrawn" });
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["q1", "q2", "q3"]);
  });

  it("round one corrected after both cuts were made: both are made again, in order", async () => {
    F.base();
    F.stage("r1", 0);
    F.stage("r2", 1, { cutEnabled: true, cutMode: "count", cutCount: 4, cutTies: "ties" });
    F.stage("r3", 2, { cutEnabled: true, cutMode: "count", cutCount: 2, cutTies: "ties" });
    for (let i = 1; i <= 6; i++) { F.player(`q${i}`, i); F.card("r1", `q${i}`, round(70 + i)); }
    await close("r1");
    for (let i = 1; i <= 4; i++) F.card("r2", `q${i}`, round(72));
    await close("r2");
    expect(F.holders("r3")).toEqual(["q1", "q2"]);
    F.card("r1", "q2", round(78)); // q1 143, q3 145, q4 146, q2 150
    await open("r1");
    expect(error(await close("r2")), "round one is open, so round two waits for it").toBe("Finish Round 1 first. Round 2's cut counts Round 1's scores, and Round 1 is still open.");
    await close("r1");
    expect((await cutNowOf("e"))!.says).toContain("zz q3 goes through and has no Round 3 card, and zz q2 does not.");
    expect(await close("r2")).toMatchObject({ ok: true });
    expect(await sheet("r3")).toEqual(["q1", "q3"]);
  });
});

describe("a cut on two rounds together asks for the first to be finished (F2, F5)", () => {
  /** a 73+74 = 147, b 74+74 = 148, c 76+75 = 151, d 72 in round two. Top 2 is a and b: d has not completed the rounds. */
  const RULED = "Finish Round 1 first. Round 2's cut counts Round 1's scores, and Round 1 is still open.";
  const FIRST = `${RULED} If Round 1 will not count, clear its scores on Score entry instead, then finish Round 2.`;
  function three(d: (number | null)[] | null, r1: More = {}) {
    F.base();
    F.stage("r1", 0, r1);
    F.stage("r2", 1);
    F.stage("r3", 2, { cutEnabled: true, cutMode: "count", cutCount: 2, cutScope: "overall", cutTies: "ties" });
    ([["a", 73, 74], ["b", 74, 74], ["c", 76, 75]] as const).forEach(([p, x, y], i) => { F.player(p, i + 1); F.card("r1", p, round(x)); F.card("r2", p, round(y)); });
    F.player("d", 4);
    if (d) F.card("r1", "d", d);
    F.card("r2", "d", round(72));
  }

  it.each([["no card for round one", null], ["sixteen holes of round one", through(72, 16)]])("a player with %s: refused by name, with the round to open, then a and b go through", async (_, card) => {
    three(card);
    expect(await close("r2")).toEqual({ ok: false, error: FIRST, finishFirst: { id: "r1", name: "Round 1" } });
    expect([F.holders("r3"), F.row("Stage", "r2").closedAt ?? null]).toEqual([[], null]);
    expect(await close("r1")).toEqual({ ok: true });
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["a", "b"]);
  });

  it("CONTROL: with round one finished, or with nobody having played it, nothing is asked", async () => {
    three(null, { closedAt: CLOSED });
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["a", "b"]);

    three(null);
    fake.db.Scorecard = fake.db.Scorecard.filter((c) => c.stageId !== "r1"); // rained off: 72, then 74 and 74
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["a", "b", "d"]);
  });

  it("half of the six who made the first cut, with round one open again: refused, then three of six and not six of twelve", async () => {
    F.base();
    F.stage("r1", 0);
    F.stage("r2", 1, { cutEnabled: true, cutMode: "count", cutCount: 6, cutTies: "ties" });
    F.stage("r3", 2, { cutEnabled: true, cutMode: "percent", cutPercent: 50, cutTies: "ties" });
    const q = (i: number) => `q${String(i).padStart(2, "0")}`;
    for (let i = 1; i <= 12; i++) { F.player(q(i), i); F.card("r1", q(i), round(70 + i)); }
    await close("r1");
    for (let i = 1; i <= 6; i++) F.card("r2", q(i), round(70 + i));
    await open("r1");
    // Its cut sent these six on, so it counts: no word about clearing it.
    expect(await close("r2")).toMatchObject({ ok: false, error: RULED });
    expect(F.holders("r3")).toEqual([]);
    await close("r1");
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["q01", "q02", "q03"]);
  });

  it("a season's points, where a week not played costs nobody their total, is not asked to finish every week", async () => {
    const POINTS = { format: "Stableford", scoringBasis: "net" };
    three(null, POINTS);
    F.set("Stage", "r2", POINTS);
    F.set("Stage", "r3", POINTS);
    expect(await close("r2")).toEqual({ ok: true });
    three(null, POINTS);
    F.set("Stage", "r2", POINTS);
    F.set("Stage", "r3", POINTS);
    F.set("Event", "e", { standingsOver: "competition" });
    expect(error(await close("r2")), "CONTROL: the rounds are one competition").toBe(FIRST);
  });
});

describe("a round stopped by rain with cards in it, and a cut that counts it (review of #1780, item 2)", () => {
  /** Round 1 stopped: a 70 and b 71 are in, c and d have nine holes. Round 2: c 70, d 71, a 75, b 76. Top 2 after Round 2. */
  const R1: Record<string, [number, number]> = { a: [70, 18], b: [71, 18], c: [72, 9], d: [73, 9] };
  const R2: Record<string, number> = { c: 70, d: 71, a: 75, b: 76 };
  function rained(r1 = R1, into = "r3") {
    F.base();
    F.stage("r1", 0);
    F.stage("r2", 1);
    F.stage("r3", 2);
    F.set("Stage", into, { cutEnabled: true, cutMode: "count", cutCount: 2, cutScope: "overall", cutTies: "ties" });
    Object.entries(r1).forEach(([p, [v, holes]], i) => { F.player(p, i + 1); F.card("r1", p, through(v, holes)); });
    if (into === "r3") Object.entries(R2).forEach(([p, v]) => F.card("r2", p, round(v)));
  }
  /** What Clear scores does to a round of cards (`clearRoundScores`), once each approved card is opened again. */
  const clearRound1 = () => { fake.db.Scorecard = fake.db.Scorecard.filter((c) => c.stageId !== "r1"); };
  const ONE = "zz c and zz d have no full card for Round 1, so Round 2's cut leaves them out. " +
    "If Round 1 was stopped and will not count, untick “This round is finished” on Round 1, clear its scores on Score entry, then finish Round 2.";

  it("finished as told, Round 2 asks before it sends a and b; by the way out in the words, c and d go through", async () => {
    rained();
    expect(error(await close("r2"))).toMatch(/^Finish Round 1 first\..*If Round 1 will not count, clear its scores on Score entry instead/);
    // No cut comes straight after Round 1, so its own close names the two cards with holes missing and asks (the January
    // score release, 28 Dec 2026). She reads it and says yes: the way out below is what this row is about.
    expect(await setRoundClosed("r1", true)).toEqual({
      ok: false,
      needsUnsignedConfirm: true,
      error: "zz c’s and zz d’s cards have holes with no score, so those players will have no place in Round 1. Close Round 1 anyway?",
    });
    expect((await setRoundClosed("r1", true, true)).ok).toBe(true);
    expect(await setRoundClosed("r2", true)).toEqual({ ok: false, needsUnsignedConfirm: true, error: `${ONE} Finish the round and make the cut anyway?` });
    expect([F.holders("r3"), F.row("Stage", "r2").closedAt ?? null], "asked, and nothing written").toEqual([[], null]);

    expect(await open("r1")).toEqual({ ok: true });
    clearRound1();
    expect(await setRoundClosed("r2", true)).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["c", "d"]);
  });

  it("Round 1 does count: the answer is yes, a and b go through, and finishing it again does not ask again", async () => {
    rained();
    await close("r1");
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["a", "b"]);
    await open("r2");
    expect(await setRoundClosed("r2", true)).toEqual({ ok: true });
  });

  it("everybody has nine holes: Round 2 is not finished with no cut made; it says why and how to go on", async () => {
    rained({ a: [70, 9], b: [71, 9], c: [72, 9], d: [73, 9] });
    await close("r1");
    const said = "Nobody has a full card for every round Round 2's cut counts, so there is nobody to send through. " +
      "If Round 1 was stopped and will not count, untick “This round is finished” on Round 1, clear its scores on Score entry, then finish Round 2.";
    expect(await close("r2")).toEqual({ ok: false, error: said, finishFirst: { id: "r1", name: "Round 1" } });
    expect(F.row("Stage", "r2").closedAt ?? null).toBeNull();
    expect((await strokeCutJudged("e", "r2")).refusal, "and Home's held card says the same").toBe(said);
    await open("r1");
    clearRound1();
    expect(await close("r2")).toEqual({ ok: true });
    expect(F.holders("r3")).toEqual(["c", "d"]);
  });

  it("the cut straight after the stopped round: asked; its scores cleared, everybody plays Round 2 and the press says no cut was made", async () => {
    rained(R1, "r2");
    const NOT_MADE = "The cut into Round 2 is not made yet, so everybody is still in it. Nobody has a score in Round 1 yet, so there is nothing to make it on.";
    expect(error(await setRoundClosed("r1", true))).toBe(
      "zz c and zz d have no full card for Round 1, so Round 1's cut leaves them out. " +
      "If Round 1 was stopped and will not count, clear its scores on Score entry, then finish Round 1. Finish the round and make the cut anyway?",
    );
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["a", "b"]);
    // Thought better of: opened again and cleared, the cut made on it no longer decides who plays.
    await open("r1");
    clearRound1();
    expect(await close("r1")).toEqual({ ok: true, said: NOT_MADE });
    expect(logged()).toContain(NOT_MADE);
    expect(await sheet("r2")).toEqual(["a", "b", "c", "d"]);
  });

  it("nine holes each in the round before the cut: refused, and the words say everybody plays Round 2 once it is cleared", async () => {
    rained({ a: [70, 9], b: [71, 9], c: [72, 9], d: [73, 9] }, "r2");
    expect(error(await close("r1"))).toBe(
      "Nobody has a full card for Round 1, so there is nobody to send through. " +
      "If Round 1 was stopped and will not count, clear its scores on Score entry, then finish Round 1. Everybody then plays Round 2.",
    );
    clearRound1();
    expect(await close("r1")).toMatchObject({ ok: true });
    expect((await sheet("r2")).length).toBe(4);
  });

  it("a cut already made stands where the next round has been scored, and the press says so", async () => {
    rained(R1, "r2");
    await close("r1");
    F.card("r2", "a", round(70));
    await open("r1");
    clearRound1();
    expect(await close("r1")).toEqual({ ok: true, said: "Nobody has a score in Round 1 any more. Round 2 has scores, so the cut into it stands as it was made." });
    expect(await sheet("r2")).toEqual(["a", "b"]);
  });
});

describe("a cut turned on after its round was finished (F6)", () => {
  it("a card still to be approved holds it: the press says so, Home keeps asking, and the same press then makes it", async () => {
    eight({ cutEnabled: false });
    F.card("r1", "g8", round(80), "certified");
    expect(await close("r1")).toEqual({ ok: true });
    F.correcting();
    const HELD = "The cut into Round 2 is not made yet, so everybody is still in it. 1 card needs your approval. The cut is made on Round 1's cards, so every card in it has to be final first.";
    expect(await setStageCut("r2", true, "count", 3, 50)).toEqual({ ok: true, said: `${HELD} Home asks for it until it is made.` });
    expect(logged()).toContain(HELD);
    expect((await sheet("r2")).length).toBe(8);
    expect((await state()).cutReady).toMatchObject({ feederId: "r1", nextId: "r2", owed: true });

    F.card("r1", "g8", round(80));
    expect((await state()).cutReady, "approved, and still asked for").toMatchObject({ owed: true });
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3"]);
    expect((await state()).cutReady, "made, and no longer asked for").toBeNull();
  });

  it("a tie under a play-off holds it: the result can be recorded, though the round is closed, and the cut then made", async () => {
    eight({ cutEnabled: false, cutTies: "playoff" });
    await close("r1");
    F.correcting();
    expect((await setStageCut("r2", true, "count", 4, 50)).said).toContain("zz g4 and zz g5 are level for the last place. This cut settles a tie by play-off: record who won it on the dashboard's cut card, then approve the cut there.");
    expect(await settleCutTie("r1", ["g4", "g5"], ["g4"])).toEqual({ ok: true });
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3", "g4"]);
    expect(error(await settleCutTie("r1", ["g4", "g5"], ["g5"])), "CONTROL: made now, so closed").toContain("its cut has been made");
  });

  it("CONTROL: with nothing to hold it, it is made at the press, and says nothing more", async () => {
    eight({ cutEnabled: false });
    await close("r1");
    F.correcting();
    expect(await setStageCut("r2", true, "count", 3, 50)).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3"]);
  });
});

describe("a cut made late, over cards already played (review of #1780, item 5)", () => {
  // Top 3 of the eight: g1 68, g2 70, g3 71. Out: g4 to g8.
  const OUT = ["g4", "g5", "g6", "g7", "g8"];
  const ASK = "Making the cut removes 5 Round 2 cards that already have scores, because their players did not make it: " +
    "zz g4, zz g5, zz g6, zz g7 and zz g8. The holes are kept in Recent changes.";
  const allPlayRound2 = () => Object.keys(GOLD).forEach((p) => F.card("r2", p, round(72)));

  it("held on one card while everybody plays Round 2: the press names the five cards it would remove, and the record is true", async () => {
    eight({ cutEnabled: false });
    F.card("r1", "g8", round(80), "certified");
    await close("r1");
    F.correcting();
    expect((await setStageCut("r2", true, "count", 3, 50)).said).toContain("everybody is still in it");
    allPlayRound2();
    F.card("r1", "g8", round(80));

    expect(await setRoundClosed("r1", true)).toEqual({ ok: false, needsUnsignedConfirm: true, error: `${ASK} Finish the round and make the cut anyway?` });
    expect([F.holders("r2").length, F.row("Stage", "r2").cutMadeAt ?? null], "asked, and nothing removed").toEqual([8, null]);
    expect((await strokeCutJudged("e", "r1")).ask, "Home's card shows it before the press").toBe(ASK);

    expect(await setRoundClosed("r1", true, true)).toEqual({ ok: true });
    expect(F.holders("r2")).toEqual(["g1", "g2", "g3"]);
    const record = logged().filter((l) => l.includes("card was taken out"));
    expect(record.map((l) => l.slice(3, 5))).toEqual(OUT);
    for (const l of record) expect(l).toMatch(/It held 18 holes \([\d ]+\), entered before this cut was made\. To put them back in, enter it again in Score entry\.$/);
  });

  it("a cut set on a round already played is not made at that press: it waits, and says which cards it would remove", async () => {
    eight({ cutEnabled: false });
    await close("r1");
    allPlayRound2();
    F.correcting();
    const WAITS = `The cut into Round 2 is not made yet, so everybody is still in it. ${ASK}`;
    expect(await setStageCut("r2", true, "count", 3, 50)).toEqual({ ok: true, said: `${WAITS} Home asks for it until it is made.` });
    expect(F.holders("r2").length).toBe(8);
    expect((await state()).cutReady, "CONTROL: and Home does ask").toMatchObject({ owed: true });

    F.set("Stage", "r2", { cutEnabled: false, closedAt: CLOSED });
    expect((await setStageCut("r2", true, "count", 3, 50)).said).toBe(
      `${WAITS} Round 2 is finished: to make the cut, untick “This round is finished” on Round 2, and Home asks for it.`,
    );
    expect(F.holders("r2").length).toBe(8);
  });

  it("CONTROL: a blank card goes without a question, and so does a cut whose players are the only ones to have started", async () => {
    eight();
    ["g1", "g2"].forEach((p) => F.card("r2", p, through(72, 3), "entered"));
    F.card("r2", "g8", Array(18).fill(null), "pending");
    expect(await setRoundClosed("r1", true)).toEqual({ ok: true });
    expect(F.holders("r2")).toEqual(["g1", "g2", "g3"]);
  });
});

describe("a player who missed the cut and started a card all the same (F7)", () => {
  const asPlayer = (id: string) => { who.session = { email: `${id}@example.invalid`, name: `zz ${id}`, eventId: "e", role: "player" }; };
  const keep = async (id: string) => {
    asPlayer(id);
    const r = await saveScorecard("r2", id, through(72, 3) as never).then((x) => ("error" in x ? String(x.error) : "kept"), (e: Error) => e.message);
    who.session = SECRETARY;
    return r;
  };

  it("cannot: his phone says he missed it and the door is shut, also while round one is open for a correction", async () => {
    eight();
    F.set("Event", "e", { scoreEntry: "players" });
    await close("r1");
    await open("r1");
    expect(await keep("g8")).toBe("Only the players who made the cut have a card for this round.");
    expect(await keep("g1"), "CONTROL: one who made it keeps his").toBe("kept");
    const phone = async (id: string) => (await meFor(await state("r2"), `${id}@example.invalid`)).round;
    expect([(await phone("g8"))?.cutOut, (await phone("g1"))?.cutOut]).toEqual(["Round 1", ""]);
    await close("r1");
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3"]);
  });

  it("the committee puts a score in for him: the cut made again leaves the card and says whose it is", async () => {
    eight();
    await close("r1");
    await open("r1");
    F.card("r2", "g8", through(72, 3), "entered");
    const STAYS = "zz g8 is outside the cut and stays in Round 2, because that card already has scores. To take that player out, clear the card on Score entry, then make the cut again.";
    expect(await close("r1")).toEqual({ ok: true, said: STAYS });
    expect(logged()).toContain(STAYS);
    // The way out the words give: the card cleared is blank, and the cut made again takes it back.
    F.card("r2", "g8", Array(18).fill(null), "pending");
    expect((await cutNowOf("e"))!.says).toContain("zz g8 does not");
    expect(await close("r1")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3"]);
  });

  it("the cut turned off, a card started, and the cut turned on again: named at the press", async () => {
    eight();
    await close("r1");
    F.correcting();
    expect(await setStageCut("r2", false, "count", 3, 50)).toEqual({ ok: true });
    expect((await sheet("r2")).length, "off, so the round is everybody's").toBe(8);
    F.card("r2", "g5", through(72, 3), "entered");
    expect((await setStageCut("r2", true, "count", 3, 50)).said).toMatch(/^zz g5 is outside the cut and stays in Round 2/);
    expect(await sheet("r2")).toEqual(["g1", "g2", "g3", "g5"]);
  });
});

/** Gold 68, 70, 75 and Silver 75, 76, 79, the top two of each flight through: g1, g2, s1, s2. g3 and s1 share third place overall. */
describe("the notes about the line are about the cut's own line (review of #1780, S2)", () => {
  const two = (cutScope: string) => {
    F.base({ qualifyMode: "overall" });
    F.flight("G", "Gold", 0);
    F.flight("S", "Silver", 1);
    F.stage("r1", 0);
    F.stage("r2", 1, { cutEnabled: true, cutScope, cutMode: "count", cutCount: cutScope === "overall" ? 3 : 2, cutTies: "playoff" });
    Object.entries({ g1: 68, g2: 70, g3: 75 }).forEach(([p, v], i) => { F.player(p, i + 1, { groupId: "G" }); F.card("r1", p, round(v)); });
    Object.entries({ s1: 75, s2: 76, s3: 79 }).forEach(([p, v], i) => { F.player(p, i + 4, { groupId: "S" }); F.card("r1", p, round(v)); });
  };
  const said = async () => {
    const s = await state("r1");
    return [computeHighlights(s).filter((h) => h.kind === "cut").map((h) => h.text).join(" "), standingRows(s).filter((r) => r.tiedAtCut).map((r) => r.name).sort()];
  };

  it("two a flight, in an event whose knockout counts the whole field: no play-off is announced, for nobody needs one", async () => {
    two("perFlight");
    expect(await lit("r1")).toEqual(["g1", "g2", "s1", "s2"]);
    // 79 against the 76 that is last in, in Silver: the nearest anybody is to a line, and true.
    expect(await said()).toEqual(["zz s3 is 3 shots outside qualification.", []]);
  });

  it("CONTROL: the same cards and a cut of three across the field: g3 and s1 are level for it, and it is said", async () => {
    two("overall");
    expect((await said())[1]).toEqual(["zz g3", "zz s1"]);
  });
});

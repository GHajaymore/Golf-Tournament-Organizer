import { beforeEach, describe, expect, it, vi } from "vitest";
import { cutFixture, halved, NOT_PLAYED, PARS, SECRETARY, won, type More } from "./cut-fixture";
import { clubToday } from "@/lib/domain/club-clock";
import { addDays } from "@/lib/domain/round-dates";

/**
 * THE NEXT ROUND IS DRAWN FOR WHO PLAYS IT (hunt H7, 13 Dec 2026): out of a round robin's table, of players and of sides.
 * The real actions over a database in memory. Every expected figure is worked by hand from `cut-fixture.ts`.
 *
 * WHAT WAS FOUND: "Redraw Round 2's matches" on a round of pairs deleted the pairs' six matches and drew 28 singles among
 * the eight players, m0 against his own partner n0 among them, and asked nothing (F1).
 */
const fake = await vi.hoisted(async () => (await import("./stand-in-db")).standInDb());
vi.mock("@/lib/db", () => ({ prisma: fake.prisma }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => unknown) => fn, revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("@/lib/auth", () => ({ getSession: async () => SECRETARY, setActiveEvent: async () => {} }));
vi.mock("@/lib/services/push", async (real) => ({ ...(await real<object>()), sendPushTo: async () => {} }));

const { setStageCut, settleCutTie, generateNextRound, regenGroups } = await import("@/app/actions/tournament");
const { generateTeamMatches } = await import("@/app/actions/teams");
const { loadEventState, standingRows } = await import("@/lib/services/tournament");
const { cutNowOf } = await import("@/lib/services/cut-now");
const { sheetFieldFor } = await import("@/lib/services/sheet-field");

const F = cutFixture(fake);
beforeEach(F.clear);
const sheet = async (s: string) => [...(await sheetFieldFor("e", s)).ids].sort();
const error = (r: object) => ("error" in r ? (r.error as string) : "");
const FOUR_BALL = { type: "Round Robin", format: "Four-Ball" };
/** Every side against every other, by hand: 4 x 3 / 2. */
const SIX = ["0 v 1", "0 v 2", "0 v 3", "1 v 2", "1 v 3", "2 v 3"];
const meet = (prefix: string) => F.sidesMeeting("r2").map((m) => m.split(`${prefix}t`).join(""));
const singles = () => F.matches("r2").filter((m) => m.playerAId || m.playerBId).length;

/**
 * A PLACE WON IN THE CUT IS KEPT BY WHOEVER WON IT (the Golf Product Lead, 13 Dec 2026). Players and sides alike: they withdraw
 * after the round is drawn, nobody is called up, and the opponent they were drawn against has a walkover.
 */
describe("a withdrawal after the matches of a cut round are drawn, and the round drawn again", () => {
  it("players: a1 of group A withdraws; a1 still meets b1, and a2 is not brought in", async () => {
    F.twoGroups({ type: "Round Robin", format: "Match Play", scoringBasis: "net", cutCount: 1 });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a1", "b1"]);
    F.set("Player", "a1", { status: "withdrawn" });
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect([F.matches("r2").length, F.inMatches("r2")]).toEqual([1, ["a1", "b1"]]);
    expect(await sheet("r2"), "a withdrawn player has no tee time").toEqual(["b1"]);
  });

  it("sides: both of side 0 withdraw; side 0 still meets side 1, and side 2 is not brought in", async () => {
    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2 });
    F.sideMatches("r1", "r1", true);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    for (const id of ["m0", "n0"]) F.set("Player", id, { status: "withdrawn" });
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(meet("r2")).toEqual(["0 v 1"]);
    expect(await sheet("r2")).toEqual(["m1", "n1"]);
  });

  it("CONTROL: withdrawn before the cut is made, they never made it, and the next plays", async () => {
    F.twoGroups({ type: "Round Robin", format: "Match Play", scoringBasis: "net", cutCount: 1 });
    F.set("Player", "a1", { status: "withdrawn" });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a2", "b1"]);

    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2 });
    F.sideMatches("r1", "r1", true);
    for (const id of ["m0", "n0"]) F.set("Player", id, { status: "withdrawn" });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(meet("r2")).toEqual(["1 v 2"]);
  });
});

describe("a round of sides is drawn side against side (F1)", () => {
  it("its six matches stay six matches of sides, and a press that would remove them asks first, with the number", async () => {
    F.fourSides(FOUR_BALL, FOUR_BALL);
    F.sideMatches("r1", "r1", true);
    F.sideMatches("r2", "r2", false);
    const before = F.matches("r2").map((m) => m.id);

    expect(await generateNextRound("r2")).toMatchObject({ ok: false, needsConfirm: true, existing: 6 });
    expect(F.matches("r2").map((m) => m.id), "asked, and nothing removed").toEqual(before);

    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect([singles(), meet("r2")]).toEqual([0, SIX]);
    expect(F.matches("r2").map((m) => m.id), "CONTROL: drawn again").not.toEqual(before);
  });

  it("with a cut of the top half, the two sides that go through meet: one match, side 0 against side 1", async () => {
    F.fourSides(FOUR_BALL, FOUR_BALL);
    F.sideMatches("r1", "r1", true);
    F.correcting();
    expect(await setStageCut("r2", true, "percent", 4, 50)).toEqual({ ok: true });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect([singles(), meet("r2")]).toEqual([0, ["0 v 1"]]);
    // Nobody is lit off the players' table, where all eight stand on nought.
    expect([...(await loadEventState("e", "r1"))!.advancingIds]).toEqual([]);
  });

  it("the same where the tournament has one set of sides for both rounds", async () => {
    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 3 }, "one set");
    F.sideMatches("r1", "", true);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(meet("")).toEqual(["0 v 1", "0 v 2", "1 v 2"]);
  });

  it("a side whose partner was replaced between the rounds is still that side; one with nobody in the round is named", async () => {
    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2 });
    F.sideMatches("r1", "r1", true);
    F.player("sub", 9, { groupId: "GA" });
    const r2n0 = fake.db.TeamMember.find((m) => m.teamId === "r2t0" && m.playerId === "n0")!;
    r2n0.playerId = "sub";
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(meet("r2")).toEqual(["0 v 1"]);

    fake.db.TeamMember = fake.db.TeamMember.filter((m) => m.teamId !== "r2t1");
    expect(error(await generateNextRound("r2", true))).toBe(
      "zz side 1 goes through, and Round 2 has no side with its players. Add the side to Round 2 on Teams & pairs, then draw the round.",
    );
    expect(meet("r2"), "refused, and nothing removed").toEqual(["0 v 1"]);
  });

  it("sides level for the last place: refused by name under a play-off, recorded, then drawn; all level go through under ties", async () => {
    // Side 2 beats side 1 instead: 0 has 3 points, 1 and 2 have... 1 beat 3 only, 2 beat 1 and 3. Then 3 beats 2: 1 each for 1 and 2, 1 for 3.
    const cut = { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2, cutTies: "playoff" };
    F.fourSides(FOUR_BALL, cut);
    F.sideMatches("r1", "r1", true);
    F.set("Match", "r1m12", { holes: halved }); // 1: 1½, 2: 1½, 3: 0
    expect(error(await generateNextRound("r2"))).toBe(
      "zz side 1 and zz side 2 are level on points for the last place. This cut settles a tie by play-off: record who won it below, then draw the round.",
    );
    expect(F.matches("r2")).toEqual([]);
    expect(await settleCutTie("r1", ["r1t1", "r1t2"], ["r1t2"])).toEqual({ ok: true });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(meet("r2")).toEqual(["0 v 2"]);

    F.set("Stage", "r2", { cutTies: "ties" });
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(meet("r2"), "both level on 1½ go through").toEqual(["0 v 1", "0 v 2", "1 v 2"]);
  });

  it("a match of sides still to play holds the cut, as a player's does", async () => {
    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2 });
    F.sideMatches("r1", "r1", true);
    F.set("Match", "r1m23", { holes: NOT_PLAYED });
    expect(error(await generateNextRound("r2"))).toBe(
      "Round 1 has 1 match still to play, and the cut is made on a finished round. Enter its result, or mark Round 1 finished on Score entry, then draw Round 2.",
    );
  });

  it("where it cannot draw sides the press refuses in words: an interclub league's week, and sides who return cards", async () => {
    F.fourSides(FOUR_BALL, FOUR_BALL);
    F.sideMatches("r2", "r2", false);
    F.set("Event", "e", { leaguePoints: "match" });
    expect(error(await generateNextRound("r2", true))).toBe(
      "Round 2 is a week of an interclub league, so it is drawn from the pairs the clubs nominate. Press Draw this week on Tee times & draw.",
    );
    expect(meet("r2")).toEqual(SIX);
    F.correcting();
    expect(await setStageCut("r2", true, "count", 2, 50)).toEqual({
      ok: false, error: "An interclub league's weeks are drawn from the pairs its clubs nominate, so there is no cut between them.",
    });

    F.fourSides({ type: "Stroke Play Round", format: "Four-Ball" }, { type: "Stroke Play Round", format: "Four-Ball" });
    expect(error(await generateNextRound("r2"))).toBe(
      "Round 2 is played by sides who return cards, so it has no matches to draw and no cards to give out. A side's card opens when its score is entered.",
    );
    expect(F.holders("r2"), "nobody was handed a player's card").toEqual([]);
  });

  it("'Generate matches' refuses a round that is for the sides that make the cut, and says where it is drawn", async () => {
    F.fourSides(FOUR_BALL, { ...FOUR_BALL, cutEnabled: true, cutMode: "count", cutCount: 2 });
    F.sideMatches("r1", "r1", true);
    F.set("Event", "e", { correctionScope: "sides", correctionBy: "zz", correctionReason: "zz", correctionUntil: new Date(Date.now() + 3_600_000) });
    expect(await generateTeamMatches("r2")).toEqual({
      ok: false, error: "Round 2 is for the sides that make the cut out of Round 1. Once Round 1 is finished, press Draw Round 2's matches on Tee times & draw.",
    });
    F.set("Stage", "r2", { cutEnabled: false });
    expect(await generateTeamMatches("r2"), "CONTROL: with no cut it draws them all").toEqual({ ok: true });
    expect(meet("r2")).toEqual(SIX);
  });
});

describe("a conceded match has been played: a redraw is refused, and says what is there", () => {
  const CONCEDED = "Round 2 has a conceded match — clear it on Score entry first.";
  it("of players: a1 concedes to b1 on the first tee, and Round 2 is not drawn again over it", async () => {
    F.twoGroups({ type: "Round Robin", format: "Match Play", scoringBasis: "net", cutCount: 1 });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    const drawn = F.matches("r2")[0];
    drawn.forfeitedBy = "a1";
    for (const replace of [false, true]) expect(await generateNextRound("r2", replace)).toEqual({ ok: false, error: CONCEDED });
    expect(F.matches("r2")).toEqual([expect.objectContaining({ id: drawn.id, forfeitedBy: "a1" })]);
    drawn.forfeitedBy = "";
    expect(await generateNextRound("r2", true), "CONTROL: the concession taken back").toEqual({ ok: true });
  });

  it("of sides, at either press: one conceded of six, and with a match played as well the round has scores", async () => {
    F.fourSides(FOUR_BALL, FOUR_BALL);
    F.sideMatches("r2", "r2", false);
    F.set("Match", "r2m01", { forfeitedBy: "r2t1" });
    F.set("Event", "e", { correctionScope: "sides", correctionBy: "zz", correctionReason: "zz", correctionUntil: new Date(Date.now() + 3_600_000) });
    expect(error(await generateNextRound("r2", true))).toBe(CONCEDED);
    expect(error(await generateTeamMatches("r2", true))).toBe(CONCEDED);
    F.set("Match", "r2m23", { holes: won("A") });
    expect(error(await generateNextRound("r2", true))).toBe("Round 2 has scores — clear them on Score entry first.");
    expect([meet("r2"), F.row("Match", "r2m01").forfeitedBy]).toEqual([SIX, "r2t1"]);
  });
});

describe("Generate flights, over matches already drawn (review of #1780, item 4)", () => {
  const correcting = () =>
    F.set("Event", "e", { correctionScope: "flights", correctionBy: "zz", correctionReason: "zz", correctionUntil: new Date(Date.now() + 3_600_000) });
  const all = () => (fake.db.Match ?? []).map((m) => m.id as string).sort();
  const SINGLES = { type: "Round Robin", format: "Match Play", scoringBasis: "net" };
  /** Two groups of five with nothing played: ten matches each in Round 1, and the cut round holding one drawn match. */
  const nothingPlayed = (r1 = NOT_PLAYED) => {
    F.twoGroups({ ...SINGLES, cutCount: 1 });
    for (const m of F.matches("r1")) m.holes = r1;
    fake.add("Match", { id: "r2x", eventId: "e", stageId: "r2", groupId: "GA", round: 1, playerAId: "a1", playerBId: "b1", holes: NOT_PLAYED });
    correcting();
  };

  it("two rounds of pairs keep their six matches each, and nothing is asked: no flight draws one", async () => {
    F.fourSides(FOUR_BALL, FOUR_BALL);
    F.sideMatches("r1", "r1", false);
    F.sideMatches("r2", "r2", false);
    correcting();
    const before = all();
    expect(await regenGroups("balanced", "count", 2)).toEqual({ ok: true });
    expect(all()).toEqual(before);
    expect(new Set(fake.db.Player.map((p) => p.groupId)).size, "CONTROL: the flights were made, two of them").toBe(2);
  });

  it("singles are asked about with the number, and drawn again on a yes", async () => {
    nothingPlayed();
    const before = all();
    expect(await regenGroups("balanced", "count", 2)).toEqual({
      ok: false, needsConfirm: true, drawnMatches: 21, scoredMatches: 0,
      says: "21 matches already drawn are removed, and the round robin is drawn again for the new flights. Round 2 waits for its cut, so draw it again on Tee times & draw.",
    });
    expect(all(), "asked, and nothing removed").toEqual(before);
    // A yes to fewer than there are is no yes to these.
    expect(await regenGroups("balanced", "count", 2, true, 20)).toMatchObject({ ok: false, needsConfirm: true, drawnMatches: 21 });
    expect(all()).toEqual(before);

    expect(await regenGroups("balanced", "count", 2, true, 21)).toEqual({ ok: true });
    // Two flights of five, ten matches each, by hand: 2 x (5 x 4 / 2).
    expect([F.matches("r1").length, F.matches("r2").length, all().some((id) => before.includes(id))]).toEqual([20, 0, false]);
  });

  it.each([
    ["a conceded match in Round 2", () => F.set("Match", "r2x", { forfeitedBy: "a1" }), "Round 2 has a conceded match — clear it on Score entry first."],
    ["one match played in Round 1", () => F.set("Match", "r1a1a2", { holes: won("A") }), "Round 1 has scores — clear them on Score entry first."],
  ])("%s: refused, also on a yes, and every match is still there", async (_, result, why) => {
    nothingPlayed();
    result();
    const before = all();
    for (const force of [false, true]) expect(await regenGroups("balanced", "count", 2, force, 21)).toEqual({ ok: false, error: why });
    expect(all()).toEqual(before);
  });

  it("a medal's scores are not matches: asked, told they stay, and they do", async () => {
    F.base();
    F.stage("r1", 0);
    for (let i = 1; i <= 4; i++) { F.player(`p${i}`, i); F.card("r1", `p${i}`, PARS); }
    correcting();
    expect(await regenGroups("balanced", "count", 2)).toEqual({
      ok: false, needsConfirm: true, drawnMatches: 0, scoredMatches: 4,
      says: "Scores are already in. They stay, but anything decided flight by flight is then read by the new flights.",
    });
    expect(await regenGroups("balanced", "count", 2, true)).toEqual({ ok: true });
    expect(F.holders("r1").length).toBe(4);
  });
});

describe("a cut no press would ever make is refused where it is set (decision 1)", () => {
  it("between two medals of pairs: in words, and nothing is saved", async () => {
    const MEDAL = { type: "Stroke Play Round", format: "Four-Ball" };
    F.fourSides(MEDAL, MEDAL);
    for (let i = 0; i < 4; i++) for (const k of ["m", "n"]) fake.add("TeamScorecard", { eventId: "e", stageId: "r1", teamId: `r1t${i}`, playerId: `${k}${i}`, strokes: JSON.stringify(PARS) });
    F.correcting();
    expect(await setStageCut("r2", true, "percent", 4, 50)).toEqual({
      ok: false,
      // The Golf Product Lead's sentence, word for word (ruling 2a, 13 Dec 2026).
      error: "A cut is made on players' own scores. This round is played in pairs, so there is no cut after it.",
    });
    expect(F.row("Stage", "r2").cutEnabled).toBe(false);
    expect((await loadEventState("e"))!.cutReady).toBeNull();
  });
});

describe("players out of a round robin, top 2 of each group to a medal", () => {
  it("four qualify; a qualifier withdraws, and the cards given out again hold three; a corrected result changes who it is", async () => {
    F.twoGroups({});
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect([F.holders("r2"), await sheet("r2")]).toEqual([["a1", "a2", "b1", "b2"], ["a1", "a2", "b1", "b2"]]);
    F.set("Player", "a1", { status: "withdrawn" });
    expect(await cutNowOf("e")).toBeNull();
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(await sheet("r2")).toEqual(["a2", "b1", "b2"]);
    // a2 v a3 corrected, a3 won it: a1 4, a3 3, a2 2.
    F.set("Match", "r1a2a3", { holes: won("B") });
    expect(await cutNowOf("e")).not.toBeNull();
    await generateNextRound("r2");
    expect(await sheet("r2")).toEqual(["a3", "b1", "b2"]);
  });

  it("a withdrawal before the cut, with every match played: the next in the group is in", async () => {
    F.twoGroups({});
    F.set("Player", "a1", { status: "withdrawn" });
    await generateNextRound("r2");
    expect(F.holders("r2")).toEqual(["a2", "a3", "b1", "b2"]);
  });

  it("a match still to play holds the cut, and nobody is given a card", async () => {
    F.twoGroups({});
    F.set("Match", "r1b4b5", { holes: NOT_PLAYED });
    expect(error(await generateNextRound("r2"))).toContain("Round 1 has 1 match still to play");
    expect(F.holders("r2")).toEqual([]);
  });

  it("a tie on points for second: both go through, and the board lights the same five", async () => {
    F.twoGroups({});
    F.set("Match", "r1a2a3", { holes: halved }); // a1 4, a2 2½, a3 2½
    await generateNextRound("r2");
    const five = ["a1", "a2", "a3", "b1", "b2"];
    expect(F.holders("r2")).toEqual(five);
    expect([...(await loadEventState("e", "r1"))!.advancingIds].sort()).toEqual(five);
  });
});

describe("the winner of each group into a match round, drawn twice (F3), and round one's flights afterwards (F10)", () => {
  const WINNERS = { type: "Round Robin", format: "Match Play", scoringBasis: "net", cutCount: 1 };
  const flights = () => fake.db.Player.map((p) => `${p.id}:${p.groupId ?? "none"}`).join(" ");
  const byFlight = (players: { id: string; groupId?: string | null }[]) =>
    ["GA", "GB"].map((g) => players.filter((p) => p.groupId === g).map((p) => p.id).sort());
  const A = ["a1", "a2", "a3", "a4", "a5"];
  const B = ["b1", "b2", "b3", "b4", "b5"];

  it.each([["every match won", won("A")], ["one of them a half dropped", JSON.stringify(["A", "B", ...Array(16).fill("H")])]])(
    "two groups of five, %s: a1 meets b1, and pressed again with nothing changed a1 meets b1",
    async (_, b1b5) => {
      F.twoGroups(WINNERS);
      F.set("Match", "r1b1b5", { holes: b1b5 });
      expect(await generateNextRound("r2")).toEqual({ ok: true });
      expect(F.inMatches("r2")).toEqual(["a1", "b1"]);
      const after = flights();
      for (const again of ["second", "third"]) {
        expect(await generateNextRound("r2", true), again).toEqual({ ok: true });
        expect([F.inMatches("r2"), flights()], again).toEqual([["a1", "b1"], after]);
      }
    },
  );

  it("four groups of three, level on countback never asked: the four winners, both times", async () => {
    F.base({ format: "match" });
    F.stage("r1", 0, { type: "Round Robin", format: "Match Play", scoringBasis: "net" });
    F.stage("r2", 1, { ...WINNERS, cutEnabled: true, cutScope: "perFlight", cutMode: "count", cutTies: "countback" });
    ["w", "x", "y", "z"].forEach((k, i) => {
      F.flight(k, k, i);
      const ids = [1, 2, 3].map((n) => k + n);
      ids.forEach((p, n) => F.player(p, i * 3 + n + 1, { groupId: k }));
      F.roundRobin("r1", k, ids);
    });
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["w1", "x1", "y1", "z1"]);
    const first = F.matches("r2").length;
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect([F.inMatches("r2"), F.matches("r2").length]).toEqual([["w1", "x1", "y1", "z1"], first]);
  });

  it("a result corrected between the two draws changes who meets, and nothing else", async () => {
    F.twoGroups(WINNERS);
    await generateNextRound("r2");
    F.set("Match", "r1a1a2", { holes: won("B") }); // a2 4, a1 3
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(F.inMatches("r2")).toEqual(["a2", "b1"]);
  });

  it("two from each group after one from each: the groups stand again, and everybody is back in his own", async () => {
    F.twoGroups(WINNERS);
    const entered = flights();
    await generateNextRound("r2");
    expect(flights(), "CONTROL: the first draw put the winners together and the rest in none").not.toBe(entered);
    F.set("Stage", "r2", { cutCount: 2 });
    expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    expect(F.matches("r2").map((m) => [m.playerAId, m.playerBId].sort().join(" v ")).sort()).toEqual(["a1 v a2", "b1 v b2"]);
    expect(flights()).toBe(entered);
  });

  it("round one's table is still its own two groups, with its two winners lit, after round two is drawn", async () => {
    F.twoGroups(WINNERS);
    // Every match of round one over, not closed, and round two a week away at the club: the board is still round one's after
    // the draw (the Golf Product Lead's ruling of 18 Dec 2026, Q1 case 1). Before that ruling a closed round one with a match
    // never played held it here; a closed round now opens round two (case 3), which the control at the end asks.
    const zone = String(fake.db.Organization.find((o) => o.id === "o")!.timeZone);
    F.set("Stage", "r2", { playedOn: addDays(clubToday(zone), 7) });
    const named = [...A.map((p) => `${p} Flight A`), ...B.map((p) => `${p} Flight B`)];
    for (const when of ["before the draw", "after it"]) {
      const board = (await loadEventState("e"))!;
      expect(board.activeStage?.id, when).toBe("r1");
      expect(board.groupStandings.map((g) => g.ranked.map((r) => r.player.id).sort()), when).toEqual([A, B]);
      expect([...board.advancingIds].sort(), when).toEqual(["a1", "b1"]);
      expect(standingRows(board).map((r) => `${r.id} ${r.flight}`).sort(), when).toEqual(named);
      expect(await generateNextRound("r2", true)).toEqual({ ok: true });
    }
    expect(flights(), "CONTROL: the draw did put the rest in no flight").toContain("a2:none");
    expect((await loadEventState("e"))!.confirmed.find((p) => p.id === "a2")!.groupId, "and the screens that set flights up read today's").toBeNull();
    F.set("Stage", "r1", { closedAt: new Date("2026-06-06T18:00:00Z") });
    expect((await loadEventState("e"))!.activeStage?.id, "CONTROL: the committee closes round one, and round two is the board's").toBe("r2");
  });

  it("a medal before it is still read by the flights it was played in", async () => {
    F.twoGroups(WINNERS);
    F.stage("r0", -1);
    [...A, ...B].forEach((p, i) => F.card("r0", p, PARS.map((v, h) => (h < i ? v + 1 : v))));
    await generateNextRound("r2");
    expect(byFlight((await loadEventState("e", "r0"))!.strokeStandings.map((s) => s.player))).toEqual([A, B]);
  });
});

describe("a tie at a table cut is broken on the 18-hole index (H13 15)", () => {
  const drawn = async (b2: More) => {
    F.clear();
    F.twoGroups({ type: "Round Robin", format: "Match Play", scoringBasis: "net", cutScope: "overall", cutCount: 3, cutTies: "countback" });
    F.set("Event", "e", { tiebreakers: JSON.stringify(["lower-handicap"]) });
    F.set("Player", "a2", { handicap: 10.1 });
    F.set("Player", "b2", b2);
    expect(await generateNextRound("r2")).toEqual({ ok: true });
    return F.inMatches("r2");
  };

  it("a2 on 10.1 goes through, and b2 on a nine-hole 6.8, which is 13.6, does not", async () => {
    expect(await drawn({ handicap: 6.8, handicapType: "9" })).toEqual(["a1", "a2", "b1"]);
  });

  it("CONTROL: the same 6.8 as an 18-hole index is the lower one", async () => {
    expect(await drawn({ handicap: 6.8, handicapType: "18" })).toEqual(["a1", "b1", "b2"]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { cutFixture, halved, NOT_PLAYED, PARS, SECRETARY, won } from "./cut-fixture";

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

const { setStageCut, settleCutTie, generateNextRound } = await import("@/app/actions/tournament");
const { generateTeamMatches } = await import("@/app/actions/teams");
const { loadEventState } = await import("@/lib/services/tournament");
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

describe("a cut no press would ever make is refused where it is set (decision 1)", () => {
  it("between two medals of pairs: in words, and nothing is saved", async () => {
    const MEDAL = { type: "Stroke Play Round", format: "Four-Ball" };
    F.fourSides(MEDAL, MEDAL);
    for (let i = 0; i < 4; i++) for (const k of ["m", "n"]) fake.add("TeamScorecard", { eventId: "e", stageId: "r1", teamId: `r1t${i}`, playerId: `${k}${i}`, strokes: JSON.stringify(PARS) });
    F.correcting();
    expect(await setStageCut("r2", true, "percent", 4, 50)).toEqual({
      ok: false,
      error: "Round 2 is played by sides who return cards, and the app does not make a cut of sides into such a round. Leave Round 2 without a cut, and on Teams & pairs keep only the sides that go through.",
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

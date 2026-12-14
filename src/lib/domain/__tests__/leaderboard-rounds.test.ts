import { describe, it, expect } from "vitest";
import { leaderboardRounds } from "../leaderboard-rounds";
import { overallRounds } from "../overall-rounds";
import { withBoardRound, type EventState } from "@/lib/services/tournament";

/**
 * THE CONSOLE LEADERBOARD'S ROUND PICKER — offered where choosing changes the
 * board, and nowhere else (Ajay, 2026-09-26).
 *
 * The seeded Festival of Formats ends in a round scored by hand, and the board
 * showed that round alone: rounds 1–10 could not be reached from the console.
 */
const s = (id: string, format: string, type = "Stroke Play Round", scoringBasis = "net") => ({ id, type, format, scoringBasis });
const rounds = (stages: ReturnType<typeof s>[], onMatchPoints = false) =>
  leaderboardRounds(stages, overallRounds(stages, "corrected", () => ({ over: false, played: false })), onMatchPoints);

describe("which rounds the leaderboard offers", () => {
  it("offers every round when the last is scored by hand (the Festival)", () => {
    const offered = rounds([
      s("r1", "Modified Stableford"),
      s("r2", "Skins"),
      s("r3", "Four-Ball"),
      s("r4", "Other (scored by hand)"),
    ]);
    expect(offered.map((r) => r.stageId)).toEqual(["r1", "r2", "r3", "r4"]);
    expect(offered[0].label).toBe("Round 1 · Modified Stableford");
  });

  it("offers each team round, since each is a board of its own", () => {
    expect(rounds([s("a", "Four-Ball"), s("b", "Foursomes")])).toHaveLength(2);
  });

  it("offers nothing on a plain two-round medal — one board serves both (the control)", () => {
    // Without this, "offer every round always" passes both cases above.
    expect(rounds([s("a", "Stroke Play"), s("b", "Stroke Play")])).toEqual([]);
  });

  it("offers nothing on a league of Stableford weeks, or with one round", () => {
    expect(rounds([s("a", "Stableford"), s("b", "Stableford"), s("c", "Stableford")])).toEqual([]);
    expect(rounds([s("a", "Skins")])).toEqual([]);
  });

  it("offers a league's two weeks only when one of them is a board of its own (a stroke week and a Skins night), never two stroke weeks", () => {
    // The league spec on the redesigned board presses this picker, so its second week is a Skins night.
    expect(rounds([s("w1", "Stroke Play"), s("w2", "Skins")]).map((r) => r.stageId)).toEqual(["w1", "w2"]);
    expect(rounds([s("w1", "Stroke Play"), s("w2", "Stroke Play")])).toEqual([]);
  });

  it("offers the overall first, then each round, where the rounds are scored in different ways (ruling 1)", () => {
    const list = [s("w1", "Stableford"), s("w2", "Stableford"), s("w3", "Stroke Play")];
    expect(rounds(list).map((r) => [r.stageId, r.label])).toEqual([
      ["overall", "Overall"],
      ["w1", "Round 1 · Stableford"],
      ["w2", "Round 2 · Stableford"],
      ["w3", "Round 3 · Stroke Play"],
    ]);
  });

  it("offers the overall beside a medal night where the season is its match points, and not where the medal is the total", () => {
    const list = [s("w1", "Match Play", "Round Robin"), s("w2", "Match Play", "Round Robin"), s("w3", "Stroke Play")];
    expect(rounds(list, true).map((r) => r.stageId)).toEqual(["overall", "w1", "w2", "w3"]);
    expect(rounds(list).map((r) => r.stageId), "CONTROL: one medal is its own total").toEqual(["w1", "w2", "w3"]);
  });

  it("does not offer a stage nobody plays", () => {
    const offered = rounds([s("a", "Skins"), s("cut", "", "Retired Stage Type"), s("b", "Four-Ball")]);
    expect(offered.map((r) => r.stageId)).toEqual(["a", "b"]);
    // And numbers the rounds as golf does, past the stage nobody plays.
    expect(offered[1].label).toBe("Round 2 · Four-Ball");
  });
});

describe("pointing the board at a picked round", () => {
  const stroke = { id: "r1", type: "Stroke Play Round", format: "Stableford" };
  const byHand = { id: "r2", type: "Stroke Play Round", format: "Other (scored by hand)" };
  const cut = { id: "cut", type: "Retired Stage Type", format: "" };
  const state = {
    stages: [stroke, cut, byHand],
    activeStage: byHand,
    boardStage: byHand,
    boardIsStroke: true,
    // Every state has its event, and a board nobody picked a round of asks it whether a final has been played.
    event: { status: "live", completedAt: null, leaguePoints: "", attendanceMode: "everyone", standingsOver: "" },
    roundsWithResults: new Set(["r1"]),
  } as unknown as EventState;

  it("puts the picked round in every pointer a board reads", () => {
    const view = withBoardRound(state, "r1");
    expect(view.boardStage?.id).toBe("r1");
    // `standingRows` checks THIS one for a manual format on its first line —
    // left on the hand-scored round, the picked board would still come back [].
    expect(view.activeStage?.id).toBe("r1");
  });

  it("leaves the state alone for no pick, a cut, or an id that is not a round (the control)", () => {
    expect(withBoardRound(state, undefined)).toBe(state);
    expect(withBoardRound(state, "cut")).toBe(state);
    expect(withBoardRound(state, "not-a-round")).toBe(state);
  });
});

import { describe, expect, it } from "vitest";
import { cutFieldOf } from "../cut-field";
import { cardsThatStay, cutAgainst, cutBlockedSentence, finishFirstWords, roundsToFinishFirst } from "../cut-ready";

/** WHO IS IN A ROUND A CUT WAS MADE INTO, and what is asked before one is made (hunt H7, 13 Dec 2026). By hand. */
const when = new Date("2026-06-06T18:00:00Z");
const r1 = { id: "r1", position: 0, type: "Stroke Play Round", format: "Stroke Play", cutEnabled: false, cutMadeAt: null as Date | null, closedAt: when as Date | null };
const r2 = { ...r1, id: "r2", position: 1, cutEnabled: true, cutMadeAt: when as Date | null, closedAt: null as Date | null };
const cards = [{ stageId: "r1", playerId: "a" }, { stageId: "r1", playerId: "b" }, { stageId: "r2", playerId: "a" }];
const field = (stages: (typeof r1)[], moment: "made" | "recorded", id = "r2") => {
  const f = cutFieldOf(stages, cards, id, moment);
  return f && [...f];
};

describe("who is in the round", () => {
  it("is whoever holds a card for it, once the cut is made", () => {
    expect([field([r1, r2], "made"), field([r1, r2], "recorded")]).toEqual([["a"], ["a"]]);
  });
  it("with the round before open again: everybody's to the sheet and the board, and still the cut's to a player", () => {
    const open = [{ ...r1, closedAt: null }, r2];
    expect([field(open, "made"), field(open, "recorded")]).toEqual([null, ["a"]]);
  });
  it("is nobody's to say with no cut, one turned off, or one never made", () => {
    for (const round of [{ ...r2, cutEnabled: false }, { ...r2, cutMadeAt: null }]) {
      expect([field([r1, round], "made"), field([r1, round], "recorded")]).toEqual([null, null]);
    }
    expect(field([r1, r2], "recorded", "r1")).toBeNull();
  });
});

describe("the earlier rounds to finish first", () => {
  const rounds = [{ id: "a", closedAt: null }, { id: "b", closedAt: null }, { id: "c", closedAt: null }, { id: "d", closedAt: null }];
  const ask = (over: Partial<Parameters<typeof roundsToFinishFirst>[2]> = {}, list: { id: string; closedAt: Date | null }[] = rounds) =>
    roundsToFinishFirst(list, "c", { played: () => true, missingOneCosts: true, cutToMakeAgain: new Set(), ...over }).map((r) => r.id);
  it("are those before it, open, with a score in", () => {
    expect(ask()).toEqual(["a", "b"]);
    expect(ask({ played: (id) => id !== "a" })).toEqual(["b"]);
    expect(ask({}, [{ id: "a", closedAt: when }, ...rounds.slice(1)])).toEqual(["b"]);
  });
  it("and where missing one costs nobody anything, only one whose own cut is to be made again", () => {
    expect(ask({ missingOneCosts: false })).toEqual([]);
    expect(ask({ missingOneCosts: false, cutToMakeAgain: new Set(["b"]) })).toEqual(["b"]);
  });
  it("are named in the words", () => {
    // The Golf Product Lead's sentence, word for word (ruling 2b, 13 Dec 2026), then the way on for a round that was stopped.
    const RULED = "Finish Round 1 first. Round 2's cut counts Round 1's scores, and Round 1 is still open.";
    expect(finishFirstWords(["Round 1"], "Round 2", false)).toBe(RULED);
    expect(finishFirstWords(["Round 1"], "Round 2", true)).toBe(`${RULED} If Round 1 will not count, clear its scores on Score entry instead, then finish Round 2.`);
    expect(finishFirstWords(["Round 1", "Round 2"], "Round 3", true)).toBe(
      "Finish Round 1 and Round 2 first. Round 3's cut counts their scores, and they are still open. " +
      "If one of them will not count, clear its scores on Score entry instead, then finish Round 3.",
    );
  });
});

describe("a cut held against the cards", () => {
  it("in, out and staying: a blank card goes, one with a score stays and is named", () => {
    const blank = JSON.stringify([null, null]);
    const started = JSON.stringify([4, null]);
    const step = cutAgainst({ through: new Set(["a", "b"]), undecided: [{ playerIds: ["t"] }] }, [
      { playerId: "a", strokes: started }, { playerId: "x", strokes: blank }, { playerId: "y", strokes: started }, { playerId: "t", strokes: blank },
    ]);
    expect(step).toEqual({ comeIn: ["b"], goOut: ["x"], stay: ["y"], level: ["t"] });
    expect(cardsThatStay([], "Round 2")).toBe("");
    expect(cardsThatStay(["zz y", "zz z"], "Round 2")).toBe(
      "zz y and zz z are outside the cut and stay in Round 2, because those cards already have scores. To take them out, clear the cards on Score entry, then make the cut again.",
    );
  });
  it("the refusal does not ask for a round already finished to be closed", () => {
    const one = { awaitingApproval: 1, notReturned: 0, disputed: 0, total: 1 };
    expect(cutBlockedSentence(one, "Round 1", true)).toBe("1 card needs your approval. The cut is made on Round 1's cards, so every card in it has to be final first.");
  });
});

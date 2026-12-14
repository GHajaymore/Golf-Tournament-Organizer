import { describe, expect, it } from "vitest";
import { overallRounds, ownRoundHeading, roundNotices, roundsWords, totalNote } from "../overall-rounds";
import { carryAfterRound } from "@/lib/format-chain";

/**
 * THE WORDS OF RULINGS 1 AND 2 (13 Dec 2026), as they were written, and the one event that keeps what it published.
 * Which rounds count is swept in `matrix.test.ts`; the figures are in `totals-over-several-rounds.test.ts`.
 */
const r = (n: number, format: string, scoringBasis = "net", type = "Stroke Play Round") => ({ id: `r${n}`, position: n, type, format, scoringBasis, cutEnabled: false });
const toPlay = () => ({ over: false, played: false });
const told = (...stages: ReturnType<typeof r>[]) => {
  const o = overallRounds(stages, "corrected", toPlay);
  return { note: totalNote(stages, o, false), notices: Object.fromEntries(roundNotices(stages, o)) };
};
const S = "Stableford";
const M = "Stroke Play";

describe("what the organizer and the player are told where rounds differ", () => {
  it("three Stableford rounds and a medal", () => {
    const { note, notices } = told(r(1, S), r(2, S), r(3, S), r(4, M));
    expect(notices).toEqual({
      r4: "Round 4 is Medal (net). The other rounds are Stableford, and points and strokes cannot be added. Round 4 will have its own result and will not count in the total. To count it, score it the same way as the others.",
    });
    expect(note).toBe("Total of Rounds 1 to 3 (Stableford). Round 4 (Medal, net) has its own result.");
  });

  it("level: the earliest round's way", () => {
    expect(told(r(1, S), r(2, M)).notices).toEqual({
      r2: "Round 1 is Stableford and Round 2 is Medal (net). They cannot be added. The overall result will be Round 1's. Round 2 will have its own result.",
    });
  });

  it("a gross round among net ones counts in the total, on net", () => {
    const { note, notices } = told(r(1, M), r(2, M), r(3, M, "gross"));
    expect(notices).toEqual({
      r3: "Round 3 is gross. The total is net, as most rounds are. Round 3 counts in the total on each player's net score, and its own result is gross.",
    });
    expect(note).toBe("Total of Rounds 1 to 3 (Medal, net). Round 3 counts in it on each player's net score, and its own result is gross.");
  });

  it("a round set to both takes the total's basis and is owed no word", () => {
    expect(told(r(1, M), r(2, M, "both"))).toEqual({ note: "", notices: {} });
    expect(overallRounds([r(1, M, "both"), r(2, M, "gross")], "corrected", toPlay).basis).toBe("gross");
  });

  it("CONTROL: rounds all scored one way, or one round alone, say nothing", () => {
    expect(told(r(1, M), r(2, M), r(3, M))).toEqual({ note: "", notices: {} });
    expect(told(r(1, S))).toEqual({ note: "", notices: {} });
  });

  it("a round of matches is in the table of match points and neither counts nor stands apart here", () => {
    const o = overallRounds([r(1, M), r(2, "Match Play", "net", "Round Robin")], "corrected", toPlay);
    expect([o.counting.map((s) => s.id), o.alone, o.differ]).toEqual([["r1"], [], false]);
  });

  it("an event completed before the line has no such answer, so its board stays as published", () => {
    expect(overallRounds([r(1, S), r(2, M)], "as-published", toPlay)).toMatchObject({ counting: [], lead: null, differ: false });
  });

  it("a cut into a final scored another way, on the round it is made into and under the board (A1)", () => {
    const words = "Rounds 1 and 2 (Stableford) decide who makes the cut. Round 3 (Medal, net) decides the event.";
    expect(told(r(1, S), r(2, S), { ...r(3, M), cutEnabled: true })).toEqual({ note: words, notices: { r3: words } });
    // CONTROL: no cut, and most rounds decide; a cut into a round scored the same way says nothing at all.
    expect(told(r(1, S), r(2, S), r(3, M)).note).toBe("Total of Rounds 1 and 2 (Stableford). Round 3 (Medal, net) has its own result.");
    expect(told(r(1, S), r(2, S), { ...r(3, S), cutEnabled: true })).toEqual({ note: "", notices: {} });
  });

  it("until a round of the total has a card, what will make it and what has been played (A1-b)", () => {
    const weeks = [r(1, S), r(2, S), r(3, M), r(4, M), r(5, M)];
    const o = overallRounds(weeks, "corrected", (s) => ({ over: s.position < 3, played: s.position < 3 }));
    expect(totalNote(weeks, o, true)).toBe("Weeks 3 to 5 (Medal, net) will make the season total. Weeks 1 and 2 (Stableford) have their own result.");
    expect(o.soFar?.counting.map((s) => s.id)).toEqual(["r1", "r2"]);
    // The first medal card in: the total has begun, and the sentence is the usual one.
    const begun = overallRounds(weeks, "corrected", (s) => ({ over: s.position < 3, played: s.position < 4 }));
    expect([begun.soFar, totalNote(weeks, begun, true)]).toEqual([null, "Total of Rounds 3 to 5 (Medal, net). Round 1 (Stableford) and Round 2 (Stableford) have their own results."]);
  });

  it("the heading of a round in play that is not in the total (A2)", () => {
    expect(ownRoundHeading([r(1, S), r(2, S), r(3, S), r(4, M)], r(4, M), "total")).toBe("Round 4, Medal (net). Own result, not in the total.");
    expect(ownRoundHeading([r(1, S), r(2, M)], r(2, M), "cup"), "beside a team cup").toBe("Round 2, Medal (net). Own result, not in the cup.");
  });

  it("names rounds as a person would", () => {
    const all = [1, 2, 3, 4].map((n) => r(n, S));
    const pick = (...ns: number[]) => roundsWords(all, all.filter((s) => ns.includes(s.position)));
    expect([pick(1), pick(1, 3), pick(1, 2, 3), pick(1, 2, 4)]).toEqual(["Round 1", "Rounds 1 and 3", "Rounds 1 to 3", "Rounds 1, 2 and 4"]);
  });
});

/**
 * F8: "CARRY 50% INTO ROUND 2" IS STORED ON ROUND 2, AND IS ROUND 1'S PLAYERS' BUSINESS. The sheet read the round being
 * played's own setting: nothing on the first day, and on the second a promise about points that had already come in.
 */
describe("the points a round hands on", () => {
  const rr = (n: number, carry = 0, format = "Match Play") => ({ ...r(n, format, "net", "Round Robin"), carryForwardEnabled: carry > 0, carryForwardPct: carry });
  const medal = { ...r(2, M), carryForwardEnabled: true, carryForwardPct: 50 };

  it("is said on the round that feeds, and not on the one that is fed", () => {
    const rounds = [rr(1), rr(2, 50)];
    expect(carryAfterRound(rounds, "r1")).toEqual({ pct: 50, into: null });
    expect(carryAfterRound(rounds, "r2")).toBeNull();
  });

  it("passes over a medal between two round robins, and names the round", () => {
    expect(carryAfterRound([rr(1), medal, rr(3, 80)], "r1")).toEqual({ pct: 80, into: "Round 3" });
    expect(carryAfterRound([rr(1), medal, rr(3, 80)], "r2")).toBeNull();
  });

  it("CONTROL: nothing where the next round starts fresh, or counts another unit, as the table does", () => {
    expect(carryAfterRound([rr(1), rr(2)], "r1")).toBeNull();
    expect(carryAfterRound([rr(1), medal], "r1")).toBeNull();
    expect(carryAfterRound([rr(1), rr(2, 50, "Skins")], "r1")).toBeNull();
  });
});

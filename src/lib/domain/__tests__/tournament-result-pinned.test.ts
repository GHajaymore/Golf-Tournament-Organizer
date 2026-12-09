/**
 * `tournament-result.ts` pinned for the mutation run (2026-12-08, slice 3). Tests only.
 *
 * The day as a member reads it afterwards: one sentence per round in that round's
 * own words, a tie shared and never broken, a halved match a result of its own,
 * and a card round "unofficial" until the committee closes it. Names are invented.
 *
 * SURVIVORS NAMED EQUIVALENT (Stryker, 2026-12-08; 150 mutants):
 *  - L75 `names.length === 0` returning "" (becoming `false`, or the "" becoming a string): `winnersLine`
 *    returns "No result" for no named winner before it ever calls `joinNames`, so the guard is never hit.
 *  - L104 `round.kind === "stroke" ? unit : ""` becoming `true`: a team round has no `unit` in its type, so
 *    `round.unit` is undefined and falls to "" either way.
 *  - L130 `case "pending":` becoming `case "":` : the `default:` beside it answers a pending round.
 * One FINDING is pinned with `it.fails` below (a winner of only spaces).
 */
import { describe, it, expect } from "vitest";
import { resultSummary, tournamentResult, type OutingLine, type RoundOutcome } from "../tournament-result";

const one = (r: RoundOutcome) => tournamentResult([r])[0];

describe("a stroke round", () => {
  it("names the winner and the score, with the unit after it", () => {
    expect(one({ kind: "stroke", label: "Medal", winners: [{ name: "Zzann", score: "71" }], unit: "net" })).toEqual({
      label: "Medal",
      result: "Zzann · 71 net",
      settled: true,
    });
  });
  it("prints no unit when there is none, and no score when the format has none", () => {
    expect(one({ kind: "stroke", label: "Medal", winners: [{ name: "Zzann", score: "71" }] }).result).toBe("Zzann · 71");
    expect(one({ kind: "stroke", label: "Medal", winners: [{ name: "Zzann" }], unit: "net" }).result).toBe("Zzann");
    expect(one({ kind: "stroke", label: "Medal", winners: [{ name: "Zzann", score: "   " }], unit: "net" }).result).toBe("Zzann");
  });
  it("trims the score", () => {
    expect(one({ kind: "stroke", label: "M", winners: [{ name: "Zzann", score: " 38 pts " }] }).result).toBe("Zzann · 38 pts");
  });
  it("a tie is shared: 'Tied:' and the score once", () => {
    expect(
      one({
        kind: "stroke",
        label: "Medal",
        winners: [
          { name: "Zzann", score: "70" },
          { name: "Zzbo", score: "70" },
        ],
        unit: "net",
      }).result,
    ).toBe("Tied: Zzann and Zzbo · 70 net");
    expect(
      one({
        kind: "stroke",
        label: "Medal",
        winners: [{ name: "Zzann", score: "70" }, { name: "Zzbo" }, { name: "Zzcy" }],
      }).result,
    ).toBe("Tied: Zzann, Zzbo and Zzcy · 70");
  });
  it("a blank winner is nobody: skipped in a list, 'No result' when all are blank or none", () => {
    expect(one({ kind: "stroke", label: "M", winners: [{ name: "  " }, { name: "Zzann", score: "70" }] }).result).toBe("Zzann · 70");
    expect(one({ kind: "stroke", label: "M", winners: [{ name: "  " }] })).toEqual({ label: "M", result: "No result", settled: false });
    expect(one({ kind: "stroke", label: "M", winners: [] })).toEqual({ label: "M", result: "No result", settled: false });
  });
  it("the score of a tie is the first NAMED winner's", () => {
    expect(
      one({ kind: "stroke", label: "M", winners: [{ name: "", score: "99" }, { name: "Zzann", score: "70" }, { name: "Zzbo", score: "70" }] })
        .result,
    ).toBe("Tied: Zzann and Zzbo · 70");
  });
  it("all in but not closed is unofficial: still named, not settled, and says so", () => {
    expect(
      one({ kind: "stroke", label: "Medal", winners: [{ name: "Zzann", score: "71" }], unit: "net", unofficial: true }),
    ).toEqual({ label: "Medal", result: "Zzann · 71 net · unofficial", settled: false, unofficial: true });
  });
  it("unofficial with nobody named is just no result, not unofficial", () => {
    expect(one({ kind: "stroke", label: "M", winners: [], unofficial: true })).toEqual({ label: "M", result: "No result", settled: false });
  });
  it("unofficial with only a blank name is no result too", () => {
    expect(one({ kind: "stroke", label: "M", winners: [{ name: "   " }], unofficial: true })).toEqual({
      label: "M",
      result: "No result",
      settled: false,
    });
  });
  it("unofficial: false is settled", () => {
    expect(one({ kind: "stroke", label: "M", winners: [{ name: "Zzann" }], unofficial: false })).toEqual({
      label: "M",
      result: "Zzann",
      settled: true,
    });
  });
});

describe("a team round", () => {
  it("names the side, and never prints a unit", () => {
    expect(one({ kind: "team", label: "Scramble", winners: [{ name: "Zzteam red", score: "−6" }] })).toEqual({
      label: "Scramble",
      result: "Zzteam red · −6",
      settled: true,
    });
  });
  it("shares a tie, and is unofficial until closed", () => {
    expect(
      one({ kind: "team", label: "S", winners: [{ name: "Zzred", score: "−6" }, { name: "Zzblue", score: "−6" }], unofficial: true }),
    ).toEqual({ label: "S", result: "Tied: Zzred and Zzblue · −6 · unofficial", settled: false, unofficial: true });
  });
  it("no side named is no result", () => {
    expect(one({ kind: "team", label: "S", winners: [{ name: "" }] })).toEqual({ label: "S", result: "No result", settled: false });
  });
});

describe("a match", () => {
  it("is 'winner beat loser margin', and settled", () => {
    expect(one({ kind: "match", label: "Final", winner: "Zzann", loser: "Zzbo", margin: "5&4" })).toEqual({
      label: "Final",
      result: "Zzann beat Zzbo 5&4",
      settled: true,
    });
  });
  it("loses a trailing space when there is no margin", () => {
    expect(one({ kind: "match", label: "F", winner: "Zzann", loser: "Zzbo", margin: "" }).result).toBe("Zzann beat Zzbo");
  });
  it("halved is a sentence of its own, however the word is cased", () => {
    for (const margin of ["Halved", "halved", "HALVED"]) {
      expect(one({ kind: "match", label: "F", winner: "Zzann", loser: "Zzbo", margin })).toEqual({
        label: "F",
        result: "Zzann and Zzbo — halved",
        settled: true,
      });
    }
  });
  it("no winner named is halved too, naming both sides", () => {
    expect(one({ kind: "match", label: "F", winner: "", loser: "Zzbo", margin: "A/S" }).result).toBe("Both sides and Zzbo — halved");
  });
  it("a winner of only spaces is still read as halved, not as somebody who beat the loser", () => {
    // today's wording, pinned: the leading space is trimmed away
    expect(one({ kind: "match", label: "F", winner: "  ", loser: "Zzbo", margin: "A/S" }).result).toBe("and Zzbo — halved");
  });
  // FINDING (report, not fixed): `halved` is decided on the TRIMMED winner but the sentence falls back to
  // "Both sides" only on the untrimmed one, so a winner of spaces prints "and Zzbo — halved".
  it.fails("a winner of only spaces reads as no winner: 'Both sides and Zzbo — halved'", () => {
    expect(one({ kind: "match", label: "F", winner: "  ", loser: "Zzbo", margin: "A/S" }).result).toBe("Both sides and Zzbo — halved");
  });
  // Pinned as it reads today: with no loser the sentence doubles the word ("Halved — halved").
  it("a halved match with no loser named reads 'Halved — halved' (today's wording)", () => {
    expect(one({ kind: "match", label: "F", winner: "Zzann", loser: "", margin: "Halved" }).result).toBe("Halved — halved");
    expect(one({ kind: "match", label: "F", winner: "", loser: "", margin: "A/S" }).result).toBe("Halved — halved");
    expect(one({ kind: "match", label: "F", winner: "Zzann", loser: "  ", margin: "Halved" }).result).toBe("Halved — halved");
  });
  it("a margin that merely contains 'halved' is not halved", () => {
    expect(one({ kind: "match", label: "F", winner: "Zzann", loser: "Zzbo", margin: "halved at 19" }).result).toBe(
      "Zzann beat Zzbo halved at 19",
    );
  });
});

describe("a round scored by hand", () => {
  it("says what the committee posted, trimmed, and is settled", () => {
    expect(one({ kind: "manual", label: "Hand", note: "  Zzann won on the card  " })).toEqual({
      label: "Hand",
      result: "Zzann won on the card",
      settled: true,
    });
  });
  it("with nothing posted it waits on the committee", () => {
    for (const note of ["", "   "]) {
      expect(one({ kind: "manual", label: "Hand", note })).toEqual({
        label: "Hand",
        result: "Scored by hand — with the committee",
        settled: false,
      });
    }
  });
});

describe("a round nothing has settled", () => {
  it("says so, or says the note", () => {
    expect(one({ kind: "pending", label: "R3" })).toEqual({ label: "R3", result: "Not settled yet", settled: false });
    expect(one({ kind: "pending", label: "R3", note: "  Rain delay  " })).toEqual({ label: "R3", result: "Rain delay", settled: false });
    expect(one({ kind: "pending", label: "R3", note: "  " }).result).toBe("Not settled yet");
  });
});

describe("a whole day", () => {
  it("keeps the order the rounds were played in", () => {
    const lines = tournamentResult([
      { kind: "pending", label: "Z-last-alphabetically" },
      { kind: "manual", label: "A-first-alphabetically", note: "x" },
    ]);
    expect(lines.map((l) => l.label)).toEqual(["Z-last-alphabetically", "A-first-alphabetically"]);
  });
  it("an empty day has no lines", () => {
    expect(tournamentResult([])).toEqual([]);
  });
});

describe("the one line for the day", () => {
  const settled: OutingLine = { label: "s", result: "r", settled: true };
  const open: OutingLine = { label: "o", result: "r", settled: false };
  const allIn: OutingLine = { label: "u", result: "r", settled: false, unofficial: true };

  it("nothing played yet", () => {
    expect(resultSummary([])).toBe("Nothing played yet");
  });
  it("counts rounds, singular and plural", () => {
    expect(resultSummary([settled])).toBe("1 round · all settled");
    expect(resultSummary([settled, settled])).toBe("2 rounds · all settled");
    expect(resultSummary([open])).toBe("1 round · nothing settled yet");
    expect(resultSummary([open, open, open])).toBe("3 rounds · nothing settled yet");
  });
  it("counts what is settled when some are", () => {
    expect(resultSummary([settled, open, open])).toBe("3 rounds · 1 settled");
    expect(resultSummary([settled, settled, open])).toBe("3 rounds · 2 settled");
  });
  it("names the rounds all in and awaiting the committee", () => {
    expect(resultSummary([allIn])).toBe("1 round · 1 all in, unofficial");
    expect(resultSummary([allIn, allIn, open])).toBe("3 rounds · 2 all in, unofficial");
    expect(resultSummary([settled, allIn])).toBe("2 rounds · 1 settled · 1 all in, unofficial");
    expect(resultSummary([settled, allIn, open])).toBe("3 rounds · 1 settled · 1 all in, unofficial");
  });
  it("an unofficial line is never counted as settled", () => {
    expect(resultSummary([allIn, allIn])).toBe("2 rounds · 2 all in, unofficial");
  });
});

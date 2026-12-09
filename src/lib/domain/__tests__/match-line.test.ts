import { describe, it, expect } from "vitest";
import { matchLine, storedMatchLine } from "../match-line";
import { readSource } from "../../__tests__/source";
import type { HoleResult } from "../types";

/**
 * A one-off match's summary in golf's words. Cards are built from the Rules of
 * Golf, not from what the code returns: a match ends when one side is up by
 * more holes than remain (Rule 3.2a(3)), and "N&M" is N up with M to play.
 */
const card = (played: string, total = 18): HoleResult[] => {
  const holes: HoleResult[] = new Array(total).fill(null);
  [...played].forEach((c, i) => (holes[i] = c as HoleResult));
  return holes;
};
const line = (played: string, forfeitedBy = "") =>
  matchLine({ aId: "p-ann", bId: "p-bob", aName: "Ann", bName: "Bob", holes: card(played), forfeitedBy });

describe("matchLine", () => {
  it("says the match has not started on an empty card", () => {
    expect(line("")).toBe("Not started — no holes on the card yet");
  });

  it("names the leader and the holes played while it is live", () => {
    expect(line("AAH")).toBe("Ann 2 up through 3");
    expect(line("BHH")).toBe("Bob 1 up through 3");
    expect(line("AB")).toBe("All square through 2");
  });

  it("names the winner and the margin once it is closed out — 7&6", () => {
    // Bob wins seven of the first twelve and halves five: 7 up with 6 to play.
    expect(line("BBHBHBHBHBHB")).toBe("Bob won 7&6");
  });

  it("names a win on the last hole as N UP, and a halved match as halved", () => {
    expect(line("AHHHHHHHHHHHHHHHHH")).toBe("Ann won 1 UP");
    expect(line("ABHHHHHHHHHHHHHHHH")).toBe("Halved — all square after 18");
  });

  it("names a concession for what it is, whatever the card says — keyed on the PLAYER ID forfeitMatch stores", () => {
    expect(line("AAA", "p-bob")).toBe("Ann won — Bob conceded");
    expect(line("", "p-ann")).toBe("Bob won — Ann conceded");
    // A side letter is not what is stored, and an id from some other match is
    // not a concession here: the card decides.
    expect(line("AAH", "B")).toBe("Ann 2 up through 3");
    expect(line("AAH", "p-someone-else")).toBe("Ann 2 up through 3");
  });

  it("is what a casual match's summary shows — singles fed the stored forfeit, a four-ball its sides' names", () => {
    // Read by the casual round's one screen since 2026-10-06 (it was the
    // dashboard's): the summary in `casual-round.ts`, printed by the screen.
    const summary = readSource("src", "lib", "services", "casual-round.ts");
    expect(summary).toContain("if (!isMatchRound) return null;");
    expect(summary).toContain("forfeitedBy: oneMatch.forfeitedBy ?? \"\"");
    expect(summary).toContain("aName: sideNames!.get(oneMatch.teamAId)");
    expect(readSource("src", "components", "CasualRoundScreen.tsx")).toContain("{standing.matchLine ? (");
  });

  it("names two sides the same way it names two players", () => {
    const holes = card("BHBHBHHHBHHBB");
    // Side B: six up with five to play after thirteen — Rule 3.2a(3).
    expect(matchLine({ aId: "t-a", bId: "t-b", aName: "Walker & Partner", bName: "Third & Fourth", holes })).toBe(
      "Third & Fourth won 6&5",
    );
  });
});

describe("a stored match said in a line, for Score entry (2026-10-17)", () => {
  // Kept hole by hole on a round code: "A" won the first two of a nine.
  const nine = (results: HoleResult[]) => JSON.stringify([...results, ...new Array(9 - results.length).fill(null)]);
  it("says the standing with holes to play, so a back nine needs no hole numbers", () => {
    expect(storedMatchLine(nine(["A", "A"]), "Blues", "Whites")).toBe("Blues 2 up with 7 to play");
    expect(storedMatchLine(nine(["A", "B", "H"]), "Blues", "Whites")).toBe("All square with 6 to play");
  });
  it("says the result once it is decided: five up with four to play over a nine is 5&4", () => {
    expect(storedMatchLine(nine(["A", "A", "A", "A", "A"]), "Blues", "Whites")).toBe("Blues 5&4");
  });
  it("says nothing when nothing is kept, or the column is junk", () => {
    expect(storedMatchLine(nine([]), "Blues", "Whites")).toBe("");
    expect(storedMatchLine("", "Blues", "Whites")).toBe("");
    expect(storedMatchLine("{}", "Blues", "Whites")).toBe("");
  });
});

describe("QS5: the casual line follows the round's all-square rule", () => {
  const holes = [..."BBBAAHHHH" + "AAABBHHHH"] as HoleResult[];
  const tiebreak = { sequence: ["last-9" as const], strokeIndex: [] as number[] };
  const base = { aId: "a", bId: "b", aName: "Ann", bName: "Bea", holes };

  it("names who the countback gave it to", () => {
    expect(matchLine({ ...base, tiebreak })).toBe("Ann won on the countback (last 9 holes: 3–2)");
  });
  it("says Halved when there is no rule", () => {
    expect(matchLine(base)).toBe("Halved — all square after 18");
    expect(matchLine({ ...base, tiebreak: { sequence: [], strokeIndex: [] } })).toBe("Halved — all square after 18");
  });
  it("leaves a match won outright alone", () => {
    expect(matchLine({ ...base, holes: [..."AAAAAAAAAA"].concat(Array(8).fill(null)) as HoleResult[], tiebreak })).toBe("Ann won 10&8");
  });
});

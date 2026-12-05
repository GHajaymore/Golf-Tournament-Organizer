import { describe, it, expect } from "vitest";
import { readSource } from "../../__tests__/source";
import { PROVISIONAL_WORDS, THIRD_PLACE_LEVEL_WORDS, flightHeadingWords, flightOrderWords, levelAtTheLine, levelAtTheLineWords, thirdPlaceWords } from "../bracket-board-words";

/** The Golf Pro's rulings B150-GP and B150-D3b, as the words a golfer reads. */

const pairing = { a: "Alder Quayle", b: "Cedar Quayle" };
const STAFF_WORDS = /Score entry|Rounds & formats|Tee times|Make the play-off|set-up|hole at a time|enter that player/i;

describe("the third place, in a player's words (B150-D3b)", () => {
  const player = { isStaff: false, makeOn: "Tee times & draw" };

  it("never names a screen: not before it is made, not once it is made, not while it is under way", () => {
    for (const card of [null, { state: "to-play" as const, winnerName: "", loserName: "", margin: "" }, { state: "under-way" as const, winnerName: "", loserName: "", margin: "" }]) {
      for (const made of [false, true]) {
        const w = thirdPlaceWords({ pairing, made, card }, player);
        expect([w.pairing, ...w.lines].join(" "), JSON.stringify({ made, card })).not.toMatch(STAFF_WORDS);
      }
    }
  });

  it("says who plays, that it is to be played, and then who won and who is third", () => {
    expect(thirdPlaceWords({ pairing, made: false, card: null }, player)).toEqual({ pairing: "Alder Quayle v Cedar Quayle", lines: ["Play-off for third, to be played."] });
    expect(thirdPlaceWords({ pairing, made: true, card: { state: "under-way", winnerName: "", loserName: "", margin: "" } }, player).lines).toEqual(["Play-off for third, under way."]);
    expect(thirdPlaceWords({ pairing, made: true, card: { state: "decided", winnerName: "Cedar Quayle", loserName: "Alder Quayle", margin: "" } }, player)).toEqual({
      pairing: "Cedar Quayle beat Alder Quayle",
      lines: ["Third: Cedar Quayle."],
    });
  });

  it("before both semi-finals are decided, says only who will play off", () => {
    expect(thirdPlaceWords({ pairing: null, made: false, card: null }, player)).toEqual({
      pairing: "The two beaten semi-finalists",
      lines: ["They play off for third once both semi-finals have a winner."],
    });
  });
});

describe("the third place, with its margin (B150-D3b: \"[Winner] beat [Loser] [margin]\")", () => {
  it("prints the margin after the beaten player's name, to a player and to staff alike", () => {
    const decided = { state: "decided" as const, winnerName: "Cedar Quayle", loserName: "Alder Quayle", margin: " 3&2" };
    for (const who of [{ isStaff: false, makeOn: "" }, { isStaff: true, makeOn: "Tee times & draw" }]) {
      expect(thirdPlaceWords({ pairing, made: true, card: decided }, who)).toEqual({ pairing: "Cedar Quayle beat Alder Quayle 3&2", lines: ["Third: Cedar Quayle."] });
    }
    expect(thirdPlaceWords({ pairing, made: true, card: { ...decided, margin: " by concession" } }, { isStaff: false, makeOn: "" }).pairing).toBe(
      "Cedar Quayle beat Alder Quayle by concession",
    );
  });
});

describe("a flight's order and its byes, in the staff note (a draw by lot is never called seeded)", () => {
  it("says the order and the byes are the lot's when the flights were divided at random", () => {
    const lot = flightOrderWords(true);
    expect(lot).toMatch(/the order is the lot's/);
    expect(lot).toMatch(/the byes fall by lot/);
    expect(lot).not.toMatch(/seed/i);
  });

  it("CONTROL: seeded flights still give their byes to the top seeds", () => {
    expect(flightOrderWords(false)).toMatch(/seeded in order/);
    expect(flightOrderWords(false)).toMatch(/top seeds get byes/);
  });

  it("is the one sentence the Bracket draws, asked with the loader's by-lot answer, never a copy of it", () => {
    const view = readSource("src", "components", "boards", "BracketView.tsx");
    expect(view).toMatch(/flightOrderWords\(view\.byLot\)/);
    expect(view).not.toMatch(/top seeds get byes|Inside a flight/);
    // The loader's answer is the one `drawsSeeded` asks, so the note and the seed numbers cannot disagree.
    expect(readSource("src", "lib", "services", "bracket-view.ts")).toMatch(/byLot: drawnByLot\(mode, /);
  });
});

describe("the line under a flighted knockout's heading says how the flights were divided (ruling G3-words, 5 Dec)", () => {
  it("gives each criterion its own words", () => {
    expect(flightHeadingWords("flights", "handicap")).toBe("Each flight is its own knockout, seeded on handicap.");
    expect(flightHeadingWords("flights", "flights")).toBe("Each flight is its own knockout, seeded on handicap.");
    expect(flightHeadingWords("flights", "qualifying")).toBe("Each flight is its own knockout, seeded on qualifying.");
    expect(flightHeadingWords("flights", "random")).toBe("Each flight is its own knockout, drawn by lot.");
  });

  it("CONTROL: only a division at random says lot, and outside flights there is no flight line", () => {
    for (const c of ["handicap", "flights", "qualifying", null]) expect(flightHeadingWords("flights", c)).not.toMatch(/lot/);
    for (const mode of ["single", "split", "plate"] as const) expect(flightHeadingWords(mode, "random")).toBe("");
  });

  it("is asked of the criterion by both mounts, and the Bracket no longer asks whether any draw shows seed numbers", () => {
    const client = readSource("src", "components", "BracketClient.tsx");
    expect(client).not.toMatch(/seeded\.every/);
    expect(client).not.toMatch(/Each flight is its own knockout/);
    expect(readSource("src", "lib", "domain", "bracket-board-words.ts")).toMatch(/drawnByLot\(mode, criterion\)/);
    expect(readSource("src", "lib", "services", "bracket-view.ts")).toMatch(/flightHeading: flightHeadingWords\(mode, /);
    expect(readSource("src", "app", "(app)", "leaderboard", "default-board.tsx")).toMatch(/flightHeading=\{flightHeadingWords\(mode, /);
  });
});

describe("the third place, in staff's words", () => {
  it("names the screen to make it on and the one to enter it on, and still says who finished third", () => {
    const staff = { isStaff: true, makeOn: "Tee times & draw" };
    expect(thirdPlaceWords({ pairing, made: false, card: null }, staff).lines).toEqual(["Make the play-off on Tee times & draw, then enter its result on Score entry.", THIRD_PLACE_LEVEL_WORDS]);
    expect(thirdPlaceWords({ pairing, made: true, card: { state: "to-play", winnerName: "", loserName: "", margin: "" } }, staff).lines).toEqual(["The play-off is made. Its result goes in on Score entry.", THIRD_PLACE_LEVEL_WORDS]);
    expect(thirdPlaceWords({ pairing, made: true, card: { state: "decided", winnerName: "Cedar Quayle", loserName: "Alder Quayle", margin: "" } }, staff).lines).toEqual(["Third: Cedar Quayle."]);
  });
});

describe("a tie for the last qualifying place (B150-GP G2)", () => {
  const rows = (ranks: number[]) => ranks.map((rank, i) => ({ name: `P${i + 1}`, rank }));

  it("names everybody who shares the place at the line, and nobody when the line falls between two places", () => {
    expect(levelAtTheLine(rows([1, 2, 3, 3, 5]), 3)).toEqual(["P3", "P4"]);
    expect(levelAtTheLine(rows([1, 2, 3, 3, 3, 6]), 3)).toEqual(["P3", "P4", "P5"]);
    expect(levelAtTheLine(rows([1, 2, 3, 4, 5]), 3)).toEqual([]);
    expect(levelAtTheLine(rows([1, 2, 2, 4]), 3)).toEqual([]);
    // Rank 0 is no place at all (no card): two unplaced players are not level.
    expect(levelAtTheLine(rows([1, 2, 0, 0]), 3)).toEqual([]);
    // Everybody goes through, or nobody is asked for: no line to be level at.
    expect(levelAtTheLine(rows([1, 2, 3]), 3)).toEqual([]);
    expect(levelAtTheLine(rows([1, 1]), 0)).toEqual([]);
  });

  it("is said in words that name neither as through", () => {
    const [said] = levelAtTheLineWords([["Alder Quayle", "Cedar Quayle"]]);
    expect(said).toContain("Alder Quayle, Cedar Quayle are level for the last qualifying place");
    expect(said).toContain("Neither is through until the tie is settled");
    expect(levelAtTheLineWords([[], ["Solo"]])).toEqual([]);
  });
});

describe("a draw made from part of the qualifying", () => {
  it("says it changes with every score", () => {
    expect(PROVISIONAL_WORDS).toMatch(/Provisional: qualifying is still being played/);
    expect(PROVISIONAL_WORDS).toMatch(/changes with every score/);
  });
});

describe("the level play-off, in staff's words only (R11 gate)", () => {
  const staff = { isStaff: true, makeOn: "Tee times & draw" };
  const player = { isStaff: false, makeOn: "Tee times & draw" };

  it("tells staff a level play-off goes on a hole at a time to a winner, never to a half", () => {
    expect(THIRD_PLACE_LEVEL_WORDS).toMatch(/level after the last hole/);
    expect(THIRD_PLACE_LEVEL_WORDS).toMatch(/a hole at a time, until one player wins/);
    expect(THIRD_PLACE_LEVEL_WORDS).not.toMatch(/halved|half/i);
  });

  it("is said before and after the play-off is made, and not once it is decided", () => {
    const decided = { state: "decided" as const, winnerName: "Cedar Quayle", loserName: "Alder Quayle", margin: "" };
    expect(thirdPlaceWords({ pairing, made: false, card: null }, staff).lines).toContain(THIRD_PLACE_LEVEL_WORDS);
    expect(thirdPlaceWords({ pairing, made: true, card: null }, staff).lines).toContain(THIRD_PLACE_LEVEL_WORDS);
    expect(thirdPlaceWords({ pairing, made: true, card: decided }, staff).lines).not.toContain(THIRD_PLACE_LEVEL_WORDS);
  });

  it("never reaches a player, in any state", () => {
    const states = [null, { state: "to-play" as const, winnerName: "", loserName: "", margin: "" }, { state: "under-way" as const, winnerName: "", loserName: "", margin: "" }, { state: "decided" as const, winnerName: "Cedar Quayle", loserName: "Alder Quayle", margin: "" }];
    for (const card of states) {
      for (const made of [false, true]) {
        for (const p of [pairing, null]) {
          const w = thirdPlaceWords({ pairing: p, made, card }, player);
          expect([w.pairing, ...w.lines].join(" ")).not.toContain("a hole at a time");
        }
      }
    }
  });
});

import { describe, it, expect } from "vitest";
import { nassauIsDecided, playNassau } from "../nassau";
import { storedNineUnfinished } from "../league-meeting";
import { startHoleOfMatch, type TeeSheet } from "../tee-sheet";
import type { HoleResult } from "../types";

/**
 * A MATCH IS READ FROM THE HOLE ITS GROUP STARTED ON (Golf Product Lead, 12 Dec 2026).
 *
 * A club league goes off in a shotgun, so most of its four-balls do not start on the 1st. Rule 3.2a(3): a match is won
 * when a side leads by more holes than are LEFT TO PLAY, and which are left depends on where the match went off. The
 * tee sheet knows; `startHoleOfMatch` is the one reading of it, and `playNassau` reads its three matches in that
 * order. Cards are "A", "B", "H" a hole and "." a hole not played, hole 1 first.
 */

const card = (s: string): HoleResult[] => [...s].map((c) => (c === "A" || c === "B" || c === "H" ? c : null));

const sheet = (groups: [startHole: number, ids: string[]][]): TeeSheet => ({
  savedAt: "2026-12-10T18:00:00.000Z",
  startType: "shotgun",
  groups: groups.map(([startHole, playerIds], i) => ({ name: `Group ${i + 1}`, startHole, time: "5:30 PM", playerIds })),
});

describe("startHoleOfMatch", () => {
  const four = ["zz-a1", "zz-a2", "zz-b1", "zz-b2"];
  it("is the start of the group the match is drawn in", () => {
    expect(startHoleOfMatch(sheet([[1, ["zz-x"]], [14, four], [7, ["zz-y"]]]), four)).toBe(14);
  });
  it("is the 1st with no sheet, and for players no group holds", () => {
    expect(startHoleOfMatch(null, four)).toBe(1);
    expect(startHoleOfMatch(sheet([[14, ["zz-x"]]]), four)).toBe(1);
    expect(startHoleOfMatch(sheet([[14, four]]), [])).toBe(1);
  });
  it("is most of the match's group where a sheet changed by hand split it", () => {
    expect(startHoleOfMatch(sheet([[3, ["zz-a1"]], [12, ["zz-a2", "zz-b1", "zz-b2"]]]), four)).toBe(12);
    expect(startHoleOfMatch(sheet([[12, ["zz-a2", "zz-b1", "zz-b2"]], [3, ["zz-a1"]]]), four)).toBe(12);
  });
});

describe("playNassau from the hole the match started on", () => {
  const results = (holes: HoleResult[], start?: number) =>
    playNassau(holes, start).segments.map((s) => (s.result?.complete ? `${s.key} ${s.result.winner}` : `${s.key} live`));

  it("off the 10th: the back nine is played first, and the front nine is the one left live", () => {
    // A wins 10-15; 16-18 and 1-4 halved. Back: 5 up with four left on the 14th. Overall: 6 up with five left on the
    // 4th (6&5). Front: level, five of its holes to come.
    const walkedIn = card("HHHH....." + "AAAAAA" + "HHH");
    expect(results(walkedIn, 10)).toEqual(["front live", "back A", "overall A"]);
    expect(nassauIsDecided(walkedIn, 10)).toBe(false);
    // Played on: B wins the 5th to the 7th and takes the front 3&2.
    expect(results(card("HHHHBBB.." + "AAAAAA" + "HHH"), 10)).toEqual(["front B", "back A", "overall A"]);
    expect(nassauIsDecided(card("HHHHBBB.." + "AAAAAA" + "HHH"), 10)).toBe(true);
  });

  it("off the 14th: the back nine is 14 to 18 and then 10 to 13", () => {
    // A wins 14-18: 5 up with 10-13 to come, so the back nine is over before they reach the 1st. Front halved whole.
    expect(results(card("HHHHHHHHH" + "...." + "AAAAA"), 14)).toEqual(["front H", "back A", "overall A"]);
    // CONTROL: read from the 1st, the back nine's first hole is blank and neither it nor the eighteen is decided.
    expect(results(card("HHHHHHHHH" + "...." + "AAAAA"))).toEqual(["front H", "back live", "overall live"]);
  });

  it("from the 1st, and over nine holes, it is what it always was", () => {
    expect(results(card("AAAAA...." + "........."))).toEqual(["front A", "back live", "overall live"]);
    // Nine holes off the 5th: A wins 5-9, 5 up with 1-4 to come.
    expect(results(card("....AAAAA"), 5)).toEqual(["overall A"]);
  });
});

describe("a round being closed counts the nines it halves, whichever nine it is", () => {
  it("the front nine of a pair sent off the 10th", () => {
    const stored = JSON.stringify(card("HHHH....." + "AAAAAA" + "HHH"));
    expect(storedNineUnfinished(stored, 10)).toBe(true);
    expect(storedNineUnfinished(stored, 1), "CONTROL: read from the 1st the match is not over, so nothing would be halved").toBe(false);
    expect(storedNineUnfinished(JSON.stringify(card("HHHHBBB.." + "AAAAAA" + "HHH")), 10)).toBe(false);
    expect(storedNineUnfinished("not a card", 1)).toBe(false);
  });
});

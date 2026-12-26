import { describe, expect, it } from "vitest";
import { cupMatchState, cupTally } from "../domain/cup";
import { matchBetNets, nassauNets } from "../domain/derived-games";
import { marginToHoles, storedMatchStart } from "../domain/match";
import type { HoleResult } from "../domain/types";
import { roundMoneyFinality } from "@/lib/services/expenses";
import { AS_PLAYED } from "./match-endings";

/**
 * A MATCH THAT WENT OFF THE 10TH IS PAID ON THE GREEN IT WAS WON (12 Dec 2026).
 *
 * Worked by hand from Rule 3.2a(3), holes left to PLAY and not holes left on the card. Ann and Bea go off the 10th.
 * Ann wins 10, 11, 12, 13 and 14. 15 to 18 and 1 to 5 are halved. On the 5th green 14 holes are played, 4 are left
 * (6, 7, 8, 9) and Ann is 5 up: 5&4. $10 a side. Written on the card, holes 1 to 18: five halves, four blanks, five to
 * Ann, four halves.
 */
const card = (s: string): HoleResult[] => [...s].map((h) => (h === "." ? null : (h as HoleResult)));
const ON_THE_FIFTH = card("HHHHH....AAAAAHHHH");
/** They play on for pleasure and Bea wins the last four. Nothing after the 5th green counts. */
const PLAYED_ON = card("HHHHHBBBBAAAAAHHHH");
const bet = (holes: HoleResult[], startHole: number) => ({ matchId: "m", sideA: ["ann"], sideB: ["bea"], holes, startHole, ending: AS_PLAYED, stakeCents: 1000 });
const cents = (nets: { playerId: string; netCents: number }[], id: string) => nets.find((n) => n.playerId === id)?.netCents ?? 0;

const finality = (holes: HoleResult[], startHole: number, nassau = false) =>
  roundMoneyFinality({
    // Cards are signed in a tournament, so an entered card holds the money (`cardHoldsTheMoney`); none here is merely entered.
    cardsSigned: true,
    stageId: "s",
    holeCount: 18,
    cards: [],
    matches: [{ stageId: "s", holes: JSON.stringify(holes), startHole, scoreStatus: "confirmed" }],
    eventCompleted: false,
    nassau,
  });

describe("off the 10th, won 5&4 on the 5th green", () => {
  it("the match bet is owed there and then, and what they play after it changes nothing", () => {
    expect(cents(matchBetNets(bet(ON_THE_FIFTH, 10)), "ann")).toBe(1000);
    expect(cents(matchBetNets(bet(ON_THE_FIFTH, 10)), "bea")).toBe(-1000);
    expect(cents(matchBetNets(bet(PLAYED_ON, 10)), "ann")).toBe(1000);
    // The control: the same card from a group that went off the 1st has 6 to 9 blank in the middle and is not over.
    expect(matchBetNets(bet(ON_THE_FIFTH, 1))).toEqual([]);
  });

  it("the Nassau: the back nine and the match are Ann's; the front waits for 6 to 9, and Bea wins it", () => {
    expect(cents(nassauNets(bet(ON_THE_FIFTH, 10)), "ann")).toBe(2000);
    expect(cents(nassauNets(bet(PLAYED_ON, 10)), "ann")).toBe(1000);
  });

  it("the round's money is final with the match, and waits for the front nine where there is a Nassau", () => {
    expect(finality(ON_THE_FIFTH, 10)).toMatchObject({ matchesOver: 1, final: true });
    expect(finality(ON_THE_FIFTH, 1)).toMatchObject({ matchesOver: 0, final: false });
    expect(finality(ON_THE_FIFTH, 10, true).final).toBe(false);
    expect(finality(PLAYED_ON, 10, true).final).toBe(true);
  });

  it("a cup gives the point at 5&4, not at the 1 up the whole card adds up to", () => {
    const at = (holes: HoleResult[], startHole: number) => cupMatchState({ holes, startHole, conceded: null });
    expect(at(ON_THE_FIFTH, 10)).toMatchObject({ points: [1, 0], status: "final", label: "5&4" });
    expect(at(PLAYED_ON, 10).label).toBe("5&4");
    expect(at(PLAYED_ON, 1).label).toBe("1 UP");
    expect(cupTally([{ holes: ON_THE_FIFTH, startHole: 10, conceded: null }]).a).toBe(1);
  });

  it("a cup is dormie five on the 4th green, and over on the next one", () => {
    // Thirteen played (10 to 18, 1 to 4), five to play, five up. A win on the 5th instead of the half is 6&4.
    const at = (s: string) => cupMatchState({ holes: card(s), startHole: 10, conceded: null });
    expect(at("HHHH.....AAAAAHHHH")).toMatchObject({ points: [0, 0], status: "in-play", label: "Dormie 5", leader: "A" });
    expect(at("HHHHA....AAAAAHHHH")).toMatchObject({ points: [1, 0], status: "final", label: "6&4" });
    // 7&6 on the 3rd green: seven won from the 10th, then five halved.
    expect(at("HHH......AAAAAAAHH")).toMatchObject({ points: [1, 0], status: "final", label: "7&6" });
  });

  it("a cup off the 1st reads as it did, and a typed margin is itself from any tee", () => {
    const at = (holes: HoleResult[], startHole: number) => cupMatchState({ holes, startHole, conceded: null });
    expect(at(card("AAAAAHHHHHHHHH...."), 1)).toMatchObject({ points: [1, 0], status: "final", label: "5&4" });
    expect(at(card("AAAAAHHHHHHHH....."), 1)).toMatchObject({ points: [0, 0], label: "Dormie 5" });
    // A typed 3&2 is written out from the 1st whatever tee the group went off, and is read from there (`storedMatchStart`).
    const typed = marginToHoles("B", "3&2", 18);
    for (const tee of [1, 10]) {
      expect(at(typed, storedMatchStart(typed, tee)), `typed, off ${tee}`).toMatchObject({ points: [0, 1], status: "final", label: "3&2" });
    }
  });

  it("a cup says the last hole PLAYED: three holes in is the 12th, twelve holes in is the 3rd", () => {
    const thru = (s: string) => cupMatchState({ holes: card(s), startHole: 10, conceded: null }).label;
    expect(thru(".........AHH......")).toBe("1 UP thru 12");
    expect(thru("HHH......AHHHHHHHH")).toBe("1 UP thru 3");
  });
});

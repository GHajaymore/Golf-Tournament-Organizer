import { describe, expect, it } from "vitest";
import { matchBetNets, nassauNets } from "../derived-games";
import type { MatchEnding } from "../match-ending";
import { nassauStillOpen, nassauWithEndings } from "../nassau";
import { endingWith } from "@/lib/__tests__/match-endings";
import { concessionRefusal, marginToHoles } from "../match";
import type { HoleResult } from "../types";

/**
 * A MATCH THAT ENDS BEFORE ITS LAST HOLE PAYS ITS BET (M4, 12 Dec 2026). Worked from the Rules, $10 on the match, or $10 on
 * each leg of a Nassau, Ann (A) against Bea (B), and written as what Ann is up or down.
 *
 * Rule 3.2b(1): a player may concede the match before it is decided, and the other side wins it. So the conceder loses
 * every leg not yet decided, and keeps or loses a decided nine on its holes. The match itself cannot be conceded once it is won, so a
 * card the conceder has won was won by scores sent after it, and the concession decides (Golf's ruling, 24 Dec 2026).
 */
const card = (s: string): HoleResult[] => [...s.padEnd(18, ".")].map((h) => (h === "." ? null : (h as HoleResult)));
const bet = (holes: HoleResult[], ending: MatchEnding, resultOnly: { front: HoleResult; back: HoleResult } | null = null) => ({
  matchId: "m", sideA: ["ann"], sideB: ["bea"], holes, startHole: 1, resultOnly, ending, stakeCents: 1000,
});
const ann = (nets: { playerId: string; netCents: number }[]) => nets.find((n) => n.playerId === "ann")?.netCents ?? 0;
/** The round is closed and the tournament is still going. */
const CLOSED = { roundClosed: true, completed: false };
const by = (concededBy: "A" | "B" | null, roundClosed = false): MatchEnding => endingWith({ concededBy, roundClosed });

describe("a concession", () => {
  const THREE_UP = card("AAAHHHHHHHH");

  it("Bea, 3 down, concedes on the 12th: the match is Ann's, +$10", () => {
    expect(ann(matchBetNets(bet(THREE_UP, by("B"))))).toBe(1000);
    // Still being played, it is nobody's.
    expect(ann(matchBetNets(bet(THREE_UP, by(null))))).toBe(0);
  });

  it("the Nassau: Ann has the front on its holes, and the back and the eighteen by the concession, +$30", () => {
    expect(ann(nassauNets(bet(THREE_UP, by("B"))))).toBe(3000);
    expect(ann(nassauNets(bet(THREE_UP, by(null))))).toBe(1000);
  });

  it("Ann, 2 up at the turn, concedes: she keeps the front she won and loses the other two, -$10", () => {
    const holes = card("AAHHHHHHHHH");
    expect(ann(nassauNets(bet(holes, by("A"))))).toBe(1000 - 2000);
    expect(ann(matchBetNets(bet(holes, by("A"))))).toBe(-1000);
  });

  it("conceded on the 1st tee, nothing struck: every leg is lost", () => {
    expect(ann(matchBetNets(bet(card(""), by("B"))))).toBe(1000);
    expect(ann(nassauNets(bet(card(""), by("B"))))).toBe(3000);
  });

  // Front: Ann 2 up. Ten to twelve are hers too, so 5 up with 4 left after the 14th. The back nine, 3 up with 4 left, is live.
  const WON = card("AAHHHHHHHAAAHH");
  it("Ann concedes and her phone then sends a card she has won, 5&4: the match is Bea's, and Ann keeps the front nine she won", () => {
    expect(ann(matchBetNets(bet(WON, by("A"))))).toBe(-1000);
    expect(ann(nassauNets(bet(WON, by("A"))))).toBe(1000 - 1000 - 1000);
  });
  it("CONTROL: Bea concedes, and Ann's card is won: Ann's every way, and with nobody conceding the live nine pays nobody", () => {
    expect(ann(matchBetNets(bet(WON, by("B"))))).toBe(1000);
    expect(ann(nassauNets(bet(WON, by("B"))))).toBe(3000);
    expect(ann(matchBetNets(bet(WON, by(null))))).toBe(1000);
    expect(ann(nassauNets(bet(WON, by(null))))).toBe(2000);
  });

  it("a Final result's nines were played and not reported, so a concession takes none of them", () => {
    const phoned = marginToHoles("A", "2 UP", 18);
    expect(ann(nassauNets(bet(phoned, by("B"), { front: null, back: null })))).toBe(1000);
    // Nor does Ann's own, and it takes the eighteen she was then given: a cup stores the result beside the concession, which decides.
    expect(ann(nassauNets(bet(phoned, by("A"), { front: null, back: null })))).toBe(-1000);
    expect(ann(nassauNets(bet(phoned, by("A"), { front: "A", back: null })))).toBe(1000 - 1000);
    expect(ann(matchBetNets(bet(phoned, by("A"), { front: null, back: null })))).toBe(-1000);
    // Closing the round does not end the wait for them.
    expect(nassauStillOpen(nassauWithEndings(phoned, 1, { front: null, back: null }, by(null, true)), CLOSED)).toBe(true);
  });
});

describe("a concession on a match that is over (G4, ruled 12 Dec 2026)", () => {
  // Rule 3.2b(1): a player may concede the match at any time before it is decided. Counted by hand on an 18-hole card.
  const ann2 = (s: string, from = 1) => concessionRefusal(card(s), from) !== null;

  it("is refused once the card has won it, for either side, and whichever tee the group went off", () => {
    expect(ann2("AAAAAHHHHHHHHH"), "5 up with 4 to play").toBe(true);
    expect(ann2("BHHHHHHHHHHHHHHHHH"), "1 up after eighteen").toBe(true);
    // Off the 10th: the back nine, then the 1st to the 5th. Ann has won 10 to 14 and halved the rest, 5 up with 4 to play.
    expect(ann2("HHHHH....AAAAAHHHH", 10)).toBe(true);
    expect(concessionRefusal(card("AAAAAHHHHHHHHH"), 1)).toMatch(/already won on its card/);
  });

  it("is taken while anything is left to decide, dormie included, and on a match level after eighteen", () => {
    for (const s of ["", "AAAHHHHHHHH", "AAAAAHHHHHHHH", "H".repeat(18), "AB".repeat(9)]) expect(ann2(s), s || "nothing struck").toBe(false);
    // The same fourteen holes of the last card, read off the 1st, leave 6 to 9 to play.
    expect(ann2("HHHHH....AAAAAHHHH")).toBe(false);
  });
});

describe("a Final result whose nines nobody gave (G2, 13 Dec 2026)", () => {
  const phoned = marginToHoles("A", "2 UP", 18);
  const after = (nines: { front: "A" | null; back: null }, completed: boolean) =>
    nassauStillOpen(nassauWithEndings(phoned, 1, nines, by(null, true)), { roundClosed: true, completed });

  it("waits while somebody can still give them, and for nobody once the tournament is completed", () => {
    for (const nines of [{ front: null, back: null }, { front: "A" as const, back: null }]) expect([after(nines, false), after(nines, true)]).toEqual([true, false]);
    // Won 2 up: the eighteen is Ann's $10 and no more. A nine nobody gave moves no money, completed or not.
    expect(ann(nassauNets(bet(phoned, by(null, true), { front: null, back: null })))).toBe(1000);
  });
});

describe("a nine walked in", () => {
  const WON_5_AND_4 = card("AAHHHHHHHAAAHH");

  it("is halved once the round is closed: two legs to Ann, all three decided, and no leg to wait for", () => {
    const open = nassauWithEndings(WON_5_AND_4, 1, null, by(null, false));
    const closed = nassauWithEndings(WON_5_AND_4, 1, null, by(null, true));
    expect([open.decided, closed.decided]).toEqual([2, 3]);
    expect(closed.segments.find((s) => s.key === "back")).toMatchObject({ source: "halved", result: { winner: "H", complete: true } });
    expect(ann(nassauNets(bet(WON_5_AND_4, by(null, true))))).toBe(2000);
  });

  it("but a match nobody won is not halved by a close: that is for the committee", () => {
    const stopped = nassauWithEndings(card("AAHHHHHHHHH"), 1, null, by(null, true));
    expect(stopped.decided).toBe(1);
    // Nobody is paid for it, and nobody waits for it either. While the round is open, everybody does.
    expect(nassauStillOpen(stopped, CLOSED)).toBe(false);
    expect(nassauStillOpen(stopped, { roundClosed: false, completed: false })).toBe(true);
  });
});

import { describe, it, expect } from "vitest";
import { playSkins } from "../domain/skins";
import { cardPoints, pickedUpHoles } from "../domain/card-points";
import type { PickUpMark } from "../domain/pick-up-mark";

/**
 * A SCORE HOLED IN THE PICK-UP FIGURE WINS A SKIN, AND A PICK-UP DOES NOT (A063).
 *
 * The Golf Pro's table (6 Dec 2026, F-1504-G1), on one hole: par 4, stroke index 1, a Stableford round, four players
 * in the pot. Playing handicaps A 0, B 18, C 10, D 0, so B and C receive one stroke there and the pick-up figures
 * (par + 2 + strokes received, Rule 21.1b) are A 6, B 7, C 7, D 6. The convention: the skin goes to the low score
 * among the players who HOLE OUT; a tie carries; a hole nobody holes out carries.
 *
 * Worked by hand beside each case. The code is asked through what the pot asks: `pickedUpHoles` with the card's
 * marks, then `playSkins` on the closed round. The sweep below works the winner by a route the code does not take:
 * a list of who holed out, sorted.
 */

const WHO = ["A", "B", "C", "D"] as const;
type Who = (typeof WHO)[number];
const PLAYING: Record<Who, number> = { A: 0, B: 18, C: 10, D: 0 };
const RECEIVED: Record<Who, number> = { A: 0, B: 1, C: 1, D: 0 };
/** The hole is stroke index 1 of eighteen, so it is the first hole of a full card; the rest are blank. */
const PARS = new Array<number>(18).fill(4);
const SI = Array.from({ length: 18 }, (_, i) => i + 1);

type Cell = [figure: number, mark: PickUpMark];
const HOLED = false;
const PICKED = true;
const UNSAID = null;

function winner(cells: Partial<Record<Who, Cell>>, net: boolean): string | null {
  const players = WHO.filter((w) => cells[w]).map((w) => {
    const [figure, mark] = cells[w]!;
    const strokes = [figure, ...new Array<null>(17).fill(null)];
    const up = pickedUpHoles(strokes, PARS, SI, PLAYING[w], 18, [mark], "standard");
    return { playerId: w as string, strokes: strokes.map((s, i) => (up[i] ? null : s)), courseHandicap: PLAYING[w] };
  });
  // One hole settled alone. `settled` leaves out the blanks after the last hole anybody played, so a hole nobody
  // holed out is played beside a second hole everybody halves.
  const withSecond = players.map((p) => ({ ...p, strokes: [p.strokes[0], 4 + (net ? RECEIVED[p.playerId as Who] : 0), ...p.strokes.slice(2)] }));
  const o = playSkins(withSecond, 18, { net, strokeIndex: [1, 2, ...SI.slice(2)], settled: true });
  const hole = o.holes.find((h) => h.hole === 1)!;
  expect(hole.carried, "carried exactly when nobody wins").toBe(hole.playerId === null);
  return hole.playerId;
}

describe("the Golf Pro's five cases", () => {
  const one: Partial<Record<Who, Cell>> = { A: [6, HOLED], B: [7, PICKED], C: [8, HOLED] };
  it("1. net: A holes 6 (net 6), B picked up, C holes 8 (net 7): A wins", () => expect(winner(one, true)).toBe("A"));
  it("2. the same hole gross: A's 6 is the low score holed out", () => expect(winner(one, false)).toBe("A"));
  it("3. A and D both hole 6, C holes 8: they halve and it carries", () => {
    expect(winner({ A: [6, HOLED], C: [8, HOLED], D: [6, HOLED] }, true)).toBeNull();
  });
  it("4. A holes 6 and everybody else picked up: A wins", () => {
    expect(winner({ A: [6, HOLED], B: [7, PICKED], C: [7, PICKED], D: [6, PICKED] }, true)).toBe("A");
  });
  it("5. everybody picked up: nobody holed out, so it carries", () => {
    expect(winner({ A: [6, PICKED], B: [7, PICKED], C: [7, PICKED], D: [6, PICKED] }, true)).toBeNull();
  });
  it("6. the points do not move, nobody has any: net 6, 6 and 7 on a par 4 are two, two and three over (Rule 21.1b)", () => {
    // The ruling's table gave C one point for "a net bogey"; a net bogey is 5, and C's 8 less one stroke is 7.
    const points = (w: Who, figure: number, up: boolean) =>
      cardPoints([figure], PARS, SI, [RECEIVED[w]], PLAYING[w], 18, "standard", { pickedUp: [up], over: false });
    for (const up of [true, false]) expect([points("A", 6, up), points("B", 7, up), points("C", 8, up)]).toEqual([0, 0, 0]);
  });
});

describe("a card that says nothing is read exactly as it was before the mark", () => {
  it("case 1 with no marks: A's 6 is at the pick-up figure, so it still reads as a pick-up and C wins", () => {
    expect(winner({ A: [6, UNSAID], B: [7, UNSAID], C: [8, UNSAID] }, true)).toBe("C");
    expect(winner({ A: [6, UNSAID], B: [7, UNSAID], C: [8, UNSAID] }, false)).toBe("C");
  });
});

describe("every way four players can each be said to have holed out, picked up or neither", () => {
  it("the skin goes to the one lowest score among those who holed out, net and gross", () => {
    const figures: Record<Who, number> = { A: 6, B: 7, C: 8, D: 6 };
    const marks = [HOLED, PICKED, UNSAID];
    let walked = 0;
    for (const net of [true, false]) {
      for (const a of marks) for (const b of marks) for (const c of marks) for (const d of marks) {
        const cells: Record<Who, Cell> = { A: [figures.A, a], B: [figures.B, b], C: [figures.C, c], D: [figures.D, d] };
        // C's 8 is over the pick-up figure of 7, so with nothing said it is a score; A, B and D unsaid read as pick-ups.
        const holedOut = WHO.filter((w) => cells[w][1] === HOLED || (cells[w][1] === UNSAID && w === "C"));
        const scores = holedOut.map((w) => ({ w, s: figures[w] - (net ? RECEIVED[w] : 0) })).sort((x, y) => x.s - y.s);
        const expected = scores.length === 0 || (scores.length > 1 && scores[0].s === scores[1].s) ? null : scores[0].w;
        expect(winner(cells, net), `net ${net}: ${JSON.stringify(cells)}`).toBe(expected);
        walked += 1;
      }
    }
    expect(walked).toBe(162);
  });
});

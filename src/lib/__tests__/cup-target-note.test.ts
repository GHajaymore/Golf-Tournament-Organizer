import { describe, it, expect } from "vitest";
import { cupTargetNote } from "../domain/cup";

/**
 * THE NOTE UNDER THE CUP'S SETTINGS: said exactly when a stored figure does not stand, never otherwise, and in words that
 * are true of the board. Worked by hand: 1 point in play, every lineup out: more than half of 1 is 1; 2½ is above it.
 * 28 points: 14 is at half (not above), 14½ is more than half. 16 lined up with a session still to come: the board sets no
 * target yet (`cupVerdict`), so nothing "decides the cup"; a figure stands only above half of the 16, 8½ at least.
 */
describe("cupTargetNote", () => {
  it("says why 2½ does not stand on a one-point cup, in words", () => {
    expect(cupTargetNote(2.5, 1, true)).toBe("2½ no longer stands: with 1 in play, more than half is 1, so 1 is what decides the cup. Save 1, or empty the box.");
  });

  it("before every lineup is out, names the least figure that stands and never a figure that decides the cup", () => {
    expect(cupTargetNote(5, 16, false)).toBe(
      "5 no longer stands: points to win must be more than half of the 16 points lined up so far: 8½ at least. Or empty the box, and the cup is decided on more than half once every lineup is out.",
    );
  });

  it("is silent when nothing is stored, when the figure stands, or when nothing is in play", () => {
    expect(cupTargetNote(0, 28, true)).toBeNull();
    expect(cupTargetNote(14.5, 28, true)).toBeNull();
    expect(cupTargetNote(1, 1, true)).toBeNull();
    expect(cupTargetNote(14.5, 0, false)).toBeNull();
    // Before every lineup is out any figure above half of the points so far stands, however far above.
    expect(cupTargetNote(40, 16, false)).toBeNull();
  });

  /**
   * Over every stored figure and total, against the rule worked BY HAND (not by the function the note asks): a figure stands
   * when it is above half of the points in play and, once every lineup is out, no more than the smallest half-point score
   * the other team cannot also reach. And the words before every lineup is out never name a figure as deciding the cup.
   */
  it("is said exactly when the figure does not stand by hand, and never says 'decides' or 'Save' before every lineup is out", () => {
    const moreThanHalf = (p: number) => {
      let k = 0;
      while (k / 2 <= p - k / 2) k += 1;
      return k / 2;
    };
    let said = 0;
    let silent = 0;
    for (let t = 1; t <= 60; t += 1) {
      for (let p = 1; p <= 40; p += 1) {
        for (const known of [false, true]) {
          const typed = t / 2;
          const stands = typed > p / 2 && (!known || typed <= moreThanHalf(p));
          const note = cupTargetNote(typed, p, known);
          expect(note !== null, `${typed} of ${p}, known ${known}`).toBe(!stands);
          if (note === null) {
            silent += 1;
            continue;
          }
          said += 1;
          if (!known) expect(note, `${typed} of ${p}, before every lineup`).not.toMatch(/decides the cup|Save /);
        }
      }
    }
    // CONTROL: the sweep met both answers.
    expect([said > 500, silent > 500]).toEqual([true, true]);
  });
});

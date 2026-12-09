import { describe, it, expect } from "vitest";
import { cutsMadeAfter, hasAnyStroke } from "../cut-ready";

/**
 * Survivors of the Stryker run on `cut-ready.ts` at TRAIN-32's tip (9 Dec 2026), each counted by hand.
 * Invented rounds only.
 *
 * Named EQUIVALENT, not tested (eleven):
 *  - `cutLineKindOf`'s `!feeder` made false, and its `feeder.type === "Round Robin"` line (made true, false,
 *    `!==`, or either string emptied): the function is private and its only reader, `cutFeederOf`, asks only
 *    whether the answer is "card"; any other answer (null, "table", "") falls to the table lookup beneath,
 *    which finds the same round robin. `before` is also never undefined there (the index is above 0).
 *  - `cutFeederOf`'s `i <= 0` made `i < 0`: for the first round `rounds[-1]` is undefined, `cutLineKindOf`
 *    answers null, and `rounds.slice(0, 0)` holds no round robin, so null again.
 *  - `cutsMadeAfter`'s `i > 0` made true or `i >= 0`: for the first round `rounds[-1]` is undefined, and
 *    `cutHasBeenMade(round, undefined)` is false.
 *  - `cutAfterRound`'s `after?.id` made `after.id`: `after` is the playing round beside the one asked
 *    about, and the cut it decides lies later still, so there is always one.
 *  - `roundReadyForCut`'s `i + 1 < rounds.length` made `<=`: the last round as a feeder has no round after
 *    it, and `cutRoundAfter` answers null, which `continue`s exactly as the loop ending does.
 */
const STROKE = "Stroke Play Round";
const FMT = "Stroke Play";
const when = new Date("2026-03-01T10:00:00Z");

const st = (id: string, position: number, over: Record<string, unknown> = {}) => ({
  id,
  position,
  type: STROKE,
  format: FMT,
  cutEnabled: false,
  cutMadeAt: null as Date | null,
  closedAt: null as Date | null,
  ...over,
});

describe("cutsMadeAfter: the rounds a cut has been made out of, read in playing order", () => {
  // Round a (position 1) closed, round b (2) cut made out of it, round c (3) closed, round d (4) cut made out of c.
  const a = st("a", 1, { closedAt: when });
  const b = st("b", 2, { cutEnabled: true, cutMadeAt: when });
  const c = st("c", 3, { closedAt: when });
  const d = st("d", 4, { cutEnabled: true, cutMadeAt: when });

  it("in position order as handed in", () => {
    expect([...cutsMadeAfter([a, b, c, d])].sort()).toEqual(["a", "c"]);
  });

  it("whatever order they are handed in: sorted by position, not by the list", () => {
    expect([...cutsMadeAfter([d, c, b, a])].sort()).toEqual(["a", "c"]);
    expect([...cutsMadeAfter([c, a, d, b])].sort()).toEqual(["a", "c"]);
  });

  it("a stage that is not played does not stand between a round and its cut", () => {
    const social = { id: "x", position: 2, type: "Not A Type", format: FMT, cutEnabled: false, cutMadeAt: null, closedAt: null };
    const b3 = st("b", 3, { cutEnabled: true, cutMadeAt: when });
    expect([...cutsMadeAfter([a, social, b3])]).toEqual(["a"]);
  });
});

describe("hasAnyStroke: text that is not a card", () => {
  it("is false, not undefined, for something that is not JSON", () => {
    expect(hasAnyStroke("not json")).toBe(false);
    expect(hasAnyStroke("")).toBe(false);
  });
  it("is true for a card with one stroke on it and false for blanks and zeros", () => {
    expect(hasAnyStroke("[null,4,null]")).toBe(true);
    expect(hasAnyStroke("[null,0]")).toBe(false);
  });
});

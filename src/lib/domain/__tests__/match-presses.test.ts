import { describe, expect, it } from "vitest";
import type { HeldMatch } from "../entry-under";
import { pressesOnAMatch } from "../match-presses";
import { matchAtStart, nextMatch, type MatchCard, type MatchEvent, type MatchNow, type Works } from "../match-save";
import { openPage } from "../page-presses";
import type { SaveFrom } from "../save-order";
import type { HoleResult } from "../types";

/**
 * WHICH PRESS EACH SCORE ON SCORE ENTRY'S MATCH IS (24 Dec 2026), and what the match does with an answer that was judged by it. The
 * screen's own rows are in `lib/__tests__/the-desk-says-the-order-of-its-presses.test.tsx`; these are the presses it has no button for
 * there: a Final result, a change of course, a back nine, and a copy kept on the device.
 */
const n = null;
type Strokes = (number | null)[];
const NONE: Strokes = [n, n, n];
const works: Works = (a, b) => a.map((v, i) => (v === null || (b[i] ?? null) === null ? null : v < b[i]! ? "A" : v > b[i]! ? "B" : "H"));
const opened = (holes: HoleResult[] = [n, n, n], A: Strokes = NONE, B: Strokes = NONE): MatchNow => matchAtStart({ holes, result: null, A, B });
const after = (now: MatchNow, event: MatchEvent) => nextMatch(now, event, works);
const held = (holes: HoleResult[], writeNo: number): HeldMatch => ({ holes: JSON.stringify(holes), resultOnly: "", forfeitedBy: "", absentSide: "", scoreStatus: "pending", kept: null, writeNo });
const fresh = (cards: { A?: number; B?: number } = {}, holes = 3) => pressesOnAMatch({ holes, writeNo: 5, cards: { A: cards.A, B: cards.B }, page: openPage() });
const numbers = (order: SaveFrom | undefined) => order?.n;
const TWO_UP: MatchCard = { card: ["A", "A", "H"], result: { winner: "A", margin: "2 UP", nines: null } };

/** A tap at the screen: the match hears it, the press is numbered, and its order is asked for. */
const tap = (presses: ReturnType<typeof fresh>, now: MatchNow, hole: number, value: "A" | "B" | "H") => {
  const step = after(now, { is: "tap", hole, value });
  presses.tapped(hole, step.send!.match.card[hole]);
  return { step, order: presses.ofTheMatch(step.send!.match, step.send!.press, step.next) };
};

describe("the order a match's presses are said in", () => {
  it("is one count for its holes, the two sides' strokes, a Final result and a Clear", () => {
    const presses = fresh();
    const now = opened();
    expect(numbers(tap(presses, now, 1, "A").order)).toEqual([n, 1, n]);
    const typed = after(now, { is: "strokes", slot: "B", card: [6, n, n], at: [0] }).next;
    presses.typed("B", [6, n, n], [0]);
    expect(numbers(presses.ofTheSide("B", typed))).toEqual([2, n, n]);
    const result = after(now, { is: "result", match: TWO_UP });
    expect(numbers(presses.ofTheMatch(result.send!.match, "result", result.next))).toEqual([3]);
    expect(numbers(presses.clear())).toEqual([4]);
  });

  it("a Final result sent again by Save them now goes exactly as it was first sent, and applied again on the form it is a new press", () => {
    const presses = fresh();
    const { send, next } = after(opened(), { is: "result", match: TWO_UP });
    const first = presses.ofTheMatch(send!.match, "result", next);
    expect(presses.ofTheMatch(send!.match, "again", next)).toEqual(first);
    expect(numbers(presses.ofTheMatch(send!.match, "result", next))).toEqual([2]);
  });

  it("a result waiting when Clear went with no answer is pressed anew by Save them now", () => {
    const presses = fresh();
    const { send, next } = after(opened(), { is: "result", match: TWO_UP });
    presses.ofTheMatch(send!.match, "result", next);
    const lost = after(after(next, { is: "answered", seq: 1, answer: "lost" }).next, { is: "cleared", answer: "lost" }).next;
    expect(numbers(presses.clear())).toEqual([2]);
    presses.askedAgain(lost);
    const again = after(lost, { is: "again" });
    expect(numbers(presses.ofTheMatch(again.send!.match, "again", again.next))).toEqual([3]);
  });

  it("a hole tapped over a Final result says nothing of the others", () => {
    const presses = fresh();
    const result = after(opened(), { is: "result", match: TWO_UP });
    presses.ofTheMatch(result.send!.match, "result", result.next);
    const taken = after(result.next, { is: "answered", seq: 1, answer: "saved", match: { ...held(TWO_UP.card, 6), resultOnly: "" } }).next;
    expect(numbers(tap(presses, { ...taken, shown: { ...TWO_UP, tapped: false }, held: { ...taken.held, ...TWO_UP } }, 2, "B").order)).toEqual([n, n, 2]);
  });

  it("the club's number moves on with the match an answer puts on the screen, and not with one that brings none", () => {
    const presses = fresh();
    presses.matchAnswered(undefined, { ok: false, writeNo: 9 });
    expect(presses.clear()?.seen).toBe(5);
    presses.matchAnswered(undefined, { ok: false, writeNo: 9, match: held([n, n, n], 9) });
    expect(presses.clear()?.seen).toBe(9);
    // The strokes that made the match moved its number on as well.
    presses.sideAnswered("A", undefined, { ok: true, writeNo: 3, match: held([n, n, n], 12) }, NONE);
    expect(presses.clear()?.seen).toBe(12);
  });

  it("a side nobody has a card for starts from its match's number, and one that has from its own; a Clear taken starts both from the Clear", () => {
    const presses = fresh({ B: 2 });
    const seen = (slot: "A" | "B") => {
      const now = after(opened(), { is: "strokes", slot, card: [4, n, n], at: [0] }).next;
      presses.typed(slot, [4, n, n], [0]);
      return presses.ofTheSide(slot, now)?.seen;
    };
    expect([seen("A"), seen("B")]).toEqual([5, 2]);
    presses.cleared({ ok: true, writeNo: 8, match: held([n, n, n], 8) });
    expect([seen("A"), seen("B")]).toEqual([8, 8]);
  });

  it("says no order after a change of course worked the match out again, until an answer brings its number", () => {
    const presses = fresh();
    presses.courseChanged();
    const { step, order } = tap(presses, opened(), 0, "A");
    expect(order).toBeUndefined();
    presses.matchAnswered(order, { ok: true, match: held(["A", n, n], 11) });
    const taken = after(step.next, { is: "answered", seq: 1, answer: "saved", match: held(["A", n, n], 11) }).next;
    expect(numbers(tap(presses, taken, 1, "B").order)).toEqual([1, 2, n]);
  });

  it("says no order over a copy found on the device, until the club has taken it", () => {
    const presses = fresh();
    presses.found("A");
    const now = after(opened(), { is: "kept-side", slot: "A", now: [4, n, n], read: NONE, unheard: null }).next;
    expect(presses.ofTheSide("A", now)).toBeUndefined();
    presses.sideAnswered("A", undefined, { ok: true, writeNo: 6 }, NONE);
    presses.typed("A", [4, 5, n], [1]);
    expect(numbers(presses.ofTheSide("A", after(after(now, { is: "side-taken", slot: "A", sent: [4, n, n] }).next, { is: "strokes", slot: "A", card: [4, 5, n], at: [1] }).next))).toEqual([n, 1, n]);
  });

  /** Asked through a refused side (27 Dec 2026: `inDispute` goes, and `sideAnswered` is told what that save had read). Of a save that said no order, all of them. */
  it("the holes the club names are its numbers on the card, on a back nine too", () => {
    const named = (on: ReturnType<typeof fresh>, holes: number, disputed: number[]) => on.sideAnswered("A", undefined, { ok: false, disputed }, new Array<number | null>(holes).fill(n));
    const nine = pressesOnAMatch({ holes: 9, writeNo: 5, cards: { A: undefined, B: undefined }, page: openPage() });
    expect(named(nine, 9, [10, 18])).toEqual([0, 8]);
    expect(named(nine, 9, [1, 9])).toEqual([0, 8]);
    expect(named(fresh({}, 18), 18, [10])).toEqual([9]);
  });

  it("names a hole that is not on the card only where that was the last press on it, and never one a Clear took", () => {
    const presses = fresh();
    const { order } = tap(presses, opened(), 0, "A");
    const said = { order, sent: ["A", n, n] as const, stands: ["B", n, n] as const, notIn: [1] };
    expect(presses.notWritten("match", { ...said, off: [] })).toEqual([{ index: 0, mine: "A", now: "B" }]);
    expect(presses.notWritten("match", { ...said, off: [0] })).toEqual([]);
    presses.tapped(0, "H");
    expect(presses.notWritten("match", { ...said, off: [] })).toEqual([]);
  });
});

/** What the desk had seen where an answer drew somebody else's a moment ago (27 Dec 2026). The screen's own rows are in the desk's file. */
describe("a card of the match is named as the desk had seen it, only where the save says its order", () => {
  const ORDER: SaveFrom = { p: "zz", seen: 5, n: [n, 1, n] };

  it("a side's strokes: hole 2 was blank to the desk, and it typed there at once", () => {
    const presses = fresh();
    const was = after(opened(), { is: "strokes", slot: "A", card: [4, n, n], at: [0] }).next;
    presses.typed("A", [4, n, n], [0]);
    const event: MatchEvent = { is: "side-taken", slot: "A", sent: [4, n, n], stored: [4, 6, n] };
    presses.sideAnswered("A", presses.ofTheSide("A", was), { ok: true, writeNo: 7 }, NONE);
    presses.drawn(event, was, after(was, event).next);
    presses.typed("A", [4, 5, n], [1]);
    expect(presses.sideAsSeen("A", ORDER, [4, 6, n])).toEqual([4, n, n]);
    expect(presses.sideAsSeen("A", undefined, [4, 6, n]), "judged without one, a hole sent as it was read is a hole nobody touched").toEqual([4, 6, n]);
  });

  it("who won each hole: the same, on every card the save may have started from", () => {
    const presses = fresh();
    const { step, order } = tap(presses, opened(), 0, "A");
    const event: MatchEvent = { is: "answered", seq: step.send!.match.seq, answer: "saved", match: held(["A", "B", n], 7), inOrder: true };
    presses.matchAnswered(order, { ok: true, writeNo: 7, match: held(["A", "B", n], 7) });
    const { next } = after(step.next, event);
    presses.drawn(event, step.next, next);
    expect(presses.seenOn(1)).toEqual({ value: n });
    presses.tapped(1, "A");
    const from: HoleResult[][] = [["A", "B", n], [n, n, n]];
    expect(presses.startedAsSeen(ORDER, from, next)).toEqual([["A", n, n], [n, n, n]]);
    expect(presses.startedAsSeen(undefined, from, next)).toEqual(from);
  });
});

describe("what the match does with an answer judged in its order", () => {
  const lostClear = (now: MatchNow) => after(now, { is: "cleared", answer: "lost" }).next;

  it("the hole tapped after a lost Clear is on it alone, and nobody is told that somebody else entered it", () => {
    const tapped = after(lostClear(opened(["A", "B", n])), { is: "tap", hole: 2, value: "H" });
    const done = after(tapped.next, { is: "answered", seq: tapped.send!.match.seq, answer: "saved", match: held([n, n, "H"], 9), inOrder: true });
    expect({ shown: done.next.shown.card, theirs: done.theirs, gone: done.gone }).toEqual({ shown: [n, n, "H"], theirs: false, gone: [] });
  });

  it("CONTROL: another score where the Clear took one off is somebody else's, and is said", () => {
    const tapped = after(lostClear(opened(["A", "B", n])), { is: "tap", hole: 2, value: "H" });
    const done = after(tapped.next, { is: "answered", seq: tapped.send!.match.seq, answer: "saved", match: held(["B", n, "H"], 9), inOrder: true });
    expect({ shown: done.next.shown.card, theirs: done.theirs }).toEqual({ shown: ["B", n, "H"], theirs: true });
  });

  it("a side's card is drawn as the club holds it, and a stroke typed since it went stays and waits", () => {
    const sent: Strokes = [5, 4, n];
    const typed = after(opened(), { is: "strokes", slot: "A", card: sent, at: [0, 1] }).next;
    const since = after(after(typed, { is: "side-sent", slot: "A", sent, read: NONE }).next, { is: "strokes", slot: "A", card: [5, 3, n], at: [1] }).next;
    const { next } = after(since, { is: "side-taken", slot: "A", sent, stored: [6, 4, 7] });
    expect([next.sides.A.now, next.sides.A.read]).toEqual([[6, 3, 7], [6, 4, 7]]);
  });

  it("a hole somebody else has written since shows theirs, though this screen once had that very score there, and one typed since stays", () => {
    const refused = (event: Partial<Extract<MatchEvent, { is: "side-refused" }>>, typed?: Strokes) => {
      const now = after(opened([n, n, n], [4, n, n]), { is: "strokes", slot: "A", card: [5, n, n], at: [0] }).next;
      const at = typed ? after(now, { is: "strokes", slot: "A", card: typed, at: [0] }).next : now;
      return after(at, { is: "side-refused", slot: "A", sent: [5, n, n], read: [4, n, n], theirs: [4, n, n], ...event }).next.sides.A.now;
    };
    expect(refused({ disputed: [0] })).toEqual([4, n, n]);
    expect(refused({ disputed: [0] }, [3, n, n])).toEqual([3, n, n]);
    expect(refused({}), "CONTROL: a save that says no order, over this screen's own score").toEqual([5, n, n]);
  });
});

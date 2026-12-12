import { describe, it, expect } from "vitest";
import {
  cardCells,
  cleanPickUpMarks,
  holePickedUp,
  marksAfterWrite,
  pickUpMarksColumn,
  pickUpsOf,
  pickUpWithoutAFigure,
  storedPickUpMarks,
  writeMarkedCard,
  everyFigureHoled,
} from "../pick-up-mark";
import { cardConflictWords } from "../card-write";
import { cardRevision } from "../pending-card";

/** The one answer to "was this hole picked up", and what a write does to it (A063; `domain/pick-up-mark.ts`). */

const N = null;

describe("a match's or a side's card (12 Dec 2026)", () => {
  it("every number on it was holed, whatever it is, and a blank says nothing", () => {
    expect(everyFigureHoled("[6,null,4]")).toBe("[false,null,false]");
  });
  it("a card with no score, or one nobody can read, says nothing", () => {
    for (const empty of ["[null,null]", "[]", "", "{}", "nonsense"]) expect(everyFigureHoled(empty)).toBeNull();
  });
});

describe("holePickedUp: the mark decides, and the figure only where nothing was said", () => {
  const table: Array<[figure: number | null, mark: boolean | null, pickUpFigure: number | null, picked: boolean, why: string]> = [
    [6, true, 6, true, "said picked up, at the figure"],
    [6, true, 7, true, "said picked up, and the handicap has been corrected since"],
    [6, true, null, true, "said picked up, on a hole the course card holds no par for"],
    [6, false, 6, false, "HOLED in exactly the pick-up figure: a score"],
    [6, null, 6, true, "nothing said: read from the figure, as before the mark"],
    [5, null, 6, false, "nothing said, and not at the figure"],
    [6, null, null, false, "nothing said and no figure to be at (P44-B1)"],
    [N, true, 6, false, "a blank is never a recorded pick-up"],
    [N, false, 6, false, "a blank"],
    [N, null, 6, false, "a blank"],
  ];
  for (const [figure, mark, pickUpFigure, picked, why] of table) {
    it(`${figure ?? "blank"}, said ${mark}, pick-up figure ${pickUpFigure}: ${picked} (${why})`, () => {
      expect(holePickedUp({ figure, mark, pickUpFigure })).toBe(picked);
    });
  }

  it("over a card, says which answers were read off the figure; a round that offers no pick-up has none", () => {
    const strokes = [6, 6, 6, 5, N];
    const marks = [true, false, N, N, N];
    expect(pickUpsOf(strokes, marks, () => 6, true)).toEqual({
      pickedUp: [true, false, true, false, false],
      fromFigure: [false, false, true, true, false],
    });
    expect(pickUpsOf(strokes, marks, () => 6, false).pickedUp).toEqual([false, false, false, false, false]);
  });
});

describe("the boundary: what is sent and what is stored", () => {
  it("takes true, false and null, and fits a short list to the round", () => {
    expect(cleanPickUpMarks([true, false, null], 4)).toEqual([true, false, N, N]);
    expect(cleanPickUpMarks([], 2)).toEqual([N, N]);
  });

  it("refuses anything else, rather than repairing it", () => {
    for (const bad of [null, "true", { 0: true }, 1, ["true"], [1], [0], [[true]], [true, false, null, true, false]]) {
      expect(cleanPickUpMarks(bad, 4), JSON.stringify(bad)).toBeNull();
    }
  });

  it("finds a pick-up said of a hole with no score recorded", () => {
    expect(pickUpWithoutAFigure([4, N, 6], [false, true, true])).toBe(1);
    expect(pickUpWithoutAFigure([4, N, 6], [false, false, true])).toBeNull();
  });

  it("reads a row and never throws: NULL, corrupt, not a list and not a mark are all 'not said'", () => {
    expect(storedPickUpMarks("[true,false,null]", 4)).toEqual([true, false, N, N]);
    for (const json of [null, undefined, "", "{", "7", '{"0":true}', "[1,\"true\",0]"]) {
      expect(storedPickUpMarks(json, 3), String(json)).toEqual([N, N, N]);
    }
  });

  it("stores NULL while nothing has been said, so an old card stays an old card", () => {
    expect(pickUpMarksColumn([N, N])).toBeNull();
    expect(pickUpMarksColumn([N, false])).toBe("[null,false]");
  });
});

describe("marksAfterWrite, for the three things a caller can say", () => {
  const storedStrokes = [7, 5, 6, N];
  const storedMarks = [true, false, N, N];

  it("nothing said: a hole that moved is 'not said', every other keeps its mark", () => {
    const at = (written: (number | null)[]) => marksAfterWrite({ storedStrokes, storedMarks, written, said: { kind: "not-said" } });
    expect(at([7, 5, 6, 4])).toEqual([true, false, N, N]);
    expect(at([6, 4, 6, 4])).toEqual([N, N, N, N]);
  });

  it("holed (a typed or an imported number): a hole that moved is a score, every other keeps its mark", () => {
    const at = (written: (number | null)[]) => marksAfterWrite({ storedStrokes, storedMarks, written, said: { kind: "holed" } });
    expect(at([7, 5, 6, 4]), "a pick-up somebody pressed is left alone").toEqual([true, false, N, false]);
    expect(at([6, 5, 7, 4])).toEqual([false, false, false, false]);
  });

  it("marks: what was said, and a null among them says nothing", () => {
    const said = { kind: "marks" as const, marks: [false, N, true, N] };
    expect(marksAfterWrite({ storedStrokes, storedMarks, written: [7, 5, 6, 4], said })).toEqual([false, false, true, N]);
  });

  it("a hole cleared carries no mark", () => {
    for (const said of [{ kind: "not-said" as const }, { kind: "holed" as const }, { kind: "marks" as const, marks: [false, false, false, false] }]) {
      expect(marksAfterWrite({ storedStrokes, storedMarks, written: [N, N, N, N], said })).toEqual([N, N, N, N]);
    }
  });
});

describe("the card as two keepers compare it", () => {
  it("a pick-up is a P; a card with none is its own strokes, so its revision is the one every phone already works out", () => {
    expect(cardCells([7, 7, 4, N], [true, false, N, true])).toEqual(["P", 7, 4, N]);
    const strokes = [4, 7, 5, N];
    for (const marks of [[N, N, N, N], [false, false, N, N], []]) {
      expect(JSON.stringify(cardCells(strokes, marks))).toBe(JSON.stringify(strokes));
      expect(cardRevision(cardCells(strokes, marks))).toBe(cardRevision(strokes));
    }
    expect(cardRevision(cardCells(strokes, [N, true, N, N]))).not.toBe(cardRevision(strokes));
  });
});

describe("writeMarkedCard: two keepers of one card", () => {
  const blank = [N, N, N];
  const none = [N, N, N];
  const marks = (...m: (boolean | null)[]) => ({ kind: "marks" as const, marks: m });

  it("1. Picked up lands, then the console types the same figure over the blank it read: a conflict, in words", () => {
    for (const said of [{ kind: "holed" as const }, marks(N, false, N)]) {
      const r = writeMarkedCard({ read: blank, readMarks: null, sent: [N, 7, N], said, stored: [N, 7, N], storedMarks: [N, true, N] });
      expect(r.ok, said.kind).toBe(false);
      if (r.ok) return;
      expect(cardConflictWords(r.conflicts)).toContain("hole 2 is now picked up, you have 7");
    }
  });

  it("2. the holed 7 lands, then Picked up is pressed on the blank that phone read: a conflict", () => {
    const r = writeMarkedCard({ read: blank, readMarks: none, sent: [N, 7, N], said: marks(N, true, N), stored: [N, 7, N], storedMarks: [N, false, N] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(cardConflictWords(r.conflicts)).toContain("hole 2 is now 7, you have picked up");
  });

  it("3. both press Picked up: nothing to write and nothing lost", () => {
    const r = writeMarkedCard({ read: blank, readMarks: none, sent: [N, 7, N], said: marks(N, true, N), stored: [N, 7, N], storedMarks: [N, true, N] });
    expect(r).toEqual({ ok: true, card: [N, 7, N], marks: [N, true, N] });
  });

  it("a mark changed alone is a change: holed to picked up and back, the figure untouched", () => {
    const pressed = writeMarkedCard({ read: [7], readMarks: [false], sent: [7], said: marks(true), stored: [7], storedMarks: [false] });
    expect(pressed).toEqual({ ok: true, card: [7], marks: [true] });
    const back = writeMarkedCard({ read: [7], readMarks: [true], sent: [7], said: marks(false), stored: [7], storedMarks: [true] });
    expect(back).toEqual({ ok: true, card: [7], marks: [false] });
  });

  it("a hole this caller did not change keeps what somebody else said of it since", () => {
    const r = writeMarkedCard({ read: [7, N], readMarks: [false, N], sent: [7, 5], said: marks(false, false), stored: [7, N], storedMarks: [true, N] });
    expect(r).toEqual({ ok: true, card: [7, 5], marks: [true, false] });
  });

  it("a caller that says nothing is compared on figures, as before, and leaves the marks it does not know of", () => {
    const r = writeMarkedCard({ read: blank, readMarks: null, sent: [N, 7, N], said: { kind: "not-said" }, stored: [N, 7, N], storedMarks: [N, true, N] });
    expect(r).toEqual({ ok: true, card: [N, 7, N], marks: [N, true, N] });
    const moved = writeMarkedCard({ read: [7, 5], readMarks: null, sent: [7, 6], said: { kind: "not-said" }, stored: [7, 5], storedMarks: [true, false] });
    expect(moved).toEqual({ ok: true, card: [7, 6], marks: [true, N] });
  });

  it("the console corrects a pick-up it was shown as a 7: not a conflict with itself, and the 6 is a score", () => {
    const r = writeMarkedCard({ read: [7, 4], readMarks: null, sent: [6, 4], said: { kind: "holed" }, stored: [7, 4], storedMarks: [true, N] });
    expect(r).toEqual({ ok: true, card: [6, 4], marks: [false, N] });
  });

  it("a phone that read nothing said meets a pick-up marked since: its own new figure there is a conflict", () => {
    const r = writeMarkedCard({ read: [7], readMarks: [N], sent: [6], said: marks(false), stored: [7], storedMarks: [true] });
    expect(r.ok).toBe(false);
  });

  it("the same figure sent again with 'holed out' on a hole nobody had said: recorded", () => {
    const r = writeMarkedCard({ read: [6], readMarks: [N], sent: [6], said: marks(false), stored: [6], storedMarks: [N] });
    expect(r).toEqual({ ok: true, card: [6], marks: [false] });
  });

  it("a pick-up pressed again at a new figure is written, but only over the figure this caller read", () => {
    const press = (stored: number) =>
      writeMarkedCard({ read: [7, 5], readMarks: [true, N], sent: [8, 5], said: marks(true, N), stored: [stored, 5], storedMarks: [true, N] });
    expect(press(7)).toEqual({ ok: true, card: [8, 5], marks: [true, N] });
    expect(press(6), "somebody pressed it at 6 since: theirs stands").toEqual({ ok: true, card: [6, 5], marks: [true, N] });
  });
});

import { describe, it, expect } from "vitest";
import { FORM_NUMBER_BOXES, figureWhileTyping, formBoxProblem, readFigure, refusedDrafts, sharesBoxesOnForm, type FigureRule } from "@/lib/figure-on-leave";
import { MAX_ROUNDS_AT_ONCE } from "@/lib/stage-types";
import { readSource } from "./source";

/**
 * A FORM'S NUMBER BOX, SAVED BY A BUTTON (follow-up to #1544, F2): what is typed stays as typed.
 *
 * The rule under test, for each kind of box: a key that makes a figure the box takes moves the screen's figure
 * to it; a key that does not (a box cleared to retype, a "1." on the way to "1.5") leaves the figure as it was
 * and puts NOTHING in the box; and on leaving or pressing the button, an empty box or one holding what it does
 * not take says so in its own words, and nothing is saved. Never a fallback.
 *
 * `typeInto` walks a box the way a person does — select all and delete, then key by key — and returns the
 * figure the screen holds after each key. The old boxes turned "" into the fallback, React wrote it back,
 * and the next key went beside it; the walk below would then read "108".
 */
function typeInto(start: number, keys: string[], rule: FigureRule): { shown: string; figure: number } {
  let figure = start;
  let shown = String(start);
  for (const text of keys) {
    shown = text; // the box keeps the text as the browser has it: React never writes into it
    const now = figureWhileTyping(text, rule);
    if (now !== null) figure = now;
  }
  return { shown, figure };
}

const { teeInterval, places, shares } = FORM_NUMBER_BOXES;
const rounds = FORM_NUMBER_BOXES.roundsAtOnce(MAX_ROUNDS_AT_ONCE);

describe("the tee interval (whole, 1 to 30)", () => {
  it("THE DEFECT: a cleared 10 retyped as 8 is 8 — never 108", () => {
    expect(typeInto(10, ["", "8"], teeInterval.rule)).toEqual({ shown: "8", figure: 8 });
    expect(formBoxProblem("8", teeInterval.what, teeInterval.rule)).toBe("");
  });
  it("a box left empty keeps the 10 on screen but saves nothing, and says why", () => {
    expect(typeInto(10, [""], teeInterval.rule)).toEqual({ shown: "", figure: 10 });
    expect(formBoxProblem("", teeInterval.what, teeInterval.rule)).toBe("The interval is empty. Type a whole number from 1 to 30.");
  });
  it("0, 31, 7.5 and text are refused in the box's words; 1 and 30 are taken", () => {
    for (const t of ["0", "31", "7.5", "abc"]) expect(formBoxProblem(t, teeInterval.what, teeInterval.rule), t).toBe("The interval takes a whole number from 1 to 30.");
    expect(formBoxProblem("1", teeInterval.what, teeInterval.rule)).toBe("");
    expect(formBoxProblem("30", teeInterval.what, teeInterval.rule)).toBe("");
  });
  it("on the way to 35 the screen holds 3, and the 35 left in the box is refused (so 3 is never saved)", () => {
    expect(typeInto(10, ["", "3", "35"], teeInterval.rule)).toEqual({ shown: "35", figure: 3 });
    expect(formBoxProblem("35", teeInterval.what, teeInterval.rule)).not.toBe("");
  });
});

describe("a fixed field's places (whole, 1 or more)", () => {
  it("THE DEFECT: a cleared 16 retyped as 8 is 8 — the fallback was 0, which is Open", () => {
    expect(typeInto(16, ["", "8"], places.rule)).toEqual({ shown: "8", figure: 8 });
  });
  it("cleared, the field stays fixed at its figure (never 0, never Open) and the box says why", () => {
    expect(typeInto(16, [""], places.rule).figure).toBe(16);
    expect(formBoxProblem("", places.what, places.rule)).toBe("The number of places is empty. Type a whole number, 1 or more.");
    expect(formBoxProblem("0", places.what, places.rule)).toBe("The number of places takes a whole number, 1 or more.");
  });
  it("there is no most: a figure above the plan's limit is the plan's to cap, as the card says", () => {
    expect(formBoxProblem("500", places.what, places.rule)).toBe("");
  });
});

describe("the rounds added at once (whole, 1 to the most at once)", () => {
  it("THE DEFECT: a cleared 1 retyped as 3 is 3 — never 13", () => {
    expect(typeInto(1, ["", "3"], rounds.rule)).toEqual({ shown: "3", figure: 3 });
  });
  it("above the most is refused, not quietly clamped", () => {
    expect(formBoxProblem(String(MAX_ROUNDS_AT_ONCE + 1), rounds.what, rounds.rule)).toBe(`The number of rounds takes a whole number from 1 to ${MAX_ROUNDS_AT_ONCE}.`);
    expect(formBoxProblem(String(MAX_ROUNDS_AT_ONCE), rounds.what, rounds.rule)).toBe("");
    expect(formBoxProblem("", rounds.what, rounds.rule)).toBe(`The number of rounds is empty. Type a whole number from 1 to ${MAX_ROUNDS_AT_ONCE}.`);
  });
});

describe("a player's shares of a bill (whole, 0 to 99)", () => {
  const ana = shares("Ana Okafor");
  it("THE DEFECT: a cleared 2 retyped as 3 is 3 — the fallback was 0, which read 03 or 30", () => {
    expect(typeInto(2, ["", "3"], ana.rule)).toEqual({ shown: "3", figure: 3 });
  });
  it("0 is taken (on the bill, paying nothing); an empty box is not 0", () => {
    expect(formBoxProblem("0", ana.what, ana.rule)).toBe("");
    expect(formBoxProblem("", ana.what, ana.rule)).toBe("The share for Ana Okafor is empty. Type a whole number from 0 to 99.");
  });
  it("1.5 is refused here rather than rounded by the server (which keeps whole shares, 0 to 99)", () => {
    expect(formBoxProblem("1.5", ana.what, ana.rule)).toBe("The share for Ana Okafor takes a whole number from 0 to 99.");
    expect(formBoxProblem("100", ana.what, ana.rule)).not.toBe("");
  });
});

describe("the one reading", () => {
  it("the browser's badInput is refused whatever the text it hands back", () => {
    expect(readFigure("", teeInterval.rule, true)).toEqual({ kind: "refuse", why: "unreadable" });
    expect(figureWhileTyping("", teeInterval.rule, true)).toBeNull();
    expect(formBoxProblem("", teeInterval.what, teeInterval.rule, true)).toBe("The interval takes a whole number from 1 to 30.");
  });
  it("a key that is not yet a figure never moves the screen's figure", () => {
    for (const t of ["", " ", "-", "1e", "abc"]) expect(figureWhileTyping(t, places.rule), t).toBeNull();
  });
  it('"08" is 8', () => {
    expect(figureWhileTyping("08", teeInterval.rule)).toBe(8);
  });
});

describe("what a form's button refuses for (QA gate on #1558, NO-GO 2)", () => {
  const sharesFor = (id: string) => shares({ ana: "Ana Okafor", ben: "Ben Adeyemi", cal: "Cal Moreno" }[id] ?? id).what;
  const rule = shares("").rule;

  it("THE DEFECT: Ana's emptied box, Ana then taken off the line — the button is not refused in silence", () => {
    const drafts = { ana: { text: "", bad: false }, ben: { text: "3", bad: false } };
    expect(refusedDrafts(drafts, sharesFor, rule, ["ben", "cal"])).toEqual({});
  });

  it("a box still on the line that is empty or not a figure refuses, in its player's words", () => {
    const drafts = { ana: { text: "", bad: false }, ben: { text: "1.5", bad: false }, cal: { text: "2", bad: false } };
    expect(refusedDrafts(drafts, sharesFor, rule, ["ana", "ben", "cal"])).toEqual({
      ana: "The share for Ana Okafor is empty. Type a whole number from 0 to 99.",
      ben: "The share for Ben Adeyemi takes a whole number from 0 to 99.",
    });
  });

  it("THE DEFECT (gate 2): Pick leaves Ana alone after her box was emptied — no Split, no box, so Save is not refused in silence", () => {
    const drafts = { ana: { text: "", bad: false } };
    expect(sharesBoxesOnForm(["ana"], "shares"), "a line of one draws no shares box").toEqual([]);
    expect(refusedDrafts(drafts, sharesFor, rule, sharesBoxesOnForm(["ana"], "shares"))).toEqual({});
  });

  it("two or more on a line split by shares: every box is drawn, and an emptied one is judged in its player's words", () => {
    const drafts = { ana: { text: "", bad: false }, ben: { text: "2", bad: false } };
    expect(sharesBoxesOnForm(["ana", "ben"], "shares")).toEqual(["ana", "ben"]);
    expect(refusedDrafts(drafts, sharesFor, rule, sharesBoxesOnForm(["ana", "ben"], "shares"))).toEqual({
      ana: "The share for Ana Okafor is empty. Type a whole number from 0 to 99.",
    });
  });

  it("a line split evenly, by exact amounts or by percent draws no shares box, so a shares draft left behind holds nothing back", () => {
    const drafts = { ana: { text: "", bad: false } };
    for (const mode of ["evenly", "exact", "percent"]) {
      expect(sharesBoxesOnForm(["ana", "ben"], mode), mode).toEqual([]);
      expect(refusedDrafts(drafts, sharesFor, rule, sharesBoxesOnForm(["ana", "ben"], mode)), mode).toEqual({});
    }
  });

  it("the money screen draws its shares words from that one answer and its Save settles exactly that answer", () => {
    const src = readSource("src/components/MoneyClient.tsx");
    expect(src, "the boxes on the form are not worked out by sharesBoxesOnForm").toMatch(/const shareBoxesDrawn = sharesBoxesOnForm\(shareIds, splitMode\)/);
    expect(src, "Save settles something other than the boxes drawn").toMatch(/shareBoxes\.settle\(shareBoxesDrawn\)/);
    expect(src, "Save settles a second list of boxes").not.toMatch(/shareBoxes\.settle\((?!shareBoxesDrawn\))/);
    expect(src, "the shares words are drawn from something other than the boxes on the form").toMatch(/shareBoxesDrawn\.map\(\(id\) => <NumberProblem/);
  });

  it("with no line named, every box is on the form (one box alone: the interval, the places, the rounds)", () => {
    expect(refusedDrafts({ "": { text: "", bad: false } }, () => teeInterval.what, teeInterval.rule)).toEqual({
      "": "The interval is empty. Type a whole number from 1 to 30.",
    });
    expect(refusedDrafts({ "": { text: "8", bad: false } }, () => teeInterval.what, teeInterval.rule)).toEqual({});
  });
});

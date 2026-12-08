"use client";
import { useState, type ChangeEvent, type FocusEvent } from "react";
import { bringIntoView } from "@/lib/bring-into-view";
import { figureWhileTyping, formBoxProblem, refusedDrafts, type FigureRule } from "@/lib/figure-on-leave";

/**
 * A FORM'S NUMBER BOX, SAVED BY A BUTTON: what is typed stays as typed (follow-up to #1544, F2).
 *
 * The tee interval, a fixed field's places, the rounds added at once and a player's shares of a bill were
 * each a number box bound to a NUMBER, with a fallback for a box that held none:
 * `setInterval(Math.max(1, figureOr(readWhole(text), 10) || 10))`. Cleared to retype, the box was the
 * fallback for a moment, React wrote it back into the empty box, and the next key went beside it: a cleared
 * 10 retyped as 8 read "108", and the sheet was drawn 108 minutes apart. The places box went further: its
 * fallback was 0, which is "Open", so clearing it hid it and an unlimited field was saved.
 *
 * So the box holds its TEXT while it is typed in, and React never writes into it. The screen's figure (the
 * one its preview and its button read) follows the text only when the text is a figure the box takes
 * (`readFigure`, the one reading); anything else leaves the figure as it was and nothing is put in the box.
 * When the box is left, or its button is pressed, the text is read once more: a box empty or holding what
 * it does not take says so under itself (`figureNeeded`), keeps what was typed, and `settle` answers false,
 * so the button saves nothing. A fallback is never saved.
 *
 * Use: `const boxes = useFormNumbers(rule, what)`; `<input {...boxes.input(key, figure, setFigure)} />`;
 * `<NumberProblem id=… words={boxes.problem(key)} />`; and the button's handler starts `if (!boxes.settle()) return;`.
 * Every number box bound to a figure goes this way (`self-saving-numbers-use-the-shared-box.test.ts`).
 */

/** One box: its text while drafted (null: it shows the screen's figure), whether the browser holds text it cannot read, and its words. */
type Draft = { text: string; bad: boolean; problem: string };

export function useFormNumbers(rule: FigureRule, what: (key: string) => string) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});

  /** Read a box's text once: the draft with its words when it holds what the box does not take; null when it is a figure (or untouched). */
  const judge = (key: string, draft: Draft | undefined): Draft | null => {
    if (!draft) return null;
    const problem = formBoxProblem(draft.text, what(key), rule, draft.bad);
    return problem ? { ...draft, problem } : null;
  };

  return {
    /** The box's attributes: spread them on an `<input>`, with its own id, label and style. */
    input: (key: string, figure: number, onFigure: (value: number) => void) => ({
      type: "number" as const,
      min: rule.min,
      max: rule.max,
      step: rule.whole ? undefined : ("any" as const),
      value: drafts[key]?.text ?? String(figure),
      "aria-invalid": drafts[key]?.problem ? true : undefined,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const text = e.target.value;
        const bad = e.target.validity?.badInput ?? false;
        // The text is kept exactly as the browser has it; no words while typing (they come when it is left).
        setDrafts((all) => ({ ...all, [key]: { text, bad, problem: "" } }));
        const now = figureWhileTyping(text, rule, bad);
        if (now !== null && now !== figure) onFigure(now);
      },
      onBlur: (e: FocusEvent<HTMLInputElement>) => {
        if (!drafts[key]) return;
        const now = { text: e.currentTarget.value, bad: e.currentTarget.validity?.badInput ?? false, problem: "" };
        const judged = judge(key, now);
        setDrafts((all) => {
          const rest = { ...all };
          delete rest[key];
          return judged ? { ...rest, [key]: judged } : rest;
        });
      },
    }),
    /** The words under a box, or "". */
    problem: (key: string) => drafts[key]?.problem ?? "",
    /**
     * On the button: every box ON THE FORM read once more (`onForm`: the keys whose boxes are drawn; absent,
     * all of them). False when any holds what it does not take; its words are then under it and nothing may
     * be saved. A draft whose box has left the form is dropped, never a silent refusal (`refusedDrafts`).
     */
    settle: (onForm?: readonly string[]): boolean => {
      const refused = refusedDrafts(drafts, what, rule, onForm);
      setDrafts(Object.fromEntries(Object.entries(refused).map(([key, problem]) => [key, { ...drafts[key], problem }])));
      return Object.keys(refused).length === 0;
    },
    /** The screen set the figure itself (a reset, a radio, a reopened line): any draft goes. */
    reset: () => setDrafts({}),
  };
}

/** One box alone: the same, keyed by nothing. */
export function useFormNumber(rule: FigureRule, what: string) {
  const boxes = useFormNumbers(rule, () => what);
  return {
    input: (figure: number, onFigure: (value: number) => void) => boxes.input("", figure, onFigure),
    problem: boxes.problem(""),
    settle: () => boxes.settle(),
    reset: boxes.reset,
  };
}

/** The words under a box, said as every refusal on these screens is said, and brought into view. */
export function NumberProblem({ id, words }: { id: string; words: string }) {
  if (!words) return null;
  return (
    <p id={id} className="form-error" role="alert" style={{ margin: "4px 0 0", fontSize: 13 }} ref={bringIntoView}>
      {words}
    </p>
  );
}

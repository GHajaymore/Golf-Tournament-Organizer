"use client";
import { useState, type InputHTMLAttributes } from "react";
import { leaveOnEnter } from "@/lib/leave-on-enter";
import { figureOnLeave, figureRefusal, type FigureRule } from "@/lib/figure-on-leave";

/**
 * THE ONE SELF-SAVING NUMBER BOX: a figure saved when the box is left (Enter leaves it), never a key earlier.
 *
 * While it is being typed in it holds the TEXT, exactly as the browser has it, so React never writes a
 * figure back into it: a box cleared to retype stays empty, and "6" typed into it is 6, not the "16" a
 * fallback of 1 made of it (the QA gate on #1544, F2; `src/lib/figure-on-leave.ts`). When it is left the
 * text is read once: a new figure goes to `onSave`; the figure it already had sends nothing; an empty box
 * or anything this box does not take goes back to the figure it had, and `onRefused` is told why, in
 * words to say under it as the box's other refusals are said.
 *
 * A round robin's six points boxes use it (N-D7b). The cut's and the qualifiers' boxes still keep their own
 * reading, and move to this one with #1544's second half.
 */
type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value" | "defaultValue" | "onChange" | "onBlur" | "onKeyDown" | "min" | "max"> &
  FigureRule & {
    /** The figure the box has: the stored one, or the one this screen last sent. */
    value: number;
    /** What the box is, in a refusal's words: "The cut", "Win". */
    what: string;
    onSave: (value: number) => void;
    onRefused: (words: string) => void;
  };

export function SelfSavingNumber({ value, what, whole, min, max, onSave, onRefused, ...input }: Props) {
  // null: not being typed in, so the box shows the figure it has.
  const [draft, setDraft] = useState<string | null>(null);
  const rule: FigureRule = { whole, min, max };
  return (
    <input
      {...input}
      type="number"
      min={min}
      max={max}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={leaveOnEnter}
      onBlur={(e) => {
        if (draft === null) return;
        const left = figureOnLeave(e.currentTarget.value, value, rule, e.currentTarget.validity?.badInput ?? false);
        setDraft(null);
        if (left.kind === "save") onSave(left.value);
        else if (left.kind === "refuse") onRefused(figureRefusal(what, value, rule, left.why));
      }}
    />
  );
}

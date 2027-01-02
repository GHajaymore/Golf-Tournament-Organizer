"use client";
import type { ReactNode } from "react";

/**
 * ONE ANSWER OUT OF A FEW (design C, RD-03; measures RD-01, section 2): the tees, the format, "Just this event" or the standard.
 *
 * Native radios, each inside its own label, so the arrow keys, the name and the whole 52px line come from the browser. The
 * focus is drawn round the whole option. `value` of "" chooses nothing: the app never answers its own question.
 */
export interface ChoiceOption {
  value: string;
  says: string;
  /** Under the words: "71.4 / 128 · men". */
  note?: string;
  /** The answer the app proposes: "· standard" after the words, never a colour alone. */
  standard?: boolean;
  /** "Decide later": no box, the full width under the others; chosen, it keeps its dot and has no ring. */
  quiet?: boolean;
}

export function Choice({
  name,
  label,
  value,
  options,
  onPick,
  across,
  shut = false,
}: {
  /** The radios' own name: one per question on the page. */
  name: string;
  /** What a screen reader calls the group. */
  label: string;
  value: string;
  options: readonly ChoiceOption[];
  onPick: (value: string) => void;
  /** How many stand side by side at a desk. Two also stand side by side on a phone, and stack at 320. */
  across: 1 | 2 | 3;
  /** The answer is read, not chosen: every option is disabled, and the reason is said under the choice by whoever shut it. */
  shut?: boolean;
}) {
  return (
    <div className={`r-choice across-${across}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className={`r-option${o.quiet ? " is-quiet" : ""}`}>
          <input type="radio" name={name} value={o.value} checked={o.value === value} disabled={shut} onChange={() => onPick(o.value)} />
          <span className="r-option-words">
            <span className="r-option-says">
              {o.says}
              {o.standard && " · standard"}
            </span>
            {o.note && <span className="r-option-note">{o.note}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}

/** A yes beside a choice: "Use these for every new event at this course". */
export function Tick({ checked, onPick, shut, name, children }: { checked: boolean; onPick: (on: boolean) => void; shut?: boolean; /** What a screen reader calls it, where its words are short. */ name?: string; children: ReactNode }) {
  return (
    <label className="r-tick">
      <input type="checkbox" checked={checked} disabled={shut} aria-label={name} onChange={(e) => onPick(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

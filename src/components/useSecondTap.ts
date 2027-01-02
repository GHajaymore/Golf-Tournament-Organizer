"use client";
import { useEffect, useState, type MouseEvent } from "react";

/** How long a press that has just come to stand somewhere takes no tap. A thumb's repeat lands in 150 to 350 ms; reading a new press and choosing it takes longer. */
export const SECOND_TAP_MS = 600;

const HELD = {
  "aria-disabled": true,
  "data-held": "",
  onClickCapture: (e: MouseEvent) => {
    // A key on the keyboard (0) chose this control by name: only a finger comes down where it came down before.
    if (e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  },
};

/**
 * A SECOND TAP TAKES NOBODY ELSE (1 Jan 2027). A press is answered, its row leaves, and the next person's press comes up under the
 * finger: a repeat tap marked somebody else's money settled, and a double tap answered "Delete the club for good" unread.
 *
 * Told `what` stands here (the ids of a list, whether a question is open), it answers what to spread on the press, or on the whole
 * row, for 0.6 s after that changes: a tap is not taken. Never as it is first drawn. Timed from the change and not from the first
 * tap, because the answer may be slow. `aria-disabled` and never `disabled`, looking as ever, as the score pad holds its keys
 * (`useAdvanceSettle`): the keyboard stays where it is, and a browser test's click waits for the press to take one.
 */
export function useSecondTap(what: string | readonly string[]) {
  const now = String(what);
  const [seen, setSeen] = useState(now);
  const [held, setHeld] = useState(false);
  if (seen !== now) {
    setSeen(now);
    setHeld(true);
  }
  useEffect(() => {
    if (!held) return;
    const over = setTimeout(() => setHeld(false), SECOND_TAP_MS);
    return () => clearTimeout(over);
  }, [held, now]);
  return held ? HELD : undefined;
}

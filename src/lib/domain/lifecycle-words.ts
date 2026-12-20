import type { TrackState } from "./lifecycle-track";

/**
 * The words beside a stop: the state is said, never only coloured. In a file of its own (B180) because the menu, a client component
 * on every console screen, draws them, and `lifecycle-track.ts` (which still exports `STATE_WORD`) is the whole track.
 *
 * The seven words of the navigation design (`docs/navigation.md`): a stop is Done, Now, To do, Optional, Not used or Locked, and a
 * Now the machine refuses is "Needs you". `held` is that one: it is a chip on the refused Now and a menu section's state, never a
 * stop's own state (a stop under a lock reads Locked, or Not used when it was optional).
 */
export const STATE_WORD: Record<TrackState | "held", string> = {
  done: "Done",
  now: "Now",
  held: "Needs you",
  todo: "To do",
  optional: "Optional",
  "not-used": "Not used",
  locked: "Locked",
};

/**
 * THE WORD ONE STOP READS, and the one place it is made: the stepper, the desktop rail and the phone's More sheet all draw this. The
 * head counts the stops an event cannot do without ("4 of 5 done · 2 optional"), and a finished optional stop used to read a plain
 * "Done", so the stops on the screen did not add up to the figures above them (the one-answer spec, 13 Dec 2026). It now says both:
 * "Done · optional". "Optional" and "Not used" already say it. `optional` is REQUIRED: a caller cannot forget to ask.
 */
export function stopWord(state: TrackState | "held", optional: boolean): string {
  const word = STATE_WORD[state];
  return optional && state !== "optional" && state !== "not-used" ? `${word} · optional` : word;
}

/**
 * WHERE THE TRACK IS DRAWN IN FULL: the event home, and nowhere else (the navigation design, S2). Every room keeps its first
 * screen for its own job, so everywhere else, Event details included, it is folded to ONE line of 48px at most. Written here, a
 * leaf, so the stepper's chunk (`LifecycleStepper.tsx`, on every event screen) never downloads `lifecycle-track` / `event-next` /
 * `nav` to ask it (the PE's ruling on #1728's weight, W1). `lifecycle-track.ts` re-exports it.
 */
export function stepperOpenOn(here: string): boolean {
  return here === "/dashboard";
}

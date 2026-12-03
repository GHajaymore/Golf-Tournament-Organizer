import type { TrackState } from "./lifecycle-track";

/**
 * The words beside a stop: the state is said, never only coloured. In a file of its own (B180) because the menu, a client component
 * on every console screen, draws them, and `lifecycle-track.ts` (which still exports `STATE_WORD`) is the whole state machine.
 */
export const STATE_WORD: Record<TrackState, string> = {
  done: "Done",
  now: "Now",
  held: "Needs you",
  todo: "To do",
};

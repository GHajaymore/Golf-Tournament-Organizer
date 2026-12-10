/**
 * THE LAST SET-UP STEP'S WORDS, IN ONE PLACE.
 *
 * Golf Product Lead, 7 Dec 2026: until the one-press "Publish" (S4) merges, EVERY surface says "Launch tournament":
 * the track's last stop, the Now line, the What's next line, the status card, the primary button and the dialog.
 * The press launches the tournament; it does not publish the tee sheet, so "Publish to players" was untrue.
 * When S4 renames the act, change it HERE and every surface follows (`launch-words-agree.test.ts` holds them to it).
 * No imports, so a client component, the status machine and the event's next job can all read it.
 */
export const LAUNCH_WORDS = {
  /** The act: the track stop, the press, the status card's button and the dialog's button. */
  act: "Launch tournament",
  /** The phase chip and the home title once every stop before the press is done. */
  phase: "Ready to launch",
  /** The Now / What's next line while nothing refuses it. */
  ready: "Ready to launch the tournament",
  /** The Now / What's next line when the machine gave no reason of its own. */
  refused: "Launching is refused.",
} as const;

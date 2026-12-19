/**
 * THE LAST SET-UP STEP'S WORDS, IN ONE PLACE.
 *
 * "Publish to players" since S4 (12 Dec 2026): the one press takes the tournament live AND publishes every saved tee
 * sheet, so the name is true of what it does. EVERY surface says it from here: the track's last stop, the Now line, the
 * What's next line, the status card, the primary button and the dialog (`launch-words-agree.test.ts` holds them to it).
 * No imports, so a client component, the status machine and the event's next job can all read it.
 */
export const LAUNCH_WORDS = {
  /** The act: the track stop, the press, the status card's button and the dialog's button. */
  act: "Publish to players",
  /** The phase chip and the home title once every stop before the press is done. */
  phase: "Ready to publish",
  /** The Now / What's next line while nothing refuses it. */
  ready: "Ready to publish to players",
  /** The Now / What's next line when the machine gave no reason of its own. */
  refused: "Publishing is refused.",
} as const;

/**
 * ONE ROUND'S TEE TIMES, NOT OUT YET ON A PUBLISHED TOURNAMENT (the Golf Product Lead, 9 Dec, point 6): the same words on the Now
 * line, What's next, the status card and the button, so a sheet taken back has one way forward. "Round 2" ("Week 2", "Session 2") is the round's label;
 * anything else (a one-round tournament has none) is said without it.
 */
export function publishTimesAct(round: string): string {
  return /^(Round|Week|Session) \d+$/.test(round) ? `Publish ${round}'s tee times` : "Publish the tee times";
}

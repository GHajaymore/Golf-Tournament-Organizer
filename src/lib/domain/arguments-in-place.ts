/**
 * AN ARGUMENT A PAGE OF BEFORE SENDS ONE PLACE EARLIER (25 Dec 2026). A server action is told its arguments by position, and a
 * page that was open across a release goes on sending them in the places its own build knew:
 *
 * - a Final result: such a page says "this result was not pressed" (`true`) in the place where the concession the page drew is
 *   now read, one earlier than `unpressed`. A concession is a side, never `true` or `false`, so a yes-or-no found there is that
 *   page's `unpressed`. Left as it fell, a result the phone only put back was taken for one somebody pressed.
 * - a Clear: such a page says what a play-off showed in the third place, where the cards the match may have started from are now
 *   read. Those are a list; anything else found there is that page's `showed`, and no card was named.
 *
 * Read at the door, before anything else is made of them. Nothing else guesses a place.
 */
export function resultArgumentsInPlace(concession: unknown, unpressed: unknown): { concession: unknown; unpressed: unknown } {
  return typeof concession === "boolean" ? { concession: undefined, unpressed: unpressed ?? concession } : { concession, unpressed };
}

export function clearArgumentsInPlace<Card>(startedFrom: Card[] | undefined, showed: unknown): { startedFrom: Card[] | undefined; showed: unknown } {
  const given: unknown = startedFrom;
  return given === undefined || given === null || Array.isArray(given) ? { startedFrom: startedFrom ?? undefined, showed } : { startedFrom: undefined, showed: showed ?? given };
}

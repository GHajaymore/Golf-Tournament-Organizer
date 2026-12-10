/**
 * THE ORDER A GROUP PLAYS THE CARD — one rule, here, for every reader.
 *
 * A group sent off the 10th on a two-tee start, or off any hole in a shotgun,
 * plays 10–18 and then 1–9. Two readers need that order: the next hole a
 * player writes down (`nextHoleToPlay`, below) and a match decided hole by
 * hole (`resolveMatch` and its family in match.ts, QS1: Rule 3.2a(3) counts
 * the holes that remain to be PLAYED). Both ask these two functions, so the
 * start's reading and the wrap past the last hole are written once.
 *
 * `startHole` is a POSITION on the card, 1..holes, as the tee sheet stores it
 * — never the number on the course (`startHoleNumber` in hole-number.ts): on
 * a back-nine card "hole 3" is the 12th, and 12 is outside a nine-hole card.
 * A start outside 1..holes (unset, a fraction, a sheet from a longer course)
 * is read as 1, the ordinary start.
 */
export function playOrderStart(startHole: number, holes: number): number {
  return Number.isInteger(startHole) && startHole >= 1 && startHole <= holes ? startHole : 1;
}

/** The card's positions (1-based) in the order they are PLAYED from `startHole`. */
export function playOrder(holes: number, startHole: number): number[] {
  const start = playOrderStart(startHole, holes);
  return Array.from({ length: Math.max(0, holes) }, (_, k) => ((start - 1 + k) % holes) + 1);
}

/**
 * The next hole this player has to write down, in the order they are PLAYING
 * the course — or null when every hole is in.
 *
 * Not "the first empty box". A group sent off the 10th on a two-tee start
 * plays 10–18 and then 1–9, so after four holes their first empty box is hole
 * 1 and the hole they are standing on is 14. Today's big button names this
 * number, so the wrong one is a player told to enter a hole they are nowhere
 * near.
 *
 * `startHole` outside 1..holes (unset, or a sheet from a longer course) is
 * read as 1, the ordinary start (`playOrderStart`).
 */
export function nextHoleToPlay(strokes: ReadonlyArray<number | null>, startHole: number): number | null {
  for (const hole of playOrder(strokes.length, startHole)) {
    const s = strokes[hole - 1];
    if (s === null || s === undefined) return hole;
  }
  return null;
}

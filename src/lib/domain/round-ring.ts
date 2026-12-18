/**
 * THE NEEDS RING (R1b, ruling 15 Nov): "2 of 3 set" on a round's head, and the words it is read in.
 *
 * The ring is about a round's OWN settings: its course, its format and its date. Pairings and tee
 * times are never in it: they belong to the Tee times stop.
 *
 * `roundRing(round)`, which counted the ring off `asked` and `needs`, was removed on 2026-12-14: RD-08
 * replaced its last caller (the Rounds screen and the stages page), and `domain-is-reachable.test.ts`
 * refused it unreached. A screen that draws the ring again counts it from the machine's own `asked` and
 * `needs` ONCE, here, and never in a component (`the-timeline-reads-the-machine.test.ts`).
 */

export interface RoundRing {
  /** Settings made. */
  set: number;
  /** Settings the machine asks of this round. */
  of: number;
  /** Launch is refused while one of them is open. */
  holds: boolean;
}

/** The screen-reader label, and the only place these words are built: "2 of 3 set". */
export function roundRingWords(ring: RoundRing): string {
  return `${ring.set} of ${ring.of} set`;
}

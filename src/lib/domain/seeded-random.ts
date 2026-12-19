/**
 * NUMBERS FOR A SHUFFLE THAT COME OUT THE SAME FOR THE SAME SEED.
 *
 * What comes back HOLDS ITS PLACE: each call moves it on. So it is made new, inside the one piece of work that deals the draw,
 * and never kept between draws. Kept in a `useMemo` of its own, it dealt a different tee sheet every time the page was read
 * again: the sheet was saved, the page refreshed, and the screen showed a draw nobody had made (14 Dec 2026).
 */
export function seededRandom(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

/** A whole number from a string, for seeding: the same words, the same number (FNV-1a). */
export function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * THE SEED OF ONE DEAL OF ONE ROUND'S TEE SHEET (F-TEESHEET-3, 18 Dec 2026): the round, and which deal of it this is
 * (Reshuffle counts on). Every round was dealt from the number 1, so a field that did not change was drawn for Round 2
 * exactly as it was for Round 1, and everybody played both days with the same people. The round being in it makes the two
 * draws two draws; nothing else being in it keeps each one the same however often the page is read.
 */
export const dealSeed = (roundId: string, deal: number): number => seedFrom(`${roundId}:${deal}`);

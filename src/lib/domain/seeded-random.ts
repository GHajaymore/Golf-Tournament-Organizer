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

// Carry-forward: a stage may start each player with a percentage of the points
// they accumulated in the previous stage (README "Stage" entity).

/**
 * Compute the carried-in points map for a stage given the previous stage's
 * final totals. Returns an empty map when carry-forward is disabled (every
 * player starts that stage at zero).
 */
export function carriedInto(
  previousTotals: Record<string, number>,
  enabled: boolean,
  pct: number,
): Record<string, number> {
  if (!enabled || pct <= 0) return {};
  const factor = pct / 100;
  const out: Record<string, number> = {};
  for (const [id, pts] of Object.entries(previousTotals)) {
    out[id] = Math.round(pts * factor * 100) / 100;
  }
  return out;
}

/**
 * A TOTAL WITHOUT THE DUST OF ADDING (13 Dec 2026). 2.13 + 6 and 8.13 + 0 are the same points and two different
 * numbers in a computer, and a table ranked on an exact comparison placed one above the other without ever asking its
 * tie-breaks. Six places: finer than any figure a club can set, so it joins nothing that is truly apart.
 */
export function withoutDust(total: number): number {
  return Math.round(total * 1e6) / 1e6;
}

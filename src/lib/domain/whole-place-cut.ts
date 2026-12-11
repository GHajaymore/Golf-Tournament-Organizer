/**
 * Where a drawn list of placed rows stops. ONE rule for the club's share card
 * and the final report's graphics: a list ends on a WHOLE place.
 *
 * `places` is every placed row's place, in board order (level rows are
 * adjacent). The answer is how many of the first rows to draw: at most `max`,
 * cut back to the last place that fits whole when the last row drawn is level
 * with one that does not fit. Where no place fits whole (the first place alone
 * is longer than `max`, or the cut would leave fewer than `floor` rows) the
 * first `max` rows are drawn as they come, each already printed with its
 * shared place, and the caller says how many more are level. Nothing here
 * reads a name or a list order to decide a tie: only the place.
 */
export function wholePlaceCut(places: ReadonlyArray<string | number>, max: number, floor = 1): number {
  const n = Math.min(max, places.length);
  if (n >= places.length || places[n - 1] !== places[n]) return n;
  let keep = n;
  while (keep > 0 && places[keep - 1] === places[n]) keep--;
  return keep >= Math.max(1, floor) ? keep : n;
}

/**
 * Who carries the leader's emphasis: ONE rule for the share card, the points
 * bars and the ladder. True for every row on the FIRST row's place, so two
 * level at the top both carry it and neither is crowned by list order. A board
 * that parted them (countback) gave them different places, so only one does.
 * The renderers read the flag this sets and never compare against the first row.
 */
export function sharesFirstPlace(places: ReadonlyArray<string | number>): boolean[] {
  return places.map((p) => places.length > 0 && p === places[0]);
}

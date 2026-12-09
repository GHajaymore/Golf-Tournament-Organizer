/**
 * A LOWERED MUTATION FLOOR, SAID BY NAME (F-1691-2).
 *
 * `mutation-baseline.json` holds each module's floor; the ratchet never lowers one by itself
 * (`raisedBaseline`), so a floor only falls by a hand edit in a commit that says why. That edit
 * is the one change in the file QA must read, so `npm run qa:changed` prints it.
 *
 * Pure, so a test holds it without git: `loweredFloors(before, after)` takes two parsed baselines
 * (the base's and this branch's) and returns one entry per module whose floor is lower now, or
 * which has left the file (a module with no floor is not ratcheted at all, so that is lowered to
 * nothing).
 */

/** @returns {Array<{ module: string, from: number, to: number | null }>} sorted by module */
export function loweredFloors(before, after) {
  const was = before?.modules ?? {};
  const now = after?.modules ?? {};
  const out = [];
  for (const module of Object.keys(was).sort()) {
    const to = Object.prototype.hasOwnProperty.call(now, module) ? now[module] : null;
    if (to === null || to < was[module]) out.push({ module, from: was[module], to });
  }
  return out;
}

/** The lines `qa:changed` prints for them; none when no floor fell. */
export function loweredFloorLines(lowered) {
  if (!lowered.length) return [];
  return [
    `A MUTATION FLOOR IS LOWERED — ${lowered.length} module(s) in mutation-baseline.json; QA reads the reason before GO:`,
    ...lowered.map((l) => `  ${l.module}: ${l.from} -> ${l.to === null ? "no floor (left the file)" : l.to}`),
    "",
  ];
}

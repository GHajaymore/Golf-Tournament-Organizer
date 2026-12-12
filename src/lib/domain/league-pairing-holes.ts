import type { HoleResult } from "./types";
import type { MatchKeptBy } from "./match-kept-by";

/**
 * WHERE A LEAGUE FOUR-BALL'S HOLES ARE READ FROM: the cards, or the match as it was kept.
 *
 * A league worked every four-ball out from the stroke cards, so a week kept by "Tap who won each hole" (a choice
 * Rounds & formats offers for any week) had nothing to read: every four-ball tapped and agreed, and the league table
 * still 0-0, the week never finished (12 Dec 2026). The tapped holes ARE the result there.
 *
 *   - kept by tapping: the stored holes, always. Card rows left behind are not the match (`match-kept-by.ts`).
 *   - kept on cards: the cards, as `matchHolesOffTheLow` reads them.
 *   - kept on cards and nobody has entered one, but the match has a result: somebody gave it without cards (a round
 *     nobody has decided takes both), so that result counts. One score or pick-up entered and the cards are read.
 *
 * `stored` is `Match.holes`, JSON. One that cannot be read is a match nobody has played, never a crash.
 */
export function leaguePairingHoles({
  keptBy,
  stored,
  holeCount,
  anyCardEntered,
  fromCards,
}: {
  keptBy: MatchKeptBy | null;
  stored: string;
  holeCount: number;
  /** A gross or a pick-up on either side's cards. */
  anyCardEntered: boolean;
  /** Asked only when the cards decide it. */
  fromCards: () => HoleResult[];
}): HoleResult[] {
  if (keptBy !== "holes" && anyCardEntered) return fromCards();
  const kept = storedHoles(stored, holeCount);
  if (keptBy === "holes" || kept.some((h) => h !== null)) return kept;
  return fromCards();
}

/** A stored match's holes at the round's length: `"[]"` is a match nobody has started. */
function storedHoles(stored: string, holeCount: number): HoleResult[] {
  let raw: unknown = [];
  try {
    raw = JSON.parse(stored);
  } catch {
    raw = [];
  }
  const list = Array.isArray(raw) ? raw : [];
  return Array.from({ length: holeCount }, (_, i) => {
    const h: unknown = list[i];
    return h === "A" || h === "B" || h === "H" ? h : null;
  });
}

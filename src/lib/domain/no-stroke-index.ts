/**
 * A CARD WITH PARS AND NO STROKE INDEX, WHICH IS NOW A STATE THAT EXISTS.
 *
 * Until 2026-09-19 the directory importer refused such a card outright and
 * stored nothing — throwing away every hole's par because one other column
 * was empty. It keeps them now, which is right, and creates a card that can
 * score GROSS and cannot allocate a single handicap stroke.
 *
 * That has to be said out loud wherever the card is used, because the failure
 * is the invisible one: `holeStrokesReceived` takes a stroke index per hole,
 * and a missing one reads as 18 — so every shot lands on the hole the app
 * thinks is hardest, silently, and a net leaderboard is wrong all day.
 *
 * In a file of its own, which imports nothing, because My card asks it: asked of `card-trust.ts`, which writes dates, it sent
 * every phone 10 KB more, the date words of every language among them (measured 30 Dec 2026).
 */
export function needsStrokeIndex(strokeIndex: readonly number[] | null | undefined): boolean {
  if (!strokeIndex || strokeIndex.length === 0) return true;
  return strokeIndex.every((v) => !v);
}

/**
 * A stored card column as numbers — `"[7,3,11,…]"`, or "" where there is none.
 *
 * Kept beside the rule that reads it, because every caller of that rule has a
 * stored string and a hand-rolled parse in each one is a hand-rolled bug in
 * each one: `JSON.parse` throws on "" and on anything a directory ever sent
 * that was not an array.
 */
export function parseIndex(stored: string | null | undefined): number[] {
  if (!stored) return [];
  try {
    const v: unknown = JSON.parse(stored);
    return Array.isArray(v) ? v.map((n) => (typeof n === "number" && Number.isFinite(n) ? n : 0)) : [];
  } catch {
    return [];
  }
}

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
 * In a file of its own because My card asks it: `card-trust.ts` writes dates, and brought about 10 KB of them to every phone (30 Dec 2026).
 */
export function needsStrokeIndex(strokeIndex: readonly number[] | null | undefined): boolean {
  if (!strokeIndex || strokeIndex.length === 0) return true;
  return strokeIndex.every((v) => !v);
}

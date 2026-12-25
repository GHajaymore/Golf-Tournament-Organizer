import { parseTeeSheet } from "./tee-sheet";

/**
 * WHO WAS DRAWN TOGETHER (A083, 24 Dec 2026).
 *
 * A round's sheet is one column, written over by every change. A phone may hold scores for a player its keeper WAS drawn with, so
 * the round keeps the groups a change to a SHOWN sheet leaves behind (`Stage.teeGroupsWas`). One maker, `groupsLeftBehind` in
 * `tee-sheet-change.ts`, whose answer every writer of a sheet spreads into the same update (`actions/tee-sheet.ts`); and what is
 * asked of it, here, for the saves of a card (`services/scores-not-taken.ts`).
 */

/** A group that was shown and then broken up, and when. */
export type GroupLeft = { at: string; players: string[] };

/** What the column holds. Anything that cannot be read is no history, and never an error: a card is being saved by whoever asks. */
export function groupsWere(raw: string): GroupLeft[] {
  try {
    const found: unknown = JSON.parse(raw || "[]");
    return Array.isArray(found)
      ? found.flatMap((entry: { at?: unknown; players?: unknown } | null): GroupLeft[] =>
          entry && Array.isArray(entry.players) ? [{ at: typeof entry.at === "string" ? entry.at : "", players: entry.players.filter((id): id is string => typeof id === "string") }] : [],
        )
      : [];
  } catch {
    return [];
  }
}

/** Whether the club ever SHOWED these two in one group of the round: on the sheet as it stands, or on one a change left behind. */
export function onceDrawnTogether(stage: { teeSheet: string; teeSheetPublished: boolean; teeGroupsWas: string }, a: string, b: string): boolean {
  const shown = stage.teeSheetPublished ? (parseTeeSheet(stage.teeSheet)?.groups.map((g) => g.playerIds) ?? []) : [];
  return [...shown, ...groupsWere(stage.teeGroupsWas).map((g) => g.players)].some((group) => group.includes(a) && group.includes(b));
}

/** Whether this player has, or had, a place in the round: on the sheet as it stands, shown or not, or in a group a change left behind. */
export function onceOnTheSheet(stage: { teeSheet: string; teeGroupsWas: string }, id: string): boolean {
  return !!parseTeeSheet(stage.teeSheet)?.groups.some((g) => g.playerIds.includes(id)) || groupsWere(stage.teeGroupsWas).some((g) => g.players.includes(id));
}

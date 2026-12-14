import { indexForHoles } from "./handicap";

/**
 * AN INDEX IS STORED WITH ITS KIND, HERE AND NOWHERE ELSE (H13 5, 6, 7 and H17 F5, 13 Dec 2026).
 *
 * `Player` and `Member` hold an index in two columns: the figure, and whether it is a nine-hole one
 * (`handicapType`). `indexForHoles` doubles a nine-hole figure for eighteen holes, which is right exactly
 * once. Four doors wrote a NEW figure and left the old kind beside it, or took the figure and dropped the
 * kind: a member on 6.8 for nine holes given 14.2 played off 28, and a casual round gave them half.
 *
 * THE RULES. An index under the World Handicap System is an EIGHTEEN-hole figure: nine-hole scores go INTO it
 * (Rule 5.1b) and no nine-hole index is issued. A nine-hole round takes HALF of it, rounded to one decimal,
 * before the slope and the course rating are used (Rule 6.1b). So a figure nobody said the kind of is an
 * eighteen's, and "9" is the older nine-hole index a club may still hold: the half already taken, so it is
 * worth twice itself over eighteen. A nine-hole 6.8 is 13.6.
 *
 * Every writer of those columns goes through `storedIndex`, whose kind is REQUIRED, or copies a whole stored
 * index with `heldIndex`. `an-index-is-stored-with-its-kind.test.ts` refuses any other way.
 */

/** "9": a nine-hole index. "18": a Handicap Index. */
export type IndexKind = "9" | "18";

/** The three columns, always written together. */
export interface StoredIndex {
  handicap: number;
  handicapType: IndexKind;
  /** ghin | manual | none. "none": nobody has given a figure, and the 0 is a placeholder. */
  handicapSource: string;
}

/** What to write for this index. A figure of `null` (or not a number) is NO index, never scratch. */
export function storedIndex(figure: number | null, kind: IndexKind, source: string): StoredIndex {
  const given = typeof figure === "number" && Number.isFinite(figure);
  return {
    handicap: given ? figure : 0,
    handicapType: kind === "9" ? "9" : "18",
    handicapSource: !given ? "none" : ["ghin", "manual", "none"].includes(source) ? source : "manual",
  };
}

/** A row's index as it stands, to copy whole from a member to an entry or back. */
export function heldIndex(row: { handicap: number; handicapType: string; handicapSource: string }): StoredIndex {
  return storedIndex(row.handicap, indexKind(row.handicapType), row.handicapSource);
}

/** A stored or posted kind: "9", or the eighteen-hole figure everything else is. */
export function indexKind(raw: unknown): IndexKind {
  return raw === "9" ? "9" : "18";
}

/** The kind somebody SAID, or null where they did not. */
export function saidKind(raw: unknown): IndexKind | null {
  return raw === "9" || raw === "18" ? raw : null;
}

/**
 * The kind of a figure that arrived, from what was said and what is on file. Nothing said: the figure already
 * held is still the index it was (a club's file sent again with the same 6.8 changes nothing), and a DIFFERENT
 * figure is a Handicap Index, so an eighteen's.
 */
export function kindOfFigure(
  figure: number,
  said: IndexKind | null,
  held: { handicap: number; handicapType: string } | null | undefined,
): IndexKind {
  if (said) return said;
  return held && held.handicap === figure ? indexKind(held.handicapType) : "18";
}

/**
 * The same index as an eighteen-hole figure: what a screen that asks for one offers, and what players are put in
 * order by. 6.8 (9) is 13.6.
 */
export function eighteenHoleFigure(row: { handicap: number; handicapType?: string | null }): number {
  return indexForHoles(row.handicap, row.handicapType ?? undefined, 18);
}

/**
 * A field with every index as its eighteen-hole figure, for a draw that puts players in order by it: a nine-hole
 * 6.8 stood above the 10.1 it should follow (H13 15). The kind is restated, so asking twice still doubles once.
 */
export function inEighteens<T extends { handicap: number; handicapType?: string | null }>(players: readonly T[]): T[] {
  return players.map((p) => ({ ...p, handicap: eighteenHoleFigure(p), handicapType: "18" }));
}

/**
 * The figure somebody asks to store, as an eighteen-hole index, to hold against the one on file. Compared raw, 6.8
 * was "unchanged" when only its kind was switched from eighteen to nine, and that switch doubles the index. A figure
 * that was not sent, or is not a number, is handed back as it came.
 */
export function askedInEighteens(
  input: { handicap?: number; handicapType?: string },
  held: { handicap: number; handicapType: string } | null | undefined,
): number | undefined {
  const figure = input.handicap;
  if (typeof figure !== "number" || !Number.isFinite(figure)) return figure;
  return eighteenHoleFigure({ handicap: figure, handicapType: kindOfFigure(figure, saidKind(input.handicapType), held) });
}

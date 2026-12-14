import { indexForHoles } from "./handicap";

/**
 * AN INDEX IS STORED WITH ITS KIND, HERE AND NOWHERE ELSE (H13 5, 6, 7 and H17 F5, 13 Dec 2026).
 *
 * `Player` and `Member` hold an index in two columns: the figure, and whether it is a nine-hole one
 * (`handicapType`). `indexForHoles` doubles a nine-hole figure for eighteen holes, which is right exactly
 * once. Four doors wrote a NEW figure and left the old kind beside it, or took the figure and dropped the
 * kind: a member on 6.8 for nine holes given 14.2 played off 28, and a casual round gave them half.
 *
 * THE RULES. A Handicap Index is an eighteen-hole figure: since 2020 (Rules of Handicapping, World Handicap
 * System) nine-hole scores go INTO it (Rule 5.1b makes an 18-hole Score Differential of one) and no nine-hole
 * index is issued. A nine-hole round halves it (6.1b). So a figure nobody said the kind of is an eighteen's,
 * and "9" is the older nine-hole index a club may still hold, worth twice itself over eighteen.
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

/** The same index as an eighteen-hole figure: what a screen that asks for one offers. 6.8 (9) is 13.6. */
export function eighteenHoleFigure(row: { handicap: number; handicapType: string }): number {
  return indexForHoles(row.handicap, row.handicapType, 18);
}

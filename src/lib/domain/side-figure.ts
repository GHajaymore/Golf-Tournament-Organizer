import { findFormat } from "../formats";

/**
 * DOES THIS FORMAT GIVE A SIDE A HANDICAP OF ITS OWN? (GPL ruling 8(e), 9 Dec 2026)
 *
 * Only where the side plays ONE ball (foursomes, greensomes, a scramble): Appendix C of the Rules of
 * Handicapping gives a combined figure there. In Best Ball and four-ball every player plays their own ball
 * off their own figure, so a side's "playing handicap" is a number no result uses and no Rule defines.
 * Every screen, print and export that would show a side's figure asks THIS, so a Best Ball side shows none.
 * A player's own figure is never affected.
 */
export function hasSideFigure(format: string): boolean {
  return findFormat(format).ball === "single";
}

/** A side's figure as a table cell: the figure where the format has one, an empty cell (no dash) where it has none. */
export function sideFigureCell(format: string, playingHandicap: number): string {
  return hasSideFigure(format) ? String(playingHandicap) : "";
}

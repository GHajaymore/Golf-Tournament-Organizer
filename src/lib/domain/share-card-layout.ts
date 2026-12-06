/**
 * WHERE TOURNEYHQ'S CODE SITS ON THE STANDINGS SHARE CARD (2026-12-06), as numbers a test can hold to the canvas.
 *
 * The card is 1200 x 630 and, with five rows, about 614 px of it is used; a code 150 px tall cannot go under the rows. It
 * goes in a column BESIDE them, bottom-aligned, and the rows give up 182 px of width (150 + a 32 px gap) where there is
 * plenty. With fewer than three rows the rows are shorter than the code and its caption, so the caption is left off and the
 * area keeps a floor of 160 px, and the gap above it shrinks from 22 to 8, so the card still fits 630.
 */
/** One row of the standings, in px: 11 + 11 of padding and the 34 px line. */
export const SHARE_ROW_PX = 64;
/** Everything on the card that is not the standings area: padding, the header, the footer. (614 - 22 - 5 rows.) */
export const SHARE_FIXED_PX = 272;
export const SHARE_CANVAS_H = 630;
/** The caption under the code: a gap of 8 and one 20 px line. */
export const SHARE_CAPTION_PX = 34;

export function shareCodeLayout(rowCount: number): { caption: boolean; marginTop: number; minHeight: number } {
  const few = rowCount < 3;
  return { caption: !few, marginTop: few ? 8 : 22, minHeight: few ? 160 : 0 };
}

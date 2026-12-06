import { describe, it, expect } from "vitest";
import { CARD_ROWS } from "../results-card";
import { CODE_SHARE_PX } from "../../qr";
import { SHARE_CANVAS_H, SHARE_CAPTION_PX, SHARE_FIXED_PX, SHARE_ROW_PX, shareCodeLayout } from "../share-card-layout";

/** The standings area's height: its rows (a line of words when there are none), or its floor. */
const shareAreaHeight = (n: number) => Math.max(Math.max(n, 1) * SHARE_ROW_PX, shareCodeLayout(n).minHeight);
/** The code's column: the tile, and the caption where it is drawn. */
const shareCodeColumnHeight = (n: number) => CODE_SHARE_PX + (shareCodeLayout(n).caption ? SHARE_CAPTION_PX : 0);

/** The least height the card needs for this many rows, to be held to the canvas. */
const shareCardHeight = (n: number) => SHARE_FIXED_PX + shareCodeLayout(n).marginTop + Math.max(shareAreaHeight(n), shareCodeColumnHeight(n));

/**
 * TOURNEYHQ'S CODE ON THE STANDINGS SHARE CARD (2026-12-06): with any number of rows from none to the five a card holds, the
 * code's column fits beside them and the whole card still holds 630 px.
 */
describe("the standings card with TourneyHQ's code beside the rows", () => {
  it("holds 630 px for every row count, 0 to the most a card shows", () => {
    for (let n = 0; n <= CARD_ROWS; n++) expect(shareCardHeight(n), `${n} rows`).toBeLessThanOrEqual(SHARE_CANVAS_H);
  });

  it("never lets the code's column be taller than the area it sits in", () => {
    for (let n = 0; n <= CARD_ROWS; n++) expect(shareCodeColumnHeight(n), `${n} rows`).toBeLessThanOrEqual(shareAreaHeight(n));
  });

  it("draws the caption only from three rows, and tightens the card below that", () => {
    expect(shareCodeLayout(2)).toEqual({ caption: false, marginTop: 8, minHeight: 160 });
    expect(shareCodeLayout(3)).toEqual({ caption: true, marginTop: 22, minHeight: 0 });
    expect(shareCodeLayout(CARD_ROWS).caption).toBe(true);
  });

  it("CONTROL: five rows use about 614 px of the 630, as measured, so the check is not slack", () => {
    expect(shareCardHeight(CARD_ROWS)).toBe(614);
  });
});

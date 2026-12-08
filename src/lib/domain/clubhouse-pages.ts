/**
 * THE CLUBHOUSE SCREEN'S PAGES (2026-10-24).
 *
 * A TV in the bar shows the public board with nobody to scroll it. When the
 * field is longer than one screen the board is shown a screen at a time, and
 * after the last screen it starts again from the top.
 *
 * Where a page breaks is worked out here, from where the board's rows sit, so
 * that no page cuts a row in half: a name read on one page and its score on the
 * next is a board nobody can read from across a room. Pure — the measuring is
 * the component's (`ClubhouseScreen`), the arithmetic is this file's.
 */

/**
 * How long a page stays up when its rows are unknown. Long enough to find a name.
 * (12 s was every page when a page held five rows; see `pageDwellMs`.)
 */
export const CLUBHOUSE_PAGE_MS = 12_000;

/** A page of many rows takes longer to read than a page of five: 0.4 s a row on top of 8 s, never under 10 s nor over 20 s. */
const DWELL_BASE_MS = 8_000;
const DWELL_PER_ROW_MS = 400;
const DWELL_LEAST_MS = 10_000;
const DWELL_MOST_MS = 20_000;

/** The longest a page can stay up: a test that moves the clock on must move it at least this far. */
export const CLUBHOUSE_PAGE_MAX_MS = DWELL_MOST_MS;

/**
 * How long a page stays up, from how many rows it shows (2026-12-08).
 *
 * A TV page used to hold five rows and stayed up 12 s. It now holds about
 * twenty, so a viewer scanning for a name needs longer on each, but a 23-player
 * field is two pages (about 32 s round) rather than five (60 s). A page whose
 * rows are unknown (a board that is not a list of players) keeps the old 12 s.
 */
export function pageDwellMs(rows: number): number {
  if (!(rows > 0)) return CLUBHOUSE_PAGE_MS;
  return Math.min(DWELL_MOST_MS, Math.max(DWELL_LEAST_MS, DWELL_BASE_MS + DWELL_PER_ROW_MS * Math.round(rows)));
}

/**
 * How many rows go down ONE column of a page.
 *
 * `view` is the screen's height for the board, `firstTop` where the first row
 * begins (the "Ranked by" line above it takes room on the first page only), and
 * `rowHeight` the TALLEST row (one carrying the cut line is taller than the
 * rest), so a full column never overruns the screen. At least one.
 */
export function rowsPerColumn(view: number, firstTop: number, rowHeight: number): number {
  if (!(view > 0) || !(rowHeight > 0)) return 1;
  return Math.max(1, Math.floor((view - Math.max(0, firstTop) + 0.5) / rowHeight));
}

/**
 * Page starts for a board whose rows are seated in columns and that has more
 * BELOW the list (contests, a note): the row-pages, then the pages of what is
 * below, from where the list ends. Nothing below, or all of it fitting under
 * the last row-page, adds no page. `below` are the atoms from the list's foot down.
 */
export function tailStarts(rowStarts: readonly number[], listBottom: number, below: readonly Atom[], view: number, total: number): number[] {
  const last = rowStarts[rowStarts.length - 1] ?? 0;
  if (!(view > 0) || !(total > last + view + 1) || !(listBottom > last)) return [...rowStarts];
  const rel = below.map((a) => ({ top: a.top - listBottom, bottom: a.bottom - listBottom }));
  return [...rowStarts, ...pageStarts(rel, view, total - listBottom).map((s) => s + listBottom)];
}

/** Where row `index` (from 0) sits: which page, which of the `columns` columns, and which grid row of the whole board (from 1). */
export function seatFor(index: number, perColumn: number, columns: number): { page: number; column: number; row: number } {
  const per = Math.max(1, Math.floor(perColumn));
  const cols = Math.max(1, Math.floor(columns));
  const perPage = per * cols;
  const page = Math.floor(index / perPage);
  const within = index % perPage;
  return { page, column: Math.floor(within / per) + 1, row: page * per + (within % per) + 1 };
}

/** A row, a heading or a line of the board: where it starts and ends, from the top of the board. */
export interface Atom {
  top: number;
  bottom: number;
}

/** Never more pages than this, whatever the measurements say. */
const MOST_PAGES = 200;

/**
 * Where each page starts, from the top of the board, the first always 0.
 *
 * `view` is how tall one screen of board is; `total` the whole board's height.
 * A board that fits is one page. Otherwise each page ends where the next row
 * that does not fit begins: of the atoms the page's bottom edge cuts through,
 * the innermost (the one starting lowest) — so a table row, not the section it
 * is in. Where the edge falls between rows, the page simply ends there.
 *
 * Every page starts strictly lower than the one before, so it always ends.
 */
export function pageStarts(atoms: readonly Atom[], view: number, total: number): number[] {
  if (!(view > 0) || !(total > view + 1)) return [0];
  const starts = [0];
  let start = 0;
  while (start + view < total - 1 && starts.length < MOST_PAGES) {
    const limit = start + view;
    let next = -1;
    for (const a of atoms) {
      // Cut by this page's bottom edge, and starting below this page's top.
      if (a.top > start + 0.5 && a.top < limit && a.bottom > limit + 0.5) next = Math.max(next, a.top);
    }
    if (next <= start) next = limit;
    start = next;
    starts.push(start);
  }
  return starts;
}

/**
 * How much of the screen a page shows: down to where the next page starts, so
 * the row that page breaks before is not half-shown at the foot of this one.
 * The last page shows the whole screen.
 */
export function pageHeight(starts: readonly number[], index: number, view: number): number {
  const i = Math.max(0, Math.min(index, starts.length - 1));
  return i < starts.length - 1 ? Math.min(view, starts[i + 1] - starts[i]) : view;
}

/** The page after this one, back to the first after the last. */
export function nextPage(index: number, count: number): number {
  if (count <= 1) return 0;
  return (index + 1) % count;
}

/** "Page 2 of 3", or nothing for a board that fits. */
export function pageWords(index: number, count: number): string {
  return count > 1 ? `Page ${Math.min(index, count - 1) + 1} of ${count}` : "";
}
